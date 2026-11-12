import "server-only";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { compileRules, type TellConfig } from "@/lib/tells";

export const TELLS_FILE = process.env.EVALBENCH_TELLS_FILE ?? path.join(process.cwd(), "config", "ai-tells.yaml");

let cache: { mtime: number; config: TellConfig; compiled: ReturnType<typeof compileRules> } | null = null;

/** Reads config/ai-tells.yaml, re-reading only when it changes. */
export function loadTellConfig(): { config: TellConfig; compiled: ReturnType<typeof compileRules> } {
  const mtime = fs.statSync(TELLS_FILE).mtimeMs;
  if (cache && cache.mtime === mtime) return cache;
  const raw = YAML.parse(fs.readFileSync(TELLS_FILE, "utf8")) as Partial<TellConfig>;
  const config: TellConfig = { categories: raw.categories ?? {}, rules: raw.rules ?? [], metrics: raw.metrics ?? {} };
  cache = { mtime, config, compiled: compileRules(config) };
  return cache;
}
