-- 0007: login-attempt throttling (2026-12-06).
-- Login needs only name + birth date and the admin page only the admin
-- password, both with unlimited instant attempts — a script could
-- brute-force a victim's DOB (wrong DOB answers name_taken, right DOB
-- answers ok + a fresh token) or the admin password. Failed attempts
-- now cost ~2s and 5 failures lock the key for 15 minutes.
-- Keys: `dob:<nameKey>` for wrong-DOB attempts on an existing name,
-- `admin:global` for wrong admin-password attempts. A locked key
-- rejects without checking the supplied value. A successful attempt
-- clears the row. Safe to re-run (IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  updated_at INTEGER NOT NULL
);
