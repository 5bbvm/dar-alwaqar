-- T2.4 (D-119, D-137): a student's daily evaluation, and the next assignment. What a teacher writes is stored
-- only encrypted: AES-256-GCM under NOTES_KEYS, in base64, bound to its row.
CREATE TABLE evaluations (
  session_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  -- 1 is the best of four.
  memorization INTEGER CHECK (memorization BETWEEN 1 AND 4),
  tajweed INTEGER CHECK (tajweed BETWEEN 1 AND 4),
  behavior INTEGER CHECK (behavior BETWEEN 1 AND 4),
  note_key_id TEXT,
  note_iv TEXT,
  note_ciphertext TEXT,
  version INTEGER NOT NULL CHECK (version >= 1),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, student_id),
  FOREIGN KEY (session_id, student_id) REFERENCES attendance (session_id, student_id) ON DELETE RESTRICT,
  CHECK ((note_key_id IS NULL) = (note_iv IS NULL) AND (note_iv IS NULL) = (note_ciphertext IS NULL)),
  CHECK (coalesce(memorization, tajweed, behavior) IS NOT NULL OR note_ciphertext IS NOT NULL)
) STRICT;

CREATE INDEX evaluations_student ON evaluations (student_id, session_id);
-- What an older key still seals, found without reading the table.
CREATE INDEX evaluations_note_key ON evaluations (note_key_id) WHERE note_key_id IS NOT NULL;

CREATE TRIGGER evaluations_only_attended BEFORE INSERT ON evaluations
WHEN NOT EXISTS (
  SELECT 1 FROM attendance AS mark
  WHERE mark.session_id = NEW.session_id AND mark.student_id = NEW.student_id
    AND mark.status IN ('present', 'late')
)
BEGIN
  SELECT RAISE(ABORT, 'an evaluation needs a student who attended');
END;

CREATE TRIGGER evaluations_same_student BEFORE UPDATE ON evaluations
WHEN NEW.session_id <> OLD.session_id OR NEW.student_id <> OLD.student_id
BEGIN
  SELECT RAISE(ABORT, 'an evaluation keeps its student and session');
END;

-- The other side of the first trigger: the evaluation is removed before its student becomes absent.
CREATE TRIGGER attendance_keeps_evaluated BEFORE UPDATE OF status ON attendance
WHEN NEW.status IN ('absent', 'excused') AND EXISTS (
  SELECT 1 FROM evaluations
  WHERE session_id = NEW.session_id AND student_id = NEW.student_id
)
BEGIN
  SELECT RAISE(ABORT, 'a student with an evaluation attended');
END;

CREATE TABLE assignments (
  id TEXT PRIMARY KEY CHECK (length(id) = 32 AND id NOT GLOB '*[^0-9a-f]*'),
  student_id TEXT NOT NULL REFERENCES students (person_id) ON DELETE RESTRICT,
  key_id TEXT NOT NULL,
  iv TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  -- Set when a newer one took its place.
  replaced_at INTEGER
) STRICT;

CREATE UNIQUE INDEX assignments_current ON assignments (student_id) WHERE replaced_at IS NULL;
CREATE INDEX assignments_student ON assignments (student_id, created_at);
CREATE INDEX assignments_key ON assignments (key_id);
