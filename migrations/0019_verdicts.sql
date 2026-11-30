-- R7b: honest verdict per job and resume version. Must-haves (which quote resume lines) are encrypted; the reason is a short sentence.
ALTER TABLE job_matches ADD COLUMN verdict TEXT;        -- apply | stretch | skip (NULL until the posting text is known)
ALTER TABLE job_matches ADD COLUMN verdict_rank INTEGER;
ALTER TABLE job_matches ADD COLUMN verdict_reason TEXT;
ALTER TABLE job_matches ADD COLUMN verdict_json_enc TEXT;
-- Rescore everything so every job gets a verdict (scores are recomputed lazily, a few per request).
DELETE FROM job_matches;
