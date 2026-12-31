// Review queue API (spec §9, Phase 2 rev 2 §3).
// Holds ambiguous classifications, link conflicts and high-impact changes for Ani's confirmation.
// When an item is resolved, context_enc (encrypted subject/sender) is immediately deleted.

import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../app.ts";
import { aadFor, decryptField, keyringFromEnv } from "../crypto/envelope.ts";
import { STATUSES, type Status } from "../domain/applications.ts";
import { nowSec } from "../env.ts";
import { safeJson } from "../http/hygiene.ts";
import { log } from "../log/index.ts";
import type { Db } from "../db/client.ts";
import { decJson } from "../lib/enc.ts";
import { TARGET } from "../lib/musetasks.ts";
import { scheduleInterview } from "./interviews.ts";
import { classifyMail, type MailChoice } from "./inbox.ts";

export const reviewRoutes = new Hono<AppEnv>();

const ResolveBody = z.object({
  action: z.enum(["confirm", "dismiss", "accept"]),
  appId: z.number().int().positive().optional(),
  status: z.enum(STATUSES).optional(),
});

reviewRoutes.get("/", async (c) => {
  const db = c.get("db");
  const rows = await db.all<{
    id: number;
    kind: string;
    account_id: number | null;
    gmail_id: string | null;
    app_id: number | null;
    proposal_json: string | null;
    context_enc: string | null;
    created_at: number;
    company: string | null;
    app_status: string | null;
    received_at: number | null;
  }>(
    `SELECT r.id, r.kind, r.account_id, r.gmail_id, r.app_id, r.proposal_json, r.context_enc, r.created_at,
            a.company, a.status as app_status, e.internal_date AS received_at
     FROM review_queue r
     LEFT JOIN applications a ON r.app_id = a.id
     LEFT JOIN emails_seen e ON e.account_id = r.account_id AND e.gmail_id = r.gmail_id
     WHERE r.resolved_at IS NULL
     ORDER BY r.created_at DESC
     LIMIT 50`,
  );

  const ring = keyringFromEnv(c.env);
  const items = await Promise.all(
    rows.map(async (r) => {
      let context: { subject?: string; from?: string } | null = null;
      if (r.context_enc) {
        try {
          const raw = await decryptField(ring, r.context_enc, aadFor("review_queue", "context", r.id));
          context = JSON.parse(raw);
        } catch {
          // If decryption fails, leave context null
        }
      }

      let proposal = null;
      if (r.proposal_json) {
        try {
          proposal = JSON.parse(r.proposal_json);
        } catch {
          // ignore parse error
        }
      }

      return {
        id: r.id,
        kind: r.kind,
        accountId: r.account_id,
        gmailId: r.gmail_id,
        appId: r.app_id,
        company: r.company,
        appStatus: r.app_status,
        proposal,
        context,
        createdAt: r.created_at,
        receivedAt: r.received_at,
      };
    }),
  );

  return c.json({ items });
});

reviewRoutes.post("/:id/resolve", async (c) => {
  const idStr = c.req.param("id");
  const id = Number(idStr);
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "bad_request" }, 400);

  const body = ResolveBody.safeParse(await safeJson(c.req));
  if (!body.success) return c.json({ error: "bad_request" }, 400);

  const db = c.get("db");
  const item = await db.first<{
    id: number;
    kind: string;
    app_id: number | null;
    account_id: number | null;
    gmail_id: string | null;
    proposal_json: string | null;
    resolved_at: number | null;
  }>("SELECT id, kind, app_id, account_id, gmail_id, proposal_json, resolved_at FROM review_queue WHERE id = ?", id);

  if (!item) return c.json({ error: "not_found" }, 404);
  if (item.resolved_at !== null) return c.json({ error: "already_resolved" }, 409);

  const now = nowSec();
  const action = body.data.action;
  if (action === "accept") {
    const r = await acceptMuse(c.env, db, item, body.data.appId ?? null, now);
    if ("error" in r) return c.json({ error: r.error }, r.status);
    log("review_resolved", { id, action });
    return c.json(r);
  }
  const targetAppId = body.data.appId ?? item.app_id;

  if (action === "confirm" && targetAppId && body.data.status) {
    const app = await db.first<{ id: number; status: string }>(
      "SELECT id, status FROM applications WHERE id = ?",
      targetAppId,
    );
    if (!app) return c.json({ error: "application_not_found" }, 404);

    const prevStatus = app.status;
    const newStatus = body.data.status as Status;

    await db.batch([
      db.stmt(
        "UPDATE applications SET status = ?, last_event_at = ?, updated_at = ? WHERE id = ?",
        newStatus,
        now,
        now,
        targetAppId,
      ),
      db.stmt(
        "INSERT INTO events (app_id, type, at, account_id, gmail_id, auto_applied, prev_status, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)",
        targetAppId,
        `status:${newStatus}`,
        now,
        item.account_id,
        item.gmail_id,
        prevStatus,
        now,
      ),
      db.stmt(
        "UPDATE review_queue SET resolved_at = ?, resolution = ?, context_enc = NULL WHERE id = ?",
        now,
        "applied",
        id,
      ),
    ]);
  } else {
    // Dismissal or confirm without status change
    await db.run(
      "UPDATE review_queue SET resolved_at = ?, resolution = ?, context_enc = NULL WHERE id = ?",
      now,
      action === "confirm" ? "confirmed" : "dismissed",
      id,
    );
  }

  log("review_resolved", { id, action });
  return c.json({ ok: true });
});

interface MuseProposal {
  source?: string; class?: string; app_id?: number | null; create?: { company: string; role?: string } | null; confidence?: number;
  deadline_at?: number | null; interview_at?: number | null; interview_format?: string | null; next_action?: string | null;
}

/**
 * Ani confirms Muse's whole suggestion in one tap: what the email is, the status, and everything found with it
 * (deadline, interview time, link and names, next step). Nothing here runs without that tap.
 */
async function acceptMuse(
  env: AppEnv["Bindings"], db: Db,
  item: { id: number; app_id: number | null; account_id: number | null; gmail_id: string | null; proposal_json: string | null },
  chosenApp: number | null, now: number,
): Promise<{ ok: true; app_id: number | null } | { error: string; status: 404 | 409 }> {
  let p: MuseProposal = {};
  try { p = JSON.parse(item.proposal_json ?? "{}") as MuseProposal; } catch { /* handled below */ }
  const cls = p.class ?? "";
  if (p.source !== "muse" || !cls) return { error: "nothing_to_accept", status: 409 };
  const done = (resolvedApp: number | null) =>
    db.stmt("UPDATE review_queue SET resolved_at = ?, resolution = ?, app_id = COALESCE(?, app_id), context_enc = NULL WHERE id = ?", now, `muse_ok:${cls}`, resolvedApp, item.id);
  const hasMail = item.account_id !== null && item.gmail_id !== null;

  if (cls === "not_job") {
    await db.batch([
      ...(hasMail ? [db.stmt("UPDATE emails_seen SET ignored = 1, user_class = 'not_job', disposition = 'ignored', app_id = NULL, subject_enc = NULL, from_enc = NULL WHERE account_id = ? AND gmail_id = ?", item.account_id, item.gmail_id)] : []),
      done(null),
    ]);
    return { ok: true, app_id: null };
  }

  let appId = chosenApp ?? p.app_id ?? item.app_id;
  // A recruiter's message is not an application, so it never creates one.
  const create = !appId && p.create && TARGET[cls] ? p.create : undefined;
  if (TARGET[cls] && !appId && !create) return { error: "needs_application", status: 409 };
  if (appId && !(await db.first("SELECT id FROM applications WHERE id = ?", appId))) return { error: "application_not_found", status: 404 };
  const ctx = await decJson<{ interview_link?: string | null; interview_people?: string | null }>(env, "review_queue", "context", item.id,
    (await db.first<{ context_enc: string | null }>("SELECT context_enc FROM review_queue WHERE id = ?", item.id))?.context_enc ?? null);

  if (hasMail) {
    const r = await classifyMail(db, { account_id: item.account_id as number, gmail_id: item.gmail_id as string, class: cls as MailChoice, ...(appId ? { app_id: appId } : {}), ...(create ? { create } : {}) });
    if (!("ok" in r)) return r;
    appId = r.app_id;
  } else if (appId && TARGET[cls]) {
    // A reply Muse found in Gmail that GRU has no record of: only the status moves.
    const app = await db.first<{ status: string }>("SELECT status FROM applications WHERE id = ?", appId);
    if (app && app.status !== TARGET[cls]) {
      await db.batch([
        db.stmt("UPDATE applications SET status = ?, last_event_at = ?, updated_at = ? WHERE id = ?", TARGET[cls], now, now, appId),
        db.stmt("INSERT INTO events (app_id, type, at, auto_applied, prev_status, created_at) VALUES (?, ?, ?, 0, ?, ?)", appId, `status:${TARGET[cls]}`, now, app.status, now),
      ]);
    }
  }

  const stmts = [done(appId)];
  if (appId) {
    if (p.deadline_at) {
      const kind = cls === "assessment" ? "assessment" : cls === "offer" ? "offer_reply" : cls === "interview" ? "interview_reply" : "other";
      stmts.push(db.stmt("INSERT OR IGNORE INTO deadlines (app_id, kind, due_at, account_id, gmail_id, created_at) VALUES (?, ?, ?, ?, ?, ?)", appId, kind, p.deadline_at, item.account_id, item.gmail_id, now));
    }
    if (p.next_action) stmts.push(db.stmt("UPDATE applications SET next_action = ?, next_action_due = COALESCE(?, next_action_due), updated_at = ? WHERE id = ?", p.next_action, p.deadline_at ?? null, now, appId));
  }
  if (appId && cls === "interview" && p.interview_at) {
    await scheduleInterview(env, db, appId, { start: p.interview_at, format: p.interview_format ?? null, link: ctx?.interview_link ?? null, people: ctx?.interview_people ?? null }, now);
  }
  await db.batch(stmts);
  return { ok: true, app_id: appId ?? null };
}

const ClassifyBody = z.object({
  class: z.enum(["rejection", "offer", "interview", "assessment", "application_received", "update", "recruiter", "alert", "not_job"]),
  app_id: z.number().int().positive().optional(),
  create: z.object({ company: z.string().trim().min(1).max(160), role: z.string().trim().max(200).optional() }).optional(),
});

/** Ani read the email and picked what it is from a list: apply it and close the review item. "not_job" forgets the email. */
reviewRoutes.post("/:id/classify", async (c) => {
  const id = Number(c.req.param("id"));
  const b = ClassifyBody.safeParse(await safeJson(c.req));
  if (!b.success || !Number.isInteger(id)) return c.json({ error: "bad_request" }, 400);
  const db = c.get("db");
  const item = await db.first<{ account_id: number | null; gmail_id: string | null; resolved_at: number | null }>("SELECT account_id, gmail_id, resolved_at FROM review_queue WHERE id = ?", id);
  if (!item) return c.json({ error: "not_found" }, 404);
  if (item.resolved_at !== null) return c.json({ error: "already_resolved" }, 409);
  let appId: number | null = null;
  if (item.account_id && item.gmail_id) {
    if (b.data.class === "not_job") {
      await db.run("UPDATE emails_seen SET ignored = 1, user_class = 'not_job', disposition = 'ignored', app_id = NULL, subject_enc = NULL, from_enc = NULL WHERE account_id = ? AND gmail_id = ?", item.account_id, item.gmail_id);
    } else {
      const r = await classifyMail(db, { account_id: item.account_id, gmail_id: item.gmail_id, class: b.data.class as MailChoice, app_id: b.data.app_id, create: b.data.create });
      if (!("ok" in r)) return c.json({ error: r.error }, r.status);
      appId = r.app_id;
    }
  }
  await db.run("UPDATE review_queue SET resolved_at = ?, resolution = ?, context_enc = NULL WHERE id = ?", nowSec(), `classified:${b.data.class}`, id);
  log("review_classified", { class: b.data.class });
  return c.json({ ok: true, app_id: appId });
});
