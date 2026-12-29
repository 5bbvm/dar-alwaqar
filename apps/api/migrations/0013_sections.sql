-- T1.2 (D-119, D-128): the sections, their weekly schedules and their teachers.
CREATE TABLE sections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  gender TEXT NOT NULL CHECK (gender IN ('male', 'female')),
  group_link TEXT CHECK (
    group_link IS NULL OR (length(group_link) <= 200 AND group_link GLOB 'https://?*')
  ),
  status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  version INTEGER NOT NULL CHECK (version >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER,
  CHECK ((status = 'archived') = (archived_at IS NOT NULL))
) STRICT;

-- An archived section gives its name back.
CREATE UNIQUE INDEX sections_active_name ON sections (name) WHERE status = 'active';

-- One weekly slot over a range of days in the center's timezone (Asia/Amman): from `valid_from`, up to but
-- not including `valid_to`; NULL has no end. A slot that was in force is never rewritten, only ended, so a
-- past week always reads the same. Weekday 0 is Sunday. Minutes count from midnight.
CREATE TABLE section_schedule (
  id TEXT PRIMARY KEY,
  section_id TEXT NOT NULL REFERENCES sections (id) ON DELETE RESTRICT,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  starts_minute INTEGER NOT NULL CHECK (starts_minute BETWEEN 0 AND 1439),
  ends_minute INTEGER NOT NULL CHECK (ends_minute BETWEEN 1 AND 1440),
  -- IS, not =: date() of anything else is NULL, and a CHECK lets NULL through.
  valid_from TEXT NOT NULL CHECK (valid_from IS date(valid_from)),
  valid_to TEXT CHECK (valid_to IS date(valid_to)),
  CHECK (ends_minute > starts_minute),
  CHECK (valid_to IS NULL OR valid_to > valid_from)
) STRICT;

CREATE INDEX section_schedule_section ON section_schedule (section_id);

-- The second line: the Worker checks the slots and the section's version before it writes.
CREATE TRIGGER section_schedule_no_overlap_insert BEFORE INSERT ON section_schedule
WHEN EXISTS (
  SELECT 1 FROM section_schedule AS other
  WHERE other.section_id = NEW.section_id AND other.weekday = NEW.weekday
    AND other.starts_minute < NEW.ends_minute AND NEW.starts_minute < other.ends_minute
    AND (other.valid_to IS NULL OR other.valid_to > NEW.valid_from)
    AND (NEW.valid_to IS NULL OR NEW.valid_to > other.valid_from)
)
BEGIN
  SELECT RAISE(ABORT, 'section_schedule overlaps');
END;

CREATE TRIGGER section_schedule_no_overlap_update BEFORE UPDATE ON section_schedule
WHEN EXISTS (
  SELECT 1 FROM section_schedule AS other
  WHERE other.id <> OLD.id AND other.section_id = NEW.section_id AND other.weekday = NEW.weekday
    AND other.starts_minute < NEW.ends_minute AND NEW.starts_minute < other.ends_minute
    AND (other.valid_to IS NULL OR other.valid_to > NEW.valid_from)
    AND (NEW.valid_to IS NULL OR NEW.valid_to > other.valid_from)
)
BEGIN
  SELECT RAISE(ABORT, 'section_schedule overlaps');
END;

-- Who teaches a section now. A teacher's access is read from here only, so a row exists exactly while the
-- access does; the audit log keeps the history.
CREATE TABLE section_teachers (
  section_id TEXT NOT NULL REFERENCES sections (id) ON DELETE RESTRICT,
  teacher_id TEXT NOT NULL REFERENCES people (id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (section_id, teacher_id)
) STRICT;

-- A teacher's sections: their own pages, and the check before the teacher role is taken away.
CREATE INDEX section_teachers_teacher ON section_teachers (teacher_id);
