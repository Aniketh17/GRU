// Answer memory (R8): match a form question to one Ani answered before, by word overlap. No AI.
const STOP = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "for", "on", "with", "at", "by", "is", "are", "be", "you", "your", "do", "does", "did", "we", "our", "us", "this", "that", "it", "please", "tell", "describe", "briefly", "what", "why", "how", "any", "have", "has", "if", "about", "would", "will", "can", "max", "words", "characters", "optional", "required", "most", "more", "some", "one", "time", "example"]);

export function questionTokens(q: string): string[] {
  return (q.toLowerCase().replace(/['’][a-z]+/g, "").replace(/\([^)]*\)/g, " ").match(/[a-z0-9+#]+/g) ?? []).map((w) => w.replace(/(?:ing|ed|es|s)$/, "")).filter((w) => w.length > 1 && !STOP.has(w));
}
export const questionNorm = (q: string): string => [...new Set(questionTokens(q))].sort().join(" ").slice(0, 300);

export function questionSimilarity(a: string, b: string): number {
  const A = new Set(questionTokens(a)), B = new Set(questionTokens(b));
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const t of A) if (B.has(t)) n++;
  return n / (A.size + B.size - n);
}

/** Close enough to reuse Ani's own answer without asking. */
export const REUSE_MIN = 0.6;

export interface Saved { id: number; question: string; answer: string }
export function bestAnswer(question: string, bank: Saved[]): { item: Saved; score: number } | null {
  let best: { item: Saved; score: number } | null = null;
  for (const item of bank) {
    const score = questionSimilarity(question, item.question);
    if (score >= REUSE_MIN && (!best || score > best.score)) best = { item, score };
  }
  return best;
}

/** A job id a careers or job-board link carries, used to find the job GRU already has for an application page. */
export function jobIdFromUrl(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const p = u.pathname;
  const gh = u.searchParams.get("gh_jid") ?? /\/jobs\/(\d{5,})/.exec(p)?.[1];
  if (gh) return gh;
  const uuid = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(p)?.[1];
  if (uuid) return uuid;
  const wd = /\/job\/[^?#]*?_([A-Z]{1,4}[-_]?\d{3,}(?:-\d+)?)/.exec(p)?.[0];
  if (wd) return wd.replace(/\/(?:apply|autofillWithResume|applyManually).*$/i, "");
  const seek = /\/job\/(\d{6,})/.exec(p)?.[1];
  if (seek) return seek;
  const wk = /\/j\/([A-Z0-9]{6,})/.exec(p)?.[1];
  if (wk) return wk;
  const sr = /\/(\d{10,})(?:[-/]|$)/.exec(p)?.[1];
  return sr ?? null;
}
