import type { Modality, ModelFamily, ModelLineage } from "@/db/schema";

/** A model as the UI sees it: overrides applied, plus whether you can call it. */
export interface ModelView {
  id: string;
  providerId: string;
  modelId: string;
  name: string;
  lab: string;
  family: ModelFamily;
  inputModalities: Modality[];
  outputModalities: Modality[];
  contextWindow: number | null;
  maxOutputTokens: number | null;
  inputPrice: number | null;
  outputPrice: number | null;
  imagePrice: number | null;
  priceSource: string | null;
  description: string | null;
  releasedAt: number | null;
  favorite: boolean;
  hidden: boolean;
  overridden: string[];
  lineage: ModelLineage | null;
  /** Provider has a key (or is local), so this model can be run. */
  available: boolean;
}

export const FAMILY_LABELS: Record<ModelFamily, string> = {
  frontier: "Closed",
  "open-weight": "Open-weight",
  local: "Local",
  "fine-tuned": "Fine-tuned",
};
