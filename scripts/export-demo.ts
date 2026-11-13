/**
 * Build the demo snapshot (demo/harness.db and demo/images/) from your local
 * results, for the read-only Vercel demo.
 *
 *   npm run export-demo                      every finished run
 *   npm run export-demo -- --runs r1,r2      just these runs
 *   npm run export-demo -- --with-datasets   include fine-tuning datasets and jobs
 *   npm run export-demo -- --allow-local     skip the private-file check (careful)
 *
 * Privacy: prompts are saved with each run, so a run of a suite that used a
 * private fixture (like fixtures/cover-letters/resume.local.md) contains that
 * file's text. The export stops if any .local file's text shows up in what it
 * would publish. Datasets stay out unless you ask for them. API keys are never
 * stored in the database, so there are none to leak.
 */
import fs from "node:fs";
import path from "node:path";
import { createClient, type Client, type InValue } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { DB_FILE } from "../src/db";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const ROOT = process.cwd();
const OUT = path.resolve(ROOT, opt("out") ?? "demo");
const DEST = path.join(OUT, "harness.db");
const SUITES = path.join(ROOT, "suites");
const IMAGES_SRC = path.join(path.dirname(DB_FILE), "images");

const red = (s: string) => `\x1b[31m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

async function rows(c: Client, sql: string, params: InValue[] = []) {
  return (await c.execute({ sql, args: params })).rows as unknown as Record<string, InValue>[];
}

/** Copy rows into the same table in the destination. */
async function copy(dest: Client, table: string, list: Record<string, InValue>[]) {
  if (!list.length) return 0;
  const cols = Object.keys(list[0]);
  const sql = `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`;
  for (let i = 0; i < list.length; i += 200) await dest.batch(list.slice(i, i + 200).map((r) => ({ sql, args: cols.map((c) => r[c] ?? null) })), "write");
  return list.length;
}

const inList = (ids: string[]) => ids.map(() => "?").join(",") || "''";

/** Distinctive snippets of every private .local file in the suites folder. */
function privateSnippets(): { file: string; snippet: string }[] {
  if (!fs.existsSync(SUITES)) return [];
  const out: { file: string; snippet: string }[] = [];
  for (const rel of fs.readdirSync(SUITES, { recursive: true, encoding: "utf8" })) {
    if (!/\.local\.[^/\\]+$/.test(rel)) continue;
    const text = fs.readFileSync(path.join(SUITES, rel), "utf8").replace(/\r\n?/g, "\n");
    // A few spread-out lines long enough to be distinctive.
    const lines = text.split("\n").map((l) => l.trim()).filter((l) => l.length >= 25);
    for (let i = 0; i < lines.length; i += Math.max(1, Math.floor(lines.length / 6))) out.push({ file: rel.replace(/\\/g, "/"), snippet: lines[i].slice(0, 80) });
  }
  return out;
}

async function main() {
  if (!fs.existsSync(DB_FILE)) throw new Error(`No local database at ${DB_FILE}. Run some suites first.`);
  const src = createClient({ url: "file:" + DB_FILE.replace(/\\/g, "/") });

  // Which runs.
  const wanted = opt("runs")?.split(",").map((s) => s.trim()).filter(Boolean);
  let runs = wanted?.length
    ? await rows(src, `SELECT * FROM runs WHERE id IN (${inList(wanted)})`, wanted)
    : await rows(src, `SELECT * FROM runs WHERE status IN ('completed', 'budget_stopped')`);
  if (!flag("with-datasets")) runs = runs.filter((r) => !String(r.suites).includes('"id":"exp-'));
  if (!runs.length) throw new Error("No runs to export.");
  const runIds = runs.map((r) => String(r.id));
  const items = await rows(src, `SELECT * FROM run_items WHERE run_id IN (${inList(runIds)})`, runIds);
  const scores = await rows(src, `SELECT * FROM scores WHERE run_id IN (${inList(runIds)})`, runIds);
  const itemIds = new Set(items.map((i) => String(i.id)));
  const votes = (await rows(src, `SELECT * FROM arena_votes`)).filter((v) => itemIds.has(String(v.item_a)) && itemIds.has(String(v.item_b)));
  const spend = await rows(src, `SELECT * FROM spend_ledger WHERE run_id IN (${inList(runIds)})`, runIds);
  const models = await rows(src, `SELECT * FROM models`);
  const settings = await rows(src, `SELECT * FROM settings WHERE key IN ('judges', 'budgets')`);
  let datasets: Record<string, InValue>[] = [];
  let examples: Record<string, InValue>[] = [];
  let jobs: Record<string, InValue>[] = [];
  if (flag("with-datasets")) {
    datasets = await rows(src, `SELECT * FROM datasets`);
    examples = await rows(src, `SELECT * FROM dataset_examples`);
    jobs = await rows(src, `SELECT * FROM training_jobs`);
  }

  // Privacy check: no private file's text in anything we'd publish.
  if (!flag("allow-local")) {
    const haystack = [runs.map((r) => r.suites).join("\n"), items.map((i) => i.output ?? "").join("\n"), examples.map((e) => `${e.input}${e.output}`).join("\n")].join("\n");
    const hits = privateSnippets().filter((s) => haystack.includes(s.snippet) || haystack.includes(JSON.stringify(s.snippet).slice(1, -1)));
    if (hits.length) {
      const files = [...new Set(hits.map((h) => h.file))];
      const leaking = runs.filter((r) => hits.some((h) => String(r.suites).includes(JSON.stringify(h.snippet).slice(1, -1)))).map((r) => `${r.id} (${r.name})`);
      console.error(red(`Stopped: text from your private files would be published:\n  ${files.join("\n  ")}`));
      if (leaking.length) console.error(`Runs that contain it:\n  ${leaking.join("\n  ")}`);
      console.error("Leave those runs out with --runs, re-run the suite with the sample files, or pass --allow-local if you mean it.");
      process.exit(1);
    }
  }

  // A fresh database with the current schema.
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of [DEST, `${DEST}-wal`, `${DEST}-shm`]) if (fs.existsSync(f)) fs.rmSync(f);
  const dest = createClient({ url: "file:" + DEST.replace(/\\/g, "/") });
  await migrate(drizzle(dest), { migrationsFolder: path.join(ROOT, "drizzle") });

  const counts: Record<string, number> = {};
  counts.models = await copy(dest, "models", models);
  counts.runs = await copy(dest, "runs", runs);
  counts.run_items = await copy(dest, "run_items", items);
  counts.scores = await copy(dest, "scores", scores);
  counts.arena_votes = await copy(dest, "arena_votes", votes);
  // Let the destination number the ledger rows itself.
  counts.spend_ledger = await copy(dest, "spend_ledger", spend.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== "id"))));
  counts.settings = await copy(dest, "settings", settings);
  counts.datasets = await copy(dest, "datasets", datasets);
  counts.dataset_examples = await copy(dest, "dataset_examples", examples);
  counts.training_jobs = await copy(dest, "training_jobs", jobs);
  await dest.execute("VACUUM");
  dest.close();

  // Images the exported answers show.
  const imgOut = path.join(OUT, "images");
  fs.rmSync(imgOut, { recursive: true, force: true });
  let images = 0;
  for (const it of items) {
    if (!it.images) continue;
    for (const img of JSON.parse(String(it.images)) as { file: string }[]) {
      const from = path.join(IMAGES_SRC, img.file);
      if (!fs.existsSync(from)) continue;
      fs.mkdirSync(imgOut, { recursive: true });
      fs.copyFileSync(from, path.join(imgOut, img.file));
      images++;
    }
  }

  const size = fs.statSync(DEST).size;
  console.log(`Wrote ${path.relative(ROOT, DEST)} (${(size / 1024 / 1024).toFixed(1)} MB) and ${images} images.`);
  for (const [t, n] of Object.entries(counts)) if (n) console.log(dim(`  ${t.padEnd(18)} ${n}`));
  console.log("Commit the demo/ folder; the Vercel build serves it with NEXT_PUBLIC_DEMO_MODE=true.");
}

main().catch((err) => {
  console.error(red(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
