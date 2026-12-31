// What Muse has done, for the app ("Done for you"), and the few things Ani can do with it. Session-authenticated (/api/muse).
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../app.ts";
import { nowSec } from "../env.ts";
import { safeJson } from "../http/hygiene.ts";
import { decJson } from "../lib/enc.ts";
import { askResearch, presentTask, TASK_COLS, type TaskRow } from "../lib/musetasks.ts";
import { aucklandDate } from "../lib/timezone.ts";
import { log } from "../log/index.ts";
import { scheduleInterview } from "./interviews.ts";
import type { Db } from "../db/client.ts";

export const museTaskRoutes = new Hono<AppEnv>();
const DAY = 86400;

const connection = (db: Db) => db.first<{ last: number | null }>("SELECT last_used_at AS last FROM ext_tokens WHERE scope = 'muse' AND revoked_at IS NULL ORDER BY COALESCE(last_used_at, 0) DESC LIMIT 1");

/** One history of everything GRU and Muse handled, what is waiting for Ani, and what Muse still has on its list. */
museTaskRoutes.get("/", async (c) => {
  const db = c.get("db");
  const now = nowSec();
  const since = now - 14 * DAY;
  const [conn, events, tasks, checked, week] = await Promise.all([
    connection(db),
    db.all<{ id: number; app_id: number; type: string; at: number; created_at: number; prev_status: string | null; undone: number; confidence: number | null; company: string; by_muse: number }>(
      `SELECT e.id, e.app_id, e.type, e.at, e.created_at, e.prev_status, e.undone, e.confidence, a.company,
         (e.type LIKE 'muse:%' OR EXISTS (SELECT 1 FROM events m WHERE m.gmail_id = e.gmail_id AND m.account_id = e.account_id AND m.type LIKE 'muse:verdict:%')) AS by_muse
       FROM events e JOIN applications a ON a.id = e.app_id
       WHERE e.auto_applied = 1 AND e.created_at >= ? AND (e.type LIKE 'status:%' OR e.type = 'status_change'
         OR (e.type LIKE 'muse:verdict:%' AND NOT EXISTS (SELECT 1 FROM events s WHERE s.gmail_id = e.gmail_id AND s.account_id = e.account_id AND s.type LIKE 'status:%')))
       ORDER BY e.created_at DESC LIMIT 40`, since),
    db.all<TaskRow>(`SELECT ${TASK_COLS} FROM muse_tasks WHERE status IN ('open','ready') OR (done_at >= ? AND status IN ('done','none','used')) ORDER BY COALESCE(done_at, created_at) DESC LIMIT 60`, since),
    db.all<{ proposal_json: string; resolution: string }>("SELECT proposal_json, resolution FROM review_queue WHERE muse_at IS NOT NULL AND resolved_at IS NOT NULL ORDER BY resolved_at DESC LIMIT 200"),
    db.first<{ emails: number; jobs: number }>("SELECT (SELECT COUNT(*) FROM emails_seen WHERE body_checked = 1 AND internal_date >= ?1) AS emails, (SELECT COUNT(*) FROM jobs WHERE first_seen_at >= ?1) AS jobs", now - 7 * DAY),
  ]);
  let right = 0;
  let changed = 0;
  for (const r of checked) {
    let cls: string | undefined;
    try { cls = (JSON.parse(r.proposal_json) as { class?: string }).class; } catch { continue; }
    if (r.resolution.startsWith("muse_ok:") || r.resolution === "applied" || r.resolution === `classified:${cls}`) right++;
    else changed++;
  }
  const items = await Promise.all(tasks.map((t) => presentTask(c.env, t)));
  return c.json({
    connected: conn !== null, last_seen: conn?.last ?? null,
    ready: items.filter((t) => t.status === "ready"),
    waiting: items.filter((t) => t.status === "open"),
    answered: items.filter((t) => t.status === "done" || t.status === "none" || t.status === "used"),
    changes: events.map((e) => ({
      id: e.id, app_id: e.app_id, company: e.company, type: e.type, at: e.created_at, from: e.prev_status, undone: e.undone === 1, by: e.by_muse ? "muse" : "gru",
      can_undo: e.type.startsWith("status:") && Boolean(e.prev_status) && !e.undone && now - e.created_at <= DAY,
    })),
    accuracy: { right, changed }, week: { emails: week?.emails ?? 0, jobs: week?.jobs ?? 0 },
  });
});

/** Results that belong on one application or job page. */
museTaskRoutes.get("/results", async (c) => {
  const db = c.get("db");
  const app = Number(c.req.query("app_id") ?? 0);
  const job = Number(c.req.query("job_id") ?? 0);
  if (!Number.isInteger(app) || !Number.isInteger(job) || (!app && !job)) return c.json({ error: "bad_request" }, 400);
  const rows = await db.all<TaskRow>(
    `SELECT ${TASK_COLS} FROM muse_tasks WHERE status IN ('ready','done') AND result_enc IS NOT NULL
       AND ((?1 > 0 AND app_id = ?1) OR (?2 > 0 AND job_id = ?2)
         OR (kind IN ('company_research','interview_prep') AND company_norm = COALESCE((SELECT company_norm FROM applications WHERE id = ?1), (SELECT company_norm FROM jobs WHERE id = ?2))))
     ORDER BY done_at DESC LIMIT 6`, app, job);
  return c.json({ items: await Promise.all(rows.map((t) => presentTask(c.env, t))) });
});

/** "Look into this company for me": goes on Muse's list. */
museTaskRoutes.post("/ask", async (c) => {
  const b = z.object({ company: z.string().trim().min(2).max(160), role: z.string().trim().max(200).optional() }).safeParse(await safeJson(c.req));
  if (!b.success) return c.json({ error: "bad_request" }, 400);
  const db = c.get("db");
  const now = nowSec();
  if (!(await connection(db))) return c.json({ error: "muse_not_connected" }, 409);
  return c.json({ id: await askResearch(db, now, aucklandDate(now), b.data.company, b.data.role || null) }, 201);
});

const Act = z.discriminatedUnion("action", [
  z.object({ action: z.literal("sent") }), // Ani sent the follow-up themselves
  z.object({ action: z.literal("dismiss") }),
  z.object({ action: z.literal("pick"), start: z.number().int().positive() }), // Ani confirms an interview time
]);

museTaskRoutes.post("/tasks/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const b = Act.safeParse(await safeJson(c.req));
  if (!b.success || !Number.isInteger(id)) return c.json({ error: "bad_request" }, 400);
  const db = c.get("db");
  const now = nowSec();
  const t = await db.first<TaskRow>(`SELECT ${TASK_COLS} FROM muse_tasks WHERE id = ?`, id);
  if (!t) return c.json({ error: "not_found" }, 404);
  if (t.status !== "ready" && !(t.status === "open" && b.data.action === "dismiss")) return c.json({ error: "already_done" }, 409);

  if (b.data.action === "pick") {
    const r = await decJson<{ times?: number[]; format?: string | null; link?: string | null; people?: string | null }>(c.env, "muse_tasks", "result_enc", id, t.result_enc);
    if (t.kind !== "interview_details" || !r?.times?.includes(b.data.start) || !t.app_id) return c.json({ error: "bad_request" }, 400);
    const app = await db.first<{ status: string }>("SELECT status FROM applications WHERE id = ?", t.app_id);
    if (!app) return c.json({ error: "not_found" }, 404);
    await scheduleInterview(c.env, db, t.app_id, { start: b.data.start, format: r.format ?? null, link: r.link ?? null, people: r.people ?? null }, now, t.interview_id ?? undefined);
    if (app.status === "applied" || app.status === "assessment") {
      await db.batch([
        db.stmt("UPDATE applications SET status = 'interview', last_event_at = ?, updated_at = ? WHERE id = ?", now, now, t.app_id),
        db.stmt("INSERT INTO events (app_id, type, at, prev_status, created_at) VALUES (?, 'status:interview', ?, ?, ?)", t.app_id, now, app.status, now),
      ]);
    }
  } else if (b.data.action === "sent") {
    if (t.kind !== "reply_check" || !t.app_id) return c.json({ error: "bad_request" }, 400);
    await db.batch([
      db.stmt("UPDATE applications SET last_event_at = ?, updated_at = ? WHERE id = ?", now, now, t.app_id),
      db.stmt("INSERT INTO events (app_id, type, at, created_at) VALUES (?, 'followed_up', ?, ?)", t.app_id, now, now),
    ]);
  }
  await db.run("UPDATE muse_tasks SET status = ? WHERE id = ?", b.data.action === "dismiss" ? "dismissed" : "used", id);
  log("muse_task_closed", { id, action: b.data.action });
  return c.json({ ok: true });
});
