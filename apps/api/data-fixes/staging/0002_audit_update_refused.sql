-- MUST FAIL with "audit_log is append-only" (D-093, D-106): proves the trigger on the remote database.
-- Run 0001 first. It targets only the synthetic member's entry and would change nothing even without
-- the trigger. A green run, or any other error, means stop and report.
UPDATE audit_log SET details = details
WHERE action = 'account.created' AND subject_id = '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a01';
