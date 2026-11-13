"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Copy, Plus, Trash2 } from "lucide-react";
import { Card } from "@/components/ui";
import { cn } from "@/lib/cn";

/* The suite as plain data (YAML parsed to JS). Unknown keys are kept as they are. */
type Obj = Record<string, unknown>;

/** Set a value at a path, immutably. Empty values remove the key, so the YAML stays tidy. */
export function setIn(obj: unknown, path: (string | number)[], value: unknown): unknown {
  if (!path.length) return value;
  const [k, ...rest] = path;
  if (typeof k === "number") {
    const arr = Array.isArray(obj) ? [...obj] : [];
    arr[k] = setIn(arr[k], rest, value);
    return arr;
  }
  const o = { ...((obj && typeof obj === "object" ? obj : {}) as Obj) };
  const v = setIn(o[k], rest, value);
  const empty = v === undefined || v === "" || (Array.isArray(v) && v.length === 0 && rest.length === 0) || (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);
  if (empty) delete o[k];
  else o[k] = v;
  return o;
}

const inputCls = "h-8 w-full rounded-md border border-line bg-sunken px-2 text-sm text-fg placeholder:text-faint focus:border-accent focus:outline-none";
const areaCls = "w-full rounded-md border border-line bg-sunken px-2 py-1.5 text-sm text-fg placeholder:text-faint focus:border-accent focus:outline-none";

function Field({ label, hint, children, className }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-0.5 block text-[11px] text-faint">{hint}</span>}
    </label>
  );
}

function Text({ value, onChange, placeholder, mono }: { value: unknown; onChange: (v: string) => void; placeholder?: string; mono?: boolean }) {
  return <input value={value == null ? "" : String(value)} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={cn(inputCls, mono && "font-mono text-[13px]")} />;
}

function Area({ value, onChange, rows = 4, placeholder, mono }: { value: unknown; onChange: (v: string) => void; rows?: number; placeholder?: string; mono?: boolean }) {
  return <textarea value={value == null ? "" : String(value)} onChange={(e) => onChange(e.target.value)} rows={rows} placeholder={placeholder} className={cn(areaCls, mono && "font-mono text-[12.5px] leading-relaxed")} spellCheck={!mono} />;
}

function Num({ value, onChange, placeholder, step }: { value: unknown; onChange: (v: number | undefined) => void; placeholder?: string; step?: number }) {
  return <input type="number" step={step ?? "any"} value={typeof value === "number" ? value : ""} onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))} placeholder={placeholder} className={cn(inputCls, "tabular")} />;
}

function Select({ value, onChange, options }: { value: unknown; onChange: (v: string | undefined) => void; options: [string, string][] }) {
  return (
    <select value={value == null ? "" : String(value)} onChange={(e) => onChange(e.target.value || undefined)} className={inputCls}>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

/** Comma-separated list. */
function List({ value, onChange, placeholder }: { value: unknown; onChange: (v: string[]) => void; placeholder?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (Array.isArray(value) ? value.join(", ") : "");
  return (
    <input
      value={shown}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft != null) onChange(draft.split(",").map((s) => s.trim()).filter(Boolean));
        setDraft(null);
      }}
      placeholder={placeholder}
      className={inputCls}
    />
  );
}

/* ---------------------------------------------------------------- */
/* Graders                                                           */
/* ---------------------------------------------------------------- */

type FieldKind = "text" | "area" | "code" | "number" | "bool" | "list" | "language" | "rubric";
interface GField {
  key: string;
  label: string;
  kind: FieldKind;
  hint?: string;
  placeholder?: string;
}

const GRADER_TYPES: { type: string; label: string; fields: GField[] }[] = [
  { type: "contains", label: "Contains text", fields: [{ key: "value", label: "Text", kind: "text", placeholder: "{{expected}}" }, { key: "caseSensitive", label: "Case-sensitive", kind: "bool" }] },
  { type: "not-contains", label: "Doesn't contain", fields: [{ key: "value", label: "Text", kind: "text" }, { key: "caseSensitive", label: "Case-sensitive", kind: "bool" }] },
  { type: "regex", label: "Matches a pattern", fields: [{ key: "pattern", label: "Regular expression", kind: "text" }, { key: "flags", label: "Flags", kind: "text", placeholder: "i" }] },
  { type: "word-count", label: "Word count", fields: [{ key: "min", label: "At least", kind: "number" }, { key: "max", label: "At most", kind: "number" }] },
  { type: "ai-tells", label: "AI tells", fields: [{ key: "passBelow", label: "Pass at or below (per 1,000 words)", kind: "number", placeholder: "4" }, { key: "maxPer1000", label: "Score 0 at", kind: "number", placeholder: "15" }] },
  { type: "repetition", label: "Repeated phrases", fields: [{ key: "n", label: "Phrase length (words)", kind: "number", placeholder: "3" }, { key: "passBelow", label: "Pass at or below (share)", kind: "number", placeholder: "0.04" }, { key: "maxShare", label: "Score 0 at", kind: "number", placeholder: "0.12" }] },
  {
    type: "judge",
    label: "Judge panel",
    fields: [
      { key: "rubric", label: "Rubric", kind: "rubric" },
      { key: "instructions", label: "Extra instructions for the judges", kind: "area" },
      { key: "reference", label: "Reference answer", kind: "area", hint: "An example of a strong answer, for comparison." },
      { key: "passAt", label: "Pass at (0–1)", kind: "number", placeholder: "0.7" },
      { key: "judges", label: "Judges (model IDs)", kind: "list", hint: "Blank uses the panel in Settings." },
    ],
  },
  {
    type: "code-tests",
    label: "Code tests",
    fields: [
      { key: "language", label: "Language", kind: "language" },
      { key: "tests", label: "Hidden tests", kind: "code", hint: "Python: functions named test_…; JavaScript/TypeScript: test(name, fn) with assert." },
      { key: "timeoutSec", label: "Time limit (seconds)", kind: "number", placeholder: "20" },
    ],
  },
  { type: "image-text", label: "Text in image", fields: [{ key: "text", label: "The image should say", kind: "text" }, { key: "passAt", label: "Pass at (0–1)", kind: "number", placeholder: "0.95" }] },
  {
    type: "image-size",
    label: "Image size",
    fields: [
      { key: "aspectRatio", label: "Aspect ratio", kind: "text", placeholder: "16:9" },
      { key: "tolerance", label: "Tolerance", kind: "number", placeholder: "0.03" },
      { key: "minWidth", label: "Min width", kind: "number" },
      { key: "minHeight", label: "Min height", kind: "number" },
    ],
  },
];

function GraderList({ graders, onChange, label }: { graders: unknown; onChange: (g: Obj[]) => void; label: string }) {
  const list = (Array.isArray(graders) ? graders : []) as Obj[];
  return (
    <div>
      <div className="mb-1.5 text-xs font-medium text-muted">{label}</div>
      <div className="space-y-2">
        {list.map((g, i) => (
          <GraderCard key={i} g={g} onChange={(v) => onChange(v ? list.map((x, j) => (j === i ? v : x)) : list.filter((_, j) => j !== i))} />
        ))}
      </div>
      <select value="" onChange={(e) => e.target.value && onChange([...list, { type: e.target.value }])} className={cn(inputCls, "mt-2 w-auto text-muted")}>
        <option value="">+ Add a grader…</option>
        {GRADER_TYPES.map((t) => (
          <option key={t.type} value={t.type}>
            {t.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function GraderCard({ g, onChange }: { g: Obj; onChange: (g: Obj | null) => void }) {
  const def = GRADER_TYPES.find((t) => t.type === g.type);
  const set = (k: string, v: unknown) => onChange(setIn(g, [k], v) as Obj);
  return (
    <div className="rounded-lg border border-line bg-bg/40 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{def?.label ?? String(g.type)}</span>
        <span className="font-mono text-[11px] text-faint">{String(g.type)}</span>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-muted">
          Weight
          <input type="number" step="any" value={typeof g.weight === "number" ? g.weight : ""} placeholder="1" onChange={(e) => set("weight", e.target.value === "" ? undefined : Number(e.target.value))} className={cn(inputCls, "tabular h-7 w-16")} />
        </label>
        <button onClick={() => onChange(null)} className="rounded p-1 text-faint hover:bg-bad-soft hover:text-bad" aria-label="Remove grader">
          <Trash2 className="size-3.5" />
        </button>
      </div>
      {def ? (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {def.fields.map((f) => (
            <GraderField key={f.key} f={f} value={g[f.key]} onChange={(v) => set(f.key, v)} />
          ))}
        </div>
      ) : (
        <p className="mt-2 text-xs text-faint">Edit this grader&apos;s options in YAML.</p>
      )}
    </div>
  );
}

function GraderField({ f, value, onChange }: { f: GField; value: unknown; onChange: (v: unknown) => void }) {
  const wide = f.kind === "area" || f.kind === "code" || f.kind === "rubric";
  const body = (() => {
    switch (f.kind) {
      case "text":
        return <Text value={value} onChange={onChange} placeholder={f.placeholder} />;
      case "area":
        return <Area value={value} onChange={onChange} rows={3} />;
      case "code":
        return <Area value={value} onChange={onChange} rows={8} mono />;
      case "number":
        return <Num value={value} onChange={onChange} placeholder={f.placeholder} />;
      case "list":
        return <List value={value} onChange={onChange} />;
      case "bool":
        return (
          <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked || undefined)} className="accent-[var(--accent)]" />
        );
      case "language":
        return <Select value={value ?? "python"} onChange={onChange} options={[["python", "Python"], ["javascript", "JavaScript"], ["typescript", "TypeScript"]]} />;
      case "rubric":
        return <RubricEditor value={value} onChange={onChange} />;
    }
  })();
  return (
    <Field label={f.label} hint={f.hint} className={cn(wide && "sm:col-span-2", f.kind === "bool" && "flex flex-col")}>
      {body}
    </Field>
  );
}

function RubricEditor({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const list = (Array.isArray(value) ? value : []).map((c) => (typeof c === "string" ? { name: c } : (c as Obj)));
  const update = (i: number, k: string, v: unknown) => onChange(list.map((c, j) => (j === i ? setIn(c, [k], v) : c)));
  return (
    <div className="space-y-1.5">
      {list.map((c, i) => (
        <div key={i} className="grid grid-cols-[minmax(8rem,1fr)_3fr_4rem_auto] items-start gap-1.5">
          <Text value={c.name} onChange={(v) => update(i, "name", v)} placeholder="Criterion" />
          <Text value={c.description} onChange={(v) => update(i, "description", v)} placeholder="What a judge should look for" />
          <Num value={c.weight} onChange={(v) => update(i, "weight", v)} placeholder="1" />
          <button onClick={() => onChange(list.filter((_, j) => j !== i))} className="h-8 rounded p-1 text-faint hover:text-bad" aria-label="Remove criterion">
            <Trash2 className="size-3.5" />
          </button>
        </div>
      ))}
      <button onClick={() => onChange([...list, { name: "" }])} className="inline-flex items-center gap-1 text-xs text-accent hover:underline">
        <Plus className="size-3" /> Add a criterion
      </button>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Suite and cases                                                   */
/* ---------------------------------------------------------------- */

export function SuiteForm({ data, onChange, onTestCase }: { data: Obj; onChange: (d: Obj) => void; onTestCase: (caseId: string) => void }) {
  const set = (path: (string | number)[], v: unknown) => onChange(setIn(data, path, v) as Obj);
  const defaults = (data.defaults ?? {}) as Obj;
  const cases = (Array.isArray(data.cases) ? data.cases : []) as Obj[];
  const fixtures = (data.fixtures ?? {}) as Record<string, string>;
  const [open, setOpen] = useState<number | null>(cases.length === 1 ? 0 : null);

  const setCases = (next: Obj[]) => set(["cases"], next);
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= cases.length) return;
    const next = [...cases];
    [next[i], next[j]] = [next[j], next[i]];
    setCases(next);
    setOpen(j);
  };
  const addCase = () => {
    const id = `case-${cases.length + 1}`;
    setCases([...cases, { id, title: "New case", prompt: "" }]);
    setOpen(cases.length);
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Text value={data.name} onChange={(v) => set(["name"], v)} />
          </Field>
          <Field label="ID" hint="Letters, digits, dashes. Results are filed under it.">
            <Text value={data.id} onChange={(v) => set(["id"], v)} mono />
          </Field>
        </div>
        <Field label="Description">
          <Area value={data.description} onChange={(v) => set(["description"], v)} rows={2} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Category">
            <Select value={data.category ?? "general"} onChange={(v) => set(["category"], v)} options={[["general", "General"], ["coding", "Coding"], ["writing", "Writing"], ["creative", "Creative"], ["image", "Image"]]} />
          </Field>
          <Field label="Temperature" hint="Blank: each model's default.">
            <Num value={defaults.temperature} onChange={(v) => set(["defaults", "temperature"], v)} step={0.1} />
          </Field>
          <Field label="Max output tokens" hint="Also the worst-case cost.">
            <Num value={defaults.maxOutputTokens} onChange={(v) => set(["defaults", "maxOutputTokens"], v)} placeholder="2048" step={1} />
          </Field>
          <Field label="Typical answer (tokens)" hint="For cost estimates.">
            <Num value={defaults.expectedOutputTokens} onChange={(v) => set(["defaults", "expectedOutputTokens"], v)} placeholder="500" step={1} />
          </Field>
        </div>
        <Field label="System prompt" hint="Sent with every case. Blank sends none.">
          <Area value={defaults.system} onChange={(v) => set(["defaults", "system"], v)} rows={2} />
        </Field>
        {Object.keys(fixtures).length > 0 && (
          <div className="text-xs text-muted">
            <span className="font-medium">Fixtures</span> (edit paths in YAML):{" "}
            {Object.entries(fixtures).map(([k, v]) => (
              <span key={k} className="mr-2 inline-block font-mono text-[11px]">
                {`{{${k}}}`} ← {v}
              </span>
            ))}
          </div>
        )}
        <GraderList label="Graders for every case" graders={data.graders} onChange={(g) => set(["graders"], g)} />
      </Card>

      <div className="flex items-center justify-between">
        <h2 className="font-semibold">
          Cases <span className="text-sm font-normal text-faint">({cases.length})</span>
        </h2>
        <button onClick={addCase} className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs hover:border-line-strong">
          <Plus className="size-3.5" /> Add a case
        </button>
      </div>
      <div className="space-y-2">
        {cases.map((c, i) => {
          const isOpen = open === i;
          const setC = (k: string, v: unknown) => set(["cases", i, k], v);
          const graders = Array.isArray(c.graders) ? c.graders.length : 0;
          return (
            <Card key={i} className={cn("overflow-hidden", isOpen && "border-line-strong")}>
              <div className="flex items-center gap-2 px-3 py-2">
                <button onClick={() => setOpen(isOpen ? null : i)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  <ChevronDown className={cn("size-4 shrink-0 text-faint transition-transform", !isOpen && "-rotate-90")} />
                  <span className="truncate text-sm font-medium">{String(c.title ?? c.id ?? "Untitled")}</span>
                  <span className="truncate font-mono text-[11px] text-faint">{String(c.id ?? "")}</span>
                  {graders > 0 && <span className="text-[11px] text-faint">+{graders} grader{graders > 1 ? "s" : ""}</span>}
                </button>
                <button onClick={() => onTestCase(String(c.id))} className="rounded-md px-2 py-0.5 text-xs text-accent hover:bg-accent-soft">
                  Test
                </button>
                <button onClick={() => move(i, -1)} className="rounded p-1 text-faint hover:text-fg" aria-label="Move up">
                  <ArrowUp className="size-3.5" />
                </button>
                <button onClick={() => move(i, 1)} className="rounded p-1 text-faint hover:text-fg" aria-label="Move down">
                  <ArrowDown className="size-3.5" />
                </button>
                <button onClick={() => setCases([...cases.slice(0, i + 1), { ...c, id: `${c.id}-copy` }, ...cases.slice(i + 1)])} className="rounded p-1 text-faint hover:text-fg" aria-label="Duplicate case">
                  <Copy className="size-3.5" />
                </button>
                <button onClick={() => setCases(cases.filter((_, j) => j !== i))} className="rounded p-1 text-faint hover:text-bad" aria-label="Delete case">
                  <Trash2 className="size-3.5" />
                </button>
              </div>
              {isOpen && (
                <div className="space-y-3 border-t border-line p-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Title">
                      <Text value={c.title} onChange={(v) => setC("title", v)} />
                    </Field>
                    <Field label="ID">
                      <Text value={c.id} onChange={(v) => setC("id", v)} mono />
                    </Field>
                  </div>
                  {Array.isArray(c.messages) ? (
                    <p className="rounded-md bg-sunken px-3 py-2 text-xs text-muted">This case is a multi-turn conversation. Edit its messages in YAML.</p>
                  ) : (
                    <Field label="Prompt" hint="Use {{name}} for variables and fixtures.">
                      <Area value={c.prompt} onChange={(v) => setC("prompt", v)} rows={6} />
                    </Field>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Expected" hint="Available to graders as {{expected}}.">
                      <Text value={c.expected} onChange={(v) => setC("expected", v)} />
                    </Field>
                    <Field label="Tags" hint="Comma-separated, for filtering results.">
                      <List value={c.tags} onChange={(v) => setC("tags", v)} />
                    </Field>
                    <Field label="Output">
                      <Select value={c.output ?? ""} onChange={(v) => setC("output", v)} options={[["", "Suite default"], ["text", "Text"], ["image", "Image"]]} />
                    </Field>
                    <Field label="Attached images" hint="Paths inside the suites folder, comma-separated.">
                      <List value={c.attachments} onChange={(v) => setC("attachments", v)} placeholder="fixtures/chart.png" />
                    </Field>
                  </div>
                  <Field label="Reference answer" hint="A known-good answer. Mock Oracle replies with it, which checks your graders accept a right answer.">
                    <Area value={c.reference} onChange={(v) => setC("reference", v)} rows={4} mono />
                  </Field>
                  <GraderList label="Graders for this case only" graders={c.graders} onChange={(g) => setC("graders", g)} />
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
