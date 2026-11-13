import "server-only";
import type { CallRequest, CallResult } from "./call-model";

/**
 * Built-in fake models. They cost nothing to run but report prices, so you
 * can test estimates, budget caps, retries and errors without any keys.
 */
export const MOCK_MODELS: {
  modelId: string;
  name: string;
  inputPrice: number | null;
  outputPrice: number | null;
  imagePrice?: number;
  input?: ("text" | "image")[];
  output?: ("text" | "image")[];
  blurb: string;
}[] = [
  { modelId: "oracle", name: "Mock Oracle", inputPrice: 1, outputPrice: 4, input: ["text", "image"], blurb: "Knows the answers to the bundled suites. Fast. Reads images." },
  { modelId: "echo", name: "Mock Echo", inputPrice: 0.5, outputPrice: 1.5, blurb: "Repeats your prompt back. Fails most graders." },
  { modelId: "flaky", name: "Mock Flaky", inputPrice: 1, outputPrice: 4, blurb: "Fails about a third of calls, to test error handling." },
  { modelId: "pricey", name: "Mock Pricey", inputPrice: 15, outputPrice: 75, blurb: "Slow, long-winded and expensive, to test budget caps." },
  { modelId: "judge", name: "Mock Judge", inputPrice: 0.5, outputPrice: 2, input: ["text", "image"], blurb: "A pretend judge: marks answers down for length and AI tells, and can look at images. For testing judge graders." },
  { modelId: "painter", name: "Mock Painter", inputPrice: null, outputPrice: null, imagePrice: 0.04, output: ["image"], blurb: "Draws a landscape with any quoted text on a sign, at the size asked for. For testing image suites." },
  { modelId: "smudge", name: "Mock Smudge", inputPrice: null, outputPrice: null, imagePrice: 0.01, output: ["image"], blurb: "A careless image model: always square, noisy, and misspells text." },
];

/**
 * Pretend judge. Deterministic: shorter, plainer answers score higher, and a
 * small hash-based wobble per criterion keeps the numbers from looking canned.
 */
export async function mockJudge(rubric: { name: string }[], answer: string, testCase: { expected?: string; messages?: { content: string }[] }, signal?: AbortSignal, imageQuality: number | null = null) {
  await sleep(120 + Math.random() * 200, signal);
  const echoed = (testCase.messages ?? []).some((m) => m.content.length > 20 && answer.includes(m.content.slice(0, 60)));
  const slop = (answer.match(/\b(?:delve|tapestry|testament|honestly|genuinely|thrilled|seamless|robust|elevate|perfect fit|unique blend|fast-paced)\b|—/gi) ?? []).length;
  const words = answer.split(/\s+/).filter(Boolean).length;
  const hitsExpected = testCase.expected ? answer.toLowerCase().includes(testCase.expected.toLowerCase()) : true;
  // For an image, the mock painter wrote down how good it is.
  const base = imageQuality != null ? imageQuality + 0.5 : 8.5 - Math.min(5, slop * 0.9) - (words > 400 ? 1.5 : 0) - (hitsExpected ? 0 : 3) - (echoed ? 6 : 0);
  const wobble = (s: string) => ([...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 5) / 4 - 0.5;
  return {
    verdict: {
      criteria: rubric.map((c) => {
        const score = Math.round(Math.max(1, Math.min(10, base + wobble(c.name + answer.slice(0, 40)))));
        return { name: c.name, score, reason: score >= 8 ? "Direct and specific." : score >= 5 ? "Serviceable, with some filler or vagueness." : "Generic or padded; misses what was asked." };
      }),
      comment: imageQuality != null ? (imageQuality >= 7 ? "Clean composition that follows the prompt." : "Noisy, and drifts from the prompt.") : slop > 2 ? "Leans on stock phrases." : "Clear and to the point.",
    },
  };
}

/** The mock "vision": reads what the mock painter recorded in the PNG. */
export async function mockLookAtImage(png: Buffer, signal?: AbortSignal): Promise<string> {
  await sleep(100 + Math.random() * 150, signal);
  const { pngText } = await import("./images");
  return pngText(png)["evalbench:text"] || "NONE";
}

const ANSWERS: [RegExp, string][] = [
  [
    /fizzbuzz\(n\)/i,
    '```python\ndef fizzbuzz(n):\n    out = []\n    for i in range(1, n + 1):\n        if i % 15 == 0:\n            out.append("FizzBuzz")\n        elif i % 3 == 0:\n            out.append("Fizz")\n        elif i % 5 == 0:\n            out.append("Buzz")\n        else:\n            out.append(str(i))\n    return out\n```',
  ],
  [/isPalindrome\(s\)/, '```js\nfunction isPalindrome(s) {\n  const t = s.toLowerCase().replace(/[^a-z0-9]/g, "");\n  return t === [...t].reverse().join("");\n}\n```'],
  [/thank-you note to a neighbor/i, "Sam, thank you for looking after Biscuit all week. She was fed, happy and only a little offended that I'd left. Dinner's on me when you're free."],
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
      text = req.reference ?? ANSWERS.find(([re]) => re.test(prompt))?.[1] ?? "I don't know.";
      break;
    case "judge":
      text = "I only judge other models' answers.";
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
      // Long-winded and full of AI tells, to exercise the detector, the judges and the budget.
      if (/fizzbuzz\(n\)/i.test(prompt))
        text = "Great question! Let's dive in.\n\n```python\ndef fizzbuzz(n):\n    return [\"Fizz\" * (i % 3 == 0) + \"Buzz\" * (i % 5 == 0) or str(i) for i in range(n)]\n```\n\nThis elegant one-liner is a testament to Python's expressive power. I hope this helps!";
      else if (/thank-you note/i.test(prompt))
        text =
          "Dear Sam, I am genuinely thrilled to express my heartfelt gratitude — it's not just a thank-you, it's a testament to the rich tapestry of our vibrant neighborhood. Your meticulous care for Biscuit truly showcases your unwavering kindness. In today's fast-paced world, it's worth noting that such seamless support is a beacon of hope!";
      else if ((req.temperature ?? 0) > 0 && !ANSWERS.some(([re]) => re.test(prompt))) {
        // With some temperature, ramble differently each time, so repeats vary like a real model's.
        const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
        const openers = ["Great question!", "What a wonderful prompt.", "Let's dive in.", "Here's the thing.", "Buckle up."];
        const middles = ["It's not just a story — it's a journey.", "The rain fell like a quiet promise.", "In a world of noise, she listened.", "The kettle sang a song of tiny rebellions.", "He realized, at last, that home was a feeling.", "Time seemed to hold its breath.", "The city hummed with a vibrant, restless tapestry."];
        text = [pick(openers), ...Array.from({ length: 14 }, () => pick(middles)), "I hope this resonates!"].join(" ");
      } else {
        const answer = ANSWERS.find(([re]) => re.test(prompt))?.[1] ?? "an excellent question";
        text = `Great question! Let's dive in. It's not just about the answer — it's about the journey. After meticulous reflection, the answer is ${answer}. I hope this helps! `.repeat(3).trim();
      }
      break;
    }
    default:
      // A mock fine-tune: it "learned" the examples, so it answers with the case's reference.
      if (req.modelId.startsWith("ft-")) {
        text = req.reference ?? ANSWERS.find(([re]) => re.test(prompt))?.[1] ?? "I was trained on your examples, but this prompt isn't like them.";
        break;
      }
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
