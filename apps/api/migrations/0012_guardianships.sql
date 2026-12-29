-- T1.3b (D-119, D-126): who is whose parent. A parent's access to a child is read from here only, so a row
-- exists exactly while the access does; the audit log keeps the history. The guardian is a person with an
-- active account and the parent role when the link is written, which the write itself checks.
CREATE TABLE guardianships (
  student_id TEXT NOT NULL REFERENCES students (person_id) ON DELETE RESTRICT,
  guardian_id TEXT NOT NULL REFERENCES people (id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (student_id, guardian_id),
  CHECK (student_id <> guardian_id)
) STRICT;

-- A parent's children: the parent's own pages, and the check before the parent role is taken away.
CREATE INDEX guardianships_guardian ON guardianships (guardian_id);
