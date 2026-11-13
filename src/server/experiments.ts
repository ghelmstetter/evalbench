import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { ChatMessage } from "@/lib/suite-types";
import { getDataset } from "./datasets";
import { listModels } from "./models";
import { latestItems } from "./results";
import { SUITES_DIR } from "./suites";

/**
 * The experiment from the plan: on held-out examples, compare the base
 * model as is, with a style guide, with a few examples in the prompt, and
 * the fine-tuned model. It's an ordinary suite file, so runs, results and
 * the arena all work on it.
 */

export const experimentSuiteId = (datasetId: string) => `exp-${datasetId}`;
const experimentFile = (datasetId: string) => path.join(SUITES_DIR, "experiments", `${experimentSuiteId(datasetId)}.yaml`);

export type Variant = "plain" | "style" | "fewshot";
export const VARIANTS: { id: Variant; label: string; blurb: string }[] = [
  { id: "plain", label: "Plain", blurb: "Just the prompt." },
  { id: "style", label: "Style guide", blurb: "Your style guide in the system prompt." },
  { id: "fewshot", label: "Few-shot", blurb: "A few training examples before the prompt." },
];

const MAX_CASES = 40;

export async function writeExperimentSuite(datasetId: string, opts: { fewShot?: number } = {}) {
  const ds = await getDataset(datasetId);
  if (!ds) throw new Error("Dataset not found.");
  const holdout = ds.examples.filter((e) => e.split === "holdout").slice(0, MAX_CASES);
  const train = ds.examples.filter((e) => e.split === "train");
  if (holdout.length < 1) throw new Error("The dataset has no held-out examples yet. Add more examples (about one in five is held out).");
  const k = Math.min(opts.fewShot ?? 3, train.length);
  // The same few-shot examples for every case: picked by hash, so they don't change between regenerations.
  const shots = [...train].sort((a, b) => crypto.createHash("md5").update(a.id).digest("hex").localeCompare(crypto.createHash("md5").update(b.id).digest("hex"))).slice(0, k);
  const shotMessages: ChatMessage[] = shots.flatMap((s) => [...(s.input as ChatMessage[]), { role: "assistant" as const, content: s.output }]);

  const toks = (s: string) => Math.ceil(s.length / 3.6);
  const longest = Math.max(...holdout.map((e) => toks(e.output)));
  const typical = Math.round(holdout.reduce((s, e) => s + toks(e.output), 0) / holdout.length);
  const sys = ds.systemPrompt ?? undefined;
  const styled = ds.styleGuide ? `${sys ? `${sys}\n\n` : ""}Write in this style:\n${ds.styleGuide}` : null;
  // Keep {{ out of prompts, so the template engine leaves them alone.
  const safe = (m: ChatMessage[]) => m.map((x) => ({ role: x.role, content: x.content.replace(/\{\{/g, "{ {") }));

  const cases = holdout.flatMap((e, i) => {
    const n = String(i + 1).padStart(2, "0");
    const input = safe(e.input as ChatMessage[]);
    const title = (input.at(-1)?.content ?? "").replace(/\s+/g, " ").slice(0, 48);
    // The ideal answer: for the judges ({{ideal}}) and as the case's reference (Mock Oracle and mock fine-tunes answer with it).
    const base = { vars: { ideal: e.output.replace(/\{\{/g, "{ {") }, reference: e.output };
    const list: Record<string, unknown>[] = [
      { id: `h${n}-plain`, title: `${n} · plain · ${title}`, tags: ["variant:plain"], ...(sys ? { system: sys } : {}), messages: input, ...base },
    ];
    if (styled) list.push({ id: `h${n}-style`, title: `${n} · style guide · ${title}`, tags: ["variant:style"], system: styled, messages: input, ...base });
    if (k > 0) list.push({ id: `h${n}-fewshot`, title: `${n} · few-shot · ${title}`, tags: ["variant:fewshot"], ...(sys ? { system: sys } : {}), messages: [...safe(shotMessages), ...input], ...base });
    return list;
  });

  const suite = {
    id: experimentSuiteId(datasetId),
    name: `Experiment: ${ds.name}`,
    description: `${holdout.length} held-out examples from "${ds.name}", each as plain${styled ? ", with the style guide" : ""}${k ? ` and with ${k} examples in the prompt` : ""}. Judged against your ideal answers.`,
    category: "writing",
    defaults: { maxOutputTokens: Math.max(512, Math.min(8192, longest * 2 + 200)), expectedOutputTokens: Math.max(50, typical) },
    graders: [
      {
        type: "judge",
        id: "matches-ideal",
        weight: 4,
        reference: "{{ideal}}",
        rubric: [
          { name: "Matches the ideal", weight: 3, description: "Says what the reference answer says, in the same style, tone and length. The reference is the target, not merely an example." },
          { name: "Quality", description: "Accurate, clear and complete on its own terms." },
        ],
        instructions: "The reference is the user's own ideal answer to this exact prompt. Score how close the answer comes to it in substance, voice and format.",
      },
      { type: "ai-tells", weight: 0.5 },
    ],
    cases,
  };
  const doc = new YAML.Document(suite);
  doc.commentBefore = ` Generated from the dataset "${ds.name}" (${datasetId}) on the Fine-tune page.\n Regenerating it there overwrites this file, so edit the dataset rather than this file.`;
  fs.mkdirSync(path.dirname(experimentFile(datasetId)), { recursive: true });
  fs.writeFileSync(experimentFile(datasetId), doc.toString({ lineWidth: 0, blockQuote: "literal" }));
  return { suiteId: suite.id, cases: cases.length, holdout: holdout.length, fewShot: k, style: !!styled };
}

export function experimentExists(datasetId: string) {
  return fs.existsSync(experimentFile(datasetId));
}

/** Mean score per model and variant, from each model's latest run of the experiment. */
export async function experimentResults(datasetId: string) {
  const suiteId = experimentSuiteId(datasetId);
  const [{ groups, latest }, models] = await Promise.all([latestItems({ suiteId }), listModels()]);
  const rows = [...groups.entries()].map(([k, items]) => {
    const modelId = k.split("|")[0];
    const m = models.find((x) => x.id === modelId);
    const byVariant: Partial<Record<Variant, { score: number | null; n: number }>> = {};
    for (const v of VARIANTS) {
      const scores = items.filter((i) => i.caseId.endsWith(`-${v.id}`) && i.status === "done" && i.score != null).map((i) => i.score!);
      if (items.some((i) => i.caseId.endsWith(`-${v.id}`))) byVariant[v.id] = { score: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null, n: scores.length };
    }
    return {
      modelId,
      name: m?.name ?? modelId,
      lab: m?.lab ?? "other",
      fineTuned: m?.lineage?.datasetId === datasetId,
      lineage: m?.lineage ?? null,
      runId: latest.get(k)!,
      byVariant,
    };
  });
  return rows.sort((a, b) => Number(b.fineTuned) - Number(a.fineTuned) || (b.byVariant.plain?.score ?? 0) - (a.byVariant.plain?.score ?? 0));
}
