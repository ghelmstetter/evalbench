"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import YAML from "yaml";
import { AlertTriangle, ArrowLeft, Check, CircleAlert, Code2, FlaskConical, ImageIcon, LayoutList, Loader2, Save } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui";
import { YamlEditor } from "@/components/YamlEditor";
import { cn } from "@/lib/cn";
import type { TellConfig } from "@/lib/tells";
import { CaseTester, type PickModel, type RenderedCasePreview } from "./CaseTester";
import { SuiteForm } from "./SuiteForm";

interface Validation {
  text: string;
  issues: { message: string; line?: number }[];
  suite: { id: string; name: string; category: string; warnings: string[]; cases: RenderedCasePreview[] } | null;
}

type Obj = Record<string, unknown>;

/** Parse for the form: the data, the header comment to keep, or why it can't be parsed. */
function parseForForm(text: string): { data: Obj | null; header?: string; error?: string } {
  const doc = YAML.parseDocument(text);
  if (doc.errors.length) return { data: null, error: doc.errors[0].message.split("\n")[0] };
  const data = doc.toJS();
  if (!data || typeof data !== "object" || Array.isArray(data)) return { data: null, error: "The file isn't a YAML mapping." };
  // The comment block at the top of the file, kept as text.
  const header = text.match(/^(?:[ \t]*#[^\n]*\n)+/)?.[0];
  return { data: data as Obj, header };
}

/** YAML from the form's data: the header comment back on top, and blank lines between sections and cases. */
function toYaml(data: Obj, header?: string) {
  const body = new YAML.Document(data)
    .toString({ lineWidth: 0, blockQuote: "literal" })
    .replace(/\n(?=(?:defaults|vars|fixtures|graders|cases):)/g, "\n\n")
    .replace(/(?<!cases:)\n(?=  - id: )/g, "\n\n");
  return header ? `${header.trimEnd()}\n${body}` : body;
}

export function SuiteEditor({ initialText, file, models, tellConfig, demo }: { initialText: string; file?: string; models: PickModel[]; tellConfig: TellConfig; demo: boolean }) {
  const router = useRouter();
  const [text, setText] = useState(initialText);
  const [saved, setSaved] = useState(file ? initialText : null);
  const [mode, setMode] = useState<"form" | "yaml">("form");
  const [validation, setValidation] = useState<Validation | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [formNoticeSeen, setFormNoticeSeen] = useState(false);
  const dirty = text !== saved;
  const textRef = useRef(text);
  useEffect(() => {
    textRef.current = text;
  });

  // Validate as you type.
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      fetch("/api/suites/validate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) })
        .then((r) => r.json())
        .then((d: Omit<Validation, "text">) => alive && setValidation({ text, ...d }))
        .catch(() => {});
    }, 350);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [text]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const parsed = useMemo(() => parseForForm(text), [text]);
  const current = validation?.text === text ? validation : null;
  const issues = current?.issues ?? [];

  const save = useCallback(async () => {
    if (demo) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      const r = await fetch("/api/suites/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: textRef.current, file }) });
      const d = (await r.json()) as { file?: string; id?: string; error?: string };
      if (!r.ok || !d.file) throw new Error(d.error ?? "Couldn't save.");
      setSaved(textRef.current);
      setSaveMsg({ ok: true, text: `Saved to suites/${d.file}` });
      if (!file) router.replace(`/suites/edit?file=${encodeURIComponent(d.file)}`);
    } catch (err) {
      setSaveMsg({ ok: false, text: err instanceof Error ? err.message : "Couldn't save." });
    } finally {
      setSaving(false);
    }
  }, [demo, file, router]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "s") {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [save]);

  const testCase = testing ? current?.suite?.cases.find((c) => c.id === testing) : undefined;
  const title = (parsed.data?.name as string) || "New suite";

  return (
    <div className="animate-fade-up">
      <header className="sticky top-0 z-20 border-b border-line bg-bg/90 px-4 py-3 backdrop-blur md:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/suites" className="text-muted hover:text-fg" aria-label="Back to suites">
            <ArrowLeft className="size-5" />
          </Link>
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 truncate text-lg font-semibold">
              {title}
              {dirty && <span className="size-2 rounded-full bg-warn" title="Unsaved changes" />}
            </h1>
            <div className="font-mono text-[11px] text-faint">{file ? `suites/${file}` : "not saved yet"}</div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {current &&
              (issues.length ? (
                <Badge tone="bad">
                  <CircleAlert className="size-3" /> {issues.length} problem{issues.length > 1 ? "s" : ""}
                </Badge>
              ) : (
                <Badge tone="good">
                  <Check className="size-3" /> Valid · {current.suite?.cases.length} case{current.suite?.cases.length === 1 ? "" : "s"}
                </Badge>
              ))}
            <div className="inline-flex rounded-lg border border-line bg-sunken p-0.5">
              {(
                [
                  ["form", "Form", LayoutList],
                  ["yaml", "YAML", Code2],
                ] as const
              ).map(([m, label, Icon]) => (
                <button key={m} onClick={() => setMode(m)} className={cn("flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors", mode === m ? "bg-raised font-medium text-fg shadow-sm" : "text-muted hover:text-fg")}>
                  <Icon className="size-3.5" /> {label}
                </button>
              ))}
            </div>
            <Button variant="primary" onClick={save} disabled={saving || demo || !dirty || issues.length > 0} title="Save (Ctrl+S)">
              {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
            </Button>
          </div>
        </div>
        {saveMsg && <p className={cn("mt-2 text-sm whitespace-pre-wrap", saveMsg.ok ? "text-good" : "text-bad")}>{saveMsg.text}</p>}
      </header>

      <div className="grid gap-5 p-4 md:p-8 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="min-w-0">
          {mode === "yaml" ? (
            <Card className="overflow-hidden">
              <YamlEditor value={text} onChange={setText} issueLines={issues.map((i) => i.line).filter((l): l is number => !!l)} onSave={save} className="h-[calc(100vh-11rem)] min-h-96" />
            </Card>
          ) : parsed.data ? (
            <>
              {!formNoticeSeen && (
                <p className="mb-3 flex items-start gap-2 rounded-lg bg-sunken px-3 py-2 text-xs text-muted">
                  <span className="flex-1">The form rewrites the YAML as you edit. The comment at the top of the file is kept; comments further down are dropped. Use YAML mode to keep them.</span>
                  <button onClick={() => setFormNoticeSeen(true)} className="text-faint hover:text-fg">
                    Got it
                  </button>
                </p>
              )}
              <SuiteForm data={parsed.data} onChange={(d) => setText(toYaml(d, parsed.header))} onTestCase={setTesting} />
            </>
          ) : (
            <Card className="p-6 text-sm">
              <p className="font-medium text-bad">The YAML can&apos;t be parsed, so the form can&apos;t show it.</p>
              <p className="mt-1 text-muted">{parsed.error}</p>
              <Button className="mt-3" onClick={() => setMode("yaml")}>
                <Code2 className="size-4" /> Fix it in YAML
              </Button>
            </Card>
          )}
        </div>

        {/* Side panel: problems, rendered cases, tester */}
        <aside className="min-w-0 space-y-4 xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto">
          {issues.length > 0 && (
            <Card className="border-bad/40 p-4">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-bad">
                <CircleAlert className="size-4" /> Fix before saving
              </h2>
              <ul className="mt-2 space-y-1.5 text-xs">
                {issues.map((i, n) => (
                  <li key={n} className="flex gap-2">
                    {i.line && <span className="tabular shrink-0 font-mono text-faint">line {i.line}</span>}
                    <span>{i.message}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {current?.suite && current.suite.warnings.length > 0 && (
            <Card className="p-4">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-warn">
                <AlertTriangle className="size-4" /> Warnings
              </h2>
              <ul className="mt-2 space-y-1 text-xs text-muted">
                {current.suite.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Card>
          )}

          {testCase && <CaseTester key={testCase.id} text={text} testCase={testCase} models={models} tellConfig={tellConfig} demo={demo} onClose={() => setTesting(null)} />}

          {current?.suite && (
            <Card className="p-4">
              <h2 className="text-sm font-semibold">Cases</h2>
              <p className="mt-0.5 text-[11px] text-faint">As the models will see them, with variables filled in. Test any case before saving.</p>
              <ul className="mt-3 space-y-1">
                {current.suite.cases.map((c) => (
                  <li key={c.id}>
                    <button onClick={() => setTesting(c.id)} className={cn("group flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-hover", testing === c.id && "bg-accent-soft")}>
                      {c.output === "image" ? <ImageIcon className="mt-0.5 size-3.5 shrink-0 text-faint" /> : <FlaskConical className="mt-0.5 size-3.5 shrink-0 text-faint" />}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">{c.title}</span>
                        <span className="block truncate text-[11px] text-faint">{c.graders.map((g) => g.type).join(" · ") || "no graders"}</span>
                      </span>
                      <span className="text-[11px] text-accent opacity-0 group-hover:opacity-100">Test</span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}
