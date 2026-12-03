// GRU for Chrome: the real built content script on a sample NZ application form (no extension APIs needed for scan and fill).
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { buildValues, type Profile, type ScanField } from "../../apps/extension/src/fields.ts";

const FORM = `<!doctype html><html><body><form>
  <label for="fn">First name *</label><input id="fn" name="first_name">
  <label for="ln">Last name</label><input id="ln" name="last_name" value="Existing">
  <input type="email" autocomplete="email" aria-label="Email">
  <div><span>Mobile number</span></div><div><input id="ph" type="tel"></div>
  <label for="cit">Are you a New Zealand citizen or permanent resident?</label>
  <select id="cit"><option value="">Select…</option><option value="y">Yes</option><option value="n">No</option></select>
  <fieldset><legend>Do you have the legal right to work in New Zealand?</legend>
    <label><input type="radio" name="rtw" value="1"> Yes</label><label><input type="radio" name="rtw" value="0"> No</label></fieldset>
  <label for="cl">Cover letter</label><textarea id="cl"></textarea>
  <label for="q1">Tell us about a project you are proud of</label><textarea id="q1"></textarea>
  <label for="gen">Gender</label><select id="gen"><option value="">Select…</option><option>Female</option><option>Male</option></select>
  <label for="cv">Resume/CV</label><input id="cv" type="file">
  <button type="submit">Submit application</button>
</form></body></html>`;

const P: Profile = { full_name: "Test Person", first_name: "Test", last_name: "Person", email: "test@example.com", phone: "021 000 0000", city: "Auckland", country: "New Zealand", linkedin: null, github: null, portfolio: null, work_rights: "Open work visa", notice: null, salary: null, relocate: null, heard: null, degree: null, school: null, grad_year: null, needs_sponsorship: false, nz_resident: false };

test("fills a sample application form, leaves personal questions and files alone, and never submits", async ({ page }) => {
  let submitted = false;
  page.on("request", (r) => { if (r.method() === "POST") submitted = true; });
  await page.setContent(FORM);
  await page.addScriptTag({ content: readFileSync("apps/extension/dist/content.js", "utf8") });
  const fields = await page.evaluate(() => (globalThis as unknown as { __gruScan: () => ScanField[] }).__gruScan());
  const keys = Object.fromEntries(fields.map((f) => [f.label, f.key]));
  expect(keys).toMatchObject({ "First name *": "first_name", "Mobile number": "phone", "Are you a New Zealand citizen or permanent resident?": "citizen", "Do you have the legal right to work in New Zealand?": "work_rights_yes", "Cover letter": "cover_letter", "Tell us about a project you are proud of": "question", Gender: null });

  const values = [...buildValues(fields, P, { cover: "Dear Hiring Team,\n\nI am applying.", why_role: null, why_company: null }, new Map())];
  const report = await page.evaluate((v) => (globalThis as unknown as { __gruFill: (v: unknown) => { filled: number; unsure: number } }).__gruFill(v), values);
  expect(report.filled).toBe(6);
  expect(report.unsure).toBe(1); // the citizenship answer is outlined for checking
  await expect(page.locator("#fn")).toHaveValue("Test");
  await expect(page.locator("#ln")).toHaveValue("Existing"); // never overwrites
  await expect(page.locator("input[type=email]")).toHaveValue("test@example.com");
  await expect(page.locator("#ph")).toHaveValue("021 000 0000");
  await expect(page.locator("#cit")).toHaveValue("n");
  await expect(page.locator("input[name=rtw][value='1']")).toBeChecked();
  await expect(page.locator("#cl")).toHaveValue(/^Dear Hiring Team,/);
  await expect(page.locator("#q1")).toHaveValue(""); // no saved answer: left for Ani (or "Draft with GRU")
  await expect(page.locator("#gen")).toHaveValue("");
  await expect(page.locator("#fn")).toHaveAttribute("data-gru-filled", "sure");
  await expect(page.locator("#cit")).toHaveAttribute("data-gru-filled", "check");
  expect(submitted).toBe(false);
});

const SEEK_COVER = `<!doctype html><html><body><form>
  <fieldset><legend>Cover letter</legend>
    <label><input type="radio" name="cl" value="upload"> Upload a cover letter</label>
    <label><input type="radio" name="cl" value="write"> Write a cover letter</label>
    <label><input type="radio" name="cl" value="none" checked> Don't include a cover letter</label>
  </fieldset><div id="slot"></div>
  <script>document.querySelectorAll("input[name=cl]").forEach((r) => r.addEventListener("change", () => {
    document.getElementById("slot").innerHTML = r.value === "write" ? '<textarea id="letter" aria-label="Write your cover letter"></textarea>' : ""; }));</script>
</form></body></html>`;

test("Seek-style cover letter: chooses 'Write a cover letter', waits for the box, and fills it", async ({ page }) => {
  await page.setContent(SEEK_COVER);
  await page.addScriptTag({ content: readFileSync("apps/extension/dist/content.js", "utf8") });
  const fields = await page.evaluate(() => (globalThis as unknown as { __gruScan: () => ScanField[] }).__gruScan());
  expect(fields.find((f) => f.kind === "radio")?.key).toBe("cover_letter");
  // "Don't include" is pre-selected, as on Seek: GRU must still switch it to Write.
  const values = [...buildValues(fields, P, { cover: "Dear Hiring Team,\n\nI am applying.", why_role: null, why_company: null }, new Map())];
  const report = await page.evaluate((v) => (globalThis as unknown as { __gruFill: (v: unknown) => Promise<{ filled: number }> }).__gruFill(v), values);
  expect(report.filled).toBe(1);
  await expect(page.locator("input[value=write]")).toBeChecked();
  await expect(page.locator("#letter")).toHaveValue(/^Dear Hiring Team,/);
});
