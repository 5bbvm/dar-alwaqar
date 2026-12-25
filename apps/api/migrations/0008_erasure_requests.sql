-- T0.8d (D-107): what the account holder's commands ask the Worker to do about erasures: erase one
-- person, or compare the database with the erasure ledger after a restore and repeat what it lost.
-- Opaque IDs, counts and times only. A row is deleted 24 hours after it finishes.
-- `person_id` has no foreign key: a request may name someone a restored copy has never heard of.
-- `kind`, `mode`, `state` and `outcome` have no CHECK on their values on purpose, as in 0004: SQLite
-- cannot alter a CHECK. The Worker validates every row it reads and refuses one it does not know.
CREATE TABLE erasure_requests (
  id TEXT PRIMARY KEY CHECK (length(id) = 32 AND id NOT GLOB '*[^0-9a-f]*'),
  kind TEXT NOT NULL,
  person_id TEXT CHECK (
    person_id IS NULL OR (length(person_id) = 32 AND person_id NOT GLOB '*[^0-9a-f]*')
  ),
  mode TEXT,
  -- What the operator confirmed with a typed phrase of its own.
  allow_no_admin INTEGER NOT NULL DEFAULT 0 CHECK (allow_no_admin IN (0, 1)),
  allow_empty_ledger INTEGER NOT NULL DEFAULT 0 CHECK (allow_empty_ledger IN (0, 1)),
  -- How many people the operator typed that the reconciliation erases.
  expected_count INTEGER CHECK (expected_count IS NULL OR expected_count >= 0),
  -- How many erasures the operator accepted as missing from the ledger.
  expected_missing INTEGER NOT NULL DEFAULT 0 CHECK (expected_missing >= 0),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
  state TEXT NOT NULL,
  claimed_at INTEGER,
  -- Claims in a row that ended without a result.
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  -- It passed its checks and began to erase. Until then it expires at `expires_at`.
  started_at INTEGER,
  -- The start, or the last person erased since: work without progress for an hour is given up, so a
  -- request that a restore brought back does not go on.
  progress_at INTEGER,
  outcome TEXT,
  ledger_entries INTEGER,
  to_erase INTEGER,
  missing INTEGER,
  unknown INTEGER,
  weaker INTEGER,
  no_admin_left INTEGER,
  erased INTEGER NOT NULL DEFAULT 0,
  finished_at INTEGER
) STRICT;
