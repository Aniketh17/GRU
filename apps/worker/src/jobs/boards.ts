// Open job boards with public APIs (R7e): Remotive (remote roles; its terms ask for a link back, so every job links to Remotive
// and shows it as the source) and Hacker News "Who is hiring?" (monthly thread). Both are checked rarely, one request per run.
// Everything kept goes through the same search rules as company feeds and lands in Apply today once scored.
import type { Db } from "../db/client.ts";
import { normalizeName } from "../domain/normalize.ts";
import type { Env } from "../env.ts";
import { MAX_DESCRIPTION, keep, plainText, type Posting, type SearchRules } from "../lib/ats.ts";
import { titleNorm } from "../lib/dedupe.ts";
import { encText } from "../lib/enc.ts";
import { log } from "../log/index.ts";
import { canonUrl, getRules } from "./sweep.ts";

export const REMOTIVE_TERMS = ["graduate", "junior developer", "junior data", "entry level", "associate product manager", "junior product manager", "intern"];
export const HN_TERMS = ["New Zealand", "Auckland", "Wellington", "worldwide", "anywhere"];
const REMOTIVE_EVERY = 4 * 3600;
const HN_EVERY = 8 * 3600;
const MAX_BYTES = 900_000;

export interface BoardPosting extends Posting { company: string }

export function parseRemotive(data: unknown): BoardPosting[] {
  const jobs = ((data as { jobs?: unknown[] })?.jobs ?? []) as Record<string, unknown>[];
  return jobs.map((j) => ({
    id: String(j.id ?? ""), title: String(j.title ?? "").trim(), company: String(j.company_name ?? "").trim(),
    location: String(j.candidate_required_location ?? "Remote") || "Remote", url: String(j.url ?? ""),
    posted_at: typeof j.publication_date === "string" ? Math.floor(Date.parse(`${j.publication_date}Z`) / 1000) || null : null,
    description: typeof j.description === "string" ? plainText(j.description).slice(0, MAX_DESCRIPTION) : null,
    employment_type: typeof j.job_type === "string" ? j.job_type.replace(/_/g, " ") : null,
  })).filter((p) => p.id && p.title && p.company && /^https:\/\//.test(p.url));
}

/** HN posts start with "Company | Role(s) | Location | ...". One posting per comment; the role part is the one with a job word. */
export function parseHnComment(hit: { objectID?: string; comment_text?: string; created_at_i?: number }): BoardPosting | null {
  const raw = hit.comment_text ?? "";
  const head = plainText(raw.split(/<p>/i)[0] ?? "").replace(/\s+/g, " ").trim();
  const parts = head.split(/\s+\|\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 3 || !hit.objectID) return null;
  const roleIdx = parts.findIndex((p, i) => i > 0 && /\b(engineer|developer|scientist|analyst|product manager|apm|intern|graduate|designer|devops|sre)\b/i.test(p));
  if (roleIdx < 0) return null;
  const location = parts.find((p, i) => i !== roleIdx && /\b(remote|onsite|on-site|hybrid|new zealand|auckland|wellington|christchurch|worldwide|anywhere|apac)\b/i.test(p)) ?? "";
  return {
    id: hit.objectID, company: (parts[0] ?? "").slice(0, 120), title: (parts[roleIdx] ?? "").slice(0, 200), location,
    url: `https://news.ycombinator.com/item?id=${hit.objectID}`, posted_at: hit.created_at_i ?? null,
    description: plainText(raw).slice(0, MAX_DESCRIPTION), employment_type: null,
  };
}

async function getJson(db: Db, fetchFn: typeof fetch, url: string): Promise<unknown> {
  db.budget.take();
  const res = await fetchFn(url, { headers: { Accept: "application/json", "User-Agent": "GRU personal job assistant" } });
  if (!res.ok || Number(res.headers.get("content-length") ?? "0") > MAX_BYTES) { await res.body?.cancel(); return null; }
  const text = await res.text();
  return text.length > MAX_BYTES ? null : JSON.parse(text);
}

/** Stores kept postings as jobs (description encrypted). Three database calls. */
export async function storeBoardJobs(env: Env, db: Db, source: "remotive" | "hn", kept: BoardPosting[], now: number): Promise<number> {
  const fresh = kept.map((p) => ({ ...p, url: canonUrl(p.url) })).slice(0, 25);
  if (!fresh.length) return 0;
  const res = await db.batch(fresh.map((p) => db.stmt(
    `INSERT INTO jobs (source, source_domain, external_id, canonical_url, title, title_norm, company, company_norm, location, employment_type, posted_at, status, first_seen_at, last_seen_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    source, source, p.id, p.url, p.title, titleNorm(p.title), p.company, normalizeName(p.company), p.location.slice(0, 120) || null, p.employment_type, p.posted_at, now, now, now, now)));
  const added = res.reduce((n, r) => n + (r.meta.changes ?? 0), 0);
  if (!added) return 0;
  const rows = await db.all<{ id: number; canonical_url: string }>("SELECT id, canonical_url FROM jobs WHERE source = ? AND first_seen_at = ? AND description_enc IS NULL", source, now);
  const byUrl = new Map(fresh.map((p) => [p.url, p]));
  const upd = [];
  for (const r of rows) { const d = byUrl.get(r.canonical_url)?.description; if (d) upd.push(db.stmt("UPDATE jobs SET description_enc = ? WHERE id = ?", await encText(env, "jobs", "description_enc", r.id, d), r.id)); }
  if (upd.length) await db.batch(upd);
  log("board_jobs", { source, added });
  return added;
}

async function due(db: Db, key: string, every: number, now: number): Promise<{ due: boolean; n: number }> {
  const row = await db.first<{ v: string }>("SELECT v FROM kv WHERE k = ?", key);
  const [at, n] = (row?.v ?? "0:0").split(":").map(Number) as [number, number];
  return { due: now - (at || 0) >= every, n: n || 0 };
}
const mark = (db: Db, key: string, now: number, n: number) => db.run("INSERT INTO kv (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v", key, `${now}:${n}`);

/** One cron step: at most one board request. Never throws. */
export async function runBoards(env: Env, db: Db, now: number, fetchFn: typeof fetch = fetch, reserve = 2, rulesIn?: SearchRules): Promise<void> {
  try {
    if (db.budget.remaining < reserve + 6) return;
    const [r, h] = await Promise.all([due(db, "board:remotive", REMOTIVE_EVERY, now), due(db, "board:hn", HN_EVERY, now)]);
    if (!r.due && !h.due) return;
    const rules = rulesIn ?? (await getRules(db));
    if (r.due) {
      const term = REMOTIVE_TERMS[r.n % REMOTIVE_TERMS.length] as string;
      await mark(db, "board:remotive", now - REMOTIVE_EVERY + Math.floor(REMOTIVE_EVERY / REMOTIVE_TERMS.length), r.n + 1); // next term soon after
      const data = await getJson(db, fetchFn, `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(term)}&limit=50`);
      if (data) await storeBoardJobs(env, db, "remotive", parseRemotive(data).filter((p) => keep(p, now, rules)), now);
      return;
    }
    // Hacker News: find this month's "Who is hiring?" thread once, then search it for one term per run.
    const term = HN_TERMS[h.n % HN_TERMS.length] as string;
    await mark(db, "board:hn", now - HN_EVERY + Math.floor(HN_EVERY / HN_TERMS.length), h.n + 1);
    let story = (await db.first<{ v: string }>("SELECT v FROM kv WHERE k = 'board:hn_story'"))?.v ?? "";
    if (!story || h.n % HN_TERMS.length === 0) {
      const s = (await getJson(db, fetchFn, "https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=5")) as { hits?: { objectID: string; title: string }[] } | null;
      const hit = s?.hits?.find((x) => /^Ask HN: Who is hiring\?/i.test(x.title));
      if (!hit) return;
      story = hit.objectID;
      await db.run("INSERT INTO kv (k, v) VALUES ('board:hn_story', ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v", story);
      if (db.budget.remaining < reserve + 4) return;
    }
    const c = (await getJson(db, fetchFn, `https://hn.algolia.com/api/v1/search?tags=comment,story_${encodeURIComponent(story)}&query=${encodeURIComponent(term)}&hitsPerPage=50`)) as { hits?: Parameters<typeof parseHnComment>[0][] } | null;
    const posts = (c?.hits ?? []).map(parseHnComment).filter((p): p is BoardPosting => p !== null);
    await storeBoardJobs(env, db, "hn", posts.filter((p) => keep(p, now, rules)), now);
  } catch (e) {
    log("boards_failed", { error: e instanceof Error ? e.name : "unknown" });
  }
}
