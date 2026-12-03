// GRU for Chrome, options: paste the connection key from GRU, turn Seek on or off, test the connection.
declare const __GRU_ORIGIN__: string;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const chrome: any;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function load(): Promise<void> {
  const s = await chrome.storage.local.get(["key", "seek"]);
  $<HTMLInputElement>("key").value = typeof s.key === "string" ? s.key : "";
  $<HTMLInputElement>("seek").checked = s.seek !== false;
  $("origin").textContent = __GRU_ORIGIN__;
}

async function save(): Promise<void> {
  const key = $<HTMLInputElement>("key").value.trim();
  await chrome.storage.local.set({ key, seek: $<HTMLInputElement>("seek").checked });
  const out = $("status");
  out.textContent = "Saved. Checking the connection…";
  try {
    const r = await fetch(`${__GRU_ORIGIN__}/ext/ping`, { headers: { Authorization: `Bearer ${key}` } });
    out.textContent = r.ok ? "Connected to GRU." : "GRU didn’t accept this key. Create a new one in GRU (Settings, Chrome extension).";
  } catch { out.textContent = "Couldn’t reach GRU. Check your internet connection."; }
}

document.addEventListener("DOMContentLoaded", () => {
  void load();
  $("save").addEventListener("click", () => void save());
  $<HTMLInputElement>("seek").addEventListener("change", () => void chrome.storage.local.set({ seek: $<HTMLInputElement>("seek").checked }));
});
