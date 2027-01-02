-- The sign-in reset after a restore (T0.8c, D-104 answer 4, D-110; maintainer's answer F). A restored
-- database holds sessions, sign-in steps and second factors from before the restore point: a stolen
-- session or a factor removed since would work again. This ends every session and step, and removes
-- every second factor and code, which is the state an export restore leaves (those tables are not in a
-- backup), and writes one `mfa.cleared_after_restore` entry per admin, which every admin is shown. Admins then sign in with their password only to answer 403, until one is reset face to face
-- with `break-glass:mfa` and resets the others (docs/operations/restore.md).
--
-- It is under closed/, so data.yml runs it only while the checkout says closed. It also runs only after a
-- restore's erasure preview or reconciliation finished in the last 6 hours, which the Worker carries out
-- only while the service is closed: otherwise the first statement fails with "malformed JSON" and
-- nothing changes. Every statement carries the same condition, in case the file is not applied as one
-- transaction. While the service stays closed nobody can sign in to set up a factor, so a second run
-- deletes and writes nothing. Run it once (docs/operations/restore.md).

SELECT json(
  CASE
    WHEN EXISTS (
      SELECT 1 FROM erasure_requests
      WHERE kind IN ('preview', 'reconcile') AND state = 'done'
        AND finished_at > CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 6 * 60 * 60 * 1000
    ) THEN '{}'
    ELSE 'Refused: no erasure preview or reconciliation finished in the last 6 hours.'
  END
);

-- One entry per admin, which every admin sees in the notices. Written once per restore: not again for
-- an admin who already has one since the newest finished preview or reconciliation.
INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
SELECT CAST(strftime('%s', 'now') AS INTEGER) * 1000, NULL, 'mfa.cleared_after_restore', 'person',
  roles.person_id, lower(hex(randomblob(16))), '{"origin":"data-fix"}'
FROM account_roles AS roles
WHERE roles.role = 'admin'
  AND EXISTS (
    SELECT 1 FROM erasure_requests
    WHERE kind IN ('preview', 'reconcile') AND state = 'done'
      AND finished_at > CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 6 * 60 * 60 * 1000
  )
  AND NOT EXISTS (
    SELECT 1 FROM audit_log AS entry
    WHERE entry.action = 'mfa.cleared_after_restore' AND entry.subject_id = roles.person_id
      AND entry.occurred_at >= (
        SELECT MAX(finished_at) FROM erasure_requests
        WHERE kind IN ('preview', 'reconcile') AND state = 'done'
      )
  );

DELETE FROM sessions WHERE EXISTS (
  SELECT 1 FROM erasure_requests
  WHERE kind IN ('preview', 'reconcile') AND state = 'done'
    AND finished_at > CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 6 * 60 * 60 * 1000
);

DELETE FROM mfa_codes WHERE EXISTS (
  SELECT 1 FROM erasure_requests
  WHERE kind IN ('preview', 'reconcile') AND state = 'done'
    AND finished_at > CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 6 * 60 * 60 * 1000
);

DELETE FROM mfa_passkeys WHERE EXISTS (
  SELECT 1 FROM erasure_requests
  WHERE kind IN ('preview', 'reconcile') AND state = 'done'
    AND finished_at > CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 6 * 60 * 60 * 1000
);

DELETE FROM mfa_totp WHERE EXISTS (
  SELECT 1 FROM erasure_requests
  WHERE kind IN ('preview', 'reconcile') AND state = 'done'
    AND finished_at > CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 6 * 60 * 60 * 1000
);

DELETE FROM mfa_pending WHERE EXISTS (
  SELECT 1 FROM erasure_requests
  WHERE kind IN ('preview', 'reconcile') AND state = 'done'
    AND finished_at > CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 6 * 60 * 60 * 1000
);

DELETE FROM mfa_state WHERE EXISTS (
  SELECT 1 FROM erasure_requests
  WHERE kind IN ('preview', 'reconcile') AND state = 'done'
    AND finished_at > CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 6 * 60 * 60 * 1000
);

-- The phones too: a restored copy has addresses from before a sign-out or a new password. What waits goes with them.
DELETE FROM push_subscriptions WHERE EXISTS (
  SELECT 1 FROM erasure_requests
  WHERE kind IN ('preview', 'reconcile') AND state = 'done'
    AND finished_at > CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 6 * 60 * 60 * 1000
);
