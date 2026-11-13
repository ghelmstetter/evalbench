import { arenaRatings } from "@/server/arena";

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const voter = q.get("voter") === "judges" ? "judges" : q.get("voter") === "all" ? "all" : "human";
  const suites = q.get("suites")?.split(",").filter(Boolean);
  return Response.json(await arenaRatings({ voter, suiteIds: suites }));
}
