// The NZ cover-letter engine against Ani's specification (section 16): eight job categories, incomplete profiles, missing details.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkClaims } from "../../apps/worker/src/lib/grounding.ts";
import { checkContext, cleanLetter, hiringContact, letterProblems, nzSpelling, planCover, salvageLetter, scenarioFor, skillName, stylePhrases, templateLetter, type CoverInput } from "../../apps/worker/src/lib/coverletter.ts";

const RESUME = `Ani K
Master of Artificial Intelligence, University of Auckland
Data Engineering Intern, Manukora
- Built an LLM-agent system in Python that writes, tests and deploys ETL pipelines for live API sources
- Coordinated backend architecture for a 4-person team to place 2nd of 20+ teams at the Cicada hackathon
Retail Assistant, Countdown
- Served customers at the checkout and restocked shelves during busy weekend shifts
Skills: Python, SQL, TypeScript, Docker, Git`;

const base = (over: Partial<CoverInput>): CoverInput => ({ name: "Ani K", title: "Graduate Software Engineer", company: "Kiwi Co", posting: "", about: null, resume: RESUME, answers: [], workRights: "Open work visa", notice: "Two weeks", ...over });
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

const CASES: { title: string; company: string; posting: string; expectHave: string[]; expectLack: string[] }[] = [
  { title: "Graduate Software Engineer", company: "Xero", posting: "Xero builds accounting software for small businesses. Requirements:\n- Experience with TypeScript and React\n- Git and testing", expectHave: ["TypeScript", "Git"], expectLack: ["React"] },
  { title: "Data Engineer", company: "Fonterra", posting: "Fonterra is a dairy co-operative owned by farmers. What you'll need:\n- Python and SQL\n- Airflow and dbt", expectHave: ["Python", "SQL"], expectLack: ["Airflow", "dbt"] },
  { title: "AI/ML Engineer", company: "Soul Machines", posting: "Soul Machines creates digital people. Requirements:\n- Python and PyTorch\n- Experience with LLMs", expectHave: ["Python"], expectLack: ["PyTorch"] },
  { title: "Customer Service Representative", company: "One NZ", posting: "One NZ connects New Zealanders. You will help customers over the phone. Requirements:\n- Great communication\n- Excel", expectHave: [], expectLack: ["Excel"] },
  { title: "Retail Assistant", company: "Briscoes", posting: "Briscoes sells homewares across New Zealand. You will serve customers and keep the store tidy.", expectHave: [], expectLack: [] },
  { title: "Operations Coordinator", company: "Mainfreight", posting: "Mainfreight moves freight around the world. Requirements:\n- Excel and Power BI\n- Strong organisation", expectHave: [], expectLack: ["Excel", "Power BI"] },
  { title: "Project Coordinator", company: "Downer", posting: "Downer builds infrastructure. Requirements:\n- Jira and Agile\n- Stakeholder communication", expectHave: [], expectLack: ["Jira", "Agile"] },
  { title: "Junior Automation Engineer", company: "MAF NZ", posting: "MAF NZ builds grading and packaging lines. Requirements:\n- PLC programming\n- SQL\n- Must hold a current electrical registration", expectHave: ["SQL"], expectLack: [] },
];

describe("cover letters across the eight job categories (template path, always available)", () => {
  for (const c of CASES) {
    it(c.title, () => {
      const input = base({ title: c.title, company: c.company, posting: c.posting });
      const plan = planCover(input);
      for (const h of c.expectHave) assert.ok(plan.you_have.includes(h), `${c.title}: has ${h}`);
      for (const l of c.expectLack) assert.ok(plan.you_do_not_have.includes(l), `${c.title}: lacks ${l}`);
      const letter = templateLetter(input, plan, ["Built an LLM-agent system in Python that writes, tests and deploys ETL pipelines for live API sources", "Served customers at the checkout and restocked shelves during busy weekend shifts"], "Master of Artificial Intelligence");
      assert.ok(letter.startsWith("Dear Hiring Manager,"), "salutation");
      assert.ok(letter.includes(`${c.title} position at ${c.company}`), "role and company");
      assert.match(letter, /Kind regards,\nAni K$/);
      assert.doesNotMatch(letter, /\[|\]|—|–|\*\*|visa/i, "no placeholders, dashes, markdown or visa talk");
      assert.deepEqual(stylePhrases(letter), [], "no AI or cliché phrases");
      const ctx = checkContext(input);
      assert.equal(checkClaims(letter, ctx.evidence, ctx.addressee, ctx.context).ok, true, "no unsupported claims");
      for (const l of plan.you_do_not_have) assert.ok(!new RegExp(`\\b${l}\\b`, "i").test(letter), `never mentions ${l}`);
      assert.ok(words(letter) >= 90 && words(letter) <= 380, `length ${words(letter)}`);
    });
  }
});

describe("NZ conventions and checks", () => {
  it("uses a real contact name only when the ad gives one", () => {
    assert.equal(hiringContact("Questions? Contact Priya Nair on 021 000 000."), "Priya Nair");
    assert.equal(planCover(base({ posting: "For a confidential chat, contact Priya Nair." })).salutation, "Dear Priya Nair,");
    assert.equal(planCover(base({ posting: "Apply now via the link." })).salutation, "Dear Hiring Manager,");
  });
  it("mentions work rights or availability only when the ad asks", () => {
    assert.equal(planCover(base({ posting: "You must have the right to work in New Zealand." })).mention_work_rights, "Open work visa");
    assert.equal(planCover(base({ posting: "Build great software." })).mention_work_rights, null);
    const p = planCover(base({ posting: "Please state your notice period." }));
    assert.match(templateLetter(base({}), p, [], null), /Two weeks notice/);
  });
  it("writes NZ English and strips formatting the form cannot take", () => {
    assert.equal(nzSpelling("I organized and analyzed data to optimize the organization's behavior."), "I organised and analysed data to optimise the organisation's behaviour.");
    assert.equal(cleanLetter("```\n**Dear** team — hi 🙂\n```"), "Dear team, hi");
  });
  it("copes with an incomplete profile and a missing company", () => {
    const thin = base({ name: "", company: null, resume: "Some experience", posting: "" });
    const letter = templateLetter(thin, planCover(thin), [], null);
    assert.match(letter, /position at your organisation\./);
    assert.match(letter, /Kind regards,$/);
    assert.doesNotMatch(letter, /\[/);
  });
  it("flags every rule a bad AI letter breaks, and repairs what it can", () => {
    const input = base({ title: "Junior Automation Engineer", company: "MAF NZ", posting: "MAF NZ builds grading lines. Requirements:\n- PLC programming\n- OEE" });
    const plan = planCover(input);
    const bad = "Dear Hiring Team,\n\nI am writing to express my interest in the Junior Automation Engineer role at MAF NZ. My experience with PLC programming and OEE makes me the perfect fit. I am thrilled to utilize my skills.\n\nAt Manukora I built an LLM-agent system in Python that writes, tests and deploys ETL pipelines for live API sources.\n\nKind regards,\nAni K";
    const problems = letterProblems(bad, input, plan).join(" | ");
    assert.match(problems, /plc/i);
    assert.match(problems, /perfect fit/);
    assert.match(problems, /Start with "Dear Hiring Manager,"/);
    const fixed = salvageLetter(bad, input);
    assert.doesNotMatch(fixed, /PLC|OEE|perfect fit|thrilled|utilize/);
    assert.match(fixed, /I am applying for the Junior Automation Engineer role at MAF NZ\./);
    assert.match(fixed, /At Manukora I built/);
  });
  it("chooses the scenario from the role and the resume", () => {
    assert.equal(scenarioFor("Graduate Data Analyst", RESUME), "graduate-technical");
    assert.equal(scenarioFor("Retail Assistant", RESUME), "graduate-general");
    assert.equal(scenarioFor("Senior Software Engineer", "10 years at Xero"), "senior");
    assert.deepEqual(["sql", "pytorch", "ci/cd"].map(skillName), ["SQL", "PyTorch", "CI/CD"]);
  });
});
