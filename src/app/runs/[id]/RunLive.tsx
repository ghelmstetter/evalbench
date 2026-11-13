"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleStop, Images, Loader2, RotateCw, X } from "lucide-react";
import type { RunSpec, RunStatus } from "@/db/schema";
import { RunStatusBadge, scoreColor } from "@/components/run-ui";
import { Badge, Button, Card, LabDot } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatMoney, formatMs } from "@/lib/format";
import type { TellConfig } from "@/lib/tells";
import { AnswerText, GraderResults } from "./GraderResults";
import { AnswerImages, AttachmentStrip, Gallery, Lightbox, type GalleryEntry, type StoredImage } from "./ImageViews";

/* Rows arrive as JSON, so dates are strings. */
interface Item {
  id: string;
  suiteId: string;
  caseId: string;
  modelId: string;
  repeat: number;
  status: "pending" | "running" | "done" | "error";
  cached: boolean;
  output: string | null;
  finishReason: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  cost: number | null;
  charged: number | null;
  latencyMs: number | null;
  ttftMs: number | null;
  tokensPerSec: number | null;
  score: number | null;
  images?: StoredImage[] | null;
  error: string | null;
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
interface Run {
  id: string;
  name: string;
  status: RunStatus;
  spec: RunSpec;
  charged: number;
  itemCount: number;
  stopReason: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}
interface Detail {
  run: Run;
  items: Item[];
  scores: Score[];
}
export interface RunMeta {
  models: { id: string; name: string; lab: string }[];
  suites: { id: string; name: string; cases: { id: string; title: string; prompt: string; expected: string | null; output: "text" | "image"; attachments: string[] }[] }[];
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function RunLive({ initial, meta, demo, tellConfig }: { initial: Detail; meta: RunMeta; demo: boolean; tellConfig: TellConfig }) {
  const [showTells, setShowTells] = useState(true);
  const router = useRouter();
  const [run, setRun] = useState(initial.run);
  const [items, setItems] = useState(initial.items);
  const [scores, setScores] = useState(initial.scores);
  const [selected, setSelected] = useState<{ modelId: string; suiteId: string; caseId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [resumeCap, setResumeCap] = useState(String(initial.run.spec.budgetCap));
  const [actionError, setActionError] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const imageCases = useMemo(() => meta.suites.flatMap((s) => s.cases.filter((c) => c.output === "image").map((c) => ({ ...c, suiteId: s.id }))), [meta.suites]);

  // Live updates.
  useEffect(() => {
    const es = new EventSource(`/api/runs/${run.id}/events`);
    es.addEventListener("snapshot", (e) => {
      const d = JSON.parse((e as MessageEvent).data) as Detail;
      setRun(d.run);
      setItems(d.items);
      setScores(d.scores);
    });
    es.addEventListener("item", (e) => {
      const it = JSON.parse((e as MessageEvent).data) as Item;
      setItems((list) => list.map((x) => (x.id === it.id ? it : x)));
    });
    es.addEventListener("run", (e) => setRun(JSON.parse((e as MessageEvent).data) as Run));
    return () => es.close();
  }, [run.id]);

  // Grader details aren't in item events; refresh them when a task finishes and something shows them.
  const doneCount = items.filter((i) => i.status === "done").length;
  const showsScores = !!selected || imageCases.length > 0;
  useEffect(() => {
    if (!showsScores) return;
    fetch(`/api/runs/${run.id}`)
      .then((r) => r.json())
      .then((d: Detail) => setScores(d.scores))
      .catch(() => {});
  }, [showsScores, doneCount, run.id]);

  const live = run.status === "running" || run.status === "queued";
  const finished = items.filter((i) => i.status === "done" || i.status === "error").length;
  const errors = items.filter((i) => i.status === "error").length;
  const resumable = !live && run.status !== "completed" && items.some((i) => i.status === "pending" || i.status === "error");
  const overallScore = avg(items.filter((i) => i.score != null).map((i) => i.score!));

  const index = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const it of items) {
      const k = `${it.modelId}|${it.suiteId}|${it.caseId}`;
      m.set(k, [...(m.get(k) ?? []), it].sort((a, b) => a.repeat - b.repeat));
    }
    return m;
  }, [items]);

  const summary = useMemo(
    () =>
      meta.models
        .map((m) => {
          const its = items.filter((i) => i.modelId === m.id);
          const done = its.filter((i) => i.status === "done");
          const costs = done.map((i) => i.cost).filter((c): c is number => c != null);
          return {
            ...m,
            total: its.length,
            done: done.length,
            errors: its.filter((i) => i.status === "error").length,
            score: avg(done.filter((i) => i.score != null).map((i) => i.score!)),
            costPerTask: avg(costs),
            spent: done.reduce((s, i) => s + (i.charged ?? 0), 0),
            fullCost: costs.reduce((a, b) => a + b, 0),
            latency: avg(done.map((i) => i.latencyMs).filter((x): x is number => x != null)),
            ttft: avg(done.map((i) => i.ttftMs).filter((x): x is number => x != null)),
            tps: avg(done.map((i) => i.tokensPerSec).filter((x): x is number => x != null)),
          };
        })
        .sort((a, b) => (b.score ?? -1) - (a.score ?? -1)),
    [items, meta.models],
  );

  async function act(path: "cancel" | "resume") {
    setBusy(true);
    setActionError(null);
    const body = path === "resume" ? JSON.stringify({ budgetCap: Number(resumeCap) }) : "{}";
    const res = await fetch(`/api/runs/${run.id}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) setActionError(json.error ?? "Something went wrong.");
    setBusy(false);
    router.refresh();
  }

  // Every generated image, in gallery order (case, then model, then repeat).
  const gallery = useMemo(() => {
    const modelOf = new Map(meta.models.map((m) => [m.id, m]));
    const scoresOf = new Map<string, Score[]>();
    for (const sc of scores) scoresOf.set(sc.itemId, [...(scoresOf.get(sc.itemId) ?? []), sc]);
    const entries: GalleryEntry[] = [];
    for (const c of imageCases)
      for (const m of meta.models)
        for (const it of index.get(`${m.id}|${c.suiteId}|${c.id}`) ?? [])
          (it.images ?? []).forEach((img, n) =>
            entries.push({
              key: `${it.id}#${n}`,
              itemId: it.id,
              image: img,
              modelId: m.id,
              modelName: modelOf.get(m.id)?.name ?? m.id,
              lab: modelOf.get(m.id)?.lab ?? "other",
              suiteId: c.suiteId,
              caseId: c.id,
              caseTitle: c.title,
              prompt: c.prompt,
              repeat: it.repeat,
              score: it.score,
              cost: it.cost,
              latencyMs: it.latencyMs,
              graders: (scoresOf.get(it.id) ?? []).map((g) => ({ type: g.graderType, id: g.graderId, pass: g.pass, score: g.score, failed: !!g.details?.failed })),
            }),
          );
    return entries;
  }, [imageCases, meta.models, index, scores]);
  const galleryPending = useMemo(() => {
    const m = new Map<string, "pending" | "running" | "error">();
    for (const it of items) if (it.status !== "done") m.set(`${it.modelId}|${it.suiteId}|${it.caseId}`, it.status);
    return m;
  }, [items]);

  const capPct = Math.min(100, (run.charged / run.spec.budgetCap) * 100);
  const selectedItems = selected ? (index.get(`${selected.modelId}|${selected.suiteId}|${selected.caseId}`) ?? []) : [];
  const selectedCase = selected ? meta.suites.find((s) => s.id === selected.suiteId)?.cases.find((c) => c.id === selected.caseId) : undefined;

  return (
    <div className="animate-fade-up">
      <header className="border-b border-line px-4 pt-6 pb-5 md:px-8 md:pt-8 md:pb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <h1 className="truncate text-2xl font-semibold tracking-tight">{run.name}</h1>
              <RunStatusBadge status={run.status} />
            </div>
            <p className="mt-1 font-mono text-xs text-faint">
              {run.id} · {run.spec.repeats} repeat{run.spec.repeats > 1 ? "s" : ""}
              {run.spec.temperature != null && ` · temperature ${run.spec.temperature}`}
            </p>
          </div>
          {!demo && (
            <div className="flex items-center gap-2">
              {live && (
                <Button onClick={() => act("cancel")} disabled={busy}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <CircleStop className="size-4" />} Stop
                </Button>
              )}
              {resumable && (
                <>
                  <label className="flex items-center gap-1.5 text-xs text-muted">
                    Cap $
                    <input value={resumeCap} onChange={(e) => setResumeCap(e.target.value)} inputMode="decimal" className="tabular h-9 w-20 rounded-lg border border-line bg-sunken px-2 text-sm text-fg focus:border-accent focus:outline-none" />
                  </label>
                  <Button variant="primary" onClick={() => act("resume")} disabled={busy}>
                    {busy ? <Loader2 className="size-4 animate-spin" /> : <RotateCw className="size-4" />} Resume
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
        {run.stopReason && <p className="mt-3 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">{run.stopReason}</p>}
        {actionError && <p className="mt-3 rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{actionError}</p>}
      </header>

      <div className="space-y-6 p-4 md:p-8">
        {/* Top stats */}
        <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
          <Card className="p-5">
            <div className="text-xs font-medium text-muted">Progress</div>
            <div className="tabular mt-2 text-3xl font-semibold tracking-tight">
              {finished}
              <span className="text-lg text-faint">/{items.length}</span>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-sunken">
              <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${items.length ? (finished / items.length) * 100 : 0}%` }} />
            </div>
            {errors > 0 && <div className="mt-2 text-xs text-bad">{errors} failed</div>}
          </Card>
          <Card className="p-5">
            <div className="text-xs font-medium text-muted">Spent</div>
            <div className="tabular mt-2 text-3xl font-semibold tracking-tight">{formatMoney(run.charged)}</div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-sunken">
              <div className={cn("h-full rounded-full transition-[width] duration-500", capPct > 85 ? "bg-bad" : capPct > 60 ? "bg-warn" : "bg-good")} style={{ width: `${capPct}%` }} />
            </div>
            <div className="mt-2 text-xs text-faint">of {formatMoney(run.spec.budgetCap)} cap</div>
          </Card>
          <Card className="p-5">
            <div className="text-xs font-medium text-muted">Average score</div>
            <div className="tabular mt-2 text-3xl font-semibold tracking-tight" style={{ color: overallScore == null ? undefined : scoreColor(overallScore) }}>
              {overallScore == null ? "—" : `${Math.round(overallScore * 100)}%`}
            </div>
            <div className="mt-2 text-xs text-faint">across all graded answers</div>
          </Card>
          <Card className="p-5">
            <div className="text-xs font-medium text-muted">Cached</div>
            <div className="tabular mt-2 text-3xl font-semibold tracking-tight">{items.filter((i) => i.cached).length}</div>
            <div className="mt-2 text-xs text-faint">answers reused for free</div>
          </Card>
        </div>

        {/* Per-model summary */}
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-sunken/60 text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Model</th>
                  <th className="px-3 py-2.5 font-medium">Score</th>
                  <th className="px-3 py-2.5 text-right font-medium">Done</th>
                  <th className="px-3 py-2.5 text-right font-medium" title="Average cost of one task, whether or not it came from the cache">
                    Cost / task
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium" title="What this run paid; cached answers are free">
                    Spent
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium">Latency</th>
                  <th className="px-3 py-2.5 text-right font-medium">First token</th>
                  <th className="px-4 py-2.5 text-right font-medium">Tokens/s</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {summary.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <LabDot lab={m.lab} />
                        <span className="font-medium">{m.name}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-24 overflow-hidden rounded-full bg-sunken">
                          <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${(m.score ?? 0) * 100}%`, background: scoreColor(m.score) }} />
                        </div>
                        <span className="tabular w-9 text-xs">{m.score == null ? "—" : `${Math.round(m.score * 100)}%`}</span>
                      </div>
                    </td>
                    <td className="tabular px-3 py-2.5 text-right text-muted" title={m.total === 0 ? "This model can't do any case in these suites" : undefined}>
                      {m.total === 0 ? "skipped" : `${m.done}/${m.total}`}
                      {m.errors > 0 && <span className="text-bad"> · {m.errors}✗</span>}
                    </td>
                    <td className="tabular px-3 py-2.5 text-right">{formatMoney(m.costPerTask)}</td>
                    <td className="tabular px-3 py-2.5 text-right text-muted">{formatMoney(m.spent)}</td>
                    <td className="tabular px-3 py-2.5 text-right text-muted">{formatMs(m.latency)}</td>
                    <td className="tabular px-3 py-2.5 text-right text-muted">{formatMs(m.ttft)}</td>
                    <td className="tabular px-4 py-2.5 text-right text-muted">{m.tps == null ? "—" : Math.round(m.tps)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {imageCases.length > 0 && (
          <Card className="p-5">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="flex items-center gap-2 font-semibold">
                <Images className="size-4 text-muted" /> Gallery
              </h2>
              <span className="text-[11px] text-faint">Click an image to enlarge it and compare models side by side. Dots are the graders.</span>
            </div>
            <Gallery entries={gallery} models={meta.models} cases={imageCases} pending={galleryPending} onOpen={setLightbox} />
          </Card>
        )}

        {/* Grid */}
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold">Every task</h2>
            <Legend />
          </div>
          <div className="overflow-x-auto">
            <table className="border-separate border-spacing-1">
              <thead>
                <tr>
                  <th />
                  {meta.suites.map((s) =>
                    s.cases.map((c, i) => (
                      <th key={`${s.id}|${c.id}`} className="max-w-24 px-1 pb-1 text-left align-bottom text-[11px] font-normal text-muted" title={c.prompt}>
                        {i === 0 && meta.suites.length > 1 && <div className="font-medium text-faint">{s.name}</div>}
                        <div className="truncate">{c.title}</div>
                      </th>
                    )),
                  )}
                </tr>
              </thead>
              <tbody>
                {meta.models.map((m) => (
                  <tr key={m.id}>
                    <td className="pr-3 text-sm whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <LabDot lab={m.lab} className="size-2" />
                        {m.name}
                      </div>
                    </td>
                    {meta.suites.map((s) =>
                      s.cases.map((c) => {
                        const its = index.get(`${m.id}|${s.id}|${c.id}`) ?? [];
                        const isSel = selected?.modelId === m.id && selected.suiteId === s.id && selected.caseId === c.id;
                        if (!its.length)
                          return (
                            <td key={`${s.id}|${c.id}`}>
                              <span className="flex h-8 min-w-12 items-center justify-center rounded-md text-xs text-faint/60" title={`${m.name} can't do this case, so it was skipped`}>
                                –
                              </span>
                            </td>
                          );
                        return (
                          <td key={`${s.id}|${c.id}`}>
                            <button
                              onClick={() => setSelected(isSel ? null : { modelId: m.id, suiteId: s.id, caseId: c.id })}
                              className={cn("flex h-8 min-w-12 items-center justify-center gap-0.5 rounded-md border bg-sunken px-1.5 transition-colors", isSel ? "border-accent" : "border-transparent hover:border-line-strong")}
                              title={`${m.name} · ${c.title}`}
                            >
                              {its.map((it) => (
                                <Cell key={it.id} item={it} />
                              ))}
                            </button>
                          </td>
                        );
                      }),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {selected && selectedCase && (
          <Card className="animate-fade-up overflow-hidden">
            <div className="flex items-start justify-between gap-4 border-b border-line p-5">
              <div className="min-w-0">
                <div className="text-xs text-faint">{meta.models.find((m) => m.id === selected.modelId)?.name}</div>
                <h3 className="font-semibold">{selectedCase.title}</h3>
                <p className="mt-2 max-h-48 overflow-y-auto text-sm whitespace-pre-wrap text-muted">{selectedCase.prompt}</p>
                <AttachmentStrip paths={selectedCase.attachments ?? []} />
                {selectedCase.expected && (
                  <p className="mt-2 text-xs text-faint">
                    Expected: <span className="text-fg">{selectedCase.expected}</span>
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted select-none">
                  <input type="checkbox" checked={showTells} onChange={(e) => setShowTells(e.target.checked)} className="accent-[var(--accent)]" />
                  Highlight AI tells
                </label>
                <button onClick={() => setSelected(null)} className="text-faint hover:text-fg" aria-label="Close">
                  <X className="size-5" />
                </button>
              </div>
            </div>
            <div className="divide-y divide-line">
              {selectedItems.map((it) => (
                <div key={it.id} className="space-y-3 p-5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-medium">Answer {it.repeat + 1}</span>
                    {it.status === "done" && (
                      <Badge tone={it.score == null ? "neutral" : it.score >= 1 ? "good" : it.score > 0 ? "warn" : "bad"}>{it.score == null ? "Not graded" : `${Math.round(it.score * 100)}%`}</Badge>
                    )}
                    {it.cached && <Badge>cached</Badge>}
                    {it.status !== "done" && <Badge tone={it.status === "error" ? "bad" : "neutral"}>{it.status}</Badge>}
                    {it.finishReason === "length" && <Badge tone="warn">hit length limit</Badge>}
                    <span className="ml-auto flex flex-wrap gap-3 text-faint tabular">
                      {it.inputTokens != null && (
                        <span>
                          {it.inputTokens} in · {it.outputTokens} out{it.reasoningTokens ? ` (${it.reasoningTokens} reasoning)` : ""}
                        </span>
                      )}
                      {it.cost != null && <span>{formatMoney(it.cost)}</span>}
                      {it.latencyMs != null && <span>{formatMs(it.latencyMs)}</span>}
                    </span>
                  </div>
                  {it.error && <p className="rounded-md bg-bad-soft px-3 py-2 font-mono text-xs text-bad">{it.error}</p>}
                  {it.images?.length ? (
                    <AnswerImages images={it.images} onOpen={(n) => setLightbox(`${it.id}#${n}`)} />
                  ) : (
                    it.output != null && <AnswerText output={it.output} tellConfig={tellConfig} tellsOn={showTells} />
                  )}
                  {scores.some((s) => s.itemId === it.id) && <GraderResults scores={scores.filter((s) => s.itemId === it.id)} />}
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>
      {lightbox && gallery.some((g) => g.key === lightbox) && <Lightbox entries={gallery} openKey={lightbox} onClose={() => setLightbox(null)} onChange={setLightbox} />}
    </div>
  );
}

function Cell({ item }: { item: Item }) {
  if (item.status === "pending") return <span className="size-3 rounded-sm bg-line" />;
  if (item.status === "running") return <span className="size-3 animate-pulse rounded-sm bg-accent" />;
  if (item.status === "error") return <span className="size-3 rounded-sm border-2 border-bad" />;
  return <span className="size-3 rounded-sm" style={{ background: scoreColor(item.score) }} />;
}

function Legend() {
  const dot = (cls: string, style?: React.CSSProperties) => <span className={cn("inline-block size-2.5 rounded-sm", cls)} style={style} />;
  return (
    <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
      <span className="flex items-center gap-1">{dot("", { background: scoreColor(1) })} Passed</span>
      <span className="flex items-center gap-1">{dot("", { background: scoreColor(0.5) })} Partly</span>
      <span className="flex items-center gap-1">{dot("", { background: scoreColor(0) })} Failed</span>
      <span className="flex items-center gap-1">{dot("border-2 border-bad")} Error</span>
      <span className="flex items-center gap-1">{dot("bg-accent")} Running</span>
      <span className="flex items-center gap-1">{dot("bg-line")} Waiting</span>
      <span className="text-faint">Each square is one answer. Click a cell to read them.</span>
    </div>
  );
}
