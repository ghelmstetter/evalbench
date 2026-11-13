/**
 * Providers are who *hosts* a model and takes the API call. Safe to import
 * on the client: it holds env var names, never key values.
 */
export type ProviderKind = "openai" | "anthropic" | "google" | "openai-compatible" | "together" | "ollama" | "openrouter" | "mock";

export interface ProviderDef {
  id: string;
  name: string;
  kind: ProviderKind;
  /** Env var holding the API key. Local providers have none. */
  keyEnv?: string;
  /** Env var that overrides the base URL (used for local servers, e.g. another machine on your network). */
  baseUrlEnv?: string;
  defaultBaseUrl: string;
  /** Hosts open-weight models from many labs rather than its own. */
  host: "lab" | "open-weight-host" | "aggregator" | "local";
  keyUrl?: string;
  blurb: string;
}

export const PROVIDERS: ProviderDef[] = [
  { id: "openai", name: "OpenAI", kind: "openai", keyEnv: "OPENAI_API_KEY", defaultBaseUrl: "https://api.openai.com/v1", host: "lab", keyUrl: "https://platform.openai.com/api-keys", blurb: "GPT models, reasoning models and image generation." },
  { id: "anthropic", name: "Anthropic", kind: "anthropic", keyEnv: "ANTHROPIC_API_KEY", defaultBaseUrl: "https://api.anthropic.com/v1", host: "lab", keyUrl: "https://console.anthropic.com/settings/keys", blurb: "Claude models." },
  { id: "google", name: "Google Gemini", kind: "google", keyEnv: "GEMINI_API_KEY", defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta", host: "lab", keyUrl: "https://aistudio.google.com/apikey", blurb: "Gemini, Gemma and Imagen models." },
  { id: "xai", name: "xAI", kind: "openai-compatible", keyEnv: "XAI_API_KEY", defaultBaseUrl: "https://api.x.ai/v1", host: "lab", keyUrl: "https://console.x.ai", blurb: "Grok models and image generation." },
  { id: "mistral", name: "Mistral", kind: "openai-compatible", keyEnv: "MISTRAL_API_KEY", defaultBaseUrl: "https://api.mistral.ai/v1", host: "lab", keyUrl: "https://console.mistral.ai/api-keys", blurb: "Mistral's own models, open and closed." },
  { id: "deepseek", name: "DeepSeek", kind: "openai-compatible", keyEnv: "DEEPSEEK_API_KEY", defaultBaseUrl: "https://api.deepseek.com/v1", host: "lab", keyUrl: "https://platform.deepseek.com/api_keys", blurb: "DeepSeek's open-weight models, served by DeepSeek." },
  { id: "openrouter", name: "OpenRouter", kind: "openrouter", keyEnv: "OPENROUTER_API_KEY", defaultBaseUrl: "https://openrouter.ai/api/v1", host: "aggregator", keyUrl: "https://openrouter.ai/settings/keys", blurb: "Hundreds of models behind one key. Also the price catalog for every other provider." },
  { id: "groq", name: "Groq", kind: "openai-compatible", keyEnv: "GROQ_API_KEY", defaultBaseUrl: "https://api.groq.com/openai/v1", host: "open-weight-host", keyUrl: "https://console.groq.com/keys", blurb: "Very fast inference for open-weight models." },
  { id: "together", name: "Together AI", kind: "together", keyEnv: "TOGETHER_API_KEY", defaultBaseUrl: "https://api.together.xyz/v1", host: "open-weight-host", keyUrl: "https://api.together.ai/settings/api-keys", blurb: "Open-weight models, plus LoRA fine-tuning." },
  { id: "fireworks", name: "Fireworks AI", kind: "openai-compatible", keyEnv: "FIREWORKS_API_KEY", defaultBaseUrl: "https://api.fireworks.ai/inference/v1", host: "open-weight-host", keyUrl: "https://fireworks.ai/account/api-keys", blurb: "Open-weight models, plus fine-tuning." },
  { id: "ollama", name: "Ollama", kind: "ollama", baseUrlEnv: "OLLAMA_BASE_URL", defaultBaseUrl: "http://localhost:11434", host: "local", keyUrl: "https://ollama.com/download", blurb: "Models on your own machine. Point OLLAMA_BASE_URL at another machine to use its GPU." },
  { id: "lmstudio", name: "LM Studio", kind: "openai-compatible", baseUrlEnv: "LMSTUDIO_BASE_URL", defaultBaseUrl: "http://localhost:1234/v1", host: "local", keyUrl: "https://lmstudio.ai", blurb: "Local models through LM Studio's server." },
  { id: "mock", name: "Mock models", kind: "mock", defaultBaseUrl: "(built in)", host: "local", blurb: "Free fake models for testing runs, budgets and errors. Turn off with EVALBENCH_MOCK=false." },
];

const BY_ID = new Map(PROVIDERS.map((p) => [p.id, p]));

export function getProvider(id: string): ProviderDef | undefined {
  return BY_ID.get(id);
}

/** What the client is allowed to know about a provider's setup. */
export interface ProviderSetup {
  id: string;
  configured: boolean;
  baseUrl: string;
}
