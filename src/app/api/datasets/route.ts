import { z } from "zod";
import { demoBlocked, errorResponse, readJson } from "@/server/api";
import { createDataset, listDatasets } from "@/server/datasets";

export async function GET() {
  return Response.json({ datasets: await listDatasets() });
}

const Body = z.object({ name: z.string().min(1).max(120), description: z.string().max(2000).optional(), kind: z.enum(["sft", "preference"]).optional(), systemPrompt: z.string().max(20_000).optional(), styleGuide: z.string().max(20_000).optional() });

export async function POST(request: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const body = await readJson(request, Body);
  if ("error" in body) return body.error;
  try {
    return Response.json({ id: await createDataset(body.data) });
  } catch (err) {
    return errorResponse(err);
  }
}
