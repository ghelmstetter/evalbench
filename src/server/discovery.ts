import "server-only";
import { sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Modality, ModelFamily, NewModelRow } from "@/db/schema";
import { detectLab, looksOpenWeight } from "@/lib/labs";
import { PROVIDERS, type ProviderDef } from "@/lib/providers";
import { isConfigured, providerBaseUrl, providerKey } from "./env";
import { MOCK_MODELS } from "./mock-models";

interface Discovered {
  modelId: string;
  name: string;
  labHint?: string;
  inputModalities: Modality[];
  outputModalities: Modality[];
  contextWindow?: number | null;
  maxOutputTokens?: number | null;
  /** USD per million tokens. */
  inputPrice?: number | null;
  outputPrice?: number | null;
  imagePrice?: number | null;
  description?: string | null;
  releasedAt?: Date | null;
}

export interface ProviderRefreshResult {
  providerId: string;
  ok: boolean;
  skipped?: "not-configured";
  count: number;
  error?: string;
}

/* ---------------------------------------------------------------- */
/* HTTP                                                              */
/* ---------------------------------------------------------------- */

async function getJson(url: string, headers: Record<string, string>, secret?: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000), cache: "no-store" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(/abort|timeout/i.test(msg) ? "Timed out after 15 s" : `Couldn't connect (${msg})`);
  }
  if (!res.ok) {
    let body = (await res.text().catch(() => "")).slice(0, 300);
    if (secret) body = body.split(secret).join("•••");
    throw new Error(`HTTP ${res.status}${body ? `: ${body}` : ""}`);
  }
  return res.json();
}

const bearer = (key?: string): Record<string, string> => (key ? { Authorization: `Bearer ${key}` } : {});

/* ---------------------------------------------------------------- */
/* Helpers                                                           */
/* ---------------------------------------------------------------- */

/** Things that aren't chat or image-generation models. */
const SKIP = /embed|tts|whisper|transcri|moderation|realtime|rerank|guard|-audio|audio-|speech|search-preview|^davinci|^babbage|aqa|computer-use|sora|veo/i;
const IMAGE_OUT = /image|dall-e|imagen|imagine|flux|stable-diffusion|sdxl/i;

function prettify(id: string): string {
  const base = id.split("/").pop() ?? id;
  return base
    .replace(/[-_]/g, " ")
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\bGpt\b/g, "GPT")
    .replace(/\bOss\b/g, "OSS");
}

/** Normalize an ID so the same model matches across providers and OpenRouter. */
export function normalizeId(id: string): string {
  return (id.replace(/^~/, "").split("/").pop() ?? id)
    .toLowerCase()
    .replace(/:.*$/, "")
    .replace(/\./g, "-")
    .replace(/-(\d{8}|\d{4}-\d{2}-\d{2}|latest)$/, "")
    .replace(/^models-/, "");
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

/* ---------------------------------------------------------------- */
/* OpenRouter catalog: models + prices for enriching other providers */
/* ---------------------------------------------------------------- */

interface OrModel {
  id: string;
  name?: string;
  created?: number;
  description?: string;
  context_length?: number;
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  pricing?: { prompt?: string; completion?: string; image?: string };
  top_provider?: { max_completion_tokens?: number | null };
}

const asModalities = (xs: string[] | undefined, fallback: Modality[]): Modality[] => {
  const ok = (xs ?? []).filter((x): x is Modality => ["text", "image", "audio", "video", "file"].includes(x));
  return ok.length ? ok : fallback;
};

async function fetchOpenRouterCatalog(p: ProviderDef): Promise<Discovered[]> {
  // The catalog is public, so it loads even without a key.
  const json = (await getJson(`${providerBaseUrl(p)}/models`, bearer(providerKey(p)), providerKey(p))) as { data?: OrModel[] };
  return (json.data ?? []).map((m) => {
    const perTok = (v?: string) => {
      const n = num(v);
      return n === null || n < 0 ? null : +(n * 1e6).toFixed(4);
    };
    return {
      modelId: m.id,
      name: (m.name ?? prettify(m.id)).replace(/^[^:]+:\s*/, ""),
      labHint: m.id.split("/")[0],
      inputModalities: asModalities(m.architecture?.input_modalities, ["text"]),
      outputModalities: asModalities(m.architecture?.output_modalities, ["text"]),
      contextWindow: m.context_length ?? null,
      maxOutputTokens: m.top_provider?.max_completion_tokens ?? null,
      inputPrice: perTok(m.pricing?.prompt),
      outputPrice: perTok(m.pricing?.completion),
      description: m.description ?? null,
      releasedAt: m.created ? new Date(m.created * 1000) : null,
    };
  });
}

/* ---------------------------------------------------------------- */
/* Per-provider listers                                              */
/* ---------------------------------------------------------------- */

async function listOpenAI(p: ProviderDef, key: string): Promise<Discovered[]> {
  const json = (await getJson(`${providerBaseUrl(p)}/models`, bearer(key), key)) as { data?: { id: string; created?: number }[] };
  return (json.data ?? [])
    .filter((m) => !SKIP.test(m.id))
    .map((m) => {
      const image = IMAGE_OUT.test(m.id);
      return {
        modelId: m.id,
        name: prettify(m.id),
        inputModalities: image ? ["text", "image"] : ["text", "image"],
        outputModalities: image ? ["image"] : ["text"],
        releasedAt: m.created ? new Date(m.created * 1000) : null,
      } satisfies Discovered;
    });
}

async function listAnthropic(p: ProviderDef, key: string): Promise<Discovered[]> {
  const out: Discovered[] = [];
  let after: string | undefined;
  for (let page = 0; page < 10; page++) {
    const url = `${providerBaseUrl(p)}/models?limit=1000${after ? `&after_id=${encodeURIComponent(after)}` : ""}`;
    const json = (await getJson(url, { "x-api-key": key, "anthropic-version": "2023-06-01" }, key)) as {
      data?: { id: string; display_name?: string; created_at?: string; max_input_tokens?: number; max_tokens?: number }[];
      has_more?: boolean;
      last_id?: string;
    };
    for (const m of json.data ?? []) {
      out.push({
        modelId: m.id,
        name: m.display_name ?? prettify(m.id),
        inputModalities: ["text", "image", "file"],
        outputModalities: ["text"],
        contextWindow: m.max_input_tokens ?? null,
        maxOutputTokens: m.max_tokens ?? null,
        releasedAt: m.created_at ? new Date(m.created_at) : null,
      });
    }
    if (!json.has_more || !json.last_id) break;
    after = json.last_id;
  }
  return out;
}

async function listGoogle(p: ProviderDef, key: string): Promise<Discovered[]> {
  const out: Discovered[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 10; page++) {
    const url = `${providerBaseUrl(p)}/models?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const json = (await getJson(url, { "x-goog-api-key": key }, key)) as {
      models?: { name: string; displayName?: string; description?: string; inputTokenLimit?: number; outputTokenLimit?: number; supportedGenerationMethods?: string[] }[];
      nextPageToken?: string;
    };
    for (const m of json.models ?? []) {
      const id = m.name.replace(/^models\//, "");
      const methods = m.supportedGenerationMethods ?? [];
      if (SKIP.test(id) || !methods.some((x) => /generateContent|predict/i.test(x))) continue;
      const image = IMAGE_OUT.test(id);
      const gemini = /gemini/i.test(id);
      out.push({
        modelId: id,
        name: m.displayName ?? prettify(id),
        inputModalities: gemini ? ["text", "image", "audio", "video", "file"] : image ? ["text"] : ["text"],
        outputModalities: image && !gemini ? ["image"] : image ? ["text", "image"] : ["text"],
        contextWindow: m.inputTokenLimit ?? null,
        maxOutputTokens: m.outputTokenLimit ?? null,
        description: m.description ?? null,
      });
    }
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return out;
}

interface CompatModel {
  id: string;
  name?: string;
  description?: string;
  created?: number;
  context_window?: number;
  context_length?: number;
  max_context_length?: number;
  capabilities?: { vision?: boolean; completion_chat?: boolean };
  active?: boolean;
}

async function listOpenAICompatible(p: ProviderDef, key?: string): Promise<Discovered[]> {
  const json = (await getJson(`${providerBaseUrl(p)}/models`, bearer(key), key)) as { data?: CompatModel[] };
  return (json.data ?? [])
    .filter((m) => !SKIP.test(m.id) && m.active !== false && m.capabilities?.completion_chat !== false)
    .map((m) => {
      const image = IMAGE_OUT.test(m.id);
      const vision = m.capabilities?.vision || /vision|vl\b|-vl-|pixtral|llava|grok-[2-9]|scout|maverick/i.test(m.id);
      return {
        modelId: m.id,
        name: m.name && m.name !== m.id ? m.name : prettify(m.id),
        inputModalities: vision ? ["text", "image"] : ["text"],
        outputModalities: image ? ["image"] : ["text"],
        contextWindow: m.context_window ?? m.context_length ?? m.max_context_length ?? null,
        description: m.description ?? null,
        releasedAt: m.created ? new Date(m.created * 1000) : null,
      } satisfies Discovered;
    });
}

async function listTogether(p: ProviderDef, key: string): Promise<Discovered[]> {
  const json = (await getJson(`${providerBaseUrl(p)}/models`, bearer(key), key)) as
    | { data?: unknown[] }
    | { id: string; display_name?: string; type?: string; context_length?: number; organization?: string; pricing?: { input?: number; output?: number; base?: number }; created?: number }[];
  const list = (Array.isArray(json) ? json : (json.data ?? [])) as {
    id: string;
    display_name?: string;
    type?: string;
    context_length?: number;
    organization?: string;
    pricing?: { input?: number; output?: number; base?: number };
    created?: number;
  }[];
  return list
    .filter((m) => ["chat", "language", "code", "image"].includes(m.type ?? "chat") && !SKIP.test(m.id))
    .map((m) => {
      const image = m.type === "image";
      return {
        modelId: m.id,
        name: m.display_name ?? prettify(m.id),
        labHint: m.organization,
        inputModalities: /vision|vl\b|-vl-|scout|maverick/i.test(m.id) ? ["text", "image"] : ["text"],
        outputModalities: image ? ["image"] : ["text"],
        contextWindow: m.context_length || null,
        inputPrice: image ? null : (num(m.pricing?.input) ?? null),
        outputPrice: image ? null : (num(m.pricing?.output) ?? null),
        imagePrice: image ? (num(m.pricing?.base) ?? null) : null,
        releasedAt: m.created ? new Date(m.created * 1000) : null,
      } satisfies Discovered;
    });
}

async function listOllama(p: ProviderDef): Promise<Discovered[]> {
  const json = (await getJson(`${providerBaseUrl(p)}/api/tags`, {})) as {
    models?: { name: string; details?: { parameter_size?: string; family?: string; quantization_level?: string } }[];
  };
  return (json.models ?? [])
    .filter((m) => !SKIP.test(m.name))
    .map((m) => ({
      modelId: m.name,
      name: `${prettify(m.name.split(":")[0])}${m.details?.parameter_size ? ` ${m.details.parameter_size}` : ""}${m.details?.quantization_level ? ` (${m.details.quantization_level})` : ""}`,
      labHint: m.details?.family,
      inputModalities: /llava|vision|vl|gemma3|minicpm-v/i.test(m.name) ? ["text", "image"] : ["text"],
      outputModalities: ["text"],
      inputPrice: 0,
      outputPrice: 0,
    }));
}

/* ---------------------------------------------------------------- */
/* Refresh                                                           */
/* ---------------------------------------------------------------- */

async function listFor(p: ProviderDef): Promise<Discovered[]> {
  const key = providerKey(p);
  switch (p.kind) {
    case "openai":
      return listOpenAI(p, key!);
    case "anthropic":
      return listAnthropic(p, key!);
    case "google":
      return listGoogle(p, key!);
    case "together":
      return listTogether(p, key!);
    case "ollama":
      return listOllama(p);
    case "openrouter":
      return fetchOpenRouterCatalog(p);
    case "openai-compatible":
      return listOpenAICompatible(p, key);
    case "mock":
      return MOCK_MODELS.map((m) => ({
        modelId: m.modelId,
        name: m.name,
        labHint: "mock",
        inputModalities: m.input ?? ["text"],
        outputModalities: m.output ?? ["text"],
        contextWindow: 32_000,
        maxOutputTokens: 4096,
        inputPrice: m.inputPrice,
        outputPrice: m.outputPrice,
        imagePrice: m.imagePrice ?? null,
        description: m.blurb,
      }));
  }
}

function toRow(p: ProviderDef, d: Discovered, priceIndex: Map<string, Discovered>, now: Date): NewModelRow {
  const lab = detectLab(d.modelId, d.labHint);
  const family: ModelFamily = p.host === "local" ? "local" : looksOpenWeight(d.modelId, lab) ? "open-weight" : "frontier";

  let { inputPrice, outputPrice } = d;
  let priceSource: NewModelRow["priceSource"] = inputPrice != null || outputPrice != null ? "provider" : null;
  let { contextWindow, maxOutputTokens } = d;
  if (p.id === "openrouter") priceSource = inputPrice != null ? "openrouter" : null;
  else {
    const match = priceIndex.get(normalizeId(d.modelId));
    if (match) {
      if (priceSource === null && (match.inputPrice != null || match.outputPrice != null)) {
        inputPrice = match.inputPrice;
        outputPrice = match.outputPrice;
        priceSource = "openrouter";
      }
      contextWindow ??= match.contextWindow;
      maxOutputTokens ??= match.maxOutputTokens;
    }
  }

  return {
    id: `${p.id}:${d.modelId}`,
    providerId: p.id,
    modelId: d.modelId,
    name: d.name,
    lab,
    family,
    inputModalities: d.inputModalities,
    outputModalities: d.outputModalities,
    contextWindow: contextWindow ?? null,
    maxOutputTokens: maxOutputTokens ?? null,
    inputPrice: inputPrice ?? null,
    outputPrice: outputPrice ?? null,
    imagePrice: d.imagePrice ?? null,
    priceSource,
    description: d.description ?? null,
    releasedAt: d.releasedAt ?? null,
    source: "discovered",
    // OpenRouter's auto-routers pick a model for you, which makes results unrepeatable. Hidden at first sight.
    hidden: p.id === "openrouter" && d.modelId.startsWith("openrouter/"),
    firstSeenAt: now,
    lastSeenAt: now,
  };
}

async function upsert(rows: NewModelRow[]) {
  const db = await getDb();
  const m = schema.models;
  for (let i = 0; i < rows.length; i += 100) {
    await db
      .insert(m)
      .values(rows.slice(i, i + 100))
      .onConflictDoUpdate({
        target: m.id,
        set: {
          name: sql`excluded.name`,
          lab: sql`excluded.lab`,
          family: sql`excluded.family`,
          inputModalities: sql`excluded.input_modalities`,
          outputModalities: sql`excluded.output_modalities`,
          contextWindow: sql`excluded.context_window`,
          maxOutputTokens: sql`excluded.max_output_tokens`,
          inputPrice: sql`excluded.input_price`,
          outputPrice: sql`excluded.output_price`,
          imagePrice: sql`excluded.image_price`,
          priceSource: sql`excluded.price_source`,
          description: sql`excluded.description`,
          releasedAt: sql`excluded.released_at`,
          lastSeenAt: sql`excluded.last_seen_at`,
        },
        // Models made by a training job keep their name, family and lineage when the provider lists them.
        setWhere: sql`${m.source} != 'trained'`,
      });
  }
}

async function recordStatus(providerId: string, ok: boolean, count: number, error?: string) {
  const db = await getDb();
  const row = { providerId, lastRefreshAt: new Date(), ok, error: error ?? null, modelCount: count };
  await db.insert(schema.providerStatus).values(row).onConflictDoUpdate({ target: schema.providerStatus.providerId, set: row });
}

/** Ask every configured provider for its models and store them. OpenRouter's public catalog always loads, for prices. */
export async function refreshModels(onlyProviderId?: string): Promise<ProviderRefreshResult[]> {
  const now = new Date();
  const orDef = PROVIDERS.find((p) => p.id === "openrouter")!;

  let catalog: Discovered[] = [];
  let catalogError: string | undefined;
  try {
    catalog = await fetchOpenRouterCatalog(orDef);
  } catch (err) {
    catalogError = err instanceof Error ? err.message : String(err);
  }
  const priceIndex = new Map<string, Discovered>();
  for (const d of catalog) {
    const k = normalizeId(d.modelId);
    if (!priceIndex.has(k)) priceIndex.set(k, d);
  }

  const targets = PROVIDERS.filter((p) => !onlyProviderId || p.id === onlyProviderId);
  return Promise.all(
    targets.map(async (p): Promise<ProviderRefreshResult> => {
      // OpenRouter's catalog is stored even without a key, so you can browse it.
      if (!isConfigured(p) && p.id !== "openrouter") return { providerId: p.id, ok: true, skipped: "not-configured", count: 0 };
      try {
        if (p.id === "openrouter" && catalogError) throw new Error(catalogError);
        const found = p.id === "openrouter" ? catalog : await listFor(p);
        await upsert(found.map((d) => toRow(p, d, priceIndex, now)));
        await recordStatus(p.id, true, found.length);
        return { providerId: p.id, ok: true, count: found.length };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await recordStatus(p.id, false, 0, msg);
        return { providerId: p.id, ok: false, count: 0, error: msg };
      }
    }),
  );
}
