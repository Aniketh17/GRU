-- GRU + Muse as one (docs/MUSE.md, D-079). GRU cannot call Muse, so it keeps a list Muse picks up at its next check.
-- Tasks hold only company, role and ids; what Muse sends back is encrypted.
CREATE TABLE muse_tasks (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,              -- reply_check | interview_details | interview_prep | job_text | company_research
  ref_key TEXT NOT NULL UNIQUE,    -- one task per thing (never asked twice)
  app_id INTEGER, job_id INTEGER, interview_id INTEGER,
  company TEXT, company_norm TEXT, role TEXT,
  status TEXT NOT NULL DEFAULT 'open', -- open | ready (waits for Ani) | done | none (nothing found) | used | dismissed | cancelled
  asked_by TEXT NOT NULL DEFAULT 'gru', -- gru | ani
  result_enc TEXT,
  created_at INTEGER NOT NULL, done_at INTEGER);
CREATE INDEX idx_muse_tasks_status ON muse_tasks(status, created_at);
CREATE INDEX idx_muse_tasks_app ON muse_tasks(app_id);

-- When Muse last put a suggestion on a review item (drives GRU's single notification).
ALTER TABLE review_queue ADD COLUMN muse_at INTEGER;
