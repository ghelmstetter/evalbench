"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Eye, ImageIcon, Loader2, Play, Search, ShieldAlert, Star, X } from "lucide-react";
import { Badge, Button, Card, LabDot } from "@/components/ui";
import type { RunEstimate } from "@/lib/budget-types";
import { cn } from "@/lib/cn";
import { formatMoney, formatPrice } from "@/lib/format";
import { getLab } from "@/lib/labs";
import type { ModelView } from "@/lib/model-types";
import { getProvider } from "@/lib/providers";

interface SuiteOption {
  id: string;
  name: string;
  description: string;
  category: string;
  caseCount: number;
  /** Cases that ask for an image. */
  imageCases: number;
  /** Text cases that send an image with the prompt. */
  visionCases: number;
  warnings: string[];
}

const makesImages = (m: ModelView) => m.outputModalities.includes("image");
const makesText = (m: ModelView) => m.outputModalities.includes("text");
const seesImages = (m: ModelView) => m.inputModalities.includes("image");

/** How many of the picked cases a model can do, and why not when it's none. */
function fit(m: ModelView, picked: SuiteOption[]): { cases: number; why: string | null } {
  let cases = 0;
  for (const s of picked) {
    if (makesImages(m)) cases += s.imageCases;
    if (makesText(m)) cases += s.caseCount - s.imageCases - (seesImages(m) ? 0 : s.visionCases);
  }
  if (cases > 0 || !picked.length) return { cases, why: null };
  const wantsImages = picked.some((s) => s.imageCases > 0);
  return { cases, why: wantsImages && !makesImages(m) ? "Makes text, not images" : makesImages(m) && !makesText(m) ? "Only makes images" : "Can't read images" };
}

interface EstimateResult {
  key: string;
  estimate: RunEstimate | null;
  error: string | null;
}

interface Props {
  suites: SuiteOption[];
  suiteErrors: { file: string; error: string }[];
  models: ModelView[];
  defaultCap: number;
  demo: boolean;
  /** Suites to start with picked (from ?suite=). */
  initialSuiteIds?: string[];
}

export function NewRunForm({ suites, suiteErrors, models, defaultCap, demo, initialSuiteIds }: Props) {
  const router = useRouter();
  const [suiteIds, setSuiteIds] = useState<string[]>(() => {
    const wanted = (initialSuiteIds ?? []).filter((id) => suites.some((s) => s.id === id));
    return wanted.length ? wanted : suites.length === 1 ? [suites[0].id] : [];
  });
  const [modelIds, setModelIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [repeats, setRepeats] = useState(1);
  const [cap, setCap] = useState(String(defaultCap));
  const [temperature, setTemperature] = useState("");
  const [maxTokens, setMaxTokens] = useState("");
  const [name, setName] = useState("");
  const [result, setResult] = useState<EstimateResult | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const modelById = useMemo(() => new Map(models.map((m) => [m.id, m])), [models]);
  const picked = useMemo(() => suites.filter((s) => suiteIds.includes(s.id)), [suites, suiteIds]);
  const filtered = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    // Models that fit the picked suites come first.
    const score = (m: ModelView) => (fit(m, picked).cases > 0 ? 1 : 0);
    return models
      .filter((m) => !terms.length || terms.every((t) => `${m.name} ${m.modelId} ${getLab(m.lab).name} ${getProvider(m.providerId)?.name} ${makesImages(m) ? "image" : ""}`.toLowerCase().includes(t)))
      .sort((a, b) => score(b) - score(a) || Number(b.favorite) - Number(a.favorite) || (b.releasedAt ?? 0) - (a.releasedAt ?? 0))
      .slice(0, 60);
  }, [models, query, picked]);

  const spec = useMemo(() => {
    const capN = Number(cap);
    const t = temperature.trim() === "" ? undefined : Number(temperature);
    const mt = maxTokens.trim() === "" ? undefined : Number(maxTokens);
    return { suiteIds, modelIds, repeats, budgetCap: capN, temperature: t, maxOutputTokens: mt };
  }, [suiteIds, modelIds, repeats, cap, temperature, maxTokens]);

  // Re-estimate shortly after each change. Results are tagged with the spec they belong to.
  const specKey = JSON.stringify(spec);
  const ready = suiteIds.length > 0 && modelIds.length > 0 && spec.budgetCap > 0;
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      let next: EstimateResult;
      try {
        const res = await fetch("/api/runs/estimate", { method: "POST", headers: { "Content-Type": "application/json" }, body: `{"spec":${specKey}}` });
        const json = (await res.json()) as { estimate?: RunEstimate; error?: string };
        next = res.ok && json.estimate ? { key: specKey, estimate: json.estimate, error: null } : { key: specKey, estimate: null, error: json.error ?? "Couldn't estimate this run." };
      } catch {
        next = { key: specKey, estimate: null, error: "Couldn't reach the server." };
      }
      if (!cancelled) setResult(next);
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [specKey, ready]);

  const estimate = ready ? (result?.estimate ?? null) : null;
  const estimating = ready && result?.key !== specKey;
  const error = startError ?? (ready ? (result?.error ?? null) : null);
  const confirming = confirmKey === specKey;

  async function start() {
    if (!estimate) return;
    if (estimate.budget.needsApproval && !confirming) {
      setConfirmKey(specKey);
      return;
    }
    setStarting(true);
    setStartError(null);
    const res = await fetch("/api/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spec, name: name || undefined, approved: estimate.budget.needsApproval }),
    });
    const json = (await res.json()) as { run?: { id: string }; error?: string };
    if (!res.ok || !json.run) {
      setStarting(false);
      setStartError(json.error ?? "Couldn't start the run.");
      return;
    }
    router.push(`/runs/${json.run.id}`);
  }

  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const totalCases = suites.filter((s) => suiteIds.includes(s.id)).reduce((s, x) => s + x.caseCount, 0);

  return (
    <div className="grid grid-cols-1 gap-6 p-4 md:p-8 xl:grid-cols-[1fr_380px]">
      <div className="min-w-0 space-y-6">
        {/* Suites */}
        <section>
          <SectionTitle n={1} title="Suites" detail={suiteIds.length ? `${suiteIds.length} selected · ${totalCases} cases` : undefined} />
          {suites.length === 0 ? (
            <Card className="p-6 text-sm text-muted">No suites found. Add YAML files to the suites folder (see suites/README.md).</Card>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {suites.map((s) => {
                const on = suiteIds.includes(s.id);
                return (
                  <button
                    key={s.id}
                    onClick={() => setSuiteIds((l) => toggle(l, s.id))}
                    className={cn("rounded-xl border p-4 text-left transition-colors", on ? "border-accent/70 bg-accent-soft" : "border-line bg-raised hover:border-line-strong")}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-medium">{s.name}</div>
                      <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-md border", on ? "border-accent bg-accent text-white" : "border-line-strong")}>
                        {on && <Check className="size-3.5" strokeWidth={3} />}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-muted">{s.description}</p>
                    <div className="mt-2.5 flex gap-1.5">
                      <Badge>{s.category}</Badge>
                      <Badge>{s.caseCount} cases</Badge>
                      {s.warnings.length > 0 && (
                        <Badge tone="warn" title={s.warnings.join("\n")}>
                          {s.warnings.length} warning{s.warnings.length > 1 ? "s" : ""}
                        </Badge>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
          {suiteErrors.map((e) => (
            <p key={e.file} className="mt-2 rounded-md bg-bad-soft px-3 py-2 font-mono text-xs text-bad">
              {e.file}: {e.error}
            </p>
          ))}
        </section>

        {/* Models */}
        <section>
          <SectionTitle n={2} title="Models" detail={modelIds.length ? `${modelIds.length} selected` : undefined} />
          {modelIds.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-1.5">
              {modelIds.map((id) => {
                const m = modelById.get(id);
                return (
                  <span key={id} className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-raised py-1 pr-1.5 pl-2.5 text-xs">
                    <LabDot lab={m?.lab ?? "other"} className="size-2" />
                    {m?.name ?? id}
                    <button onClick={() => setModelIds((l) => l.filter((x) => x !== id))} className="rounded-full p-0.5 text-faint hover:bg-hover hover:text-fg" aria-label={`Remove ${m?.name}`}>
                      <X className="size-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
          <Card className="overflow-hidden">
            <div className="relative border-b border-line">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${models.length} runnable models…`} className="h-10 w-full bg-transparent pr-3 pl-9 text-sm placeholder:text-faint focus:outline-none" />
            </div>
            {models.length === 0 ? (
              <p className="p-6 text-sm text-muted">No runnable models yet. Add keys in .env.local, then refresh on the Models page.</p>
            ) : (
              <ul className="max-h-80 divide-y divide-line overflow-y-auto">
                {filtered.map((m) => {
                  const on = modelIds.includes(m.id);
                  const f = fit(m, picked);
                  return (
                    <li key={m.id}>
                      <button
                        onClick={() => setModelIds((l) => toggle(l, m.id))}
                        title={f.why ? `${f.why}, so it would skip every picked case` : undefined}
                        className={cn("flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors", on ? "bg-accent-soft" : "hover:bg-hover", f.why && !on && "opacity-45")}
                      >
                        <span className={cn("flex size-4 shrink-0 items-center justify-center rounded border", on ? "border-accent bg-accent text-white" : "border-line-strong")}>{on && <Check className="size-3" strokeWidth={3} />}</span>
                        <LabDot lab={m.lab} />
                        <span className="min-w-0 flex-1 truncate">
                          {m.name} <span className="text-xs text-faint">via {getProvider(m.providerId)?.name}</span>
                        </span>
                        {makesImages(m) && (
                          <Badge className="gap-1" title="Generates images">
                            <ImageIcon className="size-3" /> images
                          </Badge>
                        )}
                        {seesImages(m) && !makesImages(m) && <Eye className="size-3.5 shrink-0 text-faint" aria-label="Reads images" />}
                        {m.favorite && <Star className="size-3.5 fill-warn text-warn" />}
                        <span className="tabular w-28 text-right text-xs text-muted">
                          {makesImages(m) && m.imagePrice != null ? `${formatMoney(m.imagePrice)} / image` : `${formatPrice(m.inputPrice)} / ${formatPrice(m.outputPrice)}`}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <p className="mt-1.5 text-[11px] text-faint">
            Prices per million input / output tokens, or per image. <Eye className="inline size-3 align-[-2px]" /> means the model reads images. Models that suit the picked suites appear first; faded ones would skip every case.
          </p>
        </section>

        {/* Options */}
        <section>
          <SectionTitle n={3} title="Options" />
          <Card className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Repeats" hint="Answers per case per model. More repeats show how consistent a model is.">
              <input type="number" min={1} max={20} value={repeats} onChange={(e) => setRepeats(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} className={inputCls} />
            </Field>
            <Field label="Run cap ($)" hint="The run stops before any call that could go past this.">
              <input value={cap} onChange={(e) => setCap(e.target.value)} inputMode="decimal" className={inputCls} />
            </Field>
            <Field label="Temperature" hint="Blank uses each suite's setting.">
              <input value={temperature} onChange={(e) => setTemperature(e.target.value)} inputMode="decimal" placeholder="Suite default" className={inputCls} />
            </Field>
            <Field label="Max output tokens" hint="Blank uses each suite's limit. Lower means a lower worst case.">
              <input value={maxTokens} onChange={(e) => setMaxTokens(e.target.value)} inputMode="numeric" placeholder="Suite default" className={inputCls} />
            </Field>
            <div className="sm:col-span-2 lg:col-span-4">
              <Field label="Name (optional)">
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Named after the suites if left blank" className={inputCls} />
              </Field>
            </div>
          </Card>
        </section>
      </div>

      {/* Estimate */}
      <aside className="xl:sticky xl:top-6 xl:self-start">
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Estimate</h2>
            {estimating && <Loader2 className="size-4 animate-spin text-faint" />}
          </div>

          {!estimate ? (
            <p className="mt-4 text-sm text-faint">{error ?? "Pick at least one suite and one model to see what this run will cost."}</p>
          ) : (
            <EstimateView estimate={estimate} modelById={modelById} />
          )}

          {estimate && error && <p className="mt-3 text-xs text-bad">{error}</p>}

          {!demo && (
            <Button
              variant="primary"
              className={cn("mt-5 h-11 w-full text-base", confirming && "bg-warn text-bg hover:bg-warn")}
              disabled={!estimate || !!estimate.budget.blocked || starting || estimating}
              onClick={start}
            >
              {starting ? <Loader2 className="size-4 animate-spin" /> : confirming ? <ShieldAlert className="size-4" /> : <Play className="size-4" />}
              {starting ? "Starting…" : confirming ? `Yes, spend up to ${formatMoney(estimate?.budget.runCap)}` : "Start run"}
            </Button>
          )}
          {confirming && <p className="mt-2 text-center text-xs text-warn">This run is above your approval threshold. Click again to confirm.</p>}
        </Card>
      </aside>
    </div>
  );
}

function EstimateView({ estimate: e, modelById }: { estimate: RunEstimate; modelById: Map<string, ModelView> }) {
  const max = Math.max(...e.byModel.map((m) => m.worst), 1e-9);
  return (
    <div className="mt-4 space-y-5">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-sunken p-3">
          <div className="text-[11px] text-faint">Likely cost</div>
          <div className="tabular text-2xl font-semibold tracking-tight text-accent-strong">{formatMoney(e.likely)}</div>
        </div>
        <div className="rounded-lg bg-sunken p-3">
          <div className="text-[11px] text-faint">Worst case</div>
          <div className="tabular text-2xl font-semibold tracking-tight">{formatMoney(e.worst)}</div>
        </div>
      </div>
      <div className="text-xs text-muted">
        {e.items} tasks{e.cached > 0 && <span className="text-good"> · {e.cached} cached (free)</span>}
      </div>
      {e.judging.calls > 0 && (
        <div className="rounded-lg border border-line px-3 py-2 text-xs">
          <div className="flex justify-between">
            <span className="text-muted">Judging ({e.judging.calls} calls)</span>
            <span className="tabular">
              {formatMoney(e.judging.likely)} <span className="text-faint">· up to {formatMoney(e.judging.worst)}</span>
            </span>
          </div>
          <div className="mt-0.5 truncate text-faint">{e.judging.judges.length ? `by ${e.judging.judges.join(", ")}` : "No judges set"}</div>
        </div>
      )}

      <div className="space-y-2.5">
        {e.byModel.map((m) => (
          <div key={m.key}>
            <div className="flex items-center gap-2 text-xs">
              <LabDot lab={modelById.get(m.key)?.lab ?? m.lab} className="size-2" />
              <span className="min-w-0 flex-1 truncate">{m.label}</span>
              {m.unknownPrice ? <Badge tone="warn">no price</Badge> : <span className="tabular text-muted">{formatMoney(m.likely)}</span>}
            </div>
            <div className="relative mt-1 h-1.5 overflow-hidden rounded-full bg-sunken">
              <div className="absolute inset-y-0 left-0 rounded-full opacity-30" style={{ width: `${(m.worst / max) * 100}%`, background: getLab(m.lab).color }} />
              <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${(m.likely / max) * 100}%`, background: getLab(m.lab).color }} />
            </div>
          </div>
        ))}
        <p className="text-[11px] text-faint">Solid bar: likely. Faded: worst case.</p>
      </div>

      <div className="space-y-1.5 border-t border-line pt-4 text-xs">
        <Row label="Run cap" value={formatMoney(e.budget.runCap)} />
        {e.budget.dailyRemaining != null && <Row label="Left today" value={formatMoney(e.budget.dailyRemaining)} />}
        {e.budget.monthlyRemaining != null && <Row label="Left this month" value={formatMoney(e.budget.monthlyRemaining)} />}
      </div>

      {e.budget.blocked && (
        <p className="flex gap-2 rounded-lg bg-bad-soft p-3 text-xs text-bad">
          <ShieldAlert className="size-4 shrink-0" /> {e.budget.blocked}
        </p>
      )}
      {e.warnings.map((w) => (
        <p key={w} className="flex gap-2 rounded-lg bg-warn-soft p-3 text-xs leading-relaxed text-warn">
          <AlertTriangle className="mt-px size-3.5 shrink-0" /> {w}
        </p>
      ))}
    </div>
  );
}

const inputCls = "tabular h-9 w-full rounded-lg border border-line bg-sunken px-3 text-sm placeholder:text-faint focus:border-accent focus:outline-none";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] leading-snug text-faint">{hint}</span>}
    </label>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-faint">{label}</span>
      <span className="tabular">{value}</span>
    </div>
  );
}

function SectionTitle({ n, title, detail }: { n: number; title: string; detail?: string }) {
  return (
    <div className="mb-3 flex items-baseline gap-2.5">
      <span className="flex size-5 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent-strong">{n}</span>
      <h2 className="font-semibold">{title}</h2>
      {detail && <span className="text-xs text-faint">{detail}</span>}
    </div>
  );
}
