import "server-only";
import crypto from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { ModelLineage } from "@/db/schema";
import { detectLab } from "@/lib/labs";
import { getProvider } from "@/lib/providers";
import { getBudgets, recordSpend, spentSince, startOfMonth, startOfToday } from "./budgets";
import { datasetCounts, exportJsonl, getDataset, trainingTokens } from "./datasets";
import { providerBaseUrl, providerKey } from "./env";
import { listModels } from "./models";

/* ---------------------------------------------------------------- */
/* Targets                                                           */
/* ---------------------------------------------------------------- */

export type TargetId = "mock" | "openai" | "together" | "home" | "cloud";
type Method = ModelLineage["method"];
type JobRow = typeof schema.trainingJobs.$inferSelect;

export interface TargetInfo {
  id: TargetId;
  name: string;
  kind: "managed" | "worker" | "mock";
  blurb: string;
  available: boolean;
  reason: string | null;
  methods: Method[];
  /** Suggested base models; any ID the target accepts works. */
  suggestions: { id: string; note: string }[];
  /** How cost is worked out, for the form. */
  pricing: "per-token" | "per-hour" | "free";
  defaultPrice: number;
  priceNote: string;
}

interface PollResult {
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  progress?: number | null;
  detail?: string | null;
  log?: string[];
  trainedTokens?: number | null;
  /** The trained model's ID at its provider, when it's ready. */
  resultModel?: { providerId: string; modelId: string; note?: string } | null;
  error?: string | null;
}

interface Target {
  info(): Promise<TargetInfo>;
  start(job: JobRow, files: { train: string; holdout: string }): Promise<string>;
  poll(job: JobRow): Promise<PollResult>;
  cancel(job: JobRow): Promise<void>;
}

const env = (k: string) => process.env[k]?.trim() || "";

async function api(url: string, init: RequestInit & { key?: string } = {}) {
  const headers = new Headers(init.headers);
  if (init.key) headers.set("Authorization", `Bearer ${init.key}`);
  const r = await fetch(url, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(60_000) });
  const text = await r.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!r.ok) {
    const msg = (body as { error?: { message?: string } | string; detail?: string; message?: string })?.error;
    throw new Error(`HTTP ${r.status}: ${typeof msg === "string" ? msg : (msg?.message ?? (body as { detail?: string; message?: string })?.detail ?? (body as { message?: string })?.message ?? String(text).slice(0, 300))}`.replace(/(sk|key)-[\w-]{8,}/gi, "•••"));
  }
  return body as Record<string, unknown>;
}

function jsonlBlob(text: string) {
  return new Blob([text + "\n"], { type: "application/jsonl" });
}

/* --- Mock: a pretend fine-tune, to try the whole flow without a GPU or key --- */

const MOCK_SECONDS = 24;
const mockTarget: Target = {
  async info() {
    return {
      id: "mock",
      name: "Mock trainer",
      kind: "mock",
      blurb: "Pretends to fine-tune in about 25 seconds and adds a mock model that answers like your examples. For trying the flow.",
      available: true,
      reason: null,
      methods: ["sft", "dpo", "distill-output"],
      suggestions: [{ id: "mock:echo", note: "Any mock text model" }],
      pricing: "free",
      defaultPrice: 0,
      priceNote: "Free.",
    };
  },
  async start(job) {
    return `mock-${job.id}`;
  },
  async poll(job) {
    const t = (Date.now() - (job.startedAt?.getTime() ?? Date.now())) / 1000;
    const p = Math.min(1, t / MOCK_SECONDS);
    if (p < 0.15) return { status: "queued", progress: 0, detail: "Validating the training file" };
    if (p < 1) return { status: "running", progress: (p - 0.15) / 0.85, detail: `Epoch ${Math.min(3, 1 + Math.floor(((p - 0.15) / 0.85) * 3))} of 3`, trainedTokens: Math.round((job.trainingTokens ?? 1000) * p) };
    return { status: "succeeded", progress: 1, detail: "Done", trainedTokens: job.trainingTokens, resultModel: { providerId: "mock", modelId: `ft-${job.id}` } };
  },
  async cancel() {},
};

/* --- OpenAI fine-tuning API --- */

const openaiTarget: Target = {
  async info() {
    const p = getProvider("openai")!;
    const key = providerKey(p);
    return {
      id: "openai",
      name: "OpenAI fine-tuning",
      kind: "managed",
      blurb: "Supervised or preference (DPO) fine-tuning of OpenAI's smaller models. Your examples are uploaded to OpenAI.",
      available: !!key,
      reason: key ? null : "Set OPENAI_API_KEY in .env.local.",
      methods: ["sft", "dpo", "distill-output"],
      suggestions: [
        { id: "gpt-4.1-mini-2025-04-14", note: "Check which models your account can fine-tune; the list changes." },
        { id: "gpt-4.1-nano-2025-04-14", note: "Cheapest to train and run." },
      ],
      pricing: "per-token",
      defaultPrice: 5,
      priceNote: "USD per million training tokens (examples × epochs). Check OpenAI's pricing page for your base model.",
    };
  },
  async start(job, files) {
    const p = getProvider("openai")!;
    const key = providerKey(p)!;
    const base = providerBaseUrl(p) ?? "https://api.openai.com/v1";
    const upload = async (text: string, name: string) => {
      const fd = new FormData();
      fd.append("purpose", "fine-tune");
      fd.append("file", jsonlBlob(text), name);
      return String((await api(`${base}/files`, { method: "POST", body: fd, key })).id);
    };
    const training = await upload(files.train, `${job.id}-train.jsonl`);
    const validation = files.holdout.trim() ? await upload(files.holdout, `${job.id}-holdout.jsonl`) : undefined;
    const cfg = job.config ?? {};
    const epochs = Number(cfg.epochs) || undefined;
    const method = job.method === "dpo" ? { type: "dpo", dpo: { hyperparameters: { n_epochs: epochs, beta: Number(cfg.beta) || undefined } } } : { type: "supervised", supervised: { hyperparameters: { n_epochs: epochs } } };
    const r = await api(`${base}/fine_tuning/jobs`, {
      method: "POST",
      key,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ training_file: training, validation_file: validation, model: job.baseModelId.replace(/^openai:/, ""), suffix: String(cfg.suffix ?? "evalbench").slice(0, 18), method }),
    });
    return String(r.id);
  },
  async poll(job) {
    const p = getProvider("openai")!;
    const key = providerKey(p)!;
    const base = providerBaseUrl(p) ?? "https://api.openai.com/v1";
    const r = await api(`${base}/fine_tuning/jobs/${job.externalJobId}`, { key });
    const ev = await api(`${base}/fine_tuning/jobs/${job.externalJobId}/events?limit=10`, { key }).catch(() => null);
    const log = ((ev?.data as { message: string }[] | undefined) ?? []).map((e) => e.message).reverse();
    const s = String(r.status);
    const status: PollResult["status"] = s === "succeeded" ? "succeeded" : s === "failed" ? "failed" : s === "cancelled" ? "cancelled" : s === "running" ? "running" : "queued";
    return {
      status,
      detail: s.replace(/_/g, " "),
      log,
      trainedTokens: (r.trained_tokens as number) ?? null,
      error: (r.error as { message?: string } | null)?.message ?? null,
      resultModel: r.fine_tuned_model ? { providerId: "openai", modelId: String(r.fine_tuned_model) } : null,
    };
  },
  async cancel(job) {
    const p = getProvider("openai")!;
    const base = providerBaseUrl(p) ?? "https://api.openai.com/v1";
    await api(`${base}/fine_tuning/jobs/${job.externalJobId}/cancel`, { method: "POST", key: providerKey(p)! });
  },
};

/* --- Together AI fine-tuning (LoRA on open-weight models) --- */

const togetherTarget: Target = {
  async info() {
    const p = getProvider("together")!;
    const key = providerKey(p);
    return {
      id: "together",
      name: "Together AI fine-tuning",
      kind: "managed",
      blurb: "LoRA fine-tunes of open-weight models (Llama, Qwen, Mistral…). Your examples are uploaded to Together. Some results need a dedicated endpoint to serve.",
      available: !!key,
      reason: key ? null : "Set TOGETHER_API_KEY in .env.local.",
      methods: ["sft", "dpo", "distill-output"],
      suggestions: [
        { id: "meta-llama/Meta-Llama-3.1-8B-Instruct-Reference", note: "Check Together's list of fine-tunable models." },
        { id: "Qwen/Qwen2.5-7B-Instruct", note: "Small and strong." },
      ],
      pricing: "per-token",
      defaultPrice: 0.5,
      priceNote: "USD per million training tokens (examples × epochs). Check Together's pricing for your base model; there may be a minimum charge.",
    };
  },
  async start(job, files) {
    const p = getProvider("together")!;
    const key = providerKey(p)!;
    const base = providerBaseUrl(p) ?? "https://api.together.xyz/v1";
    const upload = async (text: string, name: string) => {
      const fd = new FormData();
      fd.append("purpose", "fine-tune");
      fd.append("file_name", name);
      fd.append("file", jsonlBlob(text), name);
      return String((await api(`${base}/files/upload`, { method: "POST", body: fd, key })).id);
    };
    const training = await upload(files.train, `${job.id}-train.jsonl`);
    const cfg = job.config ?? {};
    const r = await api(`${base}/fine-tunes`, {
      method: "POST",
      key,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        training_file: training,
        model: job.baseModelId.replace(/^together:/, ""),
        n_epochs: Number(cfg.epochs) || 3,
        lora: true,
        suffix: String(cfg.suffix ?? "evalbench").slice(0, 32),
        ...(job.method === "dpo" ? { training_method: { method: "dpo" } } : {}),
      }),
    });
    return String(r.id);
  },
  async poll(job) {
    const p = getProvider("together")!;
    const base = providerBaseUrl(p) ?? "https://api.together.xyz/v1";
    const r = await api(`${base}/fine-tunes/${job.externalJobId}`, { key: providerKey(p)! });
    const s = String(r.status);
    const status: PollResult["status"] = s === "completed" ? "succeeded" : s === "error" ? "failed" : s === "cancelled" ? "cancelled" : ["running", "compressing", "uploading"].includes(s) ? "running" : "queued";
    const events = ((r.events as { message?: string }[] | undefined) ?? []).map((e) => e.message ?? "").filter(Boolean).slice(-10);
    return {
      status,
      detail: s.replace(/_/g, " "),
      log: events,
      trainedTokens: (r.total_tokens as number) ?? null,
      resultModel: status === "succeeded" && r.output_name ? { providerId: "together", modelId: String(r.output_name), note: "LoRA adapter. Together may need a dedicated endpoint before it answers." } : null,
      error: status === "failed" ? String(events.at(-1) ?? "Together reported an error.") : null,
    };
  },
  async cancel(job) {
    const p = getProvider("together")!;
    const base = providerBaseUrl(p) ?? "https://api.together.xyz/v1";
    await api(`${base}/fine-tunes/${job.externalJobId}/cancel`, { method: "POST", key: providerKey(p)! });
  },
};

/* --- The Evalbench worker: a GPU machine on your network, or a cloud GPU --- */

function workerTarget(id: "home" | "cloud"): Target {
  const urlEnv = id === "home" ? "EVALBENCH_WORKER_URL" : "EVALBENCH_CLOUD_WORKER_URL";
  const tokenEnv = id === "home" ? "EVALBENCH_WORKER_TOKEN" : "EVALBENCH_CLOUD_WORKER_TOKEN";
  const url = () => env(urlEnv).replace(/\/+$/, "");
  const key = () => env(tokenEnv) || undefined;
  return {
    async info() {
      let available = false;
      let reason: string | null = `Set ${urlEnv} in .env.local and start the worker (see worker/README.md).`;
      let gpu = "";
      if (url()) {
        try {
          const h = await api(`${url()}/health`, { key: key(), signal: AbortSignal.timeout(4000) });
          available = true;
          reason = null;
          gpu = `${h.gpu ?? "GPU"}${h.vram_gb ? `, ${h.vram_gb} GB` : ""}${h.trainer && h.trainer !== "unsloth" ? ` · ${h.trainer} trainer` : ""}${h.busy ? " · busy" : ""}`;
        } catch (err) {
          reason = `The worker at ${url()} didn't answer: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
      const hourly = Number(env("EVALBENCH_CLOUD_GPU_HOURLY")) || 1.1;
      return {
        id,
        name: id === "home" ? env("EVALBENCH_WORKER_NAME") || "Your GPU" : "Cloud GPU",
        kind: "worker",
        blurb:
          id === "home"
            ? `QLoRA fine-tunes and distillation on a GPU machine you run the worker on. With 8 GB, models up to about 3B fit well, and 7–8B with short examples.${gpu ? ` Connected: ${gpu}.` : ""}`
            : `The same worker on a rented GPU with 24 GB or more (Modal or RunPod), for 7–14B models and logit distillation. Billed by the hour; stopped at your time limit and cap.${gpu ? ` Connected: ${gpu}.` : ""}`,
        available,
        reason,
        methods: ["sft", "dpo", "distill-output", "distill-logits"],
        suggestions:
          id === "home"
            ? [
                { id: "unsloth/Qwen2.5-1.5B-Instruct-bnb-4bit", note: "Fast; comfortable in 8 GB." },
                { id: "unsloth/Llama-3.2-3B-Instruct-bnb-4bit", note: "Fits 8 GB well." },
                { id: "unsloth/Qwen2.5-7B-Instruct-bnb-4bit", note: "Tight in 8 GB; keep examples short." },
              ]
            : [
                { id: "unsloth/Qwen2.5-7B-Instruct-bnb-4bit", note: "Comfortable on 24 GB." },
                { id: "unsloth/Qwen2.5-14B-Instruct-bnb-4bit", note: "Needs 24 GB or more." },
              ],
        pricing: id === "home" ? "free" : "per-hour",
        defaultPrice: id === "home" ? 0 : hourly,
        priceNote: id === "home" ? "Your own GPU: no charge beyond electricity." : "USD per GPU hour (set EVALBENCH_CLOUD_GPU_HOURLY). Charged while the job runs, including model download.",
      };
    },
    async start(job, files) {
      const r = await api(`${url()}/jobs`, {
        method: "POST",
        key: key(),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_id: job.id, base_model: job.baseModelId, method: job.method, config: job.config ?? {}, train_jsonl: files.train, holdout_jsonl: files.holdout, time_limit_min: job.timeLimitMin }),
      });
      return String(r.id ?? job.id);
    },
    async poll(job) {
      const r = await api(`${url()}/jobs/${job.externalJobId}`, { key: key() });
      const s = String(r.status);
      const result = r.result as { ollama_model?: string; adapter_path?: string } | null;
      const done = s === "succeeded";
      return {
        status: (["queued", "running", "succeeded", "failed", "cancelled"].includes(s) ? s : "running") as PollResult["status"],
        progress: (r.progress as number) ?? null,
        // Without an Ollama export nothing serves the adapter yet, so say where it is instead of adding a model that can't answer.
        detail: done && !result?.ollama_model ? `Adapter saved on the worker at ${result?.adapter_path ?? "its output folder"}. Set OLLAMA_EXPORT=1 on the worker to serve it and test it here.` : ((r.detail as string) ?? null),
        log: ((r.log as string[]) ?? []).slice(-12),
        error: (r.error as string) ?? null,
        resultModel: done && result?.ollama_model ? { providerId: "ollama", modelId: result.ollama_model, note: "Served by Ollama on the worker; point OLLAMA_BASE_URL at the worker machine to use it." } : null,
      };
    },
    async cancel(job) {
      await api(`${url()}/jobs/${job.externalJobId}/cancel`, { method: "POST", key: key() });
    },
  };
}

const TARGETS: Record<TargetId, Target> = { mock: mockTarget, openai: openaiTarget, together: togetherTarget, home: workerTarget("home"), cloud: workerTarget("cloud") };

export async function listTargets(): Promise<TargetInfo[]> {
  return Promise.all((Object.keys(TARGETS) as TargetId[]).map((id) => TARGETS[id].info()));
}

/* ---------------------------------------------------------------- */
/* Planning and starting jobs                                        */
/* ---------------------------------------------------------------- */

export interface JobRequest {
  datasetId: string;
  target: TargetId;
  baseModelId: string;
  method: Method;
  epochs: number;
  /** USD per million training tokens, or per GPU hour. */
  price: number;
  costCap: number;
  timeLimitMin: number;
  suffix?: string;
  /** Extra settings passed through to the trainer (LoRA rank, learning rate, teacher model…). */
  extra?: Record<string, unknown>;
}

export class TrainingError extends Error {}

export async function estimateJob(req: JobRequest) {
  const info = await TARGETS[req.target].info();
  const counts = await datasetCounts(req.datasetId);
  const tokens = await trainingTokens(req.datasetId);
  const notes: string[] = [];
  const blocked: string[] = [];
  if (!info.available) blocked.push(info.reason ?? `${info.name} isn't set up.`);
  if (!info.methods.includes(req.method)) blocked.push(`${info.name} doesn't do ${req.method}.`);
  if (counts.train < 1) blocked.push("The dataset has no training examples.");
  else if (counts.train < 10) notes.push(`Only ${counts.train} training examples. Most providers want at least 10, and results are better with 50 or more.`);
  if (req.method === "dpo" && counts.preference < counts.train) notes.push("Preference training uses only examples that have a rejected answer.");
  if (req.method === "distill-logits" && !req.extra?.teacher) blocked.push("Logit distillation needs a teacher model (a Hugging Face ID) in the settings.");
  if (!req.baseModelId.trim()) blocked.push("Pick a base model.");
  const trained = tokens * Math.max(1, req.epochs);
  let cost = 0;
  let minutes = 0;
  if (info.pricing === "per-token") {
    cost = (trained / 1e6) * req.price;
    minutes = 10 + trained / 20_000;
  } else if (info.pricing === "per-hour") {
    minutes = Math.min(req.timeLimitMin, 8 + trained / 3_000);
    cost = (minutes / 60) * req.price;
    notes.push(`Cloud time is billed until the job ends; the ${req.timeLimitMin}-minute limit caps it at ${(req.timeLimitMin / 60) * req.price < 1000 ? `$${((req.timeLimitMin / 60) * req.price).toFixed(2)}` : "a lot"}.`);
  } else if (req.target === "home") minutes = 5 + trained / 2_500;
  else minutes = MOCK_SECONDS / 60;
  if (cost > req.costCap) blocked.push(`The estimate ($${cost.toFixed(2)}) is above your cap ($${req.costCap}).`);
  const budgets = await getBudgets();
  if (cost > 0 && budgets.dailyCap != null && (await spentSince(startOfToday())) + cost > budgets.dailyCap) blocked.push("This would go past today's spending limit.");
  if (cost > 0 && budgets.monthlyCap != null && (await spentSince(startOfMonth())) + cost > budgets.monthlyCap) blocked.push("This would go past this month's spending limit.");
  if (info.kind === "managed") notes.push(`Your ${counts.train + counts.holdout} examples will be uploaded to ${info.name.replace(" fine-tuning", "")}.`);
  return { counts, tokens, trainedTokens: trained, cost, minutes: Math.round(minutes), notes, blocked, target: info };
}

export async function startJob(req: JobRequest) {
  const est = await estimateJob(req);
  if (est.blocked.length) throw new TrainingError(est.blocked.join(" "));
  const ds = await getDataset(req.datasetId);
  if (!ds) throw new TrainingError("Dataset not found.");
  const db = await getDb();
  const id = `j${Date.now().toString(36)}${crypto.randomBytes(2).toString("hex")}`;
  const now = new Date();
  const config = { epochs: req.epochs, price: req.price, suffix: req.suffix || ds.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 18), pricing: est.target.pricing, ...(req.extra ?? {}) };
  await db.insert(schema.trainingJobs).values({
    id,
    datasetId: req.datasetId,
    baseModelId: req.baseModelId.trim(),
    method: req.method,
    target: req.target,
    status: "queued",
    estimatedCost: est.cost,
    actualCost: 0,
    config,
    costCap: req.costCap,
    timeLimitMin: req.timeLimitMin,
    progress: 0,
    statusDetail: "Uploading",
    log: [{ at: now.getTime(), text: `Started on ${est.target.name}: ${req.baseModelId}, ${req.method}, ${req.epochs} epoch${req.epochs === 1 ? "" : "s"}.` }],
    trainingTokens: est.trainedTokens,
    startedAt: now,
    createdAt: now,
  });
  const [job] = await db.select().from(schema.trainingJobs).where(eq(schema.trainingJobs.id, id));
  try {
    const format = req.method === "dpo" ? "openai-dpo" : "openai-chat";
    const files = { train: await exportJsonl(req.datasetId, "train", format), holdout: await exportJsonl(req.datasetId, "holdout", format) };
    const externalJobId = await TARGETS[req.target].start(job, files);
    await db.update(schema.trainingJobs).set({ externalJobId, statusDetail: "Submitted", checkedAt: new Date() }).where(eq(schema.trainingJobs.id, id));
  } catch (err) {
    await db.update(schema.trainingJobs).set({ status: "failed", error: err instanceof Error ? err.message : String(err), finishedAt: new Date() }).where(eq(schema.trainingJobs.id, id));
    throw new TrainingError(`Couldn't start: ${err instanceof Error ? err.message : String(err)}`);
  }
  ensurePoller();
  return id;
}

export async function cancelJob(id: string, reason = "Cancelled") {
  const db = await getDb();
  const [job] = await db.select().from(schema.trainingJobs).where(eq(schema.trainingJobs.id, id));
  if (!job) throw new TrainingError("Job not found.");
  if (!["queued", "running"].includes(job.status)) return;
  let note = reason;
  if (job.externalJobId)
    try {
      await TARGETS[job.target as TargetId].cancel(job);
    } catch (err) {
      note = `${reason}. Cancelling at the provider failed (${err instanceof Error ? err.message : String(err)}); check there that it stopped.`;
    }
  await db
    .update(schema.trainingJobs)
    .set({ status: "cancelled", statusDetail: note, finishedAt: new Date(), log: [...(job.log ?? []), { at: Date.now(), text: note }] })
    .where(eq(schema.trainingJobs.id, id));
}

/* ---------------------------------------------------------------- */
/* Polling and the watchdog                                          */
/* ---------------------------------------------------------------- */

const POLL_MS: Record<TargetId, number> = { mock: 2000, openai: 20_000, together: 20_000, home: 5000, cloud: 10_000 };
const g = globalThis as unknown as { __trainPoller?: ReturnType<typeof setInterval>; __trainPolling?: boolean };

/** Poll running jobs in the background while any exist. Safe to call often. */
export function ensurePoller() {
  if (g.__trainPoller) return;
  g.__trainPoller = setInterval(() => {
    if (g.__trainPolling) return;
    g.__trainPolling = true;
    pollOnce()
      .catch(() => {})
      .finally(() => (g.__trainPolling = false));
  }, 2000);
}

async function pollOnce() {
  const db = await getDb();
  const jobs = await db.select().from(schema.trainingJobs).where(inArray(schema.trainingJobs.status, ["queued", "running"]));
  if (!jobs.length) {
    clearInterval(g.__trainPoller);
    g.__trainPoller = undefined;
    return;
  }
  for (const job of jobs) {
    const target = job.target as TargetId;
    if (!job.externalJobId) continue;
    if (job.checkedAt && Date.now() - job.checkedAt.getTime() < POLL_MS[target]) continue;
    await pollJob(job);
  }
}

async function pollJob(job: JobRow) {
  const db = await getDb();
  const target = job.target as TargetId;
  const cfg = job.config ?? {};
  const now = Date.now();
  const elapsedMin = (now - (job.startedAt?.getTime() ?? now)) / 60_000;

  // Watchdog: hourly targets bill as they go; stop at the time limit or the cap.
  if (cfg.pricing === "per-hour") {
    const spentSoFar = (elapsedMin / 60) * Number(cfg.price ?? 0);
    const delta = spentSoFar - (job.actualCost ?? 0);
    if (delta > 0.001) {
      await recordSpend({ runId: null, modelId: job.baseModelId, providerId: target, kind: "training", cost: delta, inputTokens: null, outputTokens: null });
      await db.update(schema.trainingJobs).set({ actualCost: spentSoFar }).where(eq(schema.trainingJobs.id, job.id));
    }
    if (job.costCap != null && spentSoFar >= job.costCap) return cancelJob(job.id, `Stopped at the $${job.costCap} cap`);
  }
  if (job.timeLimitMin && elapsedMin > job.timeLimitMin) return cancelJob(job.id, `Stopped at the ${job.timeLimitMin}-minute limit`);

  let r: PollResult;
  try {
    r = await TARGETS[target].poll(job);
  } catch (err) {
    const text = `Couldn't check on the job: ${err instanceof Error ? err.message : String(err)}`;
    await db.update(schema.trainingJobs).set({ checkedAt: new Date(), statusDetail: text }).where(eq(schema.trainingJobs.id, job.id));
    return;
  }
  const log = [...(job.log ?? [])];
  for (const line of r.log ?? []) if (!log.some((l) => l.text === line)) log.push({ at: now, text: line });
  const set: Partial<typeof schema.trainingJobs.$inferInsert> = { checkedAt: new Date(), status: r.status, progress: r.progress ?? job.progress, statusDetail: r.detail ?? job.statusDetail, log: log.slice(-60) };
  if (r.trainedTokens) set.trainingTokens = r.trainedTokens;

  if (r.status === "succeeded" || r.status === "failed" || r.status === "cancelled") {
    set.finishedAt = new Date();
    if (r.error) set.error = r.error;
    // Token-priced jobs are charged once, on what was trained.
    if (cfg.pricing === "per-token") {
      const cost = ((r.trainedTokens ?? job.trainingTokens ?? 0) / 1e6) * Number(cfg.price ?? 0);
      set.actualCost = cost;
      if (cost > 0) await recordSpend({ runId: null, modelId: job.baseModelId, providerId: target, kind: "training", cost, inputTokens: r.trainedTokens ?? null, outputTokens: null });
    }
    if (r.status === "succeeded" && r.resultModel) set.resultModelId = await registerModel(job, r.resultModel);
  }
  // Only while it's still live: a cancel that landed during this poll wins.
  await db
    .update(schema.trainingJobs)
    .set(set)
    .where(and(eq(schema.trainingJobs.id, job.id), inArray(schema.trainingJobs.status, ["queued", "running"])));
}

/** Add the trained model to the catalog, with where it came from. */
async function registerModel(job: JobRow, result: { providerId: string; modelId: string; note?: string }) {
  const db = await getDb();
  const ds = await getDataset(job.datasetId);
  const models = await listModels();
  const base = models.find((m) => m.id === job.baseModelId || m.modelId === job.baseModelId);
  const id = `${result.providerId}:${result.modelId}`;
  const lineage: ModelLineage = { baseModelId: job.baseModelId, method: job.method, datasetId: job.datasetId, jobId: job.id, ...(ds?.teacherModelIds?.length ? { teacherModelIds: ds.teacherModelIds } : {}) };
  const now = new Date();
  const row = {
    id,
    providerId: result.providerId,
    modelId: result.modelId,
    name: `${base?.name ?? job.baseModelId.split("/").pop()} · ${ds?.name ?? "fine-tune"}`,
    lab: base?.lab ?? detectLab(job.baseModelId),
    family: "fine-tuned" as const,
    inputModalities: base?.inputModalities ?? ["text" as const],
    outputModalities: ["text" as const],
    contextWindow: base?.contextWindow ?? null,
    maxOutputTokens: base?.maxOutputTokens ?? 4096,
    // Fine-tuned models usually cost more per token than their base; fill in the real price on the Models page.
    inputPrice: result.providerId === "mock" ? 1 : (base?.inputPrice ?? null),
    outputPrice: result.providerId === "mock" ? 4 : (base?.outputPrice ?? null),
    priceSource: "manual" as const,
    description: [`Fine-tuned from ${job.baseModelId} on "${ds?.name ?? job.datasetId}" (job ${job.id}).`, result.note].filter(Boolean).join(" "),
    source: "trained" as const,
    lineage,
    firstSeenAt: now,
    lastSeenAt: now,
  };
  await db.insert(schema.models).values(row).onConflictDoUpdate({ target: schema.models.id, set: { ...row, firstSeenAt: undefined } });
  return id;
}

export async function listJobs(datasetId?: string) {
  ensurePoller();
  const db = await getDb();
  const rows = await db.select().from(schema.trainingJobs).orderBy(desc(schema.trainingJobs.createdAt));
  return datasetId ? rows.filter((r) => r.datasetId === datasetId) : rows;
}
