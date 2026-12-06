-- T0.5b (D-039, D-091): admin MFA. Times are epoch milliseconds; IDs are 128-bit random lowercase
-- hex. Person references go to people (id) ON DELETE RESTRICT; CASCADE is used only inside the mfa
-- module, from a staged factor to the pending row that staged it.

-- Expand only: NULL for every session that did not complete MFA. A session of an account holding the
-- admin role resolves only when this is set (the resolver), so the previous release keeps working.
ALTER TABLE sessions ADD COLUMN mfa_at INTEGER;

-- One row per person whose MFA exists or is being set up, with the per-account MFA throttle.
-- `awaiting_first_enrolment` is written only by the maintenance commands (bootstrap, break-glass):
-- no API path writes it, which a source scan proves.
CREATE TABLE mfa_state (
  person_id TEXT PRIMARY KEY REFERENCES people (id) ON DELETE RESTRICT,
  phase TEXT NOT NULL CHECK (phase IN ('active', 'recovering', 'awaiting_first_enrolment')),
  activated_at INTEGER,
  consecutive_failures INTEGER NOT NULL,
  delay_until INTEGER NOT NULL,
  window_started_at INTEGER NOT NULL,
  window_failures INTEGER NOT NULL,
  alerted_at INTEGER,
  updated_at INTEGER NOT NULL,
  -- Active MFA always has an activation time; the other phases may have none yet.
  CHECK (phase <> 'active' OR activated_at IS NOT NULL)
) STRICT;

-- "Password correct, second factor pending": not a session, never read by the session resolver.
-- The primary key is the SHA-256 of the `__Host-mfa` token: the token itself is never stored.
CREATE TABLE mfa_pending (
  id_hash TEXT PRIMARY KEY CHECK (length(id_hash) = 64 AND id_hash NOT GLOB '*[^0-9a-f]*'),
  person_id TEXT NOT NULL REFERENCES people (id) ON DELETE RESTRICT,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'enroll')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  -- The WebAuthn challenge, base64url of 32 bytes, single use.
  challenge TEXT CHECK (challenge IS NULL OR length(challenge) = 43),
  challenge_expires_at INTEGER,
  -- The request that is activating MFA from this row (the activation marker).
  activating_request TEXT,
  CHECK ((challenge IS NULL) = (challenge_expires_at IS NULL)),
  CHECK (expires_at > created_at),
  -- A challenge never outlives its step.
  CHECK (challenge_expires_at IS NULL OR challenge_expires_at <= expires_at)
) STRICT;

CREATE INDEX mfa_pending_person_id ON mfa_pending (person_id);
CREATE INDEX mfa_pending_expires_at ON mfa_pending (expires_at);

-- TOTP secrets, AES-256-GCM under MFA_TOTP_KEYS (base64). A row with `enrol_id_hash` set is staged by
-- that pending row and is deleted with it.
CREATE TABLE mfa_totp (
  id TEXT PRIMARY KEY CHECK (length(id) = 32 AND id NOT GLOB '*[^0-9a-f]*'),
  person_id TEXT NOT NULL REFERENCES people (id) ON DELETE RESTRICT,
  key_id TEXT NOT NULL,
  iv TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  -- The replay guard: a code is accepted only for a later time step. 0 means none yet.
  last_used_step INTEGER NOT NULL,
  last_used_request TEXT,
  created_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  enrol_id_hash TEXT REFERENCES mfa_pending (id_hash) ON DELETE CASCADE,
  CHECK (enrol_id_hash IS NOT NULL OR confirmed_at IS NOT NULL)
) STRICT;

-- At most one confirmed TOTP secret per person; staged rows do not count.
CREATE UNIQUE INDEX mfa_totp_person_id_confirmed ON mfa_totp (person_id) WHERE enrol_id_hash IS NULL;
CREATE INDEX mfa_totp_enrol_id_hash ON mfa_totp (enrol_id_hash);

-- Passkeys. No label or nickname: free text could name a person. User verification is required at
-- registration, so every credential is UV-initialised and that is not stored.
CREATE TABLE mfa_passkeys (
  id TEXT PRIMARY KEY CHECK (length(id) = 32 AND id NOT GLOB '*[^0-9a-f]*'),
  person_id TEXT NOT NULL REFERENCES people (id) ON DELETE RESTRICT,
  -- base64url; at most 1023 bytes decoded (WebAuthn L3 7.1 step 25).
  credential_id TEXT NOT NULL UNIQUE CHECK (length(credential_id) BETWEEN 1 AND 1364),
  -- The COSE public key, base64url.
  public_key TEXT NOT NULL,
  alg INTEGER NOT NULL CHECK (alg IN (-7, -257)),
  sign_count INTEGER NOT NULL CHECK (sign_count >= 0),
  transports TEXT CHECK (transports IS NULL OR json_valid(transports)),
  backup_eligible INTEGER NOT NULL CHECK (backup_eligible IN (0, 1)),
  backed_up INTEGER NOT NULL CHECK (backed_up IN (0, 1)),
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  last_used_request TEXT,
  enrol_id_hash TEXT REFERENCES mfa_pending (id_hash) ON DELETE CASCADE
) STRICT;

CREATE INDEX mfa_passkeys_person_id ON mfa_passkeys (person_id);
CREATE INDEX mfa_passkeys_enrol_id_hash ON mfa_passkeys (enrol_id_hash);

-- Recovery codes and the peer-reset enrolment code: HMAC-SHA-256 under MFA_RECOVERY_KEYS only, the
-- plaintext is never stored. Single use.
CREATE TABLE mfa_codes (
  id TEXT PRIMARY KEY CHECK (length(id) = 32 AND id NOT GLOB '*[^0-9a-f]*'),
  person_id TEXT NOT NULL REFERENCES people (id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('recovery', 'enrolment')),
  code_hmac TEXT NOT NULL CHECK (length(code_hmac) = 64 AND code_hmac NOT GLOB '*[^0-9a-f]*'),
  key_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  -- NULL for recovery codes; the enrolment code expires.
  expires_at INTEGER,
  used_at INTEGER,
  used_request TEXT,
  -- Recovery codes never expire; the enrolment code always does.
  CHECK ((kind = 'recovery') = (expires_at IS NULL))
) STRICT;

CREATE INDEX mfa_codes_person_id ON mfa_codes (person_id);

-- Module audit: the last notice each admin has seen, as an audit ID (IDs only increase).
CREATE TABLE audit_notice_marks (
  person_id TEXT PRIMARY KEY REFERENCES people (id) ON DELETE RESTRICT,
  seen_audit_id INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- The notices reader (a primary-key range per action) and the failure-pattern lookups.
CREATE INDEX audit_log_action_id ON audit_log (action, id);
CREATE INDEX audit_log_subject_id_action ON audit_log (subject_id, action);
