import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { call, clearAuthState, login } from "./helpers.ts";

let cookie = "";
beforeEach(async () => { cookie = await login(); });
afterEach(async () => {
  await env.DB.batch(["ext_tokens", "answer_bank", "job_kits", "job_matches", "jobs", "resume_profiles", "applications", "events"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)).concat([env.DB.prepare("DELETE FROM kv WHERE k = 'standard_answers' OR k LIKE 'ai:%'")]));
  await clearAuthState();
});

const RESUME = "Ani K\nBSc Computer Science, University of Auckland, 2026\n- Built GRU, a job-search assistant on Cloudflare Workers with TypeScript and D1\n- Trained a PyTorch image classifier reaching 92% accuracy\nSkills: Python, TypeScript, SQL";
async function newKey(): Promise<string> { return ((await (await call("/api/ext-keys", { json: {}, cookie })).json()) as { key: string }).key; }
const ext = (key: string, path: string, json?: unknown, ai?: unknown) =>
  call(`/ext${path}`, { ...(json ? { json } : {}), headers: { Authorization: `Bearer ${key}`, "X-App": "gru", Origin: "chrome-extension://abc" } } as never, ai ? { AI: ai as never } : undefined);

describe("GRU for Chrome", () => {
  it("only answers with a valid, unrevoked key, and keeps just the key's hash", async () => {
    expect((await call("/ext/ping", {})).status).toBe(401);
    const key = await newKey();
    expect((await ext(key, "/ping")).status).toBe(200);
    expect((await ext("x".repeat(40), "/ping")).status).toBe(401);
    expect((await env.DB.prepare("SELECT token_hash FROM ext_tokens").first<{ token_hash: string }>())?.token_hash).not.toBe(key);
    const { items } = (await (await call("/api/ext-keys", { cookie })).json()) as { items: { id: number }[] };
    await call(`/api/ext-keys/${items[0]?.id}`, { method: "DELETE", json: {}, cookie });
    expect((await ext(key, "/ping")).status).toBe(401);
  });

  it("gives the details GRU knows, with open work rights and no sponsorship", async () => {
    const key = await newKey();
    await call("/api/resume-profiles", { json: { label: "r", text: RESUME }, cookie });
    await call("/api/jobs/profile/answers", { method: "PUT", json: { email: "ani@example.com", phone: "021 123 4567", city: "Auckland" }, cookie });
    const p = (await (await ext(key, "/profile")).json()) as Record<string, unknown>;
    expect(p).toMatchObject({ first_name: "Ani", last_name: "K", email: "ani@example.com", city: "Auckland", country: "New Zealand", needs_sponsorship: false, school: "University of Auckland", grad_year: "2026" });
    expect(String(p.work_rights)).toMatch(/Post-study work visa/);
  });

  it("finds the job for an application page by its link, adds unknown jobs from the page, and marks it applied", async () => {
    const key = await newKey();
    await call("/api/resume-profiles", { json: { label: "r", text: RESUME }, cookie });
    await env.DB.prepare("INSERT INTO jobs (source, external_id, canonical_url, title, company, company_norm, status, first_seen_at, last_seen_at, created_at, updated_at) VALUES ('greenhouse', '7654321', 'https://job-boards.greenhouse.io/acme/jobs/7654321', 'Graduate Engineer', 'Acme', 'acme', 'new', 1, 1, 1, 1)").run();
    const m = (await (await ext(key, "/match", { url: "https://job-boards.greenhouse.io/acme/jobs/7654321/apply?utm=x" })).json()) as { job: { title: string; id: number } };
    expect(m.job.title).toBe("Graduate Engineer");
    const none = (await (await ext(key, "/match", { url: "https://nz.seek.com/job/81234567/apply", title: "Data Analyst Job in Auckland - SEEK" })).json()) as { job: unknown };
    expect(none.job).toBeNull();
    const add = (await (await ext(key, "/job", { url: "https://www.seek.co.nz/job/81234567", title: "Graduate Data Analyst", company: "Kiwi Co", text: "We need a graduate analyst. Requirements: Python, SQL and TypeScript. ".repeat(5) })).json()) as { job: { id: number; score: number | null } };
    expect(add.job.score).not.toBeNull(); // scored straight away from the page text
    expect((await env.DB.prepare("SELECT source FROM jobs WHERE id = ?").bind(add.job.id).first<{ source: string }>())?.source).toBe("seek");
    await ext(key, "/applied", { job_id: add.job.id });
    expect(await env.DB.prepare("SELECT company, role, source, status FROM applications").first()).toEqual({ company: "Kiwi Co", role: "Graduate Data Analyst", source: "seek", status: "applied" });
  });

  it("writes a ~250-word cover letter, falls back to the template when the AI invents things, and caches it", async () => {
    const key = await newKey();
    await call("/api/resume-profiles", { json: { label: "r", text: RESUME }, cookie });
    const j = (await (await call("/api/jobs", { json: { title: "Graduate Software Engineer", company: "Kiwi Robotics", url: "https://example.com/k", description: "Requirements: TypeScript, Python and SQL. We build robots for farms in New Zealand and want graduates who ship." }, cookie })).json()) as { id: number };
    const lying = { run: async () => ({ response: `Dear Hiring Manager,\n\n${"I led 50 engineers at Google for ten years building Kubernetes. ".repeat(20)}\n\nKind regards,\nAni K` }) };
    const t = (await (await ext(key, "/texts", { job_id: j.id, cover: true }, lying)).json()) as { cover: string };
    expect(t.cover).toMatch(/^Dear Hiring Manager,/);
    expect(t.cover).not.toMatch(/Google/);
    expect(t.cover).toMatch(/Graduate Software Engineer position at Kiwi Robotics/);
    expect(t.cover).not.toMatch(/\[/); // no blanks to fill in
    expect(t.cover).toMatch(/Kind regards,\nAni K$/);
    const again = (await (await ext(key, "/texts", { job_id: j.id, cover: true }, { run: async () => { throw new Error("must not be called"); } })).json()) as { cover: string };
    expect(again.cover).toBe(t.cover);
    expect((await env.DB.prepare("SELECT cover_enc FROM job_kits").first<{ cover_enc: string }>())?.cover_enc).not.toContain("Dear");
  });

  it("keeps an honest, specific AI letter (greeting and sign-off included) and fills in Ani's name", async () => {
    const key = await newKey();
    await call("/api/resume-profiles", { json: { label: "r", text: RESUME }, cookie });
    const j = (await (await call("/api/jobs", { json: { title: "Junior Automation Engineer", company: "MAF NZ", url: "https://example.com/m", description: "MAF NZ flies medical and community flights. Requirements: TypeScript, Python and SQL. You will automate our scheduling tools." }, cookie })).json()) as { id: number };
    const para = "I built GRU, a job-search assistant on Cloudflare Workers with TypeScript and D1, and trained a PyTorch image classifier reaching 92% accuracy. ";
    const letter = `Dear Hiring Manager,

I'm applying for the Junior Automation Engineer role at MAF NZ. MAF NZ flies medical and community flights, and automating your scheduling tools is work I'd be proud of.

${para.repeat(8)}

You ask for TypeScript, Python and SQL, all of which I use.

I'd welcome a conversation. Thank you for your time.

Kind regards,
Ani K`;
    const t = (await (await ext(key, "/texts", { job_id: j.id, cover: true }, { run: async () => ({ response: letter }) })).json()) as { cover: string };
    expect(t.cover).toBe(letter.replace(/[ \t]+\n/g, "\n").trim());
  });

  it("sends a letter that claims job-ad skills back to be fixed, and keeps only the honest rewrite", async () => {
    const key = await newKey();
    await call("/api/resume-profiles", { json: { label: "r", text: RESUME }, cookie });
    const j = (await (await call("/api/jobs", { json: { title: "Junior Automation Engineer", company: "MAF NZ", url: "https://example.com/p", description: "MAF NZ builds grading and packaging lines. You will do PLC programming and improve OEE using TypeScript and SQL tools for our plants." }, cookie })).json()) as { id: number };
    const para = "I built GRU, a job-search assistant on Cloudflare Workers with TypeScript and D1, and trained a PyTorch image classifier reaching 92% accuracy. ";
    const body = (extra: string) => `Dear Hiring Manager,

I'm applying for the Junior Automation Engineer role at MAF NZ. MAF NZ builds grading and packaging lines, and that kind of hands-on engineering appeals to me.

${para.repeat(9)}${extra}

I'd welcome a conversation. Thank you for your time.

Kind regards,
Ani K`;
    const prompts: string[] = [];
    let n = 0;
    const ai = { run: async (_m: string, input: { messages: { content: string }[] }) => { prompts.push(input.messages.at(-1)?.content ?? ""); n++; return { response: n === 1 ? body(" I'm excited to bring my experience with PLC programming and OEE.") : body("") }; } };
    const t = (await (await ext(key, "/texts", { job_id: j.id, cover: true }, ai)).json()) as { cover: string };
    expect(n).toBe(2);
    expect(prompts[1]).toMatch(/not in the applicant's resume.*plc/i);
    expect(prompts[1]).toMatch(/excited/);
    expect(t.cover).toBe(body("").replace(/[ \t]+\n/g, "\n").trim());
  });

  it("remembers Ani's answers (encrypted) and reuses them for similar questions", async () => {
    const key = await newKey();
    await ext(key, "/answers/save", { items: [{ question: "Describe a project you are most proud of", answer: "I built GRU, a job-search assistant." }] });
    expect((await env.DB.prepare("SELECT answer_enc FROM answer_bank").first<{ answer_enc: string }>())?.answer_enc).not.toContain("GRU");
    const r = (await (await ext(key, "/answers/find", { questions: ["Tell us about a project you're proud of", "What is your favourite colour?"] })).json()) as { items: { answer: string | null }[] };
    expect(r.items.map((i) => i.answer)).toEqual(["I built GRU, a job-search assistant.", null]);
  });

  it("refuses writes without JSON and the X-App header", async () => {
    const key = await newKey();
    const r = await call("/ext/answers/save", { method: "POST", body: "x", headers: { Authorization: `Bearer ${key}`, "Content-Type": "text/plain" } } as never);
    expect(r.status).toBe(415);
  });
});
