// Renders GRU's PNG app icons from public/icons/favicon.svg (a cream serif G, outlined from Newsreader, on a green tile).
// Run after changing the SVG: node scripts/gen-icons.mjs
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const dir = new URL("../apps/web/public/icons/", import.meta.url);
const svg = readFileSync(new URL("favicon.svg", dir), "utf8");
const square = svg.replace(' rx="15"', ""); // the phone rounds these itself
const maskable = square.replace("<path ", '<path transform="translate(7 7) scale(.78)" '); // keeps the G inside the safe area

const browser = await chromium.launch();
for (const [name, size, src] of [["icon-192.png", 192, svg], ["icon-512.png", 512, svg], ["apple-touch-icon.png", 180, square], ["icon-maskable-512.png", 512, maskable]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${src}`);
  await page.screenshot({ path: new URL(name, dir).pathname.replace(/^\/([A-Z]:)/, "$1"), omitBackground: true });
  await page.close();
}
await browser.close();
console.log("icons written");
