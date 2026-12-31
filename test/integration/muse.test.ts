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
