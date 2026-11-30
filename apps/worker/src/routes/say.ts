// "Hey Siri, GRU brief" (R7d). iPhone web apps cannot listen for a wake word, so a Siri Shortcut fetches today's report as
// plain text from a private link and Siri reads it aloud. Same model as the calendar feed: a secret token, read-only, resettable.
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { b64urlEncode, utf8 } from "../crypto/b64.ts";
import { timingSafeEqual } from "../crypto/hmac.ts";
import type { Db } from "../db/client.ts";
import { nowSec } from "../env.ts";
import { aucklandMinutes } from "../lib/timezone.ts";
import { composeBriefScript, type BriefLike } from "../../../web/src/lib/voice-intents.ts";
import { computeBrief } from "./brief.ts";

export const sayRoutes = new Hono<AppEnv>();
export const sayFeedRoutes = new Hono<AppEnv>();

async function sayToken(db: Db, reset = false): Promise<string> {
  const row = reset ? null : await db.first<{ v: string }>("SELECT v FROM kv WHERE k = 'say_token'");
  if (row?.v) return row.v;
  const token = b64urlEncode(crypto.getRandomValues(new Uint8Array(24)));
  await db.run("INSERT INTO kv (k, v) VALUES ('say_token', ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v", token);
  return token;
}

sayRoutes.get("/link", async (c) => c.json({ url: `${c.env.APP_ORIGIN}/say/${await sayToken(c.get("db"))}.txt` }));
sayRoutes.post("/link/reset", async (c) => c.json({ url: `${c.env.APP_ORIGIN}/say/${await sayToken(c.get("db"), true)}.txt` }));

export const greetingFor = (now: number): string => {
  const m = aucklandMinutes(now);
  return m < 12 * 60 ? "Good morning" : m < 17 * 60 ? "Good afternoon" : "Good evening";
};

sayFeedRoutes.get("/:file", async (c) => {
  const file = c.req.param("file");
  const token = file.endsWith(".txt") ? file.slice(0, -4) : "";
  const db = c.get("db");
  const stored = await db.first<{ v: string }>("SELECT v FROM kv WHERE k = 'say_token'");
  if (!token || !stored?.v || !timingSafeEqual(utf8.encode(token), utf8.encode(stored.v))) return c.json({ error: "not_found" }, 404);
  const now = nowSec();
  const brief = (await computeBrief(db, now, c.env)) as unknown as BriefLike;
  const text = composeBriefScript(brief, greetingFor(now)).join(" ").replace(/[→↗·•]/g, ",").replace(/\s+/g, " ").trim();
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
});
