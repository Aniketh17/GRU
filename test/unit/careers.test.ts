import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractVacancies } from "../../apps/worker/src/classify/alerts.ts";
import { extractCompanies } from "../../apps/worker/src/classify/company.ts";
import { cleanCompany, normalizeName } from "../../apps/worker/src/domain/normalize.ts";
import { parseFeed } from "../../apps/worker/src/lib/ats.ts";
import { discover, systemsOnPage, type Page } from "../../apps/worker/src/lib/careers.ts";
import { judge, titleContains } from "../../apps/worker/src/lib/dedupe.ts";

describe("company names", () => {
  it("drops the location LinkedIn appends, 'via SEEK' and invisible characters", () => {
    assert.equal(cleanCompany("ZURU &middot; Auckland (On-site)"), "ZURU");
    assert.equal(cleanCompany("Deloitte · Auckland, New Zealand"), "Deloitte");
    assert.equal(cleanCompany("Forsyth Barr Limited via SEEK"), "Forsyth Barr Limited");
    assert.equal(normalizeName("deloitte and middot auckland on site"), "deloitte");
    assert.equal(normalizeName("​AI Engineer​"), "ai engineer");
  });
  it("reads LinkedIn alerts that double-encode the separator", () => {
    const html = '<table><tr><td><a href="https://www.linkedin.com/comm/jobs/view/1234567890">AI Engineer</a></td></tr><tr><td>TVNZ &amp;middot; Auckland (Hybrid)</td></tr></table>';
    const [v] = extractVacancies(html);
    assert.deepEqual({ title: v?.title, company: v?.company, location: v?.location }, { title: "AI Engineer", company: "TVNZ", location: "Auckland (Hybrid)" });
  });
  it("names a company from its own email subdomain", () => {
    const g = extractCompanies({ name: "", address: "noreply@putahi.tvnz.co.nz", domain: "putahi.tvnz.co.nz" }, "Thank you for your application");
    assert.equal(g.find((x) => x.source === "domain")?.name, "TVNZ");
  });
  it("matches an application to the same job even when the titles differ slightly or the company is messy", () => {
    assert.equal(titleContains("AI Engineer", "AI Engineer Cloud Platforms"), true);
    assert.equal(titleContains("Engineer", "Senior Engineer"), false); // one word is not enough
    const app = { id: 26, company: "Deloitte New Zealand", company_norm: "deloitte new zealand", role: "​AI Engineer​", status: "rejected", applied_at: 1, source: "email" };
    assert.equal(judge({ title: "AI Engineer Cloud Platforms", company_norm: "deloitte and middot auckland auckland new zealand" }, [app]).status, "likely_applied");
  });
});

describe("careers-page discovery", () => {
  const site = (pages: Record<string, string>) => async (url: string): Promise<Page | null> => (pages[url] !== undefined ? { url, html: pages[url] as string } : null);
  it("follows the Careers link and finds a readable feed", async () => {
    const d = await discover("Kiwi Robotics", null, site({
      "https://www.kiwirobotics.co.nz": '<title>Kiwi Robotics</title><a href="/careers">Careers</a>',
      "https://www.kiwirobotics.co.nz/careers": '<a href="https://apply.workable.com/kiwi-robotics/">See open roles</a>',
    }));
    assert.deepEqual(d, { website: "https://www.kiwirobotics.co.nz", careers_url: "https://www.kiwirobotics.co.nz/careers", ats: "workable", slug: "kiwi-robotics", system: null });
  });
  it("names a hiring system it cannot read, and ignores a site that is not the company's", async () => {
    const d = await discover("Southern Bank", null, site({ "https://www.southernbank.co.nz": '<title>Southern Bank</title><a href="https://southernbank.wd3.myworkdayjobs.com/External">Join us</a>' }));
    assert.equal(d.system, "Workday");
    assert.equal(d.ats, null);
    const none = await discover("Acme", null, site({ "https://www.acme.co.nz": "<title>Domain for sale</title>" }));
    assert.equal(none.website, null);
  });
  it("spots a Greenhouse board embedded with a script tag", () => {
    const r = systemsOnPage({ url: "https://x.co.nz/careers", html: '<script src="https://boards.greenhouse.io/embed/job_board/js?for=pushpay"></script>' });
    assert.deepEqual(r.feed && { ats: r.feed.ats, slug: r.feed.slug }, { ats: "greenhouse", slug: "pushpay" });
  });
  it("parses Workable and SmartRecruiters feeds", () => {
    const w = parseFeed("workable", { jobs: [{ title: "Junior Developer", shortcode: "AB1", url: "https://apply.workable.com/j/AB1", city: "Auckland", country: "New Zealand", telecommuting: "false", published_on: "2027-01-01" }] });
    assert.deepEqual({ t: w[0]?.title, l: w[0]?.location }, { t: "Junior Developer", l: "Auckland, New Zealand" });
    const s = parseFeed("smartrecruiters", { content: [{ id: "77", name: "Graduate Analyst", releasedDate: "2027-01-01T00:00:00Z", location: { city: "Wellington", country: "nz" }, company: { identifier: "Acme" } }] });
    assert.deepEqual({ l: s[0]?.location, u: s[0]?.url }, { l: "Wellington, New Zealand", u: "https://jobs.smartrecruiters.com/Acme/77" });
  });
});
