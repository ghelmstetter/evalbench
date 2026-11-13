import { z } from "zod";
import { demoBlocked, errorResponse, readJson } from "@/server/api";
import { addExamples, importFromSuite, parseExamples } from "@/server/datasets";

const Body = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("paste"), text: z.string().max(5_000_000) }),
  z.object({ mode: z.literal("suite"), suiteId: z.string().min(1) }),
  z.object({ mode: z.literal("manual"), prompt: z.string().min(1), output: z.string().min(1), rejected: z.string().optional() }),
]);

/** Add examples: pasted JSONL/CSV, a suite's reference answers, or one by hand. */
export async function POST(request: Request, ctx: RouteContext<"/api/datasets/[id]/examples">) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const { id } = await ctx.params;
  const body = await readJson(request, Body);
  if ("error" in body) return body.error;
  try {
    const b = body.data;
    if (b.mode === "suite") return Response.json(await importFromSuite(id, b.suiteId));
    if (b.mode === "manual") return Response.json(await addExamples(id, [{ input: [{ role: "user", content: b.prompt }], output: b.output, rejected: b.rejected || null }], "manual"));
    const { examples, errors } = parseExamples(b.text);
    const r = examples.length ? await addExamples(id, examples, "paste") : { added: 0, duplicates: 0 };
    return Response.json({ ...r, errors: errors.slice(0, 20), errorCount: errors.length });
  } catch (err) {
    return errorResponse(err);
  }
}
