import "server-only";
import type { ModelView } from "@/lib/model-types";
import type { GraderSpec, RenderedCase } from "@/lib/suite-types";
import { detectTells } from "@/lib/tells";
import { runCodeTests } from "./code-runner";
import { runJudgePanel, type JudgeSpend } from "./judge";
import { loadTellConfig } from "./tells";

export interface GradeResult {
  graderId: string;
  graderType: string;
  weight: number;
  /** 0–1 */
  score: number;
  pass: boolean;
  details?: Record<string, unknown>;
  cost: number;
  /** The grader couldn't run (missing judges, Docker off…). Left out of the item's score. */
  failed?: boolean;
  /** Billed calls the grader made, for the spend ledger. */
  spend?: JudgeSpend[];
}

export interface GradeContext {
  candidate?: ModelView;
  /** The run's judge panel, resolved and runnable. */
  judges: ModelView[];
  /** Every model, for graders that name their own judges. */
  models: Map<string, ModelView>;
  signal?: AbortSignal;
}

interface GradeInput {
  output: string;
  testCase: RenderedCase;
  ctx: GradeContext;
}

type Grader = (spec: GraderSpec, input: GradeInput) => Promise<Omit<GradeResult, "graderId" | "graderType" | "weight">>;

const str = (v: unknown, fallback = ""): string => (v === undefined || v === null ? fallback : String(v));
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

const pass = (ok: boolean, details?: Record<string, unknown>) => ({ score: ok ? 1 : 0, pass: ok, details, cost: 0 });

/** Judges a grader asks for by name, or the run's panel. */
export function judgesFor(spec: GraderSpec, ctx: Pick<GradeContext, "judges" | "models">): ModelView[] {
  if (Array.isArray(spec.judges) && spec.judges.length) return spec.judges.map((id) => ctx.models.get(String(id))).filter((m): m is ModelView => !!m && m.available);
  return ctx.judges;
}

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

  /** Options: maxPer1000 (score hits 0 here, default 15), passBelow (default 4). */
  async "ai-tells"(spec, { output }) {
    const { config, compiled } = loadTellConfig();
    const r = detectTells(output, config, compiled.compiled);
    const max = typeof spec.maxPer1000 === "number" ? spec.maxPer1000 : 15;
    const passBelow = typeof spec.passBelow === "number" ? spec.passBelow : 4;
    return {
      score: Math.max(0, Math.min(1, 1 - r.per1000 / max)),
      pass: r.per1000 <= passBelow,
      details: {
        per1000: r.per1000,
        rating: r.rating,
        words: r.words,
        tells: r.rules.filter((x) => x.counted > 0).map((x) => ({ id: x.id, label: x.label, category: x.category, count: x.counted })),
      },
      cost: 0,
    };
  },

  /** Options: rubric (list of {name, description, weight}), judges (model IDs), reference, instructions, passAt (0–1, default 0.7). */
  async judge(spec, { output, testCase, ctx }) {
    const judges = judgesFor(spec, ctx);
    if (!judges.length) return { score: 0, pass: false, cost: 0, failed: true, details: { error: "No judges available. Pick a judge panel in Settings, or name runnable judges in the suite." } };
    if (!ctx.candidate) return { score: 0, pass: false, cost: 0, failed: true, details: { error: "No candidate model in context." } };
    const r = await runJudgePanel({ judges, candidate: ctx.candidate, spec, testCase, answer: output, signal: ctx.signal });
    const passAt = typeof spec.passAt === "number" ? spec.passAt : 0.7;
    const details = { verdicts: r.verdicts, criteria: r.criteria, spread: +r.spread.toFixed(2) };
    if (r.score == null) return { score: 0, pass: false, cost: r.cost, spend: r.spend, failed: true, details: { ...details, error: r.verdicts.map((v) => `${v.name}: ${v.error}`).join(" · ") } };
    return { score: r.score, pass: r.score >= passAt, cost: r.cost, spend: r.spend, details };
  },

  /** Options: language (python | javascript), tests (code), timeoutSec (default 20). */
  async "code-tests"(spec, { output, ctx }) {
    const r = await runCodeTests({ answer: output, language: str(spec.language, "python"), tests: str(spec.tests), timeoutSec: typeof spec.timeoutSec === "number" ? spec.timeoutSec : 20, signal: ctx.signal });
    if (r.infraError) return { score: 0, pass: false, cost: 0, failed: true, details: { error: r.infraError } };
    return {
      score: r.total ? r.passed / r.total : 0,
      pass: r.total > 0 && r.passed === r.total,
      cost: 0,
      details: { passed: r.passed, total: r.total, tests: r.tests, stderr: r.stderr, timedOut: r.timedOut, extracted: r.extracted, ms: r.ms },
    };
  },
};

export const GRADER_TYPES = Object.keys(GRADERS);
export const JUDGE_GRADER = "judge";

export async function gradeOutput(output: string, testCase: RenderedCase, ctx: GradeContext): Promise<{ results: GradeResult[]; score: number | null }> {
  const results = await Promise.all(
    testCase.graders.map(async (spec): Promise<GradeResult> => {
      const g = GRADERS[spec.type];
      const base = { graderId: spec.id ?? spec.type, graderType: spec.type, weight: spec.weight ?? 1 };
      if (!g) return { ...base, score: 0, pass: false, cost: 0, failed: true, details: { error: `Unknown grader type "${spec.type}". Known: ${GRADER_TYPES.join(", ")}.` } };
      try {
        return { ...base, ...(await g(spec, { output, testCase, ctx })) };
      } catch (err) {
        return { ...base, score: 0, pass: false, cost: 0, failed: true, details: { error: err instanceof Error ? err.message : String(err) } };
      }
    }),
  );
  const counted = results.filter((r) => !r.failed);
  const totalWeight = counted.reduce((s, r) => s + r.weight, 0);
  const score = totalWeight > 0 ? counted.reduce((s, r) => s + r.score * r.weight, 0) / totalWeight : null;
  return { results, score };
}
