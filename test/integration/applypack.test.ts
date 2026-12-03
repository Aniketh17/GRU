import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { call, clearAuthState, login } from "./helpers.ts";

let cookie = "";
beforeEach(async () => { cookie = await login(); });
afterEach(async () => {
  await env.DB.batch(["job_kits", "job_matches", "jobs", "resume_profiles", "net_people", "net_companies"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)).concat([env.DB.prepare("DELETE FROM kv WHERE k IN ('standard_answers') OR k LIKE 'ai:%'")]));
  await clearAuthState();
});

const BULLET = "Built GRU, a job-search assistant on Cloudflare Workers with TypeScript and D1";
const RESUME = `Aniketh K\nBSc Computer Science\n- ${BULLET}\n- Trained a PyTorch classifier reaching 92% accuracy\nSkills: Python, TypeScript, SQL`;
async function seed() {
  const r = (await (await call("/api/resume-profiles", { json: { label: "Main", text: RESUME }, cookie })).json()) as { id: number };
  const j = (await (await call("/api/jobs", { json: { title: "Graduate Software Engineer", company: "Kiwi Robotics", url: "https://example.com/k/1", description: "Requirements: TypeScript and SQL. We build robots for farms in New Zealand." }, cookie })).json()) as { id: number };
  return { resume: r.id, job: j.id };
}

describe("apply pack", () => {
  it("stores the LaTeX source encrypted and returns it with the tailor data", async () => {
    const { resume, job } = await seed();
    expect((await call(`/api/resume-profiles/${resume}/latex`, { method: "PUT", json: { latex: "just text" }, cookie })).status).toBe(422);
    const tex = "\\documentclass{article}\\begin{document}\\begin{itemize}\\item Built GRU\\end{itemize}\\end{document}";
    expect((await call(`/api/resume-profiles/${resume}/latex`, { method: "PUT", json: { latex: tex }, cookie })).status).toBe(200);
    expect((await env.DB.prepare("SELECT latex_enc FROM resume_profiles").first<{ latex_enc: string }>())?.latex_enc).not.toContain("documentclass");
    expect(((await (await call(`/api/jobs/${job}/tailor`, { cookie })).json()) as { latex: string }).latex).toBe(tex);
  });

  it("keeps standard answers encrypted, with the work-rights line filled in by default", async () => {
    const first = (await (await call("/api/jobs/profile/answers", { cookie })).json()) as { work_rights: string };
    expect(first.work_rights).toMatch(/Post-study work visa/);
    await call("/api/jobs/profile/answers", { method: "PUT", json: { full_name: "Aniketh K", email: "a@example.com" }, cookie });
    expect((await env.DB.prepare("SELECT v FROM kv WHERE k = 'standard_answers'").first<{ v: string }>())?.v).not.toContain("Aniketh");
    expect(((await (await call("/api/jobs/profile/answers", { cookie })).json()) as { full_name: string }).full_name).toBe("Aniketh K");
  });

  it("writes why-role answers from resume lines only; an AI answer that invents something falls back to the template", async () => {
    const { job } = await seed();
    expect((await call(`/api/jobs/${job}/answers`, { json: { proof: ["Led a team of 40 at Google"] }, cookie })).status).toBe(400);
    const lying = { run: async () => ({ response: JSON.stringify({ why_role: "I led a team of 40 engineers at Google building Kubernetes platforms for years, which is exactly what this role needs.", why_company: "Kiwi Robotics is great." }) }) };
    const r1 = (await (await call(`/api/jobs/${job}/answers`, { json: { proof: [BULLET] }, cookie }, { AI: lying as never })).json()) as { answers: { source: string; why_role: string } };
    expect(r1.answers.source).toBe("template");
    expect(r1.answers.why_role).toContain("Built GRU");
    const honest = { run: async () => ({ response: JSON.stringify({ why_role: "I built GRU, a job-search assistant on Cloudflare Workers with TypeScript and D1, and I'd like to keep building software like that as a graduate engineer.", why_company: "Kiwi Robotics builds robots for farms in New Zealand, and that's work I'd like to be part of." }) }) };
    const r2 = (await (await call(`/api/jobs/${job}/answers`, { json: { proof: [BULLET] }, cookie }, { AI: honest as never })).json()) as { answers: { source: string } };
    expect(r2.answers.source).toBe("ai");
    expect(((await (await call(`/api/jobs/${job}/tailor`, { cookie })).json()) as { answers: { source: string } }).answers.source).toBe("ai");
  });

  it("drafts referral notes for a known person, naming the job", async () => {
    const { job } = await seed();
    const p = (await (await call("/api/network/people", { json: { name: "Priya Nair" }, cookie })).json()) as { id: number };
    const note = (await (await call(`/api/network/people/${p.id}/draft`, { json: { kind: "referral", job_id: job }, cookie })).json()) as { text: string; limit: number };
    expect(note.text).toMatch(/^Hi Priya, I just applied for the Graduate Software Engineer role at Kiwi Robotics\./);
    expect(note.text.length).toBeLessThanOrEqual(200);
    const follow = (await (await call(`/api/network/people/${p.id}/draft`, { json: { kind: "referral_followup", job_id: job }, cookie })).json()) as { text: string };
    expect(follow.text).toMatch(/referring me/);
    expect(follow.text).toContain("https://example.com/k/1");
  });
});
