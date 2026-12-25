-- Proves that a data fix that fails leaves nothing behind on the remote database (docs/operations/
-- restore.md, session 1). The first statement MUST fail with "malformed JSON". The second carries no
-- condition: if the login code 00000006 is in retired_login_codes afterwards, a failed fix can be
-- half applied, and every reviewed fix must say so. The code belongs to nobody, so it is harmless.
SELECT json('Refused: this statement fails on purpose.');

INSERT INTO retired_login_codes (code) VALUES ('00000006');
