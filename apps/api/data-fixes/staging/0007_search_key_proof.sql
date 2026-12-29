-- Proves on the remote database that the computed column of migration 0010 can be added to a table that
-- has rows, and folds Arabic as it does locally (T1.3a, as D-095). It works on a table of its own and
-- drops it. If the result differs, the check fails with "malformed JSON", and the whole file should be
-- rolled back (0006 proves that): a table `search_key_proof` left behind would mean it was not.
CREATE TABLE search_key_proof (id INTEGER PRIMARY KEY, full_name TEXT) STRICT;

INSERT INTO search_key_proof (id, full_name) VALUES
  (1, char(1571) || char(1614) || char(1581) || char(1618) || char(1605) || char(1614) || char(1600) || char(1583)),
  (2, char(1570) || char(1573) || char(1649) || char(1609) || char(1577) || char(1648) || char(32) || char(65) || char(122)),
  (3, NULL);

ALTER TABLE search_key_proof ADD COLUMN search_key TEXT GENERATED ALWAYS AS (
  lower(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(full_name, char(1570), char(1575)), char(1571), char(1575)), char(1573), char(1575)), char(1649), char(1575)), char(1609), char(1610)), char(1577), char(1607)), char(1600), ''), char(1611), ''), char(1612), ''), char(1613), ''), char(1614), ''), char(1615), ''), char(1616), ''), char(1617), ''), char(1618), ''), char(1619), ''), char(1620), ''), char(1621), ''), char(1648), ''))
) VIRTUAL;

SELECT json(
  CASE
    WHEN (SELECT search_key FROM search_key_proof WHERE id = 1) = char(1575) || char(1581) || char(1605) || char(1583)
      AND (SELECT search_key FROM search_key_proof WHERE id = 2) = char(1575) || char(1575) || char(1575) || char(1610) || char(1607) || char(32) || char(97) || char(122)
      AND (SELECT search_key FROM search_key_proof WHERE id = 3) IS NULL
    THEN '{}'
    ELSE 'Refused: the computed column differs from the local one.'
  END
);

DROP TABLE search_key_proof;
