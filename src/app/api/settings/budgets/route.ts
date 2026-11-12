import { Budgets } from "@/lib/budget-types";
import { demoBlocked, readJson } from "@/server/api";
import { getBudgets, saveBudgets } from "@/server/budgets";

export async function GET() {
  return Response.json({ budgets: await getBudgets() });
}

export async function PUT(request: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const body = await readJson(request, Budgets);
  if ("error" in body) return body.error;
  return Response.json({ budgets: await saveBudgets(body.data) });
}
