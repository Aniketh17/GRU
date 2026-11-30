# R7: Fresh jobs, honest verdicts, full tailoring, zero busywork (approved 2026-11-30)

Ideas adapted from the Fresh72 skill (github.com/Yashi248/Fresh72, MIT), rebuilt for GRU's free Cloudflare setup and the NZ market.
Rule that does not change: **Ani applies himself.** GRU prepares everything else and never submits, sends or signs in anywhere.

## Decisions from Ani (2026-11-30)
- Work rights: post-study work visa (open), so **no sponsorship needed**. "NZ citizens or residents only" postings are flagged as a red flag, not hidden.
- Daily check-in stays, but becomes an **automatic daily report on opening the app**, and GRU should be **voice-activated** ("Hey GRU").
- Referral notes after applying: yes, alongside the curiosity-only networking notes.
- Tailored resume: **LaTeX for Overleaf plus an old-to-new edit list. Up to 2 pages for technical jobs**, 1 page otherwise.

## Verified facts this plan relies on
- Greenhouse (`boards-api.greenhouse.io/v1/boards/<slug>/jobs`), Lever (`api.lever.co/v0/postings/<slug>?mode=json`) and Ashby (`api.ashbyhq.com/posting-api/job-board/<slug>`) answer without login from outside a browser, return 404 for unknown companies, and allow browser requests (`access-control-allow-origin: *`). Workable's widget endpoint did not answer and is left out.
- NZ companies with feeds today include Halter, Tracksuit, Xero, Timely (Ashby), Rocket Lab and Pushpay (Greenhouse).
- Ashby feeds include every full description: Halter's is 6.3 MB, far beyond the free Worker's 10 ms CPU. So the Worker reads the size header first and only downloads small feeds; big feeds are swept by the app in the browser when it is open.

## R7a: Fresh-job sweep and startup finder
- Each Network company gets a job-feed status: found (Greenhouse / Lever / Ashby + slug), none, big (browser sweeps it), error.
- Probing: GRU tries likely slugs for each company on the three services, one company per run. A pasted careers link (`jobs.lever.co/x`, `boards.greenhouse.io/x`, `jobs.ashbyhq.com/x`) is detected directly.
- Sweep: a few feeds every 5-minute run, round-robin, inside the call budget left after mail and notifications. Keeps postings in NZ or remote-friendly locations, a tech title, not an excluded seniority, posted inside the freshness window (default 7 days). Kept jobs arrive with their full description, are scored and go to Apply today.
- Closed postings: a job that disappears from its company's feed is marked closed.
- Startup seeds: a labelled list of NZ startups and tech companies to probe (ideas, not promises). Optional website per company; GRU reads its public description (meta tags, no AI) for a "what they do" line.

## R7b: Search profile and honest verdicts
- Profile: target titles, excluded title words, locations, freshness window, salary floor, excluded employers, per-company limit (2 applications per 30 days), work rights.
- Every job gets Apply / Stretch / Skip with a must-haves table (Meets / Partly / Missing with the resume line that proves it), red flags (seniority, years above yours + 2, citizenship/residency only, security clearance, salary below floor, per-company limit) and a one-line reason. Skipped jobs stay visible in "Skipped, and why".
- Companies that rejected Ani within 24 hours of applying (likely an automatic screen) rank lower.

## R7c: Full tailoring, answers, referrals
- Ani's LaTeX resume is stored (encrypted). The Tailor tab produces the edit list (old to new, with `[?]` where a number is missing) and a downloadable tailored `.tex` with the edits applied as exact replacements. Length target: up to 2 pages for technical roles, 1 otherwise (estimated; Overleaf shows the real page count).
- Bullet bank across resume versions; banned-words check (no "passionate", "spearheaded" and similar).
- Standard answers card (filled once) and per-job answers ready to copy: form fields plus short "why this company / this role" answers in plain words.
- Referral note and follow-up after applying, for people Ani knows at that company.

## R7d: Remove the busywork
- Tailor kits pre-written each morning for the top 10 jobs.
- Clear status emails applied automatically (24 h Undo); the Inbox asks the AI before asking Ani.
- "I applied" marked automatically when a confirmation email matches a job; a single clearly stated interview time is added automatically.
- Daily report shown automatically on the first open of the day (browsers only allow speech after a first touch, so GRU starts reading on the first tap).
- Voice: "Hey GRU" wake word in the app where the browser can recognise speech on the device (no audio leaves the device; off by default, only while GRU is open). On iPhone, which has no on-device recognition for web apps, "Hey Siri, GRU brief" via a Shortcut that reads the report from a private link.

## Free-tier budget
Feeds are fetched only when small (size header checked first); big ones go to the browser. Sweep fetches come out of the per-run call budget after mail and the scheduler. Kits: about 10 AI units each, 10 a day. No paid services, no scraping of Seek or LinkedIn.
