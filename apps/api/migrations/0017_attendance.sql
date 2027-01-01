-- T2.2 (D-119, D-134): one status per student and class session. Every student of the section on that day gets
-- a row when the session is submitted, those who were present too. IDs, a status and a time only.
CREATE TABLE attendance (
  session_id TEXT NOT NULL REFERENCES class_sessions (id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES students (person_id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent', 'excused')),
  version INTEGER NOT NULL CHECK (version >= 1),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, student_id)
) STRICT;

-- A student's history, and the last day they were marked.
CREATE INDEX attendance_student ON attendance (student_id, session_id);

-- The second line: the Worker compares the whole list inside the batch that writes it.
CREATE TRIGGER attendance_only_enrolled BEFORE INSERT ON attendance
WHEN NOT EXISTS (
  SELECT 1 FROM class_sessions AS held
  JOIN enrollments AS stay ON stay.section_id = held.section_id
  WHERE held.id = NEW.session_id AND held.status <> 'cancelled'
    AND stay.student_id = NEW.student_id
    AND stay.starts_on <= held.held_on
    AND (stay.ends_on IS NULL OR stay.ends_on > held.held_on)
)
BEGIN
  SELECT RAISE(ABORT, 'attendance needs an enrolment on that day');
END;

CREATE TRIGGER attendance_same_student BEFORE UPDATE ON attendance
WHEN NEW.session_id <> OLD.session_id OR NEW.student_id <> OLD.student_id
BEGIN
  SELECT RAISE(ABORT, 'attendance keeps its student and session');
END;
