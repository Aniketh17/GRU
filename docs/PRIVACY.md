# GRU: Privacy

Last updated 2026-11-15. This file describes what GRU stores, where it lives, who can read it, and what "wipe" does and does not do. It is written so that every claim is true; where a guarantee is limited, the limit is stated.

## 1. Where data lives
- **Cloudflare D1** (one SQLite database in Ani's own Cloudflare account) holds all application data.
- **Cloudflare Worker secrets** hold keys, the login verifier and OAuth client credentials.
- **Nothing else.** GRU has no analytics, no telemetry, no error-reporting service, no third-party scripts or fonts, and no third-party LLM. Cloudflare Workers Logs is switched off (`observability.enabled = false`).

## 2. What is stored
| Data | Stored as | Notes |
|---|---|---|
| Application company, role, status, dates | Plaintext | Needed for filtering and sorting |
| Application notes, interview prep and debriefs, check-in answers, notes, task titles and bodies | AES-256-GCM encrypted | Key `DATA_KEY_V1` (Worker secret) |
| Gmail refresh/access tokens | Encrypted | Read-only scope |
| Email metadata: Gmail id, thread id, date, sender **domain**, class, confidence | Plaintext | No subject, no sender address, no body |
| Email snippet (first 300 chars) | Encrypted | Set to NULL after 90 days (backfill itself only reads the last 5 days) |
| Email bodies of job-application mail | **Read in memory only, never stored** | Only for emails already identified from their headers as job-application mail AND linked to one of your applications (D-058). Only the extracted position, interview time and meeting link are kept; the link is encrypted |
| All other email bodies (personal mail, newsletters, mail from unknown senders) | **Never fetched, never stored** | Enforced in code and by tests. Job-alert digests and mail from known job services are read to find vacancies (D-059) |
| Job-alert email bodies | **Processed in memory only, never stored** | Only the extracted vacancy fields are kept; descriptions and requirements are encrypted |
| Resume text and structured profile | Encrypted | |
| Match evidence and gaps | Encrypted | |
| Login: username and password verifier | Worker secrets, not D1 | The verifier is SHA-256 of an Argon2id output (m=64 MiB, t=3). The password itself never leaves the browser |
| Sessions | SHA-256 of the session token, plus timestamps | The raw token exists only in the browser cookie |
| Login attempts | HMAC of the client IP, counters | Raw IP addresses are never stored |

## 3. Who can read it
- **GRU itself**, when the Worker holds `DATA_KEY_V1`.
- **Anyone with access to Ani's Cloudflare account** can read plaintext columns. With the Worker secrets, they could decrypt the rest. Protect that account with a passkey or app-based 2FA (SETUP step 9).
- **Cloudflare**, as the infrastructure provider, under its own terms.
- **Not** ntfy: notifications are fixed strings such as "Morning check-in is ready". They never contain job, email, interview, task or personal details. ntfy.sh topics are public to anyone who knows the topic name, so the name is a 40-character random secret, and spoofed pings could at most prompt Ani to open the app.

## 4. Search limitation (blind index)
Encrypted notes and tasks are searched through an HMAC-SHA256 token index keyed by `INDEX_KEY`. Only **exact whole words** (3 or more characters, case-insensitive) can be found: no partial words, no fuzzy matching, no phrase search. The index reveals to someone with database access which notes share a word, but not the word itself.

## 5. Logs
One logging helper accepts only ids, counts, status codes, durations and error codes. Any other field, including subject, snippet, body, sender, email address, resume, password, token or IP, is dropped before anything is written. A test enforces this.

## 6. Deletion and wipe: what is and isn't guaranteed

**Deleting an item** (a job, resume version, note, task or application) deletes its live database rows, including encrypted descriptions and the match results tied to it.

**Pause** stops all syncing and scheduled work. Data stays.

**Lock** deletes `DATA_KEY_V1` and `INDEX_KEY` from the Worker. Encrypted fields become unreadable until the keys are restored from Ani's password manager. Plaintext columns (company, role, status, dates) remain in D1.

**Wipe (in-app)** does the following, in this order:
1. sets GRU to `wiping`, so every route except the static shell returns 423;
2. asks Google to revoke each Gmail refresh token;
3. drops and recreates every table empty, including sessions, jobs, matches, resume profiles and encrypted descriptions;
4. resets settings and sets GRU to `wiped`.

From that moment, **the data is immediately inaccessible through GRU.**

**What wipe does *not* do:** it does not instantly destroy every historical copy. Cloudflare D1's point-in-time recovery ("Time Travel") lets the account owner restore the database to any point in the **previous 7 days on the Workers Free plan** (verified 2026-11-15). Until that window passes, someone with access to Ani's Cloudflare account could restore pre-wipe data. If the keys are still held, they could also decrypt it. To shorten that exposure:
- run **Lock** as well (or the full teardown), so the encryption keys are gone and restored ciphertext can't be read without the copy in Ani's password manager;
- run the **full teardown** (`scripts/wipe.ts`), which deletes the D1 database itself. Cloudflare's own backup and retention practices still apply after deletion, so GRU makes no claim beyond what Cloudflare documents.

Google may keep its own records of token grants and revocations under Google's policies. Revoking access in GRU or at myaccount.google.com/permissions stops further access; it does not delete Google-side logs.

## 7. Changing a Google password
Google revokes refresh tokens with Gmail scopes when the account password changes. GRU then shows "Reconnect Gmail" and pauses syncing for that account. This is expected; see RUNBOOK §4.

## 8. Voice (planned, not yet built)
When voice ships (ROADMAP V1), speech is recognised on the device; audio is never sent to GRU or stored. GRU stores only the text transcript, encrypted, for 30 days, and it is included in export and wipe. Spoken replies use voices installed on your device. Any change GRU suggests by voice waits for your tap.

## 9. Reading job-application emails (added 2026-11-15, D-058)
- GRU asks Google for **read-only** Gmail access (`gmail.readonly`). Google cannot limit that permission to certain senders, so the limit is enforced by GRU: it opens the body only of an email whose headers were already classified as job-application mail and linked to one of your applications. Every other email stays header-only. Tests prove it never fetches a body for other mail, for unlinked mail, or on a connection without read access.
- The body is held in memory while GRU looks for the **position, the interview date/time and a video-meeting link** (Zoom, Teams, Google Meet, Webex, Whereby, GoTo, HireVue-style hosts only), then it is discarded. No body, snippet or subject is stored or logged.
- GRU can never send, modify, label or delete mail: those scopes are forbidden in code and any grant containing them is revoked immediately.
- Detected interview times are only ever *proposed*. They become reminders after you confirm them.
- You can switch this off at any time: Settings → Disconnect, or revoke GRU at https://myaccount.google.com/permissions.

## 10. What leaves GRU, and where it goes (added 2026-11-16, D-060/D-061)
| What | Where | Kept? |
|---|---|---|
| Sentences GRU speaks aloud (natural voice) | Cloudflare Workers AI (Aura-1) | Not retained, not used for training |
| A short recording after you tap the mic (iPhone) | Cloudflare Workers AI (Whisper) | Not retained; GRU never stores audio |
| A compact summary of your applications, jobs, calendar and review emails, plus your question, when you chat | Cloudflare Workers AI (language model) | Not retained, not used for training. Marked as untrusted data; the model can only suggest steps, never act |
| Event titles, times and meeting links, if you subscribe your phone or Google Calendar to the private feed | Apple / Google fetch the secret link | Whatever your calendar provider keeps. You can create a new link to cut off the old one |
| Everything else | Stays in your Cloudflare Worker and D1 database, encrypted as listed above | |

Switch the natural voice to the on-device voice in the assistant's settings to keep spoken text on the phone. Chat and cloud transcription need the AI, but the assistant still works for commands without them.

## 11. The revamp: what is new, and what it keeps (added 2026-11-25, D-065 to D-068)

| New data | Where | Protection and retention |
|---|---|---|
| Subject and sender of job mail GRU could not classify | `emails_seen.subject_enc`, `from_enc` | AES-GCM encrypted; deleted the moment you classify or ignore the mail, and in any case after 30 days. This includes job-site mail GRU filed out of the way. Email bodies are still never stored |
| "Never read this sender" rules | `sender_rules` (domain only) | Plain domain names, no message content. Blocked senders are skipped before anything about a message is stored |
| Tailored resume rewrites | `job_kits.kit_enc` | Encrypted; per job and resume version; removed by wipe and export. Rewrites are checked against your resume, so they cannot contain claims you did not make |
| Network: target companies, people (name, role, profile link, how you met), conversation notes | `net_companies`, `net_people`, `net_touches` | Free text encrypted. GRU never reads LinkedIn and never contacts anyone: it opens search links in your browser, and you do the contacting. Included in wipe and export |
| Talk to GRU conversations | `voice_log` | Not stored by default (the chat is deleted when closed). Stored encrypted for 30 days only if you turn on "Remember conversations" |

What leaves GRU for Workers AI in the new features: your resume's bullets and the job's title and keywords (tailoring); a person's first name, role, company and your top skills (optional message polishing). Both are marked as untrusted data, never retained by Cloudflare for training, and each has a no-AI fallback. Phone alerts for follow-ups say only "a networking follow-up is due".

When a Seek, Indeed or Trade Me job alert hides a job's address behind the site's own tracking link, GRU opens that link once to learn the address. The site can see the link was opened, as when you click it. GRU does not store the tracking link.

## 12. Muse integration (added 2026-12-31, docs/MUSE.md)
- A scoped connection key (Settings → Muse, hash-only storage, revocable) lets Ani's Muse agent read the brief, application list (plaintext columns only; notes stay encrypted), review queue (including the subject/sender, stored encrypted and decrypted for this read, as in the Inbox) and new jobs with scores/verdicts (descriptions stay encrypted).
- Muse can post classification verdicts for review-queue mail. The evidence quote it must supply is email body text and is **not stored**; only its SHA-256 hash is kept in the recommendation proposal. Interview, rejection and offer verdicts are never applied automatically; they wait for Ani's confirm in the Inbox. A meeting link or names Muse reads from an interview email are kept encrypted with the review item, and move to the interview only when Ani confirms.
- The key opens only `/muse/*`: not the profile, resume or saved answers (`/ext/*`), and not the logged-in app (`/api/*`). Lock and wipe block it like other data routes.
- GRU also keeps a to-do list Muse picks up (`muse_tasks`). A task holds the company, the role, dates, ids and the job's public address, never notes, resume, saved answers or descriptions. Answers are encrypted, deleted after 90 days, and removed with their application or job. The export includes them and the wipe clears them.
- Muse searches the web outside GRU. Its instructions allow the company and role only, nothing about Ani. GRU cannot enforce that part; it only controls what it hands over.
