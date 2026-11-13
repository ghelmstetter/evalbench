import "server-only";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import YAML from "yaml";
import { getDb, schema } from "@/db";
import type { StoredImage } from "@/db/schema";
import type { ModelView } from "@/lib/model-types";
import type { RenderedCase } from "@/lib/suite-types";
import { getBudgets, recordSpend, spentSince, startOfMonth, startOfToday } from "./budgets";
import { callModel, describeError } from "./call-model";
import { gradeOutput, type GradeResult } from "./graders";
import { callImageModel } from "./images";
import { getJudgeIds, judgeCostFor, resolveJudges } from "./judge-settings";
import { listModels } from "./models";
import { cacheKeyFor, cantDo, estimateTokens } from "./plan";
import { imagePriceOf, priceOf } from "./pricing";
import { readAttachment, SUITES_DIR, validateSuiteText } from "./suites";

export class EditorError extends Error {}

const TRASH = ".trash";

/** A suite file path from the client: inside the suites folder, YAML, not a fixture or trashed file. */
function safeFile(rel: string): string {
  const norm = rel.replace(/\\/g, "/");
  if (!/\.ya?ml$/i.test(norm) || norm.startsWith("fixtures/") || norm.startsWith(`${TRASH}/`)) throw new EditorError("Not a suite file.");
  const abs = path.resolve(SUITES_DIR, norm);
  if (!abs.startsWith(path.resolve(SUITES_DIR) + path.sep)) throw new EditorError("That file is outside the suites folder.");
  return abs;
}

/** Every suite file, including ones that don't load, so broken files can be fixed in the editor. */
export function listSuiteFiles() {
  if (!fs.existsSync(SUITES_DIR)) return [];
  return fs
    .readdirSync(SUITES_DIR, { recursive: true, encoding: "utf8" })
    .map((f) => f.replace(/\\/g, "/"))
    .filter((f) => /\.ya?ml$/i.test(f) && !f.startsWith("fixtures/") && !f.startsWith(`${TRASH}/`))
    .sort()
    .map((file) => {
      const text = fs.readFileSync(path.join(SUITES_DIR, file), "utf8");
      const { suite, issues } = validateSuiteText(text, path.join(SUITES_DIR, file));
      return {
        file,
        id: suite?.id ?? null,
        name: suite?.name ?? file,
        description: suite?.description ?? "",
        category: suite?.category ?? null,
        caseCount: suite?.cases.length ?? 0,
        warnings: suite?.warnings ?? [],
        error: issues[0]?.message ?? null,
        modifiedAt: fs.statSync(path.join(SUITES_DIR, file)).mtimeMs,
      };
    });
}

export function readSuiteSource(rel: string): string {
  const abs = safeFile(rel);
  if (!fs.existsSync(abs)) throw new EditorError("That suite file doesn't exist.");
  return fs.readFileSync(abs, "utf8").replace(/\r\n?/g, "\n");
}

/** Validate and write. `file` is the file being edited; leave it out for a new suite. */
export function saveSuite(text: string, file?: string): { file: string; id: string } {
  const target = file ? safeFile(file) : null;
  const { suite, issues } = validateSuiteText(text, target ?? path.join(SUITES_DIR, "new.yaml"));
  if (!suite) throw new EditorError(issues.map((i) => (i.line ? `Line ${i.line}: ${i.message}` : i.message)).join("\n"));
  // No other file may use the same suite ID.
  for (const f of listSuiteFiles()) if (f.id === suite.id && (!file || f.file !== file.replace(/\\/g, "/"))) throw new EditorError(`The suite ID "${suite.id}" is already used by ${f.file}. Pick another.`);
  const abs = target ?? path.join(SUITES_DIR, `${suite.id}.yaml`);
  // Always inside the suites folder (checked above), which next.config ships explicitly.
  if (!target && fs.existsSync(/*turbopackIgnore: true*/ abs)) throw new EditorError(`${suite.id}.yaml already exists.`);
  fs.writeFileSync(abs, text.replace(/\r\n?/g, "\n").replace(/\s*$/, "\n"));
  return { file: path.relative(SUITES_DIR, abs).replace(/\\/g, "/"), id: suite.id };
}

/** Move a suite to the suites/.trash folder (git-ignored), so it can be brought back. */
export function trashSuite(rel: string): string {
  const abs = safeFile(rel);
  if (!fs.existsSync(abs)) throw new EditorError("That suite file doesn't exist.");
  const dir = path.join(SUITES_DIR, TRASH);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(dir, `${path.basename(abs, path.extname(abs))}.${stamp}${path.extname(abs)}`);
  fs.renameSync(abs, dest);
  return path.relative(SUITES_DIR, dest).replace(/\\/g, "/");
}

/** A fresh YAML document from a JS object, keeping a leading comment block. */
export function toYaml(obj: unknown, headerComment?: string): string {
  const doc = new YAML.Document(obj);
  if (headerComment) doc.commentBefore = headerComment;
  return doc.toString({ lineWidth: 0, blockQuote: "literal" });
}

/* ---------------------------------------------------------------- */
/* Test one case                                                     */
/* ---------------------------------------------------------------- */

export interface CaseTestResult {
  modelId: string;
  name: string;
  lab: string;
  skipped?: string;
  error?: string;
  output?: string;
  images?: StoredImage[];
  cached?: boolean;
  cost?: number | null;
  charged?: number;
  latencyMs?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  finishReason?: string | null;
  score?: number | null;
  graders?: GradeResult[];
}

/** Worst case for one model on one case, judges included. */
function worstFor(model: ModelView, c: RenderedCase, judgeCtx: { judges: ModelView[]; models: Map<string, ModelView> }) {
  const maxOut = Math.min(c.maxOutputTokens, model.maxOutputTokens ?? Infinity);
  const inTok = estimateTokens(c);
  const answer = c.output === "image" ? imagePriceOf(model, 1, inTok) : priceOf(model, inTok, maxOut);
  return { answer, judges: judgeCostFor(c, inTok, maxOut, maxOut, judgeCtx).worst, maxOut };
}

export async function planCaseTest(text: string, caseId: string, modelIds: string[]) {
  const { suite, issues } = validateSuiteText(text);
  if (!suite) throw new EditorError(issues[0]?.message ?? "The suite doesn't load.");
  const c = suite.cases.find((x) => x.id === caseId);
  if (!c) throw new EditorError(`No case "${caseId}" in this suite.`);
  const all = await listModels();
  const byId = new Map(all.map((m) => [m.id, m]));
  const judgeCtx = { judges: resolveJudges(await getJudgeIds(), byId), models: byId };
  const db = await getDb();
  let worst = 0;
  let unknown = false;
  for (const id of modelIds) {
    const m = byId.get(id);
    if (!m || !m.available || cantDo(m, c)) continue;
    const w = worstFor(m, c, judgeCtx);
    const [hit] = await db.select({ key: schema.responseCache.key }).from(schema.responseCache).where(eq(schema.responseCache.key, cacheKeyFor(m, c, c.temperature, w.maxOut, 0)));
    if (w.answer == null) unknown = true;
    worst += (hit ? 0 : (w.answer ?? 0)) + w.judges;
  }
  return { worst, unknownPrice: unknown };
}

/**
 * Run one case of a draft suite on a few models, outside of any run.
 * Uses the answer cache (testing again is free), the graders and the
 * spending limits. Spend goes in the ledger without a run.
 */
export async function testCase(text: string, caseId: string, modelIds: string[], cap: number): Promise<CaseTestResult[]> {
  const { suite, issues } = validateSuiteText(text);
  if (!suite) throw new EditorError(issues[0]?.message ?? "The suite doesn't load.");
  const c = suite.cases.find((x) => x.id === caseId);
  if (!c) throw new EditorError(`No case "${caseId}" in this suite.`);
  const all = await listModels();
  const byId = new Map(all.map((m) => [m.id, m]));
  const judgeCtx = { judges: resolveJudges(await getJudgeIds(), byId), models: byId };
  const budgets = await getBudgets();
  const db = await getDb();
  let spent = 0;

  const results: CaseTestResult[] = [];
  for (const id of modelIds.slice(0, 6)) {
    const m = byId.get(id);
    const base = { modelId: id, name: m?.name ?? id, lab: m?.lab ?? "other" };
    if (!m || !m.available) {
      results.push({ ...base, skipped: "This model can't run (no key, or it's gone from the catalog)." });
      continue;
    }
    const why = cantDo(m, c);
    if (why) {
      results.push({ ...base, skipped: `${m.name} ${why}.` });
      continue;
    }
    const w = worstFor(m, c, judgeCtx);
    const key = cacheKeyFor(m, c, c.temperature, w.maxOut, 0);
    const [hit] = await db.select().from(schema.responseCache).where(eq(schema.responseCache.key, key));
    const worst = (hit ? 0 : (w.answer ?? 0)) + w.judges;
    const limit =
      spent + worst > cap + 1e-9
        ? `Could cost up to $${worst.toFixed(4)}, past the $${cap} cap.`
        : budgets.dailyCap != null && (await spentSince(startOfToday())) + worst > budgets.dailyCap
          ? "Would go past today's spending limit."
          : budgets.monthlyCap != null && (await spentSince(startOfMonth())) + worst > budgets.monthlyCap
            ? "Would go past this month's spending limit."
            : null;
    if (limit) {
      results.push({ ...base, skipped: limit });
      continue;
    }

    try {
      let output = "";
      let images: StoredImage[] = [];
      let cost: number | null;
      let charged = 0;
      let meta: Pick<CaseTestResult, "latencyMs" | "inputTokens" | "outputTokens" | "finishReason">;
      if (hit) {
        output = hit.output;
        images = hit.images ?? [];
        cost = hit.cost ?? (c.output === "image" ? imagePriceOf(m, images.length, hit.inputTokens ?? 0, hit.outputTokens) : priceOf(m, hit.inputTokens ?? 0, hit.outputTokens ?? 0));
        meta = { latencyMs: hit.latencyMs, inputTokens: hit.inputTokens, outputTokens: hit.outputTokens, finishReason: hit.finishReason };
      } else {
        const started = performance.now();
        let r: { inputTokens: number | null; outputTokens: number | null; reasoningTokens: number | null; finishReason: string; ttftMs: number | null };
        if (c.output === "image") {
          const g = await callImageModel({ providerId: m.providerId, modelId: m.modelId, prompt: c.messages.at(-1)?.content ?? "", inputImages: c.attachments.map(readAttachment), size: c.image?.size, aspectRatio: c.image?.aspectRatio });
          images = g.images;
          cost = imagePriceOf(m, images.length, g.inputTokens ?? estimateTokens(c), g.outputTokens);
          r = { inputTokens: g.inputTokens, outputTokens: g.outputTokens, reasoningTokens: null, finishReason: "stop", ttftMs: null };
        } else {
          const t = await callModel({
            providerId: m.providerId,
            modelId: m.modelId,
            system: c.system,
            messages: c.messages,
            attachments: c.attachments.map((a) => ({ data: readAttachment(a), mediaType: a.mediaType })),
            temperature: c.temperature,
            maxOutputTokens: w.maxOut,
            reference: c.reference,
          });
          output = t.text;
          cost = priceOf(m, t.inputTokens ?? 0, t.outputTokens ?? 0);
          r = t;
        }
        const latencyMs = Math.round(performance.now() - started);
        charged = cost ?? 0;
        spent += charged;
        await recordSpend({ runId: null, modelId: m.id, providerId: m.providerId, kind: "model", cost: charged, inputTokens: r.inputTokens, outputTokens: r.outputTokens });
        await db
          .insert(schema.responseCache)
          .values({ key, modelId: m.id, output, finishReason: r.finishReason, inputTokens: r.inputTokens, outputTokens: r.outputTokens, reasoningTokens: r.reasoningTokens, latencyMs, ttftMs: r.ttftMs, images: images.length ? images : null, cost, createdAt: new Date() })
          .onConflictDoNothing();
        meta = { latencyMs, inputTokens: r.inputTokens, outputTokens: r.outputTokens, finishReason: r.finishReason };
      }
      const graded = await gradeOutput(output, c, { candidate: m, judges: judgeCtx.judges, models: byId }, images);
      for (const g of graded.results)
        for (const s of g.spend ?? []) {
          spent += s.cost;
          await recordSpend({ runId: null, modelId: s.modelId, providerId: s.providerId, kind: "judge", cost: s.cost, inputTokens: s.inputTokens, outputTokens: s.outputTokens });
        }
      results.push({ ...base, output, images, cached: !!hit, cost, charged, ...meta, score: graded.score, graders: graded.results.map((g) => ({ ...g, spend: undefined })) });
    } catch (err) {
      results.push({ ...base, error: describeError(err) });
    }
  }
  return results;
}
