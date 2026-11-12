"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Check, Gavel, Loader2, Plus, Search, X } from "lucide-react";
import { Button, Card, LabDot } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatPrice } from "@/lib/format";
import { getLab } from "@/lib/labs";
import type { ModelView } from "@/lib/model-types";
import { getProvider } from "@/lib/providers";

export function JudgePanel({ initial, models, demo }: { initial: string[]; models: ModelView[]; demo: boolean }) {
  const [saved, setSaved] = useState(initial);
  const [ids, setIds] = useState(initial);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const byId = useMemo(() => new Map(models.map((m) => [m.id, m])), [models]);
  const dirty = ids.join() !== saved.join();

  const results = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return models
      .filter((m) => !ids.includes(m.id) && (!terms.length || terms.every((t) => `${m.name} ${m.modelId} ${getLab(m.lab).name}`.toLowerCase().includes(t))))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || (b.releasedAt ?? 0) - (a.releasedAt ?? 0))
      .slice(0, 30);
  }, [models, ids, query]);

  const labs = ids.map((id) => byId.get(id)?.lab).filter(Boolean);
  const sharedLab = labs.length !== new Set(labs).size;

  async function save() {
    setState("saving");
    const res = await fetch("/api/settings/judges", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ judges: ids }) });
    const json = (await res.json()) as { judges?: string[] };
    if (json.judges) {
      setSaved(json.judges);
      setIds(json.judges);
    }
    setState("saved");
    setTimeout(() => setState("idle"), 1800);
  }

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            <Gavel className="size-4 text-accent-strong" /> Judge panel
          </h2>
          <p className="mt-1 max-w-xl text-xs text-muted">
            Models that score answers for judge graders. Pick two or three from different labs: scores are averaged, and a judge from the same lab as the answering model is left out, since
            models tend to favor their own family.
          </p>
        </div>
        {!demo && (
          <Button variant="primary" onClick={save} disabled={!dirty || state === "saving"}>
            {state === "saving" ? <Loader2 className="size-4 animate-spin" /> : state === "saved" ? <Check className="size-4" /> : null}
            {state === "saved" ? "Saved" : "Save panel"}
          </Button>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {ids.map((id) => {
          const m = byId.get(id);
          return (
            <span key={id} className={cn("inline-flex items-center gap-2 rounded-lg border bg-sunken py-1.5 pr-1.5 pl-3 text-sm", m ? "border-line-strong" : "border-bad/50")}>
              <LabDot lab={m?.lab ?? "other"} />
              <span>{m?.name ?? id}</span>
              {m && <span className="text-[11px] text-faint">{formatPrice(m.inputPrice)} / {formatPrice(m.outputPrice)}</span>}
              {!m && <span className="text-[11px] text-bad">not runnable</span>}
              {!demo && (
                <button onClick={() => setIds((l) => l.filter((x) => x !== id))} className="rounded p-0.5 text-faint hover:bg-hover hover:text-fg" aria-label={`Remove ${m?.name ?? id}`}>
                  <X className="size-3.5" />
                </button>
              )}
            </span>
          );
        })}
        {!demo && ids.length < 5 && !adding && (
          <Button size="sm" variant="ghost" className="h-9" onClick={() => setAdding(true)}>
            <Plus className="size-4" /> Add judge
          </Button>
        )}
        {ids.length === 0 && !adding && <span className="self-center text-xs text-faint">No judges yet. Judge graders are skipped until you add some.</span>}
      </div>

      {sharedLab && (
        <p className="mt-3 flex items-center gap-2 text-xs text-warn">
          <AlertTriangle className="size-3.5" /> Two judges share a lab. Judges from different labs give a fairer average.
        </p>
      )}

      {adding && (
        <div className="mt-3 overflow-hidden rounded-lg border border-line">
          <div className="relative border-b border-line">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search runnable models…" className="h-9 w-full bg-transparent pr-9 pl-9 text-sm placeholder:text-faint focus:outline-none" />
            <button onClick={() => setAdding(false)} className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-faint hover:text-fg" aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
          <ul className="max-h-60 divide-y divide-line overflow-y-auto">
            {results.map((m) => (
              <li key={m.id}>
                <button
                  onClick={() => {
                    setIds((l) => [...l, m.id]);
                    setAdding(false);
                    setQuery("");
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-hover"
                >
                  <LabDot lab={m.lab} />
                  <span className="min-w-0 flex-1 truncate">
                    {m.name} <span className="text-xs text-faint">via {getProvider(m.providerId)?.name}</span>
                  </span>
                  <span className="tabular text-xs text-muted">
                    {formatPrice(m.inputPrice)} / {formatPrice(m.outputPrice)}
                  </span>
                </button>
              </li>
            ))}
            {results.length === 0 && <li className="p-4 text-sm text-faint">No runnable models match.</li>}
          </ul>
        </div>
      )}
    </Card>
  );
}
