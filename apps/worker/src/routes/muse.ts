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
const epoch = z.number().int().min(946684800).max(4102444800);
const VerdictBody = z.object({
  class: z.enum(["rejection", "offer", "interview", "assessment", "application_received", "update", "recruiter", "alert", "not_job"]),
  app_id: z.number().int().positive().optional(),
  create: z.object({ company: z.string().trim().min(1).max(160), role: z.string().trim().max(200).optional() }).optional(),
  confidence: z.number().min(0).max(1),
  // Required, like the Workers AI second opinion (lib/aiclassify.ts). The quote itself is
  // email body text, which GRU never stores (PRIVACY.md): only its hash is kept, as audit.
  evidence_quote: z.string().trim().min(12).max(300),
  reason: z.string().trim().max(300).optional(),
  deadline_at: epoch.optional(),
  interview_at: epoch.optional(),
  next_action: z.string().trim().max(200).optional(),
}).refine((v) => !(v.app_id && v.create), { message: "app_id_or_create" });

/** Classes that move an application to a status Ani must confirm himself (decide.ts). */
const HIGH_IMPACT: Record<string, Status> = { rejection: "rejected", offer: "offer", interview: "interview" };
const TARGET: Record<string, Status> = { ...HIGH_IMPACT, assessment: "assessment", application_received: "applied" };

/**
 * May this verdict apply itself, mirroring decide.ts thresholds? High-impact classes,
 * recruiter outreach and anything below threshold become a recommendation instead.
 */
function mayAutoApply(cls: string, confidence: number, appStatus: Status | null, creating: boolean): boolean {
  if (cls in HIGH_IMPACT || cls === "recruiter") return false;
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
  const evidenceHash = b64urlEncode(await sha256(utf8.encode(v.evidence_quote)));
  const pct = Math.round(v.confidence * 100);
  const reason = `Muse (${pct}%): ${v.reason ?? v.class.replace(/_/g, " ")}`.slice(0, 300);

  if (!mayAutoApply(v.class, v.confidence, appStatus, Boolean(v.create))) {
    // Recommendation only: pre-fill the Review card (suggested status + reason + company)
    // and link the application so Ani's Confirm button applies it. Item stays open.
    const proposal = {
      class: v.class, suggested: TARGET[v.class] ?? null, reason, company: v.create?.company ?? null,
      source: "muse", confidence: v.confidence, evidence_sha256: evidenceHash,
      app_id: appId, create: v.create ?? null,
      deadline_at: v.deadline_at ?? null, interview_at: v.interview_at ?? null, next_action: v.next_action ?? null,
      at: now,
    };
    await db.run(
      "UPDATE review_queue SET proposal_json = ?, app_id = COALESCE(?, app_id) WHERE id = ? AND resolved_at IS NULL",
      JSON.stringify(proposal), appId, id);
    log("muse_verdict_recommended", { id, kind: v.class });
    return c.json({ ok: true, applied: false, recommendation: true, app_id: appId, suggested: proposal.suggested });
  }

  // Safe change: apply through the same path Ani's own classify uses, then resolve.
  let resultAppId: number | null = appId;
  if (v.class === "not_job") {
    await db.run(
      "UPDATE emails_seen SET ignored = 1, user_class = 'not_job', disposition = 'ignored', app_id = NULL, subject_enc = NULL, from_enc = NULL WHERE account_id = ? AND gmail_id = ?",
      item.account_id, item.gmail_id);
    resultAppId = null;
  } else {
    const r = await classifyMail(db, {
      account_id: item.account_id, gmail_id: item.gmail_id, class: v.class as MailChoice,
      ...(appId ? { app_id: appId } : {}), ...(v.create ? { create: v.create } : {}),
    });
    if (!("ok" in r)) return c.json({ error: r.error }, r.status);
    resultAppId = r.app_id;
    // classifyMail records Ani as the classifier; this was Muse, so clear that and keep
    // the verdict confidence on the email row instead.
    await db.run(
      "UPDATE emails_seen SET user_class = NULL, confidence = ? WHERE account_id = ? AND gmail_id = ?",
      v.confidence, item.account_id, item.gmail_id);
  }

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
