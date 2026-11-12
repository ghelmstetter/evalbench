import { refreshModels } from "@/server/discovery";
import { DEMO_MODE } from "@/server/env";

export async function POST(request: Request) {
  if (DEMO_MODE) return Response.json({ error: "Refreshing models is off in the demo." }, { status: 403 });
  const { searchParams } = new URL(request.url);
  const results = await refreshModels(searchParams.get("provider") ?? undefined);
  return Response.json({ results });
}
