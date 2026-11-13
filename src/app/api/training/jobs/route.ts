import { z } from "zod";
import { demoBlocked, errorResponse, readJson } from "@/server/api";
import { estimateJob, listJobs, startJob } from "@/server/training";

export async function GET(request: Request) {
  const datasetId = new URL(request.url).searchParams.get("dataset") ?? undefined;
  return Response.json({ jobs: await listJobs(datasetId) });
}

const Body = z.object({
  datasetId: z.string().min(1),
  target: z.enum(["mock", "openai", "together", "eluk2", "cloud"]),
  baseModelId: z.string(),
  method: z.enum(["sft", "dpo", "distill-output", "distill-logits"]),
  epochs: z.number().int().min(1).max(20),
  price: z.number().min(0).max(1000),
  costCap: z.number().min(0).max(10_000),
  timeLimitMin: z.number().int().min(1).max(48 * 60),
  suffix: z.string().max(40).optional(),
  extra: z.record(z.string(), z.unknown()).optional(),
  /** true: estimate only. */
  estimate: z.boolean().optional(),
});

export async function POST(request: Request) {
  const body = await readJson(request, Body);
  if ("error" in body) return body.error;
  const { estimate, ...req } = body.data;
  try {
    if (estimate) return Response.json({ estimate: await estimateJob(req) });
    const blocked = demoBlocked();
    if (blocked) return blocked;
    return Response.json({ id: await startJob(req) });
  } catch (err) {
    return errorResponse(err);
  }
}
