import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractResumeFacts } from "../../apps/worker/src/jobs/scoring.ts";
import { DEFAULT_PROFILE, judgeJob, mustHaveLines, salaryMax } from "../../apps/worker/src/jobs/verdict.ts";

const RESUME = "Aniketh K\nBSc Computer Science, University of Auckland\n- Built a Python and SQL data pipeline on PostgreSQL with Docker\n- Built React dashboards in TypeScript";
const facts = extractResumeFacts(RESUME);
const none = { recent: 0, autoScreen: false };
const job = (description: string, title = "Graduate Data Engineer", company = "Acme") => ({ title, company, description });

const POSTING = `About the role
You will build pipelines.
What you'll need
- Experience with Python and SQL
- A degree in Computer Science or similar
- Familiarity with Docker
Nice to have
- Kafka
Benefits
- Free lunch`;

describe("verdicts", () => {
  it("reads must-haves from the requirements section only", () => {
    assert.deepEqual(mustHaveLines(POSTING), ["Experience with Python and SQL", "A degree in Computer Science or similar", "Familiarity with Docker"]);
  });
  it("says Apply, quoting the resume line that proves each must-have", () => {
    const v = judgeJob(RESUME, facts, job(POSTING), DEFAULT_PROFILE, none);
    assert.equal(v.verdict, "apply");
    assert.deepEqual(v.must.map((m) => m.status), ["meets", "meets", "meets"]);
    assert.match(v.must[0]?.proof ?? "", /Python/);
    assert.match(v.reason, /^Apply: you meet 3 of 3/);
  });
  it("skips when most must-haves are missing or the years are far above yours", () => {
    const missing = judgeJob(RESUME, facts, job("Requirements\n- Kubernetes in production\n- Terraform\n- Go services\n- Python"), DEFAULT_PROFILE, none);
    assert.equal(missing.verdict, "skip");
    assert.match(missing.reason, /missing most must-haves/);
    assert.equal(judgeJob(RESUME, facts, job(`${POSTING}\nRequirements\n- 5+ years of Python`), DEFAULT_PROFILE, none).verdict, "skip");
    assert.equal(judgeJob(RESUME, facts, job(`${POSTING}\nRequirements\n- 2 years of SQL`), DEFAULT_PROFILE, none).verdict, "stretch");
  });
  it("flags citizen-or-resident-only and clearance roles as a stretch for an open work visa, and allows them for residents", () => {
    const text = `${POSTING}\nApplicants must be NZ citizens or permanent residents only.`;
    const v = judgeJob(RESUME, facts, job(text), DEFAULT_PROFILE, none);
    assert.equal(v.verdict, "stretch");
    assert.ok(v.flags.some((f) => /citizens or residents/.test(f)));
    assert.equal(judgeJob(RESUME, facts, job(text), { ...DEFAULT_PROFILE, work_rights: "resident" }, none).verdict, "apply");
    assert.equal(judgeJob(RESUME, facts, job(`${POSTING}\nYou must have the right to work in New Zealand.`), DEFAULT_PROFILE, none).verdict, "apply");
  });
  it("respects the per-company limit, excluded employers and the salary floor, and flags fast rejections", () => {
    assert.equal(judgeJob(RESUME, facts, job(POSTING), DEFAULT_PROFILE, { recent: 2, autoScreen: false }).verdict, "skip");
    assert.equal(judgeJob(RESUME, facts, job(POSTING), { ...DEFAULT_PROFILE, excluded_employers: ["acme"] }, none).verdict, "skip");
    assert.equal(judgeJob(RESUME, facts, job(`${POSTING}\nSalary: $55,000 - $60,000`), { ...DEFAULT_PROFILE, salary_floor: 70000 }, none).verdict, "skip");
    const fast = judgeJob(RESUME, facts, job(POSTING), DEFAULT_PROFILE, { recent: 1, autoScreen: true });
    assert.equal(fast.verdict, "apply");
    assert.equal(fast.rank, 1);
    assert.equal(salaryMax("between $70k and $85k"), 85000);
  });
});
