import "server-only";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { createClient } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import * as schema from "./schema";

export type Db = LibSQLDatabase<typeof schema>;

/**
 * The database lives in the user's app-data folder, not the project folder: the dev
 * server watches the project, and SQLite touches its files on every read, which made
 * the browser reload in a loop. Set HARNESS_DB_FILE to put it somewhere else.
 */
function defaultDataDir(): string {
  const home = os.homedir();
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), "evalbench");
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support", "evalbench");
  return path.join(process.env.XDG_DATA_HOME ?? path.join(home, ".local", "share"), "evalbench");
}

/**
 * The demo build (NEXT_PUBLIC_DEMO_MODE=true) serves a snapshot shipped in demo/.
 * Serverless filesystems are read-only except the temp folder, so it's copied there
 * on first use; writes are blocked anyway, and a fresh instance starts from the snapshot.
 */
const DEMO = process.env.NEXT_PUBLIC_DEMO_MODE === "true";
export const DEMO_SNAPSHOT_DIR = path.join(process.cwd(), "demo");

export const DB_FILE = DEMO ? path.join(os.tmpdir(), "evalbench-demo", "harness.db") : process.env.HARNESS_DB_FILE?.trim() || path.join(defaultDataDir(), "harness.db");
/** Generated images and other files live next to the database. */
export const DATA_DIR = path.dirname(DB_FILE);
const LEGACY_DB = path.join(process.cwd(), "data", "harness.db");
const MIGRATIONS = path.join(process.cwd(), "drizzle");
const JOURNAL = path.join(MIGRATIONS, "meta", "_journal.json");

// Keep one connection across hot reloads in dev.
const g = globalThis as unknown as { __harnessDb?: Promise<Db>; __harnessMigrated?: number };

const journalStamp = () => {
  try {
    return fs.statSync(JOURNAL).mtimeMs;
  } catch {
    return 0;
  }
};

function copyDemoSnapshot() {
  const src = path.join(DEMO_SNAPSHOT_DIR, "harness.db");
  if (!fs.existsSync(src)) throw new Error("Demo mode is on, but demo/harness.db is missing. Create it with `npm run export-demo`.");
  if (!fs.existsSync(DB_FILE)) fs.copyFileSync(src, DB_FILE);
  const images = path.join(DEMO_SNAPSHOT_DIR, "images");
  if (fs.existsSync(images)) fs.cpSync(images, path.join(DATA_DIR, "images"), { recursive: true, force: false });
}

async function open(): Promise<Db> {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  if (DEMO) copyDemoSnapshot();
  // One-time move from the old location inside the project.
  if (!fs.existsSync(DB_FILE) && fs.existsSync(LEGACY_DB)) {
    for (const suffix of ["", "-wal", "-shm"]) if (fs.existsSync(LEGACY_DB + suffix)) fs.copyFileSync(LEGACY_DB + suffix, DB_FILE + suffix);
  }
  const client = createClient({ url: "file:" + DB_FILE.replace(/\\/g, "/") });
  await client.execute("PRAGMA journal_mode = WAL");
  await client.execute("PRAGMA foreign_keys = ON");
  // The dev server and the command-line runner can write at the same time.
  await client.execute("PRAGMA busy_timeout = 5000");
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  g.__harnessMigrated = journalStamp();
  return db;
}

export async function getDb(): Promise<Db> {
  if (!g.__harnessDb) {
    g.__harnessDb = open().catch((err) => {
      g.__harnessDb = undefined;
      throw err;
    });
    return g.__harnessDb;
  }
  const db = await g.__harnessDb;
  // A new migration was generated while the dev server was running: apply it.
  if (process.env.NODE_ENV !== "production") {
    const stamp = journalStamp();
    if (stamp !== g.__harnessMigrated) {
      g.__harnessMigrated = stamp;
      await migrate(db, { migrationsFolder: MIGRATIONS });
    }
  }
  return db;
}

export { schema };
