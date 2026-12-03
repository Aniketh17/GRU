import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkGrounded } from "../../apps/worker/src/lib/grounding.ts";
import { analyse, resumeBullets } from "../../apps/web/src/lib/tailor.ts";

const RESUME = `Aniketh
BSc Computer Science, University of Auckland

Projects
- Built GRU, a job-search assistant on Cloudflare Workers with TypeScript and D1, handling 5,000 emails a day
- Trained a PyTorch image classifier reaching 92% accuracy on a public dataset
- Organised the student robotics club and ran weekly meetings for 40 members

Skills
Python, TypeScript, SQL, Git, Docker
`;
const POSTING = `Graduate Data Engineer. Requirements: experience with Python and SQL. You must know Kafka and Airflow.
Nice to have: Docker, Kubernetes. We use Kafka heavily. Airflow pipelines are core to the role.`;

describe("tailor analysis", () => {
  it("finds the keywords the posting stresses that the resume lacks, most important first", () => {
    const a = analyse(RESUME, POSTING, "Graduate Data Engineer");
    const missing = a.keywords.filter((k) => k.state === "missing").map((k) => k.keyword);
    assert.ok(missing.includes("kafka") && missing.includes("airflow"));
    assert.ok(!a.keywords.some((k) => k.keyword === "python" && k.state === "missing"));
    assert.ok(a.keywords.length <= 8);
    assert.ok(a.coverage > 0 && a.coverage < 100);
  });
  it("only offers resume lines that really exist as achievements and targets", () => {
    const a = analyse(RESUME, POSTING, "Graduate Data Engineer");
    const lines = resumeBullets(RESUME);
    assert.equal(a.achievements.length, 2);
    for (const x of a.achievements) assert.ok(lines.includes(x.text));
    for (const t of a.targets) assert.ok(lines.includes(t));
    assert.equal(a.targets.length, 3);
  });
  it("suggests an education-first layout for a graduate role and never invents skills in the summary line", () => {
    const a = analyse(RESUME, POSTING, "Graduate Data Engineer");
    assert.equal(a.layout.sectionOrder[1], "Education");
    assert.ok(!/kafka|airflow/i.test(a.layout.summary ?? ""));
  });
});

describe("grounding: no invented claims", () => {
  it("accepts a rewrite that only reuses facts from the resume", () => {
    const g = checkGrounded("Built GRU, a job-search assistant, with TypeScript on Cloudflare Workers and D1", RESUME);
    assert.deepEqual(g, { ok: true, flagged: [] });
  });
  it("flags invented numbers, tools and names", () => {
    const g = checkGrounded("Built GRU with Kafka, serving 10,000 users at Google", RESUME);
    assert.equal(g.ok, false);
    assert.ok(g.flagged.includes("kafka") && g.flagged.includes("10000") && g.flagged.includes("google"));
  });
  it("treats a number that is in the resume as grounded", () => {
    assert.equal(checkGrounded("Reached 92% accuracy with PyTorch", RESUME).ok, true);
  });
});

describe("resume bullets", () => {
  it("ignores skills lists, education lines and headings", () => {
    const lines = resumeBullets("Skills: Python, TypeScript, SQL, Docker, Git\nBSc Computer Science, University of Auckland\nProjects\n- Built a tool that saved the team five hours every week");
    assert.deepEqual(lines, ["Built a tool that saved the team five hours every week"]);
  });
});

import { nameFromResume } from "../../apps/worker/src/lib/outreach.ts";
describe("cover-letter fixes", () => {
  it("does not treat greetings, sign-offs or a name before a full stop as invented", () => {
    const resume = "Ani K\n- Won 1st of 65+ teams at the Beyonders Hackathon";
    const letter = "Dear Hiring Team,\n\nI'm applying for the role at MAF NZ. I won 1st of 65+ teams at the Beyonders Hackathon.\n\nKind regards,\nAni K";
    assert.deepEqual(checkGrounded(letter, `${resume}\nMAF NZ is hiring`), { ok: true, flagged: [] });
    assert.equal(checkGrounded("I worked at Google.", resume).ok, false); // still catches real inventions
  });
  it("joins resume bullets that a PDF wrapped onto several lines", () => {
    const lines = resumeBullets("• Prompt\nwhisperer award for best use of AI; won 1st of 65+ teams at the Beyonders Hackathon\n• Built a data pipeline in Python for a student analytics project");
    assert.deepEqual(lines, ["Prompt whisperer award for best use of AI; won 1st of 65+ teams at the Beyonders Hackathon", "Built a data pipeline in Python for a student analytics project"]);
  });
  it("reads the name from common resume headers", () => {
    assert.equal(nameFromResume("ANIKETH K | a@b.com | 021 000 000\n"), "Aniketh K");
    assert.equal(nameFromResume("Aniketh K\n"), "Aniketh K");
    assert.equal(nameFromResume("Curriculum Vitae\n"), null);
  });
});

import { aiPhrases, checkClaims } from "../../apps/worker/src/lib/grounding.ts";
describe("cover letters only claim what the resume shows, and sound human", () => {
  const RES = "Aniketh K\nMaster of Artificial Intelligence\nData Engineering Intern, Manukora: built an LLM-agent system that writes, tests and deploys ETL pipelines in Python\nTechnical Leadership: Coordinated backend architecture for a 4-person team";
  const JD = "MAF NZ builds grading, sorting and packaging lines. You will do PLC programming, use SQL and improve OEE. Java or JavaScript an advantage.";
  it("catches job-ad skills presented as the applicant's own (the real letter Ani got)", () => {
    const bad = "My proficiency in languages such as Python, Java, and JavaScript, as well as my experience with PLC programming, SQL, and OEE, aligns well with the requirements of this role.";
    const g = checkClaims(bad, RES, "Junior Automation Engineer MAF NZ", JD);
    assert.equal(g.ok, false);
    for (const w of ["java", "javascript", "plc", "oee", "sql"]) assert.ok(g.flagged.includes(w), w);
  });
  it("still lets sentences about the company use the job ad, and true claims through", () => {
    const ok = "MAF NZ builds grading, sorting and packaging lines, and the PLC side of that interests me. At Manukora I built an LLM-agent system that writes, tests and deploys ETL pipelines in Python.";
    assert.equal(checkClaims("MAF NZ builds grading, sorting and packaging lines with PLC programming.", RES, "MAF NZ", JD).ok, true);
    assert.equal(checkClaims("At Manukora I built an LLM-agent system that writes, tests and deploys ETL pipelines in Python.", RES, "MAF NZ", JD).ok, true);
    void ok;
  });
  it("lists machine-sounding phrases", () => {
    assert.deepEqual(aiPhrases("I'm excited to apply, where I can utilize my skills. I'm confident I'd be a great asset."), ["excited to apply", "i'm excited", "utilize", "great asset", "i'm confident", "confident that"].filter((p) => "i'm excited to apply, where i can utilize my skills. i'm confident i'd be a great asset.".includes(p)));
    assert.deepEqual(aiPhrases("At Manukora I built the pipeline agent, and it now runs every night."), []);
  });
});

