-- T3.1 (D-119, D-139): the parents' inbox. A notice says that something is new about one child in one session: IDs
-- and times only, and the words are made when it is read. It is about a status, and it exists only while the parent
-- is linked to the child: whoever removes either of them removes the notice, also an older version of the Worker.
CREATE TABLE notifications (
  id TEXT PRIMARY KEY CHECK (length(id) = 32 AND id NOT GLOB '*[^0-9a-f]*'),
  person_id TEXT NOT NULL,
  -- The status, `corrected_` and the new status, or `evaluation`. The Worker checks it.
  kind TEXT NOT NULL,
  student_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  -- The notices of this kind for this parent, child and session, from 1.
  revision INTEGER NOT NULL CHECK (revision >= 1),
  created_at INTEGER NOT NULL,
  -- Nobody sees it before.
  deliver_at INTEGER NOT NULL CHECK (deliver_at >= created_at),
  seen_at INTEGER,
  UNIQUE (session_id, student_id, person_id, kind, revision),
  FOREIGN KEY (student_id, person_id) REFERENCES guardianships (student_id, guardian_id) ON DELETE CASCADE,
  FOREIGN KEY (session_id, student_id) REFERENCES attendance (session_id, student_id) ON DELETE CASCADE
) STRICT;

-- One parent's inbox, the newest first.
CREATE INDEX notifications_person ON notifications (person_id, deliver_at, id);
-- Unlinking, and the erasure of a child.
CREATE INDEX notifications_link ON notifications (student_id, person_id);
-- The cleanup after six months.
CREATE INDEX notifications_created ON notifications (created_at);
