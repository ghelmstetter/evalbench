import "server-only";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { and, asc, desc, eq, inArray, isNull, lt, or } from "drizzle-orm";
import pLimit from "p-limit";
import { getDb, schema } from "@/db";
import type { RunSpec, RunStatus, StoredImage } from "@/db/schema";
import type { ModelView } from "@/lib/model-types";
import type { LoadedSuite, RenderedCase } from "@/lib/suite-types";
import { getProvider } from "@/lib/providers";
import { formatMoney } from "@/lib/format";
import { getBudgets, recordSpend, runSpendByModel, spentSince, startOfMonth, startOfToday } from "./budgets";
import { callModel, describeError } from "./call-model";
import { gradeOutput } from "./graders";
import { callImageModel } from "./images";
import { imagePriceOf } from "./pricing";
import { listModels } from "./models";
import { getJudgeIds, judgeCostFor, resolveJudges } from "./judge-settings";
import { estimateRun, estimateTokens, priceOf, resolveModels } from "./plan";
import { getSuites, readAttachment } from "./suites";

/* ---------------------------------------------------------------- */
/* Live events and the in-process registry                          */
/* ---------------------------------------------------------------- */

export type RunEvent = { type: "item"; item: ItemRow } | { type: "run"; run: RunRow };
type ItemRow = typeof schema.runItems.$inferSelect;
type RunRow = typeof schema.runs.$inferSelect;

interface Active {
  abort: AbortController;
  done: Promise<void>;
}

const g = globalThis as unknown as { __runBus?: EventEmitter; __activeRuns?: Map<string, Active> };
export const runBus = (g.__runBus ??= Object.assign(new EventEmitter(), {}).setMaxListeners(100));
const active = (g.__activeRuns ??= new Map<string, Active>());

const emit = (runId: string, ev: RunEvent) => runBus.emit(runId, ev);

/** Calls at once per provider. Local servers get one, so a laptop GPU isn't swamped. */
function concurrencyFor(providerId: string): number {
  const p = getProvider(providerId);
  if (providerId === "mock") return 4;
  return p?.host === "local" ? 1 : 4;
}

export const money = (n: number) => formatMoney(n);

const HEARTBEAT_MS = 4000;
const STALE_MS = 20_000;

/* ---------------------------------------------------------------- */
/* Create                                                            */
/* ---------------------------------------------------------------- */

export class RunError extends Error {
  constructor(
    message: string,
    public status = 400,
    public data?: unknown,
  ) {
    super(message);
  }
}

export async function prepareRun(spec: RunSpec) {
  if (!spec.suiteIds.length) throw new RunError("Pick at least one suite.");
  if (!spec.modelIds.length) throw new RunError("Pick at least one model.");
  if (!(spec.repeats >= 1 && spec.repeats <= 20)) throw new RunError("Repeats must be between 1 and 20.");
  const suites = getSuites(spec.suiteIds);
  const models = await resolveModels(spec.modelIds);
  const { estimate, items } = await estimateRun(spec, suites, models);
  if (!items.length) throw new RunError(`None of the picked models can do these cases. ${estimate.warnings.join(" ")}`, 422, { estimate });
  return { suites, models, estimate, items };
}

export async function createRun(spec: RunSpec, opts: { name?: string; approved?: boolean } = {}): Promise<RunRow> {
  const { suites, models, estimate, items } = await prepareRun(spec);
  if (estimate.budget.blocked) throw new RunError(estimate.budget.blocked, 422, { estimate });
  if (estimate.budget.needsApproval && !opts.approved) throw new RunError("This run is above your approval threshold. Confirm to start it.", 409, { estimate });

  const db = await getDb();
  const id = `r${Date.now().toString(36)}${crypto.randomBytes(2).toString("hex")}`;
  const name = opts.name?.trim() || `${suites.map((s) => s.name).join(" + ")} · ${models.length} model${models.length === 1 ? "" : "s"}`;
  const now = new Date();
  const [run] = await db
    .insert(schema.runs)
    .values({ id, name, status: "queued", spec, suites: suites as unknown[], estimate, itemCount: items.length, createdAt: now })
    .returning();

  const rows = items.map((it) => ({
    id: crypto.randomUUID(),
    runId: id,
    suiteId: it.suiteId,
    caseId: it.testCase.id,
    modelId: it.model.id,
    repeat: it.repeat,
    status: "pending" as const,
    cacheKey: it.cacheKey,
    estWorstCost: it.worst,
  }));
  for (let i = 0; i < rows.length; i += 200) await db.insert(schema.runItems).values(rows.slice(i, i + 200));
  return run;
}

/* ---------------------------------------------------------------- */
/* Execute                                                           */
/* ---------------------------------------------------------------- */

export function isActive(runId: string) {
  return active.has(runId);
}

/** Start (or resume) a run in this process. Returns once it's under way; `done` resolves when it ends. */
export async function startRun(runId: string, opts: { budgetCap?: number } = {}): Promise<{ done: Promise<void> }> {
  if (active.has(runId)) throw new RunError("This run is already going.", 409);
  const db = await getDb();
  await reconcileStaleRuns();
  const [run] = await db.select().from(schema.runs).where(eq(schema.runs.id, runId));
  if (!run) throw new RunError("Run not found.", 404);
  if (run.status === "running") throw new RunError("Another process is running this run.", 409);
  if (run.status === "completed") throw new RunError("This run already finished.", 409);

  let spec = run.spec;
  if (opts.budgetCap != null) {
    if (!(opts.budgetCap > 0)) throw new RunError("The cap must be above $0.");
    spec = { ...spec, budgetCap: opts.budgetCap };
  }
  // Resuming also retries tasks that failed last time.
  await db
    .update(schema.runItems)
    .set({ status: "pending", startedAt: null, error: null })
    .where(and(eq(schema.runItems.runId, runId), inArray(schema.runItems.status, ["running", "error"])));
  const [started] = await db
    .update(schema.runs)
    .set({ status: "running", spec, stopReason: null, startedAt: run.startedAt ?? new Date(), finishedAt: null, heartbeatAt: new Date() })
    .where(eq(schema.runs.id, runId))
    .returning();
  emit(runId, { type: "run", run: started });

  const abort = new AbortController();
  const done = execute(started, abort).catch(async (err) => {
    await finish(runId, "failed", describeError(err));
  });
  active.set(runId, { abort, done });
  done.finally(() => active.delete(runId));
  return { done };
}

export async function cancelRun(runId: string): Promise<void> {
  const a = active.get(runId);
  if (a) {
    a.abort.abort();
    await a.done;
    return;
  }
  const db = await getDb();
  const [run] = await db.select().from(schema.runs).where(eq(schema.runs.id, runId));
  if (!run) throw new RunError("Run not found.", 404);
  if (run.status === "running") throw new RunError("This run is going in another process (probably the command line). Stop it there.", 409);
  if (run.status === "queued" || run.status === "interrupted" || run.status === "budget_stopped") await finish(runId, "cancelled", "Cancelled");
}

async function finish(runId: string, status: RunStatus, stopReason: string | null) {
  const db = await getDb();
  const [run] = await db.update(schema.runs).set({ status, stopReason, finishedAt: new Date(), heartbeatAt: null }).where(eq(schema.runs.id, runId)).returning();
  if (run) emit(runId, { type: "run", run });
}

async function execute(run: RunRow, abort: AbortController) {
  const db = await getDb();
  const runId = run.id;
  const suites = run.suites as LoadedSuite[];
  const caseOf = new Map<string, RenderedCase>();
  // Snapshots from before image support lack these fields.
  for (const s of suites) for (const c of s.cases) caseOf.set(`${s.id}|${c.id}`, { ...c, output: c.output ?? "text", attachments: c.attachments ?? [] });
  const allModels = new Map((await listModels()).map((m) => [m.id, m]));

  const items = await db
    .select()
    .from(schema.runItems)
    .where(and(eq(schema.runItems.runId, runId), eq(schema.runItems.status, "pending")))
    .orderBy(asc(schema.runItems.repeat), asc(schema.runItems.suiteId), asc(schema.runItems.caseId));

  const budgets = await getBudgets();
  const cap = run.spec.budgetCap;
  let runCharged = run.charged;
  const modelCharged = await runSpendByModel(runId);
  let reserved = 0;
  const reservedByModel = new Map<string, number>();
  const blockedModels = new Map<string, string>();

  const heartbeat = setInterval(() => {
    db.update(schema.runs).set({ heartbeatAt: new Date() }).where(eq(schema.runs.id, runId)).catch(() => {});
  }, HEARTBEAT_MS);

  const gate = pLimit(1);
  const limiters = new Map<string, ReturnType<typeof pLimit>>();
  const limiterFor = (providerId: string) => {
    let l = limiters.get(providerId);
    if (!l) limiters.set(providerId, (l = pLimit(concurrencyFor(providerId))));
    return l;
  };

  async function saveItem(id: string, set: Partial<ItemRow>) {
    const [item] = await db.update(schema.runItems).set(set).where(eq(schema.runItems.id, id)).returning();
    if (item) emit(runId, { type: "item", item });
    return item;
  }

  async function addCharge(amount: number) {
    runCharged += amount;
    const [r] = await db.update(schema.runs).set({ charged: runCharged }).where(eq(schema.runs.id, runId)).returning();
    if (r) emit(runId, { type: "run", run: r });
  }

  const judgeCtx = { judges: resolveJudges(await getJudgeIds(), allModels), models: allModels };

  async function grade(item: ItemRow, output: string, testCase: RenderedCase, candidate: ModelView, images: StoredImage[] = []) {
    const { results, score } = await gradeOutput(output, testCase, { candidate, judges: judgeCtx.judges, models: allModels, signal: abort.signal }, images);
    await db.delete(schema.scores).where(eq(schema.scores.itemId, item.id));
    if (results.length)
      await db.insert(schema.scores).values(
        results.map((r) => ({
          id: crypto.randomUUID(),
          itemId: item.id,
          runId,
          graderId: r.graderId,
          graderType: r.graderType,
          weight: r.failed ? 0 : r.weight,
          score: r.score,
          pass: r.pass,
          details: { ...(r.details ?? {}), ...(r.failed ? { failed: true } : {}) },
          cost: r.cost,
        })),
      );
    // Judges bill the run; they don't count against the candidate's per-model limit.
    for (const r of results)
      for (const s of r.spend ?? []) {
        await recordSpend({ runId, modelId: s.modelId, providerId: s.providerId, kind: "judge", cost: s.cost, inputTokens: s.inputTokens, outputTokens: s.outputTokens });
        await addCharge(s.cost);
      }
    return score;
  }

  /** Check the limits and hold `amount` in one step, so parallel calls can't both squeeze past a cap. */
  function reserve(model: ModelView, amount: number): Promise<boolean> {
    return gate(async () => {
      for (;;) {
        if (abort.signal.aborted || blockedModels.has(model.id)) return false;
        if (amount <= 0) break;
        const room = await headroom(model);
        if (amount <= room.left + 1e-9) break;
        // It would fit once calls in flight finish and release what they hold.
        if (amount <= room.leftWhenIdle + 1e-9 && reserved > 0) {
          await new Promise((r) => setTimeout(r, 100));
          continue;
        }
        blockedModels.set(model.id, `${model.name}: next task could cost up to ${money(amount)}, more than the ${money(Math.max(0, room.leftWhenIdle))} left under ${room.label}.`);
        return false;
      }
      reserved += amount;
      reservedByModel.set(model.id, (reservedByModel.get(model.id) ?? 0) + amount);
      return true;
    });
  }
  function release(model: ModelView, amount: number) {
    reserved -= amount;
    reservedByModel.set(model.id, (reservedByModel.get(model.id) ?? 0) - amount);
  }

  /**
   * The tightest limit for this model's next call. `left` counts money held for calls
   * in flight as spent; `leftWhenIdle` doesn't, so we know whether waiting would help.
   */
  async function headroom(model: ModelView): Promise<{ label: string; left: number; leftWhenIdle: number }> {
    const limits: { label: string; left: number; held: number }[] = [{ label: "the run cap", left: cap - runCharged, held: reserved }];
    if (budgets.perModelCap != null) limits.push({ label: "the per-model limit", left: budgets.perModelCap - (modelCharged.get(model.id) ?? 0), held: reservedByModel.get(model.id) ?? 0 });
    if (budgets.dailyCap != null) limits.push({ label: "today's limit", left: budgets.dailyCap - (await spentSince(startOfToday())), held: reserved });
    if (budgets.monthlyCap != null) limits.push({ label: "this month's limit", left: budgets.monthlyCap - (await spentSince(startOfMonth())), held: reserved });
    const tightest = limits.reduce((a, b) => (b.left - b.held < a.left - a.held ? b : a));
    return { label: tightest.label, left: tightest.left - tightest.held, leftWhenIdle: Math.min(...limits.map((l) => l.left)) };
  }

  async function runItem(item: ItemRow) {
    if (abort.signal.aborted || blockedModels.has(item.modelId)) return;
    const model = allModels.get(item.modelId);
    const testCase = caseOf.get(`${item.suiteId}|${item.caseId}`);
    if (!model || !testCase) {
      await saveItem(item.id, { status: "error", error: !model ? "Model no longer in the catalog" : "Case missing from the suite snapshot", finishedAt: new Date() });
      return;
    }

    const maxOut = Math.min(run.spec.maxOutputTokens ?? testCase.maxOutputTokens, model.maxOutputTokens ?? Infinity);
    // Judges may be called even for a cached answer (say, after a rubric change), so their worst case is always held.
    const judgeWorst = judgeCostFor(testCase, estimateTokens(testCase), maxOut, maxOut, judgeCtx).worst;

    // Cached answer: free, and identical to what this model said before.
    const [hit] = await db.select().from(schema.responseCache).where(eq(schema.responseCache.key, item.cacheKey));
    if (hit) {
      if (!(await reserve(model, judgeWorst))) return;
      try {
        await saveItem(item.id, { status: "running", startedAt: new Date(), error: null });
        const images = hit.images ?? [];
        const score = await grade(item, hit.output, testCase, model, images);
        const cost = hit.cost ?? (testCase.output === "image" ? imagePriceOf(model, images.length, hit.inputTokens ?? 0, hit.outputTokens) : priceOf(model, hit.inputTokens ?? 0, hit.outputTokens ?? 0));
        await saveItem(item.id, {
          status: "done",
          cached: true,
          output: hit.output,
          images: images.length ? images : null,
          finishReason: hit.finishReason,
          inputTokens: hit.inputTokens,
          outputTokens: hit.outputTokens,
          reasoningTokens: hit.reasoningTokens,
          cost,
          charged: 0,
          latencyMs: hit.latencyMs,
          ttftMs: hit.ttftMs,
          tokensPerSec: tps(hit.outputTokens, hit.latencyMs, hit.ttftMs),
          score,
          error: null,
          finishedAt: new Date(),
        });
      } catch (err) {
        if (abort.signal.aborted) await saveItem(item.id, { status: "pending", startedAt: null });
        else await saveItem(item.id, { status: "error", error: describeError(err), finishedAt: new Date() });
      } finally {
        release(model, judgeWorst);
      }
      return;
    }

    const worst = (item.estWorstCost ?? 0) + judgeWorst;
    if (!(await reserve(model, worst))) return;
    await saveItem(item.id, { status: "running", startedAt: new Date(), error: null });
    try {
      const r = testCase.output === "image" ? await generate(model, testCase) : await answer(model, testCase, maxOut);
      const cost = r.cost;
      const charged = cost ?? 0;
      modelCharged.set(model.id, (modelCharged.get(model.id) ?? 0) + charged);
      await recordSpend({ runId, modelId: model.id, providerId: model.providerId, kind: "model", cost: charged, inputTokens: r.inputTokens, outputTokens: r.outputTokens });
      await addCharge(charged);
      await db
        .insert(schema.responseCache)
        .values({
          key: item.cacheKey,
          modelId: model.id,
          output: r.text,
          finishReason: r.finishReason,
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          reasoningTokens: r.reasoningTokens,
          latencyMs: r.latencyMs,
          ttftMs: r.ttftMs,
          images: r.images.length ? r.images : null,
          cost,
          createdAt: new Date(),
        })
        .onConflictDoNothing();
      // Save the answer before judging, so the grid shows it while judges work.
      await saveItem(item.id, { output: r.text, images: r.images.length ? r.images : null, inputTokens: r.inputTokens, outputTokens: r.outputTokens, cost, charged });
      const score = await grade(item, r.text, testCase, model, r.images);
      await saveItem(item.id, {
        status: "done",
        output: r.text,
        finishReason: r.finishReason,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        reasoningTokens: r.reasoningTokens,
        cost,
        charged,
        latencyMs: r.latencyMs,
        ttftMs: r.ttftMs,
        tokensPerSec: tps(r.outputTokens, r.latencyMs, r.ttftMs),
        score,
        finishedAt: new Date(),
      });
    } catch (err) {
      if (abort.signal.aborted) await saveItem(item.id, { status: "pending", startedAt: null });
      else await saveItem(item.id, { status: "error", error: describeError(err), finishedAt: new Date() });
    } finally {
      release(model, worst);
    }
  }

  /** A text answer, with any attached images sent along. */
  async function answer(model: ModelView, testCase: RenderedCase, maxOut: number) {
    const r = await callModel({
      providerId: model.providerId,
      modelId: model.modelId,
      system: testCase.system,
      messages: testCase.messages,
      attachments: testCase.attachments.map((a) => ({ data: readAttachment(a), mediaType: a.mediaType })),
      temperature: run.spec.temperature ?? testCase.temperature,
      maxOutputTokens: maxOut,
      signal: abort.signal,
      reference: testCase.reference,
    });
    return { ...r, images: [] as StoredImage[], cost: priceOf(model, r.inputTokens ?? 0, r.outputTokens ?? 0) };
  }

  /** An image. The prompt is the last user message; attachments become images to edit. */
  async function generate(model: ModelView, testCase: RenderedCase) {
    const prompt = testCase.messages.at(-1)?.content ?? "";
    const r = await callImageModel({
      providerId: model.providerId,
      modelId: model.modelId,
      prompt,
      inputImages: testCase.attachments.map(readAttachment),
      size: testCase.image?.size,
      aspectRatio: testCase.image?.aspectRatio,
      signal: abort.signal,
    });
    return {
      text: "",
      images: r.images,
      finishReason: "stop",
      inputTokens: r.inputTokens,
      outputTokens: r.outputTokens,
      reasoningTokens: null,
      latencyMs: r.latencyMs,
      ttftMs: null,
      cost: imagePriceOf(model, r.images.length, r.inputTokens ?? estimateTokens(testCase), r.outputTokens),
    };
  }

  try {
    await Promise.all(items.map((item) => limiterFor(allModels.get(item.modelId)?.providerId ?? "?")(() => runItem(item))));
  } finally {
    clearInterval(heartbeat);
  }

  if (abort.signal.aborted) return finish(runId, "cancelled", "Cancelled");
  const remaining = await db
    .select({ id: schema.runItems.id })
    .from(schema.runItems)
    .where(and(eq(schema.runItems.runId, runId), eq(schema.runItems.status, "pending")));
  if (remaining.length) {
    const reasons = [...blockedModels.values()].join(" ");
    return finish(runId, "budget_stopped", `${remaining.length} task${remaining.length === 1 ? "" : "s"} not run. ${reasons} Raise the limit and resume to finish.`);
  }
  return finish(runId, "completed", null);
}

function tps(outputTokens: number | null, latencyMs: number | null, ttftMs: number | null): number | null {
  if (!outputTokens || !latencyMs) return null;
  const genMs = latencyMs - (ttftMs ?? 0);
  return genMs > 50 ? +(outputTokens / (genMs / 1000)).toFixed(1) : null;
}

/* ---------------------------------------------------------------- */
/* Read                                                              */
/* ---------------------------------------------------------------- */

/** Runs marked running whose process went away (server restart, closed terminal) become resumable. */
export async function reconcileStaleRuns() {
  const db = await getDb();
  const cutoff = new Date(Date.now() - STALE_MS);
  const stale = await db
    .select({ id: schema.runs.id })
    .from(schema.runs)
    .where(and(eq(schema.runs.status, "running"), or(isNull(schema.runs.heartbeatAt), lt(schema.runs.heartbeatAt, cutoff))));
  const ids = stale.map((r) => r.id).filter((id) => !active.has(id));
  if (!ids.length) return;
  await db.update(schema.runItems).set({ status: "pending", startedAt: null }).where(and(inArray(schema.runItems.runId, ids), eq(schema.runItems.status, "running")));
  await db.update(schema.runs).set({ status: "interrupted", stopReason: "The process running this was stopped. Resume to finish.", heartbeatAt: null }).where(inArray(schema.runs.id, ids));
}

export async function listRuns(limit = 50) {
  await reconcileStaleRuns();
  const db = await getDb();
  return db.select().from(schema.runs).orderBy(desc(schema.runs.createdAt)).limit(limit);
}

export async function getRun(runId: string) {
  await reconcileStaleRuns();
  const db = await getDb();
  const [run] = await db.select().from(schema.runs).where(eq(schema.runs.id, runId));
  if (!run) return null;
  const [items, scoreRows] = await Promise.all([
    db.select().from(schema.runItems).where(eq(schema.runItems.runId, runId)),
    db.select().from(schema.scores).where(eq(schema.scores.runId, runId)),
  ]);
  return { run, items, scores: scoreRows };
}

export type RunDetail = NonNullable<Awaited<ReturnType<typeof getRun>>>;
