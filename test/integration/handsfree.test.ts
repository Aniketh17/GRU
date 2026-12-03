import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SubrequestBudget } from "../../apps/worker/src/db/budget.ts";
import { Db } from "../../apps/worker/src/db/client.ts";
import { AUTO_KITS_PER_DAY, autoKits } from "../../apps/worker/src/jobs/autokits.ts";
import { call, clearAuthState, login, testEnv } from "./helpers.ts";

let cookie = "";
beforeEach(async () => { cookie = await login(); });
afterEach(async () => {
  await env.DB.batch(["job_kits", "job_matches", "jobs", "resume_profiles"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)).concat([env.DB.prepare("DELETE FROM kv WHERE k = 'say_token' OR k LIKE 'autokits:%' OR k LIKE 'ai:%'")]));
  await clearAuthState();
});

describe("Hey Siri, GRU brief", () => {
  it("serves today's report as plain text only with the secret link, and a new link retires the old one", async () => {
    const { url } = (await (await call("/api/say/link", { cookie })).json()) as { url: string };
    const path = new URL(url).pathname;
    const r = await call(path, {});
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toMatch(/text\/plain/);
    expect(await r.text()).toMatch(/^Good (morning|afternoon|evening), Ani\./);
    expect((await call("/say/wrong-token.txt", {})).status).toBe(404);
    await call("/api/say/link/reset", { json: {}, cookie });
    expect((await call(path, {})).status).toBe(404);
  });
});

describe("morning pre-write", () => {
  it("writes the tailored bullets for the best job before Ani opens it, once per run and at most 10 a day", async () => {
    const RESUME = "Aniketh K\nBSc Computer Science\n- Built GRU, a job-search assistant on Cloudflare Workers with TypeScript and D1\n- Trained a PyTorch image classifier reaching 92% accuracy on a public dataset\n- Built Python and SQL data pipelines for a student analytics project\nSkills: Python, TypeScript, SQL";
    await call("/api/resume-profiles", { json: { label: "r", text: RESUME }, cookie });
    const desc = "Graduate role in Auckland, New Zealand. What you'll need\n- Python and SQL\n- TypeScript\n- Experience with data pipelines\nWe build analytics products for farms and want curious graduates who like shipping software.";
    const job = (await (await call("/api/jobs", { json: { title: "Graduate Data Engineer", company: "Acme", url: "https://example.com/x", description: desc }, cookie })).json()) as { id: number };
    let calls = 0;
    const AI = { run: async () => { calls++; return { response: JSON.stringify({ rewrites: [{ i: 0, text: "Built Python and SQL data pipelines for a student analytics project" }], summary: "Graduate who builds Python and SQL pipelines." }) }; } };
    const run = () => autoKits(testEnv({ AI: AI as never }), new Db(env.DB, new SubrequestBudget(40)), Math.floor(Date.now() / 1000), 2);
    await run();
    expect(calls).toBe(1);
    const kit = (await (await call(`/api/jobs/${job.id}/tailor`, { cookie })).json()) as { kit: { rewrites: unknown[] } | null };
    expect(kit.kit?.rewrites.length).toBe(1);
    await run(); // already has a kit: nothing to do
    expect(calls).toBe(1);
    expect(AUTO_KITS_PER_DAY).toBe(10);
  });
});
