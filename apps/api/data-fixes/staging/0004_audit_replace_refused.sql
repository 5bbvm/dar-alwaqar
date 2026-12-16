-- MUST FAIL with "audit_log is append-only" (D-093, D-106): proves the trigger on the remote database.
-- Run 0001 first. It would rewrite only the synthetic member's entry, with the same content. A green
-- run, or any other error, means stop and report.
INSERT OR REPLACE INTO audit_log
SELECT * FROM audit_log
WHERE action = 'account.created' AND subject_id = '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a01';
