-- A synthetic account with no role, for the staging smoke suite: resetting its second factor must
-- answer 404 through the remote database's own guard (D-095, D-104 answer 22, D-106). The password hash
-- is not a hash, so no password matches it. Idempotent: each insert runs only when its row is missing.
INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
SELECT '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a01', 'حساب تجريبي', 'male', 'active', 1797465600000, 1797465600000
WHERE NOT EXISTS (SELECT 1 FROM people WHERE id = '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a01');

INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at)
SELECT '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a01', '00000001', 'unusable', 1, 'active', 1797465600000, 1797465600000
WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE person_id = '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a01');

INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
SELECT 1797465600000, NULL, 'account.created', 'person', '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a01',
  '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5af1', '{"roles":[],"mustChangePassword":true}'
WHERE NOT EXISTS (
  SELECT 1 FROM audit_log
  WHERE action = 'account.created' AND subject_id = '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a01'
);
