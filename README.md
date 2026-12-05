# P-Phoenix — source export for Netlify + Turso

Exported 2026-12-04 from the Muse web artifact `p-phoenix-3`.
Secrets and personal data are **not** in these files — the admin password
and the protected owner identity are environment variables (see below),
and the one-time owner corrections are already applied to the live
database, so their actions were removed. Purpose: self-host the game the
same way P-POKER is hosted — static client + serverless functions on
Netlify, database on Turso.

## ⚠️ Admin password — environment variable, not in these files

The admin password is **not written anywhere in this export**. In
`server/src/actions.ts` the hardcoded constant was replaced with:

```ts
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "";
```

Before deploying, set the environment variable on the host:

- **Netlify:** Site settings → Environment variables → add
  `ADMIN_PASSWORD` = (the admin password the owner set for the in-game
  Quản trị page).
- **Local dev:** put `ADMIN_PASSWORD=...` in a local `.env` file (never
  commit it).

If the variable is missing, the admin page simply rejects every password —
nobody can unlock-all until it is set. Regular players never need it:
anyone can register and play; only the Quản trị page asks for it.

## 🔒 Protected owner account — environment variables, not in these files

The owner's account (name + birth date) additionally requires the admin
password on a fresh login. That identity is configured here, never written
in the source:

- `PROTECTED_NAME_KEY` = normalized name key, e.g. `thanh phong`
- `PROTECTED_DOB` = birth date as `DD/MM/YYYY`

Set both on Netlify (Site settings → Environment variables) before
deploying, or the owner-account protection will be off and a warning will
be logged. Local dev: put both in the local `.env` file (never commit it).

## What's in here

```
client/
  index.html            page shell (Baloo 2 font, dark)
  build.mjs             client build script (see "Porting notes")
  tsconfig.json
  src/
    main.tsx            React entry
    App.tsx             login gate, leaderboard, admin page shell
    api.ts              typed action client
    zodiac.ts           zodiac table for the login form
    theme.css           Tailwind v4 theme
    globals.d.ts        asset module declarations
    game/
      engine.ts         the whole game engine (~8,400 lines: scenes,
                        weather/effects, pole variants, coin economy,
                        daily rewards, music/SFX)
      GameStage.tsx     mounts the engine into React
      chars.ts          193-character roster
      scenes.ts         100-scene list
      game.css          all game styling
    assets/
      avatars/          193 character heads (001.webp … 193.webp)
      scenes/           100 scene backgrounds (webp)
      music/            5 background tracks (MP3, Kevin MacLeod,
                        CC BY 4.0 — credit line is on the home screen)
      sfx/              9 sound effects (MP3)
      logo-bird.png     locked phoenix head logo
      icon-*.png        app icons (64 / 180 / 192 / 512 / 1024)
      coin.png          the "P" coin (design #29)
server/
  tsconfig.json
  src/
    actions.ts          all server actions: loginOrRegister, getProfile,
                        getLeaderboard, syncProgress, verifyAdminPassword,
                        unlockAllCharacters, fixThanhPhongRecord
    schema.ts           Drizzle schema (players table)
database/
  schema.sql            players-table DDL for Turso (final state)
  players-data.json     current player data at export time (JSON)
  players-seed.sql      INSERT statements restoring that data
drizzle/                original migration history (0001, 0002) — kept for
                        reference; database/schema.sql is the same final
                        state flattened into one file
package.json            original dependency list (see "Porting notes")
tsconfig.base.json, bunfig.toml, bun.lock
icon.webp               app icon (WebP)
```

## Current player data (included)

One registered player at export time — **Thanh Phong**: best **2511**,
**298** coins, **all 100 characters unlocked**, selected character index
14, birth date 7/6/2004 (Gemini). Restore it on the new database:

```bash
turso db shell <your-db> < database/schema.sql
turso db shell <your-db> < database/players-seed.sql
```

(The seed was test-run against a scratch SQLite database and verified:
the row comes back with best 2511, coins 298, selected 14, 100 unlocked.)

## Porting notes — what still needs wiring for Netlify + Turso

This is a faithful source export, **not** a ready-to-deploy Netlify
project. The game code was written for the Muse artifact runtime, so
three things are tied to that platform's SDK (`@hatch/space-sdk`) and
need a thin adapter when self-hosting — the game logic itself does not
change:

1. **Client build** — `client/build.mjs` calls `buildClient()` from
   `@hatch/space-sdk/build`. Replace with any standard bundler (Vite or
   esbuild) using `client/src/main.tsx` as the entry; the game only uses
   the SDK for bundling and the action client.
2. **Server actions** — `server/src/actions.ts` uses `defineAction` and
   `ctx.db` from `@hatch/space-sdk`. Port each action to a Netlify
   Function (or one function dispatching on the action name, matching
   `client/src/api.ts`'s `{action, args}` POST shape). The handler bodies
   (validation, name-key rule, best-only-rises, admin check) copy over
   as-is.
3. **Database** — `ctx.db` is Drizzle over SQLite. On Turso use
   `drizzle-orm/libsql` with `@libsql/client`, pointed at the same
   `players` table (`server/src/schema.ts` works unchanged; Turso is
   SQLite-compatible). Connection comes from the usual Turso env vars
   (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`) on Netlify.

Also set `ADMIN_PASSWORD` on Netlify as described above.

## Not included

- `node_modules` and build output (`dist/`) — rebuild from source.
- The Muse platform shell (hosting header, auth, sandbox) — not part of
  the game.
- The original `created_at`/`updated_at` timestamps of the player row —
  the game's API doesn't expose them; the seed uses the export time.
