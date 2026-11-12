import { z } from "zod";
import { demoBlocked, readJson } from "@/server/api";
import { getJudgeIds, saveJudgeIds } from "@/server/judge-settings";

export async function GET() {
  return Response.json({ judges: await getJudgeIds() });
}

export async function PUT(request: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const body = await readJson(request, z.object({ judges: z.array(z.string()).max(5, "Five judges at most.") }));
  if ("error" in body) return body.error;
  return Response.json({ judges: await saveJudgeIds(body.data.judges) });
}
