"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Check, ChevronDown, Code2, Gavel, Ratio, Repeat2, ScanText, Type, X } from "lucide-react";
import { scoreColor } from "@/components/run-ui";
import { categoryColor, TellHighlight } from "@/components/TellHighlight";
import { Badge, LabDot } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatMoney, formatMs } from "@/lib/format";
import { compileRules, detectTells, RATING_LABEL, type TellConfig, type TellReport } from "@/lib/tells";

interface Score {
  id: string;
  graderId: string;
  graderType: string;
  weight: number;
  score: number;
  pass: boolean;
  details: Record<string, unknown> | null;
  cost?: number;
}

interface Verdict {
  modelId: string;
  name: string;
  lab: string;
  sameLab: boolean;
  excluded: boolean;
  score: number | null;
  criteria: { name: string; score: number; reason: string }[];
  comment: string;
  cost: number | null;
  cached: boolean;
  error?: string;
}

const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);

/** The answer, with AI tells highlighted when asked. Code blocks are left plain. */
export function AnswerText({ output, tellConfig, tellsOn, className }: { output: string; tellConfig: TellConfig; tellsOn: boolean; className?: string }) {
  const compiled = useMemo(() => compileRules(tellConfig).compiled, [tellConfig]);
  const report = useMemo<TellReport | null>(() => (tellsOn && output ? detectTells(output, tellConfig, compiled) : null), [output, tellConfig, compiled, tellsOn]);
  const looksLikeCode = /```/.test(output);
  return (
    <div className={cn("max-h-96 overflow-auto rounded-lg bg-sunken p-3 text-sm", className)}>
      {!output ? (
        <span className="text-faint">(empty answer)</span>
      ) : report && !looksLikeCode ? (
        <TellHighlight text={output} report={report} config={tellConfig} />
      ) : (
        <pre className={cn("leading-relaxed whitespace-pre-wrap", looksLikeCode ? "font-mono text-[13px]" : "font-sans")}>{output}</pre>
      )}
    </div>
  );
}

export function GraderResults({ scores }: { scores: Score[] }) {
  return (
    <div className="space-y-2">
      {scores.map((s) => {
        const d = s.details ?? {};
        if (d.failed) return <Failed key={s.id} s={s} />;
        if (s.graderType === "judge") return <JudgeResult key={s.id} s={s} />;
        if (s.graderType === "ai-tells") return <TellsResult key={s.id} s={s} />;
        if (s.graderType === "code-tests") return <CodeResult key={s.id} s={s} />;
        if (s.graderType === "image-text") return <ImageTextResult key={s.id} s={s} />;
        if (s.graderType === "image-size") return <ImageSizeResult key={s.id} s={s} />;
        if (s.graderType === "repetition") return <RepetitionResult key={s.id} s={s} />;
        return (
          <Badge key={s.id} tone={s.pass ? "good" : "bad"} className="mr-1.5" title={JSON.stringify(d)}>
            {s.pass ? "✓" : "✗"} {s.graderType}
            {"value" in d ? ` "${String(d.value)}"` : ""}
            {"pattern" in d ? ` /${String(d.pattern).slice(0, 28)}${String(d.pattern).length > 28 ? "…" : ""}/` : ""}
            {"words" in d ? ` · ${String(d.words)} words` : ""}
            {s.weight !== 1 ? ` ×${s.weight}` : ""}
          </Badge>
        );
      })}
    </div>
  );
}

function Shell({ icon: Icon, title, score, pass, right, children, defaultOpen = false }: { icon: typeof Gavel; title: string; score: number; pass: boolean; right?: React.ReactNode; children?: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="overflow-hidden rounded-lg border border-line">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-hover" disabled={!children}>
        <Icon className="size-4 shrink-0 text-muted" />
        <span className="font-medium whitespace-nowrap">{title}</span>
        <span className="tabular rounded px-1.5 text-xs font-semibold" style={{ color: scoreColor(score) }}>
          {pct(score)}
        </span>
        {pass ? <Check className="size-3.5 shrink-0 text-good" /> : <X className="size-3.5 shrink-0 text-bad" />}
        <span className="ml-auto flex min-w-0 items-center gap-2 truncate text-right text-xs text-faint">{right}</span>
        {children && <ChevronDown className={cn("size-4 text-faint transition-transform", open && "rotate-180")} />}
      </button>
      {open && children && <div className="border-t border-line bg-sunken/40 p-3">{children}</div>}
    </div>
  );
}

function Failed({ s }: { s: Score }) {
  return (
    <div className="flex gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-xs text-warn">
      <AlertTriangle className="mt-px size-3.5 shrink-0" />
      <span>
        <span className="font-medium">{s.graderType} didn&apos;t run</span> (left out of the score): {String(s.details?.error ?? "unknown error")}
      </span>
    </div>
  );
}

function JudgeResult({ s }: { s: Score }) {
  const d = s.details as { verdicts?: Verdict[]; criteria?: { name: string; weight: number; avg: number | null }[]; spread?: number };
  const verdicts = d.verdicts ?? [];
  const cost = verdicts.reduce((a, v) => a + (v.cost ?? 0), 0);
  return (
    <Shell
      icon={Gavel}
      title={`Judges (${verdicts.filter((v) => !v.excluded && v.score != null).length})`}
      score={s.score}
      pass={s.pass}
      defaultOpen
      right={
        <>
          {(d.spread ?? 0) >= 0.3 && <span className="text-warn">judges disagree</span>}
          <span>{formatMoney(cost)}</span>
        </>
      }
    >
      <div className="@container space-y-4">
        {d.criteria && d.criteria.length > 1 && (
          <div className="grid gap-x-6 gap-y-1.5 @lg:grid-cols-2">
            {d.criteria.map((c) => (
              <div key={c.name} className="flex items-center gap-2 text-xs">
                <span className="min-w-0 flex-1 truncate text-muted">{c.name}</span>
                <div className="h-1.5 w-20 overflow-hidden rounded-full bg-line">
                  <div className="h-full rounded-full" style={{ width: `${((c.avg ?? 0) / 10) * 100}%`, background: scoreColor(c.avg == null ? null : (c.avg - 1) / 9) }} />
                </div>
                <span className="tabular w-8 text-right">{c.avg == null ? "—" : c.avg.toFixed(1)}</span>
              </div>
            ))}
          </div>
        )}
        {verdicts.map((v) => (
          <div key={v.modelId} className={cn("rounded-md border border-line bg-raised p-3", v.excluded && "opacity-60")}>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <LabDot lab={v.lab} />
              <span className="font-medium">{v.name}</span>
              <span className="tabular text-xs font-semibold" style={{ color: scoreColor(v.score) }}>
                {pct(v.score)}
              </span>
              {v.sameLab && <Badge tone="warn">{v.excluded ? "same lab · not counted" : "same lab"}</Badge>}
              {v.cached && <Badge>cached</Badge>}
              <span className="ml-auto text-xs text-faint">{formatMoney(v.cost)}</span>
            </div>
            {v.error ? (
              <p className="mt-2 font-mono text-xs text-bad">{v.error}</p>
            ) : (
              <>
                {v.comment && <p className="mt-1.5 text-xs text-muted italic">{v.comment}</p>}
                <ul className="mt-2 space-y-1.5">
                  {v.criteria.map((c) => (
                    <li key={c.name} className="grid grid-cols-[2rem_1fr] gap-2 text-xs">
                      <span className="tabular font-semibold" style={{ color: scoreColor((c.score - 1) / 9) }}>
                        {c.score}/10
                      </span>
                      <span>
                        <span className="font-medium">{c.name}.</span> <span className="text-muted">{c.reason}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ))}
      </div>
    </Shell>
  );
}

function TellsResult({ s }: { s: Score }) {
  const d = s.details as { per1000?: number; rating?: TellReport["rating"]; tells?: { id: string; label: string; category: string; count: number }[] };
  return (
    <Shell icon={ScanText} title="AI tells" score={s.score} pass={s.pass} right={<span>{d.per1000 ?? 0} per 1,000 words · {d.rating ? RATING_LABEL[d.rating] : ""}</span>}>
      {d.tells?.length ? (
        <div className="flex flex-wrap gap-1.5">
          {d.tells.map((t) => (
            <span key={t.id} className="inline-flex items-center gap-1.5 rounded-md border border-line bg-raised px-2 py-0.5 text-xs">
              <span className="size-2 rounded-full" style={{ background: categoryColor(t.category) }} />
              {t.label}
              {t.count > 1 && <span className="text-faint">×{t.count}</span>}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted">No tells beyond normal use.</p>
      )}
    </Shell>
  );
}

function CodeResult({ s }: { s: Score }) {
  const d = s.details as { passed?: number; total?: number; tests?: { name: string; ok: boolean; message?: string }[]; stderr?: string; timedOut?: boolean; ms?: number; extracted?: string };
  return (
    <Shell
      icon={Code2}
      title={`Tests ${d.passed ?? 0}/${d.total ?? 0}`}
      score={s.score}
      pass={s.pass}
      defaultOpen={!s.pass}
      right={
        <>
          {d.timedOut && <span className="text-bad">timed out</span>}
          {d.ms != null && <span>{formatMs(d.ms)}</span>}
        </>
      }
    >
      <ul className="space-y-1">
        {(d.tests ?? []).map((t) => (
          <li key={t.name} className="text-xs">
            <span className={t.ok ? "text-good" : "text-bad"}>{t.ok ? "✓" : "✗"}</span> <span className="font-mono">{t.name}</span>
            {t.message && <pre className="mt-0.5 ml-4 font-mono text-[11px] whitespace-pre-wrap text-muted">{t.message}</pre>}
          </li>
        ))}
      </ul>
      {d.stderr && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-faint">Output</summary>
          <pre className="mt-1 max-h-48 overflow-auto font-mono text-[11px] whitespace-pre-wrap text-muted">{d.stderr}</pre>
        </details>
      )}
      {d.extracted && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-faint">Code that was run</summary>
          <pre className="mt-1 max-h-64 overflow-auto font-mono text-[11px] whitespace-pre-wrap">{d.extracted}</pre>
        </details>
      )}
    </Shell>
  );
}

function ImageTextResult({ s }: { s: Score }) {
  const d = s.details as { want?: string; read?: string; similarity?: number; reader?: string; error?: string };
  return (
    <Shell icon={Type} title="Text in image" score={s.score} pass={s.pass} defaultOpen={!s.pass} right={<span>read by {d.reader ?? "—"}</span>}>
      {d.error ? (
        <p className="text-xs text-bad">{d.error}</p>
      ) : (
        <dl className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-1.5 text-xs">
          <dt className="text-faint">Asked for</dt>
          <dd className="font-mono">{d.want}</dd>
          <dt className="text-faint">Image says</dt>
          <dd className="font-mono whitespace-pre-wrap">{d.read}</dd>
          <dt className="text-faint">Match</dt>
          <dd className="tabular">{pct(d.similarity)}</dd>
        </dl>
      )}
    </Shell>
  );
}

function ImageSizeResult({ s }: { s: Score }) {
  const d = s.details as { width?: number; height?: number; checks?: { label: string; ok: boolean }[]; error?: string };
  return (
    <Shell icon={Ratio} title="Image size" score={s.score} pass={s.pass} right={<span className="tabular">{d.width && d.height ? `${d.width} × ${d.height}` : d.error}</span>}>
      <ul className="space-y-1 text-xs">
        {(d.checks ?? []).map((c) => (
          <li key={c.label}>
            <span className={c.ok ? "text-good" : "text-bad"}>{c.ok ? "✓" : "✗"}</span> {c.label}
          </li>
        ))}
      </ul>
    </Shell>
  );
}

function RepetitionResult({ s }: { s: Score }) {
  const d = s.details as { share?: number; n?: number; total?: number; top?: { phrase: string; count: number }[] };
  return (
    <Shell icon={Repeat2} title="Repeated phrases" score={s.score} pass={s.pass} right={<span>{pct(d.share)} of {d.n}-word phrases repeat</span>}>
      {d.top?.length ? (
        <div className="flex flex-wrap gap-1.5">
          {d.top.map((t) => (
            <span key={t.phrase} className="rounded-md border border-line bg-raised px-2 py-0.5 text-xs">
              “{t.phrase}” <span className="text-faint">×{t.count}</span>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted">No phrase repeats.</p>
      )}
    </Shell>
  );
}
