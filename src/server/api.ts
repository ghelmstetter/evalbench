import "server-only";
import { z } from "zod";
import { DEMO_MODE } from "./env";
import { RunError } from "./runs";

export const RunSpecInput = z.object({
  suiteIds: z.array(z.string()).min(1, "Pick at least one suite."),
  modelIds: z.array(z.string()).min(1, "Pick at least one model."),
  repeats: z.number().int().min(1).max(20).default(1),
  temperature: z.number().min(0).max(2).optional(),
  maxOutputTokens: z.number().int().positive().max(200_000).optional(),
  budgetCap: z.number().positive("Set a run cap above $0.").max(100_000),
});

export function demoBlocked() {
  return DEMO_MODE ? Response.json({ error: "Live runs are off in the demo." }, { status: 403 }) : null;
}

export async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<{ data: T } | { error: Response }> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { error: Response.json({ error: issue ? `${issue.path.join(".") ? issue.path.join(".") + ": " : ""}${issue.message}` : "Invalid request" }, { status: 400 }) };
  }
  return { data: parsed.data };
}

export function errorResponse(err: unknown) {
  if (err instanceof RunError) return Response.json({ error: err.message, ...(err.data as object) }, { status: err.status });
  return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
}
