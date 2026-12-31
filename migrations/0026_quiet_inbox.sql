-- Only mail that needs Ani waits in the inbox (D-081). Job-board mail GRU read and found nothing in is filed: kept 30 days, listed
-- under "Done for you", and can be moved back. Nothing is deleted here.
UPDATE emails_seen SET disposition = 'filed'
WHERE disposition = 'candidate' AND ignored = 0 AND user_class IS NULL AND body_checked = 1 AND app_id IS NULL
  AND (from_domain IN ('linkedin.com','indeed.com','seek.co.nz','seek.com.au','seek.com','trademe.co.nz','glassdoor.com')
    OR from_domain LIKE '%.linkedin.com' OR from_domain LIKE '%.indeed.com' OR from_domain LIKE '%.seek.co.nz' OR from_domain LIKE '%.seek.com.au'
    OR from_domain LIKE '%.seek.com' OR from_domain LIKE '%.trademe.co.nz' OR from_domain LIKE '%.glassdoor.com');

-- Read the last 5 days of job alerts again: links behind a tracking address (Seek, Indeed, Trade Me) are now understood,
-- and a recruiter's InMail among the filed LinkedIn mail goes back to Ani.
UPDATE emails_seen SET body_checked = 0
WHERE internal_date >= CAST(strftime('%s', 'now') AS INTEGER) - 5 * 86400 AND ignored = 0 AND user_class IS NULL AND disposition IN ('alert','filed')
  AND ((from_domain LIKE '%linkedin.com' AND disposition = 'filed') OR from_domain LIKE '%seek.co%' OR from_domain LIKE '%indeed.com' OR from_domain LIKE '%trademe.co.nz')
  AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.source_gmail_id = emails_seen.gmail_id);
