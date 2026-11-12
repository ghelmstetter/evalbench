import "server-only";
import path from "node:path";
import fs from "node:fs";
import { createClient } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import * as schema from "./schema";

export type Db = LibSQLDatabase<typeof schema>;

const DATA_DIR = path.join(process.cwd(), "data");
const DB_FILE = process.env.HARNESS_DB_FILE ?? path.join(DATA_DIR, "harness.db");

// Keep one connection across hot reloads in dev.
const g = globalThis as unknown as { __harnessDb?: Promise<Db> };

async function open(): Promise<Db> {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const client = createClient({ url: "file:" + DB_FILE.replace(/\\/g, "/") });
  await client.execute("PRAGMA journal_mode = WAL");
  await client.execute("PRAGMA foreign_keys = ON");
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  return db;
}

export function getDb(): Promise<Db> {
  if (!g.__harnessDb) {
    g.__harnessDb = open().catch((err) => {
      g.__harnessDb = undefined;
      throw err;
    });
  }
  return g.__harnessDb;
}

export { schema };
