-- T0.6 (D-087): the append-only audit trail. Every entry commits in the same batch as the change it
-- records. IDs, enums and timestamps only: `details` never holds free text (enforced by zod per
-- action in modules/audit, and capped here). No foreign keys, so erasing or deleting a person never
-- touches this table (D-070). `action` and `subject_type` have no CHECK on purpose: SQLite cannot
-- alter a CHECK, so a new action would force rebuilding an append-only table.
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at INTEGER NOT NULL,
  -- NULL for the system and for maintenance commands.
  actor_id TEXT CHECK (
    actor_id IS NULL OR (length(actor_id) = 32 AND actor_id NOT GLOB '*[^0-9a-f]*')
  ),
  action TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  details TEXT NOT NULL CHECK (json_valid(details) AND length(details) <= 1024)
) STRICT;

CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

-- Provisional (T3, pending maintainer approval): INSERT OR REPLACE with an existing id deletes the
-- old row without firing a DELETE trigger (SQLite runs those only with recursive_triggers), so it
-- would rewrite history. This aborts any insert whose id already exists.
CREATE TRIGGER audit_log_no_replace BEFORE INSERT ON audit_log
WHEN EXISTS (SELECT 1 FROM audit_log WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;
