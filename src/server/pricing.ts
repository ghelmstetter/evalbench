import type { ModelView } from "@/lib/model-types";

/** USD for a call, or null when the model's price is unknown. */
export function priceOf(model: ModelView, inputTokens: number, outputTokens: number): number | null {
  if (model.inputPrice == null || model.outputPrice == null) return null;
  return (inputTokens * model.inputPrice + outputTokens * model.outputPrice) / 1e6;
}
