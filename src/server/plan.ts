import "server-only";
import crypto from "node:crypto";
import { inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { RunSpec } from "@/db/schema";
import type { ModelEstimate, RunEstimate, EstimateLine } from "@/lib/budget-types";
import type { ModelView } from "@/lib/model-types";
import { formatMoney } from "@/lib/format";
import type { LoadedSuite, RenderedCase } from "@/lib/suite-types";
import { getBudgets, spentSince, startOfMonth, startOfToday } from "./budgets";
import { getJudgeIds, judgeCostFor, resolveJudges } from "./judge-settings";
import { listModels } from "./models";
import { IMAGE_INPUT_TOKENS, imagePriceOf, priceOf } from "./pricing";

export interface PlannedItem {
  suiteId: string;
  testCase: RenderedCase;
  model: ModelView;
  repeat: number;
  temperature?: number;
  maxOutputTokens: number;
  cacheKey: string;
  inputTokensEst: number;
}

/** Rough token count: about 3.5 characters per token for English, plus per-message overhead. */
export function estimateTokens(c: RenderedCase): number {
  const chars = (c.system?.length ?? 0) + c.messages.reduce((s, m) => s + m.content.length, 0);
  return Math.ceil(chars / 3.5) + 8 * (c.messages.length + (c.system ? 1 : 0)) + c.attachments.length * IMAGE_INPUT_TOKENS;
}

export function cacheKeyFor(model: ModelView, c: RenderedCase, temperature: number | undefined, maxOutputTokens: number, repeat: number): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        p: model.providerId,
        m: model.modelId,
        s: c.system ?? null,
        msg: c.messages,
        t: temperature ?? null,
        max: maxOutputTokens,
        r: repeat,
        // Only set for image work, so text answers cached before images existed still match.
        ...(c.output === "image" ? { o: "image", img: c.image ?? null } : {}),
        ...(c.attachments.length ? { a: c.attachments.map((a) => a.sha) } : {}),
      }),
    )
    .digest("hex");
}

export { priceOf };

const REASONING = /(^|[/\-_:])o\d|reason|think|(^|[/-])r1\b|qwq|magistral|gpt-5|gemini-(2\.5|[3-9])|claude-(opus|sonnet|fable)|grok-[3-9]|kimi-k2|glm-4\.[5-9]|deepseek-v3\.[1-9]/i;
export const looksReasoning = (m: ModelView) => REASONING.test(m.modelId);

export async function resolveModels(ids: string[]): Promise<ModelView[]> {
  const all = await listModels();
  return ids.map((id) => {
    const m = all.find((x) => x.id === id);
    if (!m) throw new Error(`Unknown model "${id}". Refresh models, or check the ID.`);
    if (!m.available) throw new Error(`${m.name} (${id}) can't run: its provider has no key or isn't enabled.`);
    return m;
  });
}

/** Why a model can't do a case, or null when it can. */
export function cantDo(model: ModelView, c: RenderedCase): string | null {
  if (c.output === "image" && !model.outputModalities.includes("image")) return "makes text, not images";
  if (c.output === "text" && !model.outputModalities.includes("text")) return "only makes images";
  if (c.attachments.length && !model.inputModalities.includes("image")) return "can't read images";
  return null;
}

export interface SkippedPair {
  modelId: string;
  model: string;
  reason: string;
  cases: number;
}

export function planItems(spec: RunSpec, suites: LoadedSuite[], models: ModelView[], skipped: SkippedPair[] = []): PlannedItem[] {
  const items: PlannedItem[] = [];
  const skip = new Map<string, SkippedPair>();
  for (const suite of suites)
    for (const c of suite.cases)
      for (const model of models) {
        const why = cantDo(model, c);
        if (why) {
          const k = `${model.id}|${why}`;
          const s = skip.get(k) ?? { modelId: model.id, model: model.name, reason: why, cases: 0 };
          s.cases++;
          skip.set(k, s);
          continue;
        }
        for (let repeat = 0; repeat < spec.repeats; repeat++) {
          const temperature = spec.temperature ?? c.temperature;
          const maxOutputTokens = Math.min(spec.maxOutputTokens ?? c.maxOutputTokens, model.maxOutputTokens ?? Infinity);
          items.push({
            suiteId: suite.id,
            testCase: c,
            model,
            repeat,
            temperature,
            maxOutputTokens,
            cacheKey: cacheKeyFor(model, c, temperature, maxOutputTokens, repeat),
            inputTokensEst: estimateTokens(c),
          });
        }
      }
  skipped.push(...skip.values());
  return items;
}

export async function existingCacheKeys(keys: string[]): Promise<Set<string>> {
  const db = await getDb();
  const found = new Set<string>();
  for (let i = 0; i < keys.length; i += 500) {
    const rows = await db.select({ key: schema.responseCache.key }).from(schema.responseCache).where(inArray(schema.responseCache.key, keys.slice(i, i + 500)));
    for (const r of rows) found.add(r.key);
  }
  return found;
}

/** Average answer length so far, per model+suite and per model. */
async function outputHistory() {
  const db = await getDb();
  const rows = await db
    .select({ modelId: schema.runItems.modelId, suiteId: schema.runItems.suiteId, avg: sql<number>`avg(${schema.runItems.outputTokens})`, n: sql<number>`count(*)` })
    .from(schema.runItems)
    .where(sql`${schema.runItems.status} = 'done' and ${schema.runItems.outputTokens} is not null`)
    .groupBy(schema.runItems.modelId, schema.runItems.suiteId);
  const bySuite = new Map<string, number>();
  const byModel = new Map<string, { sum: number; n: number }>();
  for (const r of rows) {
    bySuite.set(`${r.modelId}|${r.suiteId}`, Number(r.avg));
    const m = byModel.get(r.modelId) ?? { sum: 0, n: 0 };
    m.sum += Number(r.avg) * Number(r.n);
    m.n += Number(r.n);
    byModel.set(r.modelId, m);
  }
  return { bySuite, byModel };
}

const money = (n: number) => formatMoney(n);

export async function estimateRun(spec: RunSpec, suites: LoadedSuite[], models: ModelView[]): Promise<{ estimate: RunEstimate; items: (PlannedItem & { worst: number | null; likely: number | null; cached: boolean })[] }> {
  const skipped: SkippedPair[] = [];
  const planned = planItems(spec, suites, models, skipped);
  const [cachedKeys, history, budgets, spentToday, spentThisMonth, allModels, judgeIds] = await Promise.all([
    existingCacheKeys(planned.map((p) => p.cacheKey)),
    outputHistory(),
    getBudgets(),
    spentSince(startOfToday()),
    spentSince(startOfMonth()),
    listModels(),
    getJudgeIds(),
  ]);
  const modelMap = new Map(allModels.map((m) => [m.id, m]));
  const judgeCtx = { judges: resolveJudges(judgeIds, modelMap), models: modelMap };

  const suiteById = new Map(suites.map((s) => [s.id, s]));
  let judgesMissing = false;
  let judgeCalls = 0;
  const items = planned.map((p) => {
    const suite = suiteById.get(p.suiteId)!;
    const fromSuite = history.bySuite.get(`${p.model.id}|${p.suiteId}`);
    const reasoning = looksReasoning(p.model);
    const likelyOut = Math.min(p.maxOutputTokens, fromSuite ?? suite.expectedOutputTokens * (reasoning ? 3 : 1));
    const cached = cachedKeys.has(p.cacheKey);
    const judging = judgeCostFor(p.testCase, p.inputTokensEst, likelyOut, p.maxOutputTokens, judgeCtx);
    if (judging.judgesMissing) judgesMissing = true;
    judgeCalls += judging.calls;
    const image = p.testCase.output === "image";
    return {
      ...p,
      cached,
      likely: image ? imagePriceOf(p.model, 1, p.inputTokensEst) : priceOf(p.model, p.inputTokensEst, likelyOut),
      worst: image ? imagePriceOf(p.model, 1, p.inputTokensEst) : priceOf(p.model, p.inputTokensEst, p.maxOutputTokens),
      // A cached answer's verdicts are usually cached too, so only fresh answers count toward likely judging cost.
      judgeLikely: cached ? 0 : judging.likely,
      judgeWorst: judging.worst,
      basis: fromSuite != null ? ("history" as const) : ("suite" as const),
      reasoning,
    };
  });

  const byModel = new Map<string, ModelEstimate>();
  const bySuite = new Map<string, EstimateLine>();
  let likely = 0;
  let worst = 0;
  let judgeLikely = 0;
  let judgeWorst = 0;
  for (const it of items) {
    const l = it.cached ? 0 : (it.likely ?? 0);
    const w = it.cached ? 0 : (it.worst ?? 0);
    judgeLikely += it.judgeLikely;
    judgeWorst += it.judgeWorst;
    likely += l + it.judgeLikely;
    worst += w + it.judgeWorst;
    const m = byModel.get(it.model.id) ?? { key: it.model.id, label: it.model.name, lab: it.model.lab, items: 0, cached: 0, likely: 0, worst: 0, unknownPrice: false, reasoning: it.reasoning, basis: it.basis };
    m.items++;
    if (it.cached) m.cached++;
    m.likely += l;
    m.worst += w;
    if (it.likely == null) m.unknownPrice = true;
    if (it.basis === "suite") m.basis = "suite";
    byModel.set(it.model.id, m);
    const s = bySuite.get(it.suiteId) ?? { key: it.suiteId, label: suiteById.get(it.suiteId)!.name, items: 0, cached: 0, likely: 0, worst: 0 };
    s.items++;
    if (it.cached) s.cached++;
    s.likely += l;
    s.worst += w;
    bySuite.set(it.suiteId, s);
  }

  const warnings: string[] = [];
  for (const s of skipped) warnings.push(`${s.model} ${s.reason}, so it skips ${s.cases} case${s.cases === 1 ? "" : "s"}.`);
  if (judgesMissing) warnings.push("Some cases use judge graders, but no judges can run. Pick a judge panel in Settings (image cases need judges that can see images), or those graders will be skipped.");
  const models_ = [...byModel.values()];
  const unknown = models_.filter((m) => m.unknownPrice);
  if (unknown.length) warnings.push(`No price known for ${unknown.map((m) => m.label).join(", ")}. Their calls count as $0 against your limits. Add a price on the Models page to fix this.`);
  const reasoning = models_.filter((m) => m.reasoning && m.basis === "suite" && !m.unknownPrice);
  if (reasoning.length) warnings.push(`${reasoning.map((m) => m.label).join(", ")} may think before answering. Hidden reasoning is billed as output, so the likely cost assumes 3× longer answers.`);
  if (likely > spec.budgetCap) warnings.push(`The likely cost (${money(likely)}) is above this run's cap (${money(spec.budgetCap)}), so it will probably stop early. Finished results are kept, and you can raise the cap and resume.`);
  else if (worst > spec.budgetCap) warnings.push(`If answers run to the full length limit, this run could reach its ${money(spec.budgetCap)} cap and stop early.`);

  const dailyRemaining = budgets.dailyCap == null ? null : Math.max(0, budgets.dailyCap - spentToday);
  const monthlyRemaining = budgets.monthlyCap == null ? null : Math.max(0, budgets.monthlyCap - spentThisMonth);
  let blocked: string | null = null;
  if (!(spec.budgetCap > 0) && likely > 0) blocked = "Set a run cap above $0.";
  else if (dailyRemaining === 0 && likely > 0) blocked = `Today's limit of ${money(budgets.dailyCap!)} is used up.`;
  else if (monthlyRemaining === 0 && likely > 0) blocked = `This month's limit of ${money(budgets.monthlyCap!)} is used up.`;
  if (!blocked && dailyRemaining != null && likely > dailyRemaining) warnings.push(`Only ${money(dailyRemaining)} is left of today's limit, so the run may stop early.`);
  if (!blocked && monthlyRemaining != null && likely > monthlyRemaining) warnings.push(`Only ${money(monthlyRemaining)} is left of this month's limit, so the run may stop early.`);
  if (budgets.perModelCap != null && models_.some((m) => m.likely > budgets.perModelCap!)) warnings.push(`Some models will likely reach the ${money(budgets.perModelCap)} per-model limit and skip their remaining tasks.`);

  return {
    estimate: {
      items: items.length,
      cached: items.filter((i) => i.cached).length,
      likely,
      worst,
      byModel: models_.sort((a, b) => b.likely - a.likely),
      bySuite: [...bySuite.values()],
      judging: { likely: judgeLikely, worst: judgeWorst, calls: judgeCalls, judges: judgeCtx.judges.map((j) => j.name) },
      warnings,
      budget: {
        runCap: spec.budgetCap,
        spentToday,
        spentThisMonth,
        dailyRemaining,
        monthlyRemaining,
        needsApproval: likely > budgets.approvalThreshold,
        blocked,
      },
    },
    items,
  };
}
