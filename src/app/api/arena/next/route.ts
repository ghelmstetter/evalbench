import { blindMatchup } from "@/server/arena";

/** The next blind matchup. Model names stay on the server until a vote is cast. */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const suites = q.get("suites")?.split(",").filter(Boolean);
  const exclude = q.get("exclude")?.split(",").filter(Boolean) ?? [];
  return Response.json({ matchup: await blindMatchup(suites, exclude) });
}
