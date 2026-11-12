"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff, RotateCcw, Save, X } from "lucide-react";
import type { ModelFamily, ModelOverrides } from "@/db/schema";
import { Badge, Button, LabDot } from "@/components/ui";
import { formatDate, formatPrice, formatTokens } from "@/lib/format";
import { getLab, LABS } from "@/lib/labs";
import { FAMILY_LABELS, type ModelView } from "@/lib/model-types";
import { getProvider } from "@/lib/providers";
import { Modalities } from "./ModelBrowser";

type Field = "name" | "lab" | "family" | "inputPrice" | "outputPrice" | "imagePrice" | "contextWindow";

interface Props {
  model: ModelView;
  demo: boolean;
  onClose: () => void;
  onPatch: (body: { hidden?: boolean; overrides?: ModelOverrides; clear?: Field[] }) => Promise<ModelView>;
}

const numOrNull = (s: string) => (s.trim() === "" ? null : Number(s));

export function ModelDrawer({ model, demo, onClose, onPatch }: Props) {
  const [form, setForm] = useState(() => toForm(model));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const base = toForm(model);
  const changed = (Object.keys(form) as Field[]).filter((k) => form[k] !== base[k]);

  async function save() {
    setSaving(true);
    setError(null);
    const overrides: ModelOverrides = {};
    for (const k of changed) {
      if (k === "name" || k === "lab") overrides[k] = form[k];
      else if (k === "family") overrides.family = form.family as ModelFamily;
      else {
        const v = numOrNull(form[k]);
        if (v !== null && (!Number.isFinite(v) || v < 0)) {
          setError("Prices and context must be positive numbers.");
          setSaving(false);
          return;
        }
        overrides[k] = v;
      }
    }
    try {
      const next = await onPatch({ overrides });
      setForm(toForm(next));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function reset(field: Field) {
    const next = await onPatch({ clear: [field] });
    setForm(toForm(next));
  }

  const provider = getProvider(model.providerId);

  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal aria-label={model.name}>
      <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" onClick={onClose} />
      <aside className="animate-fade-up relative flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-line bg-raised shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-line p-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <LabDot lab={model.lab} />
              <h2 className="truncate text-lg font-semibold">{model.name}</h2>
            </div>
            <div className="mt-1 font-mono text-xs break-all text-faint">{model.modelId}</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge>{getLab(model.lab).name}</Badge>
              <Badge>via {provider?.name ?? model.providerId}</Badge>
              <Badge tone={model.available ? "good" : "neutral"}>{model.available ? "Runnable" : "No key"}</Badge>
              {model.hidden && <Badge tone="warn">Hidden</Badge>}
            </div>
          </div>
          <button onClick={onClose} className="text-faint hover:text-fg" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-line p-5 text-sm">
          <Fact label="Takes → makes">
            <Modalities input={model.inputModalities} output={model.outputModalities} />
          </Fact>
          <Fact label="Released">{formatDate(model.releasedAt)}</Fact>
          <Fact label="Context">{formatTokens(model.contextWindow)} tokens</Fact>
          <Fact label="Max output">{formatTokens(model.maxOutputTokens)}</Fact>
          <Fact label="Input / output per 1M">
            {formatPrice(model.inputPrice)} / {formatPrice(model.outputPrice)}
          </Fact>
          <Fact label="Price from">{model.priceSource ?? "unknown"}</Fact>
        </dl>

        {model.description && <p className="border-b border-line p-5 text-sm leading-relaxed text-muted">{model.description}</p>}

        <div className="space-y-4 p-5">
          <div>
            <h3 className="text-sm font-semibold">Corrections</h3>
            <p className="mt-0.5 text-xs text-faint">Edits are kept when you refresh. Leave a price blank if it&apos;s unknown.</p>
          </div>
          <Input label="Display name" value={form.name} onChange={(v) => setForm({ ...form, name: v })} overridden={model.overridden.includes("name")} onReset={() => reset("name")} disabled={demo} />
          <div className="grid grid-cols-2 gap-3">
            <SelectField label="Lab" value={form.lab} options={LABS.map((l) => [l.id, l.name])} onChange={(v) => setForm({ ...form, lab: v })} overridden={model.overridden.includes("lab")} onReset={() => reset("lab")} disabled={demo} />
            <SelectField
              label="Type"
              value={form.family}
              options={Object.entries(FAMILY_LABELS)}
              onChange={(v) => setForm({ ...form, family: v })}
              overridden={model.overridden.includes("family")}
              onReset={() => reset("family")}
              disabled={demo}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Input $ per 1M tokens" value={form.inputPrice} numeric onChange={(v) => setForm({ ...form, inputPrice: v })} overridden={model.overridden.includes("inputPrice")} onReset={() => reset("inputPrice")} disabled={demo} />
            <Input label="Output $ per 1M tokens" value={form.outputPrice} numeric onChange={(v) => setForm({ ...form, outputPrice: v })} overridden={model.overridden.includes("outputPrice")} onReset={() => reset("outputPrice")} disabled={demo} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Context window (tokens)" value={form.contextWindow} numeric onChange={(v) => setForm({ ...form, contextWindow: v })} overridden={model.overridden.includes("contextWindow")} onReset={() => reset("contextWindow")} disabled={demo} />
            {model.outputModalities.includes("image") && (
              <Input label="$ per image" value={form.imagePrice} numeric onChange={(v) => setForm({ ...form, imagePrice: v })} overridden={model.overridden.includes("imagePrice")} onReset={() => reset("imagePrice")} disabled={demo} />
            )}
          </div>
          {error && <p className="text-xs text-bad">{error}</p>}
          {!demo && (
            <div className="flex items-center justify-between pt-2">
              <Button variant="ghost" size="sm" onClick={() => onPatch({ hidden: !model.hidden })}>
                {model.hidden ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
                {model.hidden ? "Unhide" : "Hide from lists"}
              </Button>
              <Button variant="primary" onClick={save} disabled={saving || changed.length === 0}>
                <Save className="size-4" />
                {saving ? "Saving…" : "Save"}
              </Button>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

function toForm(m: ModelView): Record<Field, string> {
  const s = (v: number | null) => (v == null ? "" : String(v));
  return {
    name: m.name,
    lab: m.lab,
    family: m.family,
    inputPrice: s(m.inputPrice),
    outputPrice: s(m.outputPrice),
    imagePrice: s(m.imagePrice),
    contextWindow: s(m.contextWindow),
  };
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-faint">{label}</dt>
      <dd className="tabular mt-0.5">{children}</dd>
    </div>
  );
}

function FieldLabel({ label, overridden, onReset, disabled }: { label: string; overridden: boolean; onReset: () => void; disabled?: boolean }) {
  return (
    <div className="mb-1 flex items-center justify-between text-xs text-muted">
      <span>
        {label} {overridden && <span className="text-accent-strong">· edited</span>}
      </span>
      {overridden && !disabled && (
        <button onClick={onReset} className="inline-flex items-center gap-1 text-faint hover:text-fg" title="Go back to the discovered value">
          <RotateCcw className="size-3" /> Reset
        </button>
      )}
    </div>
  );
}

const inputCls = "h-9 w-full rounded-lg border border-line bg-sunken px-3 text-sm focus:border-accent focus:outline-none disabled:opacity-60";

function Input({ label, value, onChange, numeric, overridden, onReset, disabled }: { label: string; value: string; onChange: (v: string) => void; numeric?: boolean; overridden: boolean; onReset: () => void; disabled?: boolean }) {
  return (
    <label className="block">
      <FieldLabel label={label} overridden={overridden} onReset={onReset} disabled={disabled} />
      <input value={value} onChange={(e) => onChange(e.target.value)} inputMode={numeric ? "decimal" : undefined} className={inputCls + (numeric ? " tabular" : "")} disabled={disabled} />
    </label>
  );
}

function SelectField({ label, value, options, onChange, overridden, onReset, disabled }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void; overridden: boolean; onReset: () => void; disabled?: boolean }) {
  return (
    <label className="block">
      <FieldLabel label={label} overridden={overridden} onReset={onReset} disabled={disabled} />
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls} disabled={disabled}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}
