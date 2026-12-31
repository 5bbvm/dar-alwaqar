-- T2.1 (D-119, D-132): the days without classes, and what is known about one class session.
-- Days are in the center's timezone (Asia/Amman). Both days of a closure belong to it.
CREATE TABLE center_closures (
  id TEXT PRIMARY KEY,
  -- IS, not =: date() of anything else is NULL, and a CHECK lets NULL through.
  starts_on TEXT NOT NULL CHECK (starts_on IS date(starts_on)),
  ends_on TEXT NOT NULL CHECK (ends_on IS date(ends_on)),
  -- Why the center is closed. No person's name: the form says so.
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  created_at INTEGER NOT NULL,
  CHECK (ends_on >= starts_on)
) STRICT;

-- The second line: the Worker checks the days inside the batch that writes them.
CREATE TRIGGER center_closures_no_overlap BEFORE INSERT ON center_closures
WHEN EXISTS (
  SELECT 1 FROM center_closures AS other
  WHERE other.starts_on <= NEW.ends_on AND other.ends_on >= NEW.starts_on
)
BEGIN
  SELECT RAISE(ABORT, 'center_closures overlap');
END;

CREATE TRIGGER center_closures_never_change BEFORE UPDATE ON center_closures
BEGIN
  SELECT RAISE(ABORT, 'center_closures never change');
END;

-- `sessions` is the sign-in table. A class session needs no row: it follows from the section's schedule and
-- the closures. A row is written when a session is cancelled, added, or its attendance is submitted. It keeps
-- the hours, so a later schedule never changes the past.
CREATE TABLE class_sessions (
  id TEXT PRIMARY KEY,
  section_id TEXT NOT NULL REFERENCES sections (id) ON DELETE RESTRICT,
  held_on TEXT NOT NULL CHECK (held_on IS date(held_on)),
  starts_minute INTEGER NOT NULL CHECK (starts_minute BETWEEN 0 AND 1439),
  ends_minute INTEGER NOT NULL CHECK (ends_minute BETWEEN 1 AND 1440),
  kind TEXT NOT NULL CHECK (kind IN ('scheduled', 'extra')),
  status TEXT NOT NULL CHECK (status IN ('open', 'submitted', 'cancelled')),
  submitted_at INTEGER,
  version INTEGER NOT NULL CHECK (version >= 1),
  created_at INTEGER NOT NULL,
  CHECK (ends_minute > starts_minute),
  CHECK ((status = 'submitted') = (submitted_at IS NOT NULL)),
  UNIQUE (section_id, held_on, starts_minute)
) STRICT;

CREATE INDEX class_sessions_day ON class_sessions (held_on);

CREATE TRIGGER class_sessions_same_session BEFORE UPDATE ON class_sessions
WHEN NEW.id <> OLD.id OR NEW.section_id <> OLD.section_id OR NEW.held_on <> OLD.held_on
  OR NEW.starts_minute <> OLD.starts_minute OR NEW.kind <> OLD.kind OR NEW.created_at <> OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'class_sessions keep their session');
END;

CREATE TRIGGER class_sessions_keep_attendance BEFORE UPDATE ON class_sessions
WHEN OLD.status = 'submitted' AND NEW.status = 'cancelled'
BEGIN
  SELECT RAISE(ABORT, 'class_sessions with attendance are not cancelled');
END;
