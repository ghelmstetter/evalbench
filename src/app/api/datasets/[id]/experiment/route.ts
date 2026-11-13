import { z } from "zod";
import { demoBlocked, errorResponse, readJson } from "@/server/api";
import { experimentResults, writeExperimentSuite } from "@/server/experiments";

export async function GET(_r: Request, ctx: RouteContext<"/api/datasets/[id]/experiment">) {
  const { id } = await ctx.params;
  return Response.json({ rows: await experimentResults(id) });
}

/** Write (or rewrite) the experiment suite from the held-out examples. */
export async function POST(request: Request, ctx: RouteContext<"/api/datasets/[id]/experiment">) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const { id } = await ctx.params;
  const body = await readJson(request, z.object({ fewShot: z.number().int().min(0).max(10).optional() }));
  if ("error" in body) return body.error;
  try {
    return Response.json(await writeExperimentSuite(id, body.data));
  } catch (err) {
    return errorResponse(err);
  }
}
