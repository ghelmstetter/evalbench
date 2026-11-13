import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { Budgets, DEFAULT_BUDGETS } from "@/lib/budget-types";

export async function getBudgets(): Promise<Budgets> {
  const db = await getDb();
  const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, "budgets"));
  const parsed = Budgets.safeParse({ ...DEFAULT_BUDGETS, ...((row?.value as object) ?? {}) });
  return parsed.success ? parsed.data : DEFAULT_BUDGETS;
}

export async function saveBudgets(b: Budgets): Promise<Budgets> {
  const db = await getDb();
  const value = Budgets.parse(b);
  await db.insert(schema.settings).values({ key: "budgets", value }).onConflictDoUpdate({ target: schema.settings.key, set: { value } });
  return value;
}

export function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

export function startOfMonth(): Date {
  const d = startOfToday();
  d.setDate(1);
  return d;
}

export async function spentSince(since: Date): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${schema.spendLedger.cost}), 0)` })
    .from(schema.spendLedger)
    .where(gte(schema.spendLedger.at, since));
  return Number(row?.total ?? 0);
}

export async function spendSummary() {
  const [today, month, budgets] = await Promise.all([spentSince(startOfToday()), spentSince(startOfMonth()), getBudgets()]);
  return { today, month, budgets };
}

/** Spending per day for the last `days` days, oldest first. */
export async function dailySpend(days = 30): Promise<{ day: string; cost: number }[]> {
  const db = await getDb();
  const since = startOfToday();
  since.setDate(since.getDate() - (days - 1));
  const rows = await db.select({ at: schema.spendLedger.at, cost: schema.spendLedger.cost }).from(schema.spendLedger).where(gte(schema.spendLedger.at, since));
  const byDay = new Map<string, number>();
  for (let i = 0; i < days; i++) {
    const d = new Date(since);
    d.setDate(d.getDate() + i);
    byDay.set(d.toLocaleDateString("en-CA"), 0);
  }
  for (const r of rows) {
    const k = r.at.toLocaleDateString("en-CA");
    byDay.set(k, (byDay.get(k) ?? 0) + r.cost);
  }
  return [...byDay.entries()].map(([day, cost]) => ({ day, cost }));
}

export async function recordSpend(entry: { runId: string | null; modelId: string; providerId: string; kind: "model" | "judge" | "training"; cost: number; inputTokens: number | null; outputTokens: number | null }) {
  if (!(entry.cost > 0)) return;
  const db = await getDb();
  await db.insert(schema.spendLedger).values({ ...entry, at: new Date() });
}

export async function runSpendByModel(runId: string): Promise<Map<string, number>> {
  const db = await getDb();
  const rows = await db
    .select({ modelId: schema.spendLedger.modelId, total: sql<number>`sum(${schema.spendLedger.cost})` })
    .from(schema.spendLedger)
    .where(and(eq(schema.spendLedger.runId, runId)))
    .groupBy(schema.spendLedger.modelId);
  return new Map(rows.map((r) => [r.modelId, Number(r.total)]));
}
