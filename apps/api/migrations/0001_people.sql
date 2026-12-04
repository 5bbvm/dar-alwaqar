-- T0.5a (D-069, D-070): the one copy of a person's name and gender. Every other table refers to a
-- person by this ID only, so erasure has a single place to anonymise.
CREATE TABLE people (
  id TEXT PRIMARY KEY CHECK (length(id) = 32 AND id NOT GLOB '*[^0-9a-f]*'),
  full_name TEXT,
  gender TEXT CHECK (gender IN ('male', 'female')),
  status TEXT NOT NULL CHECK (status IN ('active', 'anonymised', 'deleted')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  erased_at INTEGER,
  CHECK (
    (status = 'active' AND full_name IS NOT NULL AND gender IS NOT NULL)
    OR (status <> 'active' AND full_name IS NULL AND gender IS NULL AND erased_at IS NOT NULL)
  )
) STRICT;
