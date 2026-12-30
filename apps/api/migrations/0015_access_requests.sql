-- T2.0b (D-131): the access to take away again after a restore, one row per change. The account holder's
-- command writes the whole list in one statement, and the Worker carries it out only while the service is
-- closed. Opaque IDs only; a row is deleted 24 hours after it finishes.
-- The IDs have no foreign key: a request may name someone a restored copy has never heard of.
-- `action`, `role` and `state` have no CHECK on their values on purpose, as in 0004: SQLite cannot alter a
-- CHECK. The Worker validates every row it reads and refuses one it does not know.
CREATE TABLE access_requests (
  id TEXT PRIMARY KEY CHECK (length(id) = 32 AND id NOT GLOB '*[^0-9a-f]*'),
  action TEXT NOT NULL,
  person_id TEXT NOT NULL CHECK (length(person_id) = 32 AND person_id NOT GLOB '*[^0-9a-f]*'),
  -- The student of a parent's link, or the section of a teacher.
  other_id TEXT CHECK (
    other_id IS NULL OR (length(other_id) = 32 AND other_id NOT GLOB '*[^0-9a-f]*')
  ),
  role TEXT,
  state TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  finished_at INTEGER
) STRICT;
