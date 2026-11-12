/**
 * Labs are who *made* a model. Each gets one color used in every chart,
 * so "Anthropic" is the same orange on the leaderboard, scatter and radar.
 */
export interface Lab {
  id: string;
  name: string;
  color: string;
  /** Lab publishes open weights for its models by default. */
  openWeight: boolean;
}

export const LABS: Lab[] = [
  { id: "openai", name: "OpenAI", color: "#10a37f", openWeight: false },
  { id: "anthropic", name: "Anthropic", color: "#d97757", openWeight: false },
  { id: "google", name: "Google", color: "#4285f4", openWeight: false },
  { id: "xai", name: "xAI", color: "#a1a1aa", openWeight: false },
  { id: "meta", name: "Meta", color: "#0866ff", openWeight: true },
  { id: "mistral", name: "Mistral", color: "#fa520f", openWeight: false },
  { id: "deepseek", name: "DeepSeek", color: "#4d6bfe", openWeight: true },
  { id: "qwen", name: "Qwen", color: "#7c5cff", openWeight: true },
  { id: "moonshot", name: "Moonshot", color: "#22d3ee", openWeight: true },
  { id: "zhipu", name: "Z.ai", color: "#2dd4bf", openWeight: true },
  { id: "microsoft", name: "Microsoft", color: "#00a4ef", openWeight: true },
  { id: "nvidia", name: "NVIDIA", color: "#76b900", openWeight: true },
  { id: "cohere", name: "Cohere", color: "#d18ee2", openWeight: false },
  { id: "amazon", name: "Amazon", color: "#ff9900", openWeight: false },
  { id: "ai2", name: "Ai2", color: "#f0529c", openWeight: true },
  { id: "minimax", name: "MiniMax", color: "#e11d48", openWeight: true },
  { id: "tencent", name: "Tencent", color: "#0052d9", openWeight: true },
  { id: "bytedance", name: "ByteDance", color: "#3c8cff", openWeight: false },
  { id: "baidu", name: "Baidu", color: "#2932e1", openWeight: false },
  { id: "xiaomi", name: "Xiaomi", color: "#ff6900", openWeight: true },
  { id: "stepfun", name: "StepFun", color: "#06b6d4", openWeight: true },
  { id: "inclusionai", name: "inclusionAI", color: "#1677ff", openWeight: true },
  { id: "meituan", name: "Meituan", color: "#ffc300", openWeight: true },
  { id: "perplexity", name: "Perplexity", color: "#20b8cd", openWeight: false },
  { id: "liquid", name: "Liquid AI", color: "#8b5cf6", openWeight: true },
  { id: "ibm", name: "IBM", color: "#0f62fe", openWeight: true },
  { id: "nous", name: "Nous Research", color: "#c084fc", openWeight: true },
  { id: "upstage", name: "Upstage", color: "#805cfb", openWeight: true },
  { id: "sakana", name: "Sakana AI", color: "#ef4444", openWeight: false },
  { id: "reka", name: "Reka", color: "#f472b6", openWeight: false },
  { id: "writer", name: "Writer", color: "#a3e635", openWeight: false },
  { id: "thinking-machines", name: "Thinking Machines", color: "#fbbf24", openWeight: false },
  { id: "black-forest-labs", name: "Black Forest Labs", color: "#e5e7eb", openWeight: false },
  { id: "stability", name: "Stability AI", color: "#a855f7", openWeight: true },
  { id: "mock", name: "Mock (test)", color: "#52525b", openWeight: false },
  { id: "other", name: "Other", color: "#71717a", openWeight: false },
];

const LAB_BY_ID = new Map(LABS.map((l) => [l.id, l]));

export function getLab(id: string): Lab {
  return LAB_BY_ID.get(id) ?? LAB_BY_ID.get("other")!;
}

/** Ordered: first match wins. Tested against the model ID and its OpenRouter author prefix. */
const LAB_PATTERNS: [RegExp, string][] = [
  [/^mock$/, "mock"],
  [/^(openai\/)?(gpt|o\d|chatgpt|dall-e|davinci|babbage|codex|sora)/i, "openai"],
  [/gpt-oss/i, "openai"],
  [/claude|anthropic/i, "anthropic"],
  [/gemma/i, "google"],
  [/gemini|imagen|veo|^google\//i, "google"],
  [/grok|x-ai|^xai/i, "xai"],
  [/llama|meta-llama|^meta\//i, "meta"],
  [/mistral|mixtral|codestral|ministral|pixtral|magistral|devstral|voxtral/i, "mistral"],
  [/deepseek/i, "deepseek"],
  [/qwen|qwq|qvq/i, "qwen"],
  [/kimi|moonshot/i, "moonshot"],
  [/glm|z-ai|zhipu/i, "zhipu"],
  [/phi-?\d|microsoft/i, "microsoft"],
  [/nemotron|nvidia/i, "nvidia"],
  [/command|cohere|aya/i, "cohere"],
  [/nova|titan|amazon/i, "amazon"],
  [/olmo|tulu|allenai/i, "ai2"],
  [/minimax/i, "minimax"],
  [/hunyuan|tencent/i, "tencent"],
  [/bytedance|seed-|doubao/i, "bytedance"],
  [/ernie|baidu/i, "baidu"],
  [/xiaomi|mimo/i, "xiaomi"],
  [/stepfun|step-\d/i, "stepfun"],
  [/inclusionai|ling-|ring-/i, "inclusionai"],
  [/meituan|longcat/i, "meituan"],
  [/perplexity|sonar/i, "perplexity"],
  [/liquid|lfm/i, "liquid"],
  [/granite|ibm/i, "ibm"],
  [/hermes|nousresearch/i, "nous"],
  [/upstage|solar/i, "upstage"],
  [/sakana/i, "sakana"],
  [/reka/i, "reka"],
  [/palmyra|^writer\//i, "writer"],
  [/thinkingmachines/i, "thinking-machines"],
  [/flux|black-forest/i, "black-forest-labs"],
  [/stable-diffusion|sdxl|stability/i, "stability"],
];

export function detectLab(modelId: string, hint?: string): string {
  // OpenRouter prefixes some variant IDs with "~".
  for (const candidate of [modelId.replace(/^~/, ""), (hint ?? "").replace(/^~/, "")]) {
    for (const [re, lab] of LAB_PATTERNS) if (re.test(candidate)) return lab;
  }
  return "other";
}

/** Model families that are open-weight even when their lab usually isn't. */
const OPEN_WEIGHT_PATTERNS = [/gpt-oss/i, /gemma/i, /mistral-(7b|small|nemo)|mixtral|ministral|devstral-small/i, /llama/i, /qwen|qwq/i, /deepseek/i, /phi-?\d/i, /olmo/i, /nemotron/i, /glm/i, /kimi/i, /flux.*(schnell|dev)/i];

export function looksOpenWeight(modelId: string, lab: string): boolean {
  if (OPEN_WEIGHT_PATTERNS.some((re) => re.test(modelId))) return true;
  return getLab(lab).openWeight;
}
