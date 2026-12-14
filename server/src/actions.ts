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

import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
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

const TOTAL_CHARS = 195; // 100 roster heads + N-TP (101) + 92 added 2026-12-05 (42 footballers, 37 celebrities, 13 film/game) + 2 free added 2026-12-06 (Anh Phong, Oppa); Parker removed same day (vua: bỏ đi)
// Free starters for every player: Ronaldo, Messi, Lukaku, N-TP (roster
// index 100), Anh Phong (193) and Oppa (194) — owner-set:
// the free characters are never sold, never in the mystery chest.
// parseUnlocked unions this set into every stored profile, so existing
// accounts get the free characters too.
const DEFAULT_UNLOCKED = [0, 1, 2, 100, 193, 194];
// Maps (shop section 2): "vn" is the free default map every player owns
// from registration; "usa", "china", "sky", "crystal", "garden",
// "toy", "desert", "witch", "volcano", "haunted", "painting",
// "mars", "atlantis", "clock", "music", "mushroom", "dragon", "computer", "rainbow", "france", "italy", "england", "russia", "canada", "netherlands", "switzerland", "blackwhite", "crayon", "coin" , "neon" and the 24 universe maps are bought with coins. Prices live
// here so the server is the authority on what a map costs.
const ALL_MAPS = ["vn", "usa", "china", "sky", "crystal", "garden", "toy", "desert", "witch", "volcano", "haunted", "painting", "mars", "atlantis", "clock", "music", "mushroom", "dragon", "computer", "rainbow", "france", "italy", "england", "russia", "canada", "netherlands", "switzerland", "blackwhite", "crayon", "coin", "neon", "marvel", "onepiece", "doraemon", "galaxy", "dragonball", "naruto", "harrypotter", "starwars", "dc", "genshin", "minecraft", "pandora", "aot", "onepunchman", "alice", "httyd", "mario", "jurassic", "iceage", "greek", "egypt", "walle", "wildwest", "backrooms"] as const;
type MapId = (typeof ALL_MAPS)[number];
const MAP_PRICES: Record<string, number> = { usa: 2000, china: 2000, sky: 2000, crystal: 2000, garden: 2000, toy: 2000, desert: 2000, witch: 2000, volcano: 2000, haunted: 2000, painting: 2000, mars: 2000, atlantis: 2000, clock: 2000, music: 2000, mushroom: 2000, dragon: 2000, computer: 2000, rainbow: 2000, france: 2000, italy: 2000, england: 2000, russia: 2000, canada: 2000, netherlands: 2000, switzerland: 2000, blackwhite: 2000, crayon: 2000, coin: 2000, neon: 2000, marvel: 2000, onepiece: 2000, doraemon: 2000, galaxy: 2000, dragonball: 2000, naruto: 2000, harrypotter: 2000, starwars: 2000, dc: 2000, genshin: 2000, minecraft: 2000, pandora: 2000, aot: 2000, onepunchman: 2000, alice: 2000, httyd: 2000, mario: 2000, jurassic: 2000, iceage: 2000, greek: 2000, egypt: 2000, walle: 2000, wildwest: 2000, backrooms: 2000 };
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

// Zero-width characters (U+200B–U+200D, U+FEFF) are invisible on the
// leaderboard, so two names differing only by them would render
// identically — strip them from both the uniqueness key and the stored
// display name (2026-12-06). Existing stored names are NOT rewritten.
/** Normalized uniqueness key: case/space/diacritic-insensitive name. */
function nameKeyOf(name: string): string {
  return name
    .trim()
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d");
}

// Login passwords (2026-12-06, user-set): login is name + birth date +
// password (minimum 4 characters, letters or digits, no special
// characters required). Passwords are stored ONLY as a salted scrypt
// hash (`scrypt$<salt hex>$<hash hex>`), never plaintext, and are never
// returned by any API — toProfile builds its object field-by-field and
// has no password slot. A NULL hash = an account created before
// passwords shipped: its next login asks for a one-time password setup
// instead of checking one (see loginOrRegister). Wrong passwords count
// toward the same per-name throttle as wrong birth dates.
const PASSWORD_MIN_LENGTH = 4;

// scrypt has no promisified overload taking options, so wrap it by hand.
function scryptAsync(password: string, salt: Buffer, keylen: number): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, keylen, { N: 16384, r: 8, p: 1 }, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

async function hashLoginPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

async function verifyLoginPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1] ?? "", "hex");
  const expected = Buffer.from(parts[2] ?? "", "hex");
  if (salt.length !== 16 || expected.length !== 64) return false;
  const hash = await scryptAsync(password, salt, 64);
  return hash.length === expected.length && timingSafeEqual(hash, expected);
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
    // Owner flag (2026-12-06): the admin page's password-reset section
    // is visible only to the protected owner account. Computed here on
    // the server from the stored name + birth date — never from anything
    // the client claims. Which account is the owner is no secret: the
    // leaderboard already shows Thanh Phong at the top.
    isOwner: isProtectedIdentity(row.name, row.birthDay, row.birthMonth, row.birthYear),
    // Birth date is NEVER in a profile (2026-12-06): getProfile used to
    // return it for any playerId with no auth, so anyone could harvest
    // every DOB, log in as anyone, and take their session token. DOBs
    // stay in the DB for login matching only; only loginOrRegister
    // returns the logging-in account's OWN birth date (see
    // loginPlayerSchema below).
    zodiac: row.zodiac,
    best: row.best,
    coins: row.coins,
    spent: row.spent,
    cheater: row.cheater === 1,
    // The session token is NEVER returned by a profile read — only
    // loginOrRegister ever returns a real token (it overrides this null
    // with the freshly minted one). A token must never be harvestable
    // by playerId alone, or the whole check would be worthless.
    sessionToken: null as string | null,
    unlocked,
    selected: unlocked.includes(row.selected) ? row.selected : (unlocked[0] ?? 0),
    maps,
    map: maps.includes(row.map as MapId) ? row.map : "vn",
  };
}

const profileSchema = z.object({
  id: z.number(),
  name: z.string(),
  isOwner: z.boolean(),
  zodiac: z.string(),
  best: z.number(),
  coins: z.number(),
  spent: z.number(),
  cheater: z.boolean(),
  sessionToken: z.string().nullable(),
  unlocked: z.array(z.number()),
  selected: z.number(),
  maps: z.array(z.string()),
  map: z.string(),
});

type Profile = z.infer<typeof profileSchema>;

// The login response extends the public profile with the logging-in
// account's OWN birth date (the client stores it in the session for
// silent token refresh). No other action ever returns DOBs.
const loginPlayerSchema = profileSchema.extend({
  birthDay: z.number(),
  birthMonth: z.number(),
  birthYear: z.number(),
});

async function loadProfile(ctx: Ctx, id: number): Promise<Profile | null> {
  const db = ctx.db;
  const rows = await db
    .select()
    .from(schema.players)
    .where(eq(schema.players.id, id))
    .limit(1);
  return rows[0] ? toProfile(rows[0]) : null;
}

// Session-token check (2026-12-06): every mutation that takes a
// playerId must carry the token loginOrRegister issued for THAT account.
// The old syncProgress took any playerId with no proof of identity, so
// a forger set the owner's best to 9999 and mass-flagged ~26 accounts
// by forging 600+ syncs under their ids. A missing token, a wrong
// token, or a NULL stored token (account never logged in since tokens
// shipped) is rejected BEFORE any write, flag or state change — the
// dispatcher turns the throw below into HTTP 401 bad_session_token.
// Tokens are random UUIDs, never logged, never returned by any read.
async function checkSessionToken(
  ctx: Ctx,
  playerId: number,
  token: string | undefined,
): Promise<boolean> {
  if (!token) return false;
  const rows = await ctx.db
    .select({ sessionToken: schema.players.sessionToken })
    .from(schema.players)
    .where(eq(schema.players.id, playerId))
    .limit(1);
  const stored = rows[0]?.sessionToken;
  if (!stored) return false;
  return stored === token;
}

// The 600-rule check needs the birth date to test the protected owner
// identity, but DOBs must never travel through a profile — load them
// straight from the row, server-side only.
async function isProtectedPlayer(ctx: Ctx, id: number): Promise<boolean> {
  const rows = await ctx.db
    .select({
      name: schema.players.name,
      birthDay: schema.players.birthDay,
      birthMonth: schema.players.birthMonth,
      birthYear: schema.players.birthYear,
    })
    .from(schema.players)
    .where(eq(schema.players.id, id))
    .limit(1);
  const r = rows[0];
  return !!r && isProtectedIdentity(r.name, r.birthDay, r.birthMonth, r.birthYear);
}

// Login-attempt throttling (2026-12-06): login needs name + birth
// date + login password and the admin page only the admin password,
// both with unlimited instant attempts — a script could brute-force a
// victim's DOB (wrong DOB answers name_taken, right DOB answers ok +
// a fresh token), a login password, or the admin password. Failed
// attempts now cost ~2s and 5 failures lock the key for 15 minutes.
// Keys: `dob:<nameKey>` for wrong-DOB AND wrong-login-password
// attempts on an existing name, `admin:global` for wrong
// admin-password attempts (verifyAdminPassword, unlockAllCharacters,
// resetPlayerProgress, resetPlayerPassword, and the owner-login
// wrong_password path). A locked key rejects WITHOUT checking the
// supplied value (no leak whether it was right) and WITHOUT minting
// any token. password_required (no admin password supplied) and a
// missing login password on a passworded account are never counted.
// A successful attempt clears the key's row. Never log passwords,
// DOBs or tokens here.
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;
const FAIL_DELAY_MS = 2000;
const ADMIN_ATTEMPT_KEY = "admin:global";
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function isLocked(ctx: Ctx, key: string): Promise<boolean> {
  const rows = await ctx.db
    .select({ lockedUntil: schema.loginAttempts.lockedUntil })
    .from(schema.loginAttempts)
    .where(eq(schema.loginAttempts.key, key))
    .limit(1);
  const until = rows[0]?.lockedUntil;
  return typeof until === "number" && until > Date.now();
}

async function recordFailedAttempt(ctx: Ctx, key: string): Promise<void> {
  const now = Date.now();
  const rows = await ctx.db
    .select({ attempts: schema.loginAttempts.attempts })
    .from(schema.loginAttempts)
    .where(eq(schema.loginAttempts.key, key))
    .limit(1);
  const attempts = (rows[0]?.attempts ?? 0) + 1;
  const lockedUntil = attempts >= MAX_FAILED_ATTEMPTS ? now + LOCK_MS : null;
  if (rows[0]) {
    await ctx.db
      .update(schema.loginAttempts)
      .set({ attempts, lockedUntil, updatedAt: new Date(now) })
      .where(eq(schema.loginAttempts.key, key));
  } else {
    await ctx.db
      .insert(schema.loginAttempts)
      .values({ key, attempts, lockedUntil, updatedAt: new Date(now) });
  }
}

async function clearAttempts(ctx: Ctx, key: string): Promise<void> {
  await ctx.db.delete(schema.loginAttempts).where(eq(schema.loginAttempts.key, key));
}

const loginResponse = z.object({
  status: z.enum(["ok", "name_taken", "password_required", "wrong_password", "locked", "needs_password_setup", "login_password_required"]),
  player: loginPlayerSchema.nullable(),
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
      "Logs a player in with full name + birth date + login password, or registers them if the name is new. The login password is required (minimum 4 characters) and is stored only as a salted scrypt hash, never plaintext. Returns status name_taken when the name belongs to someone with a different birth date, wrong_password when the login password does not match (a generic answer that never says which field was wrong), needs_password_setup when an account created before passwords shipped logs in with the right name + birth date (the client then shows the one-time password setup form and resubmits with the new password, which becomes the account's password), login_password_required when a new account is registered without a usable password, and created=true only when this call registered a brand-new account (the client uses it to gate first-login adoption of on-device progress). The owner's own account (protected name + birth date) additionally requires the admin password on a fresh login: status password_required when none was supplied, wrong_password when it does not match; the admin password is checked only here on the server. Wrong login passwords count toward the same per-name throttle as wrong birth dates (5 failures lock the name for 15 minutes).",
    request: z.object({
      name: z.string().trim().min(2).max(60),
      birthDay: z.number().int().min(1).max(31),
      birthMonth: z.number().int().min(1).max(12),
      birthYear: z.number().int().min(1900).max(2100),
      // Only used for the protected owner account; ignored for everyone else.
      password: z.string().max(32).optional(),
      // The player's LOGIN password (2026-12-06). Optional in the
      // schema so a missing one fails in the handler with a status
      // (not a zod 400): needs_password_setup for a pre-password
      // account, login_password_required for a new registration,
      // wrong_password for a passworded account.
      loginPassword: z.string().max(64).optional(),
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
        // Wrong admin passwords are throttled on the shared admin key.
        // A locked key answers "locked" without checking the password.
        // password_required above is never counted (no password supplied).
        if (await isLocked(ctx, ADMIN_ATTEMPT_KEY)) {
          return { status: "locked", player: null, created: false };
        }
        if (ADMIN_PASSWORD === "" || args.password !== ADMIN_PASSWORD) {
          if (ADMIN_PASSWORD !== "") {
            await recordFailedAttempt(ctx, ADMIN_ATTEMPT_KEY);
            await sleep(FAIL_DELAY_MS);
          }
          return { status: "wrong_password", player: null, created: false };
        }
        await clearAttempts(ctx, ADMIN_ATTEMPT_KEY);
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
        // A locked name rejects WITHOUT checking the DOB (no leak
        // whether it was right) and without minting a token — the
        // lock is checked before the DOB is even compared.
        const dobKey = `dob:${key}`;
        if (await isLocked(ctx, dobKey)) {
          return { status: "locked", player: null, created: false };
        }
        const sameDob =
          found.birthDay === args.birthDay &&
          found.birthMonth === args.birthMonth &&
          found.birthYear === args.birthYear;
        if (!sameDob) {
          // Wrong DOB on an existing name: throttled per name.
          await recordFailedAttempt(ctx, dobKey);
          await sleep(FAIL_DELAY_MS);
          return { status: "name_taken", player: null, created: false };
        }
        // Login password (2026-12-06): a correct DOB alone no longer
        // re-enters an account that has a password. A missing password
        // on a passworded account answers wrong_password but is never
        // counted (no password was tried — this also keeps the silent
        // token refresh from locking an account); a wrong one counts
        // on the same per-name key as a wrong DOB. A pre-password
        // account (NULL hash) answers needs_password_setup so the
        // client shows the one-time setup form; when the caller does
        // supply a usable password on that first login, it becomes the
        // account's password right here (points/coins/unlocks
        // untouched).
        const storedHash = found.passwordHash ?? null;
        const supplied = args.loginPassword ?? "";
        if (storedHash) {
          if (!supplied) {
            return { status: "wrong_password", player: null, created: false };
          }
          if (!(await verifyLoginPassword(supplied, storedHash))) {
            await recordFailedAttempt(ctx, dobKey);
            await sleep(FAIL_DELAY_MS);
            return { status: "wrong_password", player: null, created: false };
          }
        } else if (!supplied) {
          return { status: "needs_password_setup", player: null, created: false };
        } else if (supplied.length < PASSWORD_MIN_LENGTH) {
          return { status: "login_password_required", player: null, created: false };
        } else {
          await db
            .update(schema.players)
            .set({ passwordHash: await hashLoginPassword(supplied) })
            .where(eq(schema.players.id, found.id));
        }
        // Correct DOB (+ password where one exists): clear this name's
        // throttle record, then mint a fresh token as before.
        await clearAttempts(ctx, `dob:${key}`);
        // Returning player: mint a FRESH token (any token issued before
        // — e.g. on another device — dies with this login) and return
        // it in the payload. The client stores it and sends it with
        // every later mutation; a token is never returned by any read.
        const token = randomUUID();
        await db
          .update(schema.players)
          .set({ sessionToken: token })
          .where(eq(schema.players.id, found.id));
        return { status: "ok", player: { ...toProfile(found), birthDay: found.birthDay, birthMonth: found.birthMonth, birthYear: found.birthYear, sessionToken: token }, created: false };
      }
      // New account: a login password is required (minimum 4
      // characters) and is stored only as a salted hash — never
      // plaintext, never returned by any API.
      const supplied = args.loginPassword ?? "";
      if (supplied.length < PASSWORD_MIN_LENGTH) {
        return { status: "login_password_required", player: null, created: false };
      }
      const token = randomUUID();
      const inserted = await db
        .insert(schema.players)
        .values({
          name: args.name.trim().replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " "),
          nameKey: key,
          birthDay: args.birthDay,
          birthMonth: args.birthMonth,
          birthYear: args.birthYear,
          zodiac: zodiacOf(args.birthDay, args.birthMonth),
          // Ghi rõ unlocked thay vì dựa vào default của cột DB live
          // (cột đó vẫn là '[0,1,2]' từ trước khi N-TP ra mắt).
          unlocked: JSON.stringify(DEFAULT_UNLOCKED),
          passwordHash: await hashLoginPassword(supplied),
          sessionToken: token,
        })
        .returning();
      const row = inserted[0];
      if (!row) throw new Error("register_failed");
      ctx.invalidateQueries();
      return { status: "ok", player: { ...toProfile(row), birthDay: row.birthDay, birthMonth: row.birthMonth, birthYear: row.birthYear, sessionToken: token }, created: true };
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
      "Pushes a player's progress (best, coins, unlocked characters, selected character, owned maps, selected map) to their profile. A sync can never lower the stored progress: best and coins only ever rise, unlocked characters and owned maps merge as unions. The one exception is a genuine purchase: when the pushed lifetime `spent` counter is higher than the stored one, the pushed (lower) coin balance is the post-purchase truth and is accepted, together with the pushed selection. A stale snapshot — lower coins with no new spending — changes neither the balance nor the selected character/map. Returns the stored profile. Violation rule (user-set 2026-12-05, revised same day): the ONLY cheating check is the score — any account except the owner whose best reaches 600 points or more is flagged as a cheater, its points and coins are zeroed at once, and the sync reports cheating: true so the client shows the cheating mark in the middle of this player's screen and then kicks them out to the home page. The account itself is kept (unlocks, maps and spending are left as they are). Gains below 600 are never flagged, however fast they arrive.",
    request: z.object({
      playerId: z.number().int().positive(),
      // Session token issued by loginOrRegister for this account
      // (2026-12-06). Optional in the schema so a missing token fails
      // in the handler as 401 bad_session_token (not a zod 400) — the
      // client keys its silent re-login on that error.
      sessionToken: z.string().max(64).optional(),
      best: z.number().int().min(0).max(10000),
      coins: z.number().int().min(0).max(1000000),
      spent: z.number().int().min(0).max(10000000).optional(),
      unlocked: z.array(z.number().int().min(0).max(TOTAL_CHARS - 1)).max(TOTAL_CHARS),
      selected: z.number().int().min(0).max(TOTAL_CHARS - 1),
      maps: z.array(z.string().max(16)).max(ALL_MAPS.length).optional(),
      map: z.string().max(16).optional(),
    }),
    response: z.object({ player: profileSchema.nullable(), violation: z.boolean().optional(), cheating: z.boolean().optional() }),
    async handler(ctx, args) {
      const db = ctx.db;
      const current = await loadProfile(ctx, args.playerId);
      if (!current) return { player: null };
      // Token FIRST, before the 600 rule and before any write: a forged
      // sync with a bad token must not flag its victim either.
      if (!(await checkSessionToken(ctx, args.playerId, args.sessionToken))) {
        throw new Error("bad_session_token");
      }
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
      // Violation rule (user-set 2026-12-05, revised same day): the ONLY
      // cheating check is the score. Any account except the owner whose
      // best reaches 600 points or more is flagged as a cheater, its
      // points and coins are zeroed at once, and the client is told to
      // show the "PHÁT HIỆN GIAN LẬN" mark in the middle of this
      // player's screen and then kick them out to the home page
      // (cheating: true). The account itself is kept (zeroed), not
      // deleted — unlocks, maps and spending are left as they are. Gains
      // below 600 are never flagged, however fast they arrive: the old
      // rate rule (best/coins cannot grow faster than 1 per second) was
      // removed the same day because it falsely flagged a fresh account
      // when the app pushed another player's device save under the new
      // account's id (see the client-side adoption removal).
      const newBest = Math.max(current.best, args.best);
      if (
        newBest >= 600 &&
        !(await isProtectedPlayer(ctx, args.playerId))
      ) {
        console.warn(`[anti-cheat] flagged playerId=${args.playerId} (${current.name}): best ${newBest} >= 600`);
        await db
          .update(schema.players)
          .set({ best: 0, coins: 0, cheater: 1, updatedAt: new Date() })
          .where(eq(schema.players.id, args.playerId));
        return { player: { ...current, best: 0, coins: 0, cheater: true }, cheating: true };
      }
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
      sessionToken: z.string().max(64).optional(),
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
      if (!(await checkSessionToken(ctx, args.playerId, args.sessionToken))) {
        throw new Error("bad_session_token");
      }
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
      sessionToken: z.string().max(64).optional(),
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
      if (!(await checkSessionToken(ctx, args.playerId, args.sessionToken))) {
        throw new Error("bad_session_token");
      }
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
    response: z.object({ ok: z.boolean(), locked: z.boolean().optional() }),
    async handler(ctx, args): Promise<{ ok: boolean; locked?: boolean }> {
      if (await isLocked(ctx, ADMIN_ATTEMPT_KEY)) {
        return { ok: false, locked: true };
      }
      const ok = ADMIN_PASSWORD !== "" && args.password === ADMIN_PASSWORD;
      if (!ok) {
        if (ADMIN_PASSWORD !== "") {
          await recordFailedAttempt(ctx, ADMIN_ATTEMPT_KEY);
          await sleep(FAIL_DELAY_MS);
        }
        return { ok: false };
      }
      await clearAttempts(ctx, ADMIN_ATTEMPT_KEY);
      return { ok: true };
    },
  }),

  unlockAllCharacters: defineAction({
    description:
      "Admin action: with the correct admin password, unlocks all 195 characters AND all maps on the given player's profile (no coins, no chest). Returns status wrong_password when the password does not match.",
    request: z.object({
      playerId: z.number().int().positive(),
      password: z.string().max(32),
    }),
    response: z.object({
      status: z.enum(["ok", "wrong_password"]),
      player: profileSchema.nullable(),
    }),
    async handler(ctx, args): Promise<{ status: "ok" | "wrong_password"; player: Profile | null }> {
      // A locked admin key rejects without checking the password; this
      // response schema has no locked status, so it answers
      // wrong_password (the gate already shows the locked message).
      if (await isLocked(ctx, ADMIN_ATTEMPT_KEY)) {
        return { status: "wrong_password", player: null };
      }
      if (ADMIN_PASSWORD === "" || args.password !== ADMIN_PASSWORD) {
        if (ADMIN_PASSWORD !== "") {
          await recordFailedAttempt(ctx, ADMIN_ATTEMPT_KEY);
          await sleep(FAIL_DELAY_MS);
        }
        return { status: "wrong_password", player: null };
      }
      await clearAttempts(ctx, ADMIN_ATTEMPT_KEY);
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
      "Admin action: with the correct admin password, resets ONE player's progress to a brand-new state — best 0, coins 0, spent 0, only the free starter characters (Ronaldo, Messi, Lukaku, N-TP, Anh Phong, Oppa), only the Vietnam map, Ronaldo selected. Touches no other player. Returns status wrong_password when the password does not match, player_not_found when the id does not exist.",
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
      // Locked admin key: reject without checking the password (see
      // unlockAllCharacters — same wrong_password answer here).
      if (await isLocked(ctx, ADMIN_ATTEMPT_KEY)) {
        return { status: "wrong_password", player: null };
      }
      if (ADMIN_PASSWORD === "" || args.password !== ADMIN_PASSWORD) {
        if (ADMIN_PASSWORD !== "") {
          await recordFailedAttempt(ctx, ADMIN_ATTEMPT_KEY);
          await sleep(FAIL_DELAY_MS);
        }
        return { status: "wrong_password", player: null };
      }
      await clearAttempts(ctx, ADMIN_ATTEMPT_KEY);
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

  resetPlayerPassword: defineAction({
    description:
      "Admin action (owner-only, 2026-12-06): with the correct admin password, clears ONE player's login password (sets the stored hash to NULL) — no password is chosen for them and the old one is not needed. At their next login the player sets a new password once (after the correct name + birth date), exactly like an account created before passwords shipped. Nothing else about the player changes: points, coins, characters and maps are untouched, and the session token stays valid, so a player already in the game is not kicked out. The caller must be the protected owner account (proven by their session token); anyone else is answered exactly like a wrong admin password. Returns status wrong_password when the admin password does not match, player_not_found when the id does not exist.",
    request: z.object({
      playerId: z.number().int().positive(),
      // Owner-only (2026-12-06): the caller proves their identity with
      // the session token loginOrRegister issued for THEIR account.
      // Optional so a missing token fails in the handler as
      // wrong_password (not a zod 400) — same convention as syncProgress.
      callerId: z.number().int().positive(),
      sessionToken: z.string().max(64).optional(),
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
      // Locked admin key: reject without checking the password (see
      // unlockAllCharacters — same wrong_password answer here).
      if (await isLocked(ctx, ADMIN_ATTEMPT_KEY)) {
        return { status: "wrong_password", player: null };
      }
      // Owner-only (2026-12-06): only the protected owner account may
      // reset a login password — the reset section of the admin page is
      // visible only to the owner. The caller proves their identity with
      // the session token loginOrRegister issued for THEIR account.
      // Every failure here answers exactly like a wrong admin password:
      // no throttle counting, no delay, no signal revealing which check
      // failed, so the answer never leaks whether the caller is the
      // owner or whether the token was valid. With no protected owner
      // configured (PROTECTED_* env missing), isProtectedPlayer is false
      // for everyone and this can never succeed (fail closed).
      if (!(await checkSessionToken(ctx, args.callerId, args.sessionToken))) {
        return { status: "wrong_password", player: null };
      }
      if (!(await isProtectedPlayer(ctx, args.callerId))) {
        return { status: "wrong_password", player: null };
      }
      if (ADMIN_PASSWORD === "" || args.password !== ADMIN_PASSWORD) {
        if (ADMIN_PASSWORD !== "") {
          await recordFailedAttempt(ctx, ADMIN_ATTEMPT_KEY);
          await sleep(FAIL_DELAY_MS);
        }
        return { status: "wrong_password", player: null };
      }
      await clearAttempts(ctx, ADMIN_ATTEMPT_KEY);
      const db = ctx.db;
      const current = await loadProfile(ctx, args.playerId);
      if (!current) return { status: "player_not_found", player: null };
      await db
        .update(schema.players)
        .set({ passwordHash: null, updatedAt: new Date() })
        .where(eq(schema.players.id, args.playerId));
      ctx.invalidateQueries();
      return { status: "ok", player: await loadProfile(ctx, args.playerId) };
    },
  }),
} satisfies ActionsModule;
