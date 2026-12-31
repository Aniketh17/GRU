// Muse integration (Phase 1+2, docs/MUSE.md). A scoped connection key (scope 'muse',
// see routes/ext.ts) lets Ani's Muse agent read the pipeline and post classification
// verdicts for review-queue mail it read in full in Gmail. It cannot see the profile,
// resume or saved answers, send mail, or submit applications. Verdicts follow the same
// conservatism as classify/decide.ts: interview/rejection/offer are never auto-applied,
// only stored as a pre-filled recommendation for Ani's confirm in Review.
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../app.ts";
import { canAutoTransition } from "../classify/decide.ts";
import { aadFor, decryptField, keyringFromEnv } from "../crypto/envelope.ts";
import { b64urlEncode, utf8 } from "../crypto/b64.ts";
import { sha256 } from "../crypto/hmac.ts";
import { ACTIVE_STATUSES, CLOSED_STATUSES, STATUSES, type Status } from "../domain/applications.ts";
import { nowSec } from "../env.ts";
import { safeJson } from "../http/hygiene.ts";
import { log } from "../log/index.ts";
import { computeBrief } from "./brief.ts";
import { classifyMail, type MailChoice } from "./inbox.ts";
import type { Db } from "../db/client.ts";
import { decJson, encJson, encText } from "../lib/enc.ts";
import { aiPhrases } from "../lib/grounding.ts";
import { encResult, FindingFields, HOW, isJobBoard, looksLikeJob, MAX_OPEN, planTasks, RESULT, TARGET, TASK_COLS, type TaskRow } from "../lib/musetasks.ts";
import { rescoreJob } from "./jobs.ts";
import { getSettings } from "./settings.ts";

export const museRoutes = new Hono<AppEnv>();

museRoutes.get("/ping", (c) => c.json({ ok: true, scope: "muse" }));

museRoutes.get("/brief", async (c) => c.json(await computeBrief(c.get("db"), nowSec(), c.env)));

const ListQuery = z.object({
  status: z.enum([...STATUSES, "active", "closed", "all"]).default("all"),
  limit: z.coerce.number().int().min(1).max(50).default(50),
});

/** Pipeline list, plaintext columns only: notes are never decrypted for Muse. */
museRoutes.get("/applications", async (c) => {
  const q = ListQuery.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "bad_request" }, 400);
  const where = q.data.status === "active" ? `WHERE status IN (${ACTIVE_STATUSES.map(() => "?").join(",")})`
    : q.data.status === "closed" ? `WHERE status IN (${CLOSED_STATUSES.map(() => "?").join(",")})`
    : q.data.status !== "all" ? "WHERE status = ?" : "";
  const params = q.data.status === "active" ? [...ACTIVE_STATUSES]
    : q.data.status === "closed" ? [...CLOSED_STATUSES]
    : q.data.status !== "all" ? [q.data.status] : [];
  const items = await c.get("db").all(
    `SELECT id, company, role, source, status, applied_at, last_event_at, next_action, next_action_due, created_at, updated_at
     FROM applications ${where} ORDER BY COALESCE(last_event_at, applied_at, created_at) DESC, id DESC LIMIT ?`,
    ...params, q.data.limit);
  return c.json({ items });
});

/** Unresolved review queue, same shape as GET /api/review (proposal + decrypted subject/from). */
museRoutes.get("/review", async (c) => {
  const rows = await c.get("db").all<{
    id: number; kind: string; account_id: number | null; gmail_id: string | null; app_id: number | null;
    proposal_json: string | null; context_enc: string | null; created_at: number;
    company: string | null; app_status: string | null; received_at: number | null;
  }>(
    `SELECT r.id, r.kind, r.account_id, r.gmail_id, r.app_id, r.proposal_json, r.context_enc, r.created_at,
            a.company, a.status AS app_status, e.internal_date AS received_at
     FROM review_queue r
     LEFT JOIN applications a ON r.app_id = a.id
     LEFT JOIN emails_seen e ON e.account_id = r.account_id AND e.gmail_id = r.gmail_id
     WHERE r.resolved_at IS NULL
     ORDER BY r.created_at DESC
     LIMIT 50`);
  const ring = keyringFromEnv(c.env);
  const items = await Promise.all(rows.map(async (r) => {
    let context: { subject?: string; from?: string } | null = null;
    if (r.context_enc) {
      try { context = JSON.parse(await decryptField(ring, r.context_enc, aadFor("review_queue", "context", r.id))); } catch { /* leave null */ }
    }
    let proposal: unknown = null;
    if (r.proposal_json) { try { proposal = JSON.parse(r.proposal_json); } catch { /* leave null */ } }
    return {
      id: r.id, kind: r.kind, accountId: r.account_id, gmailId: r.gmail_id, appId: r.app_id,
      company: r.company, appStatus: r.app_status, proposal, context,
      createdAt: r.created_at, receivedAt: r.received_at,
    };
  }));
  return c.json({ items });
});

const JobsQuery = z.object({
  status: z.enum(["new", "shortlisted", "saved"]).default("new"),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

/** New vacancies with GRU's score/verdict. Descriptions stay encrypted and are not exposed. */
museRoutes.get("/jobs", async (c) => {
  const q = JobsQuery.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "bad_request" }, 400);
  const items = await c.get("db").all(
    `SELECT j.id, j.title, j.company, j.location, j.work_arrangement, j.employment_type, j.source,
            j.canonical_url AS url, j.closing_at, j.status, j.first_seen_at,
            m.score, m.band, m.confidence, m.verdict, m.verdict_reason
     FROM jobs j
     LEFT JOIN job_matches m ON m.job_id = j.id
       AND m.resume_profile_id = (SELECT id FROM resume_profiles WHERE active = 1 LIMIT 1)
     WHERE j.status = ?
     ORDER BY COALESCE(m.verdict_rank, 1) ASC, COALESCE(m.score, -1) DESC, j.first_seen_at DESC
     LIMIT ?`,
    q.data.status, q.data.limit);
  return c.json({ items });
});

// ---------------------------------------------------------------- verdict write-back
const VerdictBody = z.object({
  app_id: z.number().int().positive().optional(),
  create: z.object({ company: z.string().trim().min(1).max(160), role: z.string().trim().max(200).optional() }).optional(),
  ...FindingFields,
}).refine((v) => !(v.app_id && v.create), { message: "app_id_or_create" });

/** Classes that move an application to a status Ani must confirm himself (decide.ts). */
const HIGH_IMPACT = new Set(["rejection", "offer", "interview"]);

type Finding = z.infer<z.ZodObject<typeof FindingFields>>;

/** The plaintext part of a suggestion. The meeting link and names are email content: they go into the encrypted context instead. */
async function buildProposal(v: Finding, appId: number | null, create: { company: string; role?: string | undefined } | null, now: number) {
  return {
    class: v.class, suggested: TARGET[v.class] ?? null, company: create?.company ?? null, source: "muse",
    reason: `Muse (${Math.round(v.confidence * 100)}%): ${v.reason ?? v.class.replace(/_/g, " ")}`.slice(0, 300),
    confidence: v.confidence, evidence_sha256: b64urlEncode(await sha256(utf8.encode(v.evidence_quote))),
    app_id: appId, create, deadline_at: v.deadline_at ?? null, interview_at: v.interview_at ?? null,
    interview_format: v.interview_format ?? null, next_action: v.next_action ?? null, at: now,
  };
}

/** Puts the suggestion on a review item: Ani's Confirm applies it (routes/review.ts, action "accept"). */
async function recommend(c: { env: AppEnv["Bindings"] }, db: Db, reviewId: number, v: Finding, proposal: { app_id: number | null }, now: number): Promise<void> {
  const row = await db.first<{ context_enc: string | null }>("SELECT context_enc FROM review_queue WHERE id = ?", reviewId);
  let context = row?.context_enc ?? null;
  if (v.interview_link || v.interview_people) {
    const old = (await decJson<Record<string, unknown>>(c.env, "review_queue", "context", reviewId, context)) ?? {};
    context = await encJson(c.env, "review_queue", "context", reviewId, { ...old, interview_link: v.interview_link ?? null, interview_people: v.interview_people ?? null });
  }
  await db.run(
    "UPDATE review_queue SET proposal_json = ?, app_id = COALESCE(?, app_id), context_enc = ?, muse_at = ? WHERE id = ? AND resolved_at IS NULL",
    JSON.stringify(proposal), proposal.app_id, context, now, reviewId);
  log("muse_verdict_recommended", { id: reviewId, kind: v.class });
}

/**
 * May this verdict apply itself, mirroring decide.ts thresholds? High-impact classes,
 * recruiter outreach and anything below threshold become a recommendation instead.
 */
function mayAutoApply(cls: string, confidence: number, appStatus: Status | null, creating: boolean): boolean {
  if (HIGH_IMPACT.has(cls) || cls === "recruiter") return false;
  // Only an application confirmation may create an application by itself.
  if (creating) return cls === "application_received" && confidence >= 0.85;
  if (cls === "assessment") return confidence >= 0.9 && appStatus !== null && canAutoTransition(appStatus, "assessment");
  if (cls === "application_received") {
    // Link only: classifyMail would otherwise move a later-stage application back to 'applied'.
    return confidence >= 0.8 && appStatus === "applied";
  }
  // "Not job related" deletes the subject and sender and cannot be undone: always Ani's call (2026-12-31).
  if (cls === "not_job") return false;
  return confidence >= 0.8; // update / alert: link only, no status change
}

museRoutes.post("/review/:id/verdict", async (c) => {
  const id = Number(c.req.param("id"));
  const b = VerdictBody.safeParse(await safeJson(c.req));
  if (!b.success || !Number.isInteger(id) || id <= 0) return c.json({ error: "bad_request" }, 400);
  const v = b.data;
  const db = c.get("db");
  const item = await db.first<{ app_id: number | null; account_id: number | null; gmail_id: string | null; resolved_at: number | null }>(
    "SELECT app_id, account_id, gmail_id, resolved_at FROM review_queue WHERE id = ?", id);
  if (!item) return c.json({ error: "not_found" }, 404);
  if (item.resolved_at !== null) return c.json({ error: "already_resolved" }, 409);
  if (!item.account_id || !item.gmail_id) return c.json({ error: "no_email" }, 409);

  const appId = v.app_id ?? item.app_id ?? null;
  let appStatus: Status | null = null;
  if (appId) {
    const app = await db.first<{ status: Status }>("SELECT status FROM applications WHERE id = ?", appId);
    if (!app) return c.json({ error: "application_not_found" }, 404);
    appStatus = app.status;
  }
  const now = nowSec();

  if (!mayAutoApply(v.class, v.confidence, appStatus, Boolean(v.create))) {
    // Recommendation only: pre-fill the Review card and link the application. The item stays open.
    const proposal = await buildProposal(v, appId, v.create ?? null, now);
    await recommend(c, db, id, v, proposal, now);
    return c.json({ ok: true, applied: false, recommendation: true, app_id: appId, suggested: proposal.suggested });
  }

  // Safe change: apply through the same path Ani's own classify uses, then resolve.
  let resultAppId: number | null = appId;
  const r = await classifyMail(db, {
    account_id: item.account_id, gmail_id: item.gmail_id, class: v.class as MailChoice,
    ...(appId ? { app_id: appId } : {}), ...(v.create ? { create: v.create } : {}),
  });
  if (!("ok" in r)) return c.json({ error: r.error }, r.status);
  resultAppId = r.app_id;
  await db.batch([
    // classifyMail records Ani as the classifier; this was Muse, so clear that and keep
    // the verdict confidence on the email row instead.
    db.stmt("UPDATE emails_seen SET user_class = NULL, confidence = ? WHERE account_id = ? AND gmail_id = ?", v.confidence, item.account_id, item.gmail_id),
    // The status change was automatic: mark it so, and it shows under "Since yesterday" with Undo like GRU's own.
    db.stmt("UPDATE events SET auto_applied = 1, confidence = ? WHERE account_id = ? AND gmail_id = ? AND type LIKE 'status:%' AND created_at >= ?", v.confidence, item.account_id, item.gmail_id, now),
  ]);

  const stmts = [
    db.stmt("UPDATE review_queue SET resolved_at = ?, resolution = ?, context_enc = NULL WHERE id = ? AND resolved_at IS NULL",
      now, `muse:${v.class}`, id),
  ];
  if (resultAppId) {
    stmts.push(db.stmt(
      "INSERT INTO events (app_id, type, at, account_id, gmail_id, confidence, auto_applied, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
      resultAppId, `muse:verdict:${v.class}`, now, item.account_id, item.gmail_id, v.confidence, now));
    if (v.deadline_at) {
      stmts.push(db.stmt(
        "INSERT OR IGNORE INTO deadlines (app_id, kind, due_at, account_id, gmail_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        resultAppId, v.class === "assessment" ? "assessment" : "other", v.deadline_at, item.account_id, item.gmail_id, now));
    }
    if (v.next_action) {
      stmts.push(db.stmt(
        "UPDATE applications SET next_action = ?, next_action_due = COALESCE(?, next_action_due), updated_at = ? WHERE id = ?",
        v.next_action, v.deadline_at ?? null, now, resultAppId));
    }
  }
  await db.batch(stmts);
  log("muse_verdict_applied", { id, kind: v.class });
  return c.json({ ok: true, applied: true, app_id: resultAppId, status: TARGET[v.class] ?? null });
});

// ---------------------------------------------------------------- the shared to-do list
/** What GRU would like looked into. Planned here, on Muse's own check, so it costs nothing when Muse is away. */
museRoutes.get("/tasks", async (c) => {
  const db = c.get("db");
  await planTasks(db, nowSec(), await getSettings(db));
  const rows = await db.all<TaskRow & { gmail_id: string | null; account_id: number | null; applied_at: number | null; starts_at: number | null; url: string | null }>(
    `SELECT ${TASK_COLS.split(", ").map((x) => `t.${x}`).join(", ")}, a.applied_at, i.start_utc AS starts_at, j.canonical_url AS url,
       (SELECT e.gmail_id FROM events e WHERE t.kind = 'interview_details' AND e.app_id = t.app_id AND e.type LIKE 'email:interview%' ORDER BY e.at DESC LIMIT 1) AS gmail_id
     FROM muse_tasks t LEFT JOIN applications a ON a.id = t.app_id LEFT JOIN interviews i ON i.id = t.interview_id LEFT JOIN jobs j ON j.id = t.job_id
     WHERE t.status = 'open'
     ORDER BY t.asked_by = 'ani' DESC, CASE t.kind WHEN 'interview_details' THEN 0 WHEN 'interview_prep' THEN 1 WHEN 'reply_check' THEN 2 ELSE 3 END, t.created_at LIMIT ?`, MAX_OPEN);
  return c.json({
    items: rows.map((t) => ({
      id: t.id, kind: t.kind, how: HOW[t.kind], company: t.company, role: t.role, app_id: t.app_id, job_id: t.job_id,
      applied_at: t.applied_at, starts_at: t.starts_at, url: t.url, gmail_id: t.gmail_id,
    })),
    rules: "Search the web with the company and role only: never Ani's name, contact details, application contents or email text. Do not message Ani; GRU does.",
  });
});

museRoutes.post("/tasks/:id/result", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "bad_request" }, 400);
  const db = c.get("db");
  const now = nowSec();
  const t = await db.first<TaskRow>(`SELECT ${TASK_COLS} FROM muse_tasks WHERE id = ?`, id);
  if (!t) return c.json({ error: "not_found" }, 404);
  if (t.status !== "open") return c.json({ error: "already_answered" }, 409);
  const raw = await safeJson(c.req);
  const finish = async (status: "ready" | "done" | "none", result?: unknown) => {
    const enc = result ? await encResult(c.env, id, result) : null;
    await db.run("UPDATE muse_tasks SET status = ?, result_enc = ?, done_at = ? WHERE id = ? AND status = 'open'", status, enc, now, id);
    log("muse_task_answered", { id, kind: t.kind });
    return c.json({ ok: true, status });
  };

  if (t.kind === "reply_check") {
    const b = RESULT.reply_check.safeParse(raw);
    if (!b.success) return c.json({ error: "bad_request" }, 400);
    const v = b.data;
    if (!v.found) {
      if (!v.draft) return finish("done", { reply: false });
      const draft = v.draft.replace(/\s*[\u2014\u2013]\s*/g, ", ");
      const phrases = aiPhrases(draft);
      if (phrases.length) return c.json({ error: "rewrite_draft", phrases }, 422);
      return finish("ready", { reply: false, draft });
    }
    // A missed reply always goes to Ani: it becomes a review item, linked to the email when GRU has seen it.
    const app = await db.first<{ id: number }>("SELECT id FROM applications WHERE id = ?", t.app_id);
    if (!app) return finish("none");
    const mail = v.gmail_id ? await db.first<{ account_id: number }>("SELECT account_id FROM emails_seen WHERE gmail_id = ? LIMIT 1", v.gmail_id) : null;
    const open = mail ? await db.first<{ id: number }>("SELECT id FROM review_queue WHERE account_id = ? AND gmail_id = ? AND resolved_at IS NULL", mail.account_id, v.gmail_id ?? null) : null;
    const rid = open?.id ?? (await db.first<{ id: number }>(
      "INSERT INTO review_queue (kind, account_id, gmail_id, app_id, created_at) VALUES ('classify', ?, ?, ?, ?) RETURNING id",
      mail?.account_id ?? null, mail ? v.gmail_id ?? null : null, app.id, now))?.id ?? 0;
    await recommend(c, db, rid, v, await buildProposal(v, app.id, null, now), now);
    return finish("done", { reply: true, review_id: rid });
  }

  if (t.kind === "interview_details") {
    const b = RESULT.interview_details.safeParse(raw);
    if (!b.success) return c.json({ error: "bad_request" }, 400);
    if (!b.data.found) return finish("none");
    const times = [...new Set(b.data.times)].filter((x) => x > now).sort((x, y) => x - y);
    if (times.length === 0) return c.json({ error: "times_in_the_past" }, 422);
    return finish("ready", { times, format: b.data.format ?? null, link: b.data.link ?? null, people: b.data.people ?? null });
  }

  if (t.kind === "job_text") {
    const b = RESULT.job_text.safeParse(raw);
    if (!b.success) return c.json({ error: "bad_request" }, 400);
    if (!b.data.found) return finish("none");
    const v = b.data;
    if (isJobBoard(v.source_url)) return c.json({ error: "company_site_only" }, 422);
    const j = await db.first<{ title: string; company: string | null; description_enc: string | null }>("SELECT title, company, description_enc FROM jobs WHERE id = ?", t.job_id);
    if (!j) return finish("none");
    if (!looksLikeJob(v.description, j.title, j.company, v.source_url)) return c.json({ error: "not_this_job" }, 422);
    if (j.description_enc) return finish("done", { source_url: v.source_url, kept: "ani" }); // Ani pasted it meanwhile: theirs wins
    await db.run("UPDATE jobs SET description_enc = ?, closing_at = COALESCE(closing_at, ?), updated_at = ? WHERE id = ? AND description_enc IS NULL",
      await encText(c.env, "jobs", "description_enc", t.job_id as number, v.description), v.closing_at ?? null, now, t.job_id);
    await rescoreJob(c.env, db, t.job_id as number, now);
    return finish("done", { source_url: v.source_url });
  }

  const b = RESULT[t.kind].safeParse(raw);
  if (!b.success) return c.json({ error: "bad_request" }, 400);
  if (!b.data.found) return finish("none");
  const { summary, points, questions, sources } = b.data;
  return finish("done", { summary, points, questions, sources });
});
