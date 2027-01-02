-- T3.2 (D-119, D-143): which phones get a push, and the pushes that wait. A push has no content, so nothing here
-- says what it is about. An address is a secret: whoever has it, with our key, can reach that phone.
CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY CHECK (length(id) = 32 AND id NOT GLOB '*[^0-9a-f]*'),
  person_id TEXT NOT NULL REFERENCES accounts (person_id) ON DELETE CASCADE,
  -- The Worker checks the host, here and before every send.
  endpoint TEXT NOT NULL UNIQUE CHECK (length(endpoint) <= 1024 AND substr(endpoint, 1, 8) = 'https://'),
  -- The key pair the phone's browser tied the address to.
  vapid_key_id TEXT NOT NULL,
  -- Renewed each time the app opens on that phone.
  registered_at INTEGER NOT NULL,
  last_sent_at INTEGER,
  -- Failures in a row, and when it may be tried again.
  failures INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),
  blocked_until INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE INDEX push_subscriptions_person ON push_subscriptions (person_id, registered_at);

-- One row per phone and time. Everything due for a phone goes as one push. One that is added while another is on
-- its way is a row of its own, so it is never lost.
CREATE TABLE push_outbox (
  subscription_id TEXT NOT NULL REFERENCES push_subscriptions (id) ON DELETE CASCADE,
  not_before INTEGER NOT NULL,
  -- The run that is sending it, and until when that run may take.
  claim TEXT,
  claimed_until INTEGER,
  PRIMARY KEY (subscription_id, not_before),
  CHECK ((claim IS NULL) = (claimed_until IS NULL))
) STRICT, WITHOUT ROWID;

CREATE INDEX push_outbox_due ON push_outbox (not_before);

-- A new password, whoever set it, and a disabled account end the pushes of every phone of that person. In the
-- database, so that no way of doing it can forget. The app registers the phone again after the next sign-in.
CREATE TRIGGER push_subscriptions_end
AFTER UPDATE OF password_hash, status ON accounts
WHEN NEW.password_hash <> OLD.password_hash OR NEW.status <> 'active'
BEGIN
  DELETE FROM push_subscriptions WHERE person_id = NEW.person_id;
END;
