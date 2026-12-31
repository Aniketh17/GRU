// Resume profiles + job vacancies + deterministic 100-point matching + Apply Tomorrow queue (spec section 10).
// Vacancies are added by the user (paste or URL). Gmail runs on the metadata scope, so alert bodies are never read.
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../app.ts";
import type { Db } from "../db/client.ts";
import { nowSec, type Env } from "../env.ts";
import { safeJson } from "../http/hygiene.ts";
import { decJson, decText, encJson, encText } from "../lib/enc.ts";
import { extractResumeFacts, scoreJob, type MatchResult, type ResumeFacts } from "../jobs/scoring.ts";
import { normalizeName } from "../domain/normalize.ts";
import { log } from "../log/index.ts";
import { getSettings } from "./settings.ts";
import { refreshDedupe, titleNorm } from "../lib/dedupe.ts";
import { DEFAULT_PROFILE, judgeJob, type CompanyHistory, type Profile, type Verdict } from "../jobs/verdict.ts";

export const resumeRoutes = new Hono<AppEnv>();
export const jobRoutes = new Hono<AppEnv>();

// ---------------------------------------------------------------- resume profiles
const ResumeBody = z.object({ label: z.string().min(1).max(120), text: z.string().min(50).max(40_000) });

interface ResumeRow { id: number; version: number; label: string; resume_text_enc: string; structured_json_enc: string | null; active: number; created_at: number }

resumeRoutes.get("/", async (c) => {
  const rows = await c.get("db").all<ResumeRow>("SELECT id, version, label, resume_text_enc, structured_json_enc, active, created_at FROM resume_profiles ORDER BY version DESC LIMIT 20");
  const items = await Promise.all(
    rows.map(async (r) => {
      const facts = await decJson<ResumeFacts>(c.env, "resume_profiles", "structured_json_enc", r.id, r.structured_json_enc);
      return { id: r.id, version: r.version, label: r.label, active: r.active === 1, created_at: r.created_at, skills: facts?.skills.map((s) => s.skill) ?? [] };
    }),
  );
  return c.json({ items });
});

resumeRoutes.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const r = await c.get("db").first<ResumeRow>("SELECT id, version, label, resume_text_enc, structured_json_enc, active, created_at FROM resume_profiles WHERE id = ?", id);
  if (!r) return c.json({ error: "not_found" }, 404);
  const lx = await c.get("db").first<{ latex_enc: string | null }>("SELECT latex_enc FROM resume_profiles WHERE id = ?", id);
  return c.json({ id: r.id, label: r.label, version: r.version, active: r.active === 1, text: await decText(c.env, "resume_profiles", "resume_text_enc", r.id, r.resume_text_enc), latex: await decText(c.env, "resume_profiles", "latex_enc", r.id, lx?.latex_enc ?? null) });
});

// The LaTeX source of a resume version: tailored copies are built from it (on the device) for Overleaf.
resumeRoutes.put("/:id/latex", async (c) => {
  const id = Number(c.req.param("id"));
  const b = z.object({ latex: z.string().max(80_000) }).safeParse(await safeJson(c.req));
  if (!b.success || !Number.isInteger(id)) return c.json({ error: "bad_request" }, 400);
  const db = c.get("db");
  if (!(await db.first("SELECT id FROM resume_profiles WHERE id = ?", id))) return c.json({ error: "not_found" }, 404);
  const v = b.data.latex.trim();
  if (v && !/\\begin\{document\}/.test(v)) return c.json({ error: "not_latex" }, 422);
  await db.run("UPDATE resume_profiles SET latex_enc = ? WHERE id = ?", v ? await encText(c.env, "resume_profiles", "latex_enc", id, v) : null, id);
  return c.json({ ok: true });
});

async function saveResume(env: Env, db: Db, id: number, text: string, label: string, now: number) {
  const facts = extractResumeFacts(text);
  await db.run(
    "UPDATE resume_profiles SET label = ?, resume_text_enc = ?, structured_json_enc = ?, updated_at = ? WHERE id = ?",
    label, await encText(env, "resume_profiles", "resume_text_enc", id, text), await encJson(env, "resume_profiles", "structured_json_enc", id, facts), now, id,
  );
}

resumeRoutes.post("/", async (c) => {
  const body = ResumeBody.safeParse(await safeJson(c.req));
  if (!body.success) return c.json({ error: "bad_request" }, 400);
  const db = c.get("db");
  const now = nowSec();
  const ver = await db.first<{ v: number | null }>("SELECT MAX(version) AS v FROM resume_profiles");
  const ins = await db.first<{ id: number }>(
    "INSERT INTO resume_profiles (version, label, resume_text_enc, active, created_at, updated_at) VALUES (?, ?, 'pending', 0, ?, ?) RETURNING id",
    (ver?.v ?? 0) + 1, body.data.label, now, now,
  );
  const id = (ins as { id: number }).id;
  await saveResume(c.env, db, id, body.data.text, body.data.label, now);
  await db.batch([db.stmt("UPDATE resume_profiles SET active = 0"), db.stmt("UPDATE resume_profiles SET active = 1 WHERE id = ?", id)]);
  log("resume_saved", { id });
  return c.json({ id }, 201);
});

resumeRoutes.patch("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const body = ResumeBody.safeParse(await safeJson(c.req));
  if (!body.success || !Number.isInteger(id)) return c.json({ error: "bad_request" }, 400);
  const db = c.get("db");
  if (!(await db.first("SELECT id FROM resume_profiles WHERE id = ?", id))) return c.json({ error: "not_found" }, 404);
  await saveResume(c.env, db, id, body.data.text, body.data.label, nowSec());
  return c.json({ ok: true });
});

resumeRoutes.post("/:id/activate", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.get("db");
  if (!(await db.first("SELECT id FROM resume_profiles WHERE id = ?", id))) return c.json({ error: "not_found" }, 404);
  await db.batch([db.stmt("UPDATE resume_profiles SET active = 0"), db.stmt("UPDATE resume_profiles SET active = 1 WHERE id = ?", id)]);
  return c.json({ ok: true });
});

resumeRoutes.delete("/:id", async (c) => {
  await c.get("db").run("DELETE FROM resume_profiles WHERE id = ?", Number(c.req.param("id")));
  return c.json({ deleted: true });
});

// ---------------------------------------------------------------- scoring plumbing
export interface ActiveResume { id: number; text: string; facts: ResumeFacts }

export async function activeResume(env: Env, db: Db): Promise<ActiveResume | null> {
  const r = await db.first<ResumeRow>("SELECT id, version, label, resume_text_enc, structured_json_enc, active, created_at FROM resume_profiles WHERE active = 1 LIMIT 1");
  if (!r) return null;
  const text = await decText(env, "resume_profiles", "resume_text_enc", r.id, r.resume_text_enc);
  if (!text) return null;
  const facts = (await decJson<ResumeFacts>(env, "resume_profiles", "structured_json_enc", r.id, r.structured_json_enc)) ?? extractResumeFacts(text);
  return { id: r.id, text, facts };
}

interface JobRow {
  id: number; source: string; title: string; company: string | null; location: string | null; work_arrangement: string | null;
  employment_type: string | null; canonical_url: string | null; closing_at: number | null; description_enc: string | null;
  status: string; first_seen_at: number; source_account_id: number | null; source_gmail_id: string | null;
  dedupe_status: string; dedupe_reason: string | null; applied_app_id: number | null;
}
const JOB_COLS = "id, source, title, company, location, work_arrangement, employment_type, canonical_url, closing_at, description_enc, status, first_seen_at, source_account_id, source_gmail_id, dedupe_status, dedupe_reason, applied_app_id";

export async function getProfile(db: Db): Promise<Profile> {
  const row = await db.first<{ v: string }>("SELECT v FROM kv WHERE k = 'profile'");
  try { return { ...DEFAULT_PROFILE, ...(JSON.parse(row?.v ?? "{}") as Partial<Profile>) }; } catch { return DEFAULT_PROFILE; }
}

/** What a verdict needs besides the job: Ani's profile and, per company, recent applications and fast rejections (one query). */
export interface VerdictCtx { profile: Profile; history: Map<string, CompanyHistory> }
export async function verdictContext(db: Db, now: number): Promise<VerdictCtx> {
  const [profile, rows] = await Promise.all([
    getProfile(db),
    db.all<{ company_norm: string; applied_at: number | null; rej_at: number | null }>(
      "SELECT a.company_norm, a.applied_at, (SELECT MIN(e.at) FROM events e WHERE e.app_id = a.id AND e.type = 'status:rejected' AND e.undone = 0) AS rej_at FROM applications a LIMIT 1000"),
  ]);
  const history = new Map<string, CompanyHistory>();
  for (const r of rows) {
    const h = history.get(r.company_norm) ?? { recent: 0, autoScreen: false };
    if (r.applied_at && r.applied_at >= now - 30 * 86400) h.recent++;
    if (r.applied_at && r.rej_at && r.rej_at - r.applied_at < 86400) h.autoScreen = true;
    history.set(r.company_norm, h);
  }
  return { profile, history };
}

async function scoreAndSave(env: Env, db: Db, resume: ActiveResume, j: JobRow, now: number, ctx?: VerdictCtx): Promise<MatchResult> {
  const description = await decText(env, "jobs", "description_enc", j.id, j.description_enc);
  const m = scoreJob(resume.text, resume.facts, { title: j.title, company: j.company, location: j.location, work_arrangement: j.work_arrangement, employment_type: j.employment_type, description });
  // A verdict needs the real posting: a title from a job alert gets none until the description is known.
  let v: Verdict | null = null;
  if (description && description.length >= 200) {
    const c = ctx ?? (await verdictContext(db, now));
    v = judgeJob(resume.text, resume.facts, { title: j.title, company: j.company, description }, c.profile, c.history.get(normalizeName(j.company ?? "")) ?? { recent: 0, autoScreen: false });
  }
  const aadId = `${j.id}:${resume.id}`;
  const c = m.components;
  await db.run(
    `INSERT INTO job_matches (job_id, resume_profile_id, score, band, skills_score, role_score, experience_score, education_score, location_score, work_type_score, domain_score,
       evidence_json_enc, gaps_json_enc, confidence, scored_at, verdict, verdict_rank, verdict_reason, verdict_json_enc) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(job_id, resume_profile_id) DO UPDATE SET score=excluded.score, band=excluded.band, skills_score=excluded.skills_score, role_score=excluded.role_score,
       experience_score=excluded.experience_score, education_score=excluded.education_score, location_score=excluded.location_score, work_type_score=excluded.work_type_score,
       domain_score=excluded.domain_score, evidence_json_enc=excluded.evidence_json_enc, gaps_json_enc=excluded.gaps_json_enc, confidence=excluded.confidence, scored_at=excluded.scored_at,
       verdict=excluded.verdict, verdict_rank=excluded.verdict_rank, verdict_reason=excluded.verdict_reason, verdict_json_enc=excluded.verdict_json_enc`,
    j.id, resume.id, m.score, m.band, c.skills, c.role, c.experience, c.education, c.location, c.work_type, c.domain,
    await encJson(env, "job_matches", "evidence_json_enc", aadId, { matched: m.matched, explanation: m.explanation, provisional: m.provisional }),
    await encJson(env, "job_matches", "gaps_json_enc", aadId, m.gaps), m.confidence, now,
    v?.verdict ?? null, v?.rank ?? 1, v?.reason ?? null, v ? await encJson(env, "job_matches", "verdict_json_enc", aadId, { must: v.must, flags: v.flags }) : null,
  );
  return m;
}

/** Judges one vacancy again after its text arrived. */
export async function rescoreJob(env: Env, db: Db, id: number, now: number): Promise<void> {
  const [resume, j] = await Promise.all([activeResume(env, db), db.first<JobRow>(`SELECT ${JOB_COLS} FROM jobs WHERE id = ?`, id)]);
  if (resume && j) await scoreAndSave(env, db, resume, j, now);
}

/** Scores up to `limit` vacancies that have no match for the active resume yet (CPU-bounded; Workers Free = 10 ms). */
async function scorePending(env: Env, db: Db, resume: ActiveResume, now: number, limit = 12): Promise<number> {
  const rows = await db.all<JobRow>(
    `SELECT ${JOB_COLS} FROM jobs j WHERE status NOT IN ('dismissed','expired','closed') AND NOT EXISTS
       (SELECT 1 FROM job_matches m WHERE m.job_id = j.id AND m.resume_profile_id = ?) LIMIT ?`,
    resume.id, limit,
  );
  const ctx = rows.length ? await verdictContext(db, now) : undefined;
  for (const r of rows) await scoreAndSave(env, db, resume, r, now, ctx);
  return rows.length;
}

/** Scores any not-yet-scored vacancies (bounded) so a brief or a chat answer can quote real scores. */
export async function ensureScored(env: Env, db: Db, now: number, limit = 8): Promise<void> {
  const resume = await activeResume(env, db);
  if (resume) await scorePending(env, db, resume, now, limit);
}

interface ListRow extends JobRow { posted_at: number | null; total?: number; score: number | null; band: string | null; confidence: string | null; decision: string | null; verdict: string | null; verdict_reason: string | null }

const present = (r: ListRow) => ({
  id: r.id, title: r.title, company: r.company, location: r.location, work_arrangement: r.work_arrangement, employment_type: r.employment_type,
  source: r.source, url: r.canonical_url, closing_at: r.closing_at, status: r.status, first_seen_at: r.first_seen_at, posted_at: r.posted_at,
  score: r.score, band: r.band, confidence: r.confidence, verdict: r.verdict, verdict_reason: r.verdict_reason,
  dedupe: r.dedupe_status === "likely_applied" || r.dedupe_status === "confirmed" ? { status: r.dedupe_status, reason: r.dedupe_reason, app_id: r.applied_app_id } : null,
  alert: r.source_account_id && r.source_gmail_id ? { account_id: r.source_account_id, gmail_id: r.source_gmail_id } : null,
});

const LIST_SQL = `SELECT ${JOB_COLS.split(", ").map((c) => `j.${c}`).join(", ")}, j.posted_at, m.score, m.band, m.confidence, m.decision, m.verdict, m.verdict_reason
  FROM jobs j LEFT JOIN job_matches m ON m.job_id = j.id AND m.resume_profile_id = (SELECT id FROM resume_profiles WHERE active = 1 LIMIT 1)`;

// Lists never need the ad's text, which is by far the biggest column.
const LIST_LIGHT = LIST_SQL.replace("j.description_enc", "NULL AS description_enc, COUNT(*) OVER () AS total");

// ---------------------------------------------------------------- filters shared by Apply today and Other jobs
const POSTED = "COALESCE(j.posted_at, j.first_seen_at)"; // alert emails give no posting date: the day of the alert stands in
const BOARD_SOURCES = ["linkedin", "indeed", "seek", "trademe"] as const;
const PLACES: Record<string, string[]> = {
  auckland: ["auckland", "manukau", "north shore", "waitakere"], wellington: ["wellington", "lower hutt", "upper hutt", "porirua"],
  christchurch: ["christchurch", "canterbury"], waikato: ["waikato", "hamilton"], bop: ["bay of plenty", "tauranga", "rotorua"], otago: ["otago", "dunedin", "queenstown"],
};
const Filters = z.object({
  sort: z.enum(["score", "newest", "closing"]).catch("score"),
  min: z.coerce.number().int().min(0).max(100).optional().catch(undefined),
  days: z.coerce.number().int().min(1).max(365).optional().catch(undefined),
  place: z.enum(["auckland", "wellington", "christchurch", "waikato", "bop", "otago"]).optional().catch(undefined),
  source: z.enum([...BOARD_SOURCES, "company"]).optional().catch(undefined),
  work: z.enum(["remote", "hybrid", "onsite"]).optional().catch(undefined),
  q: z.string().trim().max(80).optional().catch(undefined),
});
type JobFilters = z.infer<typeof Filters>;

/** The filters as SQL, every value bound. `min` is left to the caller because each list has its own default. */
function filterSql(f: JobFilters, now: number): { where: string[]; params: (string | number)[]; order: string } {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (f.days) { where.push(`${POSTED} >= ?`); params.push(now - f.days * 86400); }
  if (f.place) { const p = PLACES[f.place] as string[]; where.push(`(${p.map(() => "j.location LIKE ?").join(" OR ")})`); params.push(...p.map((x) => `%${x}%`)); }
  if (f.source === "company") where.push("j.source IN ('ashby','greenhouse','lever','workday','workable','smartrecruiters')");
  else if (f.source) { where.push("j.source = ?"); params.push(f.source); }
  // LinkedIn puts it in the place instead: "Auckland (Hybrid)".
  if (f.work) { where.push("(j.work_arrangement = ? OR j.location LIKE ?)"); params.push(f.work, f.work === "onsite" ? "%on-site%" : `%${f.work}%`); }
  if (f.q) { where.push("(INSTR(LOWER(j.title), ?) > 0 OR INSTR(LOWER(COALESCE(j.company, '')), ?) > 0)"); params.push(f.q.toLowerCase(), f.q.toLowerCase()); }
  const byScore = "COALESCE(m.score, -1) DESC, COALESCE(m.verdict_rank, 1) ASC";
  if (f.sort === "closing") params.push(now);
  const order = f.sort === "newest" ? `${POSTED} DESC, ${byScore}`
    : f.sort === "closing" ? `CASE WHEN j.closing_at > ? THEN j.closing_at ELSE 9999999999 END ASC, ${byScore}`
    : `${byScore}, COALESCE(j.closing_at, 9999999999) ASC, ${POSTED} DESC`;
  return { where, params, order };
}

/** Ready to apply: suitable, open, not applied/dismissed, has a URL. The highest score is always first (Ani, 2026-12-31). */
export async function applyTomorrow(db: Db, now: number, threshold: number, limit = 50, filters: JobFilters = { sort: "score" }): Promise<ReturnType<typeof present>[]> {
  const f = filterSql(filters, now);
  const rows = await db.all<ListRow>(
    `${LIST_LIGHT} WHERE j.status IN ('new','shortlisted','saved') AND j.dedupe_status IN ('none','not_same') AND m.score >= ? AND COALESCE(m.verdict, '') != 'skip' AND j.canonical_url IS NOT NULL
       AND (j.closing_at IS NULL OR j.closing_at > ?)${f.where.map((w) => ` AND ${w}`).join("")}
     ORDER BY ${f.order} LIMIT ?`,
    Math.max(threshold, filters.min ?? 0), now, ...f.params, limit,
  );
  return rows.map(present);
}

jobRoutes.get("/queue", async (c) => {
  const db = c.get("db");
  const now = nowSec();
  const resume = await activeResume(c.env, db);
  if (resume) await scorePending(c.env, db, resume, now);
  await refreshDedupe(db);
  const s = await getSettings(db);
  const likely = await db.all<ListRow>(`${LIST_LIGHT} WHERE j.status IN ('new','shortlisted','saved') AND j.dedupe_status IN ('likely_applied','confirmed') ORDER BY j.first_seen_at DESC LIMIT 30`);
  return c.json({ has_resume: Boolean(resume), threshold: s.shortlist_threshold, items: await applyTomorrow(db, now, s.shortlist_threshold, 100, Filters.parse(c.req.query())), likely_applied: likely.map(present) });
});

jobRoutes.get("/", async (c) => {
  const db = c.get("db");
  const now = nowSec();
  const status = c.req.query("status") ?? "open";
  const band = c.req.query("band");
  const resume = await activeResume(c.env, db);
  if (resume) await scorePending(c.env, db, resume, now);
  await refreshDedupe(db);
  const where: string[] = [];
  const params: (string | number)[] = [];
  // Other jobs shows only good matches (Ani, 2026-12-01): at or above the shortlist score (65 by default).
  const f = Filters.parse(c.req.query());
  const threshold = (await getSettings(db)).shortlist_threshold;
  const minScore = f.min ?? threshold; // a lower score can be asked for
  // Without a resume nothing has a score yet, so nothing is hidden.
  if (status === "open") { where.push(`j.status IN ('new','shortlisted','saved') AND j.dedupe_status IN ('none','not_same') AND COALESCE(m.verdict, '') != 'skip'${resume ? " AND m.score >= ?" : ""}`); if (resume) params.push(minScore); }
  else if (status === "skipped") where.push("j.status IN ('new','shortlisted','saved') AND m.verdict = 'skip'");
  else if (status !== "all" && status !== "skipped") { where.push("j.status = ?"); params.push(status); }
  if (band) { where.push("m.band = ?"); params.push(band); }
  if (status !== "open" && f.min) { where.push("m.score >= ?"); params.push(f.min); }
  const sql = filterSql(f, now);
  where.push(...sql.where);
  const rows = await db.all<ListRow>(`${LIST_LIGHT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY ${sql.order} LIMIT 100`, ...params, ...sql.params);
  return c.json({ has_resume: Boolean(resume), threshold, total: rows[0]?.total ?? 0, items: rows.map(present) });
});

const JobBody = z.object({
  title: z.string().min(1).max(200),
  company: z.string().max(160).optional(),
  location: z.string().max(120).optional(),
  work_arrangement: z.enum(["remote", "hybrid", "onsite"]).optional(),
  employment_type: z.string().max(60).optional(),
  url: z.string().url().max(1000).optional(),
  description: z.string().max(30_000).optional(),
  closing_at: z.number().int().min(0).max(4_102_444_800).optional(),
  source: z.string().max(40).default("manual"),
});

const canonical = (u: string): string => {
  const x = new URL(u);
  x.hash = "";
  for (const k of [...x.searchParams.keys()]) if (/^(utm_|ref|trk|tracking)/i.test(k)) x.searchParams.delete(k);
  return x.toString().replace(/\/$/, "");
};

jobRoutes.post("/", async (c) => {
  const body = JobBody.safeParse(await safeJson(c.req));
  if (!body.success) return c.json({ error: "bad_request" }, 400);
  const v = body.data;
  const db = c.get("db");
  const now = nowSec();
  const url = v.url ? canonical(v.url) : null;
  const norm = v.company ? normalizeName(v.company) : null;
  const dup = url
    ? await db.first<{ id: number }>("SELECT id FROM jobs WHERE canonical_url = ?", url)
    : norm
      ? await db.first<{ id: number }>("SELECT id FROM jobs WHERE company_norm = ? AND LOWER(title) = LOWER(?)", norm, v.title)
      : null;
  if (dup) return c.json({ id: dup.id, duplicate: true }, 200);
  const ins = await db.first<{ id: number }>(
    `INSERT INTO jobs (source, title, title_norm, company, company_norm, location, work_arrangement, employment_type, canonical_url, closing_at, status, first_seen_at, last_seen_at, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?, 'new', ?,?,?,?) RETURNING id`,
    v.source, v.title, titleNorm(v.title), v.company ?? null, norm, v.location ?? null, v.work_arrangement ?? null, v.employment_type ?? null, url, v.closing_at ?? null, now, now, now, now,
  );
  const id = (ins as { id: number }).id;
  if (v.description) await db.run("UPDATE jobs SET description_enc = ? WHERE id = ?", await encText(c.env, "jobs", "description_enc", id, v.description), id);
  const resume = await activeResume(c.env, db);
  if (resume) {
    const row = await db.first<JobRow>(`SELECT ${JOB_COLS} FROM jobs WHERE id = ?`, id);
    if (row) await scoreAndSave(c.env, db, resume, row, now);
  }
  log("job_created", { id });
  return c.json({ id, duplicate: false }, 201);
});

jobRoutes.post("/rescore", async (c) => {
  const db = c.get("db");
  const resume = await activeResume(c.env, db);
  if (!resume) return c.json({ error: "no_resume" }, 409);
  // Rescoring is incremental: drop stale matches for old resume versions' jobs lazily via scorePending.
  const n = await scorePending(c.env, db, resume, nowSec(), 15);
  return c.json({ scored: n });
});

jobRoutes.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.get("db");
  const r = await db.first<ListRow>(`${LIST_SQL} WHERE j.id = ?`, id);
  if (!r) return c.json({ error: "not_found" }, 404);
  const resume = await activeResume(c.env, db);
  const m = resume ? await db.first<{ skills_score: number; role_score: number; experience_score: number; education_score: number; location_score: number; work_type_score: number; domain_score: number; evidence_json_enc: string; gaps_json_enc: string; verdict_json_enc: string | null }>(
    "SELECT skills_score, role_score, experience_score, education_score, location_score, work_type_score, domain_score, evidence_json_enc, gaps_json_enc, verdict_json_enc FROM job_matches WHERE job_id = ? AND resume_profile_id = ?", id, resume.id) : null;
  const aad = resume ? `${id}:${resume.id}` : "";
  return c.json({
    ...present(r),
    description: await decText(c.env, "jobs", "description_enc", id, r.description_enc),
    proof_url: (await db.first<{ proof_url: string | null }>("SELECT proof_url FROM jobs WHERE id = ?", id))?.proof_url ?? null,
    match: m
      ? {
          components: { skills: m.skills_score, role: m.role_score, experience: m.experience_score, education: m.education_score, location: m.location_score, work_type: m.work_type_score, domain: m.domain_score },
          evidence: await decJson<{ matched: { skill: string; evidence: string }[]; explanation: string; provisional: boolean }>(c.env, "job_matches", "evidence_json_enc", aad, m.evidence_json_enc),
          gaps: (await decJson<string[]>(c.env, "job_matches", "gaps_json_enc", aad, m.gaps_json_enc)) ?? [],
          verdict: await decJson<{ must: { text: string; status: string; proof: string | null }[]; flags: string[] }>(c.env, "job_matches", "verdict_json_enc", aad, m.verdict_json_enc),
        }
      : null,
  });
});

// Paste the real posting text: stored encrypted, and the score is recomputed from it (no longer provisional).
jobRoutes.put("/:id/description", async (c) => {
  const id = Number(c.req.param("id"));
  const body = z.object({ description: z.string().trim().min(20).max(30_000) }).safeParse(await safeJson(c.req));
  if (!body.success || !Number.isInteger(id)) return c.json({ error: "bad_request" }, 400);
  const db = c.get("db");
  const j = await db.first<JobRow>(`SELECT ${JOB_COLS} FROM jobs WHERE id = ?`, id);
  if (!j) return c.json({ error: "not_found" }, 404);
  const enc = await encText(c.env, "jobs", "description_enc", id, body.data.description);
  await db.run("UPDATE jobs SET description_enc = ?, updated_at = ? WHERE id = ?", enc, nowSec(), id);
  await rescoreJob(c.env, db, id, nowSec());
  return c.json({ ok: true });
});

// The link to a small piece of real work done for this job (pull request, one-page plan), to paste into the application.
jobRoutes.put("/:id/proof", async (c) => {
  const id = Number(c.req.param("id"));
  const b = z.object({ url: z.union([z.string().trim().url().max(500), z.literal("")]) }).safeParse(await safeJson(c.req));
  if (!b.success || !Number.isInteger(id)) return c.json({ error: "bad_request" }, 400);
  const r = await c.get("db").run("UPDATE jobs SET proof_url = ? WHERE id = ?", b.data.url || null, id);
  return r.meta.changes === 1 ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

const ProfileBody = z.object({
  years: z.number().int().min(0).max(40),
  salary_floor: z.number().int().min(0).max(1_000_000),
  excluded_employers: z.array(z.string().trim().min(1).max(80)).max(50),
  per_company_limit: z.number().int().min(0).max(20),
  work_rights: z.enum(["open", "resident", "sponsorship"]),
});
jobRoutes.get("/profile/me", async (c) => c.json(await getProfile(c.get("db"))));
jobRoutes.put("/profile/me", async (c) => {
  const b = ProfileBody.safeParse(await safeJson(c.req));
  if (!b.success) return c.json({ error: "bad_request" }, 400);
  const db = c.get("db");
  // Verdicts depend on the profile: drop the cached matches so every job is judged again (a few per request).
  await db.batch([db.stmt("INSERT INTO kv (k, v) VALUES ('profile', ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v", JSON.stringify(b.data)), db.stmt("DELETE FROM job_matches")]);
  return c.json(b.data);
});

const Decision = z.object({ decision: z.enum(["shortlist", "save", "dismiss", "reopen"]) });
const DECISION_STATUS = { shortlist: "shortlisted", save: "saved", dismiss: "dismissed", reopen: "new" } as const;

jobRoutes.post("/:id/decision", async (c) => {
  const id = Number(c.req.param("id"));
  const body = Decision.safeParse(await safeJson(c.req));
  if (!body.success || !Number.isInteger(id)) return c.json({ error: "bad_request" }, 400);
  const r = await c.get("db").run("UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?", DECISION_STATUS[body.data.decision], nowSec(), id);
  return r.meta.changes === 1 ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
});

const MarkApplied = z.object({ link_application_id: z.number().int().positive().optional(), create_new: z.boolean().optional() });

jobRoutes.post("/:id/mark-applied", async (c) => {
  const id = Number(c.req.param("id"));
  const body = MarkApplied.safeParse((await safeJson(c.req)) ?? {});
  if (!body.success || !Number.isInteger(id)) return c.json({ error: "bad_request" }, 400);
  const db = c.get("db");
  const j = await db.first<JobRow>(`SELECT ${JOB_COLS} FROM jobs WHERE id = ?`, id);
  if (!j) return c.json({ error: "not_found" }, 404);
  const now = nowSec();
  let appId = body.data.link_application_id ?? null;
  if (!appId && j.company && !body.data.create_new) {
    const matches = await db.all<{ id: number; company: string; role: string | null; status: string }>(
      "SELECT id, company, role, status FROM applications WHERE company_norm = ? LIMIT 5", normalizeName(j.company),
    );
    if (matches.length > 0) return c.json({ error: "ambiguous", candidates: matches }, 409);
  }
  if (!appId) {
    const ins = await db.first<{ id: number }>(
      `INSERT INTO applications (company, company_norm, role, role_norm, source, status, applied_at, last_event_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'other', 'applied', ?, ?, ?, ?) RETURNING id`,
      j.company ?? "Unknown company", normalizeName(j.company ?? "unknown company"), j.title, normalizeName(j.title), now, now, now, now,
    );
    appId = (ins as { id: number }).id;
    await db.run("INSERT INTO events (app_id, type, at, created_at) VALUES (?, 'created', ?, ?)", appId, now, now);
  }
  await db.run("UPDATE jobs SET status = 'applied', applied_app_id = ?, dedupe_status = 'confirmed', updated_at = ? WHERE id = ?", appId, now, id);
  return c.json({ ok: true, app_id: appId });
});

jobRoutes.delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.get("db");
  await db.batch([db.stmt("DELETE FROM job_matches WHERE job_id = ?", id), db.stmt("DELETE FROM muse_tasks WHERE job_id = ?", id), db.stmt("DELETE FROM jobs WHERE id = ?", id)]);
  return c.json({ deleted: true });
});
