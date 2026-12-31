import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { call, clearAuthState, login } from "./helpers.ts";

let cookie = "";
beforeEach(async () => { cookie = await login(); });
afterEach(async () => {
  await env.DB.batch(["job_matches", "jobs", "resume_profiles", "applications"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)).concat([env.DB.prepare("DELETE FROM kv WHERE k = 'profile'")]));
  await clearAuthState();
});

const RESUME = "Aniketh K\nBSc Computer Science, University of Auckland, Python, SQL, PostgreSQL, Docker, Git, React and TypeScript projects in Auckland.";
const BASE = "Graduate role in Auckland, New Zealand, building data products for our customers every day with a friendly team.\nWhat you'll need\n- Python and SQL\n- Docker\n- A degree in Computer Science\nBenefits\n- Lunch";
const add = async (title: string, description: string, n: number) => ((await (await call("/api/jobs", { json: { title, company: `Co${n}`, url: `https://example.com/v/${n}`, description }, cookie })).json()) as { id: number }).id;

describe("verdicts in the job lists", () => {
  it("Apply today leaves Skip out, breaks a tie with Apply before Stretch, and Skipped by GRU lists it with the reason", async () => {
    await call("/api/resume-profiles", { json: { label: "r", text: RESUME }, cookie });
    const apply = await add("Graduate Data Engineer", BASE, 1);
    const stretch = await add("Graduate Data Engineer", `${BASE}\nApplicants must be NZ citizens or permanent residents only.`, 2);
    const skip = await add("Graduate Platform Engineer", "Graduate role in Auckland, New Zealand, building infrastructure for a large platform team every day, with on-call shared fairly across the whole engineering group.\nRequirements\n- Kubernetes\n- Terraform\n- Go\n- Rust", 3);

    const q = (await (await call("/api/jobs/queue", { cookie })).json()) as { items: { id: number; verdict: string }[] };
    const ids = q.items.map((i) => i.id);
    expect(ids).not.toContain(skip);
    expect(ids.indexOf(apply)).toBeLessThan(ids.indexOf(stretch));
    expect(q.items.find((i) => i.id === stretch)?.verdict).toBe("stretch");

    const skipped = (await (await call("/api/jobs?status=skipped", { cookie })).json()) as { items: { id: number; verdict_reason: string }[] };
    expect(skipped.items.map((i) => i.id)).toEqual([skip]);
    expect(skipped.items[0]?.verdict_reason).toMatch(/^Skip: you're missing most must-haves/);

    const detail = (await (await call(`/api/jobs/${apply}`, { cookie })).json()) as { match: { verdict: { must: { status: string }[] } } };
    expect(detail.match.verdict.must.map((m) => m.status)).toEqual(["meets", "meets", "meets"]);
  });

  it("puts the highest score first whatever the verdict, and filters by score, date, place, source, work and words", async () => {
    await call("/api/resume-profiles", { json: { label: "r", text: RESUME }, cookie });
    const a = await add("Graduate Data Engineer", BASE, 11);
    const b = await add("Graduate Data Analyst", BASE, 12);
    const d = await add("Junior Developer", BASE, 13);
    const now = Math.floor(Date.now() / 1000);
    const set = (id: number, score: number, rank: number, job: string) => env.DB.batch([
      env.DB.prepare("UPDATE job_matches SET score = ?, verdict_rank = ?, verdict = ? WHERE job_id = ?").bind(score, rank, rank ? "stretch" : "apply", id),
      env.DB.prepare(`UPDATE jobs SET ${job} WHERE id = ?`).bind(id)]);
    await set(a, 70, 0, `source = 'linkedin', location = 'Auckland (Hybrid)', first_seen_at = ${now - 20 * 86400}`);
    await set(b, 92, 2, `source = 'seek', location = 'Wellington', posted_at = ${now - 2 * 86400}, first_seen_at = ${now}`);
    await set(d, 81, 0, `source = 'greenhouse', location = 'Manukau', work_arrangement = 'remote', posted_at = ${now - 9 * 86400}, closing_at = ${now + 86400}`);
    const ids = async (path: string) => ((await (await call(path, { cookie })).json()) as { items: { id: number }[] }).items.map((i) => i.id);
    for (const base of ["/api/jobs/queue?", "/api/jobs?status=open&"]) {
      expect(await ids(base)).toEqual([b, d, a]);
      expect(await ids(`${base}sort=newest`)).toEqual([b, d, a]);
      expect(await ids(`${base}sort=closing`)).toEqual([d, b, a]);
      expect(await ids(`${base}min=80`)).toEqual([b, d]);
      expect(await ids(`${base}days=7`)).toEqual([b]);
      expect(await ids(`${base}place=auckland`)).toEqual([d, a]);
      expect(await ids(`${base}source=seek`)).toEqual([b]);
      expect(await ids(`${base}source=company`)).toEqual([d]);
      expect(await ids(`${base}work=hybrid`)).toEqual([a]);
      expect(await ids(`${base}q=analyst`)).toEqual([b]);
      expect(await ids(`${base}min=80&place=auckland&days=14&sort=closing`)).toEqual([d]);
      expect(await ids(`${base}q=${encodeURIComponent("100%' OR 1=1")}`)).toEqual([]);
      expect(await ids(`${base}sort=nonsense&min=abc&place=mars`)).toEqual([b, d, a]);
    }
    await set(a, 40, 0, "source = 'linkedin'");
    expect(await ids("/api/jobs?status=open")).toEqual([b, d]);
    expect(await ids("/api/jobs?status=open&min=0")).toEqual([b, d, a]); // Other jobs can show low scores on request
    expect(await ids("/api/jobs/queue?min=0")).toEqual([b, d]); // Apply today never does
  });

  it("changing the profile re-judges jobs", async () => {
    await call("/api/resume-profiles", { json: { label: "r", text: RESUME }, cookie });
    const id = await add("Graduate Data Engineer", BASE, 4);
    await call("/api/jobs/queue", { cookie });
    const put = await call("/api/jobs/profile/me", { method: "PUT", json: { years: 0, salary_floor: 0, excluded_employers: ["Co4"], per_company_limit: 2, work_rights: "open" }, cookie });
    expect(put.status).toBe(200);
    const skipped = (await (await call("/api/jobs?status=skipped", { cookie })).json()) as { items: { id: number; verdict_reason: string }[] };
    expect(skipped.items.map((i) => i.id)).toEqual([id]);
    expect(skipped.items[0]?.verdict_reason).toMatch(/excluded list/);
  });
});
