-- T1.1 (D-119): the center's own contact details, shown to parents later. At most one row; none until
-- an admin saves the settings for the first time, so a restore never meets a row it did not bring.
-- The checks are a second line: the Worker validates both values fully before it writes.
CREATE TABLE center_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- International form: a plus sign and 8 to 15 digits.
  contact_phone TEXT CHECK (
    contact_phone IS NULL OR (
      length(contact_phone) BETWEEN 9 AND 16
      AND contact_phone GLOB '+[1-9]*'
      AND substr(contact_phone, 2) NOT GLOB '*[^0-9]*'
    )
  ),
  group_link TEXT CHECK (
    group_link IS NULL OR (length(group_link) <= 200 AND group_link GLOB 'https://?*')
  ),
  version INTEGER NOT NULL CHECK (version >= 1),
  updated_at INTEGER NOT NULL
) STRICT;
