-- R8: Chrome extension. Connection keys (hashed), Ani's own answers to application questions (answers encrypted), cover letters.
CREATE TABLE ext_tokens (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER);
CREATE TABLE answer_bank (
  id INTEGER PRIMARY KEY,
  question TEXT NOT NULL,
  question_norm TEXT NOT NULL UNIQUE,
  answer_enc TEXT NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL);
ALTER TABLE job_kits ADD COLUMN cover_enc TEXT;
