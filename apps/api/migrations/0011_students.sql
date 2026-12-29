-- T1.3a (D-119): who is a student. The name and gender are in `people`; a student has no account in the
-- first release (D-116). Later tables about a child refer to this one, so only a student can have them.
CREATE TABLE students (
  person_id TEXT PRIMARY KEY REFERENCES people (id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL
) STRICT;
