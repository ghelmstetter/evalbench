"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Beaker, Database, FlaskConical, GraduationCap, Loader2, Plus, Sparkles, X } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui";
import { JobList, type Job } from "./JobList";

interface DatasetRow {
  id: string;
  name: string;
  description: string | null;
  kind: string;
  teacherModelIds: string[] | null;
  train: number;
  holdout: number;
  createdAt: string;
}

const STEPS = [
  { icon: Database, title: "1. Collect examples", text: "Prompts and the answers you'd want: paste them, take them from a suite, or have a strong teacher model write them (distillation)." },
  { icon: Beaker, title: "2. Test the cheap options", text: "About one example in five is held out. Run the experiment suite to see how far a style guide or a few examples in the prompt get you." },
  { icon: GraduationCap, title: "3. Fine-tune", text: "Train on OpenAI, Together, your eluk2 GPU or a cloud GPU, with a cost estimate, a cap and a time limit." },
  { icon: FlaskConical, title: "4. Compare", text: "The fine-tuned model is just another model: run the same experiment and see whether it beats the prompting." },
];

export function TrainHome({ datasets, jobs, demo }: { datasets: DatasetRow[]; jobs: Job[]; demo: boolean }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    setError(null);
    const r = await fetch("/api/datasets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, description }) });
    const d = (await r.json()) as { id?: string; error?: string };
    setBusy(false);
    if (!r.ok || !d.id) return setError(d.error ?? "Couldn't create it.");
    router.push(`/train/${d.id}`);
  };

  return (
    <div className="space-y-6 p-4 md:p-8">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {STEPS.map((s) => (
          <Card key={s.title} className="p-4">
            <s.icon className="size-5 text-accent" />
            <div className="mt-2 text-sm font-semibold">{s.title}</div>
            <p className="mt-1 text-xs text-muted">{s.text}</p>
          </Card>
        ))}
      </div>

      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Datasets</h2>
        <Button variant="primary" onClick={() => setCreating((c) => !c)} disabled={demo}>
          <Plus className="size-4" /> New dataset
        </Button>
      </div>

      {creating && (
        <Card className="animate-fade-up space-y-3 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">New dataset</h3>
            <button onClick={() => setCreating(false)} className="text-faint hover:text-fg" aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, like “My cover letters”" className="h-9 w-full rounded-lg border border-line bg-sunken px-3 text-sm focus:border-accent focus:outline-none" />
          <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What should a model learn from it? (optional)" className="h-9 w-full rounded-lg border border-line bg-sunken px-3 text-sm focus:border-accent focus:outline-none" />
          {error && <p className="text-sm text-bad">{error}</p>}
          <Button variant="primary" onClick={create} disabled={busy || !name.trim()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Create
          </Button>
        </Card>
      )}

      {datasets.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted">No datasets yet. Create one and add your first examples.</Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {datasets.map((d) => (
            <Link key={d.id} href={`/train/${d.id}`} className="rounded-xl border border-line bg-raised p-4 transition-colors hover:border-line-strong">
              <div className="flex items-start justify-between gap-2">
                <div className="font-medium">{d.name}</div>
                {d.teacherModelIds?.length ? (
                  <Badge tone="accent">
                    <Sparkles className="size-3" /> distilled
                  </Badge>
                ) : null}
              </div>
              {d.description && <p className="mt-1 line-clamp-2 text-xs text-muted">{d.description}</p>}
              <div className="mt-3 flex gap-1.5">
                <Badge>{d.train} train</Badge>
                <Badge>{d.holdout} held out</Badge>
                <span className="ml-auto text-xs text-faint">{jobs.filter((j) => j.datasetId === d.id).length} jobs</span>
              </div>
            </Link>
          ))}
        </div>
      )}

      <div>
        <h2 className="mb-3 font-semibold">Training jobs</h2>
        <JobList initial={jobs} datasetNames={Object.fromEntries(datasets.map((d) => [d.id, d.name]))} demo={demo} />
      </div>
    </div>
  );
}
