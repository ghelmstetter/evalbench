import { z } from "zod";
import { demoBlocked, errorResponse, readJson } from "@/server/api";
import { recordVote } from "@/server/arena";

const Vote = z.object({
  itemA: z.string().min(1),
  itemB: z.string().min(1),
  outcome: z.enum(["a", "b", "tie", "both_bad"]),
  seconds: z.number().min(0).max(36_000).optional(),
});

/** Record a human vote and reveal who was who. */
export async function POST(request: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const body = await readJson(request, Vote);
  if ("error" in body) return body.error;
  try {
    return Response.json(await recordVote({ ...body.data, voter: "human" }));
  } catch (err) {
    return errorResponse(err);
  }
}
