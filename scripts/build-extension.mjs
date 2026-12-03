// Builds GRU for Chrome into apps/extension/dist (load it unpacked from there). GRU_ORIGIN overrides the GRU address.
import { build } from "esbuild";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const ORIGIN = (process.env.GRU_ORIGIN ?? "https://gru.aniketh123ani.workers.dev").replace(/\/$/, "");
// Hiring systems used in New Zealand (plus Seek, switchable). The content script shows its button only on these.
export const HOSTS = [
  "*://*.greenhouse.io/*", "*://jobs.lever.co/*", "*://jobs.ashbyhq.com/*", "*://apply.workable.com/*", "*://*.smartrecruiters.com/*",
  "*://*.myworkdayjobs.com/*", "*://*.myworkdaysite.com/*", "*://*.snaphire.com/*", "*://*.pageuppeople.com/*", "*://*.jobadder.com/*",
  "*://*.successfactors.com/*", "*://*.successfactors.eu/*", "*://*.sapsf.com/*", "*://*.teamtailor.com/*", "*://*.bamboohr.com/*",
  "*://*.elmotalent.com.au/*", "*://*.livehire.com/*", "*://*.applynow.net.au/*", "*://*.recruitee.com/*", "*://*.breezy.hr/*",
  "*://*.jobvite.com/*", "*://*.icims.com/*", "*://*.taleo.net/*", "*://*.seek.co.nz/*", "*://*.seek.com/*",
];
const out = process.env.EXT_OUT ?? "apps/extension/dist";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: { background: "apps/extension/src/background.ts", content: "apps/extension/src/content.ts", options: "apps/extension/src/options.ts" },
  bundle: true, format: "iife", target: "chrome120", outdir: out, minify: false, legalComments: "none",
  define: { __GRU_ORIGIN__: JSON.stringify(ORIGIN) },
});
const manifest = readFileSync("apps/extension/static/manifest.json", "utf8")
  .replace(/"__HOSTS__"/g, HOSTS.map((h) => JSON.stringify(h)).join(", "))
  .replace("__GRU_ORIGIN__", ORIGIN);
JSON.parse(manifest); // must stay valid JSON
writeFileSync(`${out}/manifest.json`, manifest);
copyFileSync("apps/extension/static/options.html", `${out}/options.html`);
copyFileSync("apps/web/public/icons/icon-192.png", `${out}/icon-192.png`);
console.log(`GRU for Chrome built in ${out} (GRU at ${ORIGIN})`);
