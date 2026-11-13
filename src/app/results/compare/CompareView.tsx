"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowLeftRight, GitCompareArrows } from "lucide-react";
import { Card, LabDot } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatMoney, formatMs } from "@/lib/format";
import type { ModelInfo } from "@/server/results";

interface Side {
  score: number | null;
  costPerTask: number | null;
  latencyMs: number | null;
  runId: string;
}
interface SuiteCompare {
  id: string;
  name: string;
  a: Side;
  b: Side;
  wins: { a: number; b: number; tie: number };
  cases: { id: string; title: string; a: number | null; b: number | null; winner: "a" | "b" | "tie" | null }[];
}
interface Result {
  a: ModelInfo;
  b: ModelInfo;
  suites: SuiteCompare[];
  margin: number;
}

const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}`);

export function CompareView({ models, a, b, result }: { models: ModelInfo[]; a: string | null; b: string | null; result: Result | null }) {
  const router = useRouter();
  const go = (na: string | null, nb: string | null) => {
    const q = new URLSearchParams();
    if (na) q.set("a", na);
    if (nb) q.set("b", nb);
    router.push(`/results/compare?${q}`);
  };
  // Fixed, contrasting colors for the two sides (lab colors can clash or match).
  const colorA = "var(--accent)";
  const colorB = "#2bb3a3";
  const total = result?.suites.reduce((t, s) => ({ a: t.a + s.wins.a, b: t.b + s.wins.b, tie: t.tie + s.wins.tie }), { a: 0, b: 0, tie: 0 });

  return (
    <div className="animate-fade-up">
      <header className="border-b border-line px-4 pt-6 pb-5 md:px-8 md:pt-8 md:pb-6">
        <Link href="/results" className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
          <ArrowLeft className="size-3.5" /> Results
        </Link>
        <h1 className="mt-2 flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <GitCompareArrows className="size-6 text-muted" /> Head to head
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm text-muted">Two models, case by case, on every suite both have run. A case counts as a tie when their scores are within 5 points.</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <ModelSelect models={models} value={a} other={b} onChange={(v) => go(v, b)} />
          <button onClick={() => go(b, a)} disabled={!a || !b} className="rounded-lg border border-line p-2 text-muted hover:border-line-strong hover:text-fg disabled:opacity-40" aria-label="Swap models">
            <ArrowLeftRight className="size-4" />
          </button>
          <ModelSelect models={models} value={b} other={a} onChange={(v) => go(a, v)} />
        </div>
      </header>

      <div className="space-y-6 p-4 md:p-8">
        {!result ? (
          <Card className="p-8 text-center text-sm text-muted">Pick two models that have results.</Card>
        ) : result.suites.length === 0 ? (
          <Card className="p-8 text-center text-sm text-muted">
            {result.a.name} and {result.b.name} haven&apos;t run any of the same suites yet. Start a run with both.
          </Card>
        ) : (
          <>
            {/* Overall record */}
            <Card className="p-5">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <Side model={result.a} color={colorA} wins={total!.a} />
                <div className="text-center text-xs text-muted">
                  <div className="tabular text-2xl font-semibold text-fg">{total!.tie}</div>
                  ties
                </div>
                <Side model={result.b} color={colorB} wins={total!.b} right />
              </div>
              <WinBar a={total!.a} tie={total!.tie} b={total!.b} colorA={colorA} colorB={colorB} className="mt-4 h-3" />
            </Card>

            {result.suites.map((s) => (
              <Card key={s.id} className="overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
                  <Link href={`/results/suite/${s.id}`} className="font-semibold hover:underline">
                    {s.name}
                  </Link>
                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <Metric label="Score" a={pct(s.a.score)} b={pct(s.b.score)} better={cmp(s.a.score, s.b.score, 1)} colorA={colorA} colorB={colorB} />
                    <Metric label="Cost / task" a={formatMoney(s.a.costPerTask)} b={formatMoney(s.b.costPerTask)} better={cmp(s.a.costPerTask, s.b.costPerTask, -1)} colorA={colorA} colorB={colorB} />
                    <Metric label="Latency" a={formatMs(s.a.latencyMs)} b={formatMs(s.b.latencyMs)} better={cmp(s.a.latencyMs, s.b.latencyMs, -1)} colorA={colorA} colorB={colorB} />
                  </div>
                </div>
                <div className="px-5 pt-3">
                  <WinBar a={s.wins.a} tie={s.wins.tie} b={s.wins.b} colorA={colorA} colorB={colorB} className="h-2" />
                  <div className="mt-1 flex justify-between text-[11px] text-faint tabular">
                    <span>{s.wins.a} won</span>
                    <span>{s.wins.tie} tied</span>
                    <span>{s.wins.b} won</span>
                  </div>
                </div>
                <ul className="divide-y divide-line px-2 py-2">
                  {s.cases.map((c) => (
                    <li key={c.id}>
                      <Link href={`/results/suite/${s.id}?case=${encodeURIComponent(c.id)}`} className="grid grid-cols-[1fr_auto_5rem_auto] items-center gap-3 rounded-md px-3 py-1.5 text-sm hover:bg-hover">
                        <span className="truncate">{c.title}</span>
                        <ScorePill value={c.a} win={c.winner === "a"} color={colorA} />
                        <GapBar a={c.a} b={c.b} colorA={colorA} colorB={colorB} />
                        <ScorePill value={c.b} win={c.winner === "b"} color={colorB} />
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

/** Which side is better: "a", "b" or null. `dir` 1 means higher is better. */
function cmp(x: number | null, y: number | null, dir: 1 | -1): "a" | "b" | null {
  if (x == null || y == null || x === y) return null;
  return (x - y) * dir > 0 ? "a" : "b";
}

function ModelSelect({ models, value, other, onChange }: { models: ModelInfo[]; value: string | null; other: string | null; onChange: (v: string) => void }) {
  return (
    <select value={value ?? ""} onChange={(e) => onChange(e.target.value)} className="h-9 min-w-48 rounded-lg border border-line bg-sunken px-2 text-sm focus:border-accent focus:outline-none">
      <option value="" disabled>
        Pick a model…
      </option>
      {models.map((m) => (
        <option key={m.id} value={m.id} disabled={m.id === other}>
          {m.name}
        </option>
      ))}
    </select>
  );
}

function Side({ model, color, wins, right }: { model: ModelInfo; color: string; wins: number; right?: boolean }) {
  return (
    <div className={cn(right && "text-right")}>
      <div className={cn("flex items-center gap-2 text-sm font-medium", right && "justify-end")}>
        <LabDot lab={model.lab} /> {model.name}
      </div>
      <div className="tabular mt-1 text-3xl font-semibold" style={{ color }}>
        {wins}
        <span className="ml-1.5 text-sm font-normal text-muted">case{wins === 1 ? "" : "s"} won</span>
      </div>
    </div>
  );
}

function WinBar({ a, tie, b, colorA, colorB, className }: { a: number; tie: number; b: number; colorA: string; colorB: string; className?: string }) {
  const t = a + tie + b || 1;
  return (
    <div className={cn("flex overflow-hidden rounded-full bg-sunken", className)}>
      <div style={{ width: `${(a / t) * 100}%`, background: colorA }} />
      <div style={{ width: `${(tie / t) * 100}%` }} className="bg-line-strong" />
      <div style={{ width: `${(b / t) * 100}%`, background: colorB }} />
    </div>
  );
}

function Metric({ label, a, b, better, colorA, colorB }: { label: string; a: string; b: string; better: "a" | "b" | null; colorA: string; colorB: string }) {
  return (
    <span className="flex items-center gap-1.5 tabular">
      <span className="text-faint">{label}</span>
      <span className={cn(better === "a" && "font-semibold")} style={better === "a" ? { color: colorA } : undefined}>
        {a}
      </span>
      <span className="text-faint">vs</span>
      <span className={cn(better === "b" && "font-semibold")} style={better === "b" ? { color: colorB } : undefined}>
        {b}
      </span>
    </span>
  );
}

function ScorePill({ value, win, color }: { value: number | null; win: boolean; color: string }) {
  return (
    <span className={cn("tabular w-9 rounded px-1 text-center text-xs", win ? "font-semibold" : "text-muted")} style={win ? { color, background: `color-mix(in oklab, ${color} 16%, transparent)` } : undefined}>
      {pct(value)}
    </span>
  );
}

/** A centered bar that leans toward whichever model scored higher. */
function GapBar({ a, b, colorA, colorB }: { a: number | null; b: number | null; colorA: string; colorB: string }) {
  if (a == null || b == null) return <span className="h-1.5 w-20" />;
  const d = a - b;
  return (
    <span className="relative h-1.5 w-20 rounded-full bg-sunken">
      <span className="absolute inset-y-0 left-1/2 w-px bg-line-strong" />
      <span className="absolute inset-y-0 rounded-full" style={d >= 0 ? { right: "50%", width: `${Math.min(50, d * 50)}%`, background: colorA } : { left: "50%", width: `${Math.min(50, -d * 50)}%`, background: colorB }} />
    </span>
  );
}
