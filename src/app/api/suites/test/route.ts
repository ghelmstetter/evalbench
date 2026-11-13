import { z } from "zod";
import { demoBlocked, errorResponse, readJson } from "@/server/api";
import { planCaseTest, testCase } from "@/server/suite-editor";

const Body = z.object({
  text: z.string().max(2_000_000),
  caseId: z.string().min(1),
  modelIds: z.array(z.string()).min(1).max(6),
  /** Omit for the cost estimate only. */
  cap: z.number().positive().max(100).optional(),
});

export async function POST(request: Request) {
  const body = await readJson(request, Body);
  if ("error" in body) return body.error;
  const { text, caseId, modelIds, cap } = body.data;
  try {
    if (cap == null) return Response.json({ plan: await planCaseTest(text, caseId, modelIds) });
    const blocked = demoBlocked();
    if (blocked) return blocked;
    return Response.json({ results: await testCase(text, caseId, modelIds, cap) });
  } catch (err) {
    return errorResponse(err);
  }
}
