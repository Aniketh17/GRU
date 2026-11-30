// "Hey GRU" (R7d). Listens for the wake phrase with the browser's ON-DEVICE speech recognition only, so no audio leaves the
// device and it costs nothing. Off by default, per device; only while GRU is open and on screen. Browsers without on-device
// recognition (iPhone) cannot do this; there, "Hey Siri, GRU brief" works instead (Settings, Hands-free).
import { WAKE } from "./voice-intents.ts";

export { WAKE };

type Rec = {
  lang: string; continuous: boolean; interimResults: boolean; processLocally?: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start(): void; stop(): void; abort(): void;
};
type RecCtor = { new (): Rec; available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string> };
const Ctor = (): RecCtor | undefined => {
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

/** Voice activation is for phones only (Ani, 2026-11-30): on a computer (Windows) GRU stays manual. */
export const isPhone = (): boolean => typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

const KEY = "gru.wake";
export const wakeEnabled = (): boolean => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };
export const setWakeEnabled = (on: boolean): void => { try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* ignore */ } };

/** True only when this browser confirms it can recognise English speech on the device. */
export async function wakeSupported(): Promise<boolean> {
  const C = Ctor();
  if (!C || typeof C.available !== "function") return false;
  try { return (await C.available({ langs: ["en-NZ"], processLocally: true })) === "available"; } catch { return false; }
}

/** Starts listening for the wake phrase; returns a stop function. Restarts itself after silence; pauses while hidden. */
export function startWake(onWake: () => void): () => void {
  const C = Ctor();
  if (!C) return () => undefined;
  let stopped = false;
  let rec: Rec | null = null;
  let timer = 0;
  const run = () => {
    if (stopped || document.hidden) return;
    rec = new C();
    rec.lang = "en-NZ";
    rec.continuous = true;
    rec.interimResults = true;
    rec.processLocally = true;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i]?.[0]?.transcript ?? "";
        if (WAKE.test(t)) { stopped = true; rec?.abort(); onWake(); return; }
      }
    };
    rec.onerror = (e) => { if (e.error === "not-allowed" || e.error === "service-not-allowed") stopped = true; };
    rec.onend = () => { if (!stopped) timer = window.setTimeout(run, 400); };
    try { rec.start(); } catch { timer = window.setTimeout(run, 2000); }
  };
  const vis = () => { if (document.hidden) rec?.abort(); else if (!stopped) run(); };
  document.addEventListener("visibilitychange", vis);
  run();
  return () => { stopped = true; window.clearTimeout(timer); document.removeEventListener("visibilitychange", vis); rec?.abort(); };
}
