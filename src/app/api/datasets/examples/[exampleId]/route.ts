import { z } from "zod";
import { demoBlocked, readJson } from "@/server/api";
import { deleteExample, updateExample } from "@/server/datasets";

const Patch = z.object({ output: z.string().min(1).optional(), rejected: z.string().nullable().optional(), split: z.enum(["train", "holdout"]).optional() });

export async function PATCH(request: Request, ctx: RouteContext<"/api/datasets/examples/[exampleId]">) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const { exampleId } = await ctx.params;
  const body = await readJson(request, Patch);
  if ("error" in body) return body.error;
  await updateExample(exampleId, body.data);
  return Response.json({ ok: true });
}

export async function DELETE(_r: Request, ctx: RouteContext<"/api/datasets/examples/[exampleId]">) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const { exampleId } = await ctx.params;
  await deleteExample(exampleId);
  return Response.json({ ok: true });
}
