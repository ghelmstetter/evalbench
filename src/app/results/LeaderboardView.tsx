"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Check, GitCompareArrows, ImageIcon, Trophy, Type } from "lucide-react";
import { scoreColor } from "@/components/run-ui";
import { Badge, Card, LabDot, Stat } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatMoney, formatMs } from "@/lib/format";
import type { CellResult, ModelInfo, SuiteInfo } from "@/server/results";
import { SERIES } from "@/components/charts/EChart";
import { CostQualityChart, DistributionChart, ProfileChart } from "./ResultsCharts";

interface Data {
  suites: SuiteInfo[];
  models: ModelInfo[];
  cells: CellResult[];
  totals: { answers: number; spent: number };
}

type SortKey = "overall" | "cost" | "latency" | "name" | `suite:${string}`;
const FAMILIES = [
  { id: "all", label: "All" },
  { id: "frontier", label: "Closed" },
  { id: "open-weight", label: "Open-weight" },
  { id: "local", label: "Local" },
  { id: "fine-tuned", label: "Fine-tuned" },
];

const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}`);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function LeaderboardView({ data }: { data: Data }) {
  const hasReal = data.models.some((m) => m.providerId !== "mock");
  // Image models and text models are different populations, so each gets its own board.
  const kindOf = (s: SuiteInfo) => (s.category === "image" ? "image" : "text");
  const kinds = (["text", "image"] as const).filter((k) => data.suites.some((s) => kindOf(s) === k));
  const [kind, setKind] = useState<"text" | "image">(kinds[0] ?? "text");
  const [suiteIds, setSuiteIds] = useState<string[]>(() => data.suites.filter((s) => s.current).map((s) => s.id));
  const [family, setFamily] = useState("all");
  const [showMock, setShowMock] = useState(!hasReal);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "overall", dir: -1 });
  // Up to three picked models. Each keeps its color slot until unpicked, so colors follow the model.
  const [picked, setPicked] = useState<{ id: string; slot: number }[]>([]);
  const pickedIds = picked.map((p) => p.id);

  const cell = useMemo(() => new Map(data.cells.map((c) => [`${c.modelId}|${c.suiteId}`, c])), [data.cells]);
  const kindSuites = data.suites.filter((s) => kindOf(s) === kind);
  const shownSuites = kindSuites.filter((s) => suiteIds.includes(s.id));

  const rows = (() => {
    const list = data.models
      .filter((m) => (showMock || m.providerId !== "mock") && (family === "all" || m.family === family))
      .map((m) => {
        const cs = shownSuites.map((s) => cell.get(`${m.id}|${s.id}`)).filter((c): c is CellResult => !!c);
        return {
          model: m,
          cells: cs,
          overall: mean(cs.map((c) => c.score).filter((x): x is number => x != null)),
          coverage: cs.length,
          cost: mean(cs.map((c) => c.costPerTask).filter((x): x is number => x != null)),
          latency: mean(cs.map((c) => c.latencyMs).filter((x): x is number => x != null)),
        };
      })
      .filter((r) => r.coverage > 0);
    const val = (r: (typeof list)[number]): number | string | null => {
      if (sort.key === "overall") return r.overall;
      if (sort.key === "cost") return r.cost;
      if (sort.key === "latency") return r.latency;
      if (sort.key === "name") return r.model.name.toLowerCase();
      return cell.get(`${r.model.id}|${sort.key.slice(6)}`)?.score ?? null;
    };
    return list.sort((a, b) => {
      // Ranking by overall: models that ran every picked suite come first, so one lucky suite can't top the table.
      const full = (r: typeof a) => (r.coverage === shownSuites.length ? 1 : 0);
      if (sort.key === "overall" && full(a) !== full(b)) return full(b) - full(a);
      const va = val(a);
      const vb = val(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir;
    });
  })();

  // Top score and best value compare models that ran every picked suite, when there are any.
  const fullRows = rows.filter((r) => r.coverage === shownSuites.length && r.overall != null);
  const comparable = fullRows.length ? fullRows : rows.filter((r) => r.overall != null);
  const allFull = fullRows.length > 0;
  const best = [...comparable].sort((a, b) => b.overall! - a.overall!)[0];
  const cheapestGood = comparable.filter((r) => r.overall! >= best.overall! * 0.9 && r.cost != null).sort((a, b) => a.cost! - b.cost!)[0];

  const toggleSort = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "name" || key === "cost" || key === "latency" ? 1 : -1 }));
  const togglePick = (id: string) =>
    setPicked((p) => {
      if (p.some((x) => x.id === id)) return p.filter((x) => x.id !== id);
      const kept = p.length >= 3 ? p.slice(1) : p;
      const free = [0, 1, 2].find((n) => !kept.some((x) => x.slot === n))!;
      return [...kept, { id, slot: free }];
    });

  // Chart data. The profile shows the picked models, or the top three.
  const profile = (picked.length ? picked.map((p) => ({ row: rows.find((r) => r.model.id === p.id), slot: p.slot })) : comparable.slice(0, 3).map((row, slot) => ({ row, slot })))
    .filter((x): x is { row: (typeof rows)[number]; slot: number } => !!x.row)
    .map(({ row, slot }) => ({ id: row.model.id, name: row.model.name, slot, scores: shownSuites.map((s) => cell.get(`${row.model.id}|${s.id}`)?.score ?? null) }));
  const costPoints = rows
    .filter((r) => r.overall != null && r.cost != null)
    .map((r) => ({ id: r.model.id, name: r.model.name, cost: r.cost!, score: r.overall!, note: r.coverage < shownSuites.length ? `Ran ${r.coverage} of ${shownSuites.length} suites` : undefined }));
  const distribution = rows.slice(0, 12).map((r) => ({ id: r.model.id, name: r.model.name, scores: r.cells.flatMap((c) => c.caseScores ?? []) }));

  if (!data.cells.length)
    return (
      <div className="p-4 md:p-8">
        <Card className="p-8 text-center">
          <Trophy className="mx-auto size-8 text-faint" />
          <p className="mt-3 font-medium">No results yet</p>
          <p className="mt-1 text-sm text-muted">
            Finish a run and its scores show up here.{" "}
            <Link href="/run" className="text-accent hover:underline">
              Start one
            </Link>
            .
          </p>
        </Card>
      </div>
    );

  return (
    <div className="space-y-6 p-4 md:p-8">
      <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
        <Stat label="Models tested" value={rows.length} hint={kinds.length > 1 ? (kind === "image" ? "image models" : "text models") : undefined} />
        <Stat label="Answers graded" value={data.totals.answers.toLocaleString()} />
        <Stat label="Top score" value={best ? pct(best.overall) : "—"} hint={best ? `${best.model.name}${allFull ? "" : `, on ${best.coverage} of ${shownSuites.length} suites`}` : undefined} />
        <Stat label="Best value" value={cheapestGood ? formatMoney(cheapestGood.cost) : "—"} hint={cheapestGood ? `${cheapestGood.model.name}, within 10% of the top, per task` : undefined} />
      </div>

      {kinds.length > 1 && (
        <div className="inline-flex rounded-lg border border-line bg-sunken p-1">
          {kinds.map((k) => {
            const Icon = k === "image" ? ImageIcon : Type;
            return (
              <button
                key={k}
                onClick={() => {
                  setKind(k);
                  setPicked([]);
                }}
                className={cn("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors", kind === k ? "bg-raised font-medium text-fg shadow-sm" : "text-muted hover:text-fg")}
              >
                <Icon className="size-4" /> {k === "image" ? "Image models" : "Text models"}
              </button>
            );
          })}
        </div>
      )}

      {/* Filters */}
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 text-xs font-medium text-muted">Suites</span>
          {kindSuites.map((s) => {
            const on = suiteIds.includes(s.id);
            return (
              <button
                key={s.id}
                onClick={() => setSuiteIds((l) => (on ? l.filter((x) => x !== s.id) : [...l, s.id]))}
                className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors", on ? "border-accent/60 bg-accent-soft text-fg" : "border-line text-muted hover:border-line-strong")}
                title={s.current ? undefined : "This suite file no longer exists"}
              >
                {on && <Check className="size-3" strokeWidth={3} />}
                {s.name}
                {!s.current && <span className="text-faint">(removed)</span>}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 text-xs font-medium text-muted">Models</span>
          {FAMILIES.map((f) => (
            <button key={f.id} onClick={() => setFamily(f.id)} className={cn("rounded-full border px-2.5 py-1 text-xs transition-colors", family === f.id ? "border-accent/60 bg-accent-soft text-fg" : "border-line text-muted hover:border-line-strong")}>
              {f.label}
            </button>
          ))}
          <label className="ml-2 flex cursor-pointer items-center gap-1.5 text-xs text-muted select-none">
            <input type="checkbox" checked={showMock} onChange={(e) => setShowMock(e.target.checked)} className="accent-[var(--accent)]" />
            Show mock models
          </label>
        </div>
      </Card>

      {/* Charts */}
      {rows.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <ChartTitle title="Cost vs. quality" detail="Higher and further left is better. The dashed line joins the models nothing beats for the money." />
            {costPoints.length ? <CostQualityChart points={costPoints} /> : <EmptyChart text="No costs recorded yet." />}
          </Card>
          <Card className="p-5">
            <ChartTitle
              title={shownSuites.length >= 3 ? "Strengths by suite" : "Scores by suite"}
              detail={picked.length ? "The models you ticked. Untick to go back to the top three." : "The top three. Tick up to three models in the table to choose."}
            />
            {profile.length && shownSuites.length ? <ProfileChart models={profile} suites={shownSuites} /> : <EmptyChart text="Pick at least one suite." />}
          </Card>
          <Card className="p-5 lg:col-span-2">
            <ChartTitle title="How consistent each model is" detail="Every case's score as a dot; the box spans the middle half, with the median marked. A narrow box means the model does about as well on every case." />
            <DistributionChart models={distribution} />
          </Card>
        </div>
      )}

      {/* Table */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <span className="text-xs text-faint">Scores are out of 100. Tick models to chart them; tick two to compare them case by case.</span>
          {picked.length === 2 ? (
            <Link href={`/results/compare?a=${encodeURIComponent(pickedIds[0])}&b=${encodeURIComponent(pickedIds[1])}`} className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-strong">
              <GitCompareArrows className="size-3.5" /> Compare
            </Link>
          ) : (
            <span className="text-xs text-faint">{picked.length === 3 ? "Pick exactly two to compare" : `${picked.length}/2 picked to compare`}</span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-line bg-sunken/60 text-left text-xs text-muted">
              <tr>
                <th className="w-10 px-3 py-2.5" />
                <th className="px-2 py-2.5 font-medium">
                  <SortButton label="Model" k="name" sort={sort} onSort={toggleSort} />
                </th>
                <th className="px-3 py-2.5 font-medium">
                  <SortButton label="Overall" k="overall" sort={sort} onSort={toggleSort} />
                </th>
                {shownSuites.map((s) => (
                  <th key={s.id} className="px-1.5 py-2.5 text-center font-medium">
                    <div className="flex flex-col items-center gap-0.5">
                      <Link href={`/results/suite/${s.id}`} className="max-w-24 truncate hover:text-fg hover:underline" title={`${s.name}: open the answers`}>
                        {s.name}
                      </Link>
                      <SortButton label="" k={`suite:${s.id}`} sort={sort} onSort={toggleSort} />
                    </div>
                  </th>
                ))}
                <th className="px-3 py-2.5 text-right font-medium">
                  <SortButton label="Cost / task" k="cost" sort={sort} onSort={toggleSort} />
                </th>
                <th className="px-4 py-2.5 text-right font-medium">
                  <SortButton label="Latency" k="latency" sort={sort} onSort={toggleSort} />
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r, i) => {
                const partial = r.coverage < shownSuites.length;
                const pick = picked.find((p) => p.id === r.model.id);
                const on = !!pick;
                return (
                  <tr key={r.model.id} className={cn("transition-colors", on ? "bg-accent-soft/50" : "hover:bg-hover/50")}>
                    <td className="px-3 py-2">
                      <button
                        onClick={() => togglePick(r.model.id)}
                        className={cn("flex size-4 items-center justify-center rounded border", !on && "border-line-strong")}
                        style={pick ? { background: SERIES[pick.slot], borderColor: SERIES[pick.slot], color: "#fff" } : undefined}
                        aria-label={`Pick ${r.model.name} for the charts and comparison`}
                      >
                        {on && <Check className="size-3" strokeWidth={3} />}
                      </button>
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex items-center gap-2">
                        <span className="tabular w-5 text-right text-xs text-faint">{sort.key === "overall" && sort.dir === -1 ? i + 1 : ""}</span>
                        <LabDot lab={r.model.lab} />
                        <span className="font-medium whitespace-nowrap">{r.model.name}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2" title={partial ? `Only ran ${r.coverage} of the ${shownSuites.length} picked suites, so this isn't directly comparable` : undefined}>
                        <div className="h-2 w-24 overflow-hidden rounded-full bg-sunken">
                          <div className="h-full rounded-full" style={{ width: `${(r.overall ?? 0) * 100}%`, background: scoreColor(r.overall) }} />
                        </div>
                        <span className="tabular w-8 text-xs font-semibold">
                          {pct(r.overall)}
                          {partial && <span className="text-warn">*</span>}
                        </span>
                      </div>
                    </td>
                    {shownSuites.map((s) => {
                      const c = cell.get(`${r.model.id}|${s.id}`);
                      return (
                        <td key={s.id} className="px-1.5 py-1.5 text-center">
                          {c ? (
                            <Link
                              href={`/results/suite/${s.id}?model=${encodeURIComponent(r.model.id)}`}
                              className="relative mx-auto flex h-8 w-14 items-center justify-center rounded-md text-xs font-semibold tabular transition-transform hover:scale-105"
                              style={{ background: heat(c.score), color: c.score == null ? "var(--fg-faint)" : "var(--fg)" }}
                              title={cellTitle(c, s)}
                            >
                              {pct(c.score)}
                              {c.stale && <span className="absolute -top-1 -right-1 size-2 rounded-full bg-warn ring-2 ring-raised" />}
                            </Link>
                          ) : (
                            <span className="text-xs text-faint/60">–</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="tabular px-3 py-2 text-right">{formatMoney(r.cost)}</td>
                    <td className="tabular px-4 py-2 text-right text-muted">{formatMs(r.latency)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line px-4 py-2.5 text-[11px] text-faint">
          <span>
            <span className="text-warn">*</span> didn&apos;t run every picked suite, so it ranks after models that did
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-full bg-warn" /> the suite changed since this run
          </span>
          <span>Cost per task counts cached answers at their original price.</span>
        </div>
      </Card>

      {rows.length === 0 && <p className="text-sm text-muted">No models match these filters.</p>}
      {!hasReal && (
        <p className="text-xs text-faint">
          <Badge>mock</Badge> Only mock models have results so far. Add API keys in <code>.env.local</code> to test real ones.
        </p>
      )}
    </div>
  );
}

function SortButton({ label, k, sort, onSort }: { label: string; k: SortKey; sort: { key: SortKey; dir: 1 | -1 }; onSort: (k: SortKey) => void }) {
  const on = sort.key === k;
  const Icon = on && sort.dir === 1 ? ArrowUp : ArrowDown;
  return (
    <button onClick={() => onSort(k)} className={cn("inline-flex items-center gap-1 hover:text-fg", on && "text-fg")} aria-label={`Sort by ${label || "this suite"}`}>
      {label}
      <Icon className={cn("size-3", !on && "opacity-30")} />
    </button>
  );
}

/** Cell background: a tint of the score color, stronger for better scores. */
function heat(score: number | null): string {
  if (score == null) return "var(--bg-sunken)";
  return `color-mix(in oklab, ${scoreColor(score)} ${Math.round(18 + score * 22)}%, var(--bg-sunken))`;
}

function cellTitle(c: CellResult, s: SuiteInfo) {
  const lines = [
    `${s.name}: ${pct(c.score)}/100`,
    `${c.cases} of ${c.totalCases} cases graded, ${c.perfect} perfect${c.errors ? `, ${c.errors} errors` : ""}`,
    `${c.repeats} repeat${c.repeats > 1 ? "s" : ""}${c.spread != null ? ` · repeats differ by ${pct(c.spread)} points on average` : ""}`,
    `Cost per task ${formatMoney(c.costPerTask)} · ${formatMs(c.latencyMs)}`,
    `Run on ${new Date(c.runAt).toISOString().slice(0, 10)}`,
  ];
  if (c.stale) lines.push("The suite has changed since this run.");
  return lines.join("\n");
}

function ChartTitle({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="mb-2">
      <h2 className="font-semibold">{title}</h2>
      <p className="mt-0.5 text-xs text-faint">{detail}</p>
    </div>
  );
}

function EmptyChart({ text }: { text: string }) {
  return <div className="flex h-72 items-center justify-center text-sm text-faint">{text}</div>;
}
