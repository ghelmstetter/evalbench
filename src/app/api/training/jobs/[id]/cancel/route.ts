import { demoBlocked, errorResponse } from "@/server/api";
import { cancelJob } from "@/server/training";

export async function POST(_r: Request, ctx: RouteContext<"/api/training/jobs/[id]/cancel">) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const { id } = await ctx.params;
  try {
    await cancelJob(id, "Cancelled");
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
