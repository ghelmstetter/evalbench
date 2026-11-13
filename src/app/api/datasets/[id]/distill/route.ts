import { z } from "zod";
import { demoBlocked, errorResponse, readJson } from "@/server/api";
import { distill, planDistill } from "@/server/datasets";

const Body = z.object({ teacherId: z.string().min(1), suiteId: z.string().optional(), prompts: z.string().max(2_000_000).optional(), cap: z.number().positive().max(500).optional() });

/** A teacher model answers prompts; its answers become examples. Without a cap, returns the estimate only. */
export async function POST(request: Request, ctx: RouteContext<"/api/datasets/[id]/distill">) {
  const { id } = await ctx.params;
  const body = await readJson(request, Body);
  if ("error" in body) return body.error;
  const { teacherId, suiteId, prompts, cap } = body.data;
  try {
    if (cap == null) return Response.json({ plan: await planDistill(id, teacherId, { suiteId, prompts }) });
    const blocked = demoBlocked();
    if (blocked) return blocked;
    return Response.json({ result: await distill(id, teacherId, { suiteId, prompts }, cap) });
  } catch (err) {
    return errorResponse(err);
  }
}
