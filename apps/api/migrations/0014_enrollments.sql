-- T1.4 (D-119, D-129): which section a student is in, and was in.
-- Days are in the center's timezone (Asia/Amman): from `starts_on`, up to but not including `ends_on`; NULL
-- is still open. A row that ended is never changed again. `ends_on` = `starts_on` covers no day: that is how
-- a mistake made on the same day is closed.
CREATE TABLE enrollments (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (person_id) ON DELETE RESTRICT,
  section_id TEXT NOT NULL REFERENCES sections (id) ON DELETE RESTRICT,
  -- IS, not =: date() of anything else is NULL, and a CHECK lets NULL through.
  starts_on TEXT NOT NULL CHECK (starts_on IS date(starts_on)),
  ends_on TEXT CHECK (ends_on IS date(ends_on)),
  created_at INTEGER NOT NULL,
  ended_at INTEGER,
  CHECK (ends_on IS NULL OR ends_on >= starts_on),
  CHECK ((ends_on IS NULL) = (ended_at IS NULL))
) STRICT;

-- One open enrolment per student, also when two admins save at once.
CREATE UNIQUE INDEX enrollments_open ON enrollments (student_id) WHERE ends_on IS NULL;
CREATE INDEX enrollments_student ON enrollments (student_id);
CREATE INDEX enrollments_section ON enrollments (section_id);

-- The second line: the Worker checks the days inside the batch that writes them. So each day gives a
-- student one section or none.
CREATE TRIGGER enrollments_no_overlap_insert BEFORE INSERT ON enrollments
WHEN (NEW.ends_on IS NULL OR NEW.ends_on > NEW.starts_on) AND EXISTS (
  SELECT 1 FROM enrollments AS other
  WHERE other.student_id = NEW.student_id
    AND (other.ends_on IS NULL OR other.ends_on > other.starts_on)
    AND (other.ends_on IS NULL OR other.ends_on > NEW.starts_on)
    AND (NEW.ends_on IS NULL OR NEW.ends_on > other.starts_on)
)
BEGIN
  SELECT RAISE(ABORT, 'enrollments overlap');
END;

-- An enrolment is only ever ended: the student, the section and the first day stay, and so does an end.
CREATE TRIGGER enrollments_only_end BEFORE UPDATE ON enrollments
WHEN OLD.ends_on IS NOT NULL OR NEW.ends_on IS NULL OR NEW.id <> OLD.id
  OR NEW.student_id <> OLD.student_id OR NEW.section_id <> OLD.section_id
  OR NEW.starts_on <> OLD.starts_on OR NEW.created_at <> OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'enrollments are only ended');
END;
