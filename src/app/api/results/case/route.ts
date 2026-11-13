import { caseAnswers } from "@/server/results";

/** Every model's answers to one case, from each model's latest run of the suite. */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const suite = q.get("suite");
  const kase = q.get("case");
  if (!suite || !kase) return Response.json({ error: "suite and case are required" }, { status: 400 });
  const models = q.get("models")?.split(",").filter(Boolean);
  return Response.json(await caseAnswers(suite, kase, models));
}
