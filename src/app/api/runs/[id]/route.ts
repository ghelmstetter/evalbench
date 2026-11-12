import { getRun } from "@/server/runs";

export async function GET(_request: Request, ctx: RouteContext<"/api/runs/[id]">) {
  const { id } = await ctx.params;
  const detail = await getRun(id);
  if (!detail) return Response.json({ error: "Run not found" }, { status: 404 });
  return Response.json(detail);
}
