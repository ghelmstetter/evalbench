import type { ModelView } from "@/lib/model-types";

/** USD for a call, or null when the model's price is unknown. */
export function priceOf(model: ModelView, inputTokens: number, outputTokens: number): number | null {
  if (model.inputPrice == null || model.outputPrice == null) return null;
  return (inputTokens * model.inputPrice + outputTokens * model.outputPrice) / 1e6;
}

/** Output tokens an image usually bills as, for models priced by token (Gemini's image models, for one). */
export const IMAGE_OUTPUT_TOKENS = 1300;
/** Input tokens an attached image usually costs. */
export const IMAGE_INPUT_TOKENS = 1100;

/**
 * USD for one generated image: the per-image price when there is one, else
 * token pricing (actual usage when known, else a typical image's tokens).
 */
export function imagePriceOf(model: ModelView, images: number, inputTokens: number, outputTokens?: number | null): number | null {
  if (model.imagePrice != null) return model.imagePrice * images;
  return priceOf(model, inputTokens, outputTokens ?? IMAGE_OUTPUT_TOKENS * images);
}
