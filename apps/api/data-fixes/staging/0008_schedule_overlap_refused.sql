-- MUST FAIL with "section_schedule overlaps" (D-128): proves the trigger on the remote database, and leaves
-- nothing behind. A green run, or any other error, means stop and report.
INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
VALUES ('5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a08', 'Synthetic overlap proof', 'male', 'active', 1, 1, 1);
INSERT INTO section_schedule (id, section_id, weekday, starts_minute, ends_minute, valid_from, valid_to)
VALUES ('5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a09', '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a08', 0, 960, 1050, '2027-01-01', NULL);
INSERT INTO section_schedule (id, section_id, weekday, starts_minute, ends_minute, valid_from, valid_to)
VALUES ('5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a10', '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a08', 0, 1000, 1100, '2027-02-01', NULL);
