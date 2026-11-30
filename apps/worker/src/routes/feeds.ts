// Job feeds (R7a). The cron sweeps small feeds; these routes let the app sweep the big ones in the browser (no CPU limit there),
// run a sweep now, and read or change the search rules that decide which postings are kept.
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../app.ts";
import { nowSec } from "../env.ts";
import { safeJson } from "../http/hygiene.ts";
import { ATS_LIST, keep, type Ats } from "../lib/ats.ts";
import { getRules, ingest, runSweep } from "../jobs/sweep.ts";

export const feedRoutes = new Hono<AppEnv>();
const BIG_RESWEEP = 6 * 3600;

feedRoutes.get("/big", async (c) => {
  const db = c.get("db");
  const [rows, rules] = await Promise.all([
    db.all<{ id: number; name: string; ats: Ats; ats_slug: string }>(
      "SELECT id, name, ats, ats_slug FROM net_companies WHERE feed_status = 'big' AND ats IS NOT NULL AND ats_slug IS NOT NULL AND COALESCE(feed_swept_at, 0) < ? ORDER BY COALESCE(feed_swept_at, 0) LIMIT 3",
      nowSec() - BIG_RESWEEP),
    getRules(db),
  ]);
  return c.json({ items: rows, rules });
});

const Posting = z.object({
  id: z.string().min(1).max(120), title: z.string().min(1).max(300), location: z.string().max(400), url: z.string().url().max(1000),
  posted_at: z.number().int().nullable(), description: z.string().max(12_000).nullable(), employment_type: z.string().max(80).nullable(),
});
const Report = z.object({
  company_id: z.number().int().positive(),
  postings: z.array(Posting).max(60),
  present: z.array(z.string().max(1000)).max(3000),
  total: z.number().int().min(0).max(100_000),
});

/** The app swept a big feed in the browser: store what fits (checked again here, never trusted blindly). */
feedRoutes.post("/report", async (c) => {
  const b = Report.safeParse(await safeJson(c.req));
  if (!b.success) return c.json({ error: "bad_request" }, 400);
  const db = c.get("db");
  const co = await db.first<{ id: number; name: string; ats: Ats | null; feed_status: string }>("SELECT id, name, ats, feed_status FROM net_companies WHERE id = ?", b.data.company_id);
  if (!co || !co.ats || !ATS_LIST.includes(co.ats) || co.feed_status !== "big") return c.json({ error: "not_found" }, 404);
  const now = nowSec();
  const rules = await getRules(db);
  const added = await ingest(c.env, db, co, co.ats, b.data.postings.filter((p) => keep(p, now, rules)), new Set(b.data.present), b.data.total, now);
  // ingest marks the feed 'found'; it is still too big for the Worker, so keep it with the browser.
  await db.run("UPDATE net_companies SET feed_status = 'big' WHERE id = ?", co.id);
  return c.json({ added });
});

feedRoutes.post("/run", async (c) => {
  await runSweep(c.env, c.get("db"), nowSec(), fetch, 2);
  const s = await c.get("db").first<{ found: number; big: number; none: number; unknown: number }>(
    `SELECT SUM(feed_status = 'found') AS found, SUM(feed_status = 'big') AS big, SUM(feed_status = 'none') AS none, SUM(feed_status = 'unknown') AS unknown FROM net_companies`);
  return c.json({ ok: true, ...s });
});

const Rules = z.object({
  titles: z.array(z.string().trim().min(1).max(40)).max(40),
  exclude: z.array(z.string().trim().min(1).max(40)).max(40),
  locations: z.array(z.string().trim().min(1).max(40)).max(40),
  fresh_days: z.number().int().min(1).max(60),
});

feedRoutes.get("/rules", async (c) => c.json(await getRules(c.get("db"))));
feedRoutes.put("/rules", async (c) => {
  const b = Rules.safeParse(await safeJson(c.req));
  if (!b.success) return c.json({ error: "bad_request" }, 400);
  const v = { ...b.data, titles: b.data.titles.map((t) => t.toLowerCase()), exclude: b.data.exclude.map((t) => t.toLowerCase()), locations: b.data.locations.map((t) => t.toLowerCase()) };
  await c.get("db").run("INSERT INTO kv (k, v) VALUES ('search_rules', ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v", JSON.stringify(v));
  return c.json(v);
});
