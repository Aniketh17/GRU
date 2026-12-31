# GRU: Muse integration

Phase 1+2 (2026-12-31). Ani's Muse agent ("zoozoo") can read GRU's pipeline and post
classification verdicts for review-queue mail it has read in full in Gmail. GRU stays the
source of truth; Muse is a second opinion, never a replacement for GRU's own rules.

## Auth

- Settings → **Muse** → *Create a Muse key*. Shown once; only its SHA-256 hash is stored
  (`ext_tokens`, `scope = 'muse'`, migration 0024). Revoke any time in the same card.
- A Muse key only opens `/muse/*`; a Chrome-extension key (`scope = 'ext'`) only opens
  `/ext/*`. Neither works on the other, and neither replaces the login session.
- Requests carry `Authorization: Bearer <key>`. Writes also need
  `Content-Type: application/json` and `X-App: gru` (same checks as `/ext/*`).
- Locked (keys removed) and wipe states block `/muse/*` exactly like other data routes.

## Endpoints

| Route | Returns |
|---|---|
| `GET /muse/ping` | `{ ok: true, scope: "muse" }` |
| `GET /muse/brief` | The morning brief (`computeBrief`), same as `GET /api/brief` |
| `GET /muse/applications?status=active\|closed\|all\|<status>&limit=50` | `{ items: [...] }`, plaintext columns only; notes are never decrypted |
| `GET /muse/review` | `{ items: [...] }`, unresolved review queue, same shape as `GET /api/review` |
| `GET /muse/jobs?status=new\|shortlisted\|saved&limit=20` | `{ items: [...] }` with GRU score/band/verdict; descriptions stay encrypted and are not exposed |
| `POST /muse/review/:id/verdict` | See below |

## Verdicts

```json
{
  "class": "assessment",
  "app_id": 12,
  "confidence": 0.96,
  "evidence_quote": "Please complete the online assessment by Friday.",
  "reason": "Assessment invite with a Friday deadline",
  "deadline_at": 1799000000,
  "next_action": "Do the assessment"
}
```

- `class` is one of `rejection | offer | interview | assessment | application_received |
  update | recruiter | alert | not_job` (the Review classify choices).
- Target the application with `app_id`, or propose a new one with
  `create: { company, role? }` (not both). With neither, the review item's linked
  application is used.
- `evidence_quote` (12–300 chars) is required, like the Workers AI second opinion. The
  quote is email body text, which GRU never stores (PRIVACY.md): only its SHA-256 hash is
  kept, in the recommendation proposal, as audit.
- `deadline_at` / `interview_at` are epoch seconds; `next_action` is a short string.

What happens follows `classify/decide.ts` conservatism:

- **Never auto-applied:** `interview`, `rejection`, `offer`, `recruiter` and `not_job` (forgetting an email cannot be undone). The verdict
  is stored as a pre-filled recommendation on the review item — suggested status, reason
  prefixed `Muse (NN%):`, company, deadline/interview time — and Ani confirms or dismisses
  it in Review. Response: `{ ok: true, applied: false, recommendation: true, suggested }`.
- **Auto-applied only when clearly safe:** `assessment` at ≥ 0.90 confidence with a valid
  forward transition; `application_received` linking at ≥ 0.80 (or creating the application
  at ≥ 0.85); `update`/`alert` linking at ≥ 0.80. Applied through the
  same `classifyMail` path as Ani's own classify, the review item is resolved
  (`resolution = 'muse:<class>'`, context deleted), and an audit event
  `muse:verdict:<class>` records confidence. `deadline_at` becomes a deadline row and
  `next_action` is set on the application. Response: `{ ok: true, applied: true, app_id, status }`.
- Below threshold, or a transition GRU would not make automatically: recommendation, as above.
- A verdict on an already-resolved item returns `409 already_resolved`; unknown item or
  application returns `404`; malformed bodies return `400`.

## Guardrails

- No profile, resume, saved answers or job descriptions on `/muse/*`.
- Muse cannot send email, submit applications, dismiss jobs, or change settings.
- No new Cloudflare bindings: a few extra Worker requests a day, inside the free tier.
  Muse's thinking happens outside GRU, so no Workers AI allowance is spent.
