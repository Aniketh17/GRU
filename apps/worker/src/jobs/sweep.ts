// Fresh-job sweep (R7a). Every cron run, with whatever call budget is left after mail and notifications:
// probe one Network company for a public job feed, sweep a couple of known feeds, fill in missing descriptions, read one
// company's "what they do" from its own site, and once a day pull companies Ani has applied to or seen hiring into Network.
// Big feeds (over WORKER_MAX_FEED_BYTES) are never downloaded here: the app sweeps them in the browser.
import type { Db } from "../db/client.ts";
import { normalizeName } from "../domain/normalize.ts";
import type { Env } from "../env.ts";
import { ATS_ALL, ATS_LIST, DEFAULT_RULES, WORKDAY_GLOBAL, parseWorkday, workdayBody, workdayJobUrl, workdayListUrl, WORKER_MAX_FEED_BYTES, aboutFromHtml, feedUrl, greenhouseJobUrl, keep, parseFeed, plainText, slugCandidates, type Ats, type Posting, type SearchRules } from "../lib/ats.ts";
import { titleNorm } from "../lib/dedupe.ts";
import { encText } from "../lib/enc.ts";
import { aucklandDate } from "../lib/timezone.ts";
import { log } from "../log/index.ts";
import { discover, type GetPage } from "../lib/careers.ts";
import { repairNames } from "./repair.ts";

const RESWEEP_SECONDS = 3 * 3600;
const PER_FEED_CALLS = 5; // 1 fetch + up to 4 database calls

export function canonUrl(u: string): string {
  try {
    const x = new URL(u);
    x.hash = "";
    for (const k of [...x.searchParams.keys()]) if (/^(utm_|ref|trk|tracking|source|lever-)/i.test(k)) x.searchParams.delete(k);
    return x.toString().replace(/\/$/, "");
  } catch { return u; }
}

export async function getRules(db: Db): Promise<SearchRules> {
  const row = await db.first<{ v: string }>("SELECT v FROM kv WHERE k = 'search_rules'");
  try {
    const r = JSON.parse(row?.v ?? "{}") as Partial<SearchRules>;
    return {
      titles: Array.isArray(r.titles) && r.titles.length ? r.titles : DEFAULT_RULES.titles,
      exclude: Array.isArray(r.exclude) ? r.exclude : DEFAULT_RULES.exclude,
      locations: Array.isArray(r.locations) && r.locations.length ? r.locations : DEFAULT_RULES.locations,
      fresh_days: typeof r.fresh_days === "number" && r.fresh_days >= 1 ? r.fresh_days : DEFAULT_RULES.fresh_days,
    };
  } catch { return DEFAULT_RULES; }
}

/** Reads at most `cap` bytes of a body, then stops (a homepage or a feed must never blow the CPU budget). */
async function readCapped(res: Response, cap: number): Promise<string | null> {
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > cap) { await res.body?.cancel(); return null; }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > cap) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.byteLength; }
  return new TextDecoder().decode(all);
}

export interface Company { id: number; name: string }

/** Every outside request counts against the per-run call budget, like mail does. */
function charged(db: Db, fetchFn: typeof fetch, url: string, init?: RequestInit): Promise<Response> {
  db.budget.take();
  return fetchFn(url, init);
}

/**
 * Stores the postings that fit Ani's search as jobs (with their description, encrypted), marks jobs that are no longer on the
 * feed as closed, and records the feed's size. `present` = every posting URL on the feed, kept or not. Four database calls.
 */
export async function ingest(env: Env, db: Db, co: Company, ats: Ats, kept: Posting[], present: Set<string> | null, total: number, now: number): Promise<number> {
  const existing = await db.all<{ id: number; canonical_url: string | null; status: string }>(
    "SELECT id, canonical_url, status FROM jobs WHERE net_company_id = ? ORDER BY id DESC LIMIT 600", co.id);
  const have = new Set(existing.map((e) => e.canonical_url));
  const fresh = kept.map((p) => ({ ...p, url: canonUrl(p.url) })).filter((p) => !have.has(p.url)).slice(0, 25);
  const norm = normalizeName(co.name);
  if (fresh.length) {
    await db.batch(fresh.map((p) => db.stmt(
      `INSERT INTO jobs (source, source_domain, external_id, canonical_url, title, title_norm, company, company_norm, location, employment_type, posted_at, status, first_seen_at, last_seen_at, created_at, updated_at, net_company_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      ats, ats, p.id, p.url, p.title.slice(0, 200), titleNorm(p.title), co.name, norm, p.location.slice(0, 120) || null, p.employment_type?.slice(0, 60) ?? null, p.posted_at, now, now, now, now, co.id)));
  }
  const presentCanon = present ? new Set([...present].map(canonUrl)) : null;
  const closed = presentCanon ? existing.filter((e) => ["new", "shortlisted", "saved"].includes(e.status) && e.canonical_url && !presentCanon.has(e.canonical_url)).map((e) => e.id) : [];
  const withDesc = fresh.filter((p) => p.description);
  const ids = withDesc.length
    ? await db.all<{ id: number; canonical_url: string }>(`SELECT id, canonical_url FROM jobs WHERE net_company_id = ? AND description_enc IS NULL AND first_seen_at = ?`, co.id, now)
    : [];
  const byUrl = new Map(ids.map((r) => [r.canonical_url, r.id]));
  const tail = [];
  for (const p of withDesc) {
    const id = byUrl.get(p.url);
    if (id) tail.push(db.stmt("UPDATE jobs SET description_enc = ? WHERE id = ?", await encText(env, "jobs", "description_enc", id, p.description as string), id));
  }
  for (let i = 0; i < closed.length; i += 90) {
    const part = closed.slice(i, i + 90);
    tail.push(db.stmt(`UPDATE jobs SET status = 'closed', updated_at = ? WHERE id IN (${part.map(() => "?").join(",")})`, now, ...part));
  }
  tail.push(db.stmt("UPDATE net_companies SET feed_status = 'found', ats = ?, feed_swept_at = ?, feed_open = ?, feed_kept = ? WHERE id = ?", ats, now, total, kept.length, co.id));
  await db.batch(tail);
  if (fresh.length || closed.length) log("feed_swept", { ats, added: fresh.length, closed: closed.length });
  return fresh.length;
}

async function sweepOne(env: Env, db: Db, co: Company & { ats: Ats; ats_slug: string; feed_open?: number | null }, rules: SearchRules, now: number, fetchFn: typeof fetch): Promise<void> {
  if (co.ats === "workday") return sweepWorkday(env, db, co, rules, now, fetchFn);
  let res: Response;
  try { res = await charged(db, fetchFn, feedUrl(co.ats, co.ats_slug), { headers: { Accept: "application/json" } }); }
  catch { res = new Response(null, { status: 599 }); }
  if (res.status === 404) { await res.body?.cancel(); await db.run("UPDATE net_companies SET feed_status = 'none', feed_checked_at = ? WHERE id = ?", now, co.id); return; }
  if (!res.ok) { await res.body?.cancel(); await db.run("UPDATE net_companies SET feed_status = 'error', feed_swept_at = ? WHERE id = ?", now, co.id); return; }
  const text = await readCapped(res, WORKER_MAX_FEED_BYTES);
  if (text === null) { await db.run("UPDATE net_companies SET feed_status = 'big', feed_checked_at = ? WHERE id = ?", now, co.id); return; }
  let all: Posting[] = [];
  try { all = parseFeed(co.ats, JSON.parse(text)); } catch { /* unreadable feed: treated as empty */ }
  await ingest(env, db, co, co.ats, all.filter((p) => keep(p, now, rules)), new Set(all.map((p) => p.url)), all.length, now);
}

/** Workday: newest 20 roles (or the 20 best "New Zealand" matches for a global employer), filtered like every other feed. */
async function sweepWorkday(env: Env, db: Db, co: Company & { ats_slug: string; feed_open?: number | null }, rules: SearchRules, now: number, fetchFn: typeof fetch): Promise<void> {
  const url = workdayListUrl(co.ats_slug);
  if (!url) { await db.run("UPDATE net_companies SET feed_status = 'error', feed_swept_at = ? WHERE id = ?", now, co.id); return; }
  const global = (co.feed_open ?? 0) > WORKDAY_GLOBAL;
  let data: { total?: number } | null = null;
  try {
    const res = await charged(db, fetchFn, url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: workdayBody(global) });
    const text = res.ok ? await readCapped(res, 400_000) : (await res.body?.cancel(), null);
    data = text ? (JSON.parse(text) as { total?: number }) : null;
  } catch { data = null; }
  if (!data) { await db.run("UPDATE net_companies SET feed_status = 'error', feed_swept_at = ? WHERE id = ?", now, co.id); return; }
  // First look at a big global site: note its size and search it for New Zealand roles on the next run instead.
  if (!global && (data.total ?? 0) > WORKDAY_GLOBAL) {
    await db.run("UPDATE net_companies SET feed_status = 'found', ats = 'workday', feed_open = ?, feed_swept_at = NULL WHERE id = ?", data.total ?? 0, co.id);
    return;
  }
  const all = parseWorkday(data, co.ats_slug, now);
  // A first look at the whole site tells GRU whether this is a global employer (then it searches for NZ roles from now on).
  const total = global ? Math.max(co.feed_open ?? 0, WORKDAY_GLOBAL + 1) : (data.total ?? all.length);
  // Only the newest page is read, so jobs further down are not "gone": never close Workday jobs from a partial list.
  await ingest(env, db, co, "workday", all.filter((p) => keep(p, now, rules)), null, total, now);
}

/** Tries likely feed names for one company. A hit is swept straight away with the body already downloaded. */
async function probeOne(env: Env, db: Db, co: Company, rules: SearchRules, now: number, fetchFn: typeof fetch, reserve: number): Promise<void> {
  const tries = slugCandidates(co.name).flatMap((slug) => ATS_LIST.map((ats) => ({ ats, slug })));
  for (const t of tries) {
    if (db.budget.remaining < reserve + PER_FEED_CALLS) return; // try the rest next run
    let res: Response;
    try { res = await charged(db, fetchFn, feedUrl(t.ats, t.slug), { headers: { Accept: "application/json" } }); }
    catch { continue; }
    if (res.status !== 200) { await res.body?.cancel(); continue; }
    const text = await readCapped(res, WORKER_MAX_FEED_BYTES);
    if (text === null) {
      await db.run("UPDATE net_companies SET ats = ?, ats_slug = ?, feed_status = 'big', feed_checked_at = ? WHERE id = ?", t.ats, t.slug, now, co.id);
      return;
    }
    let all: Posting[] = [];
    try { all = parseFeed(t.ats, JSON.parse(text)); } catch { continue; }
    await db.run("UPDATE net_companies SET ats = ?, ats_slug = ?, feed_checked_at = ? WHERE id = ?", t.ats, t.slug, now, co.id);
    await ingest(env, db, co, t.ats, all.filter((p) => keep(p, now, rules)), new Set(all.map((p) => p.url)), all.length, now);
    return;
  }
  // No feed under its name: next, look at the company's own careers page.
  await db.run("UPDATE net_companies SET feed_status = 'discover', feed_checked_at = ? WHERE id = ?", now, co.id);
}

/** Visits the company's website and careers page to see which hiring system it uses (at most 4 pages). */
async function discoverOne(db: Db, co: Company & { website: string | null }, now: number, fetchFn: typeof fetch, reserve: number): Promise<void> {
  const get: GetPage = async (url) => {
    if (db.budget.remaining < reserve + 2) return null;
    try {
      const res = await charged(db, fetchFn, url, { headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0 (compatible; GRU personal job assistant)" }, redirect: "follow" });
      if (!res.ok || !/html/i.test(res.headers.get("content-type") ?? "html")) { await res.body?.cancel(); return null; }
      const html = await readCapped(res, 350_000);
      return html === null ? null : { url: res.url || url, html };
    } catch { return null; }
  };
  const d = await discover(co.name, co.website, get);
  const status = d.ats && d.slug ? "unknown" : d.system ? "elsewhere" : "none";
  await db.run(
    "UPDATE net_companies SET feed_status = ?, ats = ?, ats_slug = ?, careers_url = COALESCE(?, careers_url), website = COALESCE(website, ?), feed_checked_at = ?, feed_swept_at = NULL WHERE id = ?",
    status, d.ats ?? d.system, d.slug, d.careers_url, d.website, now, co.id);
  log("careers_discovered", { status, system: d.ats ?? d.system ?? "none" });
}

/** Text that alert emails sometimes put where the company should be: places, job conditions, sentences, email fragments. */
export function looksLikeCompany(name: string): boolean {
  const n = name.trim();
  if (n.length < 2 || n.length > 60 || n.includes("@")) return false;
  if (n.split(/\s+/).length > 6) return false;
  if (/^(private advertiser|confidential|anonymous|undisclosed|company)$/i.test(n)) return false;
  if (/\b(full[- ]time|part[- ]time|fte|contract|permanent|casual|hybrid|on-?site|remote)\b/i.test(n)) return false;
  if (/^(north|south) island\b|^(auckland|wellington|christchurch|hamilton|dunedin|tauranga|nelson|napier)( city)?(,|\s*-|$)/i.test(n)) return false;
  if (/^(deliver|build|help|join|work|we|our|you|be)\b/i.test(n)) return false; // a sentence, not a name
  return true;
}

/** Companies Ani applied to, or saw hiring in a job alert, join Network automatically (no button to press). */
export async function importSeen(db: Db, now: number): Promise<number> {
  const [apps, jobs] = await Promise.all([
    db.all<{ company: string }>("SELECT DISTINCT company FROM applications WHERE company != '' LIMIT 150"),
    db.all<{ company: string }>("SELECT DISTINCT company FROM jobs WHERE company IS NOT NULL AND company != '' AND status IN ('new','shortlisted','saved') AND net_company_id IS NULL LIMIT 150"),
  ]);
  const seen = new Set<string>();
  const stmts = [];
  for (const [list, source, status] of [[apps, "application", "applied"], [jobs, "seen_hiring", "not_contacted"]] as const) {
    for (const r of list) {
      const norm = normalizeName(r.company);
      if (!norm || seen.has(norm) || !looksLikeCompany(r.company)) continue;
      seen.add(norm);
      stmts.push(db.stmt("INSERT INTO net_companies (name, name_norm, priority, status, source, created_at, updated_at) VALUES (?, ?, 2, ?, ?, ?, ?) ON CONFLICT(name_norm) DO NOTHING", r.company, norm, status, source, now, now));
    }
  }
  let added = 0;
  for (let i = 0; i < stmts.length; i += 50) added += (await db.batch(stmts.slice(i, i + 50))).reduce((n, r) => n + (r.meta.changes ?? 0), 0);
  return added;
}

/** One cron step. Never throws: a failed sweep must not stop mail or reminders. */
export async function runSweep(env: Env, db: Db, now: number, fetchFn: typeof fetch = fetch, reserve = 2): Promise<void> {
  try {
    if (db.budget.remaining < reserve + 4) return;
    const today = aucklandDate(now);
    const [rules, flags] = await Promise.all([
      getRules(db),
      db.first<{ v: string }>("SELECT v FROM kv WHERE k = 'net_autoimport'"),
    ]);
    if (flags?.v !== today && db.budget.remaining >= reserve + 4) {
      await importSeen(db, now);
      await db.run("INSERT INTO kv (k, v) VALUES ('net_autoimport', ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v", today);
    }

    await repairNames(db);
    const [probe, due, about, toDiscover] = await Promise.all([
      db.first<Company>("SELECT id, name FROM net_companies WHERE feed_status = 'unknown' ORDER BY (ats IS NULL), priority, id LIMIT 1"),
      db.all<Company & { ats: Ats; ats_slug: string; feed_open: number | null }>(
        "SELECT id, name, ats, ats_slug, feed_open FROM net_companies WHERE feed_status IN ('found','error') AND ats IS NOT NULL AND ats_slug IS NOT NULL AND COALESCE(feed_swept_at, 0) < ? ORDER BY COALESCE(feed_swept_at, 0) LIMIT 2", now - RESWEEP_SECONDS),
      db.first<{ id: number; website: string }>("SELECT id, website FROM net_companies WHERE website IS NOT NULL AND about_checked_at IS NULL LIMIT 1"),
      db.first<Company & { website: string | null }>("SELECT id, name, website FROM net_companies WHERE feed_status = 'discover' ORDER BY priority, id LIMIT 1"),
    ]);

    // A company with a careers link Ani pasted already knows its feed: sweep it now.
    if (probe && db.budget.remaining >= reserve + PER_FEED_CALLS) {
      const known = await db.first<{ ats: Ats | null; ats_slug: string | null; feed_open: number | null }>("SELECT ats, ats_slug, feed_open FROM net_companies WHERE id = ?", probe.id);
      if (known?.ats && known.ats_slug && (ATS_ALL as readonly string[]).includes(known.ats)) await sweepOne(env, db, { ...probe, ats: known.ats, ats_slug: known.ats_slug, feed_open: known.feed_open }, rules, now, fetchFn);
      else await probeOne(env, db, probe, rules, now, fetchFn, reserve);
    }
    for (const co of due) {
      if (db.budget.remaining < reserve + PER_FEED_CALLS) break;
      await sweepOne(env, db, co, rules, now, fetchFn);
    }
    if (toDiscover && db.budget.remaining >= reserve + 7) await discoverOne(db, toDiscover, now, fetchFn, reserve + 1);
    const nodesc = db.budget.remaining >= reserve + 3 ? await db.all<{ id: number; external_id: string; source: string; ats_slug: string }>(
      `SELECT j.id, j.external_id, j.source, c.ats_slug FROM jobs j JOIN net_companies c ON c.id = j.net_company_id
       WHERE j.description_enc IS NULL AND j.source IN ('greenhouse','workday') AND j.status IN ('new','shortlisted','saved') AND j.external_id IS NOT NULL ORDER BY j.id DESC LIMIT 3`) : [];
    // Greenhouse lists jobs without their text: fetch the full posting for new ones, so they are scored on the real description.
    for (const j of nodesc) {
      if (db.budget.remaining < reserve + 2) break;
      try {
        const url = j.source === "workday" ? workdayJobUrl(j.ats_slug, j.external_id) : greenhouseJobUrl(j.ats_slug, j.external_id);
        if (!url) continue;
        const res = await charged(db, fetchFn, url, { headers: { Accept: "application/json" } });
        const text = res.ok ? await readCapped(res, 300_000) : (await res.body?.cancel(), null);
        const parsed = text ? (JSON.parse(text) as { content?: string; jobPostingInfo?: { jobDescription?: string } }) : null;
        const content = parsed?.content ?? parsed?.jobPostingInfo?.jobDescription ?? null;
        await db.run("UPDATE jobs SET description_enc = ? WHERE id = ?", await encText(env, "jobs", "description_enc", j.id, content ? plainText(content) : "(No description published.)"), j.id);
      } catch { /* next run */ }
    }
    if (about && db.budget.remaining >= reserve + 2) {
      let text: string | null = null;
      try {
        const res = await charged(db, fetchFn, about.website, { headers: { Accept: "text/html" }, redirect: "follow" });
        const html = res.ok ? await readCapped(res, 400_000) : (await res.body?.cancel(), null);
        text = html ? aboutFromHtml(html) : null;
      } catch { /* unreachable site */ }
      await db.run("UPDATE net_companies SET about_enc = ?, about_checked_at = ? WHERE id = ?", text ? await encText(env, "net_companies", "about_enc", about.id, text) : null, now, about.id);
    }
  } catch (e) {
    log("sweep_failed", { error: e instanceof Error ? e.name : "unknown" });
  }
}
