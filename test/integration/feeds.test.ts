import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SubrequestBudget } from "../../apps/worker/src/db/budget.ts";
import { Db } from "../../apps/worker/src/db/client.ts";
import { decText } from "../../apps/worker/src/lib/enc.ts";
import { runSweep } from "../../apps/worker/src/jobs/sweep.ts";
import { call, clearAuthState, login, testEnv } from "./helpers.ts";

let cookie = "";
beforeEach(async () => { cookie = await login(); });
afterEach(async () => {
  await env.DB.batch(["job_matches", "jobs", "net_companies", "applications"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)).concat([env.DB.prepare("DELETE FROM kv WHERE k IN ('search_rules','net_autoimport','repair:names:v1')")]));
  await clearAuthState();
});

const now = Math.floor(Date.now() / 1000);
const iso = (daysAgo: number) => new Date((now - daysAgo * 86400) * 1000).toISOString();
const json = (v: unknown, extra: Record<string, string> = {}) => new Response(JSON.stringify(v), { status: 200, headers: { "Content-Type": "application/json", ...extra } });

function server(routes: Record<string, () => Response>, seen: string[]) {
  return (async (input: RequestInfo | URL) => {
    const u = String(input);
    seen.push(u);
    for (const [k, f] of Object.entries(routes)) if (u.startsWith(k)) return f();
    return new Response("Not Found", { status: 404 });
  }) as unknown as typeof fetch;
}
const sweep = (fetchFn: typeof fetch, budget = 40) => runSweep(testEnv({}), new Db(env.DB, new SubrequestBudget(budget)), now, fetchFn, 2);
const addCo = (name: string) => env.DB.prepare("INSERT INTO net_companies (name, name_norm, created_at, updated_at) VALUES (?, ?, 1, 1) RETURNING id").bind(name, name.toLowerCase()).first<{ id: number }>();

describe("fresh-job sweep", () => {
  it("finds a company's feed by name, keeps fitting NZ postings with their text, and skips the rest", async () => {
    const co = await addCo("Kiwi Robotics");
    const seen: string[] = [];
    const lever = [
      { id: "a", text: "Graduate Software Engineer", hostedUrl: "https://jobs.lever.co/kiwirobotics/a", createdAt: (now - 86400) * 1000, categories: { location: "Auckland" }, descriptionPlain: "Python and robots" },
      { id: "b", text: "Senior Software Engineer", hostedUrl: "https://jobs.lever.co/kiwirobotics/b", createdAt: (now - 86400) * 1000, categories: { location: "Auckland" } },
      { id: "c", text: "Data Analyst", hostedUrl: "https://jobs.lever.co/kiwirobotics/c", createdAt: (now - 86400) * 1000, categories: { location: "Remote - US" } },
      { id: "d", text: "Junior Data Engineer", hostedUrl: "https://jobs.lever.co/kiwirobotics/d", createdAt: (now - 40 * 86400) * 1000, categories: { location: "Wellington" } },
    ];
    await sweep(server({ "https://api.lever.co/v0/postings/kiwirobotics": () => json(lever) }, seen));
    expect(seen.some((u) => u.includes("greenhouse.io/v1/boards/kiwirobotics"))).toBe(true); // tried Greenhouse first
    const jobs = await env.DB.prepare("SELECT id, title, source, status, description_enc, net_company_id FROM jobs").all<{ id: number; title: string; source: string; description_enc: string; net_company_id: number }>();
    expect(jobs.results.map((j) => j.title)).toEqual(["Graduate Software Engineer"]);
    const j = jobs.results[0]!;
    expect(j).toMatchObject({ source: "lever", net_company_id: co?.id });
    expect(await decText(testEnv({}), "jobs", "description_enc", j.id, j.description_enc)).toBe("Python and robots");
    expect(await env.DB.prepare("SELECT ats, ats_slug, feed_status, feed_open, feed_kept FROM net_companies").first()).toEqual({ ats: "lever", ats_slug: "kiwirobotics", feed_status: "found", feed_open: 4, feed_kept: 1 });
  });

  it("marks a job closed when it leaves the feed, and fetches Greenhouse descriptions separately", async () => {
    await env.DB.prepare("INSERT INTO net_companies (name, name_norm, ats, ats_slug, feed_status, created_at, updated_at) VALUES ('Pushpay', 'pushpay', 'greenhouse', 'pushpay', 'found', 1, 1)").run();
    let list = [{ id: 1, title: "Graduate Engineer", absolute_url: "https://pushpay.com/j/1", location: { name: "Auckland" }, first_published: iso(1) }];
    const seen: string[] = [];
    const fetchFn = server({
      "https://boards-api.greenhouse.io/v1/boards/pushpay/jobs/1": () => json({ content: "&lt;p&gt;Build giving software&lt;/p&gt;" }),
      "https://boards-api.greenhouse.io/v1/boards/pushpay/jobs": () => json({ jobs: list }),
    }, seen);
    await sweep(fetchFn);
    const row = await env.DB.prepare("SELECT id, status, description_enc FROM jobs").first<{ id: number; status: string; description_enc: string }>();
    expect(row?.status).toBe("new");
    expect(await decText(testEnv({}), "jobs", "description_enc", row!.id, row!.description_enc)).toBe("Build giving software");
    list = [];
    await env.DB.prepare("UPDATE net_companies SET feed_swept_at = 0").run();
    await sweep(fetchFn);
    expect((await env.DB.prepare("SELECT status FROM jobs").first<{ status: string }>())?.status).toBe("closed");
  });

  it("never downloads a feed that is too big for the Worker: it is left for the browser, which reports back", async () => {
    const co = await addCo("Halter");
    let cancelled = false;
    const big = () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(10)); }, cancel() { cancelled = true; } }), { status: 200, headers: { "content-length": "6290929" } });
    await sweep(server({ "https://boards-api.greenhouse.io/v1/boards/halter/jobs": big }, []));
    expect(cancelled).toBe(true); // the size header was enough: the body was never read
    expect(await env.DB.prepare("SELECT feed_status, ats FROM net_companies").first()).toEqual({ feed_status: "big", ats: "greenhouse" });

    const queue = (await (await call("/api/feeds/big", { cookie })).json()) as { items: { id: number }[] };
    expect(queue.items.map((i) => i.id)).toEqual([co?.id]);
    const posting = { id: "x", title: "Graduate ML Engineer", location: "Hamilton, New Zealand", url: "https://jobs.ashbyhq.com/halter/x", posted_at: now - 3600, description: "Cows and models", employment_type: null };
    const r = await call("/api/feeds/report", { json: { company_id: co?.id, postings: [posting, { ...posting, id: "y", url: "https://jobs.ashbyhq.com/halter/y", title: "Head of Sales" }], present: [posting.url], total: 300 }, cookie });
    expect(((await r.json()) as { added: number }).added).toBe(1); // the browser's list is filtered again on the server
    expect(await env.DB.prepare("SELECT feed_status, feed_open FROM net_companies").first()).toEqual({ feed_status: "big", feed_open: 300 });
  });

  it("stops before using the call budget the rest of the run needs, and reads search rules", async () => {
    await addCo("Somewhere Ltd");
    const seen: string[] = [];
    await sweep(server({}, seen), 7);
    expect(seen.length).toBeLessThanOrEqual(1);
    await call("/api/feeds/rules", { method: "PUT", json: { titles: ["Data"], exclude: ["senior"], locations: ["auckland"], fresh_days: 14 }, cookie });
    expect(await (await call("/api/feeds/rules", { cookie })).json()).toEqual({ titles: ["data"], exclude: ["senior"], locations: ["auckland"], fresh_days: 14 });
  });

  it("adds companies Ani applied to into Network on its own, once a day", async () => {
    await env.DB.prepare("INSERT INTO applications (company, company_norm, role, source, status, applied_at, created_at, updated_at) VALUES ('Tracksuit', 'tracksuit', 'Analyst', 'seek', 'applied', 1, 1, 1)").run();
    await sweep(server({}, []));
    expect((await env.DB.prepare("SELECT name, source FROM net_companies").first())).toEqual({ name: "Tracksuit", source: "application" });
  });
});

describe("name repair and careers pages", () => {
  it("cleans LinkedIn-polluted names once, so 'already applied' matching works", async () => {
    await env.DB.prepare("INSERT INTO applications (company, company_norm, role, source, status, applied_at, created_at, updated_at) VALUES ('Deloitte New Zealand', 'deloitte new zealand', 'AI Engineer', 'email', 'applied', 1, 1, 1)").run();
    await env.DB.prepare("INSERT INTO jobs (source, title, company, company_norm, status, first_seen_at, last_seen_at, created_at, updated_at) VALUES ('linkedin', 'AI Engineer', 'Deloitte &middot; Auckland (On-site)', 'deloitte and middot auckland on site', 'new', 1, 1, 1, 1)").run();
    await env.DB.prepare("INSERT INTO net_companies (name, name_norm, feed_status, source, created_at, updated_at) VALUES ('ZURU &middot; Auckland (On-site)', 'zuru and middot auckland on site', 'discover', 'seen_hiring', 1, 1)").run();
    await sweep(server({}, []));
    expect(await env.DB.prepare("SELECT company, company_norm, location FROM jobs").first()).toEqual({ company: "Deloitte", company_norm: "deloitte", location: "Auckland (On-site)" });
    expect((await env.DB.prepare("SELECT name, name_norm FROM net_companies WHERE source = 'seen_hiring'").first())).toEqual({ name: "ZURU", name_norm: "zuru" });
    const q = (await (await call("/api/jobs/queue", { cookie })).json()) as { likely_applied: { title: string }[] };
    expect(q.likely_applied.map((j) => j.title)).toEqual(["AI Engineer"]);
  });

  it("visits a company's careers page and records where it hires", async () => {
    await env.DB.prepare("INSERT INTO kv (k, v) VALUES ('repair:names:v1', '1')").run();
    await env.DB.prepare("INSERT INTO net_companies (name, name_norm, feed_status, created_at, updated_at) VALUES ('Southern Bank', 'southern bank', 'discover', 1, 1)").run();
    const html = (b: string) => new Response(b, { status: 200, headers: { "Content-Type": "text/html" } });
    await sweep(server({
      "https://www.southernbank.co.nz/careers": () => html('<a href="https://secure.dc4.pageuppeople.com/apply/123/gateway/default.aspx">Open roles</a>'),
      "https://www.southernbank.co.nz": () => html('<title>Southern Bank</title><a href="/careers">Careers</a>'),
    }, []));
    expect(await env.DB.prepare("SELECT feed_status, ats, website, careers_url FROM net_companies").first()).toEqual({ feed_status: "elsewhere", ats: "PageUp", website: "https://www.southernbank.co.nz", careers_url: "https://www.southernbank.co.nz/careers" });
  });
});

describe("Workday", () => {
  it("reads an NZ employer's newest roles with their text, and searches a global employer for New Zealand roles", async () => {
    await env.DB.prepare("INSERT INTO kv (k, v) VALUES ('repair:names:v1', '1')").run();
    await env.DB.prepare("INSERT INTO net_companies (name, name_norm, ats, ats_slug, feed_status, created_at, updated_at) VALUES ('BNZ', 'bnz', 'workday', 'nab.wd3.myworkdayjobs.com/bnz_careers', 'found', 1, 1)").run();
    const bodies: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.endsWith("/bnz_careers/jobs")) { bodies.push(String(init?.body)); return json({ total: 14, jobPostings: [
        { title: "Graduate Data Engineer", externalPath: "/job/Auckland/Graduate-Data-Engineer_JR1", locationsText: "Auckland, Auckland, New Zealand", postedOn: "Posted Today" },
        { title: "Senior Banker", externalPath: "/job/Auckland/Senior-Banker_JR2", locationsText: "Auckland, Auckland, New Zealand", postedOn: "Posted Today" },
      ] }); }
      if (u.includes("/wday/cxs/nab/bnz_careers/job/")) return json({ jobPostingInfo: { jobDescription: "<p>SQL and Python pipelines</p>" } });
      return new Response("no", { status: 404 });
    }) as unknown as typeof fetch;
    await sweep(fetchFn);
    expect(JSON.parse(bodies[0] ?? "{}").searchText).toBe("");
    const row = await env.DB.prepare("SELECT id, title, source, description_enc FROM jobs").first<{ id: number; title: string; source: string; description_enc: string }>();
    expect(row).toMatchObject({ title: "Graduate Data Engineer", source: "workday" });
    expect(await decText(testEnv({}), "jobs", "description_enc", row!.id, row!.description_enc)).toBe("SQL and Python pipelines");

    await env.DB.prepare("INSERT INTO net_companies (name, name_norm, ats, ats_slug, feed_status, created_at, updated_at) VALUES ('Globex', 'globex', 'workday', 'globex.wd1.myworkdayjobs.com/Careers', 'found', 1, 1)").run();
    const seen: string[] = [];
    const g = (async (input: RequestInfo | URL, init?: RequestInit) => { seen.push(JSON.parse(String(init?.body ?? "{}")).searchText ?? "-"); return json({ total: 2000, jobPostings: [{ title: "Graduate Analyst", externalPath: "/job/x/Graduate-Analyst_1", locationsText: "Sydney, Australia", postedOn: "Posted Today" }] }); }) as unknown as typeof fetch;
    await env.DB.prepare("UPDATE net_companies SET feed_swept_at = ? WHERE name = 'BNZ'").bind(now).run();
    await sweep(g); // first look: a global site, nothing stored
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM jobs WHERE source = 'workday' AND company = 'Globex'").first<{ n: number }>())?.n).toBe(0);
    await sweep(g); // then it searches for New Zealand roles; a Sydney role is still left out
    expect(seen).toEqual(["", "New Zealand"]);
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM jobs WHERE company = 'Globex'").first<{ n: number }>())?.n).toBe(0);
  });
});
