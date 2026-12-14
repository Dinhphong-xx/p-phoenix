// Drizzle schema for P-Phoenix (fullstack edition).
//
// One row per registered player. The display name is unique across the whole
// web (enforced through `nameKey`, a normalized form of the name); the same
// person re-enters their own profile by giving the exact same name AND the
// exact same birth date. Coins, unlocked characters and the selected
// character belong to the profile so they follow the player across devices.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const players = sqliteTable("players", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  nameKey: text("name_key").notNull().unique(),
  birthDay: integer("birth_day").notNull(),
  birthMonth: integer("birth_month").notNull(),
  birthYear: integer("birth_year").notNull(),
  zodiac: text("zodiac").notNull(),
  best: integer("best").notNull().default(0),
  coins: integer("coins").notNull().default(0),
  // Lifetime coins the player has spent on characters/chests (monotonic).
  // syncProgress uses it to tell a genuine purchase (coins legitimately
  // lower, spent higher) apart from a stale device snapshot (coins lower,
  // spent not higher) that must never drag the stored balance down.
  spent: integer("spent").notNull().default(0),
  // JSON array of unlocked character indices, e.g. "[0,1,2]".
  unlocked: text("unlocked").notNull().default("[0,1,2,100,193,194]"),
  selected: integer("selected").notNull().default(0),
  // JSON array of owned map ids, e.g. '["vn","usa"]'. Every player starts
  // with only the free default Vietnam map ("vn"); more maps are bought
  // with coins in the shop or granted from the admin page.
  maps: text("maps").notNull().default('["vn"]'),
  // The map the player currently plays on (must be one of `maps`).
  map: text("map").notNull().default("vn"),
  // Cheater flag (2026-12-05): set automatically when the anti-cheat
  // catches a forged sync. A flagged account always sees a red
  // "cheating account" mark in its own game; nobody else ever sees it.
  cheater: integer("cheater").notNull().default(0),
  // Per-account session token (2026-12-06): a random UUID issued fresh
  // at every login, required on every mutating call (syncProgress,
  // buyMap, selectMap). NULL until the account's first login after
  // tokens shipped; a NULL stored token never accepts a sync.
  sessionToken: text("session_token"),
  // Login password (2026-12-06): salted scrypt hash of the player's
  // login password, NEVER the plaintext. NULL = an account created
  // before passwords shipped: its next login asks for a one-time
  // password setup instead of checking one.
  passwordHash: text("password_hash"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Login-attempt throttling (2026-12-06): login needs only name + birth
// date and the admin page only the admin password, both with unlimited
// instant attempts — a script could brute-force a victim's DOB (wrong
// DOB answers name_taken, right DOB answers ok + a fresh token) or the
// admin password. One row per throttled key: `dob:<nameKey>` for
// wrong-DOB attempts on an existing name, `admin:global` for wrong
// admin-password attempts. 5 failures lock the key for 15 minutes;
// a successful attempt clears the row.
export const loginAttempts = sqliteTable("login_attempts", {
  key: text("key").primaryKey(),
  attempts: integer("attempts").notNull().default(0),
  // ms epoch until which the key is locked; NULL = not locked.
  lockedUntil: integer("locked_until"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
