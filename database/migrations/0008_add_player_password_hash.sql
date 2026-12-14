-- 0008: login password hash (2026-12-06).
-- Login gains a password (user-set 2026-12-06): name + birth date +
-- password. Passwords are stored ONLY as salted scrypt hashes, never
-- plaintext, never returned by any API. NULL = an account created
-- before passwords shipped: its next login asks for a one-time
-- password setup (the hash is set then). Safe to re-run: the column
-- is added once; a second run fails harmlessly on "duplicate column"
-- (SQLite has no ADD COLUMN IF NOT EXISTS) — only run it once.
ALTER TABLE players ADD COLUMN password_hash TEXT;
