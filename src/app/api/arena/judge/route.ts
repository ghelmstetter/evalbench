import { z } from "zod";
import { demoBlocked, errorResponse, readJson } from "@/server/api";
import { planJudgeVotes, runJudgeVotes } from "@/server/arena";

const Body = z.object({
  suites: z.array(z.string()).optional(),
  count: z.number().int().min(1).max(500),
  /** Omit to get the plan (cost estimate) without spending anything. */
  cap: z.number().positive().max(1000).optional(),
});

/** Plan, or run, judge votes on the least-voted matchups. */
export async function POST(request: Request) {
  const body = await readJson(request, Body);
  if ("error" in body) return body.error;
  const { suites, count, cap } = body.data;
  try {
    if (cap == null) return Response.json({ plan: await planJudgeVotes(suites, count) });
    const blocked = demoBlocked();
    if (blocked) return blocked;
    return Response.json({ result: await runJudgeVotes(suites, count, cap) });
  } catch (err) {
    return errorResponse(err);
  }
}
