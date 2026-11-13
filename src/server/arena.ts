import "server-only";
import crypto from "node:crypto";
import { and, eq, inArray, ne } from "drizzle-orm";
import { generateText, Output, type ModelMessage } from "ai";
import { z } from "zod";
import { getDb, schema } from "@/db";
import type { ArenaOutcome, StoredImage } from "@/db/schema";
import type { ModelView } from "@/lib/model-types";
import type { LoadedSuite } from "@/lib/suite-types";
import { getBudgets, recordSpend, spentSince, startOfMonth, startOfToday } from "./budgets";
import { describeError, languageModel } from "./call-model";
import { pngText, readImage } from "./images";
import { getJudgeIds, resolveJudges } from "./judge-settings";
import { mockJudge } from "./mock-models";
import { listModels } from "./models";
import { priceOf } from "./pricing";
import { latestItems } from "./results";
import { loadSuites } from "./suites";

/* ---------------------------------------------------------------- */
/* The pool of answers that can meet                                 */
/* ---------------------------------------------------------------- */

interface PoolItem {
  id: string;
  modelId: string;
  output: string;
  images: StoredImage[] | null;
}

/** For each suite+case, one answer per model (from its latest run), ready to pair. */
async function pool(suiteIds?: string[]) {
  const { groups } = await latestItems();
  const cases = new Map<string, PoolItem[]>();
  for (const [k, items] of groups) {
    const suiteId = k.split("|")[1];
    if (suiteIds?.length && !suiteIds.includes(suiteId)) continue;
    for (const it of items) {
      if (it.status !== "done" || it.repeat !== 0) continue;
      if (!it.images?.length && !(it.output ?? "").trim()) continue;
      const ck = `${suiteId}|${it.caseId}`;
      cases.set(ck, [...(cases.get(ck) ?? []), { id: it.id, modelId: it.modelId, output: it.output ?? "", images: it.images }]);
    }
  }
  // A case needs two different models to be a match.
  for (const [k, list] of cases) if (new Set(list.map((i) => i.modelId)).size < 2) cases.delete(k);
  return cases;
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Votes so far, by case and model pair, for one kind of voter. */
async function voteCounts(voter: "human" | "judges") {
  const db = await getDb();
  const rows = await db
    .select({ suiteId: schema.arenaVotes.suiteId, caseId: schema.arenaVotes.caseId, a: schema.arenaVotes.modelA, b: schema.arenaVotes.modelB })
    .from(schema.arenaVotes)
    .where(voter === "human" ? eq(schema.arenaVotes.voter, "human") : ne(schema.arenaVotes.voter, "human"));
  const byCasePair = new Map<string, number>();
  const byPair = new Map<string, number>();
  for (const r of rows) {
    const pk = pairKey(r.a, r.b);
    byCasePair.set(`${r.suiteId}|${r.caseId}|${pk}`, (byCasePair.get(`${r.suiteId}|${r.caseId}|${pk}`) ?? 0) + 1);
    byPair.set(pk, (byPair.get(pk) ?? 0) + 1);
  }
  return { byCasePair, byPair, total: rows.length };
}

export interface Matchup {
  suiteId: string;
  caseId: string;
  a: PoolItem;
  b: PoolItem;
}

/**
 * The next matchups to vote on: the case and model pair with the fewest
 * votes first, so every pairing gets covered. Sides are random.
 */
export async function nextMatchups(opts: { suiteIds?: string[]; voter: "human" | "judges"; count: number; exclude?: string[] }): Promise<Matchup[]> {
  const [cases, counts] = await Promise.all([pool(opts.suiteIds), voteCounts(opts.voter)]);
  const skip = new Set(opts.exclude ?? []);
  const options: { m: Matchup; weight: number }[] = [];
  for (const [ck, list] of cases) {
    const [suiteId, caseId] = ck.split("|");
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const x = list[i];
        const y = list[j];
        if (x.modelId === y.modelId) continue;
        // Identical answers (two models that both echoed, say) can't tell anything apart.
        if (!x.images?.length && x.output.trim() === y.output.trim()) continue;
        if (skip.has(pairKey(x.id, y.id))) continue;
        const pk = pairKey(x.modelId, y.modelId);
        const caseVotes = counts.byCasePair.get(`${ck}|${pk}`) ?? 0;
        const pairVotes = counts.byPair.get(pk) ?? 0;
        // Fewest votes on this case first, then on this model pair overall, then random.
        options.push({ m: { suiteId, caseId, a: x, b: y }, weight: caseVotes * 1000 + pairVotes + Math.random() * 0.99 });
      }
  }
  options.sort((p, q) => p.weight - q.weight);
  return options.slice(0, opts.count).map(({ m }) => (Math.random() < 0.5 ? m : { ...m, a: m.b, b: m.a }));
}

/** A matchup as the voting page sees it: no model names until after the vote. */
export async function blindMatchup(suiteIds: string[] | undefined, exclude: string[] = []) {
  const [m] = await nextMatchups({ suiteIds, voter: "human", count: 1, exclude });
  if (!m) return null;
  const c = await caseInfo(m.suiteId, m.caseId, m.a.id);
  const counts = await voteCounts("human");
  return {
    suiteId: m.suiteId,
    suiteName: c?.suiteName ?? m.suiteId,
    case: c?.case ?? { id: m.caseId, title: m.caseId, prompt: "", attachments: [] },
    a: { itemId: m.a.id, output: m.a.output, images: m.a.images },
    b: { itemId: m.b.id, output: m.b.output, images: m.b.images },
    votesSoFar: counts.total,
  };
}

/** The case as that run sent it, from the run's snapshot. */
async function caseInfo(suiteId: string, caseId: string, itemId: string) {
  const db = await getDb();
  const [row] = await db.select({ suites: schema.runs.suites }).from(schema.runItems).innerJoin(schema.runs, eq(schema.runs.id, schema.runItems.runId)).where(eq(schema.runItems.id, itemId));
  const suite = (row?.suites as LoadedSuite[] | undefined)?.find((s) => s.id === suiteId);
  const c = suite?.cases.find((x) => x.id === caseId);
  if (!c) return null;
  return {
    suiteName: suite!.name,
    case: { id: c.id, title: c.title, prompt: c.messages.at(-1)?.content ?? "", system: c.system ?? null, attachments: (c.attachments ?? []).map((a) => a.path) },
    rendered: c,
  };
}

/* ---------------------------------------------------------------- */
/* Votes                                                             */
/* ---------------------------------------------------------------- */

export class ArenaError extends Error {}

export async function recordVote(v: { itemA: string; itemB: string; outcome: ArenaOutcome; voter: string; seconds?: number | null; reason?: string | null; cost?: number }) {
  const db = await getDb();
  const items = await db
    .select({ id: schema.runItems.id, modelId: schema.runItems.modelId, suiteId: schema.runItems.suiteId, caseId: schema.runItems.caseId })
    .from(schema.runItems)
    .where(inArray(schema.runItems.id, [v.itemA, v.itemB]));
  const a = items.find((i) => i.id === v.itemA);
  const b = items.find((i) => i.id === v.itemB);
  if (!a || !b) throw new ArenaError("Those answers no longer exist.");
  if (a.suiteId !== b.suiteId || a.caseId !== b.caseId) throw new ArenaError("The two answers are for different cases.");
  if (a.modelId === b.modelId) throw new ArenaError("Both answers are from the same model.");
  await db.insert(schema.arenaVotes).values({
    id: crypto.randomUUID(),
    suiteId: a.suiteId,
    caseId: a.caseId,
    itemA: a.id,
    itemB: b.id,
    modelA: a.modelId,
    modelB: b.modelId,
    outcome: v.outcome,
    voter: v.voter,
    seconds: v.seconds ?? null,
    reason: v.reason ?? null,
    cost: v.cost ?? 0,
    createdAt: new Date(),
  });
  const models = await listModels();
  const name = (id: string) => models.find((m) => m.id === id)?.name ?? id;
  return { a: { modelId: a.modelId, name: name(a.modelId), lab: models.find((m) => m.id === a.modelId)?.lab ?? "other" }, b: { modelId: b.modelId, name: name(b.modelId), lab: models.find((m) => m.id === b.modelId)?.lab ?? "other" } };
}

/** Take back the most recent human vote. */
export async function undoLastVote() {
  const db = await getDb();
  const rows = await db.select({ id: schema.arenaVotes.id, createdAt: schema.arenaVotes.createdAt }).from(schema.arenaVotes).where(eq(schema.arenaVotes.voter, "human"));
  const last = rows.sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())[0];
  if (last) await db.delete(schema.arenaVotes).where(eq(schema.arenaVotes.id, last.id));
  return !!last;
}

/* ---------------------------------------------------------------- */
/* Ratings: Bradley–Terry with bootstrap ranges                      */
/* ---------------------------------------------------------------- */

interface Game {
  a: string;
  b: string;
  /** Score for A: 1 win, 0 loss, 0.5 tie. */
  s: number;
}

/**
 * Bradley–Terry strengths by the MM algorithm, shown on an Elo-like scale
 * (1000 = average, +400 means 10:1 odds). Every model also gets one virtual
 * tie against an average opponent, so an unbeaten model with few votes
 * doesn't run off to infinity.
 */
export function bradleyTerry(games: Game[], models: string[]): Map<string, number> {
  const idx = new Map(models.map((m, i) => [m, i]));
  const n = models.length;
  const wins = new Array(n).fill(0.5); // half of the virtual tie
  const pairs = new Map<string, number>();
  for (const g of games) {
    const i = idx.get(g.a)!;
    const j = idx.get(g.b)!;
    wins[i] += g.s;
    wins[j] += 1 - g.s;
    const k = i < j ? `${i},${j}` : `${j},${i}`;
    pairs.set(k, (pairs.get(k) ?? 0) + 1);
  }
  let p = new Array(n).fill(1);
  for (let iter = 0; iter < 200; iter++) {
    const denom = new Array(n).fill(1 / (1 + 1)); // the virtual game against strength 1
    for (let i = 0; i < n; i++) denom[i] = 1 / (p[i] + 1);
    for (const [k, count] of pairs) {
      const [i, j] = k.split(",").map(Number);
      denom[i] += count / (p[i] + p[j]);
      denom[j] += count / (p[i] + p[j]);
    }
    const next = p.map((_, i) => wins[i] / denom[i]);
    const g = Math.exp(next.reduce((s, x) => s + Math.log(x), 0) / n);
    const normalized = next.map((x) => x / g);
    const delta = Math.max(...normalized.map((x, i) => Math.abs(Math.log(x) - Math.log(p[i]))));
    p = normalized;
    if (delta < 1e-7) break;
  }
  return new Map(models.map((m, i) => [m, 1000 + 400 * Math.log10(p[i])]));
}

const OUTCOME_SCORE: Record<ArenaOutcome, number> = { a: 1, b: 0, tie: 0.5, both_bad: 0.5 };

export async function arenaRatings(opts: { suiteIds?: string[]; voter: "human" | "judges" | "all" }) {
  const db = await getDb();
  const conds = [];
  if (opts.voter === "human") conds.push(eq(schema.arenaVotes.voter, "human"));
  if (opts.voter === "judges") conds.push(ne(schema.arenaVotes.voter, "human"));
  if (opts.suiteIds?.length) conds.push(inArray(schema.arenaVotes.suiteId, opts.suiteIds));
  const votes = await db.select().from(schema.arenaVotes).where(conds.length ? and(...conds) : undefined);
  const games: Game[] = votes.map((v) => ({ a: v.modelA, b: v.modelB, s: OUTCOME_SCORE[v.outcome] }));
  const ids = [...new Set(games.flatMap((g) => [g.a, g.b]))];
  if (!ids.length) return { rows: [], votes: 0 };

  const rating = bradleyTerry(games, ids);
  // Bootstrap: refit on resampled votes; the middle 95% is the range.
  const samples = new Map(ids.map((id) => [id, [] as number[]]));
  const B = games.length > 2000 ? 100 : 200;
  for (let b = 0; b < B; b++) {
    const g = Array.from({ length: games.length }, () => games[Math.floor(Math.random() * games.length)]);
    const r = bradleyTerry(g, ids);
    for (const id of ids) samples.get(id)!.push(r.get(id)!);
  }
  const q = (xs: number[], p: number) => {
    const s = [...xs].sort((x, y) => x - y);
    return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];
  };

  const models = await listModels();
  const rows = ids
    .map((id) => {
      const mine = votes.filter((v) => v.modelA === id || v.modelB === id);
      const won = mine.filter((v) => (v.modelA === id && v.outcome === "a") || (v.modelB === id && v.outcome === "b")).length;
      const lost = mine.filter((v) => (v.modelA === id && v.outcome === "b") || (v.modelB === id && v.outcome === "a")).length;
      const m = models.find((x) => x.id === id);
      return {
        modelId: id,
        name: m?.name ?? id,
        lab: m?.lab ?? "other",
        providerId: m?.providerId ?? id.split(":")[0],
        rating: Math.round(rating.get(id)!),
        lo: Math.round(q(samples.get(id)!, 0.025)),
        hi: Math.round(q(samples.get(id)!, 0.975)),
        votes: mine.length,
        won,
        lost,
        tied: mine.length - won - lost,
      };
    })
    .sort((x, y) => y.rating - x.rating);

  // Head-to-head win rates, for the matrix.
  const matrix: Record<string, Record<string, { score: number; n: number }>> = {};
  for (const g of games) {
    (matrix[g.a] ??= {})[g.b] ??= { score: 0, n: 0 };
    (matrix[g.b] ??= {})[g.a] ??= { score: 0, n: 0 };
    matrix[g.a][g.b].score += g.s;
    matrix[g.a][g.b].n++;
    matrix[g.b][g.a].score += 1 - g.s;
    matrix[g.b][g.a].n++;
  }
  // Models that never meet (text vs. image models, say) sit on separate scales. Find the groups.
  const parent = new Map(ids.map((id) => [id, id]));
  const find = (x: string): string => (parent.get(x) === x ? x : find(parent.get(x)!));
  for (const g of games) parent.set(find(g.a), find(g.b));
  const groups = new Set(ids.map(find)).size;
  return { rows: rows.map((r) => ({ ...r, group: find(r.modelId) })), votes: votes.length, matrix, groups };
}

/** Suites that have something to vote on, with how many matchups each has. */
export async function arenaSuites() {
  const cases = await pool();
  const counts = new Map<string, number>();
  for (const [ck, list] of cases) {
    const sid = ck.split("|")[0];
    const models = new Set(list.map((i) => i.modelId)).size;
    counts.set(sid, (counts.get(sid) ?? 0) + (models * (models - 1)) / 2);
  }
  const { suites } = loadSuites();
  return [...counts.entries()].map(([id, matchups]) => {
    const s = suites.find((x) => x.id === id);
    return { id, name: s?.name ?? id, category: s?.category ?? "general", matchups };
  });
}

/* ---------------------------------------------------------------- */
/* Judge votes                                                       */
/* ---------------------------------------------------------------- */

const PAIR_MAX_OUTPUT = 400;
const PairVerdict = z.object({ reason: z.string().describe("One or two sentences comparing the two answers."), winner: z.enum(["1", "2", "tie"]) });

function pairPrompt(task: string, first: PoolItem, second: PoolItem) {
  const show = (p: PoolItem, n: number) => (p.images?.length ? `<answer_${n}>\n(The image labeled Answer ${n}.)\n</answer_${n}>` : `<answer_${n}>\n${p.output}\n</answer_${n}>`);
  return {
    system:
      "You compare two AI answers to the same task and pick the better one, as a demanding, fair editor would. Judge what's on the page: following the task, accuracy, specificity and quality of writing. Longer is not better. Don't favor an answer for its position. Say tie only if they are close in quality.",
    prompt: `<task>\n${task}\n</task>\n\n${show(first, 1)}\n\n${show(second, 2)}\n\nWhich answer is better?`,
  };
}

/** Rough worst-case cost of one pairwise judgment (one order). */
function pairWorstCost(judge: ModelView, chars: number, images: number) {
  return priceOf(judge, Math.ceil(chars / 3.5) + 300 + images * 1100, PAIR_MAX_OUTPUT) ?? 0;
}

async function judgeOnce(judge: ModelView, task: string, first: PoolItem, second: PoolItem, signal?: AbortSignal): Promise<{ winner: "1" | "2" | "tie"; reason: string; cost: number; inputTokens: number | null; outputTokens: number | null; cached: boolean }> {
  const { system, prompt } = pairPrompt(task, first, second);
  const imgs = [first, second].flatMap((p) => (p.images ?? []).slice(0, 1));
  const key = crypto.createHash("sha256").update(JSON.stringify({ v: 1, kind: "pair", j: judge.id, system, prompt, img: imgs.map((i) => i.file) })).digest("hex");
  const db = await getDb();
  const [hit] = await db.select().from(schema.responseCache).where(eq(schema.responseCache.key, key));
  if (hit) {
    const v = PairVerdict.parse(JSON.parse(hit.output));
    return { ...v, cost: 0, inputTokens: hit.inputTokens, outputTokens: hit.outputTokens, cached: true };
  }
  let verdict: z.infer<typeof PairVerdict>;
  let inputTokens: number | null;
  let outputTokens: number | null;
  if (judge.providerId === "mock") {
    const score = async (p: PoolItem) => {
      const q = p.images?.length ? Number(pngText(readImage(p.images[0]))["evalbench:quality"] || 3) : null;
      const r = await mockJudge([{ name: "Overall" }], p.output, {}, signal, q);
      return r.verdict.criteria[0].score;
    };
    const [s1, s2] = await Promise.all([score(first), score(second)]);
    verdict = { winner: Math.abs(s1 - s2) <= 1 ? "tie" : s1 > s2 ? "1" : "2", reason: `Scored ${s1} vs ${s2}.` };
    inputTokens = Math.ceil((system.length + prompt.length) / 4);
    outputTokens = 40;
  } else {
    const messages: ModelMessage[] = imgs.length
      ? [{ role: "user", content: [...imgs.map((i) => ({ type: "image" as const, image: readImage(i), mediaType: i.mediaType })), { type: "text" as const, text: prompt }] }]
      : [{ role: "user", content: prompt }];
    const r = await generateText({ model: languageModel(judge.providerId, judge.modelId), instructions: system, messages, output: Output.object({ schema: PairVerdict }), temperature: 0, maxOutputTokens: PAIR_MAX_OUTPUT, maxRetries: 3, abortSignal: signal });
    verdict = r.output;
    inputTokens = r.usage.inputTokens ?? null;
    outputTokens = r.usage.outputTokens ?? null;
  }
  const cost = priceOf(judge, inputTokens ?? 0, outputTokens ?? 0) ?? 0;
  await db
    .insert(schema.responseCache)
    .values({ key, modelId: judge.id, output: JSON.stringify(verdict), finishReason: "stop", inputTokens, outputTokens, reasoningTokens: null, latencyMs: null, ttftMs: null, createdAt: new Date() })
    .onConflictDoNothing();
  return { ...verdict, cost, inputTokens, outputTokens, cached: false };
}

export interface JudgePlan {
  matchups: number;
  calls: number;
  judges: string[];
  worst: number;
  blocked: string | null;
}

async function judgeSetup(suiteIds: string[] | undefined, count: number) {
  const models = await listModels();
  const byId = new Map(models.map((m) => [m.id, m]));
  const judges = resolveJudges(await getJudgeIds(), byId);
  const matchups = await nextMatchups({ suiteIds, voter: "judges", count });
  const tasks = new Map<string, string>();
  const plan: { m: Matchup; judges: ModelView[]; task: string; worst: number }[] = [];
  for (const m of matchups) {
    const ck = `${m.suiteId}|${m.caseId}`;
    if (!tasks.has(ck)) tasks.set(ck, (await caseInfo(m.suiteId, m.caseId, m.a.id))?.case.prompt ?? "");
    const task = tasks.get(ck)!;
    const images = (m.a.images?.length ? 1 : 0) + (m.b.images?.length ? 1 : 0);
    const labA = byId.get(m.a.modelId)?.lab;
    const labB = byId.get(m.b.modelId)?.lab;
    // A judge from either side's lab sits this one out; image matchups need judges that can see.
    const usable = judges.filter((j) => (j.lab === "mock" || (j.lab !== labA && j.lab !== labB)) && (!images || j.inputModalities.includes("image")));
    const chars = task.length + m.a.output.length + m.b.output.length;
    plan.push({ m, judges: usable, task, worst: usable.reduce((s, j) => s + 2 * pairWorstCost(j, chars, images), 0) });
  }
  return { plan, judges };
}

/** What letting the judges vote would cost, before spending anything. */
export async function planJudgeVotes(suiteIds: string[] | undefined, count: number): Promise<JudgePlan> {
  const { plan, judges } = await judgeSetup(suiteIds, count);
  const budgets = await getBudgets();
  const worst = plan.reduce((s, p) => s + p.worst, 0);
  let blocked: string | null = null;
  if (!judges.length) blocked = "No judges are set up. Pick a judge panel in Settings.";
  else if (!plan.some((p) => p.judges.length)) blocked = "None of your judges can vote on these matchups (same lab as a model, or the answers are images and no judge can see them).";
  else if (budgets.dailyCap != null && (await spentSince(startOfToday())) >= budgets.dailyCap) blocked = "Today's spending limit is used up.";
  else if (budgets.monthlyCap != null && (await spentSince(startOfMonth())) >= budgets.monthlyCap) blocked = "This month's spending limit is used up.";
  return { matchups: plan.filter((p) => p.judges.length).length, calls: plan.reduce((s, p) => s + p.judges.length * 2, 0), judges: judges.map((j) => j.name), worst, blocked };
}

/**
 * Let the judge panel vote. Each judge sees every matchup twice, once in
 * each order; if it changes its mind with the order, that's a tie. Stops
 * before any call that could go past the cap or a spending limit.
 */
export async function runJudgeVotes(suiteIds: string[] | undefined, count: number, cap: number) {
  const { plan } = await judgeSetup(suiteIds, count);
  const budgets = await getBudgets();
  let spent = 0;
  let votes = 0;
  const errors: string[] = [];
  let stopped: string | null = null;
  for (const p of plan) {
    for (const j of p.judges) {
      const worst = 2 * pairWorstCost(j, p.task.length + p.m.a.output.length + p.m.b.output.length, (p.m.a.images?.length ? 1 : 0) + (p.m.b.images?.length ? 1 : 0));
      if (spent + worst > cap + 1e-9) stopped = `Stopped at the ${cap > 0 ? `$${cap}` : "$0"} cap.`;
      else if (budgets.dailyCap != null && (await spentSince(startOfToday())) + worst > budgets.dailyCap) stopped = "Stopped at today's spending limit.";
      else if (budgets.monthlyCap != null && (await spentSince(startOfMonth())) + worst > budgets.monthlyCap) stopped = "Stopped at this month's spending limit.";
      if (stopped) break;
      try {
        const forward = await judgeOnce(j, p.task, p.m.a, p.m.b);
        const backward = await judgeOnce(j, p.task, p.m.b, p.m.a);
        const fw = forward.winner === "1" ? "a" : forward.winner === "2" ? "b" : "tie";
        const bw = backward.winner === "1" ? "b" : backward.winner === "2" ? "a" : "tie";
        const outcome: ArenaOutcome = fw === bw ? fw : "tie";
        const cost = forward.cost + backward.cost;
        spent += cost;
        for (const r of [forward, backward]) if (r.cost > 0) await recordSpend({ runId: null, modelId: j.id, providerId: j.providerId, kind: "judge", cost: r.cost, inputTokens: r.inputTokens, outputTokens: r.outputTokens });
        await recordVote({ itemA: p.m.a.id, itemB: p.m.b.id, outcome, voter: j.id, reason: fw === bw ? forward.reason : `Changed its mind when the order flipped, so a tie. ${forward.reason}`, cost });
        votes++;
      } catch (err) {
        errors.push(`${j.name}: ${describeError(err)}`);
        if (errors.length >= 3) {
          stopped = "Stopped after repeated judge errors.";
          break;
        }
      }
    }
    if (stopped) break;
  }
  return { votes, spent, stopped, errors: errors.slice(0, 3) };
}
