"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, Beaker, Check, ChevronDown, Download, GraduationCap, Info, Loader2, Play, Plus, RefreshCw, Save, Sparkles, Trash2 } from "lucide-react";
import { scoreColor } from "@/components/run-ui";
import { Badge, Button, Card, LabDot } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/format";
import { JobList, type Job } from "../JobList";

/* ---------------------------------------------------------------- */
/* Types                                                             */
/* ---------------------------------------------------------------- */

interface Example {
  id: string;
  split: "train" | "holdout";
  input: { role: string; content: string }[];
  output: string;
  rejected: string | null;
  source: string | null;
  sourceRef: string | null;
}
interface Dataset {
  id: string;
  name: string;
  description: string | null;
  systemPrompt: string | null;
  styleGuide: string | null;
  teacherModelIds: string[] | null;
  examples: Example[];
}
interface Target {
  id: string;
  name: string;
  kind: "managed" | "worker" | "mock";
  blurb: string;
  available: boolean;
  reason: string | null;
  methods: string[];
  suggestions: { id: string; note: string }[];
  pricing: "per-token" | "per-hour" | "free";
  defaultPrice: number;
  priceNote: string;
}
interface ModelOpt {
  id: string;
  name: string;
  lab: string;
  inputPrice: number | null;
  outputPrice: number | null;
}
interface ExpRow {
  modelId: string;
  name: string;
  lab: string;
  fineTuned: boolean;
  lineage: { baseModelId: string } | null;
  runId: string;
  byVariant: Partial<Record<"plain" | "style" | "fewshot", { score: number | null; n: number }>>;
}

const inputCls = "h-9 w-full rounded-lg border border-line bg-sunken px-3 text-sm text-fg placeholder:text-faint focus:border-accent focus:outline-none";
const areaCls = "w-full rounded-lg border border-line bg-sunken px-3 py-2 text-sm text-fg placeholder:text-faint focus:border-accent focus:outline-none";
const post = async <T,>(url: string, body: unknown): Promise<T & { error?: string }> => {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return (await r.json().catch(() => ({ error: "Request failed" }))) as T & { error?: string };
};

function Section({ icon: Icon, title, detail, children, right }: { icon: typeof Beaker; title: string; detail?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            <Icon className="size-4 text-muted" /> {title}
          </h2>
          {detail && <p className="mt-0.5 max-w-3xl text-xs text-faint">{detail}</p>}
        </div>
        {right}
      </div>
      {children}
    </Card>
  );
}

/* ---------------------------------------------------------------- */
/* Page                                                              */
/* ---------------------------------------------------------------- */

export function DatasetView({ dataset, jobs, targets, suites, models, experiment, demo }: { dataset: Dataset; jobs: Job[]; targets: Target[]; suites: { id: string; name: string; textCases: number; withReference: number }[]; models: ModelOpt[]; experiment: { suiteId: string; exists: boolean; rows: ExpRow[] }; demo: boolean }) {
  const router = useRouter();
  const refresh = () => router.refresh();
  const train = dataset.examples.filter((e) => e.split === "train").length;
  const holdout = dataset.examples.length - train;
  const [deleting, setDeleting] = useState(false);

  const remove = async () => {
    const r = await fetch(`/api/datasets/${dataset.id}`, { method: "DELETE" });
    const d = (await r.json()) as { error?: string };
    if (!r.ok) return alert(d.error ?? "Couldn't delete it.");
    router.push("/train");
  };

  return (
    <div className="animate-fade-up">
      <header className="border-b border-line px-4 pt-6 pb-5 md:px-8 md:pt-8 md:pb-6">
        <Link href="/train" className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
          <ArrowLeft className="size-3.5" /> Fine-tune & distill
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{dataset.name}</h1>
          <Badge>{train} train</Badge>
          <Badge>{holdout} held out</Badge>
          {dataset.teacherModelIds?.length ? (
            <Badge tone="accent">
              <Sparkles className="size-3" /> taught by {dataset.teacherModelIds.map((t) => models.find((m) => m.id === t)?.name ?? t).join(", ")}
            </Badge>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            <a href={`/api/datasets/${dataset.id}/export?split=all`} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm hover:border-line-strong">
              <Download className="size-4" /> JSONL
            </a>
            {!demo &&
              (deleting ? (
                <span className="flex items-center gap-2 text-sm">
                  <Button size="sm" variant="ghost" onClick={() => setDeleting(false)}>
                    Cancel
                  </Button>
                  <Button size="sm" onClick={remove} className="border-bad/60 text-bad">
                    <Trash2 className="size-3.5" /> Delete for good
                  </Button>
                </span>
              ) : (
                <button onClick={() => setDeleting(true)} className="rounded-lg p-2 text-faint hover:bg-bad-soft hover:text-bad" aria-label="Delete dataset">
                  <Trash2 className="size-4" />
                </button>
              ))}
          </div>
        </div>
        {dataset.description && <p className="mt-1.5 max-w-2xl text-sm text-muted">{dataset.description}</p>}
      </header>

      <div className="grid gap-5 p-4 md:p-8 2xl:grid-cols-2">
        <div className="space-y-5">
          <SettingsCard dataset={dataset} demo={demo} onSaved={refresh} />
          <AddExamples datasetId={dataset.id} suites={suites} models={models} demo={demo} onAdded={refresh} />
          <ExampleList examples={dataset.examples} demo={demo} onChanged={refresh} />
        </div>
        <div className="space-y-5">
          <ExperimentCard datasetId={dataset.id} experiment={experiment} holdout={holdout} hasStyle={!!dataset.styleGuide} demo={demo} onWritten={refresh} />
          <TrainCard datasetId={dataset.id} targets={targets} models={models} jobs={jobs} train={train} demo={demo} onStarted={refresh} />
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Settings                                                          */
/* ---------------------------------------------------------------- */

function SettingsCard({ dataset, demo, onSaved }: { dataset: Dataset; demo: boolean; onSaved: () => void }) {
  const [v, setV] = useState({ description: dataset.description ?? "", systemPrompt: dataset.systemPrompt ?? "", styleGuide: dataset.styleGuide ?? "" });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const dirty = v.description !== (dataset.description ?? "") || v.systemPrompt !== (dataset.systemPrompt ?? "") || v.styleGuide !== (dataset.styleGuide ?? "");
  const save = async () => {
    setSaving(true);
    await fetch(`/api/datasets/${dataset.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(v) });
    setSaving(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
    onSaved();
  };
  return (
    <Section icon={Info} title="Settings" detail="The system prompt is used in training and in every experiment variant. The style guide describes what you want in words; the experiment checks whether that alone gets you there.">
      <div className="space-y-3">
        <label className="block text-xs font-medium text-muted">
          Description
          <input value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} className={cn(inputCls, "mt-1")} />
        </label>
        <label className="block text-xs font-medium text-muted">
          System prompt
          <textarea value={v.systemPrompt} onChange={(e) => setV({ ...v, systemPrompt: e.target.value })} rows={2} className={cn(areaCls, "mt-1")} placeholder="You write short notes for the user." />
        </label>
        <label className="block text-xs font-medium text-muted">
          Style guide
          <textarea value={v.styleGuide} onChange={(e) => setV({ ...v, styleGuide: e.target.value })} rows={3} className={cn(areaCls, "mt-1")} placeholder="Two or three short sentences. Warm but plain. No exclamation marks…" />
        </label>
        <Button onClick={save} disabled={!dirty || saving || demo}>
          {saving ? <Loader2 className="size-4 animate-spin" /> : saved ? <Check className="size-4" /> : <Save className="size-4" />} {saved ? "Saved" : "Save"}
        </Button>
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- */
/* Adding examples                                                   */
/* ---------------------------------------------------------------- */

function AddExamples({ datasetId, suites, models, demo, onAdded }: { datasetId: string; suites: { id: string; name: string; textCases: number; withReference: number }[]; models: ModelOpt[]; demo: boolean; onAdded: () => void }) {
  const [tab, setTab] = useState<"paste" | "manual" | "suite" | "teacher">("paste");
  const [text, setText] = useState("");
  const [prompt, setPrompt] = useState("");
  const [output, setOutput] = useState("");
  const [suiteId, setSuiteId] = useState(suites.find((s) => s.withReference)?.id ?? suites[0]?.id ?? "");
  const [teacher, setTeacher] = useState(models[0]?.id ?? "");
  const [source, setSource] = useState<"suite" | "prompts">("prompts");
  const [prompts, setPrompts] = useState("");
  const [cap, setCap] = useState("1");
  const [plan, setPlan] = useState<{ key: string; prompts: number; worst: number; likely: number; unknownPrice: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const key = `${teacher}|${source}|${source === "suite" ? suiteId : prompts}`;

  useEffect(() => {
    if (tab !== "teacher" || !teacher || (source === "prompts" && !prompts.trim())) return;
    let alive = true;
    const t = setTimeout(async () => {
      const d = await post<{ plan?: { prompts: number; worst: number; likely: number; unknownPrice: boolean } }>(`/api/datasets/${datasetId}/distill`, { teacherId: teacher, ...(source === "suite" ? { suiteId } : { prompts }) });
      if (alive && d.plan) setPlan({ key, ...d.plan });
    }, 400);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [tab, key, datasetId, teacher, source, suiteId, prompts]);

  const run = async () => {
    setBusy(true);
    setMsg(null);
    try {
      if (tab === "teacher") {
        const d = await post<{ result?: { added: number; duplicates: number; spent: number; stopped: string | null; errors: string[] } }>(`/api/datasets/${datasetId}/distill`, { teacherId: teacher, ...(source === "suite" ? { suiteId } : { prompts }), cap: Number(cap) });
        if (!d.result) throw new Error(d.error ?? "Distillation failed");
        const r = d.result;
        setMsg({ ok: true, text: `Added ${r.added} answer${r.added === 1 ? "" : "s"} from the teacher for ${formatMoney(r.spent)}.${r.duplicates ? ` ${r.duplicates} were already here.` : ""}${r.stopped ? ` ${r.stopped}` : ""}${r.errors.length ? ` ${r.errors.join(" ")}` : ""}` });
      } else {
        const body = tab === "paste" ? { mode: "paste", text } : tab === "manual" ? { mode: "manual", prompt, output } : { mode: "suite", suiteId };
        const d = await post<{ added?: number; duplicates?: number; skipped?: number; errors?: string[]; errorCount?: number }>(`/api/datasets/${datasetId}/examples`, body);
        if (d.added == null) throw new Error(d.error ?? "Couldn't add them.");
        setMsg({ ok: d.added > 0, text: `Added ${d.added} example${d.added === 1 ? "" : "s"}.${d.duplicates ? ` Skipped ${d.duplicates} already here.` : ""}${d.skipped ? ` ${d.skipped} cases had no reference answer.` : ""}${d.errorCount ? ` ${d.errorCount} couldn't be read: ${d.errors?.slice(0, 3).join("; ")}` : ""}` });
        if (tab === "paste" && d.added) setText("");
        if (tab === "manual" && d.added) {
          setPrompt("");
          setOutput("");
        }
      }
      onAdded();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "Something went wrong." });
    } finally {
      setBusy(false);
    }
  };

  const p = plan?.key === key ? plan : null;
  const tabs = [
    ["paste", "Paste"],
    ["manual", "Write one"],
    ["suite", "From a suite"],
    ["teacher", "From a teacher"],
  ] as const;
  return (
    <Section icon={Plus} title="Add examples" detail="An example is a prompt and the answer you'd want. About one in five is held out for testing, chosen by a hash of its content, so the split never shifts.">
      <div className="mb-3 inline-flex flex-wrap rounded-lg border border-line bg-sunken p-0.5">
        {tabs.map(([t, l]) => (
          <button key={t} onClick={() => setTab(t)} className={cn("rounded-md px-3 py-1 text-xs transition-colors", tab === t ? "bg-raised font-medium text-fg shadow-sm" : "text-muted hover:text-fg")}>
            {t === "teacher" && <Sparkles className="mr-1 inline size-3" />}
            {l}
          </button>
        ))}
      </div>
      {tab === "paste" && (
        <div className="space-y-2">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={7} className={cn(areaCls, "font-mono text-[12.5px]")} placeholder={'{"messages": [{"role": "user", "content": "…"}, {"role": "assistant", "content": "…"}]}\n{"prompt": "…", "completion": "…"}\n\nor CSV with prompt and output columns'} />
          <p className="text-[11px] text-faint">JSONL in OpenAI chat format, prompt/completion, input/output, or prompt/chosen/rejected (for preference training). Or CSV with a header row.</p>
        </div>
      )}
      {tab === "manual" && (
        <div className="space-y-2">
          <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} className={areaCls} placeholder="The prompt" />
          <textarea value={output} onChange={(e) => setOutput(e.target.value)} rows={5} className={areaCls} placeholder="The answer you'd want" />
        </div>
      )}
      {tab === "suite" && (
        <div className="space-y-2">
          <select value={suiteId} onChange={(e) => setSuiteId(e.target.value)} className={inputCls}>
            {suites.map((s) => (
              <option key={s.id} value={s.id} disabled={!s.withReference}>
                {s.name} ({s.withReference} with reference answers)
              </option>
            ))}
          </select>
          <p className="text-[11px] text-faint">Cases with a reference answer become examples.</p>
        </div>
      )}
      {tab === "teacher" && (
        <div className="space-y-3">
          <p className="text-xs text-muted">Output distillation: a strong model answers your prompts, and its answers become the training data for a smaller, cheaper model. Check each answer before training on it.</p>
          <label className="block text-xs font-medium text-muted">
            Teacher model
            <select value={teacher} onChange={(e) => setTeacher(e.target.value)} className={cn(inputCls, "mt-1")}>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2 text-xs">
            {(["prompts", "suite"] as const).map((s) => (
              <button key={s} onClick={() => setSource(s)} className={cn("rounded-full border px-2.5 py-1", source === s ? "border-accent/60 bg-accent-soft" : "border-line text-muted")}>
                {s === "prompts" ? "My prompts" : "A suite's prompts"}
              </button>
            ))}
          </div>
          {source === "prompts" ? (
            <textarea value={prompts} onChange={(e) => setPrompts(e.target.value)} rows={5} className={areaCls} placeholder={"One prompt per line, or separate longer prompts with a blank line."} />
          ) : (
            <select value={suiteId} onChange={(e) => setSuiteId(e.target.value)} className={inputCls}>
              {suites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.textCases} prompts)
                </option>
              ))}
            </select>
          )}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 text-muted">
              Cap $
              <input value={cap} onChange={(e) => setCap(e.target.value)} inputMode="decimal" className="tabular h-8 w-20 rounded-md border border-line bg-sunken px-2 text-sm text-fg focus:border-accent focus:outline-none" />
            </label>
            <span className="text-muted">{p ? `${p.prompts} prompts · likely ${formatMoney(p.likely)}, up to ${formatMoney(p.worst)}${p.unknownPrice ? " · price unknown" : ""}` : "Estimating…"}</span>
          </div>
        </div>
      )}
      <div className="mt-3 flex items-center gap-3">
        <Button variant="primary" onClick={run} disabled={busy || demo || (tab === "paste" && !text.trim()) || (tab === "manual" && (!prompt.trim() || !output.trim())) || (tab === "teacher" && (!p || !(Number(cap) > 0)))}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : tab === "teacher" ? <Sparkles className="size-4" /> : <Plus className="size-4" />} {tab === "teacher" ? "Ask the teacher" : "Add"}
        </Button>
        {msg && <span className={cn("text-sm", msg.ok ? "text-good" : "text-warn")}>{msg.text}</span>}
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- */
/* Examples                                                          */
/* ---------------------------------------------------------------- */

function ExampleList({ examples, demo, onChanged }: { examples: Example[]; demo: boolean; onChanged: () => void }) {
  const [filter, setFilter] = useState<"all" | "train" | "holdout">("all");
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const shown = examples.filter((e) => filter === "all" || e.split === filter);
  const patch = async (id: string, body: object) => {
    await fetch(`/api/datasets/examples/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    onChanged();
  };
  const del = async (id: string) => {
    await fetch(`/api/datasets/examples/${id}`, { method: "DELETE" });
    onChanged();
  };
  return (
    <Section
      icon={Beaker}
      title={`Examples (${examples.length})`}
      right={
        <div className="inline-flex rounded-lg border border-line bg-sunken p-0.5 text-xs">
          {(["all", "train", "holdout"] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={cn("rounded-md px-2.5 py-1", filter === f ? "bg-raised font-medium text-fg" : "text-muted")}>
              {f === "all" ? "All" : f === "train" ? "Train" : "Held out"}
            </button>
          ))}
        </div>
      }
    >
      {shown.length === 0 ? (
        <p className="text-sm text-faint">No examples yet.</p>
      ) : (
        <ul className="max-h-[36rem] divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {shown.map((e) => {
            const isOpen = open === e.id;
            const promptText = e.input.at(-1)?.content ?? "";
            return (
              <li key={e.id}>
                <button
                  onClick={() => {
                    setOpen(isOpen ? null : e.id);
                    setDraft(e.output);
                  }}
                  className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-hover/50"
                >
                  <ChevronDown className={cn("mt-0.5 size-3.5 shrink-0 text-faint transition-transform", !isOpen && "-rotate-90")} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{promptText}</span>
                    <span className="block truncate text-xs text-faint">{e.output}</span>
                  </span>
                  <Badge tone={e.split === "holdout" ? "accent" : "neutral"}>{e.split === "holdout" ? "held out" : "train"}</Badge>
                  {e.source === "teacher" && <Sparkles className="mt-0.5 size-3.5 shrink-0 text-accent" aria-label="From a teacher" />}
                </button>
                {isOpen && (
                  <div className="space-y-2 bg-sunken/40 px-3 pt-1 pb-3 text-sm">
                    {e.input.length > 1 && <p className="text-xs text-faint">{e.input.length} messages before the answer.</p>}
                    <p className="text-xs whitespace-pre-wrap text-muted">{promptText}</p>
                    <textarea value={draft} onChange={(ev) => setDraft(ev.target.value)} rows={5} className={areaCls} disabled={demo} />
                    {e.rejected && <p className="text-xs text-faint">Rejected answer: {e.rejected}</p>}
                    {e.sourceRef && <p className="text-[11px] text-faint">From {e.sourceRef}</p>}
                    {!demo && (
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" onClick={() => patch(e.id, { output: draft })} disabled={draft === e.output || !draft.trim()}>
                          <Save className="size-3.5" /> Save answer
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => patch(e.id, { split: e.split === "train" ? "holdout" : "train" })}>
                          Move to {e.split === "train" ? "held out" : "train"}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => del(e.id)} className="text-bad">
                          <Trash2 className="size-3.5" /> Delete
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

/* ---------------------------------------------------------------- */
/* Experiment                                                        */
/* ---------------------------------------------------------------- */

const VARIANT_COLS = [
  { id: "plain", label: "Plain" },
  { id: "style", label: "Style guide" },
  { id: "fewshot", label: "Few-shot" },
] as const;

function ExperimentCard({ datasetId, experiment, holdout, hasStyle, demo, onWritten }: { datasetId: string; experiment: { suiteId: string; exists: boolean; rows: ExpRow[] }; holdout: number; hasStyle: boolean; demo: boolean; onWritten: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const write = async () => {
    setBusy(true);
    const d = await post<{ cases?: number; holdout?: number; fewShot?: number; style?: boolean }>(`/api/datasets/${datasetId}/experiment`, { fewShot: 3 });
    setBusy(false);
    setMsg(d.cases ? `Wrote ${d.cases} cases from ${d.holdout} held-out examples${d.style ? "" : " (add a style guide for that variant)"}.` : (d.error ?? "Couldn't write it."));
    onWritten();
  };
  // The question that matters: did fine-tuning beat simply prompting the same base model better?
  const ft = [...experiment.rows.filter((r) => r.fineTuned)].sort((a, b) => (b.byVariant.plain?.score ?? 0) - (a.byVariant.plain?.score ?? 0))[0];
  const baseRow = ft ? experiment.rows.find((r) => r.modelId === ft.lineage?.baseModelId) : undefined;
  const best = (r: ExpRow) => VARIANT_COLS.map((v) => ({ v: v.label, s: r.byVariant[v.id]?.score ?? null })).filter((x) => x.s != null).sort((a, b) => b.s! - a.s!)[0];
  const baseBest = baseRow ? best(baseRow) : undefined;
  const ftScore = ft?.byVariant.plain?.score ?? null;
  return (
    <Section
      icon={Beaker}
      title="Experiment"
      detail="On held-out examples only, compares each model as is, with your style guide, and with three training examples in the prompt. Fine-tuned models count on the plain variant. A judge scores every answer against your ideal one."
      right={
        !demo && (
          <Button size="sm" onClick={write} disabled={busy || holdout === 0}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} {experiment.exists ? "Regenerate" : "Create the suite"}
          </Button>
        )
      }
    >
      {holdout === 0 && <p className="text-sm text-warn">Add more examples first: none are held out yet.</p>}
      {msg && <p className="mb-2 text-sm text-muted">{msg}</p>}
      {experiment.exists && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          <Link href={`/run?suite=${experiment.suiteId}`} className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 font-medium text-white hover:bg-accent-strong">
            <Play className="size-3.5" /> Run it
          </Link>
          <Link href={`/results/suite/${experiment.suiteId}`} className="rounded-lg border border-line px-3 py-1.5 hover:border-line-strong">
            Answers side by side
          </Link>
          <Link href={`/suites/edit?file=${encodeURIComponent(`experiments/${experiment.suiteId}.yaml`)}`} className="text-faint hover:text-fg">
            View the suite
          </Link>
        </div>
      )}
      {experiment.rows.length > 0 ? (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="py-1.5 pr-2 font-medium">Model</th>
                  {VARIANT_COLS.filter((v) => v.id !== "style" || hasStyle).map((v) => (
                    <th key={v.id} className="px-2 py-1.5 text-center font-medium">
                      {v.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {experiment.rows.map((r) => (
                  <tr key={r.modelId}>
                    <td className="py-2 pr-2">
                      <span className="flex items-center gap-2 whitespace-nowrap">
                        <LabDot lab={r.lab} />
                        <span className="font-medium">{r.name}</span>
                        {r.fineTuned && <Badge tone="accent">fine-tuned</Badge>}
                      </span>
                    </td>
                    {VARIANT_COLS.filter((v) => v.id !== "style" || hasStyle).map((v) => {
                      const c = r.byVariant[v.id];
                      const muted = r.fineTuned && v.id !== "plain";
                      return (
                        <td key={v.id} className={cn("px-2 py-2 text-center", muted && "opacity-40")}>
                          {c?.score == null ? (
                            <span className="text-faint">—</span>
                          ) : (
                            <span className="tabular font-semibold" style={{ color: scoreColor(c.score) }} title={`${c.n} answers`}>
                              {Math.round(c.score * 100)}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {ft && ftScore != null && (
            <p className={cn("mt-3 rounded-lg px-3 py-2 text-sm", baseBest && ftScore > baseBest.s! + 0.03 ? "bg-good-soft text-good" : "bg-sunken text-muted")}>
              {!baseRow || !baseBest
                ? `Run the experiment on the base model (${ft.lineage?.baseModelId}) too, to see whether fine-tuning beat simply prompting it better.`
                : ftScore > baseBest.s! + 0.03
                  ? `Fine-tuning helped: ${Math.round(ftScore * 100)}, against ${Math.round(baseBest.s! * 100)} for ${baseRow.name} at its best (${baseBest.v.toLowerCase()}).`
                  : `Prompting ${baseRow.name} (${baseBest.v.toLowerCase()}) scores ${Math.round(baseBest.s! * 100)}, as good as the fine-tune's ${Math.round(ftScore * 100)}. A better prompt may be all you need.`}
            </p>
          )}
        </>
      ) : (
        experiment.exists && <p className="text-sm text-faint">No results yet. Run the suite with the base model you want to fine-tune, and a couple of others.</p>
      )}
    </Section>
  );
}

/* ---------------------------------------------------------------- */
/* Training                                                          */
/* ---------------------------------------------------------------- */

interface Estimate {
  tokens: number;
  trainedTokens: number;
  cost: number;
  minutes: number;
  notes: string[];
  blocked: string[];
}

const METHODS = [
  { id: "sft", label: "Fine-tune on the examples", hint: "Supervised: learn to answer like your ideal answers." },
  { id: "distill-output", label: "Distill a teacher's answers", hint: "The same training, on answers a teacher model wrote." },
  { id: "dpo", label: "Preference (DPO)", hint: "Learn to prefer your answers over the rejected ones. Needs examples with a rejected answer." },
  { id: "distill-logits", label: "Distill a teacher's probabilities", hint: "The student learns the teacher's full next-token distribution. Worker only; same model family." },
] as const;

function TrainCard({ datasetId, targets, models, jobs, train, demo, onStarted }: { datasetId: string; targets: Target[]; models: ModelOpt[]; jobs: Job[]; train: number; demo: boolean; onStarted: () => void }) {
  const [targetId, setTargetId] = useState(targets.find((t) => t.available && t.kind !== "mock")?.id ?? "mock");
  const target = targets.find((t) => t.id === targetId)!;
  const [base, setBase] = useState(target.suggestions[0]?.id ?? "");
  const [method, setMethod] = useState("sft");
  const [epochs, setEpochs] = useState(3);
  const [price, setPrice] = useState(String(target.defaultPrice));
  const [cap, setCap] = useState("5");
  const [limit, setLimit] = useState(120);
  const [teacher, setTeacher] = useState("");
  const [est, setEst] = useState<{ key: string; e: Estimate } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);

  const pick = (t: Target) => {
    setTargetId(t.id as typeof targetId);
    setBase(t.suggestions[0]?.id ?? "");
    setPrice(String(t.defaultPrice));
    if (!t.methods.includes(method)) setMethod("sft");
    setAgreed(false);
  };
  const req = { datasetId, target: targetId, baseModelId: base, method, epochs, price: Number(price) || 0, costCap: Number(cap) || 0, timeLimitMin: limit, ...(method === "distill-logits" ? { extra: { teacher } } : {}) };
  const key = JSON.stringify(req);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      const d = await post<{ estimate?: Estimate }>("/api/training/jobs", { ...JSON.parse(key), estimate: true });
      if (alive && d.estimate) setEst({ key, e: d.estimate });
    }, 350);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [key]);

  const e = est?.key === key ? est.e : null;
  const managed = target.kind === "managed";
  const start = async () => {
    setBusy(true);
    setMsg(null);
    const d = await post<{ id?: string }>("/api/training/jobs", req);
    setBusy(false);
    if (!d.id) return setMsg(d.error ?? "Couldn't start it.");
    setMsg("Started. Progress shows below.");
    onStarted();
  };

  return (
    <Section icon={GraduationCap} title="Train" detail="Every target shows a cost estimate first. Jobs stop at your cap and time limit, and the provider is told to cancel.">
      <div className="grid gap-2 sm:grid-cols-2">
        {targets.map((t) => (
          <button
            key={t.id}
            onClick={() => pick(t)}
            className={cn("rounded-lg border p-3 text-left transition-colors", targetId === t.id ? "border-accent/70 bg-accent-soft" : "border-line hover:border-line-strong", !t.available && "opacity-60")}
          >
            <div className="flex items-center gap-2 text-sm font-medium">
              <span className={cn("size-2 rounded-full", t.available ? "bg-good" : "bg-faint")} />
              {t.name}
            </div>
            <p className="mt-1 line-clamp-3 text-[11px] text-muted">{t.available ? t.blurb : t.reason}</p>
          </button>
        ))}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-muted sm:col-span-2">
          Base model
          <input value={base} onChange={(ev) => setBase(ev.target.value)} list={`bases-${targetId}`} className={cn(inputCls, "mt-1 font-mono text-[13px]")} />
          <datalist id={`bases-${targetId}`}>
            {(targetId === "mock" ? models.filter((m) => m.id.startsWith("mock:")).map((m) => ({ id: m.id, note: m.name })) : target.suggestions).map((s) => (
              <option key={s.id} value={s.id}>
                {s.note}
              </option>
            ))}
          </datalist>
          <span className="mt-0.5 block text-[11px] font-normal text-faint">{target.suggestions.find((s) => s.id === base)?.note ?? (targetId === "mock" ? "Any mock text model." : "Any model ID this target can train.")}</span>
        </label>
        <label className="block text-xs font-medium text-muted sm:col-span-2">
          Method
          <select value={method} onChange={(ev) => setMethod(ev.target.value)} className={cn(inputCls, "mt-1")}>
            {METHODS.filter((m) => target.methods.includes(m.id)).map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <span className="mt-0.5 block text-[11px] font-normal text-faint">{METHODS.find((m) => m.id === method)?.hint}</span>
        </label>
        {method === "distill-logits" && (
          <label className="block text-xs font-medium text-muted sm:col-span-2">
            Teacher (Hugging Face ID, same family as the base)
            <input value={teacher} onChange={(ev) => setTeacher(ev.target.value)} placeholder="unsloth/Qwen2.5-7B-Instruct-bnb-4bit" className={cn(inputCls, "mt-1 font-mono text-[13px]")} />
          </label>
        )}
        <label className="block text-xs font-medium text-muted">
          Epochs
          <input type="number" min={1} max={20} value={epochs} onChange={(ev) => setEpochs(Math.max(1, Math.min(20, Number(ev.target.value) || 1)))} className={cn(inputCls, "tabular mt-1")} />
        </label>
        {target.pricing !== "free" && (
          <label className="block text-xs font-medium text-muted">
            {target.pricing === "per-hour" ? "$ per GPU hour" : "$ per million training tokens"}
            <input value={price} onChange={(ev) => setPrice(ev.target.value)} inputMode="decimal" className={cn(inputCls, "tabular mt-1")} />
          </label>
        )}
        <label className="block text-xs font-medium text-muted">
          Cap ($)
          <input value={cap} onChange={(ev) => setCap(ev.target.value)} inputMode="decimal" className={cn(inputCls, "tabular mt-1")} />
        </label>
        <label className="block text-xs font-medium text-muted">
          Time limit (minutes)
          <input type="number" min={1} value={limit} onChange={(ev) => setLimit(Math.max(1, Number(ev.target.value) || 1))} className={cn(inputCls, "tabular mt-1")} />
        </label>
      </div>
      {target.pricing !== "free" && <p className="mt-1 text-[11px] text-faint">{target.priceNote}</p>}

      <div className="mt-4 rounded-lg bg-sunken p-3 text-sm">
        {!e ? (
          <span className="text-faint">Estimating…</span>
        ) : (
          <>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              <span>
                <span className="text-faint">Training tokens</span> <span className="tabular font-medium">{e.trainedTokens.toLocaleString()}</span>
              </span>
              <span>
                <span className="text-faint">Estimated cost</span> <span className="tabular font-semibold">{e.cost > 0 ? formatMoney(e.cost) : "free"}</span>
              </span>
              <span>
                <span className="text-faint">About</span> <span className="tabular font-medium">{e.minutes < 1 ? "under a minute" : `${e.minutes} min`}</span>
              </span>
            </div>
            {e.notes.map((n) => (
              <p key={n} className="mt-1.5 flex gap-1.5 text-xs text-muted">
                <Info className="mt-px size-3.5 shrink-0" /> {n}
              </p>
            ))}
            {e.blocked.map((b) => (
              <p key={b} className="mt-1.5 flex gap-1.5 text-xs text-warn">
                <AlertTriangle className="mt-px size-3.5 shrink-0" /> {b}
              </p>
            ))}
          </>
        )}
      </div>
      {managed && (
        <label className="mt-3 flex cursor-pointer items-start gap-2 text-xs text-muted select-none">
          <input type="checkbox" checked={agreed} onChange={(ev) => setAgreed(ev.target.checked)} className="mt-0.5 accent-[var(--accent)]" />
          I understand my {train} training examples (and held-out ones, for validation) will be uploaded to {target.name.replace(" fine-tuning", "")} and kept under their data policy.
        </label>
      )}
      <div className="mt-3 flex items-center gap-3">
        <Button variant="primary" onClick={start} disabled={busy || demo || !e || e.blocked.length > 0 || (managed && !agreed)}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <GraduationCap className="size-4" />} Start training
        </Button>
        {msg && <span className="text-sm text-muted">{msg}</span>}
      </div>

      <div className="mt-5">
        <h3 className="mb-2 text-sm font-semibold">Jobs</h3>
        <JobList key={jobs.map((j) => `${j.id}:${j.status}`).join(",")} initial={jobs} datasetId={datasetId} demo={demo} />
      </div>
    </Section>
  );
}
