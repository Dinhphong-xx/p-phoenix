-- P-Phoenix — database schema for Turso (libSQL / SQLite)
-- Final state of the Drizzle migrations in ../drizzle/ (0001 created a
-- throwaway `entries` table, 0002 replaced it with `players`).
-- Run this once against the new Turso database to create the tables,
-- then run players-seed.sql to restore the current player data.
--
-- One row per registered player:
--   name        display name as typed at login
--   name_key    normalized uniqueness key (lowercase, spaces collapsed,
--               diacritics stripped — see nameKeyOf in server/src/actions.ts)
--   birth_*     birth date (day / month / year) — same name + same birth
--               date re-enters that player's own profile
--   zodiac      zodiac key derived from birth day + month at registration
--   best        best score (only ever rises)
--   coins       coin balance
--   spent       lifetime coins spent on characters/chests (monotonic;
--               migration 0004 — syncProgress uses it to tell a genuine
--               purchase apart from a stale device snapshot)
--   unlocked    JSON array of unlocked character indices, e.g. "[0,1,2]"
--   selected    currently selected character index
--   created_at / updated_at  epoch milliseconds

CREATE TABLE players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  birth_day INTEGER NOT NULL,
  birth_month INTEGER NOT NULL,
  birth_year INTEGER NOT NULL,
  zodiac TEXT NOT NULL,
  best INTEGER NOT NULL DEFAULT 0,
  coins INTEGER NOT NULL DEFAULT 0,
  spent INTEGER NOT NULL DEFAULT 0,
  cheater INTEGER NOT NULL DEFAULT 0,
  session_token TEXT,
  password_hash TEXT,
  unlocked TEXT NOT NULL DEFAULT '[0,1,2,100,193,194]',
  selected INTEGER NOT NULL DEFAULT 0,
  maps TEXT NOT NULL DEFAULT '["vn"]',
  map TEXT NOT NULL DEFAULT 'vn',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX players_name_key_idx ON players (name_key);

-- Login-attempt throttling (migration 0007, 2026-12-06):
--   key          `dob:<nameKey>` or `admin:global`
--   attempts     failed attempts since the last success
--   locked_until ms epoch until which the key is locked (NULL = not locked)
--   updated_at   epoch milliseconds
CREATE TABLE login_attempts (
  key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  updated_at INTEGER NOT NULL
);
