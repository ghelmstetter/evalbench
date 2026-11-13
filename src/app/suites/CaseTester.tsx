"use client";

import { useEffect, useState } from "react";
import { FlaskConical, Loader2, X } from "lucide-react";
import { scoreColor } from "@/components/run-ui";
import { Badge, Button, Card, LabDot } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatMoney, formatMs } from "@/lib/format";
import type { TellConfig } from "@/lib/tells";
import { AnswerText, GraderResults } from "@/app/runs/[id]/GraderResults";
import { AnswerImages, AttachmentStrip, type StoredImage } from "@/app/runs/[id]/ImageViews";

export interface PickModel {
  id: string;
  name: string;
  lab: string;
  makesImages: boolean;
  makesText: boolean;
  seesImages: boolean;
}

export interface RenderedCasePreview {
  id: string;
  title: string;
  output: string;
  prompt: string;
  system: string | null;
  attachments: string[];
  graders: { id: string; type: string; weight: number }[];
}

interface GradeResult {
  graderId: string;
  graderType: string;
  weight: number;
  score: number;
  pass: boolean;
  details?: Record<string, unknown>;
  failed?: boolean;
}
interface Result {
  modelId: string;
  name: string;
  lab: string;
  skipped?: string;
  error?: string;
  output?: string;
  images?: StoredImage[];
  cached?: boolean;
  cost?: number | null;
  charged?: number;
  latencyMs?: number | null;
  outputTokens?: number | null;
  finishReason?: string | null;
  score?: number | null;
  graders?: GradeResult[];
}

const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);

export function CaseTester({ text, testCase, models, tellConfig, demo, onClose }: { text: string; testCase: RenderedCasePreview; models: PickModel[]; tellConfig: TellConfig; demo: boolean; onClose: () => void }) {
  const fits = (m: PickModel) => (testCase.output === "image" ? m.makesImages : m.makesText && (!testCase.attachments.length || m.seesImages));
  const suitable = models.filter(fits);
  const [picked, setPicked] = useState<string[]>(() => suitable.slice(0, 1).map((m) => m.id));
  const [cap, setCap] = useState("0.25");
  const [plan, setPlan] = useState<{ key: string; worst: number; unknownPrice: boolean } | null>(null);
  const [results, setResults] = useState<Result[] | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = `${testCase.id}|${picked.join(",")}|${text.length}`;

  useEffect(() => {
    if (!picked.length) return;
    let alive = true;
    const t = setTimeout(() => {
      fetch("/api/suites/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, caseId: testCase.id, modelIds: picked }) })
        .then((r) => r.json())
        .then((d: { plan?: { worst: number; unknownPrice: boolean } }) => alive && d.plan && setPlan({ key, ...d.plan }))
        .catch(() => {});
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [key, text, testCase.id, picked]);

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const r = await fetch("/api/suites/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, caseId: testCase.id, modelIds: picked, cap: Number(cap) }) });
      const d = (await r.json()) as { results?: Result[]; error?: string };
      if (!r.ok || !d.results) throw new Error(d.error ?? "Test failed");
      setResults(d.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Test failed");
    } finally {
      setRunning(false);
    }
  };

  const p = plan?.key === key ? plan : null;
  return (
    <Card className="animate-fade-up overflow-hidden">
      <div className="flex items-start justify-between gap-3 border-b border-line p-4">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs text-faint">
            <FlaskConical className="size-3.5" /> Test one case
          </div>
          <h3 className="font-semibold">{testCase.title}</h3>
        </div>
        <button onClick={onClose} className="text-faint hover:text-fg" aria-label="Close">
          <X className="size-4" />
        </button>
      </div>

      <div className="space-y-3 p-4">
        <details className="rounded-lg bg-sunken" open={testCase.prompt.length < 600}>
          <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-muted">What the model sees</summary>
          <div className="space-y-2 px-3 pb-3">
            {testCase.system && <p className="text-xs text-faint">System: {testCase.system}</p>}
            <p className="max-h-64 overflow-y-auto text-sm whitespace-pre-wrap">{testCase.prompt}</p>
            <AttachmentStrip paths={testCase.attachments} />
          </div>
        </details>

        <div>
          <div className="mb-1.5 text-xs font-medium text-muted">Models ({testCase.output === "image" ? "image models" : testCase.attachments.length ? "models that read images" : "text models"})</div>
          {suitable.length === 0 ? (
            <p className="text-xs text-warn">No runnable model can do this case. Add an API key, or refresh models.</p>
          ) : (
            <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
              {suitable.slice(0, 60).map((m) => {
                const on = picked.includes(m.id);
                return (
                  <button
                    key={m.id}
                    onClick={() => setPicked((l) => (on ? l.filter((x) => x !== m.id) : l.length >= 6 ? l : [...l, m.id]))}
                    className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs", on ? "border-accent/60 bg-accent-soft" : "border-line text-muted hover:border-line-strong")}
                  >
                    <LabDot lab={m.lab} className="size-2" /> {m.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-muted">
            Cap $
            <input value={cap} onChange={(e) => setCap(e.target.value)} inputMode="decimal" className="tabular h-8 w-20 rounded-md border border-line bg-sunken px-2 text-sm text-fg focus:border-accent focus:outline-none" />
          </label>
          <span className="flex-1 text-xs text-muted">
            {!picked.length ? "Pick a model." : !p ? "Estimating…" : p.worst === 0 ? "Free (cached or a mock model)." : `Up to ${formatMoney(p.worst)}, judges included.`}
            {p?.unknownPrice && <span className="text-warn"> Some prices are unknown.</span>}
          </span>
          <Button variant="primary" onClick={run} disabled={running || demo || !picked.length || !(Number(cap) > 0)}>
            {running ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />} {running ? "Running…" : "Run"}
          </Button>
        </div>
        <p className="text-[11px] text-faint">Tests use the saved answer cache, so running the same case again is free. Change the prompt and it asks the model again.</p>
        {error && <p className="rounded-md bg-bad-soft px-3 py-2 text-sm text-bad whitespace-pre-wrap">{error}</p>}
      </div>

      {results && (
        <div className="divide-y divide-line border-t border-line">
          {results.map((r) => (
            <div key={r.modelId} className="space-y-2 p-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <LabDot lab={r.lab} />
                <span className="font-medium">{r.name}</span>
                {r.score != null && (
                  <span className="tabular text-xs font-semibold" style={{ color: scoreColor(r.score) }}>
                    {pct(r.score)}
                  </span>
                )}
                {r.cached && <Badge>cached</Badge>}
                {r.finishReason === "length" && <Badge tone="warn">hit length limit</Badge>}
                <span className="tabular ml-auto flex gap-3 text-xs text-faint">
                  {r.outputTokens != null && <span>{r.outputTokens} tokens</span>}
                  {r.cost != null && <span>{formatMoney(r.cost)}</span>}
                  {r.latencyMs != null && <span>{formatMs(r.latencyMs)}</span>}
                </span>
              </div>
              {r.skipped && <p className="text-xs text-warn">{r.skipped}</p>}
              {r.error && <p className="rounded-md bg-bad-soft px-3 py-2 font-mono text-xs text-bad">{r.error}</p>}
              {r.images?.length ? <AnswerImages images={r.images} /> : r.output != null && <AnswerText output={r.output} tellConfig={tellConfig} tellsOn />}
              {r.graders && r.graders.length > 0 && (
                <GraderResults
                  scores={r.graders.map((g) => ({ id: g.graderId, graderId: g.graderId, graderType: g.graderType, weight: g.failed ? 0 : g.weight, score: g.score, pass: g.pass, details: { ...(g.details ?? {}), ...(g.failed ? { failed: true } : {}) } }))}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
