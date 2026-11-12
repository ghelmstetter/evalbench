import "server-only";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";
import { SuiteSpec, type LoadedSuite, type RenderedCase, type SuiteLoadError, type ChatMessage } from "@/lib/suite-types";

export const SUITES_DIR = process.env.EVALBENCH_SUITES_DIR ?? path.join(process.cwd(), "suites");

/** Fill `{{name}}` placeholders. Unknown names are left in place and reported. */
export function renderTemplate(tpl: string, vars: Record<string, string>, missing: Set<string>): string {
  return tpl.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (whole, name: string) => {
    if (name in vars) return vars[name];
    missing.add(name);
    return whole;
  });
}

function loadFile(file: string): LoadedSuite {
  const raw = fs.readFileSync(file, "utf8");
  const parsed = SuiteSpec.safeParse(YAML.parse(raw));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`${issue.path.join(".") || "(root)"}: ${issue.message}`);
  }
  const s = parsed.data;
  const warnings: string[] = [];

  const fixtureVars: Record<string, string> = {};
  for (const [name, rel] of Object.entries(s.fixtures)) {
    const p = path.resolve(SUITES_DIR, rel);
    if (!p.startsWith(path.resolve(SUITES_DIR))) throw new Error(`fixture "${name}" points outside the suites folder`);
    if (!fs.existsSync(p)) throw new Error(`fixture "${name}" not found: ${rel}`);
    fixtureVars[name] = fs.readFileSync(p, "utf8").trim();
  }

  const seen = new Set<string>();
  const cases: RenderedCase[] = s.cases.map((c) => {
    if (seen.has(c.id)) throw new Error(`duplicate case id "${c.id}"`);
    seen.add(c.id);
    const vars: Record<string, string> = {};
    for (const [k, v] of Object.entries({ ...s.vars, ...c.vars })) vars[k] = String(v);
    Object.assign(vars, fixtureVars);
    if (c.expected !== undefined) vars.expected = c.expected;

    const missing = new Set<string>();
    const sys = c.system ?? s.defaults.system;
    const messages: ChatMessage[] = c.messages
      ? c.messages.map((m) => ({ role: m.role, content: renderTemplate(m.content, vars, missing) }))
      : [{ role: "user", content: renderTemplate(c.prompt!, vars, missing) }];
    if (messages.at(-1)?.role !== "user") warnings.push(`case "${c.id}": the last message should be from the user`);

    const graders = [...s.graders, ...c.graders].map((g, i) => {
      const filled = JSON.parse(renderTemplate(JSON.stringify(g), Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, JSON.stringify(v).slice(1, -1)])), missing));
      return { ...filled, id: g.id ?? `${g.type}-${i + 1}` };
    });
    if (missing.size) warnings.push(`case "${c.id}": no value for ${[...missing].map((m) => `{{${m}}}`).join(", ")}`);

    return {
      id: c.id,
      title: c.title ?? c.id,
      system: sys ? renderTemplate(sys, vars, missing) : undefined,
      messages,
      expected: c.expected,
      tags: c.tags,
      graders,
      maxOutputTokens: c.maxOutputTokens ?? s.defaults.maxOutputTokens,
      temperature: s.defaults.temperature,
      vars,
    };
  });

  const hash = crypto
    .createHash("sha256")
    .update(JSON.stringify(cases.map(({ id, system, messages, graders, maxOutputTokens, temperature }) => ({ id, system, messages, graders, maxOutputTokens, temperature }))))
    .digest("hex")
    .slice(0, 12);

  return {
    id: s.id,
    name: s.name,
    description: s.description,
    category: s.category,
    version: s.version,
    file: path.relative(SUITES_DIR, file).replace(/\\/g, "/"),
    hash,
    expectedOutputTokens: s.defaults.expectedOutputTokens,
    cases,
    warnings,
  };
}

export function loadSuites(): { suites: LoadedSuite[]; errors: SuiteLoadError[] } {
  const suites: LoadedSuite[] = [];
  const errors: SuiteLoadError[] = [];
  if (!fs.existsSync(SUITES_DIR)) return { suites, errors };
  const files = fs
    .readdirSync(SUITES_DIR, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.ya?ml$/i.test(f) && !f.replace(/\\/g, "/").startsWith("fixtures/"))
    .sort();
  const ids = new Map<string, string>();
  for (const rel of files) {
    const file = path.join(SUITES_DIR, rel);
    try {
      const suite = loadFile(file);
      if (ids.has(suite.id)) throw new Error(`suite id "${suite.id}" is already used by ${ids.get(suite.id)}`);
      ids.set(suite.id, suite.file);
      suites.push(suite);
    } catch (err) {
      errors.push({ file: rel.replace(/\\/g, "/"), error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { suites, errors };
}

export function getSuites(ids: string[]): LoadedSuite[] {
  const { suites } = loadSuites();
  return ids.map((id) => {
    const s = suites.find((x) => x.id === id);
    if (!s) throw new Error(`Unknown suite "${id}"`);
    return s;
  });
}
