import { demoBlocked } from "@/server/api";
import { undoLastVote } from "@/server/arena";

export async function POST() {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  return Response.json({ undone: await undoLastVote() });
}
