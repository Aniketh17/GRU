// GRU for Chrome, background worker: holds the connection key, talks to GRU, and runs scan/fill in every frame of the tab.
import { adUrlFor, readAd } from "./adpage.ts";
import { buildValues, type Fill, type Profile, type ScanField, type Texts } from "./fields.ts";

/** Bumped when the panel and this worker must change together: the panel asks for a reload when they differ. */
const VERSION = 3;

declare const __GRU_ORIGIN__: string;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const chrome: any;

interface FrameResult<T> { frameId: number; result: T }

async function key(): Promise<string | null> { const s = await chrome.storage.local.get(["key"]); return typeof s.key === "string" ? s.key : null; }

async function api<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T & { error?: string }> {
  const k = await key();
  if (!k) return { error: "not_connected" } as T & { error: string };
  try {
    const r = await fetch(`${__GRU_ORIGIN__}/ext${path}`, {
      method, headers: { Authorization: `Bearer ${k}`, "X-App": "gru", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = (await r.json().catch(() => ({}))) as T & { error?: string };
    return r.ok ? data : ({ ...data, error: data.error ?? `http_${r.status}` });
  } catch { return { error: "offline" } as T & { error: string }; }
}

async function inject(tabId: number): Promise<void> {
  try { await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] }); } catch { /* a frame GRU may not enter */ }
}
async function inFrames<T>(tabId: number, func: (...a: never[]) => T | Promise<T>, args: unknown[] = [], frameIds?: number[]): Promise<FrameResult<T>[]> {
  try {
    const res = await chrome.scripting.executeScript({ target: frameIds ? { tabId, frameIds } : { tabId, allFrames: true }, func, args });
    return (res as FrameResult<T>[]).filter((r) => r.result !== undefined && r.result !== null);
  } catch { return []; }
}

chrome.action.onClicked.addListener(async (tab: { id?: number }) => {
  if (!tab.id) return;
  await inject(tab.id);
  await chrome.tabs.sendMessage(tab.id, { type: "open" }, { frameId: 0 }).catch(() => undefined);
});

let profileCache: { at: number; p: Profile } | null = null;
async function profile(): Promise<Profile | null> {
  if (profileCache && Date.now() - profileCache.at < 5 * 60_000) return profileCache.p;
  const p = await api<Profile>("GET", "/profile");
  if (p.error) return null;
  profileCache = { at: Date.now(), p };
  return p;
}

const LONG = new Set(["question"]);

async function fillTab(tabId: number, jobId: number | null) {
  await inject(tabId);
  const frames = await inFrames<ScanField[]>(tabId, () => (globalThis as unknown as { __gruScan?: () => ScanField[] }).__gruScan?.() ?? []);
  const p = await profile();
  if (!p) return { error: "GRU isn’t connected (check the key in the options)" };
  const all = frames.flatMap((f) => f.result.map((x) => ({ ...x, frameId: f.frameId })));
  const needCover = all.some((f) => f.key === "cover_letter" && f.empty);
  const needWhy = all.some((f) => (f.key === "why_role" || f.key === "why_company") && f.empty);
  const texts: Texts = jobId && (needCover || needWhy) ? await api<Texts>("POST", "/texts", { job_id: jobId, cover: needCover, why: needWhy }) : { cover: null, why_role: null, why_company: null };
  const questions = all.filter((f) => f.key && LONG.has(f.key) && f.empty);
  const found = questions.length ? await api<{ items: { question: string; answer: string | null }[] }>("POST", "/answers/find", { questions: questions.map((q) => q.label) }) : { items: [] };
  let filled = 0, unsure = 0;
  const unanswered: { frameId: number; fid: string; label: string }[] = [];
  for (const f of frames) {
    const memory = new Map<string, string>();
    for (const q of f.result) {
      if (!q.key || !LONG.has(q.key) || !q.empty) continue;
      const hit = found.items?.find((i) => i.question === q.label && i.answer);
      if (hit?.answer) memory.set(q.fid, hit.answer); else unanswered.push({ frameId: f.frameId, fid: q.fid, label: q.label });
    }
    const values = [...buildValues(f.result, p, texts, memory)];
    if (!values.length) continue;
    const [r] = await inFrames<{ filled: number; unsure: number }>(tabId, (v: [string, Fill][]) => (globalThis as unknown as { __gruFill: (v: [string, Fill][]) => Promise<{ filled: number; unsure: number }> }).__gruFill(v), [values], [f.frameId]);
    filled += r?.result.filled ?? 0;
    unsure += r?.result.unsure ?? 0;
  }
  const skipped = all.filter((f) => !f.key && f.empty && f.label && f.label.length < 80 && f.kind !== "text").map((f) => f.label);
  return { v: VERSION, filled, unsure, cover: Boolean(texts.cover) && needCover, coverNeedsJob: needCover && !jobId, questions: unanswered, skipped: [...new Set(skipped)] };
}

chrome.runtime.onMessage.addListener((m: Record<string, unknown>, sender: { tab?: { id?: number } }, reply: (r: unknown) => void) => {
  const tabId = sender.tab?.id;
  void (async () => {
    switch (m.type) {
      case "options": chrome.runtime.openOptionsPage(); return reply({});
      case "match": return reply(await api("POST", "/match", m.page));
      case "addJob": {
        let pg = m.page as { url: string; title: string; heading: string; site: string; text: string };
        // On an application form, read the job ad behind it instead (the form is not the posting).
        const ad = adUrlFor(pg.url);
        if (ad) {
          try {
            const res = await fetch(ad, { credentials: "include", headers: { Accept: "text/html" } });
            if (res.ok) {
              const a = readAd(await res.text());
              if (a.text.length >= 200) pg = { url: ad, title: a.title ?? pg.title, heading: a.title ?? pg.heading, site: a.company ?? pg.site, text: a.text };
            }
          } catch { /* keep the form page */ }
        }
        const title = (pg.heading || pg.title.split(/\s[|–-]\s/)[0] || "Job").slice(0, 200);
        return reply(await api("POST", "/job", { url: pg.url, title, ...(pg.site ? { company: pg.site.slice(0, 160) } : {}), text: pg.text }));
      }
      case "fill": return reply(tabId ? await fillTab(tabId, (m.jobId as number | null) ?? null) : { error: "no tab" });
      case "remember": {
        if (!tabId) return reply({ saved: 0 });
        const frames = await inFrames<{ label: string; value: string }[]>(tabId, () => (globalThis as unknown as { __gruCollect?: () => { label: string; value: string }[] }).__gruCollect?.() ?? []);
        const items = frames.flatMap((f) => f.result).map((x) => ({ question: x.label, answer: x.value }));
        return reply(items.length ? await api("POST", "/answers/save", { items }) : { saved: 0 });
      }
      case "draft": {
        const d = await api<{ text: string | null; reason?: string }>("POST", "/draft", { question: String(m.label).slice(0, 500), ...(m.jobId ? { job_id: m.jobId } : {}) });
        if (!d.text || !tabId) return reply({ ok: false, reason: d.reason ?? d.error });
        const fill: [string, Fill][] = [[String(m.fid), { value: d.text, sure: false, from: "memory" }]];
        await inFrames(tabId, (v: [string, Fill][]) => { const G = globalThis as unknown as { __gruScan: () => unknown; __gruFill: (v: [string, Fill][]) => unknown }; G.__gruScan(); return G.__gruFill(v); }, [fill], [Number(m.frameId)]);
        return reply({ ok: true });
      }
      case "applied": return reply(await api("POST", "/applied", { job_id: m.jobId }));
      default: return reply({ error: "unknown" });
    }
  })();
  return true; // reply asynchronously
});
