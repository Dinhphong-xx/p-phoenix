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
  unlocked: text("unlocked").notNull().default("[0,1,2,100]"),
  selected: integer("selected").notNull().default(0),
  // JSON array of owned map ids, e.g. '["vn","usa"]'. Every player starts
  // with only the free default Vietnam map ("vn"); more maps are bought
  // with coins in the shop or granted from the admin page.
  maps: text("maps").notNull().default('["vn"]'),
  // The map the player currently plays on (must be one of `maps`).
  map: text("map").notNull().default("vn"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
