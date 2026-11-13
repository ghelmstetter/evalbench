"use client";

import { Cloud, Cpu, Laptop, Server, Zap } from "lucide-react";
import { Badge, Card } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/format";
import { JobList, type Job } from "../train/JobList";

interface Target {
  id: string;
  name: string;
  kind: "managed" | "worker" | "mock";
  blurb: string;
  available: boolean;
  reason: string | null;
  pricing: "per-token" | "per-hour" | "free";
}

const SETUP: Record<string, string[]> = {
  openai: ["Add OPENAI_API_KEY to .env.local and restart Evalbench."],
  together: ["Add TOGETHER_API_KEY to .env.local and restart Evalbench."],
  home: [
    "On the GPU machine, install the NVIDIA driver and Docker with GPU support (on Windows, Docker Desktop with WSL 2). See worker/README.md.",
    "Run the worker: docker run --gpus all -p 8800:8800 -e WORKER_TOKEN=… -v evalbench-runs:/runs evalbench-worker",
    "Where Evalbench runs, set EVALBENCH_WORKER_URL=http://<that machine>:8800 and EVALBENCH_WORKER_TOKEN in .env.local.",
  ],
  cloud: ["Deploy the worker to Modal with worker/modal_app.py (or run the Docker image on RunPod).", "Set EVALBENCH_CLOUD_WORKER_URL, EVALBENCH_CLOUD_WORKER_TOKEN and EVALBENCH_CLOUD_GPU_HOURLY in .env.local."],
};

const ICON: Record<string, typeof Cpu> = { mock: Zap, openai: Server, together: Server, home: Laptop, cloud: Cloud };

export function ComputeView({ targets, jobs, datasetNames, demo }: { targets: Target[]; jobs: Job[]; datasetNames: Record<string, string>; demo: boolean }) {
  const billing = jobs.filter((j) => (j.status === "running" || j.status === "queued") && j.target !== "mock" && j.target !== "home");
  return (
    <div className="space-y-6 p-4 md:p-8">
      <Card className={cn("flex flex-wrap items-center gap-4 p-5", billing.length && "border-warn/50")}>
        <div className={cn("flex size-10 items-center justify-center rounded-xl", billing.length ? "bg-warn-soft text-warn" : "bg-good-soft text-good")}>
          <Cpu className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{billing.length ? `${billing.length} job${billing.length > 1 ? "s" : ""} billing now` : "Nothing is billing"}</div>
          <p className="text-xs text-muted">
            {billing.length
              ? billing.map((j) => `${j.baseModelId} on ${j.target}: ${formatMoney(j.actualCost ?? 0)} so far, cap ${formatMoney(j.costCap ?? 0)}`).join(" · ")
              : "No paid training is running. Cloud workers shut down on their own a few minutes after the last job."}
          </p>
        </div>
      </Card>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {targets.map((t) => {
          const Icon = ICON[t.id] ?? Cpu;
          return (
            <Card key={t.id} className="p-4">
              <div className="flex items-center gap-2">
                <Icon className="size-4 text-muted" />
                <span className="font-medium">{t.name}</span>
                <Badge tone={t.available ? "good" : "neutral"} className="ml-auto">
                  {t.available ? "Ready" : "Not set up"}
                </Badge>
              </div>
              <p className="mt-2 text-xs text-muted">{t.blurb}</p>
              <p className="mt-2 text-[11px] text-faint">{t.pricing === "per-hour" ? "Billed per GPU hour while running." : t.pricing === "per-token" ? "Billed per training token." : "No charge."}</p>
              {!t.available && (
                <div className="mt-3 rounded-lg bg-sunken p-3 text-xs">
                  {t.reason && <p className="mb-1.5 text-warn">{t.reason}</p>}
                  <ol className="list-decimal space-y-1 pl-4 text-muted">
                    {(SETUP[t.id] ?? []).map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                </div>
              )}
            </Card>
          );
        })}
      </div>

      <Card className="p-5 text-sm">
        <h2 className="font-semibold">What fits where</h2>
        <p className="mt-0.5 text-xs text-faint">QLoRA fine-tuning in 4-bit. Longer examples need more memory.</p>
        <ul className="mt-2 space-y-1.5 text-muted">
          <li>
            <span className="font-medium text-fg">Under 6 GB</span>: too small for training. Fine for running Evalbench, API calls and the code sandbox.
          </li>
          <li>
            <span className="font-medium text-fg">8 GB</span> (an RTX 2070 or 3060 Ti, say): 1–3B models comfortably, 7–8B with short examples, and logit distillation from a 7B teacher to a 1.5B student, since the teacher runs first and is unloaded.
          </li>
          <li>
            <span className="font-medium text-fg">12–16 GB</span>: 7–8B models comfortably.
          </li>
          <li>
            <span className="font-medium text-fg">24 GB or more</span> (A10G, A100, H100 in the cloud): 7–14B fine-tunes and larger teachers, billed only while running.
          </li>
        </ul>
      </Card>

      <div>
        <h2 className="mb-3 font-semibold">All training jobs</h2>
        <JobList initial={jobs} datasetNames={datasetNames} demo={demo} />
      </div>
    </div>
  );
}
