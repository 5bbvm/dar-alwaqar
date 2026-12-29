-- T1.3a (D-119): managing people and accounts.

-- The version an admin's edit was made from; an older one is refused (D-120).
ALTER TABLE people ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1);

-- The name as it is searched: alef with a madda, a hamza or a wasla as plain alef, alef maqsura as ya, ta
-- marbuta as ha, without tatweel, the diacritics U+064B to U+0655 and the small alef U+0670, and with
-- Latin letters in lower case. Computed from the name and never stored, so the name exists once and
-- erasing it empties this too. `people/model.ts` folds what an admin types in the same way.
ALTER TABLE people ADD COLUMN search_key TEXT GENERATED ALWAYS AS (
  lower(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(full_name, char(1570), char(1575)), char(1571), char(1575)), char(1573), char(1575)), char(1649), char(1575)), char(1609), char(1610)), char(1577), char(1607)), char(1600), ''), char(1611), ''), char(1612), ''), char(1613), ''), char(1614), ''), char(1615), ''), char(1616), ''), char(1617), ''), char(1618), ''), char(1619), ''), char(1620), ''), char(1621), ''), char(1648), ''))
) VIRTUAL;

-- When a temporary password stops opening the account. It counts only while the password change is
-- still owed; empty for accounts made by the maintenance commands.
ALTER TABLE accounts ADD COLUMN temporary_password_expires_at INTEGER;
ALTER TABLE accounts ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1);

-- Who holds a role: the admins at each notice, and later every list (D-103).
CREATE INDEX account_roles_role ON account_roles (role);
