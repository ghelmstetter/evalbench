import "server-only";
import { PROVIDERS, type ProviderDef, type ProviderSetup } from "@/lib/providers";

export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

export function providerKey(p: ProviderDef): string | undefined {
  if (!p.keyEnv) return undefined;
  const v = process.env[p.keyEnv]?.trim();
  return v ? v : undefined;
}

export function providerBaseUrl(p: ProviderDef): string {
  const override = p.baseUrlEnv ? process.env[p.baseUrlEnv]?.trim() : undefined;
  return (override || p.defaultBaseUrl).replace(/\/+$/, "");
}

/** Local providers count as configured; whether they're running shows up at refresh. */
export const MOCK_ENABLED = process.env.EVALBENCH_MOCK !== "false";

export function isConfigured(p: ProviderDef): boolean {
  if (DEMO_MODE) return false;
  if (p.kind === "mock") return MOCK_ENABLED;
  return p.host === "local" || !!providerKey(p);
}

export function providerSetups(): ProviderSetup[] {
  return PROVIDERS.map((p) => ({ id: p.id, configured: isConfigured(p), baseUrl: providerBaseUrl(p) }));
}
