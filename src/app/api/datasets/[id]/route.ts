import { z } from "zod";
import { demoBlocked, errorResponse, readJson } from "@/server/api";
import { deleteDataset, getDataset, updateDataset } from "@/server/datasets";

export async function GET(_r: Request, ctx: RouteContext<"/api/datasets/[id]">) {
  const { id } = await ctx.params;
  const ds = await getDataset(id);
  return ds ? Response.json(ds) : Response.json({ error: "Not found" }, { status: 404 });
}

const Patch = z.object({ name: z.string().max(120).optional(), description: z.string().max(2000).nullable().optional(), systemPrompt: z.string().max(20_000).nullable().optional(), styleGuide: z.string().max(20_000).nullable().optional() });

export async function PATCH(request: Request, ctx: RouteContext<"/api/datasets/[id]">) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const { id } = await ctx.params;
  const body = await readJson(request, Patch);
  if ("error" in body) return body.error;
  await updateDataset(id, body.data);
  return Response.json({ ok: true });
}

export async function DELETE(_r: Request, ctx: RouteContext<"/api/datasets/[id]">) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const { id } = await ctx.params;
  try {
    await deleteDataset(id);
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
