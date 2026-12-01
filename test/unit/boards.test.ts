import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseHnComment, parseRemotive } from "../../apps/worker/src/jobs/boards.ts";
import { titleFits } from "../../apps/worker/src/lib/ats.ts";

describe("job boards", () => {
  it("keeps junior product manager roles but not plain or senior ones", () => {
    for (const t of ["Associate Product Manager", "Junior Product Manager", "Graduate Product Manager", "APM - Payments", "Product Manager Intern"]) assert.equal(titleFits(t), true, t);
    for (const t of ["Product Manager", "Senior Product Manager", "Engineering Manager", "Group Product Manager"]) assert.equal(titleFits(t), false, t);
    for (const t of ["Junior Developer", "Graduate Software Engineer", "Junior Data Analyst"]) assert.equal(titleFits(t), true, t);
  });
  it("reads Remotive jobs and links back to Remotive", () => {
    const jobs = parseRemotive({ jobs: [{ id: 5, title: "Junior Developer", company_name: "Acme", candidate_required_location: "Worldwide", url: "https://remotive.com/remote-jobs/software-dev/junior-developer-5", publication_date: "2027-01-02T10:00:00", description: "<p>Build &amp; ship</p>", job_type: "full_time" }, { id: 6, title: "x", company_name: "", url: "https://remotive.com/x" }] });
    assert.equal(jobs.length, 1);
    assert.deepEqual({ ...jobs[0], posted_at: undefined }, { id: "5", title: "Junior Developer", company: "Acme", location: "Worldwide", url: "https://remotive.com/remote-jobs/software-dev/junior-developer-5", posted_at: undefined, description: "Build & ship", employment_type: "full time" });
  });
  it("reads a Hacker News hiring post's header line", () => {
    const p = parseHnComment({ objectID: "42", created_at_i: 1, comment_text: "Kiwi Robotics | Junior Software Engineer | Auckland, New Zealand (ONSITE) | Full-time<p>We build farm robots." });
    assert.deepEqual({ company: p?.company, title: p?.title, location: p?.location, url: p?.url }, { company: "Kiwi Robotics", title: "Junior Software Engineer", location: "Auckland, New Zealand (ONSITE)", url: "https://news.ycombinator.com/item?id=42" });
    assert.equal(parseHnComment({ objectID: "1", comment_text: "Is this remote?" }), null);
  });
});
