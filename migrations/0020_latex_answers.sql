-- R7c: Ani's LaTeX resume source (encrypted), and per-job application answers (encrypted) next to the tailor kit.
ALTER TABLE resume_profiles ADD COLUMN latex_enc TEXT;
ALTER TABLE job_kits ADD COLUMN answers_enc TEXT;
