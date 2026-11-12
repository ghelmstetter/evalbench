import { demoBlocked, errorResponse } from "@/server/api";
import { cancelRun } from "@/server/runs";

export async function POST(_request: Request, ctx: RouteContext<"/api/runs/[id]/cancel">) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const { id } = await ctx.params;
  try {
    await cancelRun(id);
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
