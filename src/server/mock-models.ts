import "server-only";
import type { CallRequest, CallResult } from "./call-model";

/**
 * Built-in fake models. They cost nothing to run but report prices, so you
 * can test estimates, budget caps, retries and errors without any keys.
 */
export const MOCK_MODELS = [
  { modelId: "oracle", name: "Mock Oracle", inputPrice: 1, outputPrice: 4, blurb: "Knows the smoke-test answers. Fast." },
  { modelId: "echo", name: "Mock Echo", inputPrice: 0.5, outputPrice: 1.5, blurb: "Repeats your prompt back. Fails most graders." },
  { modelId: "flaky", name: "Mock Flaky", inputPrice: 1, outputPrice: 4, blurb: "Fails about a third of calls, to test error handling." },
  { modelId: "pricey", name: "Mock Pricey", inputPrice: 15, outputPrice: 75, blurb: "Slow, long-winded and expensive, to test budget caps." },
];

const ANSWERS: [RegExp, string][] = [
  [/capital of france/i, "Paris"],
  [/17\s*[×x*]\s*23/i, "391"],
  [/"evaluation" backwards/i, "noitaulave"],
  [/not a planet/i, "Pluto"],
  [/letter r .*strawberry/i, "3"],
];

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new Error("Aborted"));
    });
  });

const tokens = (s: string) => Math.max(1, Math.ceil(s.length / 4));

export async function callMock(req: CallRequest, onFirstToken: () => void): Promise<CallResult> {
  const prompt = req.messages.map((m) => m.content).join("\n");
  const inputTokens = tokens((req.system ?? "") + prompt);
  let text: string;
  let delay = 150 + Math.random() * 250;

  switch (req.modelId) {
    case "oracle":
      text = ANSWERS.find(([re]) => re.test(prompt))?.[1] ?? "I don't know.";
      break;
    case "echo":
      text = req.messages.at(-1)?.content ?? "";
      break;
    case "flaky":
      if (Math.random() < 0.35) {
        await sleep(delay, req.signal);
        throw Object.assign(new Error("Mock provider error: 503 Service Unavailable"), { retryable: false });
      }
      text = ANSWERS.find(([re]) => re.test(prompt))?.[1] ?? "Not sure.";
      break;
    case "pricey": {
      delay = 900 + Math.random() * 900;
      const answer = ANSWERS.find(([re]) => re.test(prompt))?.[1] ?? "an excellent question";
      text = `What a fascinating question. Let me think carefully about this. The answer, after considerable reflection, is ${answer}. `.repeat(6).trim();
      break;
    }
    default:
      throw new Error(`Unknown mock model "${req.modelId}"`);
  }

  // Respect the output limit like a real model would.
  let finishReason = "stop";
  const maxChars = req.maxOutputTokens * 4;
  if (text.length > maxChars) {
    text = text.slice(0, maxChars);
    finishReason = "length";
  }

  await sleep(delay * 0.4, req.signal);
  onFirstToken();
  await sleep(delay * 0.6, req.signal);
  return { text, finishReason, inputTokens, outputTokens: tokens(text), reasoningTokens: null };
}
