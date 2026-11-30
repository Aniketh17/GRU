// Sweeps the big job feeds (too large for the free Worker's CPU) from the browser, at most every 6 hours, while the app is open.
// The feeds are public and allow browser requests; only the postings that fit Ani's search are sent to GRU.
import { feedUrl, keep, parseFeed } from "../../../worker/src/lib/ats.ts";
import { api } from "./api.ts";

const KEY = "gru.feeds.lastBrowserSweep";
const EVERY_MS = 6 * 3600 * 1000;

export async function sweepBigFeeds(force = false): Promise<number> {
  try {
    const last = Number(localStorage.getItem(KEY) ?? "0");
    if (!force && Date.now() - last < EVERY_MS) return 0;
    localStorage.setItem(KEY, String(Date.now()));
  } catch { /* storage blocked: sweep anyway */ }
  const { items, rules } = await api.feedsBig();
  const now = Math.floor(Date.now() / 1000);
  let added = 0;
  for (const co of items) {
    try {
      const res = await fetch(feedUrl(co.ats, co.ats_slug), { headers: { Accept: "application/json" } });
      if (!res.ok) continue;
      const all = parseFeed(co.ats, await res.json());
      const kept = all.filter((p) => keep(p, now, rules)).slice(0, 60);
      const r = await api.feedsReport({ company_id: co.id, postings: kept, present: all.map((p) => p.url).slice(0, 3000), total: all.length });
      added += r.added;
    } catch { /* one bad feed never stops the rest */ }
  }
  return added;
}
