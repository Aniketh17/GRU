// GRU for Chrome, on the page: finds the form's fields, fills the ones GRU can answer, and shows the panel (top frame only).
// It never clicks Submit and never touches file uploads. Every filled field is outlined so Ani can check it.
import { classify, isSeek, pickOption, siteAllowed, type FieldDesc, type Fill, type Kind, type ScanField } from "./fields.ts";

type G = typeof globalThis & { __gru?: boolean; __gruScan?: () => ScanField[]; __gruFill?: (v: [string, Fill][]) => Promise<Report>; __gruCollect?: () => { label: string; value: string }[]; __gruOpen?: () => void };
const g = globalThis as G;
export interface Report { filled: number; unsure: number; left: { fid: string; label: string }[] }

const GREEN = "#1f8a5b", AMBER = "#d08a00";
const text = (el: Element | null | undefined): string => (el ? (el as HTMLElement).innerText ?? el.textContent ?? "" : "").replace(/\s+/g, " ").trim();

function labelOf(el: HTMLElement): string {
  const byLabel = (el as HTMLInputElement).labels?.[0];
  if (byLabel) return text(byLabel);
  const aria = el.getAttribute("aria-label");
  if (aria) return aria.trim();
  const ids = el.getAttribute("aria-labelledby");
  if (ids) { const t = ids.split(/\s+/).map((i) => text(document.getElementById(i))).join(" ").trim(); if (t) return t; }
  const wrap = el.closest("label");
  if (wrap) return text(wrap);
  const fs = el.closest("fieldset")?.querySelector("legend");
  if (fs && (el as HTMLInputElement).type === "radio") return text(fs);
  // Workday and many custom forms: the question sits in an earlier sibling of an ancestor.
  let node: HTMLElement | null = el;
  for (let up = 0; up < 5 && node; up++) {
    let sib = node.previousElementSibling as HTMLElement | null;
    for (let n = 0; n < 3 && sib; n++, sib = sib.previousElementSibling as HTMLElement | null) {
      const t = text(sib);
      if (t && t.length <= 300 && !sib.querySelector("input,textarea,select")) return t;
    }
    node = node.parentElement;
  }
  return el.getAttribute("placeholder") ?? "";
}

/** A radio group's question: its fieldset legend, its radiogroup's name, or the text just before the group (not an option's own label). */
function groupLabel(first: HTMLInputElement): string {
  const legend = first.closest("fieldset")?.querySelector("legend");
  if (legend && text(legend)) return text(legend);
  const rg = first.closest<HTMLElement>("[role=radiogroup]");
  if (rg) {
    const aria = rg.getAttribute("aria-label");
    if (aria) return aria.trim();
    const ids = rg.getAttribute("aria-labelledby");
    if (ids) { const t = ids.split(/\s+/).map((i) => text(document.getElementById(i))).join(" ").trim(); if (t) return t; }
  }
  const own = first.closest("label") ?? first.labels?.[0] ?? first;
  let node: HTMLElement | null = (rg ?? own.parentElement) as HTMLElement | null;
  for (let up = 0; up < 4 && node; up++) {
    let sib = node.previousElementSibling as HTMLElement | null;
    for (let n = 0; n < 3 && sib; n++, sib = sib.previousElementSibling as HTMLElement | null) {
      const t = text(sib);
      if (t && t.length <= 300 && !sib.querySelector("input[type=radio]")) return t;
    }
    node = node.parentElement;
  }
  return first.name;
}

const visible = (el: HTMLElement) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
const SKIP_TYPES = new Set(["hidden", "submit", "button", "image", "reset", "file", "password", "checkbox", "range", "color"]);

interface Live { el: HTMLElement; radios?: HTMLInputElement[]; kind: Kind }
const live = new Map<string, Live>();

function describe(el: HTMLElement, label: string, kind: Kind, options: string[]): FieldDesc {
  return {
    label, name: el.getAttribute("name") ?? "", id: el.id ?? "", autocomplete: el.getAttribute("autocomplete") ?? "", placeholder: el.getAttribute("placeholder") ?? "",
    type: (el as HTMLInputElement).type ?? "", tag: el.tagName.toLowerCase(), options,
  };
}

export function scan(): ScanField[] {
  live.clear();
  const out: ScanField[] = [];
  let n = 0;
  const groups = new Map<string, HTMLInputElement[]>();
  for (const el of Array.from(document.querySelectorAll<HTMLElement>("input, textarea, select, [contenteditable='true']"))) {
    if (el.closest("#gru-panel-host") || !visible(el) || (el as HTMLInputElement).disabled || (el as HTMLInputElement).readOnly) continue;
    const type = ((el as HTMLInputElement).type ?? "").toLowerCase();
    if (el.tagName === "INPUT" && type === "radio") { const k = (el as HTMLInputElement).name || `r${n++}`; groups.set(k, [...(groups.get(k) ?? []), el as HTMLInputElement]); continue; }
    if (el.tagName === "INPUT" && SKIP_TYPES.has(type)) continue;
    const kind: Kind = el.tagName === "TEXTAREA" ? "textarea" : el.tagName === "SELECT" ? "select" : el.isContentEditable && el.tagName !== "INPUT" ? "editable" : "text";
    const options = kind === "select" ? Array.from((el as HTMLSelectElement).options).map((o) => o.text.trim()) : [];
    const label = labelOf(el);
    const fid = `f${n++}`;
    el.setAttribute("data-gru-fid", fid);
    live.set(fid, { el, kind });
    const value = kind === "editable" ? text(el) : (el as HTMLInputElement).value ?? "";
    const empty = kind === "select" ? (el as HTMLSelectElement).selectedIndex <= 0 : !value.trim();
    out.push({ fid, label, key: classify(describe(el, label, kind, options), kind), kind, options, empty });
  }
  for (const [, radios] of groups) {
    const first = radios[0] as HTMLInputElement;
    const label = groupLabel(first);
    const options = radios.map((r) => text(r.labels?.[0]) || r.value);
    const fid = `f${n++}`;
    live.set(fid, { el: first, radios, kind: "radio" });
    const key = classify(describe(first, label, "radio", options), "radio");
    // A cover-letter choice is "empty" even when "Don't include" is pre-selected: GRU still switches it to "Write" (an empty box is never overwritten).
    out.push({ fid, label, key, kind: "radio", options, empty: key === "cover_letter" || !radios.some((r) => r.checked) });
  }
  return out;
}

function setNative(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  // React and similar frameworks watch the native setter: set it that way, then announce the change.
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.dispatchEvent(new Event("blur", { bubbles: true }));
}

const mark = (el: HTMLElement, sure: boolean) => { el.style.outline = `2px solid ${sure ? GREEN : AMBER}`; el.style.outlineOffset = "2px"; el.setAttribute("data-gru-filled", sure ? "sure" : "check"); };

const WRITE_OPTION = /\b(write|type|enter|paste|compose)\b/i;
const NOT_WRITE = /\b(upload|attach|don'?t|do not|no cover|without|skip|none)\b/i;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Seek and others ask "Cover letter: upload / write / none" first; the text box appears only after "Write" is chosen.
 * Choose "Write", wait for the new box (up to 3 s), then fill it.
 */
async function writeCover(radios: HTMLInputElement[], letter: string): Promise<HTMLElement | null> {
  const opt = radios.find((x) => { const t = text(x.labels?.[0]) || x.value; return WRITE_OPTION.test(t) && !NOT_WRITE.test(t); });
  if (!opt) return null;
  const before = new Set(Array.from(document.querySelectorAll("textarea, [contenteditable='true']")).filter((e) => visible(e as HTMLElement)));
  if (!opt.checked) opt.click();
  for (let i = 0; i < 30; i++) {
    const box = Array.from(document.querySelectorAll<HTMLElement>("textarea, [contenteditable='true']"))
      .find((e) => visible(e) && !e.closest("#gru-panel-host") && (!before.has(e) || /cover/i.test(labelOf(e))) && !((e as HTMLTextAreaElement).value ?? e.textContent ?? "").trim());
    if (box) {
      if (box.tagName === "TEXTAREA") setNative(box as HTMLTextAreaElement, letter);
      else { box.focus(); document.execCommand("insertText", false, letter); }
      return box;
    }
    await wait(100);
  }
  return null;
}

export async function fill(values: [string, Fill][]): Promise<Report> {
  const r: Report = { filled: 0, unsure: 0, left: [] };
  const want = new Map(values);
  for (const [fid, l] of live) {
    const v = want.get(fid);
    if (!v) continue;
    let ok = false;
    if (l.kind === "radio" && l.radios && v.from === "cover") {
      const box = await writeCover(l.radios, v.value);
      if (box) { mark(box, v.sure); r.filled++; }
      continue;
    } else if (l.kind === "radio" && l.radios) {
      const i = pickOption(l.radios.map((x) => text(x.labels?.[0]) || x.value), v.value);
      if (i >= 0) { l.radios[i]?.click(); ok = true; }
    } else if (l.kind === "select") {
      const sel = l.el as HTMLSelectElement;
      const i = pickOption(Array.from(sel.options).map((o) => o.text), v.value);
      if (i > 0 || (i === 0 && sel.options[0]?.value)) { setNative(sel, sel.options[i]?.value ?? ""); ok = true; }
    } else if (l.kind === "editable") {
      l.el.focus();
      ok = document.execCommand("insertText", false, v.value);
    } else {
      setNative(l.el as HTMLInputElement, v.value);
      ok = true;
    }
    if (ok) { mark(l.el, v.sure); r.filled++; if (!v.sure) r.unsure++; }
  }
  return r;
}

/** Long answers Ani wrote himself, to remember for the next form. */
export function collect(): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  for (const f of scan()) {
    if (f.key !== "question" && f.key !== "why_company" && f.key !== "why_role") continue;
    const l = live.get(f.fid);
    const v = l ? (l.kind === "editable" ? text(l.el) : (l.el as HTMLTextAreaElement).value ?? "").trim() : "";
    if (v.length >= 20 && f.label.length >= 8) out.push({ label: f.label.slice(0, 500), value: v.slice(0, 6000) });
  }
  return out;
}

// ---------------------------------------------------------------- panel (top frame only)
declare const chrome: { runtime: { sendMessage: (m: unknown) => Promise<unknown>; onMessage: { addListener: (f: (m: { type: string }) => void) => void }; openOptionsPage?: () => void }; storage: { local: { get: (k: string[]) => Promise<Record<string, unknown>>; set: (v: Record<string, unknown>) => Promise<void> } } };

interface JobInfo { id: number; title: string; company: string | null; status: string; verdict: string | null; verdict_reason: string | null; score: number | null }
/** False after the extension is reloaded or updated: this copy of GRU on the page can no longer reach Chrome. */
const alive = (): boolean => { try { return Boolean((chrome.runtime as { id?: string }).id); } catch { return false; } };
const STALE = "GRU was updated. Refresh this page to use the new version.";
async function send<T>(m: Record<string, unknown>): Promise<T & { error?: string }> {
  if (!alive()) return { error: STALE } as T & { error: string };
  try { return (await chrome.runtime.sendMessage(m)) as T & { error?: string }; } catch { return { error: STALE } as T & { error: string }; }
}
async function stored(keys: string[]): Promise<Record<string, unknown>> {
  if (!alive()) return {};
  try { return await chrome.storage.local.get(keys); } catch { return {}; }
}

function pageInfo() {
  const q = (s: string) => document.querySelector(s);
  const heading = text(q("[data-automation='job-detail-title'], h1, [data-automation-id='jobPostingHeader']"));
  const site = (q("meta[property='og:site_name']") as HTMLMetaElement | null)?.content ?? text(q("[data-automation='advertiser-name']"));
  return { url: location.href, title: document.title, heading, site };
}

const CSS = `:host{all:initial}*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
.p{position:fixed;top:16px;right:16px;width:340px;max-height:calc(100vh - 32px);overflow:auto;background:#fff;color:#1b1d1c;border:1px solid #dcdcd6;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.18);padding:14px;font-size:13px;line-height:1.4;z-index:2147483647}
.h{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}.h b{font-size:14px;letter-spacing:.06em}
button{cursor:pointer;border:1px solid #dcdcd6;background:#fff;border-radius:9px;padding:7px 11px;font-size:12.5px;font-weight:600;color:#1b1d1c}
button.pr{background:#1f6f63;color:#fff;border-color:#1f6f63}button:disabled{opacity:.55;cursor:default}
.x{border:none;background:none;font-size:18px;padding:0 4px;color:#6b6f6a}.m{color:#6b6f6a;font-size:12px}.row{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
.pill{display:inline-block;border-radius:99px;padding:1px 8px;font-size:11.5px;font-weight:600;margin-right:6px}.apply{background:#dff1ea;color:#1f6f63}.stretch{background:#fbefd8;color:#8a5a00}.skip{background:#f9e0de;color:#a3302a}
ul{margin:6px 0;padding-left:18px}li{margin:3px 0}.sw{display:flex;gap:8px;align-items:center;margin-top:10px;font-size:12px;color:#40443f}
.fab{position:fixed;right:18px;bottom:18px;z-index:2147483646;border-radius:99px;background:#1f6f63;color:#fff;border:none;padding:10px 16px;font-weight:700;box-shadow:0 8px 24px rgba(0,0,0,.2)}`;

let host: HTMLElement | null = null;
let job: JobInfo | null = null;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.append(k);
  return e;
}

async function render(root: ShadowRoot): Promise<void> {
  const box = root.querySelector(".p") as HTMLElement;
  box.replaceChildren();
  const close = el("button", { class: "x", "aria-label": "Close GRU" }, "×");
  close.onclick = () => { host?.remove(); host = null; };
  box.append(el("div", { class: "h" }, el("b", {}, "GRU"), close));
  if (!alive()) { box.append(el("p", {}, STALE)); return; }
  const store = await stored(["seek", "key"]);
  const seekOn = store.seek !== false;
  const allowed = siteAllowed(location.hostname, seekOn);
  if (allowed === "linkedin") { box.append(el("p", {}, "GRU doesn’t run on LinkedIn (its rules forbid tools that fill its forms). Fill this one yourself.")); return; }
  if (!store.key) {
    const b = el("button", { class: "pr" }, "Connect GRU");
    b.onclick = () => void send({ type: "options" });
    box.append(el("p", {}, "Connect the extension to GRU first: create a key in GRU (Settings, Chrome extension) and paste it into the extension’s options."), b);
    return;
  }
  if (allowed === "seek_off") box.append(el("p", { class: "m" }, "GRU is switched off on Seek."));
  else {
    const status = el("p", { class: "m" }, "Finding this job in GRU…");
    box.append(status);
    const m = await send<{ job: JobInfo | null }>({ type: "match", page: pageInfo() });
    job = m.job ?? null;
    status.replaceChildren();
    if (m.error === "unauthorized") status.append("The connection key was not accepted. Create a new one in GRU and paste it into the options.");
    else if (job) {
      const tone = job.verdict ?? "";
      status.append(...(tone ? [el("span", { class: `pill ${tone}` }, tone[0]!.toUpperCase() + tone.slice(1))] : []), `${job.title}${job.company ? ` · ${job.company}` : ""}${job.score !== null ? ` · ${job.score}/100` : ""}`);
      if (job.status === "applied") status.append(el("br"), "Already marked as applied.");
    } else {
      status.append("This job isn’t in GRU yet. ");
      const add = el("button", {}, "Add this job to GRU");
      add.onclick = async () => {
        add.disabled = true;
        const info = pageInfo();
        const r = await send<{ job: JobInfo | null }>({ type: "addJob", page: { ...info, text: document.body.innerText.slice(0, 30000) } });
        if (r.job) { job = r.job; void render(root); } else { add.disabled = false; add.textContent = "Couldn’t add it"; }
      };
      status.append(add);
    }
    const out = el("div");
    const fillBtn = el("button", { class: "pr" }, "Fill this form");
    fillBtn.onclick = async () => {
      fillBtn.disabled = true; fillBtn.textContent = "Filling…";
      const r = await send<{ v?: number; filled: number; unsure: number; cover: boolean; coverNeedsJob: boolean; questions: { frameId: number; fid: string; label: string }[]; skipped: string[] }>({ type: "fill", jobId: job?.id ?? null });
      fillBtn.disabled = false; fillBtn.textContent = "Fill again";
      out.replaceChildren();
      if (r.error) { out.append(el("p", {}, `Couldn’t fill: ${r.error}.`)); return; }
      if ((r.v ?? 0) < 3) { out.append(el("p", {}, "GRU was updated: open chrome://extensions, click the reload arrow on GRU for Chrome, then refresh this page.")); return; }
      out.append(el("p", {}, `Filled ${r.filled} field${r.filled === 1 ? "" : "s"}${r.unsure ? ` (${r.unsure} to check, outlined amber)` : ""}${r.cover ? ", including the cover letter" : ""}. Upload your resume, check everything, then submit.`));
      if (r.coverNeedsJob) out.append(el("p", {}, "This form has a cover letter, but GRU needs the job first to write it: open the job ad, click “Add this job to GRU”, then come back and fill again."));
      if (r.filled === 0 && !r.coverNeedsJob) out.append(el("p", { class: "m" }, "Nothing on this step matched what GRU knows. On multi-step forms (like Seek), press Continue and click Fill again on each step."));
      if (r.questions.length) {
        out.append(el("p", { class: "m" }, "Questions GRU couldn’t answer:"));
        const ul = el("ul");
        for (const qn of r.questions.slice(0, 8)) {
          const d = el("button", {}, "Draft with GRU");
          d.onclick = async () => {
            d.disabled = true; d.textContent = "Drafting…";
            const x = await send<{ ok: boolean; reason?: string }>({ type: "draft", jobId: job?.id ?? null, ...qn });
            d.textContent = x.ok ? "Drafted (outlined amber)" : x.reason === "allowance_used" ? "Today’s AI allowance is used up" : "Couldn’t draft this one";
          };
          ul.append(el("li", {}, `${qn.label.slice(0, 90)} `, d));
        }
        out.append(ul);
      }
      if (r.skipped.length) out.append(el("p", { class: "m" }, `Left for you: ${r.skipped.slice(0, 6).join("; ")}.`));
    };
    const remember = el("button", {}, "Remember my answers");
    remember.onclick = async () => { remember.disabled = true; const x = await send<{ saved: number }>({ type: "remember" }); remember.textContent = x.saved ? `Remembered ${x.saved}` : "Nothing new to remember"; };
    const applied = el("button", {}, "I applied");
    applied.onclick = async () => { if (!job) return; applied.disabled = true; const x = await send<{ ok?: boolean }>({ type: "applied", jobId: job.id }); applied.textContent = x.ok ? "Marked as applied" : "Couldn’t mark it"; };
    if (!job) applied.disabled = true;
    box.append(el("div", { class: "row" }, fillBtn, remember, applied), out);
  }
  if (isSeek(location.hostname)) {
    const cb = el("input", { type: "checkbox", id: "gru-seek" }) as HTMLInputElement;
    cb.checked = seekOn;
    cb.onchange = async () => { if (alive()) await chrome.storage.local.set({ seek: cb.checked }).catch(() => undefined); void render(root); };
    box.append(el("label", { class: "sw", for: "gru-seek" }, cb, "Use GRU on Seek"));
  }
}

function open(): void {
  if (window.top !== window) return;
  if (host) { void render(host.shadowRoot as ShadowRoot); return; }
  host = el("div", { id: "gru-panel-host" });
  const root = host.attachShadow({ mode: "open" });
  root.append(el("style", {}, CSS), el("div", { class: "p", role: "dialog", "aria-label": "GRU" }));
  document.documentElement.append(host);
  void render(root);
}

let fabBusy = false; // the first check and the page watcher can run at the same moment: only one may add the button
async function fab(): Promise<void> {
  if (fabBusy || window.top !== window || document.getElementById("gru-fab-host")) return;
  if (!alive()) return;
  fabBusy = true;
  try { await addFab(); } finally { fabBusy = false; }
}
async function addFab(): Promise<void> {
  const store = await stored(["seek"]);
  if (document.getElementById("gru-fab-host")) return;
  if (siteAllowed(location.hostname, store.seek !== false) !== "ok") return;
  // Only where there is a form worth filling (or a job ad that can be added).
  const formish = document.querySelectorAll("input:not([type=hidden]), textarea").length >= 2 || /\/job\//.test(location.pathname);
  if (!formish) return;
  const h = el("div", { id: "gru-fab-host" });
  const root = h.attachShadow({ mode: "open" });
  const b = el("button", { class: "fab", "aria-label": "Open GRU" }, "GRU · Fill");
  b.onclick = () => { open(); };
  root.append(el("style", {}, CSS), b);
  document.documentElement.append(h);
}

/**
 * Seek, Workday and most hiring systems are single-page apps: moving from a job ad to its form changes the page without reloading
 * it, and the form is drawn after the page loads. Look again whenever the address or the page changes (at most once a second).
 */
function watchPage(): void {
  if (window.top !== window) return;
  let last = location.href;
  let timer = 0;
  const check = () => { timer = 0; if (alive() && !document.getElementById("gru-fab-host")) void fab().catch(() => undefined); };
  const soon = () => { if (!timer) timer = window.setTimeout(check, 800); };
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true });
  window.setInterval(() => { if (location.href !== last) { last = location.href; soon(); } }, 1000);
}

if (!g.__gru) {
  g.__gru = true;
  g.__gruScan = scan;
  g.__gruFill = fill;
  g.__gruCollect = collect;
  g.__gruOpen = open;
  try {
    chrome.runtime.onMessage.addListener((m) => { if (m?.type === "open") open(); });
    void fab();
    watchPage();
  } catch { /* outside the extension (tests): helpers only */ }
}
