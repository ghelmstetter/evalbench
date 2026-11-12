import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { ModelOverrides, ModelRow } from "@/db/schema";
import type { ModelView } from "@/lib/model-types";
import { getProvider } from "@/lib/providers";
import { isConfigured } from "./env";

function toView(r: ModelRow): ModelView {
  const o = r.overrides ?? {};
  const pick = <K extends keyof ModelOverrides>(k: K, base: ModelRow[K & keyof ModelRow]) => (k in o ? o[k] : base);
  const provider = getProvider(r.providerId);
  return {
    id: r.id,
    providerId: r.providerId,
    modelId: r.modelId,
    name: pick("name", r.name) as string,
    lab: pick("lab", r.lab) as string,
    family: pick("family", r.family) as ModelView["family"],
    inputModalities: pick("inputModalities", r.inputModalities) as ModelView["inputModalities"],
    outputModalities: pick("outputModalities", r.outputModalities) as ModelView["outputModalities"],
    contextWindow: pick("contextWindow", r.contextWindow) as number | null,
    maxOutputTokens: pick("maxOutputTokens", r.maxOutputTokens) as number | null,
    inputPrice: pick("inputPrice", r.inputPrice) as number | null,
    outputPrice: pick("outputPrice", r.outputPrice) as number | null,
    imagePrice: pick("imagePrice", r.imagePrice) as number | null,
    priceSource: "inputPrice" in o || "outputPrice" in o ? "manual" : r.priceSource,
    description: r.description,
    releasedAt: r.releasedAt ? r.releasedAt.getTime() : null,
    favorite: r.favorite,
    hidden: r.hidden,
    overridden: Object.keys(o),
    lineage: r.lineage ?? null,
    available: provider ? isConfigured(provider) : false,
  };
}

export async function listModels(): Promise<ModelView[]> {
  const db = await getDb();
  const rows = await db.select().from(schema.models);
  return rows.map(toView);
}

export async function listProviderStatus() {
  const db = await getDb();
  return db.select().from(schema.providerStatus);
}

export interface ModelPatch {
  favorite?: boolean;
  hidden?: boolean;
  /** Set a field to override it; set it to undefined via `clear` to go back to the discovered value. */
  overrides?: ModelOverrides;
  clear?: (keyof ModelOverrides)[];
}

export async function updateModel(id: string, patch: ModelPatch): Promise<ModelView | null> {
  const db = await getDb();
  const [row] = await db.select().from(schema.models).where(eq(schema.models.id, id));
  if (!row) return null;
  const overrides: ModelOverrides = { ...(row.overrides ?? {}), ...(patch.overrides ?? {}) };
  for (const k of patch.clear ?? []) delete overrides[k];
  const [next] = await db
    .update(schema.models)
    .set({
      favorite: patch.favorite ?? row.favorite,
      hidden: patch.hidden ?? row.hidden,
      overrides,
    })
    .where(eq(schema.models.id, id))
    .returning();
  return toView(next);
}
