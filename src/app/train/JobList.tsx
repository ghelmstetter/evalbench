"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, CircleStop, Loader2 } from "lucide-react";
import { Badge, Card } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatMoney, timeAgo } from "@/lib/format";

export interface Job {
  id: string;
  datasetId: string;
  baseModelId: string;
  method: string;
  target: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  progress: number | null;
  statusDetail: string | null;
  estimatedCost: number | null;
  actualCost: number | null;
  costCap: number | null;
  timeLimitMin: number | null;
  resultModelId: string | null;
  error: string | null;
  log: { at: number; text: string }[] | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

const TONE: Record<Job["status"], "neutral" | "accent" | "good" | "warn" | "bad"> = { queued: "neutral", running: "accent", succeeded: "good", failed: "bad", cancelled: "warn" };
const LABEL: Record<Job["status"], string> = { queued: "Queued", running: "Training", succeeded: "Done", failed: "Failed", cancelled: "Stopped" };
const TARGET: Record<string, string> = { mock: "Mock", openai: "OpenAI", together: "Together", eluk2: "eluk2", cloud: "Cloud GPU" };
const METHOD: Record<string, string> = { sft: "fine-tune", dpo: "preference", "distill-output": "distill (answers)", "distill-logits": "distill (logits)" };

/** Jobs, refreshed every few seconds while any are running. */
export function JobList({ initial, datasetId, datasetNames, demo, onChange }: { initial: Job[]; datasetId?: string; datasetNames?: Record<string, string>; demo: boolean; onChange?: (jobs: Job[]) => void }) {
  const [jobs, setJobs] = useState(initial);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const live = jobs.some((j) => j.status === "queued" || j.status === "running");

  useEffect(() => {
    if (!live) return;
    const t = setInterval(async () => {
      const r = await fetch(`/api/training/jobs${datasetId ? `?dataset=${datasetId}` : ""}`);
      const d = (await r.json()) as { jobs: Job[] };
      setJobs(d.jobs);
      onChange?.(d.jobs);
    }, 2500);
    return () => clearInterval(t);
  }, [live, datasetId, onChange]);

  const cancel = async (id: string) => {
    setBusy(id);
    await fetch(`/api/training/jobs/${id}/cancel`, { method: "POST" });
    const d = (await (await fetch(`/api/training/jobs${datasetId ? `?dataset=${datasetId}` : ""}`)).json()) as { jobs: Job[] };
    setJobs(d.jobs);
    onChange?.(d.jobs);
    setBusy(null);
  };

  if (!jobs.length) return <p className="text-sm text-faint">No training jobs yet.</p>;
  return (
    <div className="space-y-2">
      {jobs.map((j) => {
        const active = j.status === "queued" || j.status === "running";
        const isOpen = open === j.id;
        return (
          <Card key={j.id} className="overflow-hidden">
            <button onClick={() => setOpen(isOpen ? null : j.id)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-hover/50">
              <Badge tone={TONE[j.status]}>
                {active && <Loader2 className="size-3 animate-spin" />}
                {LABEL[j.status]}
              </Badge>
              <span className="min-w-0 truncate text-sm font-medium">{j.baseModelId}</span>
              <span className="text-xs text-faint">
                {METHOD[j.method] ?? j.method} · {TARGET[j.target] ?? j.target}
                {datasetNames && !datasetId && ` · ${datasetNames[j.datasetId] ?? "dataset"}`}
              </span>
              <span className="tabular ml-auto text-xs text-muted">
                {j.actualCost ? formatMoney(j.actualCost) : j.estimatedCost ? `≈${formatMoney(j.estimatedCost)}` : "free"} · {timeAgo(new Date(j.createdAt).getTime())}
              </span>
              <ChevronDown className={cn("size-4 text-faint transition-transform", isOpen && "rotate-180")} />
              {active && (
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-sunken">
                  <div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${Math.max(3, (j.progress ?? 0) * 100)}%` }} />
                </div>
              )}
              {(j.statusDetail || j.error) && <span className={cn("w-full text-xs", j.error ? "text-bad" : "text-muted")}>{j.error ?? j.statusDetail}</span>}
            </button>
            {isOpen && (
              <div className="space-y-3 border-t border-line p-4 text-xs">
                <div className="flex flex-wrap gap-x-6 gap-y-1 text-muted">
                  <span>Job {j.id}</span>
                  {j.costCap != null && <span>Cap {formatMoney(j.costCap)}</span>}
                  {j.timeLimitMin != null && <span>Time limit {j.timeLimitMin} min</span>}
                  {j.resultModelId && (
                    <Link href={`/models?q=${encodeURIComponent(j.resultModelId)}`} className="text-accent hover:underline">
                      Model: {j.resultModelId}
                    </Link>
                  )}
                </div>
                {j.log?.length ? (
                  <pre className="max-h-48 overflow-auto rounded-md bg-sunken p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted">
                    {j.log.map((l) => `${new Date(l.at).toISOString().slice(11, 19)}  ${l.text}`).join("\n")}
                  </pre>
                ) : null}
                {active && !demo && (
                  <button onClick={() => cancel(j.id)} disabled={busy === j.id} className="inline-flex items-center gap-1.5 rounded-md border border-bad/50 px-2.5 py-1 text-bad hover:bg-bad-soft">
                    {busy === j.id ? <Loader2 className="size-3.5 animate-spin" /> : <CircleStop className="size-3.5" />} Stop and cancel at the provider
                  </button>
                )}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
