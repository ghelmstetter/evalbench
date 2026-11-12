"use client";

import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { Button, Card } from "@/components/ui";
import type { Budgets } from "@/lib/budget-types";
import { formatMoney } from "@/lib/format";

type Field = keyof Budgets;

const FIELDS: { key: Field; label: string; hint: string; optional: boolean }[] = [
  { key: "defaultRunCap", label: "Default run cap", hint: "Pre-filled for each new run. A run stops before any call that could take it past its cap.", optional: false },
  { key: "approvalThreshold", label: "Ask again above", hint: "Runs likely to cost more than this need a second confirmation.", optional: false },
  { key: "dailyCap", label: "Daily limit", hint: "Across all runs. Blank for no limit.", optional: true },
  { key: "monthlyCap", label: "Monthly limit", hint: "Across all runs. Blank for no limit.", optional: true },
  { key: "perModelCap", label: "Per-model limit", hint: "Most one model may spend in a run. Blank for no limit.", optional: true },
];

export function BudgetForm({ initial, spent, demo }: { initial: Budgets; spent: { today: number; month: number }; demo: boolean }) {
  const toForm = (b: Budgets) => Object.fromEntries(FIELDS.map((f) => [f.key, b[f.key] == null ? "" : String(b[f.key])])) as Record<Field, string>;
  const [saved, setSaved] = useState(initial);
  const [form, setForm] = useState(() => toForm(initial));
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const dirty = FIELDS.some((f) => form[f.key] !== toForm(saved)[f.key]);

  async function save() {
    const body: Record<string, number | null> = {};
    for (const f of FIELDS) {
      const raw = form[f.key].trim();
      if (raw === "" && f.optional) body[f.key] = null;
      else {
        const n = Number(raw);
        if (raw === "" || !Number.isFinite(n) || n < 0) return setError(`${f.label} needs a dollar amount of 0 or more.`);
        body[f.key] = n;
      }
    }
    setError(null);
    setState("saving");
    const res = await fetch("/api/settings/budgets", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = (await res.json()) as { budgets?: Budgets; error?: string };
    if (!res.ok || !json.budgets) {
      setState("idle");
      return setError(json.error ?? "Couldn't save.");
    }
    setSaved(json.budgets);
    setForm(toForm(json.budgets));
    setState("saved");
    setTimeout(() => setState("idle"), 1800);
  }

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-semibold">Spending limits</h2>
          <p className="mt-1 max-w-xl text-xs text-muted">
            Before each call, Evalbench sets aside the most it could cost (its full output limit) and won&apos;t start it if that could break a limit. Cached answers are free.
          </p>
        </div>
        <div className="flex gap-5 text-right text-xs">
          <Spent label="Spent today" amount={spent.today} cap={saved.dailyCap} />
          <Spent label="This month" amount={spent.month} cap={saved.monthlyCap} />
        </div>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {FIELDS.map((f) => (
          <label key={f.key} className="block">
            <span className="mb-1 block text-xs font-medium text-muted">{f.label}</span>
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-faint">$</span>
              <input
                value={form[f.key]}
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                inputMode="decimal"
                placeholder={f.optional ? "No limit" : "0"}
                disabled={demo}
                className="tabular h-9 w-full rounded-lg border border-line bg-sunken pr-3 pl-6 text-sm placeholder:text-faint focus:border-accent focus:outline-none disabled:opacity-60"
              />
            </div>
            <span className="mt-1 block text-[11px] leading-snug text-faint">{f.hint}</span>
          </label>
        ))}
      </div>

      <div className="mt-4 flex items-center justify-end gap-3">
        {error && <span className="text-xs text-bad">{error}</span>}
        {!demo && (
          <Button variant="primary" onClick={save} disabled={!dirty || state === "saving"}>
            {state === "saving" ? <Loader2 className="size-4 animate-spin" /> : state === "saved" ? <Check className="size-4" /> : null}
            {state === "saved" ? "Saved" : "Save limits"}
          </Button>
        )}
      </div>
    </Card>
  );
}

function Spent({ label, amount, cap }: { label: string; amount: number; cap: number | null }) {
  const pct = cap ? Math.min(100, (amount / cap) * 100) : 0;
  return (
    <div className="w-32">
      <div className="text-faint">{label}</div>
      <div className="tabular mt-0.5 text-base font-semibold text-fg">
        {formatMoney(amount)}
        {cap != null && <span className="text-xs font-normal text-faint"> / {formatMoney(cap)}</span>}
      </div>
      {cap != null && (
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-sunken">
          <div className={pct > 85 ? "h-full bg-bad" : pct > 60 ? "h-full bg-warn" : "h-full bg-good"} style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}
