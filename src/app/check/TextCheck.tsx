"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { Eraser, FileText } from "lucide-react";
import { categoryColor, TellHighlight } from "@/components/TellHighlight";
import { Button, Card } from "@/components/ui";
import { cn } from "@/lib/cn";
import { compileRules, detectTells, RATING_LABEL, type TellConfig } from "@/lib/tells";

const SAMPLE = `Great question! In today's fast-paced world, writing a cover letter isn't just about listing your skills — it's about telling your story. Let's dive in.

Here's the thing: hiring managers read hundreds of letters. The result? Most of them blur together.

I am writing to express my interest in the Senior Analyst role. I'm thrilled to apply, and I genuinely believe my unique blend of skills and proven track record make me a perfect fit for your team.

Ultimately, a strong letter is a testament to meticulous preparation.

I hope this helps!`;

const RATING_TONE = { clean: "text-good", light: "text-good", noticeable: "text-warn", heavy: "text-bad" } as const;

export function TextCheck({ config, ruleErrors }: { config: TellConfig; ruleErrors: string[] }) {
  const [text, setText] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const deferred = useDeferredValue(text);
  const compiled = useMemo(() => compileRules(config).compiled, [config]);
  const report = useMemo(() => detectTells(deferred, config, compiled), [deferred, config, compiled]);

  const byCategory = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of report.rules) if (r.counted) m.set(r.category, (m.get(r.category) ?? 0) + r.points);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [report]);
  const maxCat = Math.max(...byCategory.map(([, v]) => v), 1);
  // Gauge fills at 20 per 1,000 words.
  const gauge = Math.min(1, report.per1000 / 20);

  return (
    <div className="grid grid-cols-1 gap-6 p-4 md:p-8 xl:grid-cols-[1fr_360px]">
      <div className="min-w-0 space-y-4">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <span className="text-xs text-muted">Your text</span>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => setText(SAMPLE)}>
                <FileText className="size-3.5" /> Try a sample
              </Button>
              {text && (
                <Button size="sm" variant="ghost" onClick={() => setText("")}>
                  <Eraser className="size-3.5" /> Clear
                </Button>
              )}
            </div>
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste a cover letter, an essay, a model's answer…"
            className="block min-h-48 w-full resize-y bg-transparent p-4 text-sm leading-relaxed placeholder:text-faint focus:outline-none"
          />
        </Card>

        {deferred.trim() && (
          <Card className="p-5">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 className="text-sm font-semibold">Highlighted</h2>
              <span className="text-[11px] text-faint">Hover a highlight for why it counts. Faint underlines are within normal use.</span>
            </div>
            <TellHighlight text={deferred} report={report} config={config} focusRule={focus} className="text-sm" />
          </Card>
        )}
        {ruleErrors.length > 0 && (
          <p className="rounded-lg bg-bad-soft p-3 font-mono text-xs text-bad">
            Some rules in the YAML file couldn&apos;t be read: {ruleErrors.join("; ")}
          </p>
        )}
      </div>

      <aside className="space-y-4 xl:sticky xl:top-6 xl:self-start">
        <Card className="p-5">
          <div className="text-xs text-muted">AI tells per 1,000 words</div>
          <div className="mt-1 flex items-baseline gap-3">
            <span className={cn("tabular text-4xl font-semibold tracking-tight", deferred.trim() ? RATING_TONE[report.rating] : "text-faint")}>{deferred.trim() ? report.per1000 : "—"}</span>
            {deferred.trim() && <span className={cn("text-sm font-medium", RATING_TONE[report.rating])}>{RATING_LABEL[report.rating]}</span>}
          </div>
          <div className="relative mt-4 h-2 overflow-hidden rounded-full" style={{ background: "linear-gradient(90deg, var(--good), var(--warn) 45%, var(--bad))" }}>
            <div className="absolute inset-y-0 right-0 bg-sunken/85 transition-[width] duration-300" style={{ width: `${(1 - gauge) * 100}%` }} />
          </div>
          <div className="mt-1.5 flex justify-between text-[10px] text-faint">
            <span>0</span>
            <span>6</span>
            <span>14</span>
            <span>20+</span>
          </div>
          <dl className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
            <Mini label="Words" value={report.words} />
            <Mini label="Avg sentence" value={report.metrics.avgSentenceWords || "—"} />
            <Mini label="Variation" value={report.metrics.sentenceLengthCV ?? "—"} title="How much sentence length varies. People usually land above 0.4." />
          </dl>
        </Card>

        {byCategory.length > 0 && (
          <Card className="p-5">
            <h3 className="mb-3 text-sm font-semibold">By category</h3>
            <ul className="space-y-2">
              {byCategory.map(([cat, pts]) => (
                <li key={cat}>
                  <div className="flex justify-between text-xs">
                    <span>{config.categories[cat] ?? cat}</span>
                    <span className="tabular text-muted">{+pts.toFixed(1)} pts</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken">
                    <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${(pts / maxCat) * 100}%`, background: categoryColor(cat) }} />
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {report.rules.length > 0 && (
          <Card className="p-5">
            <h3 className="mb-1 text-sm font-semibold">Tells found</h3>
            <p className="mb-3 text-[11px] text-faint">Hover to spotlight one in the text.</p>
            <ul className="space-y-1">
              {report.rules.map((r) => (
                <li key={r.id} onMouseEnter={() => setFocus(r.id)} onMouseLeave={() => setFocus(null)} className="-mx-2 rounded-md px-2 py-1.5 hover:bg-hover">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="size-2 shrink-0 rounded-full" style={{ background: categoryColor(r.category) }} />
                    <span className={cn("min-w-0 flex-1 truncate", !r.counted && "text-faint")}>{r.label}</span>
                    <span className="tabular text-xs text-muted">
                      {r.count}
                      {r.allowed > 0 && <span className="text-faint"> ({r.allowed} ok)</span>}
                    </span>
                  </div>
                  {r.why && <p className="mt-0.5 pl-4 text-[11px] leading-snug text-faint">{r.why}</p>}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </aside>
    </div>
  );
}

function Mini({ label, value, title }: { label: string; value: React.ReactNode; title?: string }) {
  return (
    <div className="rounded-lg bg-sunken p-2" title={title}>
      <dd className="tabular text-sm font-semibold">{value}</dd>
      <dt className="mt-0.5 text-[10px] text-faint">{label}</dt>
    </div>
  );
}
