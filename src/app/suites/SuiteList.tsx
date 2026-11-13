"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, BarChart3, Copy, FileCode2, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui";
import { cn } from "@/lib/cn";
import { SUITE_TEMPLATES } from "@/lib/suite-templates";

interface SuiteFile {
  file: string;
  id: string | null;
  name: string;
  description: string;
  category: string | null;
  caseCount: number;
  warnings: string[];
  error: string | null;
}

export function SuiteList({ files, demo }: { files: SuiteFile[]; demo: boolean }) {
  const router = useRouter();
  const [choosing, setChoosing] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const remove = async (file: string) => {
    setBusy(true);
    const r = await fetch("/api/suites/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ file }) });
    const d = (await r.json()) as { movedTo?: string; error?: string };
    setBusy(false);
    setConfirm(null);
    setMessage(r.ok ? `Moved to suites/${d.movedTo}. Move it back to restore it.` : (d.error ?? "Couldn't delete it."));
    router.refresh();
  };

  return (
    <div className="space-y-5 p-4 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {files.length} suite{files.length === 1 ? "" : "s"} · <code className="text-xs">suites/</code>
        </p>
        <Button variant="primary" onClick={() => setChoosing((c) => !c)} disabled={demo}>
          <Plus className="size-4" /> New suite
        </Button>
      </div>

      {choosing && (
        <Card className="animate-fade-up p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Start from a template</h2>
            <button onClick={() => setChoosing(false)} className="text-faint hover:text-fg" aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {SUITE_TEMPLATES.map((t) => (
              <Link key={t.id} href={`/suites/new?template=${t.id}`} className="rounded-xl border border-line bg-sunken p-4 transition-colors hover:border-accent/60 hover:bg-accent-soft">
                <div className="font-medium">{t.name}</div>
                <p className="mt-1 text-xs text-muted">{t.blurb}</p>
              </Link>
            ))}
          </div>
        </Card>
      )}

      {message && <p className="rounded-lg bg-accent-soft px-3 py-2 text-sm text-accent-strong">{message}</p>}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {files.map((f) => (
          <Card key={f.file} className={cn("flex flex-col p-4", f.error && "border-bad/40")}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-medium">{f.name}</div>
                <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] text-faint">
                  <FileCode2 className="size-3" /> {f.file}
                </div>
              </div>
              {f.category && <Badge>{f.category}</Badge>}
            </div>
            {f.error ? (
              <p className="mt-2 flex gap-1.5 rounded-md bg-bad-soft px-2 py-1.5 text-xs text-bad">
                <AlertTriangle className="mt-px size-3.5 shrink-0" /> {f.error}
              </p>
            ) : (
              <p className="mt-2 line-clamp-2 text-xs text-muted">{f.description}</p>
            )}
            <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-3">
              {!f.error && <Badge>{f.caseCount} cases</Badge>}
              {f.warnings.length > 0 && (
                <Badge tone="warn" title={f.warnings.join("\n")}>
                  {f.warnings.length} warning{f.warnings.length > 1 ? "s" : ""}
                </Badge>
              )}
              <span className="ml-auto flex items-center gap-1">
                {f.id && (
                  <Link href={`/results/suite/${f.id}`} className="rounded-md p-1.5 text-faint hover:bg-hover hover:text-fg" title="Results">
                    <BarChart3 className="size-4" />
                  </Link>
                )}
                {!demo && (
                  <>
                    <Link href={`/suites/new?from=${encodeURIComponent(f.file)}`} className="rounded-md p-1.5 text-faint hover:bg-hover hover:text-fg" title="Duplicate">
                      <Copy className="size-4" />
                    </Link>
                    <button onClick={() => setConfirm(f.file)} className="rounded-md p-1.5 text-faint hover:bg-bad-soft hover:text-bad" title="Delete">
                      <Trash2 className="size-4" />
                    </button>
                  </>
                )}
                <Link href={`/suites/edit?file=${encodeURIComponent(f.file)}`} className="ml-1 inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs hover:border-line-strong">
                  <Pencil className="size-3" /> {demo ? "View" : "Edit"}
                </Link>
              </span>
            </div>
            {confirm === f.file && (
              <div className="animate-fade-up mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-bad/40 bg-bad-soft p-2.5 text-xs">
                <span className="flex-1 text-bad">Move {f.file} to suites/.trash? Past results stay.</span>
                <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={() => remove(f.file)} disabled={busy} className="border-bad/60 text-bad">
                  {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />} Delete
                </Button>
              </div>
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}
