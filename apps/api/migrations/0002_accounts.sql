-- T0.5a (D-005, D-073, D-075): accounts, roles, sessions and the per-account login throttle.
-- Times are epoch milliseconds; IDs are 128-bit random lowercase hex.

CREATE TABLE accounts (
  person_id TEXT PRIMARY KEY REFERENCES people (id) ON DELETE RESTRICT,
  -- TEXT keeps leading zeros. A code is never reused (see retired_login_codes).
  login_code TEXT NOT NULL UNIQUE CHECK (length(login_code) = 8 AND login_code NOT GLOB '*[^0-9]*'),
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL CHECK (must_change_password IN (0, 1)),
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE account_roles (
  person_id TEXT NOT NULL REFERENCES accounts (person_id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'teacher', 'parent', 'student')),
  PRIMARY KEY (person_id, role)
) STRICT;

-- Codes of erased accounts, kept so a code is never issued twice. They link to no person.
CREATE TABLE retired_login_codes (
  code TEXT PRIMARY KEY CHECK (length(code) = 8 AND code NOT GLOB '*[^0-9]*')
) STRICT, WITHOUT ROWID;

-- The primary key is the SHA-256 of the session token: the token itself is never stored.
CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY CHECK (length(id_hash) = 64 AND id_hash NOT GLOB '*[^0-9a-f]*'),
  person_id TEXT NOT NULL REFERENCES accounts (person_id) ON DELETE CASCADE,
  active_role TEXT NOT NULL CHECK (active_role IN ('admin', 'teacher', 'parent', 'student')),
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  idle_expires_at INTEGER NOT NULL,
  absolute_expires_at INTEGER NOT NULL,
  reauth_at INTEGER
) STRICT;

CREATE INDEX sessions_person_id ON sessions (person_id);
CREATE INDEX sessions_absolute_expires_at ON sessions (absolute_expires_at);

-- Keyed by the HMAC of the login code, so the table holds no code. There is no hard-lock column:
-- login codes are printed on paper, and a hard lock would let anyone lock a child out (D-075).
CREATE TABLE login_throttle (
  code_hmac TEXT PRIMARY KEY CHECK (length(code_hmac) = 64 AND code_hmac NOT GLOB '*[^0-9a-f]*'),
  consecutive_failures INTEGER NOT NULL,
  delay_until INTEGER NOT NULL,
  window_started_at INTEGER NOT NULL,
  window_failures INTEGER NOT NULL,
  alerted_at INTEGER,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE INDEX login_throttle_updated_at ON login_throttle (updated_at);
