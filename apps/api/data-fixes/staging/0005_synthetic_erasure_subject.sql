-- A synthetic person for the erasure drill (docs/operations/restore.md, session 1): erased, brought back
-- by a restore, and erased again. Not the smoke suite's member (0001), which must stay. The password
-- hash is not a hash, so no password matches it. Idempotent like 0001. Do not run it again after the
-- drill: the erased person stays in the ledger.
INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
SELECT '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a02', 'حساب تجريبي للمسح', 'male', 'active', 1797465600000, 1797465600000
WHERE NOT EXISTS (SELECT 1 FROM people WHERE id = '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a02');

INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at)
SELECT '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a02', '00000002', 'unusable', 1, 'active', 1797465600000, 1797465600000
WHERE EXISTS (SELECT 1 FROM people WHERE id = '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a02' AND status = 'active')
  AND NOT EXISTS (SELECT 1 FROM accounts WHERE person_id = '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a02');

INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
SELECT 1797465600000, NULL, 'account.created', 'person', '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a02',
  '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5af2', '{"roles":[],"mustChangePassword":true}'
WHERE NOT EXISTS (
  SELECT 1 FROM audit_log
  WHERE action = 'account.created' AND subject_id = '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a02'
);
