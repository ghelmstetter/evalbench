import Link from "next/link";
import { ArrowRight, Check, KeyRound } from "lucide-react";
import { Card, LabDot, PageHeader, Stat } from "@/components/ui";
import { getLab } from "@/lib/labs";
import { PROVIDERS } from "@/lib/providers";
import { DEMO_MODE, providerSetups } from "@/server/env";
import { listModels } from "@/server/models";
import { dailySpend, spendSummary } from "@/server/budgets";
import { listRuns } from "@/server/runs";
import { RunStatusBadge } from "@/components/run-ui";
import { formatMoney } from "@/lib/format";

export const dynamic = "force-dynamic";

const MILESTONES = [
  { n: 1, title: "Skeleton", detail: "App shell, database, providers, automatic model discovery" },
  { n: 2, title: "Run engine", detail: "Suite files, run grid, caching, cost and latency tracking" },
  { n: 3, title: "Graders", detail: "Deterministic checks, AI-tell detector, LLM judge panel, code sandbox" },
  { n: 4, title: "Starter suites", detail: "Coding, cover letters, creative writing, image generation" },
  { n: 5, title: "Core UI", detail: "Model and suite pickers, live run view, leaderboard, output viewer" },
  { n: 6, title: "Charts", detail: "Radar, cost vs. quality frontier, heatmap, box plots, trends" },
  { n: 7, title: "Arena", detail: "Blind A/B voting with Elo ratings" },
  { n: 8, title: "Suite editor", detail: "Build and test suites in the browser" },
  { n: 9, title: "Fine-tune & distill", detail: "Datasets, training jobs, eluk2 and cloud GPU compute" },
  { n: 10, title: "Demo & launch", detail: "Read-only Vercel demo, README, open-source release" },
];
const DONE = 7;

export default async function Dashboard() {
  const [models, setups, spend, days, runs] = await Promise.all([listModels(), Promise.resolve(providerSetups()), spendSummary(), dailySpend(30), listRuns(5)]);
  const connected = setups.filter((s) => s.configured && PROVIDERS.find((p) => p.id === s.id)?.host !== "local");
  const runnable = models.filter((m) => m.available && !m.hidden);
  const imageModels = runnable.filter((m) => m.outputModalities.includes("image"));

  const byLab = new Map<string, number>();
  for (const m of runnable) byLab.set(m.lab, (byLab.get(m.lab) ?? 0) + 1);
  const labCounts = [...byLab.entries()].sort((a, b) => b[1] - a[1]);
  const labTotal = runnable.length || 1;

  return (
    <div className="animate-fade-up">
      <PageHeader title="Dashboard" description="Compare frontier and open-weight models on test suites you write." />

      <div className="space-y-6 p-4 md:p-8">
        {!DEMO_MODE && connected.length === 0 && <SetupCard />}

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Stat label="Providers with keys" value={`${connected.length}`} hint={`of ${PROVIDERS.filter((p) => p.host !== "local").length} cloud providers`} />
          <Stat label="Models you can run" value={runnable.length} hint={`${models.length} in the catalog`} />
          <Stat label="Labs covered" value={byLab.size} hint="by who made the model" />
          <Stat label="Image generators" value={imageModels.length} hint="models that output images" />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.4fr_1fr]">
          <SpendCard spend={spend} days={days} />
          <Card className="p-6">
            <div className="flex items-baseline justify-between">
              <h2 className="font-semibold">Recent runs</h2>
              <Link href="/runs" className="flex items-center gap-1 text-xs text-muted hover:text-fg">
                All runs <ArrowRight className="size-3" />
              </Link>
            </div>
            {runs.length === 0 ? (
              <p className="mt-6 text-sm text-faint">
                No runs yet.{" "}
                <Link href="/run" className="text-accent-strong hover:underline">
                  Start one
                </Link>{" "}
                with the free mock models to see how it works.
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-line">
                {runs.map((r) => (
                  <li key={r.id}>
                    <Link href={`/runs/${r.id}`} className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-hover">
                      <span className="min-w-0 flex-1 truncate text-sm">{r.name}</span>
                      <RunStatusBadge status={r.status} />
                      <span className="tabular w-16 text-right text-xs text-muted">{formatMoney(r.charged)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.4fr_1fr]">
          <Card className="p-6">
            <div className="flex items-baseline justify-between">
              <h2 className="font-semibold">Runnable models by lab</h2>
              <Link href="/models" className="flex items-center gap-1 text-xs text-muted hover:text-fg">
                Browse models <ArrowRight className="size-3" />
              </Link>
            </div>
            {labCounts.length === 0 ? (
              <p className="mt-6 text-sm text-faint">No runnable models yet. Add a key, then refresh on the Models page.</p>
            ) : (
              <>
                <div className="mt-5 flex h-3 overflow-hidden rounded-full bg-sunken">
                  {labCounts.map(([lab, n]) => (
                    <div key={lab} title={`${getLab(lab).name}: ${n}`} style={{ width: `${(n / labTotal) * 100}%`, background: getLab(lab).color }} className="h-full transition-[width] duration-700" />
                  ))}
                </div>
                <ul className="mt-5 grid grid-cols-2 gap-x-6 gap-y-2.5 sm:grid-cols-3">
                  {labCounts.map(([lab, n]) => (
                    <li key={lab} className="flex items-center gap-2 text-sm">
                      <LabDot lab={lab} />
                      <span className="flex-1 truncate text-muted">{getLab(lab).name}</span>
                      <span className="tabular font-medium">{n}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>

          <Card className="p-6">
            <h2 className="font-semibold">Build progress</h2>
            <ol className="mt-4 space-y-2.5">
              {MILESTONES.map((m) => {
                const done = m.n <= DONE;
                const next = m.n === DONE + 1;
                return (
                  <li key={m.n} className="flex gap-3">
                    <span
                      className={
                        "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold " +
                        (done ? "bg-good text-bg" : next ? "border border-accent text-accent-strong" : "border border-line-strong text-faint")
                      }
                    >
                      {done ? <Check className="size-3" strokeWidth={3} /> : m.n}
                    </span>
                    <div className="min-w-0">
                      <div className={"text-sm font-medium " + (done || next ? "text-fg" : "text-muted")}>{m.title}</div>
                      <div className="text-xs text-faint">{m.detail}</div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}

function SpendCard({ spend, days }: { spend: Awaited<ReturnType<typeof spendSummary>>; days: { day: string; cost: number }[] }) {
  const max = Math.max(...days.map((d) => d.cost), 1e-9);
  const meter = (label: string, amount: number, cap: number | null) => {
    const pct = cap ? Math.min(100, (amount / cap) * 100) : 0;
    return (
      <div>
        <div className="text-xs text-muted">{label}</div>
        <div className="tabular mt-1 text-2xl font-semibold tracking-tight">
          {formatMoney(amount)}
          <span className="text-sm font-normal text-faint"> {cap != null ? `of ${formatMoney(cap)}` : "· no limit"}</span>
        </div>
        {cap != null && (
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken">
            <div className={pct > 85 ? "h-full bg-bad" : pct > 60 ? "h-full bg-warn" : "h-full bg-good"} style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
    );
  };
  return (
    <Card className="p-6">
      <div className="flex items-baseline justify-between">
        <h2 className="font-semibold">Spending</h2>
        <Link href="/settings" className="flex items-center gap-1 text-xs text-muted hover:text-fg">
          Limits <ArrowRight className="size-3" />
        </Link>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-6">
        {meter("Today", spend.today, spend.budgets.dailyCap)}
        {meter("This month", spend.month, spend.budgets.monthlyCap)}
      </div>
      <div className="mt-6 flex h-16 items-end gap-[3px]" aria-label="Spending per day, last 30 days">
        {days.map((d) => (
          <div
            key={d.day}
            title={`${d.day}: ${formatMoney(d.cost)}`}
            className="flex-1 rounded-t-sm bg-accent/80 transition-colors hover:bg-accent-strong"
            style={{ height: d.cost > 0 ? `${Math.max(6, (d.cost / max) * 100)}%` : "2px", opacity: d.cost > 0 ? 1 : 0.25 }}
          />
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-faint">
        <span>30 days ago</span>
        <span>Today</span>
      </div>
    </Card>
  );
}

function SetupCard() {
  return (
    <Card className="border-accent/40 bg-gradient-to-br from-accent-soft to-transparent p-6">
      <div className="flex items-start gap-4">
        <div className="rounded-lg bg-accent-soft p-2.5">
          <KeyRound className="size-5 text-accent-strong" />
        </div>
        <div className="space-y-3 text-sm">
          <h2 className="text-base font-semibold">Add your API keys to get started</h2>
          <ol className="list-decimal space-y-1.5 pl-4 text-muted">
            <li>
              Copy <code className="rounded bg-sunken px-1.5 py-0.5 font-mono text-xs text-fg">.env.example</code> to{" "}
              <code className="rounded bg-sunken px-1.5 py-0.5 font-mono text-xs text-fg">.env.local</code> in the project folder.
            </li>
            <li>Paste in a key for each provider you use. Any you leave blank are skipped.</li>
            <li>Restart the dev server, then press Refresh on the Models page.</li>
          </ol>
          <p className="text-faint">Keys stay on your machine. They&apos;re read only by the server and never sent to the browser.</p>
          <Link href="/settings" className="inline-flex items-center gap-1 font-medium text-accent-strong hover:underline">
            See which providers are set up <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </div>
    </Card>
  );
}
