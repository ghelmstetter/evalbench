import { z } from "zod";
import { demoBlocked, errorResponse, readJson } from "@/server/api";
import { startRun } from "@/server/runs";

const Resume = z.object({ budgetCap: z.number().positive().max(100_000).optional() });

export async function POST(request: Request, ctx: RouteContext<"/api/runs/[id]/resume">) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const { id } = await ctx.params;
  const body = await readJson(request, Resume);
  if ("error" in body) return body.error;
  try {
    await startRun(id, { budgetCap: body.data.budgetCap });
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
