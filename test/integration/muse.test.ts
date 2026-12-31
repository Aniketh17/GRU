import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { call, clearAuthState, login } from "./helpers.ts";

let cookie = "";
beforeEach(async () => { cookie = await login(); });
afterEach(async () => {
  await env.DB.batch(
    ["ext_tokens", "deadlines", "events", "review_queue", "emails_seen", "applications", "jobs", "job_matches", "mail_accounts"]
      .map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await clearAuthState();
});

async function newKey(scope: "ext" | "muse"): Promise<string> {
  const r = await call("/api/ext-keys", { json: { scope }, cookie });
  expect(r.status).toBe(201);
  return ((await r.json()) as { key: string }).key;
}
const muse = (key: string, path: string, json?: unknown) =>
  call(`/muse${path}`, { ...(json ? { json } : {}), headers: { Authorization: `Bearer ${key}`, "X-App": "gru" } } as never);
const ext = (key: string, path: string) =>
  call(`/ext${path}`, { headers: { Authorization: `Bearer ${key}`, "X-App": "gru" } } as never);

const NOW = Math.floor(Date.now() / 1000);

/** One application, one queued email about it, one review item. Returns ids. */
async function seed(status = "applied"): Promise<{ appId: number; reviewId: number }> {
  await env.DB.prepare("INSERT INTO mail_accounts (email, status, created_at) VALUES ('ani@example.com', 'active', ?)").bind(NOW).run();
  const app = await env.DB.prepare(
    "INSERT INTO applications (company, company_norm, role, role_norm, source, status, applied_at, last_event_at, created_at, updated_at) VALUES ('Acme', 'acme', 'Graduate Engineer', 'graduate engineer', 'email', ?, ?, ?, ?, ?) RETURNING id",
  ).bind(status, NOW - 86400, NOW - 86400, NOW - 86400, NOW - 86400).first<{ id: number }>();
  await env.DB.prepare(
    "INSERT INTO emails_seen (account_id, gmail_id, thread_id, internal_date, from_domain, class, disposition, app_id) SELECT id, 'm1', 't1', ?, 'acme.co.nz', 'application_update', 'queued', ? FROM mail_accounts",
  ).bind(NOW - 3600, app!.id).run();
  const review = await env.DB.prepare(
    "INSERT INTO review_queue (kind, account_id, gmail_id, app_id, proposal_json, created_at) SELECT 'classify', id, 'm1', ?, '{}', ? FROM mail_accounts RETURNING id",
  ).bind(app!.id, NOW - 3600).first<{ id: number }>();
  return { appId: app!.id, reviewId: review!.id };
}

describe("Muse integration", () => {
  it("scopes keys: a Muse key opens /muse only, an extension key opens /ext only", async () => {
    const museKey = await newKey("muse");
    const extKey = await newKey("ext");
    expect((await muse(museKey, "/ping")).status).toBe(200);
    expect((await ext(museKey, "/ping")).status).toBe(401);
    expect((await ext(extKey, "/ping")).status).toBe(200);
    expect((await muse(extKey, "/ping")).status).toBe(401);
    expect((await call("/muse/ping", {})).status).toBe(401);
    expect((await muse("x".repeat(40), "/ping")).status).toBe(401);
    // Hash-only storage, scope recorded, last_used_at moves.
    const rows = (await env.DB.prepare("SELECT token_hash, scope, last_used_at FROM ext_tokens ORDER BY id").all<{ token_hash: string; scope: string; last_used_at: number | null }>()).results;
    expect(rows.map((r) => r.scope)).toEqual(["muse", "ext"]);
    expect(rows[0]?.token_hash).not.toBe(museKey);
    expect(rows[0]?.last_used_at).not.toBeNull();
    // Revoking the Muse key cuts it off.
    const { items } = (await (await call("/api/ext-keys", { cookie })).json()) as { items: { id: number; scope: string }[] };
    await call(`/api/ext-keys/${items.find((i) => i.scope === "muse")?.id}`, { method: "DELETE", json: {}, cookie });
    expect((await muse(museKey, "/ping")).status).toBe(401);
  });

  it("reads brief, applications, review queue and new jobs without notes or descriptions", async () => {
    const key = await newKey("muse");
    const { appId, reviewId } = await seed();
    await env.DB.prepare("UPDATE applications SET notes_enc = 'secret-notes' WHERE id = ?").bind(appId).run();
    await env.DB.prepare(
      "INSERT INTO jobs (source, title, company, status, first_seen_at, last_seen_at, created_at, updated_at, description_enc) VALUES ('seek', 'Junior Engineer', 'Kiwi Co', 'new', ?, ?, ?, ?, 'secret-description')",
    ).bind(NOW, NOW, NOW, NOW).run();

    const brief = (await (await muse(key, "/brief")).json()) as { pipeline: Record<string, number>; review_count: number };
    expect(brief.pipeline.applied).toBe(1);
    expect(brief.review_count).toBe(1);

    const apps = (await (await muse(key, "/applications?status=active")).json()) as { items: Record<string, unknown>[] };
    expect(apps.items).toHaveLength(1);
    expect(apps.items[0]).toMatchObject({ id: appId, company: "Acme", status: "applied" });
    expect(JSON.stringify(apps)).not.toContain("secret-notes");
    expect(((await (await muse(key, "/applications?status=rejected")).json()) as { items: unknown[] }).items).toHaveLength(0);

    const review = (await (await muse(key, "/review")).json()) as { items: { id: number; gmailId: string; appId: number }[] };
    expect(review.items[0]).toMatchObject({ id: reviewId, gmailId: "m1", appId });

    const jobs = (await (await muse(key, "/jobs?limit=5")).json()) as { items: Record<string, unknown>[] };
    expect(jobs.items[0]).toMatchObject({ title: "Junior Engineer", company: "Kiwi Co", score: null, verdict: null });
    expect(JSON.stringify(jobs)).not.toContain("secret-description");
  });

  it("auto-applies a safe verdict (assessment), audits it, and is idempotent", async () => {
    const key = await newKey("muse");
    const { appId, reviewId } = await seed();
    const body = {
      class: "assessment", app_id: appId, confidence: 0.96,
      evidence_quote: "Please complete the online assessment by Friday.",
      reason: "Assessment invite with a Friday deadline", deadline_at: NOW + 3 * 86400, next_action: "Do the assessment",
    };
    const r = await muse(key, `/review/${reviewId}/verdict`, body);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, applied: true, app_id: appId, status: "assessment" });
    expect((await env.DB.prepare("SELECT status, next_action FROM applications WHERE id = ?").bind(appId).first()))
      .toEqual({ status: "assessment", next_action: "Do the assessment" });
    expect((await env.DB.prepare("SELECT resolved_at IS NOT NULL AS done, resolution, context_enc FROM review_queue WHERE id = ?").bind(reviewId).first()))
      .toEqual({ done: 1, resolution: "muse:assessment", context_enc: null });
    const ev = await env.DB.prepare("SELECT type, confidence, auto_applied FROM events WHERE app_id = ? AND type LIKE 'muse:%'").bind(appId).first();
    expect(ev).toEqual({ type: "muse:verdict:assessment", confidence: 0.96, auto_applied: 1 });
    expect((await env.DB.prepare("SELECT kind, due_at FROM deadlines WHERE app_id = ?").bind(appId).first()))
      .toEqual({ kind: "assessment", due_at: NOW + 3 * 86400 });
    // The evidence quote (email body text) is nowhere in the database.
    for (const t of ["applications", "events", "review_queue", "emails_seen"]) {
      expect(JSON.stringify((await env.DB.prepare(`SELECT * FROM ${t}`).all()).results)).not.toContain("complete the online assessment");
    }
    // Second verdict on the resolved item: 409, nothing changes.
    expect((await muse(key, `/review/${reviewId}/verdict`, body)).status).toBe(409);
  });

  it("never auto-applies high-impact verdicts: rejection becomes a recommendation for Ani", async () => {
    const key = await newKey("muse");
    const { appId, reviewId } = await seed();
    const r = await muse(key, `/review/${reviewId}/verdict`, {
      class: "rejection", app_id: appId, confidence: 0.99,
      evidence_quote: "We have decided to proceed with other candidates.",
      reason: "Clear rejection wording",
    });
    expect(await r.json()).toMatchObject({ ok: true, applied: false, recommendation: true, suggested: "rejected" });
    // Application untouched, item still open, proposal pre-filled for the Review card.
    expect((await env.DB.prepare("SELECT status FROM applications WHERE id = ?").bind(appId).first<{ status: string }>())?.status).toBe("applied");
    const item = await env.DB.prepare("SELECT resolved_at, app_id, proposal_json FROM review_queue WHERE id = ?").bind(reviewId)
      .first<{ resolved_at: number | null; app_id: number; proposal_json: string }>();
    expect(item?.resolved_at).toBeNull();
    expect(item?.app_id).toBe(appId);
    const proposal = JSON.parse(item!.proposal_json) as Record<string, unknown>;
    expect(proposal).toMatchObject({ class: "rejection", suggested: "rejected", source: "muse", confidence: 0.99 });
    expect(String(proposal.reason)).toContain("Muse (99%)");
    expect(item!.proposal_json).not.toContain("proceed with other candidates");
    // Ani can still confirm it himself through the existing Review path.
    const confirm = await call(`/api/review/${reviewId}/resolve`, { json: { action: "confirm", appId, status: "rejected" }, cookie });
    expect(confirm.status).toBe(200);
    expect((await env.DB.prepare("SELECT status FROM applications WHERE id = ?").bind(appId).first<{ status: string }>())?.status).toBe("rejected");
  });

  it("below-threshold and invalid verdicts do not apply; writes need JSON + X-App", async () => {
    const key = await newKey("muse");
    const { appId, reviewId } = await seed();
    const low = await muse(key, `/review/${reviewId}/verdict`, {
      class: "assessment", app_id: appId, confidence: 0.5,
      evidence_quote: "You may be invited to complete an assessment later.",
    });
    expect(await low.json()).toMatchObject({ applied: false, recommendation: true });
    expect((await env.DB.prepare("SELECT status FROM applications WHERE id = ?").bind(appId).first<{ status: string }>())?.status).toBe("applied");
    // No evidence quote, no verdict.
    expect((await muse(key, `/review/${reviewId}/verdict`, { class: "assessment", app_id: appId, confidence: 0.99, evidence_quote: "short" })).status).toBe(400);
    expect((await muse(key, "/review/99999/verdict", {
      class: "update", confidence: 0.9, evidence_quote: "An update on your application status.",
    })).status).toBe(404);
    const noJson = await call(`/muse/review/${reviewId}/verdict`, {
      method: "POST", body: "x", headers: { Authorization: `Bearer ${key}`, "Content-Type": "text/plain" },
    } as never);
    expect(noJson.status).toBe(415);
  });
});

describe("Muse 'not job related'", () => {
  it("is only a recommendation, never applied automatically (it cannot be undone)", async () => {
    const r = await call("/api/ext-keys", { json: { scope: "muse" }, cookie });
    const key = ((await r.json()) as { key: string }).key;
    const { reviewId } = await seed();
    const v = await muse(key, `/review/${reviewId}/verdict`, { class: "not_job", confidence: 0.99, evidence_quote: "Our newsletter for this week is here." });
    expect(await v.json()).toMatchObject({ applied: false, recommendation: true });
    expect(await env.DB.prepare("SELECT ignored FROM emails_seen WHERE gmail_id = 'm1'").first()).toEqual({ ignored: 0 });
  });
});

// ---------------------------------------------------------------- GRU and Muse as one (D-079)
const EVIDENCE = "We would love to meet you next Tuesday at ten.";
const api = (path: string, json?: unknown, method?: string) => call(`/api${path}`, { cookie, ...(json ? { json } : {}), ...(method ? { method } : {}) });
const one = <T,>(sql: string, ...p: unknown[]) => env.DB.prepare(sql).bind(...p).first<T>();
const tasksFor = async (key: string) => ((await (await muse(key, "/tasks")).json()) as { items: { id: number; kind: string; company: string; role: string | null }[] }).items;
const quietApp = async (company: string) => (await env.DB.prepare(
  "INSERT INTO applications (company, company_norm, role, source, status, applied_at, last_event_at, created_at, updated_at, notes_enc) VALUES (?, ?, 'Analyst', 'manual', 'applied', ?1 + 0, ?3, ?3, ?3, 'secret-notes') RETURNING id".replace("?1 + 0", "?3"),
).bind(company, company.toLowerCase(), NOW - 20 * 86400).first<{ id: number }>())!.id;

describe("Muse: one tap applies the whole suggestion", () => {
  afterEach(async () => { await env.DB.batch(["muse_tasks", "interviews", "notifications_sent"].map((t) => env.DB.prepare(`DELETE FROM ${t}`))); });

  it("an interview: status, calendar entry, link and names, only after Ani confirms", async () => {
    const key = await newKey("muse");
    const { appId, reviewId } = await seed();
    const start = NOW + 5 * 86400;
    await muse(key, `/review/${reviewId}/verdict`, {
      class: "interview", confidence: 0.97, evidence_quote: EVIDENCE, interview_at: start, interview_format: "video",
      interview_link: "https://meet.google.com/abc-defg-hij", interview_people: "Priya, team lead", deadline_at: NOW + 86400, next_action: "Reply to confirm",
    });
    expect(await one("SELECT COUNT(*) AS n FROM interviews")).toEqual({ n: 0 });
    // Link and names are email content: encrypted, never in the plaintext proposal.
    const raw = await one<{ proposal_json: string; context_enc: string }>("SELECT proposal_json, context_enc FROM review_queue WHERE id = ?", reviewId);
    expect(raw!.proposal_json).not.toMatch(/meet\.google|Priya/);
    expect(raw!.context_enc).not.toMatch(/meet\.google|Priya/);
    const list = (await (await api("/review")).json()) as { items: { context: Record<string, string>; proposal: Record<string, unknown> }[] };
    expect(list.items[0]?.context.interview_people).toBe("Priya, team lead");
    expect(list.items[0]?.proposal.interview_at).toBe(start);

    expect((await api(`/review/${reviewId}/resolve`, { action: "accept" })).status).toBe(200);
    expect(await one("SELECT status, next_action FROM applications WHERE id = ?", appId)).toEqual({ status: "interview", next_action: "Reply to confirm" });
    const iv = (await (await api(`/interviews?app_id=${appId}`)).json()) as { items: { start_utc: number; state: string; link: { url: string; kind: string }; prep: string; format: string }[] };
    expect(iv.items).toHaveLength(1);
    expect(iv.items[0]).toMatchObject({ start_utc: start, state: "scheduled", format: "video", prep: "With: Priya, team lead", link: { url: "https://meet.google.com/abc-defg-hij", kind: "Google Meet" } });
    expect(await one("SELECT kind FROM deadlines WHERE app_id = ?", appId)).toEqual({ kind: "interview_reply" });
    expect(await one("SELECT resolution, context_enc FROM review_queue WHERE id = ?", reviewId)).toEqual({ resolution: "muse_ok:interview", context_enc: null });
    expect((await api(`/review/${reviewId}/resolve`, { action: "accept" })).status).toBe(409);
  });

  it("completes an interview GRU already proposed instead of adding a second one, and keeps Ani's prep notes", async () => {
    const key = await newKey("muse");
    const { appId, reviewId } = await seed();
    await env.DB.prepare("INSERT INTO interviews (app_id, state, prep_enc, created_at, updated_at) VALUES (?, 'proposed', 'mine', ?, ?)").bind(appId, NOW, NOW).run();
    await muse(key, `/review/${reviewId}/verdict`, { class: "interview", confidence: 0.9, evidence_quote: EVIDENCE, interview_at: NOW + 86400, interview_people: "Sam" });
    await api(`/review/${reviewId}/resolve`, { action: "accept" });
    expect(await one("SELECT COUNT(*) AS n, MAX(state) AS state, MAX(prep_enc) AS prep FROM interviews")).toEqual({ n: 1, state: "scheduled", prep: "mine" });
  });

  it("recruiter and 'not a job' can be confirmed; a recruiter message never creates an application", async () => {
    const key = await newKey("muse");
    const { reviewId } = await seed();
    await env.DB.prepare("UPDATE review_queue SET app_id = NULL").run();
    await muse(key, `/review/${reviewId}/verdict`, { class: "recruiter", confidence: 0.9, evidence_quote: EVIDENCE, create: { company: "Recruit Co" } });
    expect((await api(`/review/${reviewId}/resolve`, { action: "accept" })).status).toBe(200);
    expect(await one("SELECT COUNT(*) AS n FROM applications")).toEqual({ n: 1 });
    await env.DB.prepare("UPDATE review_queue SET resolved_at = NULL").run();
    await muse(key, `/review/${reviewId}/verdict`, { class: "not_job", confidence: 0.99, evidence_quote: EVIDENCE });
    expect((await api(`/review/${reviewId}/resolve`, { action: "accept" })).status).toBe(200);
    expect(await one("SELECT ignored, user_class FROM emails_seen WHERE gmail_id = 'm1'")).toEqual({ ignored: 1, user_class: "not_job" });
  });

  it("asks which application when it is not known, and can create the one Muse proposed", async () => {
    const key = await newKey("muse");
    const { reviewId } = await seed();
    await env.DB.prepare("UPDATE review_queue SET app_id = NULL").run();
    await muse(key, `/review/${reviewId}/verdict`, { class: "interview", confidence: 0.9, evidence_quote: EVIDENCE });
    expect((await api(`/review/${reviewId}/resolve`, { action: "accept" })).status).toBe(409);
    await muse(key, `/review/${reviewId}/verdict`, { class: "interview", confidence: 0.9, evidence_quote: EVIDENCE, create: { company: "Newco", role: "Tester" } });
    expect((await api(`/review/${reviewId}/resolve`, { action: "accept" })).status).toBe(200);
    expect(await one("SELECT status, role FROM applications WHERE company = 'Newco'")).toEqual({ status: "interview", role: "Tester" });
  });

  it("accept only works on Muse's suggestions, and Muse's own status changes can be undone", async () => {
    const key = await newKey("muse");
    const { appId, reviewId } = await seed();
    expect((await api(`/review/${reviewId}/resolve`, { action: "accept" })).status).toBe(409);
    await muse(key, `/review/${reviewId}/verdict`, { class: "assessment", confidence: 0.96, evidence_quote: EVIDENCE });
    const done = (await (await api("/muse")).json()) as { changes: { id: number; by: string; can_undo: boolean; company: string }[] };
    expect(done.changes).toHaveLength(1);
    expect(done.changes[0]).toMatchObject({ by: "muse", can_undo: true, company: "Acme" });
    expect((await api(`/events/${done.changes[0]!.id}/undo`, {})).status).toBe(200);
    expect(await one("SELECT status FROM applications WHERE id = ?", appId)).toEqual({ status: "applied" });
  });
});

describe("Muse: the shared to-do list", () => {
  afterEach(async () => { await env.DB.batch(["muse_tasks", "interviews", "resume_profiles"].map((t) => env.DB.prepare(`DELETE FROM ${t}`))); });

  it("is scoped, planned once, private, and drops work that no longer matters", async () => {
    const key = await newKey("muse");
    expect((await call("/muse/tasks", {})).status).toBe(401);
    expect((await call("/api/muse", {})).status).toBe(401);
    expect((await call("/api/muse", { headers: { Authorization: `Bearer ${key}` } })).status).toBe(401);
    const id = await quietApp("Quiet Co");
    const first = await tasksFor(key);
    expect(first.map((t) => t.kind)).toEqual(["reply_check"]);
    expect(await tasksFor(key)).toEqual(first);
    expect(JSON.stringify(await (await muse(key, "/tasks")).json())).not.toContain("secret-notes");
    await env.DB.prepare("UPDATE applications SET status = 'rejected' WHERE id = ?").bind(id).run();
    expect(await tasksFor(key)).toEqual([]);
    expect(await one("SELECT status FROM muse_tasks")).toEqual({ status: "cancelled" });
  });

  it("no reply: a plain draft waits for Ani; the draft is encrypted and 'I sent it' restarts the clock", async () => {
    const key = await newKey("muse");
    const id = await quietApp("Quiet Co");
    const [t] = await tasksFor(key);
    expect((await muse(key, `/tasks/${t!.id}/result`, { found: false, draft: "I hope this email finds you well. I am thrilled to follow up on my application." })).status).toBe(422);
    const ok = await muse(key, `/tasks/${t!.id}/result`, { found: false, draft: "Hi, I applied for the Analyst role three weeks ago — is there any news on timing?" });
    expect(await ok.json()).toEqual({ ok: true, status: "ready" });
    expect((await one<{ result_enc: string }>("SELECT result_enc FROM muse_tasks"))!.result_enc).not.toContain("Analyst role");
    const a = (await (await api("/muse")).json()) as { connected: boolean; ready: { id: number; result: { draft: string } }[] };
    expect(a.connected).toBe(true);
    expect(a.ready[0]?.result.draft).toBe("Hi, I applied for the Analyst role three weeks ago, is there any news on timing?");
    expect((await api(`/muse/tasks/${t!.id}`, { action: "sent" })).status).toBe(200);
    expect((await one<{ last_event_at: number }>("SELECT last_event_at FROM applications WHERE id = ?", id))!.last_event_at).toBeGreaterThan(NOW - 60);
    expect((await api(`/muse/tasks/${t!.id}`, { action: "sent" })).status).toBe(409);
    expect((await muse(key, `/tasks/${t!.id}/result`, { found: false })).status).toBe(409);
  });

  it("a missed reply becomes a review item and changes nothing by itself", async () => {
    const key = await newKey("muse");
    const id = await quietApp("Quiet Co");
    const [t] = await tasksFor(key);
    await muse(key, `/tasks/${t!.id}/result`, { found: true, class: "assessment", confidence: 0.99, evidence_quote: "Please complete our online test this week.", deadline_at: NOW + 3 * 86400 });
    expect(await one("SELECT status FROM applications WHERE id = ?", id)).toEqual({ status: "applied" });
    const item = await one<{ id: number; app_id: number }>("SELECT id, app_id FROM review_queue WHERE resolved_at IS NULL");
    expect(item?.app_id).toBe(id);
    expect((await api(`/review/${item!.id}/resolve`, { action: "accept" })).status).toBe(200);
    expect(await one("SELECT status FROM applications WHERE id = ?", id)).toEqual({ status: "assessment" });
    expect(await one("SELECT kind FROM deadlines WHERE app_id = ?", id)).toEqual({ kind: "assessment" });
  });

  it("interview times: Ani picks one of the offered slots", async () => {
    const key = await newKey("muse");
    const { appId } = await seed();
    await env.DB.prepare("INSERT INTO interviews (app_id, state, created_at, updated_at) VALUES (?, 'proposed', ?, ?)").bind(appId, NOW, NOW).run();
    await env.DB.prepare("INSERT INTO events (app_id, type, at, account_id, gmail_id, created_at) VALUES (?, 'email:interview_invite', ?, 1, 'm1', ?)").bind(appId, NOW, NOW).run();
    const t = (await tasksFor(key)).find((x) => x.kind === "interview_details") as { id: number; gmail_id?: string };
    expect(t.gmail_id).toBe("m1");
    const a = NOW + 2 * 86400;
    expect((await muse(key, `/tasks/${t.id}/result`, { found: true, times: [NOW - 5] })).status).toBe(422);
    await muse(key, `/tasks/${t.id}/result`, { found: true, times: [a, a + 7200], link: "https://company.zoom.us/j/1" });
    expect((await api(`/muse/tasks/${t.id}`, { action: "pick", start: a + 5 })).status).toBe(400);
    expect((await api(`/muse/tasks/${t.id}`, { action: "pick", start: a + 7200 })).status).toBe(200);
    expect(await one("SELECT COUNT(*) AS n, MAX(state) AS s, MAX(start_utc) AS at FROM interviews")).toEqual({ n: 1, s: "scheduled", at: a + 7200 });
    expect(await one("SELECT status FROM applications WHERE id = ?", appId)).toEqual({ status: "interview" });
    // A confirmed interview soon is worth preparing for.
    expect((await tasksFor(key)).map((x) => x.kind)).toEqual(["interview_prep"]);
  });

  it("job text: company site only, must be that job, encrypted, scored, and Ani's own text wins", async () => {
    const key = await newKey("muse");
    await api("/resume-profiles", { label: "R", text: "Data analyst with Python and SQL. Built reports in Python for two years at a synthetic company." });
    const job = async (title: string) => (await env.DB.prepare("INSERT INTO jobs (source, title, company, company_norm, status, first_seen_at, last_seen_at, created_at, updated_at) VALUES ('seek', ?, 'Kiwi Co', 'kiwi', 'new', ?2, ?2, ?2, ?2) RETURNING id").bind(title, NOW).first<{ id: number }>())!.id;
    const id = await job("Data Analyst");
    const [t] = await tasksFor(key);
    const text = `Data Analyst at Kiwi Co. ${"You will use Python and SQL to answer questions for the team. ".repeat(6)}`;
    const send = (tid: number, description: string, source_url: string) => muse(key, `/tasks/${tid}/result`, { found: true, description, source_url });
    expect(await (await send(t!.id, text, "https://www.seek.co.nz/job/1")).json()).toEqual({ error: "company_site_only" });
    expect(await (await send(t!.id, "Barista wanted for a busy cafe. ".repeat(10), "https://kiwico.example/jobs/1")).json()).toEqual({ error: "not_this_job" });
    expect((await send(t!.id, text, "https://kiwico.example/jobs/1")).status).toBe(200);
    expect((await one<{ d: string }>("SELECT description_enc AS d FROM jobs WHERE id = ?", id))!.d).not.toContain("Kiwi");
    expect((await one<{ verdict: string | null }>("SELECT verdict FROM job_matches WHERE job_id = ?", id))?.verdict).toBeTruthy();
    const id2 = await job("Reporting Analyst");
    const t2 = (await tasksFor(key))[0]!;
    await api(`/jobs/${id2}/description`, { description: "Ani pasted this text for the Reporting Analyst job." }, "PUT");
    await send(t2.id, text.replace("Data", "Reporting"), "https://kiwico.example/jobs/2");
    expect(((await (await api(`/jobs/${id2}`)).json()) as { description: string }).description).toBe("Ani pasted this text for the Reporting Analyst job.");
  });

  it("research on request: needs a connection, first in the list, sources required, shown where it belongs", async () => {
    expect((await api("/muse/ask", { company: "Acme" })).status).toBe(409);
    const key = await newKey("muse");
    const { appId } = await seed();
    expect((await api("/muse/ask", { company: "Acme", role: "Engineer" })).status).toBe(201);
    await api("/muse/ask", { company: "ACME" }); // same company, same day: one task
    await quietApp("Quiet Co");
    const list = await tasksFor(key);
    expect(list.map((x) => x.kind)).toEqual(["company_research", "reply_check"]);
    const body = { found: true, summary: "Acme makes synthetic widgets for tests.", points: ["Twelve people in Auckland"], questions: ["Why widgets?"] };
    expect((await muse(key, `/tasks/${list[0]!.id}/result`, body)).status).toBe(400);
    expect((await muse(key, `/tasks/${list[0]!.id}/result`, { ...body, sources: [{ title: "x", url: "javascript:alert(1)" }] })).status).toBe(400);
    expect((await muse(key, `/tasks/${list[0]!.id}/result`, { ...body, sources: [{ title: "Acme", url: "https://acme.example/about" }] })).status).toBe(200);
    const r = (await (await api(`/muse/results?app_id=${appId}`)).json()) as { items: { result: { summary: string } }[] };
    expect(r.items[0]?.result.summary).toBe(body.summary);
  });
});

describe("Muse: GRU sends the one notification", () => {
  it("pings once, generically, after Muse has gone quiet", async () => {
    const { runDailyLoopScheduler } = await import("../../apps/worker/src/notify/scheduler.ts");
    const { Db } = await import("../../apps/worker/src/db/client.ts");
    const now = Math.floor(Date.UTC(2026, 6, 1, 7, 30) / 1000); // 19:30 in Auckland
    const sent: string[] = [];
    const f = (async (_u: unknown, init?: RequestInit) => { sent.push(String(init?.body)); return new Response("ok"); }) as unknown as typeof fetch;
    const run = (at: number) => runDailyLoopScheduler({ ...env, NTFY_TOPIC: "t", APP_ORIGIN: "http://localhost:8787" } as never, new Db(env.DB), at, f);
    await env.DB.prepare("INSERT INTO review_queue (kind, created_at, muse_at) VALUES ('classify', ?1, ?1)").bind(now - 60).run();
    const mine = () => sent.filter((x) => x.includes("needs a look")).length;
    await run(now);
    expect(mine()).toBe(0); // Muse may still be working
    await run(now + 900);
    await run(now + 1200);
    expect(mine()).toBe(1);
    await env.DB.prepare("DELETE FROM notifications_sent").run();
  });
});
