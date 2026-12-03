# R8: GRU for Chrome — fill application forms (approved 2026-12-03)

Ani opens an application form, GRU fills what it already knows, Ani checks it, uploads his own resume PDF and submits.
**GRU never clicks Submit, never uploads files and never runs on LinkedIn. It runs on Seek by default, with a switch to turn it off.**

## Decisions (Ani, 2026-12-03)
- LinkedIn: never. Seek: on by default, with a switch in the panel and the extension options to turn it off (Ani, 2026-12-03).
- Cover letter: standard, about 250 words, grounded in the resume, the posting and the company's own description.
- Resume: Ani uploads his own PDF (exported from Overleaf). The extension fills everything else.
- Chrome on Windows first; loaded unpacked (developer mode), so no store fee.

## How it works
- A Manifest V3 extension. Its background worker talks to GRU at `/ext/*` with a connection key Ani creates in Settings (stored hashed, revocable). Only the background worker holds the key; the page never sees it.
- On known hiring systems (Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Workday, SnapHire, PageUp, JobAdder, SuccessFactors, Teamtailor, BambooHR, ELMO, LiveHire) a small GRU button appears; on any other site, clicking the toolbar icon (or Alt+Shift+G) opens the panel.
- The panel shows the job GRU matched (or "Add this job to GRU", which saves the page text as the posting, then scores it), and a Fill button.
- Fill: field labels are matched with deterministic rules (no AI) to known answers: name, email, phone, address, links, work rights (open post-study work visa, no sponsorship), notice, salary, education, start date, relocation, "how did you hear". Cover-letter boxes get the 250-word letter; "why us / why this role" get the prepared answers; other questions are filled from Ani's saved answers when a past question is similar enough (word overlap, no AI). Anything uncertain is left blank and outlined amber. Diversity, ethnicity/iwi, disability, gender, consent and file fields are always left for Ani.
- "Remember my answers" saves what Ani typed into long questions, so the next form reuses his own words. "Draft with GRU" asks the AI for one unanswered question (grounded, write share).

## Free tier
No AI to recognise fields. One cached AI call per job for the cover letter (about 25 Neurons), optional drafts. Everything else is reads from D1.
