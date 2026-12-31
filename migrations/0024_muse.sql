-- Muse integration (Phase 1+2): connection keys gain a scope so a Muse key only
-- works on /muse/* and a Chrome-extension key only on /ext/*. Existing keys are 'ext'.
ALTER TABLE ext_tokens ADD COLUMN scope TEXT NOT NULL DEFAULT 'ext';
