// The shared to-do list between GRU and Muse (docs/MUSE.md). GRU cannot call Muse: it plans tasks when Muse checks in,
// Muse answers with a source, and GRU decides what is saved, what waits for Ani and what is refused.
// A task carries company, role and ids only: never notes, resume, saved answers or descriptions.
import { z } from "zod";
import { encJson, decJson } from "./enc.ts";
import type { Db } from "../db/client.ts";
import type { Status } from "../domain/applications.ts";
import type { Env } from "../env.ts";
import { normalizeName } from "../domain/normalize.ts";

export type TaskKind = "reply_check" | "interview_details" | "interview_prep" | "job_text" | "company_research";
export type TaskStatus = "open" | "ready" | "done" | "none" | "used" | "dismissed" | "cancelled";

export interface TaskRow {
  id: number; kind: TaskKind; app_id: number | null; job_id: number | null; interview_id: number | null;
  company: string | null; role: string | null; status: TaskStatus; asked_by: string; result_enc: string | null; created_at: number; done_at: number | null;
}

export const TASK_COLS = "id, kind, app_id, job_id, interview_id, company, role, status, asked_by, result_enc, created_at, done_at";
export const MAX_OPEN = 12;
const DAY = 86400;

export const TARGET: Record<string, Status> = { rejection: "rejected", offer: "offer", interview: "interview", assessment: "assessment", application_received: "applied" };

const epoch = z.number().int().min(946684800).max(4102444800);
export const httpsUrl = z.string().trim().max(500).url().refine((u) => u.startsWith("https://"), "https only");

/** What Muse may say about an email, shared by review verdicts and "did they reply?" checks. */
export const FindingFields = {
  class: z.enum(["rejection", "offer", "interview", "assessment", "application_received", "update", "recruiter", "alert", "not_job"]),
  confidence: z.number().min(0).max(1),
  // Required, like the Workers AI second opinion (lib/aiclassify.ts). The quote itself is
  // email body text, which GRU never stores (PRIVACY.md): only its hash is kept, as audit.
  evidence_quote: z.string().trim().min(12).max(300),
  reason: z.string().trim().max(300).optional(),
  deadline_at: epoch.optional(),
  interview_at: epoch.optional(),
  interview_format: z.enum(["video", "phone", "onsite"]).optional(),
  interview_link: httpsUrl.optional(),
  interview_people: z.string().trim().max(200).optional(),
  next_action: z.string().trim().max(200).optional(),
};

const ReplyResult = z.union([
  z.object({ found: z.literal(true), gmail_id: z.string().regex(/^[A-Za-z0-9_-]{6,64}$/).optional(), ...FindingFields }),
  z.object({ found: z.literal(false), draft: z.string().trim().min(40).max(900).optional() }),
]);
const None = z.object({ found: z.literal(false) });
const DetailsResult = z.union([
  z.object({ found: z.literal(true), times: z.array(epoch).min(1).max(5), format: z.enum(["video", "phone", "onsite"]).optional(), link: httpsUrl.optional(), people: z.string().trim().max(200).optional() }),
  None,
]);
const JobTextResult = z.union([
  z.object({ found: z.literal(true), description: z.string().trim().min(200).max(30_000), source_url: httpsUrl, closing_at: epoch.optional() }),
  None,
]);
const line = z.string().trim().min(3).max(260);
const ResearchResult = z.union([
  z.object({
    found: z.literal(true), summary: z.string().trim().min(20).max(900), points: z.array(line).max(8).default([]), questions: z.array(line).max(8).default([]),
    sources: z.array(z.object({ title: z.string().trim().min(1).max(160), url: httpsUrl })).min(1).max(8),
  }),
  None,
]);
export const RESULT = { reply_check: ReplyResult, interview_details: DetailsResult, job_text: JobTextResult, interview_prep: ResearchResult, company_research: ResearchResult } as const;

/** Plain words on Muse's side of the list, so its own instructions can stay short. */
export const HOW: Record<TaskKind, string> = {
  reply_check: "Search Gmail for a reply from this company that GRU missed. If there is one, send it like a verdict (found: true). If not, send found: false with a short, plain follow-up draft (no invented facts, no sign-off name).",
  interview_details: "Open the interview email and send the offered time or times (epoch seconds), the format, the meeting link and who it is with.",
  interview_prep: "Research the company for this interview: what it does, what matters for this role, likely questions. Link every source.",
  job_text: "Find this vacancy on the company's own careers site and send the full text with its address. Send found: false if it is not there.",
  company_research: "Research this company for Ani and link every source.",
};

/** Task creation is lazy: it runs when Muse asks for work, so it costs nothing while Muse is not connected. */
export async function planTasks(db: Db, now: number, s: { stale_days: number }): Promise<void> {
  const ins = (kind: TaskKind, key: string, cols: string, from: string) =>
    `INSERT OR IGNORE INTO muse_tasks (kind, ref_key, app_id, job_id, interview_id, company, company_norm, role, created_at) SELECT '${kind}', ${key}, ${cols}, ${from}`;
  await db.batch([
    // 1. Drop what no longer matters, then anything Muse never got to in two weeks.
    db.stmt(
      `UPDATE muse_tasks SET status = 'cancelled', done_at = ?1 WHERE status = 'open' AND (
         created_at < ?2
         OR (kind = 'reply_check' AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.id = app_id AND a.status IN ('applied','assessment') AND COALESCE(a.last_event_at, a.applied_at) <= ?3))
         OR (kind = 'interview_details' AND NOT EXISTS (SELECT 1 FROM interviews i WHERE i.id = interview_id AND i.state = 'proposed' AND i.start_utc IS NULL))
         OR (kind = 'interview_prep' AND NOT EXISTS (SELECT 1 FROM interviews i WHERE i.id = interview_id AND i.state = 'scheduled' AND i.start_utc > ?1))
         OR (kind = 'job_text' AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id = job_id AND j.description_enc IS NULL AND j.status IN ('new','shortlisted','saved'))))`,
      now, now - 14 * DAY, now - s.stale_days * DAY),
    // 2. Interviews first: they are the most urgent.
    db.stmt(`${ins("interview_details", "'details:' || i.id", "i.app_id, NULL, i.id", "a.company, a.company_norm, a.role, ?1 FROM interviews i JOIN applications a ON a.id = i.app_id")}
      WHERE i.state = 'proposed' AND i.start_utc IS NULL AND i.created_at >= ?1 - ${30 * DAY} LIMIT 4`, now),
    db.stmt(`${ins("interview_prep", "'prep:' || i.id", "i.app_id, NULL, i.id", "a.company, a.company_norm, a.role, ?1 FROM interviews i JOIN applications a ON a.id = i.app_id")}
      WHERE i.state = 'scheduled' AND i.start_utc > ?1 AND i.start_utc <= ?1 + ${8 * DAY} LIMIT 4`, now),
    // 3. Quiet applications: once per silence (the key changes when something happens).
    db.stmt(`${ins("reply_check", "'reply:' || a.id || ':' || COALESCE(a.last_event_at, a.applied_at)", "a.id, NULL, NULL", "a.company, a.company_norm, a.role, ?1 FROM applications a")}
      WHERE a.status IN ('applied','assessment') AND COALESCE(a.last_event_at, a.applied_at) <= ?2 AND COALESCE(a.last_event_at, a.applied_at) >= ?1 - ${60 * DAY}
        AND NOT EXISTS (SELECT 1 FROM muse_tasks t WHERE t.ref_key = 'reply:' || a.id || ':' || COALESCE(a.last_event_at, a.applied_at))
      ORDER BY COALESCE(a.last_event_at, a.applied_at) DESC LIMIT 5`, now, now - s.stale_days * DAY),
    // 4. Good-looking jobs GRU only knows the title of.
    db.stmt(`${ins("job_text", "'text:' || j.id", "NULL, j.id, NULL", "j.company, j.company_norm, j.title, ?1 FROM jobs j LEFT JOIN job_matches m ON m.job_id = j.id AND m.resume_profile_id = (SELECT id FROM resume_profiles WHERE active = 1 LIMIT 1)")}
      WHERE j.description_enc IS NULL AND j.company IS NOT NULL AND j.status IN ('new','shortlisted','saved') AND j.dedupe_status IN ('none','not_same')
        AND j.first_seen_at >= ?1 - ${14 * DAY} AND (j.closing_at IS NULL OR j.closing_at > ?1)
        AND NOT EXISTS (SELECT 1 FROM muse_tasks t WHERE t.ref_key = 'text:' || j.id)
      ORDER BY (j.status != 'new') DESC, COALESCE(m.score, 0) DESC, j.first_seen_at DESC LIMIT 6`, now),
  ]);
}

/** Ani asks for a company to be looked into. Asking again on the same day returns the same task. */
export async function askResearch(db: Db, now: number, day: string, company: string, role: string | null): Promise<number> {
  const norm = normalizeName(company);
  const key = `research:${norm}:${day}`;
  await db.run(
    "INSERT OR IGNORE INTO muse_tasks (kind, ref_key, company, company_norm, role, asked_by, created_at) VALUES ('company_research', ?, ?, ?, ?, 'ani', ?)",
    key, company, norm, role, now);
  return (await db.first<{ id: number }>("SELECT id FROM muse_tasks WHERE ref_key = ?", key))?.id ?? 0;
}

export const encResult = (env: Env, id: number, v: unknown) => encJson(env, "muse_tasks", "result_enc", id, v);

/** For the app: the task with its decrypted result. */
export async function presentTask(env: Env, t: TaskRow) {
  return {
    id: t.id, kind: t.kind, app_id: t.app_id, job_id: t.job_id, interview_id: t.interview_id, company: t.company, role: t.role,
    status: t.status, asked_by: t.asked_by, created_at: t.created_at, done_at: t.done_at,
    result: await decJson<Record<string, unknown>>(env, "muse_tasks", "result_enc", t.id, t.result_enc),
  };
}

const STOP = new Set(["the", "and", "for", "with", "senior", "junior", "graduate", "intern", "lead", "role", "new", "zealand", "auckland"]);
/** Is this really the text of that vacancy? At least one meaningful word of the title (or the company) must be in it. */
export function looksLikeJob(text: string, title: string, company: string | null, url = ""): boolean {
  const t = text.toLowerCase();
  const words = title.toLowerCase().match(/[a-z+#]{3,}/g)?.filter((w) => !STOP.has(w)) ?? [];
  const titleHit = words.length === 0 || words.some((w) => t.includes(w));
  const co = normalizeName(company ?? "").split(" ")[0] ?? "";
  // Agencies often write "our client" and never name themselves: the ad being on their own website says who it is.
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch { /* no address given */ }
  const ownSite = co.length >= 4 && host.split(".").some((p) => p === co || p.startsWith(`${co}-`));
  return titleHit && (co.length < 3 || ownSite || t.includes(co) || words.filter((w) => t.includes(w)).length >= 2);
}

const BOARDS = /(^|\.)(seek\.(co\.nz|com|com\.au)|linkedin\.com|indeed\.com|trademe\.co\.nz|glassdoor\.[a-z.]+|jora\.com)$/i;
/** The plan is "the company's own site": job boards are not read by Muse for GRU. */
export const isJobBoard = (url: string): boolean => { try { return BOARDS.test(new URL(url).hostname); } catch { return true; } };
