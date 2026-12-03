// GRU for Chrome loaded as a real extension, on a stand-in Seek page that behaves like Seek: it draws the form after loading
// and moves from the job ad to the form without reloading. (Real Seek blocks automated browsers, so its pages are simulated.)
import { chromium, expect, test } from "@playwright/test";
import path from "node:path";

const PAGE = `<!doctype html><html><head><title>Graduate Data Analyst Job in Auckland - SEEK</title></head><body><div id="app">Loading…</div>
<script>
  setTimeout(() => { document.getElementById("app").innerHTML = '<h1 data-automation="job-detail-title">Graduate Data Analyst</h1><a id="apply" href="#">Apply</a>';
    document.getElementById("apply").onclick = (e) => { e.preventDefault(); history.pushState({}, "", "/job/81234567/apply");
      document.getElementById("app").innerHTML = '<label for="cl">Cover letter</label><textarea id="cl"></textarea><label for="q">Which of the following statements best describes your right to work in New Zealand?</label><select id="q"><option>Select</option><option>I have a work visa</option></select>'; }; }, 1500);
</script></body></html>`;

test("the GRU button appears on Seek after moving to the application form without a reload, and the panel opens", async ({ browserName }, info) => {
  test.skip(browserName !== "chromium", "extensions need Chromium");
  test.skip(info.project.name !== "desktop", "one run is enough: it uses its own browser");
  const ext = path.resolve("apps/extension/dist");
  const ctx = await chromium.launchPersistentContext("", { channel: "chromium", headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  try {
    await ctx.route("https://nz.seek.com/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: PAGE }));
    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
    const page = await ctx.newPage();
    await page.goto("https://nz.seek.com/graduate-jobs");
    await expect(page.locator("#gru-fab-host")).toHaveCount(0); // nothing to fill yet
    await page.locator("#apply").click(); // same page, new address, form drawn now
    await expect(page.locator("#gru-fab-host")).toHaveCount(1, { timeout: 5000 });

    // What clicking the toolbar icon (or Alt+Shift+G) does: open the panel. Not connected yet, so it asks for the key.
    await sw.evaluate(async () => {
      const c = (globalThis as unknown as { chrome: { tabs: { query: (q: object) => Promise<{ id: number }[]>; sendMessage: (id: number, m: object, o: object) => Promise<unknown> } } }).chrome;
      const [t] = await c.tabs.query({ active: true });
      await c.tabs.sendMessage(t!.id, { type: "open" }, { frameId: 0 });
    });
    await expect(page.locator("#gru-panel-host")).toHaveCount(1);
    const text = await page.locator("#gru-panel-host").evaluate((h) => h.shadowRoot?.textContent ?? "");
    expect(text).toContain("Connect the extension to GRU first");
  } finally {
    await ctx.close();
  }
});
