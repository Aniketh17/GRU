import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildValues, classify, pickOption, siteAllowed, type FieldDesc, type Profile, type ScanField } from "../../apps/extension/src/fields.ts";
import { bestAnswer, jobIdFromUrl, questionSimilarity } from "../../apps/worker/src/lib/answers.ts";

const d = (label: string, extra: Partial<FieldDesc> = {}): FieldDesc => ({ label, name: "", id: "", autocomplete: "", placeholder: "", type: "text", tag: "input", options: [], ...extra });

describe("which field is which", () => {
  it("recognises the usual NZ application fields", () => {
    const cases: [string, string | null, "text" | "textarea" | "select" | "radio"][] = [
      ["First name", "first_name", "text"], ["Last Name *", "last_name", "text"], ["Email address", "email", "text"], ["Mobile number", "phone", "text"],
      ["LinkedIn Profile", "linkedin", "text"], ["GitHub", "github", "text"], ["Portfolio / Website", "portfolio", "text"],
      ["Do you have the legal right to work in New Zealand?", "work_rights_yes", "radio"], ["Will you now or in the future require visa sponsorship?", "sponsorship", "radio"],
      ["Are you a New Zealand citizen or permanent resident?", "citizen", "select"], ["What is your current visa type?", "work_rights_text", "text"],
      ["What is your notice period?", "notice", "text"], ["Salary expectations (NZD)", "salary", "text"], ["How did you hear about this role?", "heard", "select"],
      ["Cover letter", "cover_letter", "textarea"], ["Why do you want to work at Xero?", "why_company", "textarea"],
      ["Tell us about a project you are proud of", "question", "textarea"], ["Company name", null, "text"],
    ];
    for (const [label, key, kind] of cases) assert.equal(classify(d(label), kind), key, label);
  });
  it("leaves personal, legal and file questions alone", () => {
    for (const label of ["Gender", "Ethnicity", "Iwi affiliation", "Do you identify as having a disability?", "Date of birth", "I agree to the privacy policy", "Upload your CV", "Have you been convicted of a criminal offence?"]) {
      assert.equal(classify(d(label), "select"), null, label);
    }
    assert.equal(classify(d("Resume", { type: "file" }), "text"), null);
  });
  it("uses the autocomplete hint when the label says nothing", () => {
    assert.equal(classify(d("", { autocomplete: "given-name" }), "text"), "first_name");
    assert.equal(classify(d("", { name: "candidate[email]" }), "text"), "email");
  });
});

const P: Profile = { full_name: "Ani K", first_name: "Ani", last_name: "K", email: "ani@example.com", phone: "021 123 4567", city: "Auckland", country: "New Zealand", linkedin: "https://linkedin.com/in/ani", github: "https://github.com/ani", portfolio: null, work_rights: "Post-study work visa (open work rights in New Zealand); no sponsorship needed", notice: "Two weeks", salary: "NZD 70,000-80,000", relocate: null, heard: "Company website", degree: "BSc Computer Science", school: "University of Auckland", grad_year: "2026", needs_sponsorship: false, nz_resident: false };
const f = (fid: string, key: ScanField["key"], empty = true): ScanField => ({ fid, label: fid, key, kind: "text", options: [], empty });

describe("what goes in each field", () => {
  it("fills known answers, never overwrites what is already there, and marks guesses for checking", () => {
    const v = buildValues([f("a", "first_name"), f("b", "sponsorship"), f("c", "work_rights_yes"), f("d", "citizen"), f("e", "email", false), f("g", "cover_letter"), f("h", "question"), f("i", "relocate")], P, { cover: "Dear Hiring Team,", why_role: null, why_company: null }, new Map([["h", "I built GRU."]]));
    assert.deepEqual(v.get("a"), { value: "Ani", sure: true, from: "profile" });
    assert.equal(v.get("b")?.value, "No");
    assert.equal(v.get("c")?.value, "Yes");
    assert.deepEqual({ value: v.get("d")?.value, sure: v.get("d")?.sure }, { value: "No", sure: false });
    assert.equal(v.has("e"), false); // already filled by Ani
    assert.equal(v.get("g")?.from, "cover");
    assert.equal(v.get("h")?.value, "I built GRU.");
    assert.equal(v.has("i"), false); // nothing known: left empty
  });
  it("picks the right option for yes/no and text answers", () => {
    assert.equal(pickOption(["Select…", "Yes, I am", "No"], "Yes"), 1);
    assert.equal(pickOption(["Select…", "Yes", "No, I am not"], "No"), 2);
    assert.equal(pickOption(["LinkedIn", "Seek", "Company website", "Friend"], "Company website"), 2);
    assert.equal(pickOption(["Red", "Blue"], "Green"), -1);
  });
  it("never runs on LinkedIn; Seek follows the switch", () => {
    assert.equal(siteAllowed("www.linkedin.com", true), "linkedin");
    assert.equal(siteAllowed("www.seek.co.nz", true), "ok");
    assert.equal(siteAllowed("www.seek.co.nz", false), "seek_off");
    assert.equal(siteAllowed("westpacnz.wd105.myworkdayjobs.com", false), "ok");
  });
});

describe("answer memory and job links", () => {
  it("reuses an earlier answer only for a genuinely similar question", () => {
    assert.ok(questionSimilarity("Tell us about a project you're proud of", "Describe a project you are most proud of") >= 0.6);
    const bank = [{ id: 1, question: "Describe a project you are most proud of", answer: "GRU" }, { id: 2, question: "Why do you want to work in fintech?", answer: "x" }];
    assert.equal(bestAnswer("Tell us about a project you're proud of", bank)?.item.id, 1);
    assert.equal(bestAnswer("What is your favourite programming language?", bank), null);
  });
  it("finds the job id in careers and job-board links", () => {
    assert.equal(jobIdFromUrl("https://job-boards.greenhouse.io/acme/jobs/7654321/apply"), "7654321");
    assert.equal(jobIdFromUrl("https://jobs.lever.co/acme/5f1b2c3d-1111-2222-3333-444455556666/apply"), "5f1b2c3d-1111-2222-3333-444455556666");
    assert.equal(jobIdFromUrl("https://www.seek.co.nz/job/81234567/apply"), "81234567");
    assert.equal(jobIdFromUrl("https://nab.wd3.myworkdayjobs.com/bnz_careers/job/Auckland/Data-Engineer_JR122830/apply"), "/job/Auckland/Data-Engineer_JR122830");
  });
});

import { adUrlFor, readAd } from "../../apps/extension/src/adpage.ts";
describe("adding a job from its application form", () => {
  it("finds the job ad behind a form", () => {
    assert.equal(adUrlFor("https://www.seek.co.nz/job/81234567/apply"), "https://www.seek.co.nz/job/81234567");
    assert.equal(adUrlFor("https://www.seek.co.nz/job/81234567/apply/role-requirements?x=1"), "https://www.seek.co.nz/job/81234567");
    assert.equal(adUrlFor("https://www.seek.co.nz/job/81234567"), null);
    assert.equal(adUrlFor("https://jobs.lever.co/acme/abc-123/apply"), "https://jobs.lever.co/acme/abc-123");
    assert.equal(adUrlFor("https://acme.co.nz/careers"), null);
  });
  it("reads title, company and posting from a Seek ad page", () => {
    const html = '<html><head><meta property="og:title" content="Graduate Data Analyst Job in Auckland - SEEK"></head><body><h1 data-automation="job-detail-title">Graduate Data Analyst</h1><span data-automation="advertiser-name">Kiwi Co</span><div data-automation="jobAdDetails"><p>We need a graduate analyst.</p><ul><li>Python &amp; SQL</li></ul></div><script>var x=1</script></body></html>';
    const a = readAd(html);
    assert.equal(a.title, "Graduate Data Analyst");
    assert.equal(a.company, "Kiwi Co");
    assert.match(a.text, /We need a graduate analyst\.\nPython & SQL/);
    assert.doesNotMatch(a.text, /var x/);
  });
});

describe("Seek's new address", () => {
  it("treats nz.seek.com like seek.co.nz", () => {
    assert.equal(siteAllowed("nz.seek.com", false), "seek_off");
    assert.equal(siteAllowed("nz.seek.com", true), "ok");
    assert.equal(adUrlFor("https://nz.seek.com/job/96042584/apply?sol=abc"), "https://nz.seek.com/job/96042584");
    assert.equal(jobIdFromUrl("https://nz.seek.com/job/96042584/apply?sol=abc"), "96042584");
  });
});
