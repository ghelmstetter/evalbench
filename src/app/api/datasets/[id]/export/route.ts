import { exportJsonl, getDataset } from "@/server/datasets";

/** Download the dataset as JSONL (OpenAI chat format, or DPO pairs). */
export async function GET(request: Request, ctx: RouteContext<"/api/datasets/[id]/export">) {
  const { id } = await ctx.params;
  const q = new URL(request.url).searchParams;
  const split = q.get("split") === "train" ? "train" : q.get("split") === "holdout" ? "holdout" : "all";
  const format = q.get("format") === "dpo" ? "openai-dpo" : "openai-chat";
  const ds = await getDataset(id);
  if (!ds) return new Response("Not found", { status: 404 });
  const name = `${ds.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${split}${format === "openai-dpo" ? "-dpo" : ""}.jsonl`;
  return new Response(await exportJsonl(id, split, format), { headers: { "Content-Type": "application/jsonl; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` } });
}
