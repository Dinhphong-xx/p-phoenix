// Actions for P-Phoenix (fullstack edition).
//
// The player system from BUILD_BRIEF §16:
//  - Login gate: full name + birth date (day/month/year). The zodiac sign is
//    derived from day+month and stored on the profile.
//  - A name that is already taken is rejected — UNLESS the exact same name
//    is given with the exact same birth date, which re-enters that person's
//    own profile (e.g. on a new device).
//  - The leaderboard is shared across the whole web: every registered
//    player, showing name + best score only, best first.
//  - Coins / unlocked characters / selected character belong to the
//    profile; the client pushes them with `syncProgress` whenever they
//    change, and `best` only ever rises.

import { z } from "zod";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";

// Netlify port — local replacement for the Muse platform SDK.
// The action definitions below are unchanged; only the runtime context
// differs: `ctx.db` is a Drizzle instance over Turso (libSQL), and
// `invalidateQueries` is a no-op (there is no shared query cache to
// invalidate on the server).
export interface Ctx {
  readonly db: LibSQLDatabase<typeof schema>;
  readonly invalidateQueries: () => void;
}

export interface ActionDefinition<
  Req extends z.ZodType = z.ZodType,
  Res extends z.ZodType = z.ZodType,
> {
  request: Req;
  response: Res;
  description?: string;
  handler: (ctx: Ctx, args: z.infer<Req>) => Promise<z.infer<Res>>;
}

export function defineAction<
  Req extends z.ZodType,
  Res extends z.ZodType,
>(spec: {
  request: Req;
  response: Res;
  description?: string;
  handler: (ctx: Ctx, args: z.infer<Req>) => Promise<z.infer<Res>>;
}): ActionDefinition<Req, Res> {
  return spec;
}

export type ActionsModule = Record<
  string,
  Omit<ActionDefinition, "handler"> & {
    handler: (ctx: Ctx, args: never) => Promise<unknown>;
  }
>;

const TOTAL_CHARS = 193; // 100 roster heads + N-TP (101) + 92 added 2026-12-05 (42 footballers, 37 celebrities, 13 film/game)
// Free starters for every player: Ronaldo, Messi, Lukaku and N-TP
// (roster index 100 — owner-set 2026-12-05: N-TP is free like the other
// three, never sold, never in the mystery chest). parseUnlocked unions
// this set into every stored profile, so existing accounts get N-TP too.
const DEFAULT_UNLOCKED = [0, 1, 2, 100];
// Maps (shop section 2): "vn" is the free default map every player owns
// from registration; "usa", "china", "sky", "crystal", "garden",
// "toy", "desert", "witch", "volcano", "haunted", "painting",
// "mars", "atlantis", "clock", "music", "mushroom", "dragon", "computer", "rainbow", "france", "italy", "england", "russia", "canada", "netherlands", "switzerland", "blackwhite", "crayon", "coin" and "neon" are bought with coins. Prices live
// here so the server is the authority on what a map costs.
const ALL_MAPS = ["vn", "usa", "china", "sky", "crystal", "garden", "toy", "desert", "witch", "volcano", "haunted", "painting", "mars", "atlantis", "clock", "music", "mushroom", "dragon", "computer", "rainbow", "france", "italy", "england", "russia", "canada", "netherlands", "switzerland", "blackwhite", "crayon", "coin", "neon"] as const;
type MapId = (typeof ALL_MAPS)[number];
const MAP_PRICES: Record<string, number> = { usa: 2000, china: 2000, sky: 2000, crystal: 2000, garden: 2000, toy: 2000, desert: 2000, witch: 2000, volcano: 2000, haunted: 2000, painting: 2000, mars: 2000, atlantis: 2000, clock: 2000, music: 2000, mushroom: 2000, dragon: 2000, computer: 2000, rainbow: 2000, france: 2000, italy: 2000, england: 2000, russia: 2000, canada: 2000, netherlands: 2000, switzerland: 2000, blackwhite: 2000, crayon: 2000, coin: 2000, neon: 2000 };
// Simple in-game admin lock: the admin page's unlock-all action only runs
// when the supplied password matches the ADMIN_PASSWORD environment
// variable. The password itself is NEVER written into any file — it is read
// from process.env.ADMIN_PASSWORD only. While that variable is unset or
// empty, every password is rejected (the admin page stays locked).
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";

// Owner-account login protection (user-set 2026-12-04): the profile with
// this exact name + birth date is the owner's own account. Entering it with
// name + birth date alone is NOT enough — a fresh login (or a first
// registration claiming that identity) must also supply the admin password,
// checked here on the server exactly like the admin page does. A remembered
// session (getProfile by stored id) is unaffected and never re-asks.
// The protected identity is configured via environment variables so no
// personal data is in the source (required for the public repo):
//   PROTECTED_NAME_KEY = normalized name key, e.g. "thanh phong"
//   PROTECTED_DOB = birth date as "DD/MM/YYYY"
// If either is missing, there is no protected account (a warning is logged).
function parseDob(raw: string): { day: number; month: number; year: number } | null {
  const m = raw.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  return { day: Number(m[1]), month: Number(m[2]), year: Number(m[3]) };
}

const PROTECTED_NAME_KEY = (process.env.PROTECTED_NAME_KEY ?? "").trim().toLowerCase();
const PROTECTED_DOB = parseDob(process.env.PROTECTED_DOB ?? "");

if (!PROTECTED_NAME_KEY || !PROTECTED_DOB) {
  console.warn("[auth] PROTECTED_NAME_KEY / PROTECTED_DOB not set — no protected owner account.");
}

function isProtectedIdentity(name: string, day: number, month: number, year: number): boolean {
  if (!PROTECTED_NAME_KEY || !PROTECTED_DOB) return false;
  return (
    nameKeyOf(name) === PROTECTED_NAME_KEY &&
    day === PROTECTED_DOB.day &&
    month === PROTECTED_DOB.month &&
    year === PROTECTED_DOB.year
  );
}

/** Normalized uniqueness key: case/space/diacritic-insensitive name. */
function nameKeyOf(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d");
}

/** Zodiac key from day + month (tropical zodiac boundaries). */
function zodiacOf(day: number, month: number): string {
  const cutoffs: Array<[number, number, string]> = [
    [1, 19, "capricorn"], [2, 18, "aquarius"], [3, 20, "pisces"],
    [4, 19, "aries"], [5, 20, "taurus"], [6, 20, "gemini"],
    [7, 22, "cancer"], [8, 22, "leo"], [9, 22, "virgo"],
    [10, 22, "libra"], [11, 21, "scorpio"], [12, 21, "sagittarius"],
  ];
  const next: Record<string, string> = {
    capricorn: "aquarius", aquarius: "pisces", pisces: "aries",
    aries: "taurus", taurus: "gemini", gemini: "cancer", cancer: "leo",
    leo: "virgo", virgo: "libra", libra: "scorpio", scorpio: "sagittarius",
    sagittarius: "capricorn",
  };
  const row = cutoffs[month - 1];
  if (!row) return "capricorn";
  return day <= row[1] ? row[2] : (next[row[2]] ?? "capricorn");
}

function daysInMonth(month: number, year: number): number {
  return [31, (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28,
    31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 31;
}

function parseUnlocked(raw: string): number[] {
  try {
    const v: unknown = JSON.parse(raw);
    if (Array.isArray(v)) {
      const out = v.filter(
        (x): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0 && x < TOTAL_CHARS,
      );
      // The free starters are always part of the set (N-TP included), so
      // a profile stored before N-TP became free still reads as owning it.
      if (out.length) return [...new Set([...DEFAULT_UNLOCKED, ...out])];
    }
  } catch { /* fall through to defaults */ }
  return [...DEFAULT_UNLOCKED];
}

function parseMaps(raw: string): MapId[] {
  let out: MapId[] = [];
  try {
    const v: unknown = JSON.parse(raw);
    if (Array.isArray(v)) {
      out = v.filter(
        (x): x is MapId =>
          typeof x === "string" && (ALL_MAPS as readonly string[]).includes(x),
      );
    }
  } catch { /* fall through to defaults */ }
  // The free default map is always owned, and order follows ALL_MAPS.
  return ALL_MAPS.filter((m) => m === "vn" || out.includes(m));
}

type PlayerRow = typeof schema.players.$inferSelect;

function toProfile(row: PlayerRow) {
  const unlocked = parseUnlocked(row.unlocked);
  const maps = parseMaps(row.maps);
  return {
    id: row.id,
    name: row.name,
    birthDay: row.birthDay,
    birthMonth: row.birthMonth,
    birthYear: row.birthYear,
    zodiac: row.zodiac,
    best: row.best,
    coins: row.coins,
    spent: row.spent,
    unlocked,
    selected: unlocked.includes(row.selected) ? row.selected : (unlocked[0] ?? 0),
    maps,
    map: maps.includes(row.map as MapId) ? row.map : "vn",
  };
}

const profileSchema = z.object({
  id: z.number(),
  name: z.string(),
  birthDay: z.number(),
  birthMonth: z.number(),
  birthYear: z.number(),
  zodiac: z.string(),
  best: z.number(),
  coins: z.number(),
  spent: z.number(),
  unlocked: z.array(z.number()),
  selected: z.number(),
  maps: z.array(z.string()),
  map: z.string(),
});

type Profile = z.infer<typeof profileSchema>;

async function loadProfile(ctx: Ctx, id: number): Promise<Profile | null> {
  const db = ctx.db;
  const rows = await db
    .select()
    .from(schema.players)
    .where(eq(schema.players.id, id))
    .limit(1);
  return rows[0] ? toProfile(rows[0]) : null;
}

const loginResponse = z.object({
  status: z.enum(["ok", "name_taken", "password_required", "wrong_password"]),
  player: profileSchema.nullable(),
  // True ONLY when this very call inserted a brand-new player row. The
  // client gates its §16 first-login adoption of on-device progress on
  // this flag: a pre-existing account that merely LOOKS fresh (e.g. after
  // an admin reset to zero) must never adopt the device's stale progress —
  // its stored profile is taken exactly as-is.
  created: z.boolean(),
});

export const Actions = {
  loginOrRegister: defineAction({
    description:
      "Logs a player in with full name + birth date, or registers them if the name is new. Returns status name_taken when the name belongs to someone with a different birth date, and created=true only when this call registered a brand-new account (the client uses it to gate first-login adoption of on-device progress). The owner's own account (protected name + birth date) additionally requires the admin password on a fresh login: status password_required when none was supplied, wrong_password when it does not match; the password is checked only here on the server.",
    request: z.object({
      name: z.string().trim().min(2).max(60),
      birthDay: z.number().int().min(1).max(31),
      birthMonth: z.number().int().min(1).max(12),
      birthYear: z.number().int().min(1900).max(2100),
      // Only used for the protected owner account; ignored for everyone else.
      password: z.string().max(32).optional(),
    }),
    response: loginResponse,
    async handler(ctx, args): Promise<z.infer<typeof loginResponse>> {
      if (args.birthDay > daysInMonth(args.birthMonth, args.birthYear)) {
        throw new Error("invalid_date");
      }
      // Owner-account gate: name + birth date alone never suffice for the
      // protected identity — neither to re-enter the existing profile nor
      // to register a new one under that name + birth date.
      if (isProtectedIdentity(args.name, args.birthDay, args.birthMonth, args.birthYear)) {
        if (args.password === undefined) {
          return { status: "password_required", player: null, created: false };
        }
        if (ADMIN_PASSWORD === "" || args.password !== ADMIN_PASSWORD) {
          return { status: "wrong_password", player: null, created: false };
        }
      }
      const db = ctx.db;
      const key = nameKeyOf(args.name);
      const existing = await db
        .select()
        .from(schema.players)
        .where(eq(schema.players.nameKey, key))
        .limit(1);
      const found = existing[0];
      if (found) {
        const sameDob =
          found.birthDay === args.birthDay &&
          found.birthMonth === args.birthMonth &&
          found.birthYear === args.birthYear;
        if (!sameDob) return { status: "name_taken", player: null, created: false };
        return { status: "ok", player: toProfile(found), created: false };
      }
      const inserted = await db
        .insert(schema.players)
        .values({
          name: args.name.trim().replace(/\s+/g, " "),
          nameKey: key,
          birthDay: args.birthDay,
          birthMonth: args.birthMonth,
          birthYear: args.birthYear,
          zodiac: zodiacOf(args.birthDay, args.birthMonth),
          // Ghi rõ unlocked thay vì dựa vào default của cột DB live
          // (cột đó vẫn là '[0,1,2]' từ trước khi N-TP ra mắt).
          unlocked: JSON.stringify(DEFAULT_UNLOCKED),
        })
        .returning();
      const row = inserted[0];
      if (!row) throw new Error("register_failed");
      ctx.invalidateQueries();
      return { status: "ok", player: toProfile(row), created: true };
    },
  }),

  getProfile: defineAction({
    description: "Returns one player's full profile by id, or null when it no longer exists.",
    request: z.object({ playerId: z.number().int().positive() }),
    response: z.object({ player: profileSchema.nullable() }),
    async handler(ctx, args) {
      return { player: await loadProfile(ctx, args.playerId) };
    },
  }),

  getLeaderboard: defineAction({
    description:
      "Lists every registered player with name and best score only, best score first — the shared player list for the home screen.",
    request: z.object({
      limit: z.number().int().positive().max(500).default(200),
    }),
    response: z.object({
      players: z.array(
        z.object({ id: z.number(), name: z.string(), best: z.number() }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db;
      const rows = await db
        .select({
          id: schema.players.id,
          name: schema.players.name,
          best: schema.players.best,
          createdAt: schema.players.createdAt,
        })
        .from(schema.players)
        .orderBy(desc(schema.players.best), asc(schema.players.createdAt))
        .limit(args.limit);
      return {
        players: rows.map((r) => ({ id: r.id, name: r.name, best: r.best })),
      };
    },
  }),

  syncProgress: defineAction({
    description:
      "Pushes a player's progress (best, coins, unlocked characters, selected character, owned maps, selected map) to their profile. A sync can never lower the stored progress: best and coins only ever rise, unlocked characters and owned maps merge as unions. The one exception is a genuine purchase: when the pushed lifetime `spent` counter is higher than the stored one, the pushed (lower) coin balance is the post-purchase truth and is accepted, together with the pushed selection. A stale snapshot — lower coins with no new spending — changes neither the balance nor the selected character/map. Returns the stored profile.",
    request: z.object({
      playerId: z.number().int().positive(),
      best: z.number().int().min(0).max(1000000),
      coins: z.number().int().min(0).max(100000000),
      spent: z.number().int().min(0).max(100000000).optional(),
      unlocked: z.array(z.number().int().min(0).max(TOTAL_CHARS - 1)).max(TOTAL_CHARS),
      selected: z.number().int().min(0).max(TOTAL_CHARS - 1),
      maps: z.array(z.string().max(16)).max(ALL_MAPS.length).optional(),
      map: z.string().max(16).optional(),
    }),
    response: z.object({ player: profileSchema.nullable() }),
    async handler(ctx, args) {
      const db = ctx.db;
      const current = await loadProfile(ctx, args.playerId);
      if (!current) return { player: null };
      // Unlocked characters merge as a union (same rule as maps): a sync
      // from a device can never take away a character another device won.
      const unlockedSet = new Set<number>(current.unlocked);
      args.unlocked.forEach((u) => unlockedSet.add(u));
      const unlocked = [...unlockedSet].sort((a, b) => a - b);
      // Coins never drop through a sync — EXCEPT a genuine purchase. The
      // engine raises its lifetime `spent` counter at the exact moment it
      // deducts coins for a character/chest, so a push whose spent is
      // higher than the stored one is a post-purchase state and its lower
      // balance is accepted as-is. Any other push (a stale save from an
      // old device, offline earnings, a plain selection change) merges
      // with max(), so the stored balance can only rise.
      const incomingSpent = args.spent ?? current.spent;
      const genuineSpend = incomingSpent > current.spent;
      const coins = genuineSpend
        ? args.coins
        : Math.max(current.coins, args.coins);
      const spent = Math.max(current.spent, incomingSpent);
      // The selected character/map follow the same rule: they are taken
      // from the push only when the push is not a stale regression (a
      // genuine spend, or a balance that is not lower than the stored
      // one — earnings and plain re-selections qualify). A stale push
      // keeps the stored selection.
      const acceptSelection = genuineSpend || args.coins >= current.coins;
      const selected = acceptSelection && unlocked.includes(args.selected)
        ? args.selected
        : (unlocked.includes(current.selected) ? current.selected : (unlocked[0] ?? 0));
      // Owned maps merge as a union so a sync from a device can never
      // take away a map bought on another device; the selected map is
      // accepted only when it is owned after the merge.
      const merged = new Set<string>(current.maps);
      (args.maps ?? []).forEach((m) => {
        if ((ALL_MAPS as readonly string[]).includes(m)) merged.add(m);
      });
      const maps = ALL_MAPS.filter((m) => merged.has(m));
      const map =
        acceptSelection && args.map && maps.includes(args.map as MapId)
          ? args.map
          : current.map;
      await db
        .update(schema.players)
        .set({
          best: Math.max(current.best, args.best),
          coins,
          spent,
          unlocked: JSON.stringify(unlocked),
          selected,
          maps: JSON.stringify(maps),
          map,
          updatedAt: new Date(),
        })
        .where(eq(schema.players.id, args.playerId));
      ctx.invalidateQueries();
      return { player: await loadProfile(ctx, args.playerId) };
    },
  }),

  buyMap: defineAction({
    description:
      "Buys a map for a player with their coins (server-priced; the USA, China, Sky, Crystal Cave, Giant Flower Garden, Toy, Arabian Desert, Witch, Lava Volcano, Haunted, Painting, Mars, Atlantis, Clock, Music, Glowing Mushroom Forest, Dragon Island, Inside the Computer, Rainbow Land, France, Italy, England, Russia, Canada, Netherlands, Switzerland, Black & White World, Crayon World, Coin World and Neon World maps cost 2000 each). Returns status ok, already_owned, not_enough or unknown_map, plus the stored profile.",
    request: z.object({
      playerId: z.number().int().positive(),
      mapId: z.string().min(1).max(16),
    }),
    response: z.object({
      status: z.enum(["ok", "already_owned", "not_enough", "unknown_map"]),
      player: profileSchema.nullable(),
    }),
    async handler(ctx, args): Promise<{
      status: "ok" | "already_owned" | "not_enough" | "unknown_map";
      player: Profile | null;
    }> {
      const price = MAP_PRICES[args.mapId];
      if (price === undefined) return { status: "unknown_map", player: null };
      const db = ctx.db;
      const current = await loadProfile(ctx, args.playerId);
      if (!current) return { status: "unknown_map", player: null };
      if (current.maps.includes(args.mapId as MapId)) {
        // Re-load so the response carries the freshest stored profile
        // (the client applies it wholesale, selected map included).
        return { status: "already_owned", player: await loadProfile(ctx, args.playerId) };
      }
      if (current.coins < price) {
        return { status: "not_enough", player: await loadProfile(ctx, args.playerId) };
      }
      const maps = ALL_MAPS.filter(
        (m) => current.maps.includes(m) || m === args.mapId,
      );
      await db
        .update(schema.players)
        .set({
          coins: current.coins - price,
          maps: JSON.stringify(maps),
          updatedAt: new Date(),
        })
        .where(eq(schema.players.id, args.playerId));
      ctx.invalidateQueries();
      return { status: "ok", player: await loadProfile(ctx, args.playerId) };
    },
  }),

  selectMap: defineAction({
    description:
      "Sets the map a player plays on. Only maps the player owns can be selected; returns status ok, not_owned or unknown_map, plus the stored profile.",
    request: z.object({
      playerId: z.number().int().positive(),
      mapId: z.string().min(1).max(16),
    }),
    response: z.object({
      status: z.enum(["ok", "not_owned", "unknown_map"]),
      player: profileSchema.nullable(),
    }),
    async handler(ctx, args): Promise<{
      status: "ok" | "not_owned" | "unknown_map";
      player: Profile | null;
    }> {
      if (!(ALL_MAPS as readonly string[]).includes(args.mapId)) {
        return { status: "unknown_map", player: null };
      }
      const db = ctx.db;
      const current = await loadProfile(ctx, args.playerId);
      if (!current) return { status: "unknown_map", player: null };
      if (!current.maps.includes(args.mapId as MapId)) {
        return { status: "not_owned", player: current };
      }
      if (current.map !== args.mapId) {
        await db
          .update(schema.players)
          .set({ map: args.mapId, updatedAt: new Date() })
          .where(eq(schema.players.id, args.playerId));
        ctx.invalidateQueries();
      }
      return { status: "ok", player: await loadProfile(ctx, args.playerId) };
    },
  }),

  verifyAdminPassword: defineAction({
    description:
      "Checks a typed password against the admin page password and returns ok true/false. The password itself lives only on the server and is never shipped to the client.",
    request: z.object({ password: z.string().max(32) }),
    response: z.object({ ok: z.boolean() }),
    async handler(_ctx, args): Promise<{ ok: boolean }> {
      return { ok: ADMIN_PASSWORD !== "" && args.password === ADMIN_PASSWORD };
    },
  }),

  unlockAllCharacters: defineAction({
    description:
      "Admin action: with the correct admin password, unlocks all 193 characters AND all maps on the given player's profile (no coins, no chest). Returns status wrong_password when the password does not match.",
    request: z.object({
      playerId: z.number().int().positive(),
      password: z.string().max(32),
    }),
    response: z.object({
      status: z.enum(["ok", "wrong_password"]),
      player: profileSchema.nullable(),
    }),
    async handler(ctx, args): Promise<{ status: "ok" | "wrong_password"; player: Profile | null }> {
      if (ADMIN_PASSWORD === "" || args.password !== ADMIN_PASSWORD) {
        return { status: "wrong_password", player: null };
      }
      const db = ctx.db;
      const current = await loadProfile(ctx, args.playerId);
      if (!current) return { status: "ok", player: null };
      const all = Array.from({ length: TOTAL_CHARS }, (_, i) => i);
      await db
        .update(schema.players)
        .set({
          unlocked: JSON.stringify(all),
          maps: JSON.stringify([...ALL_MAPS]),
          updatedAt: new Date(),
        })
        .where(eq(schema.players.id, args.playerId));
      ctx.invalidateQueries();
      return { status: "ok", player: await loadProfile(ctx, args.playerId) };
    },
  }),

  resetPlayerProgress: defineAction({
    description:
      "Admin action: with the correct admin password, resets ONE player's progress to a brand-new state — best 0, coins 0, spent 0, only the free starter characters (Ronaldo, Messi, Lukaku, N-TP), only the Vietnam map, Ronaldo selected. Touches no other player. Returns status wrong_password when the password does not match, player_not_found when the id does not exist.",
    request: z.object({
      playerId: z.number().int().positive(),
      password: z.string().max(32),
    }),
    response: z.object({
      status: z.enum(["ok", "wrong_password", "player_not_found"]),
      player: profileSchema.nullable(),
    }),
    async handler(ctx, args): Promise<{
      status: "ok" | "wrong_password" | "player_not_found";
      player: Profile | null;
    }> {
      if (ADMIN_PASSWORD === "" || args.password !== ADMIN_PASSWORD) {
        return { status: "wrong_password", player: null };
      }
      const db = ctx.db;
      const current = await loadProfile(ctx, args.playerId);
      if (!current) return { status: "player_not_found", player: null };
      await db
        .update(schema.players)
        .set({
          best: 0,
          coins: 0,
          spent: 0,
          unlocked: JSON.stringify([0, 1, 2, 100]),
          selected: 0,
          maps: JSON.stringify(["vn"]),
          map: "vn",
          updatedAt: new Date(),
        })
        .where(eq(schema.players.id, args.playerId));
      ctx.invalidateQueries();
      return { status: "ok", player: await loadProfile(ctx, args.playerId) };
    },
  }),
} satisfies ActionsModule;
