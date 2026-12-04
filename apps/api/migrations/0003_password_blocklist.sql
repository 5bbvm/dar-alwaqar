-- T0.5a (D-076): the offline breached-password list. The key is the first 16 hex characters of the
-- SHA-256 of the lower-cased, NFKC-normalised password. Created empty: the data arrives in a later,
-- generated migration (apps/api/scripts/blocklist.ts) once the source is approved.
CREATE TABLE password_blocklist (
  hash TEXT PRIMARY KEY CHECK (length(hash) = 16 AND hash NOT GLOB '*[^0-9a-f]*')
) STRICT, WITHOUT ROWID;
