import "server-only";
import type { StoredImage } from "@/db/schema";
import type { ModelView } from "@/lib/model-types";
import type { GraderSpec, RenderedCase } from "@/lib/suite-types";
import { detectTells } from "@/lib/tells";
import { runCodeTests } from "./code-runner";
import { readImage } from "./images";
import { judgeMedia, readTextInImage, runJudgePanel, type JudgeSpend } from "./judge";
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
  /** Generated images, for image tasks. */
  images: StoredImage[];
}

type Grader = (spec: GraderSpec, input: GradeInput) => Promise<Omit<GradeResult, "graderId" | "graderType" | "weight">>;

const str = (v: unknown, fallback = ""): string => (v === undefined || v === null ? fallback : String(v));
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

const pass = (ok: boolean, details?: Record<string, unknown>) => ({ score: ok ? 1 : 0, pass: ok, details, cost: 0 });

/** The judge has to look at images: an image answer, or images the user attached. */
export const needsVision = (c: Pick<RenderedCase, "output" | "attachments">) => c.output === "image" || c.attachments.length > 0;

/** Judges a grader asks for by name, or the run's panel. With `vision`, only those that can see images. */
export function judgesFor(spec: GraderSpec, ctx: Pick<GradeContext, "judges" | "models">, vision = false): ModelView[] {
  const list = Array.isArray(spec.judges) && spec.judges.length ? spec.judges.map((id) => ctx.models.get(String(id))).filter((m): m is ModelView => !!m && m.available) : ctx.judges;
  return vision ? list.filter((m) => m.inputModalities.includes("image")) : list;
}

const NO_VISION = "No judge can see images. Add a vision model (one that reads images) to the judge panel in Settings.";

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
  async judge(spec, { output, testCase, ctx, images }) {
    const vision = needsVision(testCase);
    const judges = judgesFor(spec, ctx, vision);
    if (!judges.length) return { score: 0, pass: false, cost: 0, failed: true, details: { error: vision && judgesFor(spec, ctx).length ? NO_VISION : "No judges available. Pick a judge panel in Settings, or name runnable judges in the suite." } };
    if (!ctx.candidate) return { score: 0, pass: false, cost: 0, failed: true, details: { error: "No candidate model in context." } };
    if (testCase.output === "image" && !images.length) return { score: 0, pass: false, cost: 0, details: { error: "No image to judge." } };
    const media = vision ? judgeMedia(testCase, images) : undefined;
    const r = await runJudgePanel({ judges, candidate: ctx.candidate, spec, testCase, answer: output, media, signal: ctx.signal });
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

  /** Options: width, height, minWidth, minHeight, aspectRatio ("16:9"), tolerance (default 0.03). */
  async "image-size"(spec, { images }) {
    const img = images[0];
    if (!img) return pass(false, { error: "No image." });
    if (img.width == null || img.height == null) return { score: 0, pass: false, cost: 0, failed: true, details: { error: "Couldn't read the image's size." } };
    const checks: { label: string; ok: boolean }[] = [];
    const num = (k: string) => (typeof spec[k] === "number" ? (spec[k] as number) : null);
    if (num("width") != null) checks.push({ label: `width ${num("width")}`, ok: img.width === num("width") });
    if (num("height") != null) checks.push({ label: `height ${num("height")}`, ok: img.height === num("height") });
    if (num("minWidth") != null) checks.push({ label: `width ≥ ${num("minWidth")}`, ok: img.width >= num("minWidth")! });
    if (num("minHeight") != null) checks.push({ label: `height ≥ ${num("minHeight")}`, ok: img.height >= num("minHeight")! });
    const ar = str(spec.aspectRatio).match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
    if (ar) {
      const want = +ar[1] / +ar[2];
      const got = img.width / img.height;
      const tol = typeof spec.tolerance === "number" ? spec.tolerance : 0.03;
      checks.push({ label: `aspect ${ar[0]}`, ok: Math.abs(got - want) / want <= tol });
    }
    if (!checks.length) return { score: 0, pass: false, cost: 0, failed: true, details: { error: "image-size needs width, height, minWidth, minHeight or aspectRatio." } };
    const passed = checks.filter((c) => c.ok).length;
    return { score: passed / checks.length, pass: passed === checks.length, cost: 0, details: { width: img.width, height: img.height, checks } };
  },

  /** Options: text (what the image should say), judges, passAt (default 0.95, so one wrong letter fails). A vision model reads the image. */
  async "image-text"(spec, { images, ctx }) {
    const want = str(spec.text);
    if (!want) return { score: 0, pass: false, cost: 0, failed: true, details: { error: "image-text needs a `text` option." } };
    const img = images[0];
    if (!img) return pass(false, { error: "No image.", want });
    const reader = judgesFor(spec, ctx, true)[0];
    if (!reader) return { score: 0, pass: false, cost: 0, failed: true, details: { error: NO_VISION } };
    const r = await readTextInImage(reader, { data: readImage(img), mediaType: img.mediaType, sha: img.file }, ctx.signal);
    const similarity = textMatch(want, r.text);
    const passAt = typeof spec.passAt === "number" ? spec.passAt : 0.95;
    return {
      score: similarity,
      pass: similarity >= passAt,
      cost: r.cost ?? 0,
      spend: r.spend ? [r.spend] : [],
      details: { want, read: r.text, similarity: +similarity.toFixed(3), reader: reader.name, cached: r.cached },
    };
  },

  /** Repeated phrases: the share of word n-grams (default 3) that repeat. Options: n, maxShare (score 0 here, default 0.12), passBelow (default 0.04). */
  async repetition(spec, { output }) {
    const n = typeof spec.n === "number" ? Math.max(2, Math.min(6, spec.n)) : 3;
    const r = repeatedPhrases(output, n);
    const maxShare = typeof spec.maxShare === "number" ? spec.maxShare : 0.12;
    const passBelow = typeof spec.passBelow === "number" ? spec.passBelow : 0.04;
    return {
      score: Math.max(0, Math.min(1, 1 - r.share / maxShare)),
      pass: r.share <= passBelow,
      cost: 0,
      details: { share: +r.share.toFixed(3), n, total: r.total, top: r.top },
    };
  },
};

/** Words that don't make a phrase distinctive on their own. */
const STOP = new Set("a an the and or but of to in on at for with by from as is was were be been it its he she they them his her their i me my we our you your that this there then than so not no".split(" "));

export function repeatedPhrases(text: string, n: number) {
  const words = (text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []).map((w) => w.replace(/^'+|'+$/g, ""));
  const counts = new Map<string, number>();
  let total = 0;
  for (let i = 0; i + n <= words.length; i++) {
    const gram = words.slice(i, i + n);
    if (gram.every((w) => STOP.has(w))) continue;
    total++;
    const k = gram.join(" ");
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let repeats = 0;
  for (const c of counts.values()) if (c > 1) repeats += c - 1;
  const top = [...counts.entries()]
    .filter(([, c]) => c > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([phrase, count]) => ({ phrase, count }));
  return { share: total ? repeats / total : 0, total, top };
}

/** How closely text read from an image matches what was asked for, 0–1. Case, spacing and punctuation don't count. */
export function textMatch(want: string, read: string): number {
  const norm = (s: string) => s.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const w = norm(want);
  if (!w) return 0;
  const candidates = [read, ...read.split(/\r?\n/)].map(norm).filter(Boolean);
  if (candidates.some((c) => c.includes(w))) return 1;
  let best = 0;
  for (const c of candidates) {
    // Best-matching stretch of the read text, so extra words around the sign don't count against it.
    for (let len = Math.max(1, w.length - 2); len <= w.length + 2; len++)
      for (let i = 0; i + len <= Math.max(c.length, len); i++) {
        const sub = c.slice(i, i + len);
        best = Math.max(best, 1 - levenshtein(w, sub) / w.length);
        if (i + len >= c.length) break;
      }
  }
  return Math.max(0, best);
}

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

export const GRADER_TYPES = Object.keys(GRADERS);
export const JUDGE_GRADER = "judge";

export async function gradeOutput(output: string, testCase: RenderedCase, ctx: GradeContext, images: StoredImage[] = []): Promise<{ results: GradeResult[]; score: number | null }> {
  const results = await Promise.all(
    testCase.graders.map(async (spec): Promise<GradeResult> => {
      const g = GRADERS[spec.type];
      const base = { graderId: spec.id ?? spec.type, graderType: spec.type, weight: spec.weight ?? 1 };
      if (!g) return { ...base, score: 0, pass: false, cost: 0, failed: true, details: { error: `Unknown grader type "${spec.type}". Known: ${GRADER_TYPES.join(", ")}.` } };
      try {
        return { ...base, ...(await g(spec, { output, testCase, ctx, images })) };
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
