import { sqliteTable, text, integer, real, index } from "drizzle-orm/sqlite-core";

export type Modality = "text" | "image" | "audio" | "video" | "file";
export type ModelFamily = "frontier" | "open-weight" | "local" | "fine-tuned";

/** A generated image saved in the data folder's images/ directory, named by content hash. */
export interface StoredImage {
  file: string;
  mediaType: string;
  width: number | null;
  height: number | null;
  bytes: number;
}

/** Fields a user can override by hand. Discovery never touches these. */
export interface ModelOverrides {
  name?: string;
  lab?: string;
  family?: ModelFamily;
  contextWindow?: number | null;
  maxOutputTokens?: number | null;
  inputPrice?: number | null;
  outputPrice?: number | null;
  imagePrice?: number | null;
  inputModalities?: Modality[];
  outputModalities?: Modality[];
}

/** Where a fine-tuned or distilled model came from. */
export interface ModelLineage {
  baseModelId: string;
  method: "sft" | "dpo" | "distill-output" | "distill-logits";
  datasetId?: string;
  jobId?: string;
  teacherModelIds?: string[];
}

export const models = sqliteTable(
  "models",
  {
    /** `${providerId}:${modelId}` */
    id: text("id").primaryKey(),
    providerId: text("provider_id").notNull(),
    /** The ID the provider's API expects. */
    modelId: text("model_id").notNull(),
    name: text("name").notNull(),
    /** Who made the model (OpenAI, Meta, Qwen…), which can differ from who hosts it. */
    lab: text("lab").notNull(),
    family: text("family").$type<ModelFamily>().notNull(),
    inputModalities: text("input_modalities", { mode: "json" }).$type<Modality[]>().notNull(),
    outputModalities: text("output_modalities", { mode: "json" }).$type<Modality[]>().notNull(),
    contextWindow: integer("context_window"),
    maxOutputTokens: integer("max_output_tokens"),
    /** USD per million tokens. */
    inputPrice: real("input_price"),
    outputPrice: real("output_price"),
    /** USD per generated image, for image models. */
    imagePrice: real("image_price"),
    priceSource: text("price_source").$type<"provider" | "openrouter" | "manual">(),
    description: text("description"),
    /** When the provider says the model was released, if it says. */
    releasedAt: integer("released_at", { mode: "timestamp_ms" }),
    source: text("source").$type<"discovered" | "manual" | "trained">().notNull(),
    favorite: integer("favorite", { mode: "boolean" }).notNull().default(false),
    hidden: integer("hidden", { mode: "boolean" }).notNull().default(false),
    overrides: text("overrides", { mode: "json" }).$type<ModelOverrides>().notNull().default({}),
    lineage: text("lineage", { mode: "json" }).$type<ModelLineage>(),
    firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" }).notNull(),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("models_provider_idx").on(t.providerId), index("models_lab_idx").on(t.lab)],
);

export const modelGroups = sqliteTable("model_groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  modelIds: text("model_ids", { mode: "json" }).$type<string[]>().notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const providerStatus = sqliteTable("provider_status", {
  providerId: text("provider_id").primaryKey(),
  lastRefreshAt: integer("last_refresh_at", { mode: "timestamp_ms" }).notNull(),
  ok: integer("ok", { mode: "boolean" }).notNull(),
  error: text("error"),
  modelCount: integer("model_count").notNull().default(0),
});

/* ------------------------------------------------------------------ */
/* Fine-tuning and distillation. Used from milestone 9; defined now so */
/* trained models slot into the registry without a redesign.          */
/* ------------------------------------------------------------------ */

export const datasets = sqliteTable("datasets", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  kind: text("kind").$type<"sft" | "preference">().notNull(),
  /** Set when a teacher model generated the examples. */
  teacherModelIds: text("teacher_model_ids", { mode: "json" }).$type<string[]>(),
  /** Sent as the system prompt in training and in every experiment variant. */
  systemPrompt: text("system_prompt"),
  /** A written description of the style you want, for the "style guide" variant. */
  styleGuide: text("style_guide"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const datasetExamples = sqliteTable(
  "dataset_examples",
  {
    id: text("id").primaryKey(),
    datasetId: text("dataset_id")
      .notNull()
      .references(() => datasets.id, { onDelete: "cascade" }),
    split: text("split").$type<"train" | "holdout">().notNull(),
    /** Chat messages before the ideal reply. */
    input: text("input", { mode: "json" }).$type<{ role: string; content: string }[]>().notNull(),
    output: text("output").notNull(),
    /** For preference data: the worse reply. */
    rejected: text("rejected"),
    /** manual | paste | suite | teacher, and where exactly (suite/case, teacher model). */
    source: text("source"),
    sourceRef: text("source_ref"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("dataset_examples_dataset_idx").on(t.datasetId)],
);

export const trainingJobs = sqliteTable("training_jobs", {
  id: text("id").primaryKey(),
  datasetId: text("dataset_id")
    .notNull()
    .references(() => datasets.id),
  baseModelId: text("base_model_id").notNull(),
  method: text("method").$type<ModelLineage["method"]>().notNull(),
  /** mock | openai | together | home | cloud: see the compute targets. */
  target: text("target").notNull(),
  externalJobId: text("external_job_id"),
  status: text("status").$type<"queued" | "running" | "succeeded" | "failed" | "cancelled">().notNull(),
  estimatedCost: real("estimated_cost"),
  actualCost: real("actual_cost"),
  resultModelId: text("result_model_id"),
  error: text("error"),
  /** Epochs, learning rate, LoRA rank, suffix… whatever the target takes. */
  config: text("config", { mode: "json" }).$type<Record<string, unknown>>(),
  /** The job is stopped (and cancelled at the provider) before it can pass these. */
  costCap: real("cost_cap"),
  timeLimitMin: integer("time_limit_min"),
  /** 0–1 when the target reports it. */
  progress: real("progress"),
  statusDetail: text("status_detail"),
  log: text("log", { mode: "json" }).$type<{ at: number; text: string }[]>(),
  trainingTokens: integer("training_tokens"),
  startedAt: integer("started_at", { mode: "timestamp_ms" }),
  /** Last time we heard from the target. */
  checkedAt: integer("checked_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
});

/* ------------------------------------------------------------------ */
/* Runs                                                                */
/* ------------------------------------------------------------------ */

export type RunStatus = "queued" | "running" | "completed" | "cancelled" | "budget_stopped" | "interrupted" | "failed";
export type ItemStatus = "pending" | "running" | "done" | "error";

export interface RunSpec {
  suiteIds: string[];
  modelIds: string[];
  repeats: number;
  /** Overrides the suite defaults when set. */
  temperature?: number;
  maxOutputTokens?: number;
  /** USD. The run stops before any call that could take it past this. */
  budgetCap: number;
}

export const runs = sqliteTable("runs", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  status: text("status").$type<RunStatus>().notNull(),
  spec: text("spec", { mode: "json" }).$type<RunSpec>().notNull(),
  /** The suites exactly as they were when the run was created. */
  suites: text("suites", { mode: "json" }).$type<unknown[]>().notNull(),
  estimate: text("estimate", { mode: "json" }).$type<unknown>(),
  /** What this run actually paid (cached answers are free). */
  charged: real("charged").notNull().default(0),
  itemCount: integer("item_count").notNull().default(0),
  stopReason: text("stop_reason"),
  /** Written every few seconds while a process is executing the run. */
  heartbeatAt: integer("heartbeat_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  startedAt: integer("started_at", { mode: "timestamp_ms" }),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
});

export const runItems = sqliteTable(
  "run_items",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    suiteId: text("suite_id").notNull(),
    caseId: text("case_id").notNull(),
    modelId: text("model_id").notNull(),
    repeat: integer("repeat").notNull(),
    status: text("status").$type<ItemStatus>().notNull(),
    cacheKey: text("cache_key").notNull(),
    cached: integer("cached", { mode: "boolean" }).notNull().default(false),
    /** Most this call could cost (full output token limit), held against the budget while it runs. */
    estWorstCost: real("est_worst_cost"),
    output: text("output"),
    finishReason: text("finish_reason"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    reasoningTokens: integer("reasoning_tokens"),
    /** What the task costs this model (shown in results, even when cached). */
    cost: real("cost"),
    /** What this run paid for it: 0 when the answer came from the cache. */
    charged: real("charged"),
    latencyMs: integer("latency_ms"),
    ttftMs: integer("ttft_ms"),
    tokensPerSec: real("tokens_per_sec"),
    /** Weighted grader score, 0–1. */
    score: real("score"),
    /** Generated images, for image tasks. Files live in the data folder. */
    images: text("images", { mode: "json" }).$type<StoredImage[]>(),
    error: text("error"),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("run_items_run_idx").on(t.runId), index("run_items_model_suite_idx").on(t.modelId, t.suiteId)],
);

export const scores = sqliteTable(
  "scores",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id")
      .notNull()
      .references(() => runItems.id, { onDelete: "cascade" }),
    runId: text("run_id").notNull(),
    graderId: text("grader_id").notNull(),
    graderType: text("grader_type").notNull(),
    weight: real("weight").notNull().default(1),
    score: real("score").notNull(),
    pass: integer("pass", { mode: "boolean" }).notNull(),
    details: text("details", { mode: "json" }).$type<Record<string, unknown>>(),
    /** For LLM judges. */
    cost: real("cost").notNull().default(0),
  },
  (t) => [index("scores_item_idx").on(t.itemId), index("scores_run_idx").on(t.runId)],
);

export const responseCache = sqliteTable("response_cache", {
  key: text("key").primaryKey(),
  modelId: text("model_id").notNull(),
  output: text("output").notNull(),
  finishReason: text("finish_reason"),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  reasoningTokens: integer("reasoning_tokens"),
  latencyMs: integer("latency_ms"),
  ttftMs: integer("ttft_ms"),
  images: text("images", { mode: "json" }).$type<StoredImage[]>(),
  cost: real("cost"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

/** Every billed call, for daily and monthly caps and the spending charts. */
export const spendLedger = sqliteTable(
  "spend_ledger",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    at: integer("at", { mode: "timestamp_ms" }).notNull(),
    runId: text("run_id"),
    modelId: text("model_id").notNull(),
    providerId: text("provider_id").notNull(),
    kind: text("kind").$type<"model" | "judge" | "training">().notNull(),
    cost: real("cost").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
  },
  (t) => [index("spend_ledger_at_idx").on(t.at)],
);

/* ------------------------------------------------------------------ */
/* Arena                                                               */
/* ------------------------------------------------------------------ */

export type ArenaOutcome = "a" | "b" | "tie" | "both_bad";

/** One blind side-by-side vote. A is whichever answer was shown on the left. */
export const arenaVotes = sqliteTable(
  "arena_votes",
  {
    id: text("id").primaryKey(),
    suiteId: text("suite_id").notNull(),
    caseId: text("case_id").notNull(),
    itemA: text("item_a").notNull(),
    itemB: text("item_b").notNull(),
    modelA: text("model_a").notNull(),
    modelB: text("model_b").notNull(),
    outcome: text("outcome").$type<ArenaOutcome>().notNull(),
    /** "human", or the judge model's ID. */
    voter: text("voter").notNull(),
    /** Seconds the voter spent before deciding (humans only). */
    seconds: real("seconds"),
    reason: text("reason"),
    cost: real("cost").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("arena_votes_models_idx").on(t.modelA, t.modelB), index("arena_votes_suite_idx").on(t.suiteId)],
);

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).$type<unknown>().notNull(),
});

export type ModelRow = typeof models.$inferSelect;
export type NewModelRow = typeof models.$inferInsert;
