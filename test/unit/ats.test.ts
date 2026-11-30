import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aboutFromHtml, detectFromUrl, keep, locationFits, parseFeed, plainText, slugCandidates, titleFits } from "../../apps/worker/src/lib/ats.ts";

const NOW = 1_800_000_000;

describe("job feeds", () => {
  it("reads the feed from a careers link", () => {
    assert.deepEqual(detectFromUrl("https://jobs.lever.co/acme/123"), { ats: "lever", slug: "acme" });
    assert.deepEqual(detectFromUrl("https://boards.greenhouse.io/rocketlab"), { ats: "greenhouse", slug: "rocketlab" });
    assert.deepEqual(detectFromUrl("https://job-boards.greenhouse.io/embed/job_board?for=pushpay"), { ats: "greenhouse", slug: "pushpay" });
    assert.deepEqual(detectFromUrl("https://jobs.ashbyhq.com/halter"), { ats: "ashby", slug: "halter" });
    assert.equal(detectFromUrl("https://www.seek.co.nz/job/1"), null);
    assert.equal(detectFromUrl("not a url"), null);
  });
  it("guesses feed names from a company name", () => {
    assert.deepEqual(slugCandidates("Fisher & Paykel Healthcare Ltd"), ["fisherpaykelhealthcare", "fisher-paykel-healthcare", "fisherpaykel"]);
    assert.deepEqual(slugCandidates("Kōwhai Labs"), ["kowhailabs", "kowhai-labs"]);
    assert.deepEqual(slugCandidates("Halter"), ["halter"]);
  });
  it("parses Greenhouse, Lever and Ashby shapes and ignores junk", () => {
    const gh = parseFeed("greenhouse", { jobs: [{ id: 7, title: "Graduate Engineer", absolute_url: "https://x.com/j/7", location: { name: "Auckland" }, first_published: "2027-01-15T00:00:00Z", content: "&lt;p&gt;Build &amp;amp; ship&lt;/p&gt;" }] });
    assert.equal(gh[0]?.location, "Auckland");
    assert.equal(gh[0]?.description, "Build & ship");
    const lv = parseFeed("lever", [{ id: "a", text: "Data Analyst", hostedUrl: "https://jobs.lever.co/a/a", createdAt: 1_799_000_000_000, categories: { location: "Wellington", commitment: "Full-time" }, descriptionPlain: "About us", lists: [{ text: "You have", content: "<li>SQL</li>" }] }]);
    assert.equal(lv[0]?.posted_at, 1_799_000_000);
    assert.match(lv[0]?.description ?? "", /About us[\s\S]*You have[\s\S]*SQL/);
    const ab = parseFeed("ashby", { jobs: [{ id: "z", title: "ML Engineer", jobUrl: "https://jobs.ashbyhq.com/h/z", location: "Hamilton", secondaryLocations: [{ location: "Auckland" }], publishedAt: "2027-01-10T00:00:00Z", descriptionPlain: "Cows", isListed: true }, { id: "hidden", title: "X", jobUrl: "https://a.b/c", isListed: false }] });
    assert.equal(ab.length, 1);
    assert.equal(ab[0]?.location, "Hamilton / Auckland");
    assert.deepEqual(parseFeed("ashby", "nonsense"), []);
    assert.deepEqual(parseFeed("lever", { not: "a list" }), []);
  });
  it("keeps NZ or genuinely remote, tech, non-senior, fresh postings", () => {
    assert.equal(locationFits("Auckland, New Zealand"), true);
    assert.equal(locationFits("Remote"), true);
    assert.equal(locationFits("Remote - US"), false);
    assert.equal(locationFits("Sydney, Australia"), false);
    assert.equal(titleFits("Graduate Software Engineer"), true);
    assert.equal(titleFits("Senior Software Engineer"), false);
    assert.equal(titleFits("Account Executive"), false);
    const p = { id: "1", title: "Junior Data Engineer", location: "Wellington", url: "https://a.b/1", posted_at: NOW - 2 * 86400, description: null, employment_type: null };
    assert.equal(keep(p, NOW), true);
    assert.equal(keep({ ...p, posted_at: NOW - 30 * 86400 }, NOW), false);
  });
  it("reads what a company does from its own meta description, and decodes escaped HTML", () => {
    assert.equal(aboutFromHtml('<head><meta name="description" content="Halter builds solar collars that guide cattle."></head>'), "Halter builds solar collars that guide cattle.");
    assert.equal(aboutFromHtml("<head><title>x</title></head>"), null);
    assert.equal(plainText("&lt;b&gt;Hi&lt;/b&gt; there"), "Hi there");
  });
});
