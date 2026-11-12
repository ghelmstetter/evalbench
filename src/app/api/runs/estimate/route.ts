import { z } from "zod";
import { errorResponse, readJson, RunSpecInput } from "@/server/api";
import { prepareRun } from "@/server/runs";

export async function POST(request: Request) {
  const body = await readJson(request, z.object({ spec: RunSpecInput }));
  if ("error" in body) return body.error;
  try {
    const { estimate } = await prepareRun(body.data.spec);
    return Response.json({ estimate });
  } catch (err) {
    return errorResponse(err);
  }
}
