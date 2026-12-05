// Shared Turso (libSQL) access for the Netlify Functions.
// Env vars (set in Netlify, never in code): TURSO_DATABASE_URL, TURSO_AUTH_TOKEN.
// Adapted from the P-POKER deploy (netlify/shared/db.js); P-POKER used the
// raw @libsql client, P-Phoenix uses Drizzle over it because the ported
// actions are written against a Drizzle database instance.
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "../../server/src/schema";

let db: ReturnType<typeof drizzle> | null = null;

export function getDb() {
  if (!db) {
    const url = process.env.TURSO_DATABASE_URL;
    const authToken = process.env.TURSO_AUTH_TOKEN;
    if (!url) throw new Error("TURSO_DATABASE_URL is not set");
    db = drizzle(createClient({ url, authToken }), { schema });
  }
  return db;
}
