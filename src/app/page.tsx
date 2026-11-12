import Link from "next/link";
import { ArrowRight, Check, KeyRound } from "lucide-react";
import { Card, LabDot, PageHeader, Stat } from "@/components/ui";
import { getLab } from "@/lib/labs";
import { PROVIDERS } from "@/lib/providers";
import { DEMO_MODE, providerSetups } from "@/server/env";
import { listModels } from "@/server/models";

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
const DONE = 1;

export default async function Dashboard() {
  const [models, setups] = await Promise.all([listModels(), Promise.resolve(providerSetups())]);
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

      <div className="space-y-6 p-8">
        {!DEMO_MODE && connected.length === 0 && <SetupCard />}

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Stat label="Providers with keys" value={`${connected.length}`} hint={`of ${PROVIDERS.filter((p) => p.host !== "local").length} cloud providers`} />
          <Stat label="Models you can run" value={runnable.length} hint={`${models.length} in the catalog`} />
          <Stat label="Labs covered" value={byLab.size} hint="by who made the model" />
          <Stat label="Image generators" value={imageModels.length} hint="models that output images" />
        </div>

        <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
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
