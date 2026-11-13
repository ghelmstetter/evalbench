"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ExternalLink, Loader2, X } from "lucide-react";
import { scoreColor } from "@/components/run-ui";
import { Badge, Card, LabDot } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatMoney, formatMs } from "@/lib/format";
import type { TellConfig } from "@/lib/tells";
import type { CaseCell, ModelInfo } from "@/server/results";
import { AnswerText, GraderResults } from "@/app/runs/[id]/GraderResults";
import { AnswerImages, AttachmentStrip, imageUrl } from "@/app/runs/[id]/ImageViews";
import { CostQualityChart } from "../../ResultsCharts";
import { TrendChart, type TrendSeries } from "./TrendChart";

interface Summary {
  score: number | null;
  cases: number;
  totalCases: number;
  perfect: number;
  errors: number;
  repeats: number;
  costPerTask: number | null;
  latencyMs: number | null;
  outputTokens: number | null;
  spread: number | null;
  variety: number | null;
}
interface Row {
  model: ModelInfo;
  runId: string;
  runAt: number;
  stale: boolean;
  summary: Summary;
  byCase: Record<string, CaseCell>;
}
interface Data {
  suite: { id: string; name: string; description: string; category: string };
  cases: { id: string; title: string; prompt: string; output: string; tags: string[] }[];
  rows: Row[];
  history: TrendSeries[];
}

const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}`);

export function SuiteResultsView({ data, focusModel, initialCase, tellConfig }: { data: Data; focusModel: string | null; initialCase: string | null; tellConfig: TellConfig }) {
  const [openCase, setOpenCase] = useState<string | null>(initialCase);
  const [tag, setTag] = useState<string | null>(null);
  const tags = useMemo(() => [...new Set(data.cases.flatMap((c) => c.tags))].sort(), [data.cases]);
  const cases = tag ? data.cases.filter((c) => c.tags.includes(tag)) : data.cases;
  const anyRepeats = data.rows.some((r) => r.summary.repeats > 1);
  const anyVariety = data.rows.some((r) => r.summary.variety != null);
  // The focused model's column goes first.
  const rows = focusModel ? [...data.rows].sort((a, b) => Number(b.model.id === focusModel) - Number(a.model.id === focusModel)) : data.rows;

  return (
    <div className="animate-fade-up">
      <header className="border-b border-line px-4 pt-6 pb-5 md:px-8 md:pt-8 md:pb-6">
        <Link href="/results" className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
          <ArrowLeft className="size-3.5" /> Results
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{data.suite.name}</h1>
          <Badge>{data.suite.category}</Badge>
          <Badge>{data.cases.length} cases</Badge>
        </div>
        {data.suite.description && <p className="mt-1.5 max-w-2xl text-sm text-muted">{data.suite.description}</p>}
      </header>

      <div className="space-y-6 p-4 md:p-8">
        {/* Model summary */}
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-sunken/60 text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Model</th>
                  <th className="px-3 py-2.5 font-medium">Score</th>
                  <th className="px-3 py-2.5 text-right font-medium" title="Cases where every grader passed">
                    Perfect
                  </th>
                  {anyRepeats && (
                    <th className="px-3 py-2.5 text-right font-medium" title="Average gap between a case's best and worst repeat. Lower is more consistent.">
                      Repeat spread
                    </th>
                  )}
                  {anyVariety && (
                    <th className="px-3 py-2.5 text-right font-medium" title="How different repeated answers are from each other (0 means word for word the same). Higher suits creative work.">
                      Variety
                    </th>
                  )}
                  <th className="px-3 py-2.5 text-right font-medium">Cost / task</th>
                  <th className="px-3 py-2.5 text-right font-medium">Latency</th>
                  <th className="px-4 py-2.5 text-right font-medium">Run</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr key={r.model.id} className={cn(r.model.id === focusModel && "bg-accent-soft/40")}>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <LabDot lab={r.model.lab} />
                        <span className="font-medium whitespace-nowrap">{r.model.name}</span>
                        {r.stale && <Badge tone="warn" title="The suite has changed since this run. Re-run it to compare on the current version.">older version</Badge>}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-24 overflow-hidden rounded-full bg-sunken">
                          <div className="h-full rounded-full" style={{ width: `${(r.summary.score ?? 0) * 100}%`, background: scoreColor(r.summary.score) }} />
                        </div>
                        <span className="tabular w-7 text-xs font-semibold">{pct(r.summary.score)}</span>
                      </div>
                    </td>
                    <td className="tabular px-3 py-2.5 text-right whitespace-nowrap text-muted">
                      {r.summary.perfect}/{r.summary.cases}
                      {r.summary.cases < r.summary.totalCases && <span className="text-faint"> of {r.summary.totalCases}</span>}
                      {r.summary.errors > 0 && <span className="text-bad"> · {r.summary.errors}✗</span>}
                    </td>
                    {anyRepeats && <td className="tabular px-3 py-2.5 text-right text-muted">{r.summary.spread == null ? "—" : pct(r.summary.spread)}</td>}
                    {anyVariety && <td className="tabular px-3 py-2.5 text-right text-muted">{r.summary.variety == null ? "—" : pct(r.summary.variety)}</td>}
                    <td className="tabular px-3 py-2.5 text-right">{formatMoney(r.summary.costPerTask)}</td>
                    <td className="tabular px-3 py-2.5 text-right text-muted">{formatMs(r.summary.latencyMs)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <Link href={`/runs/${r.runId}`} className="inline-flex items-center gap-1 font-mono text-xs text-faint hover:text-fg" title={`Run on ${new Date(r.runAt).toISOString().slice(0, 10)}`}>
                        {r.runId.slice(0, 8)} <ExternalLink className="size-3" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Charts */}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <h2 className="font-semibold">Score over time</h2>
            <p className="mt-0.5 mb-2 text-xs text-faint">Each point is one run of this suite. Hover for the date and run.</p>
            {data.history.some((s) => s.points.length > 1) ? (
              <TrendChart series={data.history} />
            ) : (
              <div className="flex h-72 items-center justify-center px-6 text-center text-sm text-faint">Each model has run this suite once. Run it again (after a model update, or with a changed prompt) to see how scores move.</div>
            )}
          </Card>
          <Card className="p-5">
            <h2 className="font-semibold">Cost vs. quality</h2>
            <p className="mt-0.5 mb-2 text-xs text-faint">On this suite alone. The dashed line joins the models nothing beats for the money.</p>
            <CostQualityChart
              height="h-72"
              points={data.rows.filter((r) => r.summary.score != null && r.summary.costPerTask != null).map((r) => ({ id: r.model.id, name: r.model.name, cost: r.summary.costPerTask!, score: r.summary.score! }))}
            />
          </Card>
        </div>

        {/* Case matrix */}
        <Card className="p-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold">Every case</h2>
            <span className="text-[11px] text-faint">Click a case to read every model&apos;s answer side by side.</span>
          </div>
          {tags.length > 1 && (
            <div className="mb-3 flex flex-wrap gap-1.5">
              <button onClick={() => setTag(null)} className={cn("rounded-full border px-2.5 py-0.5 text-xs", !tag ? "border-accent/60 bg-accent-soft" : "border-line text-muted hover:border-line-strong")}>
                All
              </button>
              {tags.map((t) => (
                <button key={t} onClick={() => setTag(tag === t ? null : t)} className={cn("rounded-full border px-2.5 py-0.5 text-xs", tag === t ? "border-accent/60 bg-accent-soft" : "border-line text-muted hover:border-line-strong")}>
                  {t}
                </button>
              ))}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="border-separate border-spacing-1 text-sm">
              <thead>
                <tr>
                  <th />
                  {rows.map((r) => (
                    <th key={r.model.id} className="px-1 pb-1 text-left text-xs font-medium whitespace-nowrap text-muted">
                      <span className="flex items-center gap-1.5">
                        <LabDot lab={r.model.lab} className="size-2" />
                        {r.model.name}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {cases.map((c) => {
                  const on = openCase === c.id;
                  return (
                    <tr key={c.id} onClick={() => setOpenCase(on ? null : c.id)} className="cursor-pointer">
                      <td className={cn("max-w-64 rounded-md px-2 py-1.5 align-middle transition-colors", on ? "bg-accent-soft" : "hover:bg-hover")}>
                        <div className="truncate text-sm font-medium" title={c.prompt}>
                          {c.title}
                        </div>
                        {c.tags.length > 0 && <div className="truncate text-[11px] text-faint">{c.tags.join(" · ")}</div>}
                      </td>
                      {rows.map((r) => {
                        const cell = r.byCase[c.id];
                        return (
                          <td key={r.model.id} className="align-middle">
                            {!cell ? (
                              <span className="flex h-9 w-20 items-center justify-center text-xs text-faint/60">–</span>
                            ) : cell.thumb ? (
                              <span className="relative block h-14 w-20 overflow-hidden rounded-md bg-[#0b0b0f]" title={`${pct(cell.score)}/100`}>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={imageUrl(cell.thumb)} alt="" loading="lazy" className="h-full w-full object-cover" />
                                <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 text-[10px] font-semibold tabular" style={{ color: scoreColor(cell.score) }}>
                                  {pct(cell.score)}
                                </span>
                              </span>
                            ) : (
                              <span
                                className="flex h-9 w-20 items-center justify-center rounded-md text-xs font-semibold tabular"
                                style={{ background: `color-mix(in oklab, ${scoreColor(cell.score)} ${cell.score == null ? 0 : Math.round(18 + cell.score * 22)}%, var(--bg-sunken))` }}
                                title={`${pct(cell.score)}/100${cell.n > 1 ? ` over ${cell.n} answers` : ""}${cell.spread ? `, repeats differ by ${pct(cell.spread)}` : ""}${cell.errors ? `, ${cell.errors} errors` : ""}`}
                              >
                                {cell.errors && cell.score == null ? <span className="text-bad">error</span> : pct(cell.score)}
                                {cell.spread != null && cell.spread >= 0.2 && <span className="ml-1 text-[10px] font-normal text-warn">±</span>}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        {openCase && <CaseViewer key={openCase} suiteId={data.suite.id} caseId={openCase} rows={rows} tellConfig={tellConfig} onClose={() => setOpenCase(null)} />}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Output viewer: every model's answer to one case, side by side     */
/* ---------------------------------------------------------------- */

interface Item {
  id: string;
  modelId: string;
  repeat: number;
  status: string;
  output: string | null;
  images: { file: string; mediaType: string; width: number | null; height: number | null; bytes: number }[] | null;
  score: number | null;
  cost: number | null;
  latencyMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  finishReason: string | null;
  error: string | null;
  cached: boolean;
}
interface Score {
  id: string;
  itemId: string;
  graderId: string;
  graderType: string;
  weight: number;
  score: number;
  pass: boolean;
  details: Record<string, unknown> | null;
}
interface CaseData {
  case: { id: string; title: string; prompt: string; system: string | null; attachments: string[]; expected: string | null } | null;
  items: Item[];
  scores: Score[];
}

function CaseViewer({ suiteId, caseId, rows, tellConfig, onClose }: { suiteId: string; caseId: string; rows: Row[]; tellConfig: TellConfig; onClose: () => void }) {
  const [data, setData] = useState<CaseData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tells, setTells] = useState(true);

  useEffect(() => {
    let alive = true;
    fetch(`/api/results/case?suite=${encodeURIComponent(suiteId)}&case=${encodeURIComponent(caseId)}`)
      .then((r) => r.json())
      .then((d: CaseData) => alive && setData(d))
      .catch(() => alive && setError("Couldn't load the answers."));
    return () => {
      alive = false;
    };
  }, [suiteId, caseId]);

  return (
    <Card className="animate-fade-up overflow-hidden">
      <div className="flex items-start justify-between gap-4 border-b border-line p-5">
        <div className="min-w-0">
          <div className="text-xs text-faint">Answers side by side</div>
          <h3 className="font-semibold">{data?.case?.title ?? caseId}</h3>
          {data?.case && (
            <>
              <p className="mt-2 max-h-40 overflow-y-auto text-sm whitespace-pre-wrap text-muted">{data.case.prompt}</p>
              <AttachmentStrip paths={data.case.attachments} />
              {data.case.expected && (
                <p className="mt-2 text-xs text-faint">
                  Expected: <span className="text-fg">{data.case.expected}</span>
                </p>
              )}
            </>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted select-none">
            <input type="checkbox" checked={tells} onChange={(e) => setTells(e.target.checked)} className="accent-[var(--accent)]" />
            Highlight AI tells
          </label>
          <button onClick={onClose} className="text-faint hover:text-fg" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>
      </div>
      {error ? (
        <p className="p-5 text-sm text-bad">{error}</p>
      ) : !data ? (
        <div className="flex items-center gap-2 p-5 text-sm text-muted">
          <Loader2 className="size-4 animate-spin" /> Loading answers…
        </div>
      ) : (
        <div className="overflow-x-auto">
          <div className="flex min-w-full divide-x divide-line">
            {rows
              .filter((r) => data.items.some((i) => i.modelId === r.model.id))
              .map((r) => (
                <ModelColumn key={r.model.id} model={r.model} items={data.items.filter((i) => i.modelId === r.model.id)} scores={data.scores} tellConfig={tellConfig} tells={tells} />
              ))}
          </div>
        </div>
      )}
    </Card>
  );
}

function ModelColumn({ model, items, scores, tellConfig, tells }: { model: ModelInfo; items: Item[]; scores: Score[]; tellConfig: TellConfig; tells: boolean }) {
  // Start on the first answer that worked.
  const [rep, setRep] = useState(() => Math.max(0, items.findIndex((x) => x.status === "done")));
  const it = items[Math.min(rep, items.length - 1)];
  return (
    <div className="w-[min(26rem,85vw)] shrink-0 space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <LabDot lab={model.lab} />
        <span className="text-sm font-medium">{model.name}</span>
        {it?.status === "done" && (
          <span className="tabular text-xs font-semibold" style={{ color: scoreColor(it.score) }}>
            {pct(it.score)}
          </span>
        )}
        {it?.cached && <Badge>cached</Badge>}
        {it?.finishReason === "length" && <Badge tone="warn">hit length limit</Badge>}
      </div>
      {items.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {items.map((x, i) => (
            <button key={x.id} onClick={() => setRep(i)} className={cn("rounded-md border px-2 py-0.5 text-[11px] tabular", i === rep ? "border-accent/60 bg-accent-soft" : "border-line text-muted hover:border-line-strong")}>
              #{i + 1} <span style={{ color: scoreColor(x.score) }}>{pct(x.score)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-3 text-[11px] text-faint tabular">
        {it?.outputTokens != null && <span>{it.outputTokens} tokens out</span>}
        {it?.cost != null && <span>{formatMoney(it.cost)}</span>}
        {it?.latencyMs != null && <span>{formatMs(it.latencyMs)}</span>}
      </div>
      {it?.error && <p className="rounded-md bg-bad-soft px-3 py-2 font-mono text-xs text-bad">{it.error}</p>}
      {it?.images?.length ? <AnswerImages images={it.images} /> : it?.output != null && <AnswerText output={it.output} tellConfig={tellConfig} tellsOn={tells} />}
      {it && scores.some((s) => s.itemId === it.id) && <GraderResults scores={scores.filter((s) => s.itemId === it.id)} />}
    </div>
  );
}
