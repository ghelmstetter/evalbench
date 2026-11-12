import { z } from "zod";
import { demoBlocked, errorResponse, readJson, RunSpecInput } from "@/server/api";
import { createRun, listRuns, startRun } from "@/server/runs";

export async function GET() {
  return Response.json({ runs: await listRuns() });
}

const CreateRun = z.object({
  spec: RunSpecInput,
  name: z.string().max(200).optional(),
  approved: z.boolean().optional(),
});

export async function POST(request: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const body = await readJson(request, CreateRun);
  if ("error" in body) return body.error;
  try {
    const run = await createRun(body.data.spec, { name: body.data.name, approved: body.data.approved });
    await startRun(run.id);
    return Response.json({ run }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
