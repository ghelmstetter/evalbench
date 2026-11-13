import { listTargets } from "@/server/training";

export async function GET() {
  return Response.json({ targets: await listTargets() });
}
