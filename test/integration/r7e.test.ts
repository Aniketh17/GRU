import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SubrequestBudget } from "../../apps/worker/src/db/budget.ts";
import { Db } from "../../apps/worker/src/db/client.ts";
import { runBoards } from "../../apps/worker/src/jobs/boards.ts";
import { call, clearAuthState, login, testEnv } from "./helpers.ts";

let cookie = "";
beforeEach(async () => { cookie = await login(); });
afterEach(async () => {
  await env.DB.batch(["job_matches", "jobs", "resume_profiles", "applications", "events", "review_queue", "emails_seen"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)).concat([env.DB.prepare("DELETE FROM kv WHERE k LIKE 'board:%'")]));
  await clearAuthState();
});
const now = Math.floor(Date.now() / 1000);
const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "Content-Type": "application/json" } });

describe("open job boards", () => {
  it("pulls fitting remote junior roles from Remotive, then Hacker News NZ posts, one request per run", async () => {
    const seen: string[] = [];
    const recent = new Date((now - 86400) * 1000).toISOString().slice(0, 19);
    const fetchFn = (async (u: RequestInfo | URL) => {
      const url = String(u);
      seen.push(url);
      if (url.startsWith("https://remotive.com/api/remote-jobs")) return json({ jobs: [
        { id: 1, title: "Junior Developer", company_name: "Acme", candidate_required_location: "Worldwide", url: "https://remotive.com/remote-jobs/dev/junior-developer-1", publication_date: recent, description: "<p>TypeScript</p>" },
        { id: 2, title: "Senior Developer", company_name: "Acme", candidate_required_location: "Worldwide", url: "https://remotive.com/remote-jobs/dev/senior-2", publication_date: recent },
        { id: 3, title: "Junior Developer", company_name: "Beta", candidate_required_location: "USA only", url: "https://remotive.com/remote-jobs/dev/junior-3", publication_date: recent },
      ] });
      if (url.includes("search_by_date")) return json({ hits: [{ objectID: "900", title: "Ask HN: Who is hiring? (December 2026)" }] });
      if (url.includes("story_900")) return json({ hits: [{ objectID: "901", created_at_i: now - 3600, comment_text: "Kiwi Robotics | Graduate Software Engineer | Auckland, New Zealand | Full-time<p>Farm robots." }] });
      return new Response("no", { status: 404 });
    }) as unknown as typeof fetch;
    const run = () => runBoards(testEnv({}), new Db(env.DB, new SubrequestBudget(40)), now, fetchFn, 2);
    await run();
    expect(seen.length).toBe(1);
    expect((await env.DB.prepare("SELECT title, company, source FROM jobs").all()).results).toEqual([{ title: "Junior Developer", company: "Acme", source: "remotive" }]);
    await run(); // Remotive is not due again yet: Hacker News's turn (finds the thread, then searches it)
    const hn = await env.DB.prepare("SELECT title, company, canonical_url FROM jobs WHERE source = 'hn'").first();
    expect(hn).toEqual({ title: "Graduate Software Engineer", company: "Kiwi Robotics", canonical_url: "https://news.ycombinator.com/item?id=901" });
  });
});

describe("hand classification and the 65+ list", () => {
  it("classifies a review item from the dropdown and closes it; 'not job related' forgets the email", async () => {
    await env.DB.prepare("INSERT INTO applications (id, company, company_norm, role, source, status, applied_at, created_at, updated_at) VALUES (7, 'Acme', 'acme', 'Analyst', 'email', 'applied', 1, 1, 1)").run();
    for (const g of ["mail001", "mail002"]) await env.DB.prepare("INSERT INTO emails_seen (account_id, gmail_id, thread_id, internal_date, class, disposition) VALUES (1, ?, 't', 100, 'application_update', 'queued')").bind(g).run();
    const r1 = await env.DB.prepare("INSERT INTO review_queue (kind, account_id, gmail_id, app_id, created_at) VALUES ('ambiguous', 1, 'mail001', 7, 1) RETURNING id").first<{ id: number }>();
    const r2 = await env.DB.prepare("INSERT INTO review_queue (kind, account_id, gmail_id, created_at) VALUES ('ambiguous', 1, 'mail002', 1) RETURNING id").first<{ id: number }>();
    expect((await call(`/api/review/${r1?.id}/classify`, { json: { class: "rejection", app_id: 7 }, cookie })).status).toBe(200);
    expect((await env.DB.prepare("SELECT status FROM applications WHERE id = 7").first<{ status: string }>())?.status).toBe("rejected");
    await call(`/api/review/${r2?.id}/classify`, { json: { class: "not_job" }, cookie });
    expect(await env.DB.prepare("SELECT ignored, disposition FROM emails_seen WHERE gmail_id = 'mail002'").first()).toEqual({ ignored: 1, disposition: "ignored" });
    expect(((await (await call("/api/review", { cookie })).json()) as { items: unknown[] }).items).toHaveLength(0);
  });

  it("Other jobs lists only matches at or above the shortlist score", async () => {
    await call("/api/resume-profiles", { json: { label: "r", text: "Graduate engineer in Auckland. BSc Computer Science. Python, SQL, PostgreSQL, Docker, Git and testing projects." }, cookie });
    await call("/api/jobs", { json: { title: "Graduate Data Analyst", company: "Good Co", location: "Auckland", url: "https://example.com/g", description: "Graduate role in Auckland. Requirements: Python, SQL, PostgreSQL. Degree in computer science. ".repeat(3) }, cookie });
    await call("/api/jobs", { json: { title: "Pastry Chef", company: "Bakery", location: "London", url: "https://example.com/b", description: "Bake bread and pastries in our London shop every morning. ".repeat(4) }, cookie });
    const list = (await (await call("/api/jobs?status=open", { cookie })).json()) as { items: { title: string; score: number }[] };
    expect(list.items.map((i) => i.title)).toEqual(["Graduate Data Analyst"]);
    expect(list.items.every((i) => i.score >= 65)).toBe(true);
  });
});
