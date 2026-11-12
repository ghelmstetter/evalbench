import "server-only";
import type { GraderSpec, RenderedCase } from "@/lib/suite-types";

export interface GradeResult {
  graderId: string;
  graderType: string;
  weight: number;
  /** 0–1 */
  score: number;
  pass: boolean;
  details?: Record<string, unknown>;
  cost: number;
}

interface GradeInput {
  output: string;
  testCase: RenderedCase;
}

type Grader = (spec: GraderSpec, input: GradeInput) => Promise<Omit<GradeResult, "graderId" | "graderType" | "weight">>;

const str = (v: unknown, fallback = ""): string => (v === undefined || v === null ? fallback : String(v));
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

const pass = (ok: boolean, details?: Record<string, unknown>) => ({ score: ok ? 1 : 0, pass: ok, details, cost: 0 });

const GRADERS: Record<string, Grader> = {
  async contains(spec, { output }) {
    const value = str(spec.value);
    const cs = spec.caseSensitive === true;
    const ok = value !== "" && (cs ? output.includes(value) : output.toLowerCase().includes(value.toLowerCase()));
    return pass(ok, { value });
  },
  async "not-contains"(spec, { output }) {
    const value = str(spec.value);
    const cs = spec.caseSensitive === true;
    const found = value !== "" && (cs ? output.includes(value) : output.toLowerCase().includes(value.toLowerCase()));
    return pass(!found, { value });
  },
  async regex(spec, { output }) {
    const re = new RegExp(str(spec.pattern), str(spec.flags, "i"));
    return pass(re.test(output), { pattern: str(spec.pattern) });
  },
  async "word-count"(spec, { output }) {
    const n = words(output);
    const min = typeof spec.min === "number" ? spec.min : 0;
    const max = typeof spec.max === "number" ? spec.max : Infinity;
    return pass(n >= min && n <= max, { words: n, min, max: Number.isFinite(max) ? max : null });
  },
};

export const GRADER_TYPES = Object.keys(GRADERS);

export async function gradeOutput(output: string, testCase: RenderedCase): Promise<{ results: GradeResult[]; score: number | null }> {
  const results: GradeResult[] = [];
  for (const spec of testCase.graders) {
    const g = GRADERS[spec.type];
    const base = { graderId: spec.id ?? spec.type, graderType: spec.type, weight: spec.weight ?? 1 };
    if (!g) {
      results.push({ ...base, score: 0, pass: false, cost: 0, details: { error: `Unknown grader type "${spec.type}"` } });
      continue;
    }
    try {
      results.push({ ...base, ...(await g(spec, { output, testCase })) });
    } catch (err) {
      results.push({ ...base, score: 0, pass: false, cost: 0, details: { error: err instanceof Error ? err.message : String(err) } });
    }
  }
  const totalWeight = results.reduce((s, r) => s + r.weight, 0);
  const score = totalWeight > 0 ? results.reduce((s, r) => s + r.score * r.weight, 0) / totalWeight : null;
  return { results, score };
}
