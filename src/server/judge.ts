import "server-only";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { generateText, Output } from "ai";
import { z } from "zod";
import { getDb, schema } from "@/db";
import type { ModelView } from "@/lib/model-types";
import type { GraderSpec, RenderedCase } from "@/lib/suite-types";
import { describeError, languageModel } from "./call-model";
import { mockJudge } from "./mock-models";
import { priceOf } from "./pricing";

export interface Criterion {
  name: string;
  description: string;
  weight: number;
}

export interface JudgeSpend {
  modelId: string;
  providerId: string;
  cost: number;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface JudgeVerdict {
  modelId: string;
  name: string;
  lab: string;
  /** Judge and candidate come from the same lab, so the judge may favor it. */
  sameLab: boolean;
  /** Left out of the panel average (same lab, while other judges exist). */
  excluded: boolean;
  /** 0–1 */
  score: number | null;
  criteria: { name: string; score: number; reason: string }[];
  comment: string;
  cost: number | null;
  cached: boolean;
  error?: string;
}

export const JUDGE_SCALE = 10;
const JUDGE_MAX_OUTPUT = 1200;
/** Bump when the judge prompt changes, so cached verdicts aren't reused. */
const PROMPT_VERSION = 2;

export function parseRubric(spec: GraderSpec): Criterion[] {
  const raw = Array.isArray(spec.rubric) ? spec.rubric : [];
  const list = raw
    .map((c: unknown): Criterion | null => {
      if (typeof c === "string") return { name: c, description: "", weight: 1 };
      if (c && typeof c === "object" && "name" in c) {
        const o = c as { name: unknown; description?: unknown; weight?: unknown };
        return { name: String(o.name), description: o.description ? String(o.description) : "", weight: typeof o.weight === "number" && o.weight > 0 ? o.weight : 1 };
      }
      return null;
    })
    .filter((c): c is Criterion => !!c);
  return list.length ? list : [{ name: "Overall quality", description: "How well the answer does what was asked.", weight: 1 }];
}

function judgePrompt(spec: GraderSpec, testCase: RenderedCase, answer: string, rubric: Criterion[]) {
  const task = [testCase.system ? `[System prompt]\n${testCase.system}` : null, ...testCase.messages.map((m) => `[${m.role === "user" ? "User" : "Assistant"}]\n${m.content}`)].filter(Boolean).join("\n\n");
  const reference = typeof spec.reference === "string" && spec.reference.trim() ? `\n\n<reference>\nA strong answer, for comparison (the answer doesn't need to match it):\n${spec.reference}\n</reference>` : "";
  const extra = typeof spec.instructions === "string" && spec.instructions.trim() ? `\n\nAdditional instructions from the evaluator:\n${spec.instructions}` : "";
  const system = `You are a demanding, fair evaluator of AI-written answers. Score each criterion from 1 to ${JUDGE_SCALE}:
1-2 fails badly, 3-4 weak, 5-6 adequate, 7-8 good, 9-10 excellent with nothing meaningful to improve.
Use the whole scale. Judge what is on the page, not effort or length; longer is not better. Penalize invented facts, ignoring instructions, padding and generic filler. Give a one or two sentence reason for each score, citing specifics.${extra}`;
  const prompt = `<task>
${task}
</task>${reference}

<answer>
${answer}
</answer>

<criteria>
${rubric.map((c, i) => `${i + 1}. ${c.name}${c.description ? `: ${c.description}` : ""}`).join("\n")}
</criteria>

Score the answer on every criterion, using the exact criterion names.`;
  return { system, prompt };
}

const VerdictSchema = z.object({
  criteria: z.array(z.object({ name: z.string(), score: z.number(), reason: z.string() })),
  comment: z.string().describe("One sentence overall verdict."),
});

/** Most one judge call could cost: the prompt plus a full-length verdict. */
export function judgeWorstCost(judge: ModelView, promptTokens: number): number {
  return priceOf(judge, promptTokens + 450, JUDGE_MAX_OUTPUT) ?? 0;
}
export function judgeLikelyCost(judge: ModelView, promptTokens: number): number {
  return priceOf(judge, promptTokens + 450, 350) ?? 0;
}

async function oneJudge(judge: ModelView, candidate: ModelView, spec: GraderSpec, testCase: RenderedCase, answer: string, rubric: Criterion[], signal?: AbortSignal): Promise<{ verdict: JudgeVerdict; spend: JudgeSpend | null }> {
  const { system, prompt } = judgePrompt(spec, testCase, answer, rubric);
  const key = crypto.createHash("sha256").update(JSON.stringify({ v: PROMPT_VERSION, j: judge.id, system, prompt })).digest("hex");
  const db = await getDb();
  const base = { modelId: judge.id, name: judge.name, lab: judge.lab, sameLab: judge.lab === candidate.lab && judge.lab !== "mock", excluded: false };

  let parsed: z.infer<typeof VerdictSchema>;
  let cost: number | null = null;
  let cached = false;
  let spend: JudgeSpend | null = null;

  const [hit] = await db.select().from(schema.responseCache).where(eq(schema.responseCache.key, key));
  try {
    if (hit) {
      parsed = VerdictSchema.parse(JSON.parse(hit.output));
      cost = priceOf(judge, hit.inputTokens ?? 0, hit.outputTokens ?? 0);
      cached = true;
    } else {
      const started = performance.now();
      let inputTokens: number | null;
      let outputTokens: number | null;
      if (judge.providerId === "mock") {
        const r = await mockJudge(rubric, answer, testCase, signal);
        parsed = r.verdict;
        inputTokens = Math.ceil((system.length + prompt.length) / 4);
        outputTokens = Math.ceil(JSON.stringify(r.verdict).length / 4);
      } else {
        const r = await generateText({
          model: languageModel(judge.providerId, judge.modelId),
          instructions: system,
          prompt,
          output: Output.object({ schema: VerdictSchema }),
          temperature: 0,
          maxOutputTokens: JUDGE_MAX_OUTPUT,
          maxRetries: 4,
          abortSignal: signal,
        });
        parsed = r.output;
        inputTokens = r.usage.inputTokens ?? null;
        outputTokens = r.usage.outputTokens ?? null;
      }
      cost = priceOf(judge, inputTokens ?? 0, outputTokens ?? 0);
      spend = { modelId: judge.id, providerId: judge.providerId, cost: cost ?? 0, inputTokens, outputTokens };
      await db
        .insert(schema.responseCache)
        .values({ key, modelId: judge.id, output: JSON.stringify(parsed), finishReason: "stop", inputTokens, outputTokens, reasoningTokens: null, latencyMs: Math.round(performance.now() - started), ttftMs: null, createdAt: new Date() })
        .onConflictDoNothing();
    }
  } catch (err) {
    return { verdict: { ...base, score: null, criteria: [], comment: "", cost: null, cached: false, error: describeError(err) }, spend };
  }

  // Match the judge's criteria back to the rubric by name, in rubric order.
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const criteria = rubric.map((c, i) => {
    const found = parsed.criteria.find((x) => norm(x.name) === norm(c.name)) ?? parsed.criteria[i];
    const s = Math.max(1, Math.min(JUDGE_SCALE, Number(found?.score) || 1));
    return { name: c.name, score: s, reason: found?.reason ?? "" };
  });
  const totalW = rubric.reduce((s, c) => s + c.weight, 0);
  const weighted = criteria.reduce((s, c, i) => s + ((c.score - 1) / (JUDGE_SCALE - 1)) * rubric[i].weight, 0) / totalW;
  return { verdict: { ...base, score: weighted, criteria, comment: parsed.comment, cost, cached }, spend };
}

/** Ask every judge on the panel, in parallel, and average their scores. */
export async function runJudgePanel(opts: { judges: ModelView[]; candidate: ModelView; spec: GraderSpec; testCase: RenderedCase; answer: string; signal?: AbortSignal }) {
  const rubric = parseRubric(opts.spec);
  const results = await Promise.all(opts.judges.map((j) => oneJudge(j, opts.candidate, opts.spec, opts.testCase, opts.answer, rubric, opts.signal)));
  const verdicts = results.map((r) => r.verdict);
  const spend = results.map((r) => r.spend).filter((s): s is JudgeSpend => !!s);

  // Leave out judges from the candidate's own lab when someone else can judge.
  const independent = verdicts.filter((v) => !v.sameLab && v.score != null);
  for (const v of verdicts) v.excluded = v.sameLab && independent.length > 0;
  const counted = verdicts.filter((v) => !v.excluded && v.score != null);
  const score = counted.length ? counted.reduce((s, v) => s + v.score!, 0) / counted.length : null;
  const spread = counted.length > 1 ? Math.max(...counted.map((v) => v.score!)) - Math.min(...counted.map((v) => v.score!)) : 0;

  const criteria = rubric.map((c, i) => {
    const scores = counted.map((v) => v.criteria[i]?.score).filter((x): x is number => x != null);
    return { name: c.name, weight: c.weight, avg: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null };
  });

  return { score, verdicts, criteria, spread, spend, cost: verdicts.reduce((s, v) => s + (v.cost ?? 0), 0) };
}
