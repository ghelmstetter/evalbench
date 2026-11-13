import "server-only";
import crypto from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { ModelView } from "@/lib/model-types";
import type { ChatMessage, RenderedCase } from "@/lib/suite-types";
import { getBudgets, recordSpend, spentSince, startOfMonth, startOfToday } from "./budgets";
import { callModel, describeError } from "./call-model";
import { listModels } from "./models";
import { cacheKeyFor, estimateTokens } from "./plan";
import { priceOf } from "./pricing";
import { getSuites } from "./suites";

export class DatasetError extends Error {}

export interface ExampleInput {
  input: ChatMessage[];
  output: string;
  rejected?: string | null;
}

/** Share of examples held out for testing. */
export const HOLDOUT_SHARE = 0.2;

/** Train or holdout from a hash of the example, so the split is stable and needs no stored seed. */
export function splitFor(e: ExampleInput, datasetId: string): "train" | "holdout" {
  const h = crypto.createHash("sha256").update(datasetId + JSON.stringify(e.input) + e.output).digest();
  return h.readUInt16BE(0) / 65536 < HOLDOUT_SHARE ? "holdout" : "train";
}

const newId = (p: string) => `${p}${Date.now().toString(36)}${crypto.randomBytes(2).toString("hex")}`;

/* ---------------------------------------------------------------- */
/* Datasets                                                          */
/* ---------------------------------------------------------------- */

export async function createDataset(d: { name: string; description?: string; kind?: "sft" | "preference"; systemPrompt?: string; styleGuide?: string }) {
  if (!d.name.trim()) throw new DatasetError("Give the dataset a name.");
  const db = await getDb();
  const id = newId("d");
  await db.insert(schema.datasets).values({ id, name: d.name.trim(), description: d.description?.trim() || null, kind: d.kind ?? "sft", systemPrompt: d.systemPrompt?.trim() || null, styleGuide: d.styleGuide?.trim() || null, createdAt: new Date() });
  return id;
}

export async function updateDataset(id: string, d: { name?: string; description?: string | null; systemPrompt?: string | null; styleGuide?: string | null }) {
  const db = await getDb();
  const set: Partial<typeof schema.datasets.$inferInsert> = {};
  if (d.name !== undefined) set.name = d.name.trim() || "Untitled";
  if (d.description !== undefined) set.description = d.description?.trim() || null;
  if (d.systemPrompt !== undefined) set.systemPrompt = d.systemPrompt?.trim() || null;
  if (d.styleGuide !== undefined) set.styleGuide = d.styleGuide?.trim() || null;
  if (Object.keys(set).length) await db.update(schema.datasets).set(set).where(eq(schema.datasets.id, id));
}

export async function deleteDataset(id: string) {
  const db = await getDb();
  const [jobs] = await db.select({ n: sql<number>`count(*)` }).from(schema.trainingJobs).where(eq(schema.trainingJobs.datasetId, id));
  if (Number(jobs?.n) > 0) throw new DatasetError("Training jobs use this dataset, so it's kept as their record.");
  await db.delete(schema.datasets).where(eq(schema.datasets.id, id));
}

export async function listDatasets() {
  const db = await getDb();
  const rows = await db.select().from(schema.datasets).orderBy(desc(schema.datasets.createdAt));
  const counts = await db
    .select({ datasetId: schema.datasetExamples.datasetId, split: schema.datasetExamples.split, n: sql<number>`count(*)` })
    .from(schema.datasetExamples)
    .groupBy(schema.datasetExamples.datasetId, schema.datasetExamples.split);
  return rows.map((d) => ({
    ...d,
    train: Number(counts.find((c) => c.datasetId === d.id && c.split === "train")?.n ?? 0),
    holdout: Number(counts.find((c) => c.datasetId === d.id && c.split === "holdout")?.n ?? 0),
  }));
}

export async function getDataset(id: string) {
  const db = await getDb();
  const [d] = await db.select().from(schema.datasets).where(eq(schema.datasets.id, id));
  if (!d) return null;
  const examples = await db.select().from(schema.datasetExamples).where(eq(schema.datasetExamples.datasetId, id)).orderBy(asc(schema.datasetExamples.createdAt));
  return { ...d, examples };
}

export async function addExamples(datasetId: string, list: ExampleInput[], source: string, sourceRef?: (e: ExampleInput, i: number) => string | null) {
  const db = await getDb();
  const existing = await db.select({ input: schema.datasetExamples.input, output: schema.datasetExamples.output }).from(schema.datasetExamples).where(eq(schema.datasetExamples.datasetId, datasetId));
  const seen = new Set(existing.map((e) => JSON.stringify([e.input, e.output])));
  const now = Date.now();
  const rows = list
    .filter((e) => e.output.trim() && e.input.length && !seen.has(JSON.stringify([e.input, e.output])))
    .map((e, i) => ({
      id: crypto.randomUUID(),
      datasetId,
      split: splitFor(e, datasetId),
      input: e.input,
      output: e.output,
      rejected: e.rejected ?? null,
      source,
      sourceRef: sourceRef?.(e, i) ?? null,
      createdAt: new Date(now + i),
    }));
  for (let i = 0; i < rows.length; i += 200) await db.insert(schema.datasetExamples).values(rows.slice(i, i + 200));
  return { added: rows.length, duplicates: list.length - rows.length };
}

export async function updateExample(id: string, d: { output?: string; rejected?: string | null; split?: "train" | "holdout"; input?: ChatMessage[] }) {
  const db = await getDb();
  await db.update(schema.datasetExamples).set(d).where(eq(schema.datasetExamples.id, id));
}

export async function deleteExample(id: string) {
  const db = await getDb();
  await db.delete(schema.datasetExamples).where(eq(schema.datasetExamples.id, id));
}

/* ---------------------------------------------------------------- */
/* Parsing pasted data                                               */
/* ---------------------------------------------------------------- */

/** Minimal CSV: quoted fields, "" escapes, commas and newlines inside quotes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        f += '"';
        i++;
      } else if (ch === '"') q = false;
      else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") {
      row.push(f);
      f = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(f);
      rows.push(row);
      row = [];
      f = "";
    } else f += ch;
  }
  if (f || row.length) {
    row.push(f);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const asMessages = (x: unknown): ChatMessage[] | null => {
  if (typeof x === "string") return [{ role: "user", content: x }];
  if (Array.isArray(x) && x.every((m) => m && typeof m === "object" && typeof m.content === "string" && (m.role === "user" || m.role === "assistant" || m.role === "system")))
    return (x as { role: string; content: string }[]).filter((m) => m.role !== "system").map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));
  return null;
};

/**
 * Examples from pasted text. JSONL lines may be OpenAI chat format
 * ({"messages":[…]} ending in the assistant reply), {"prompt","completion"},
 * {"input","output"} or {"prompt","chosen","rejected"}. Or CSV with
 * prompt/input and output/completion/response columns.
 */
export function parseExamples(text: string): { examples: ExampleInput[]; errors: string[] } {
  const examples: ExampleInput[] = [];
  const errors: string[] = [];
  const trimmed = text.trim();
  if (!trimmed) return { examples, errors: ["Nothing to import."] };

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const lines = trimmed.startsWith("[") ? (() => {
      try {
        return (JSON.parse(trimmed) as unknown[]).map((x) => JSON.stringify(x));
      } catch {
        return [];
      }
    })() : trimmed.split(/\r?\n/).filter((l) => l.trim());
    lines.forEach((line, i) => {
      try {
        const o = JSON.parse(line) as Record<string, unknown>;
        if (Array.isArray(o.messages)) {
          const msgs = asMessages(o.messages);
          const last = msgs?.at(-1);
          if (!msgs || !last || last.role !== "assistant") throw new Error("messages must end with the assistant's reply");
          examples.push({ input: msgs.slice(0, -1), output: last.content });
          return;
        }
        const input = asMessages(o.prompt ?? o.input ?? o.question ?? o.instruction);
        const output = o.chosen ?? o.completion ?? o.output ?? o.response ?? o.answer;
        if (!input || typeof output !== "string") throw new Error("needs a prompt and an output");
        examples.push({ input, output, rejected: typeof o.rejected === "string" ? o.rejected : null });
      } catch (err) {
        errors.push(`Line ${i + 1}: ${err instanceof Error ? err.message : "not valid JSON"}`);
      }
    });
    return { examples, errors };
  }

  const rows = parseCsv(trimmed);
  const head = rows[0]?.map((h) => h.trim().toLowerCase()) ?? [];
  const pi = head.findIndex((h) => ["prompt", "input", "question", "instruction"].includes(h));
  const oi = head.findIndex((h) => ["output", "completion", "response", "answer", "chosen"].includes(h));
  const ri = head.indexOf("rejected");
  if (pi < 0 || oi < 0) return { examples, errors: ["CSV needs a header row with a prompt (or input) column and an output (or completion) column. Or paste JSONL."] };
  rows.slice(1).forEach((r, i) => {
    if (!r[pi]?.trim() || !r[oi]?.trim()) errors.push(`Row ${i + 2}: empty prompt or output`);
    else examples.push({ input: [{ role: "user", content: r[pi] }], output: r[oi], rejected: ri >= 0 ? r[ri] || null : null });
  });
  return { examples, errors };
}

/* ---------------------------------------------------------------- */
/* Imports                                                           */
/* ---------------------------------------------------------------- */

/** Cases that have a reference answer become examples. */
export async function importFromSuite(datasetId: string, suiteId: string) {
  const [suite] = getSuites([suiteId]);
  const withRef = suite.cases.filter((c) => c.reference?.trim() && c.output === "text");
  const r = await addExamples(
    datasetId,
    withRef.map((c) => ({ input: c.messages, output: c.reference!.trim() })),
    "suite",
    (_, i) => `${suiteId}/${withRef[i].id}`,
  );
  return { ...r, skipped: suite.cases.length - withRef.length };
}

/** The prompts a teacher will answer: a suite's text cases, or pasted prompts (one per line or blank-line separated). */
function teacherPrompts(source: { suiteId?: string; prompts?: string }, system: string | null): RenderedCase[] {
  if (source.suiteId) {
    const [suite] = getSuites([source.suiteId]);
    return suite.cases.filter((c) => c.output === "text").map((c) => ({ ...c, system: system ?? c.system }));
  }
  const text = (source.prompts ?? "").trim();
  const parts = text.includes("\n\n") ? text.split(/\n\s*\n/) : text.split(/\r?\n/);
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p, i) => ({ id: `p${i + 1}`, title: p.slice(0, 40), system: system ?? undefined, messages: [{ role: "user" as const, content: p }], tags: [], graders: [], maxOutputTokens: 2048, vars: {}, output: "text" as const, attachments: [] }));
}

export async function planDistill(datasetId: string, teacherId: string, source: { suiteId?: string; prompts?: string }) {
  const ds = await getDataset(datasetId);
  if (!ds) throw new DatasetError("Dataset not found.");
  const teacher = (await listModels()).find((m) => m.id === teacherId);
  if (!teacher?.available) throw new DatasetError("That teacher model can't run.");
  const cases = teacherPrompts(source, ds.systemPrompt);
  const worst = cases.reduce((s, c) => s + (priceOf(teacher, estimateTokens(c), c.maxOutputTokens) ?? 0), 0);
  const likely = cases.reduce((s, c) => s + (priceOf(teacher, estimateTokens(c), Math.min(c.maxOutputTokens, 600)) ?? 0), 0);
  return { prompts: cases.length, worst, likely, unknownPrice: teacher.inputPrice == null };
}

/**
 * Output distillation: a strong "teacher" model answers the prompts, and its
 * answers become training examples for a smaller student. Uses the answer
 * cache, the cap and the spending limits.
 */
export async function distill(datasetId: string, teacherId: string, source: { suiteId?: string; prompts?: string }, cap: number) {
  const ds = await getDataset(datasetId);
  if (!ds) throw new DatasetError("Dataset not found.");
  const teacher: ModelView | undefined = (await listModels()).find((m) => m.id === teacherId);
  if (!teacher?.available) throw new DatasetError("That teacher model can't run.");
  const cases = teacherPrompts(source, ds.systemPrompt);
  const budgets = await getBudgets();
  const db = await getDb();
  let spent = 0;
  const made: ExampleInput[] = [];
  const refs: string[] = [];
  const errors: string[] = [];
  let stopped: string | null = null;
  for (const c of cases) {
    const maxOut = Math.min(c.maxOutputTokens, teacher.maxOutputTokens ?? Infinity);
    const key = cacheKeyFor(teacher, c, c.temperature, maxOut, 0);
    const [hit] = await db.select().from(schema.responseCache).where(eq(schema.responseCache.key, key));
    let text: string;
    if (hit) text = hit.output;
    else {
      const worst = priceOf(teacher, estimateTokens(c), maxOut) ?? 0;
      if (spent + worst > cap + 1e-9) stopped = `Stopped at the $${cap} cap.`;
      else if (budgets.dailyCap != null && (await spentSince(startOfToday())) + worst > budgets.dailyCap) stopped = "Stopped at today's spending limit.";
      else if (budgets.monthlyCap != null && (await spentSince(startOfMonth())) + worst > budgets.monthlyCap) stopped = "Stopped at this month's spending limit.";
      if (stopped) break;
      try {
        const r = await callModel({ providerId: teacher.providerId, modelId: teacher.modelId, system: c.system, messages: c.messages, temperature: c.temperature, maxOutputTokens: maxOut, reference: c.reference });
        const cost = priceOf(teacher, r.inputTokens ?? 0, r.outputTokens ?? 0) ?? 0;
        spent += cost;
        await recordSpend({ runId: null, modelId: teacher.id, providerId: teacher.providerId, kind: "model", cost, inputTokens: r.inputTokens, outputTokens: r.outputTokens });
        await db
          .insert(schema.responseCache)
          .values({ key, modelId: teacher.id, output: r.text, finishReason: r.finishReason, inputTokens: r.inputTokens, outputTokens: r.outputTokens, reasoningTokens: r.reasoningTokens, latencyMs: r.latencyMs, ttftMs: r.ttftMs, cost, createdAt: new Date() })
          .onConflictDoNothing();
        if (r.finishReason === "length") errors.push(`${c.title}: the answer hit the length limit and was cut off; skipped.`);
        text = r.finishReason === "length" ? "" : r.text;
      } catch (err) {
        errors.push(`${c.title}: ${describeError(err)}`);
        continue;
      }
    }
    if (!text.trim()) continue;
    made.push({ input: c.messages, output: text.trim() });
    refs.push(source.suiteId ? `${source.suiteId}/${c.id}` : c.title);
  }
  const r = await addExamples(datasetId, made, "teacher", (_, i) => `${teacher.id} · ${refs[i]}`);
  if (r.added) {
    const teachers = [...new Set([...(ds.teacherModelIds ?? []), teacher.id])];
    await db.update(schema.datasets).set({ teacherModelIds: teachers }).where(eq(schema.datasets.id, datasetId));
  }
  return { ...r, spent, stopped, errors: errors.slice(0, 5) };
}

/* ---------------------------------------------------------------- */
/* Export                                                            */
/* ---------------------------------------------------------------- */

export type ExportFormat = "openai-chat" | "openai-dpo";

/** Training files: one JSON object per line. The dataset's system prompt goes first. */
export async function exportJsonl(datasetId: string, split: "train" | "holdout" | "all", format: ExportFormat = "openai-chat"): Promise<string> {
  const ds = await getDataset(datasetId);
  if (!ds) throw new DatasetError("Dataset not found.");
  const rows = ds.examples.filter((e) => split === "all" || e.split === split);
  const sys = ds.systemPrompt ? [{ role: "system", content: ds.systemPrompt }] : [];
  return rows
    .map((e) => {
      if (format === "openai-dpo") {
        if (!e.rejected) return null;
        return JSON.stringify({ input: { messages: [...sys, ...e.input] }, preferred_output: [{ role: "assistant", content: e.output }], non_preferred_output: [{ role: "assistant", content: e.rejected }] });
      }
      return JSON.stringify({ messages: [...sys, ...e.input, { role: "assistant", content: e.output }] });
    })
    .filter(Boolean)
    .join("\n");
}

/** Rough training tokens for one epoch, for cost estimates. */
export async function trainingTokens(datasetId: string): Promise<number> {
  const ds = await getDataset(datasetId);
  if (!ds) return 0;
  const sys = ds.systemPrompt?.length ?? 0;
  return Math.ceil(ds.examples.filter((e) => e.split === "train").reduce((s, e) => s + sys + e.input.reduce((a, m) => a + m.content.length, 0) + e.output.length + 40, 0) / 3.6);
}

export async function datasetCounts(datasetId: string) {
  const db = await getDb();
  const rows = await db
    .select({ split: schema.datasetExamples.split, n: sql<number>`count(*)`, withRejected: sql<number>`sum(case when ${schema.datasetExamples.rejected} is not null then 1 else 0 end)` })
    .from(schema.datasetExamples)
    .where(and(eq(schema.datasetExamples.datasetId, datasetId)))
    .groupBy(schema.datasetExamples.split);
  return {
    train: Number(rows.find((r) => r.split === "train")?.n ?? 0),
    holdout: Number(rows.find((r) => r.split === "holdout")?.n ?? 0),
    preference: rows.reduce((s, r) => s + Number(r.withRejected ?? 0), 0),
  };
}
