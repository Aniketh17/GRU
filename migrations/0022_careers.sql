-- R7f: where each Network company hires. careers_url = its careers page; ats may now also name a system GRU cannot read
-- (feed_status 'elsewhere', e.g. Workday or PageUp). Companies with no feed found by name get their careers page checked.
ALTER TABLE net_companies ADD COLUMN careers_url TEXT;
UPDATE net_companies SET feed_status = 'discover' WHERE feed_status = 'none';
