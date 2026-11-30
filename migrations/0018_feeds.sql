-- R7a: public job feeds (Greenhouse, Lever, Ashby) per Network company, and jobs found through them.
ALTER TABLE net_companies ADD COLUMN ats TEXT;                       -- greenhouse | lever | ashby
ALTER TABLE net_companies ADD COLUMN ats_slug TEXT;
ALTER TABLE net_companies ADD COLUMN feed_status TEXT NOT NULL DEFAULT 'unknown'; -- unknown | found | big | none | error
ALTER TABLE net_companies ADD COLUMN feed_checked_at INTEGER;
ALTER TABLE net_companies ADD COLUMN feed_swept_at INTEGER;
ALTER TABLE net_companies ADD COLUMN feed_open INTEGER;              -- postings on the feed at the last sweep
ALTER TABLE net_companies ADD COLUMN feed_kept INTEGER;              -- of those, how many fit Ani's search
ALTER TABLE net_companies ADD COLUMN website TEXT;
ALTER TABLE net_companies ADD COLUMN about_enc TEXT;                 -- what they do, from their own site (encrypted)
ALTER TABLE net_companies ADD COLUMN about_checked_at INTEGER;
CREATE INDEX idx_netco_feed ON net_companies(feed_status, feed_swept_at);

ALTER TABLE jobs ADD COLUMN net_company_id INTEGER;
CREATE INDEX idx_jobs_netco ON jobs(net_company_id, status);
