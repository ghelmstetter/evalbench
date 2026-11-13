import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { StoredImage } from "@/db/schema";
import type { LoadedSuite } from "@/lib/suite-types";
import { listModels } from "./models";
import { loadSuites, suiteFingerprint } from "./suites";

/** The suite file has changed since a run: compare fingerprints computed the same way. */
function isStale(current?: LoadedSuite, snapshot?: LoadedSuite): boolean {
  if (!current || !snapshot) return false;
  return current.hash !== suiteFingerprint(snapshot.cases);
}

/**
 * Results across runs. For each model and suite, the most recent run that
 * answered that suite's cases counts; older runs are history. Scores are
 * averaged over a case's repeats first, then across cases, so a case run
 * five times doesn't outweigh one run once.
 */

export interface CellResult {
  modelId: string;
  suiteId: string;
  runId: string;
  runAt: number;
  /** Mean of case scores, 0–1. Null when nothing was graded. */
  score: number | null;
  /** Cases with a graded answer, and cases in the suite. */
  cases: number;
  totalCases: number;
  /** Cases that scored 1 (every grader passed). */
  perfect: number;
  errors: number;
  repeats: number;
  /** Mean cost of one task (cached answers count at their original price). */
  costPerTask: number | null;
  latencyMs: number | null;
  outputTokens: number | null;
  /** Average gap between a case's best and worst repeat. Null with one repeat. */
  spread: number | null;
  /** How different a model's repeated answers are, 0 (identical) to 1. Null with one repeat. */
  variety: number | null;
  /** The suite has changed since this run. */
  stale: boolean;
  /** Each graded case's score (mean over repeats), for distribution charts. */
  caseScores: number[];
}

export interface SuiteInfo {
  id: string;
  name: string;
  category: string;
  caseCount: number;
  current: boolean;
}

export interface ModelInfo {
  id: string;
  name: string;
  lab: string;
  family: string;
  providerId: string;
}

type ItemRow = {
  id: string;
  runId: string;
  suiteId: string;
  caseId: string;
  modelId: string;
  repeat: number;
  status: string;
  score: number | null;
  cost: number | null;
  latencyMs: number | null;
  outputTokens: number | null;
  output: string | null;
  images: StoredImage[] | null;
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Word 3-grams, for comparing repeated answers. */
function grams(text: string): Set<string> {
  const w = text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  const out = new Set<string>();
  for (let i = 0; i + 3 <= w.length; i++) out.add(w.slice(i, i + 3).join(" "));
  return out;
}

/** 1 minus the average overlap between every pair of answers. */
export function varietyOf(texts: string[]): number | null {
  const sets = texts.filter((t) => t.trim().length > 40).map(grams);
  if (sets.length < 2) return null;
  let total = 0;
  let pairs = 0;
  for (let i = 0; i < sets.length; i++)
    for (let j = i + 1; j < sets.length; j++) {
      const a = sets[i];
      const b = sets[j];
      let inter = 0;
      for (const g of a) if (b.has(g)) inter++;
      const union = a.size + b.size - inter;
      total += union ? inter / union : 1;
      pairs++;
    }
  return 1 - total / pairs;
}

/** The latest run per model+suite, and that run's items for the pair. */
export async function latestItems(filter?: { suiteId?: string; modelIds?: string[] }) {
  const db = await getDb();
  const runs = await db.select({ id: schema.runs.id, createdAt: schema.runs.createdAt, suites: schema.runs.suites }).from(schema.runs).orderBy(desc(schema.runs.createdAt));
  const runAt = new Map(runs.map((r) => [r.id, r.createdAt.getTime()]));
  const snapshot = new Map(runs.map((r) => [r.id, r.suites as LoadedSuite[]]));

  const conds = [inArray(schema.runItems.status, ["done", "error"])];
  if (filter?.suiteId) conds.push(eq(schema.runItems.suiteId, filter.suiteId));
  if (filter?.modelIds?.length) conds.push(inArray(schema.runItems.modelId, filter.modelIds));
  const rows = (await db
    .select({
      id: schema.runItems.id,
      runId: schema.runItems.runId,
      suiteId: schema.runItems.suiteId,
      caseId: schema.runItems.caseId,
      modelId: schema.runItems.modelId,
      repeat: schema.runItems.repeat,
      status: schema.runItems.status,
      score: schema.runItems.score,
      cost: schema.runItems.cost,
      latencyMs: schema.runItems.latencyMs,
      outputTokens: schema.runItems.outputTokens,
      output: schema.runItems.output,
      images: schema.runItems.images,
    })
    .from(schema.runItems)
    .where(and(...conds))) as ItemRow[];

  // Pick the newest run with a finished answer for each model+suite.
  const latest = new Map<string, string>();
  for (const r of rows) {
    if (r.status !== "done") continue;
    const k = `${r.modelId}|${r.suiteId}`;
    const cur = latest.get(k);
    if (!cur || (runAt.get(r.runId) ?? 0) > (runAt.get(cur) ?? 0)) latest.set(k, r.runId);
  }
  const groups = new Map<string, ItemRow[]>();
  for (const r of rows) {
    const k = `${r.modelId}|${r.suiteId}`;
    if (latest.get(k) !== r.runId) continue;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return { groups, latest, runAt, snapshot };
}

function summarize(items: ItemRow[], totalCases: number) {
  const byCase = new Map<string, ItemRow[]>();
  for (const it of items) byCase.set(it.caseId, [...(byCase.get(it.caseId) ?? []), it]);
  const caseScores: number[] = [];
  const spreads: number[] = [];
  const varieties: number[] = [];
  let perfect = 0;
  for (const its of byCase.values()) {
    const graded = its.filter((i) => i.status === "done" && i.score != null).map((i) => i.score!);
    if (graded.length) {
      const m = mean(graded)!;
      caseScores.push(m);
      if (m >= 0.999) perfect++;
      if (graded.length > 1) spreads.push(Math.max(...graded) - Math.min(...graded));
    }
    const texts = its.filter((i) => i.status === "done" && i.output && !i.images?.length).map((i) => i.output!);
    const v = varietyOf(texts);
    if (v != null) varieties.push(v);
  }
  const done = items.filter((i) => i.status === "done");
  return {
    score: mean(caseScores),
    caseScores: caseScores.map((x) => +x.toFixed(4)),
    cases: caseScores.length,
    totalCases,
    perfect,
    errors: items.filter((i) => i.status === "error").length,
    repeats: Math.max(1, ...items.map((i) => i.repeat + 1)),
    costPerTask: mean(done.map((i) => i.cost).filter((c): c is number => c != null)),
    latencyMs: mean(done.map((i) => i.latencyMs).filter((c): c is number => c != null)),
    outputTokens: mean(done.map((i) => i.outputTokens).filter((c): c is number => c != null)),
    spread: mean(spreads),
    variety: mean(varieties),
  };
}

function modelInfo(models: Awaited<ReturnType<typeof listModels>>, id: string): ModelInfo {
  const m = models.find((x) => x.id === id);
  return { id, name: m?.name ?? id, lab: m?.lab ?? "other", family: m?.family ?? "frontier", providerId: m?.providerId ?? id.split(":")[0] };
}

/** Every model × suite result, for the leaderboard. */
export async function leaderboard() {
  const [{ groups, latest, runAt, snapshot }, models] = await Promise.all([latestItems(), listModels()]);
  const { suites: current } = loadSuites();
  const currentById = new Map(current.map((s) => [s.id, s]));

  const suiteInfo = new Map<string, SuiteInfo>();
  const cells: CellResult[] = [];
  for (const [k, items] of groups) {
    const [modelId, suiteId] = k.split("|");
    const runId = latest.get(k)!;
    const snap = snapshot.get(runId)?.find((s) => s.id === suiteId);
    const cur = currentById.get(suiteId);
    const totalCases = cur?.cases.length ?? snap?.cases.length ?? 0;
    if (!suiteInfo.has(suiteId)) suiteInfo.set(suiteId, { id: suiteId, name: cur?.name ?? snap?.name ?? suiteId, category: cur?.category ?? snap?.category ?? "general", caseCount: totalCases, current: !!cur });
    cells.push({ modelId, suiteId, runId, runAt: runAt.get(runId) ?? 0, ...summarize(items, totalCases), stale: isStale(cur, snap) });
  }
  const modelIds = [...new Set(cells.map((c) => c.modelId))];
  const ledger = await spendTotals();
  return {
    suites: [...suiteInfo.values()].sort((a, b) => a.name.localeCompare(b.name)),
    models: modelIds.map((id) => modelInfo(models, id)),
    cells,
    totals: { answers: [...groups.values()].reduce((s, g) => s + g.filter((i) => i.status === "done").length, 0), spent: ledger },
  };
}

async function spendTotals(): Promise<number> {
  const db = await getDb();
  const rows = await db.select({ cost: schema.spendLedger.cost }).from(schema.spendLedger);
  return rows.reduce((s, r) => s + r.cost, 0);
}

export interface CaseCell {
  score: number | null;
  spread: number | null;
  n: number;
  errors: number;
  cost: number | null;
  latencyMs: number | null;
  thumb: StoredImage | null;
}

/** One suite: every case for every model that ran it. */
export async function suiteResults(suiteId: string) {
  const [{ groups, latest, runAt, snapshot }, models] = await Promise.all([latestItems({ suiteId }), listModels()]);
  const cur = loadSuites().suites.find((s) => s.id === suiteId);
  const anyRun = [...latest.values()][0];
  const snap = anyRun ? snapshot.get(anyRun)?.find((s) => s.id === suiteId) : undefined;
  const base = cur ?? snap;
  if (!base && !groups.size) return null;

  // Current cases first, then any that only exist in older runs.
  const caseList = [...(base?.cases ?? [])].map((c) => ({ id: c.id, title: c.title, prompt: c.messages.at(-1)?.content ?? "", output: c.output ?? "text", tags: c.tags ?? [] }));
  const known = new Set(caseList.map((c) => c.id));
  for (const items of groups.values())
    for (const it of items)
      if (!known.has(it.caseId)) {
        known.add(it.caseId);
        caseList.push({ id: it.caseId, title: it.caseId, prompt: "", output: "text", tags: [] });
      }

  const rows = [...groups.entries()].map(([k, items]) => {
    const modelId = k.split("|")[0];
    const runId = latest.get(k)!;
    const s = snapshot.get(runId)?.find((x) => x.id === suiteId);
    const byCase: Record<string, CaseCell> = {};
    for (const c of caseList) {
      const its = items.filter((i) => i.caseId === c.id);
      if (!its.length) continue;
      const graded = its.filter((i) => i.status === "done" && i.score != null).map((i) => i.score!);
      const done = its.filter((i) => i.status === "done");
      byCase[c.id] = {
        score: mean(graded),
        spread: graded.length > 1 ? Math.max(...graded) - Math.min(...graded) : null,
        n: its.length,
        errors: its.filter((i) => i.status === "error").length,
        cost: mean(done.map((i) => i.cost).filter((x): x is number => x != null)),
        latencyMs: mean(done.map((i) => i.latencyMs).filter((x): x is number => x != null)),
        thumb: done.find((i) => i.images?.length)?.images?.[0] ?? null,
      };
    }
    return {
      model: modelInfo(models, modelId),
      runId,
      runAt: runAt.get(runId) ?? 0,
      stale: isStale(cur, s),
      summary: summarize(items, caseList.length),
      byCase,
    };
  });
  rows.sort((a, b) => (b.summary.score ?? -1) - (a.summary.score ?? -1));
  return { history: await suiteHistory(suiteId, models), suite: { id: suiteId, name: base?.name ?? suiteId, description: base?.description ?? "", category: base?.category ?? "general" }, cases: caseList, rows };
}

/** Every run of a suite, per model, oldest first: how scores moved over time. */
async function suiteHistory(suiteId: string, models: Awaited<ReturnType<typeof listModels>>) {
  const db = await getDb();
  const rows = await db
    .select({ runId: schema.runItems.runId, modelId: schema.runItems.modelId, caseId: schema.runItems.caseId, score: schema.runItems.score, createdAt: schema.runs.createdAt })
    .from(schema.runItems)
    .innerJoin(schema.runs, eq(schema.runs.id, schema.runItems.runId))
    .where(and(eq(schema.runItems.suiteId, suiteId), eq(schema.runItems.status, "done")));
  const byRun = new Map<string, { modelId: string; runId: string; at: number; cases: Map<string, number[]> }>();
  for (const r of rows) {
    if (r.score == null) continue;
    const k = `${r.modelId}|${r.runId}`;
    const e = byRun.get(k) ?? { modelId: r.modelId, runId: r.runId, at: r.createdAt.getTime(), cases: new Map() };
    e.cases.set(r.caseId, [...(e.cases.get(r.caseId) ?? []), r.score]);
    byRun.set(k, e);
  }
  const series = new Map<string, { model: ModelInfo; points: { runId: string; at: number; score: number; cases: number }[] }>();
  for (const e of byRun.values()) {
    const caseMeans = [...e.cases.values()].map((xs) => mean(xs)!);
    const s = series.get(e.modelId) ?? { model: modelInfo(models, e.modelId), points: [] };
    s.points.push({ runId: e.runId, at: e.at, score: mean(caseMeans)!, cases: caseMeans.length });
    series.set(e.modelId, s);
  }
  for (const s of series.values()) s.points.sort((a, b) => a.at - b.at);
  return [...series.values()];
}

/** Every model's answers to one case (all repeats), with grader details. */
export async function caseAnswers(suiteId: string, caseId: string, modelIds?: string[]) {
  const { latest } = await latestItems({ suiteId, modelIds });
  const runIds = [...new Set(latest.values())];
  if (!runIds.length) return { items: [], scores: [] };
  const db = await getDb();
  const items = (
    await db
      .select()
      .from(schema.runItems)
      .where(and(eq(schema.runItems.suiteId, suiteId), eq(schema.runItems.caseId, caseId), inArray(schema.runItems.runId, runIds)))
  ).filter((i) => latest.get(`${i.modelId}|${suiteId}`) === i.runId && (!modelIds?.length || modelIds.includes(i.modelId)));
  const scores = items.length ? await db.select().from(schema.scores).where(inArray(schema.scores.itemId, items.map((i) => i.id))) : [];
  // The case as that run sent it.
  const db2 = await db.select({ suites: schema.runs.suites }).from(schema.runs).where(eq(schema.runs.id, items[0]?.runId ?? runIds[0]));
  const snap = (db2[0]?.suites as LoadedSuite[] | undefined)?.find((s) => s.id === suiteId)?.cases.find((c) => c.id === caseId);
  return {
    case: snap ? { id: snap.id, title: snap.title, prompt: snap.messages.at(-1)?.content ?? "", system: snap.system ?? null, attachments: (snap.attachments ?? []).map((a) => a.path), expected: snap.expected ?? null } : null,
    items: items.sort((a, b) => a.modelId.localeCompare(b.modelId) || a.repeat - b.repeat),
    scores,
  };
}

/** Two models, case by case, on every suite both have run. */
export async function headToHead(a: string, b: string, margin = 0.05) {
  const [{ groups, latest }, models] = await Promise.all([latestItems({ modelIds: [a, b] }), listModels()]);
  const { suites: current } = loadSuites();
  const suiteIds = [...new Set([...groups.keys()].map((k) => k.split("|")[1]))].filter((s) => groups.has(`${a}|${s}`) && groups.has(`${b}|${s}`));
  const caseScore = (items: ItemRow[], caseId: string) => mean(items.filter((i) => i.caseId === caseId && i.status === "done" && i.score != null).map((i) => i.score!));

  const suites = suiteIds.map((sid) => {
    const ia = groups.get(`${a}|${sid}`)!;
    const ib = groups.get(`${b}|${sid}`)!;
    const cur = current.find((s) => s.id === sid);
    const caseIds = [...new Set([...ia, ...ib].map((i) => i.caseId))];
    const title = new Map(cur?.cases.map((c) => [c.id, c.title]) ?? []);
    const cases = caseIds
      .map((cid) => {
        const sa = caseScore(ia, cid);
        const sb = caseScore(ib, cid);
        const winner = sa == null || sb == null ? null : Math.abs(sa - sb) <= margin ? "tie" : sa > sb ? "a" : "b";
        return { id: cid, title: title.get(cid) ?? cid, a: sa, b: sb, winner: winner as "a" | "b" | "tie" | null };
      })
      .sort((x, y) => Math.abs((y.a ?? 0) - (y.b ?? 0)) - Math.abs((x.a ?? 0) - (x.b ?? 0)));
    const count = (w: string) => cases.filter((c) => c.winner === w).length;
    const sa = summarize(ia, caseIds.length);
    const sb = summarize(ib, caseIds.length);
    return {
      id: sid,
      name: cur?.name ?? sid,
      a: { score: sa.score, costPerTask: sa.costPerTask, latencyMs: sa.latencyMs, runId: latest.get(`${a}|${sid}`)! },
      b: { score: sb.score, costPerTask: sb.costPerTask, latencyMs: sb.latencyMs, runId: latest.get(`${b}|${sid}`)! },
      wins: { a: count("a"), b: count("b"), tie: count("tie") },
      cases,
    };
  });
  return { a: modelInfo(models, a), b: modelInfo(models, b), suites, margin };
}

/** Models that have results, for pickers. */
export async function modelsWithResults(): Promise<ModelInfo[]> {
  const db = await getDb();
  const rows = await db.selectDistinct({ modelId: schema.runItems.modelId }).from(schema.runItems).where(eq(schema.runItems.status, "done"));
  const models = await listModels();
  return rows.map((r) => modelInfo(models, r.modelId)).sort((x, y) => x.name.localeCompare(y.name));
}
