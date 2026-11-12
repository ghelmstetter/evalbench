import Link from "next/link";
import { Play } from "lucide-react";
import { RunStatusBadge } from "@/components/run-ui";
import { Card, PageHeader } from "@/components/ui";
import { formatMoney, timeAgo } from "@/lib/format";
import { getDb, schema } from "@/db";
import { sql } from "drizzle-orm";
import { listRuns } from "@/server/runs";

export const dynamic = "force-dynamic";

export default async function RunsPage() {
  const runs = await listRuns(100);
  const db = await getDb();
  const counts = await db
    .select({ runId: schema.runItems.runId, done: sql<number>`sum(case when ${schema.runItems.status} in ('done','error') then 1 else 0 end)`, avg: sql<number | null>`avg(${schema.runItems.score})` })
    .from(schema.runItems)
    .groupBy(schema.runItems.runId);
  const byRun = new Map(counts.map((c) => [c.runId, c]));

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Runs"
        description="Every run, newest first. Stopped and interrupted runs can be resumed."
        actions={
          <Link href="/run" className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3.5 text-sm font-medium text-white hover:bg-accent-strong">
            <Play className="size-4" /> New run
          </Link>
        }
      />
      <div className="p-4 md:p-8">
        {runs.length === 0 ? (
          <Card className="p-14 text-center text-sm text-muted">
            No runs yet.{" "}
            <Link href="/run" className="text-accent-strong hover:underline">
              Start one
            </Link>
            .
          </Card>
        ) : (
          <Card className="overflow-hidden">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-sunken/60 text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Run</th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="px-3 py-2.5 font-medium">Progress</th>
                  <th className="px-3 py-2.5 text-right font-medium">Avg score</th>
                  <th className="px-3 py-2.5 text-right font-medium">Spent / cap</th>
                  <th className="px-4 py-2.5 text-right font-medium">Started</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {runs.map((r) => {
                  const c = byRun.get(r.id);
                  const done = Number(c?.done ?? 0);
                  const pct = r.itemCount ? (done / r.itemCount) * 100 : 0;
                  return (
                    <tr key={r.id} className="transition-colors hover:bg-hover">
                      <td className="max-w-md px-4 py-3">
                        <Link href={`/runs/${r.id}`} className="font-medium hover:text-accent-strong">
                          {r.name}
                        </Link>
                        <div className="font-mono text-[11px] text-faint">{r.id}</div>
                      </td>
                      <td className="px-3 py-3">
                        <RunStatusBadge status={r.status} />
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-28 overflow-hidden rounded-full bg-sunken">
                            <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="tabular text-xs text-muted">
                            {done}/{r.itemCount}
                          </span>
                        </div>
                      </td>
                      <td className="tabular px-3 py-3 text-right">{c?.avg == null ? "—" : `${Math.round(Number(c.avg) * 100)}%`}</td>
                      <td className="tabular px-3 py-3 text-right">
                        {formatMoney(r.charged)} <span className="text-faint">/ {formatMoney(r.spec.budgetCap)}</span>
                      </td>
                      <td className="px-4 py-3 text-right text-xs whitespace-nowrap text-muted">{timeAgo(r.createdAt.getTime())}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        )}
      </div>
    </div>
  );
}
