"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Columns2, Maximize2, X, ZoomIn, ZoomOut } from "lucide-react";
import { scoreColor } from "@/components/run-ui";
import { LabDot } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatMoney, formatMs } from "@/lib/format";

export interface StoredImage {
  file: string;
  mediaType: string;
  width: number | null;
  height: number | null;
  bytes: number;
}

/** One image in a run, with what it needs for captions. */
export interface GalleryEntry {
  key: string;
  itemId: string;
  image: StoredImage;
  modelId: string;
  modelName: string;
  lab: string;
  suiteId: string;
  caseId: string;
  caseTitle: string;
  prompt: string;
  repeat: number;
  score: number | null;
  cost: number | null;
  latencyMs: number | null;
  graders: { type: string; id: string; pass: boolean; score: number; failed: boolean }[];
}

export const imageUrl = (img: Pick<StoredImage, "file">) => `/api/images/${img.file}`;
export const attachmentUrl = (path: string) => `/api/attachments?path=${encodeURIComponent(path)}`;

const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);

const GRADER_NAMES: Record<string, string> = { judge: "Judges", "image-text": "Text in image", "image-size": "Size", "ai-tells": "AI tells", "code-tests": "Tests", repetition: "Repeated phrases" };

/** A grader's display name: its own ID when the suite gave one, else a readable type. */
export function graderLabel(type: string, id: string): string {
  const auto = id.startsWith(`${type}-`) && /^\d+$/.test(id.slice(type.length + 1));
  return auto ? (GRADER_NAMES[type] ?? type) : id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
}

/* ---------------------------------------------------------------- */
/* Gallery: cases down, models across                                */
/* ---------------------------------------------------------------- */

export function Gallery({
  entries,
  models,
  cases,
  pending,
  onOpen,
}: {
  entries: GalleryEntry[];
  models: { id: string; name: string; lab: string }[];
  cases: { suiteId: string; id: string; title: string; prompt: string }[];
  /** Items still waiting or running, by model|suite|case, for placeholders. */
  pending: Map<string, "pending" | "running" | "error">;
  onOpen: (key: string) => void;
}) {
  const byCell = useMemo(() => {
    const m = new Map<string, GalleryEntry[]>();
    for (const e of entries) {
      const k = `${e.modelId}|${e.suiteId}|${e.caseId}`;
      m.set(k, [...(m.get(k) ?? []), e]);
    }
    return m;
  }, [entries]);
  const cols = models.filter((m) => cases.some((c) => byCell.has(`${m.id}|${c.suiteId}|${c.id}`) || pending.has(`${m.id}|${c.suiteId}|${c.id}`)));

  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-2">
        <thead>
          <tr>
            <th />
            {cols.map((m) => (
              <th key={m.id} className="px-1 text-left text-sm font-medium whitespace-nowrap">
                <span className="flex items-center gap-2">
                  <LabDot lab={m.lab} /> {m.name}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cases.map((c) => (
            <tr key={`${c.suiteId}|${c.id}`}>
              <td className="w-44 min-w-36 pr-2 align-top">
                <div className="text-sm font-medium">{c.title}</div>
                <p className="mt-1 line-clamp-4 text-xs text-faint" title={c.prompt}>
                  {c.prompt}
                </p>
              </td>
              {cols.map((m) => {
                const k = `${m.id}|${c.suiteId}|${c.id}`;
                const es = byCell.get(k) ?? [];
                const state = pending.get(k);
                const e = es[0];
                return (
                  <td key={m.id} className="align-top">
                    {e ? (
                      <button onClick={() => onOpen(e.key)} className="group block w-52 overflow-hidden rounded-lg border border-line bg-sunken text-left transition-colors hover:border-line-strong focus-visible:border-accent focus-visible:outline-none">
                        <div className="relative flex h-40 items-center justify-center bg-[#0b0b0f]">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={imageUrl(e.image)} alt={`${m.name}: ${c.title}`} loading="lazy" className="max-h-full max-w-full object-contain transition-transform duration-300 group-hover:scale-[1.03]" />
                          {es.length > 1 && <span className="absolute top-1.5 right-1.5 rounded bg-black/60 px-1.5 text-[11px] text-white">+{es.length - 1}</span>}
                          <Maximize2 className="absolute right-1.5 bottom-1.5 size-4 text-white/0 transition-colors group-hover:text-white/80" />
                        </div>
                        <div className="flex items-center gap-2 px-2 py-1.5 text-xs">
                          <span className="tabular font-semibold" style={{ color: scoreColor(e.score) }}>
                            {pct(e.score)}
                          </span>
                          <GraderDots graders={e.graders} />
                          <span className="tabular ml-auto text-faint">{formatMoney(e.cost)}</span>
                        </div>
                      </button>
                    ) : (
                      <div className={cn("flex h-[11.4rem] w-52 items-center justify-center rounded-lg border border-dashed border-line text-xs text-faint", state === "running" && "animate-pulse border-accent/50 text-accent")}>
                        {state === "running" ? "Drawing…" : state === "error" ? <span className="text-bad">Failed</span> : state === "pending" ? "Waiting" : "Skipped"}
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function GraderDots({ graders }: { graders: GalleryEntry["graders"] }) {
  return (
    <span className="flex items-center gap-1">
      {graders.map((g) => (
        <span
          key={g.id}
          title={`${graderLabel(g.type, g.id)}${g.failed ? " (didn't run)" : `: ${pct(g.score)}`}`}
          className={cn("size-1.5 rounded-full", g.failed && "bg-line")}
          style={g.failed ? undefined : { background: scoreColor(g.score) }}
        />
      ))}
    </span>
  );
}

/* ---------------------------------------------------------------- */
/* Lightbox with zoom and a compare slider                           */
/* ---------------------------------------------------------------- */

export function Lightbox({ entries, openKey, onClose, onChange }: { entries: GalleryEntry[]; openKey: string; onClose: () => void; onChange: (key: string) => void }) {
  const i = Math.max(0, entries.findIndex((e) => e.key === openKey));
  const e = entries[i];
  const [zoom, setZoom] = useState(false);
  const [compareKey, setCompareKey] = useState<string | null>(null);
  const [split, setSplit] = useState(50);

  const go = useCallback(
    (d: number) => {
      if (!entries.length) return;
      setZoom(false);
      onChange(entries[(i + d + entries.length) % entries.length].key);
    },
    [entries, i, onChange],
  );

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
      else if (ev.key === "ArrowRight") go(1);
      else if (ev.key === "ArrowLeft") go(-1);
      else if (ev.key === "z") setZoom((z) => !z);
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [go, onClose]);

  // Other answers to the same case, for side-by-side comparison.
  const siblings = entries.filter((x) => x.suiteId === e?.suiteId && x.caseId === e?.caseId && x.key !== e?.key);
  const other = compareKey ? entries.find((x) => x.key === compareKey && x.caseId === e?.caseId) : undefined;

  if (!e) return null;
  // A portal, so a transformed ancestor (the page's fade-in) can't trap the fixed overlay.
  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-black/90 backdrop-blur-sm md:flex-row" role="dialog" aria-modal="true" aria-label="Image viewer">
      {/* Image area */}
      <div className="relative min-h-0 flex-1">
        <div className={cn("absolute inset-0", zoom && !other ? "overflow-auto" : "flex items-center justify-center p-4 md:p-10")}>
          {other ? (
            <CompareView left={e} right={other} split={split} onSplit={setSplit} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imageUrl(e.image)}
              alt={`${e.modelName}: ${e.caseTitle}`}
              onClick={() => setZoom((z) => !z)}
              className={cn("select-none", zoom ? "max-w-none cursor-zoom-out" : "max-h-full max-w-full cursor-zoom-in object-contain shadow-2xl")}
            />
          )}
        </div>
        <button onClick={() => go(-1)} className="absolute top-1/2 left-2 -translate-y-1/2 rounded-full bg-white/10 p-2 text-white hover:bg-white/20" aria-label="Previous image">
          <ChevronLeft className="size-6" />
        </button>
        <button onClick={() => go(1)} className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full bg-white/10 p-2 text-white hover:bg-white/20" aria-label="Next image">
          <ChevronRight className="size-6" />
        </button>
        <div className="absolute top-3 left-3 flex gap-2">
          {!other && (
            <button onClick={() => setZoom((z) => !z)} className="flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs text-white hover:bg-white/20">
              {zoom ? <ZoomOut className="size-4" /> : <ZoomIn className="size-4" />} {zoom ? "Fit" : "Actual size"}
            </button>
          )}
          <span className="rounded-lg bg-white/10 px-2.5 py-1.5 text-xs text-white/80 tabular">
            {i + 1} / {entries.length}
          </span>
        </div>
      </div>

      {/* Details */}
      <aside className="max-h-[45vh] w-full shrink-0 overflow-y-auto border-t border-white/10 bg-raised p-5 md:max-h-none md:w-80 md:border-t-0 md:border-l">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-medium">
              <LabDot lab={e.lab} /> {e.modelName}
            </div>
            <div className="mt-0.5 text-xs text-faint">
              {e.caseTitle}
              {e.repeat > 0 && ` · answer ${e.repeat + 1}`}
            </div>
          </div>
          <button onClick={onClose} className="text-faint hover:text-fg" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>
        <p className="mt-3 text-sm text-muted">{e.prompt}</p>

        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
          <dt className="text-faint">Score</dt>
          <dd className="tabular font-semibold" style={{ color: scoreColor(e.score) }}>
            {pct(e.score)}
          </dd>
          <dt className="text-faint">Cost</dt>
          <dd className="tabular">{formatMoney(e.cost)}</dd>
          <dt className="text-faint">Time</dt>
          <dd className="tabular">{formatMs(e.latencyMs)}</dd>
          <dt className="text-faint">Size</dt>
          <dd className="tabular">
            {e.image.width && e.image.height ? `${e.image.width} × ${e.image.height}` : "—"} · {Math.round(e.image.bytes / 1024)} KB
          </dd>
        </dl>

        {e.graders.length > 0 && (
          <ul className="mt-4 space-y-1.5 text-xs">
            {e.graders.map((g) => (
              <li key={g.id} className="flex items-center gap-2">
                <span className={cn("size-2 rounded-full", g.failed && "bg-line")} style={g.failed ? undefined : { background: scoreColor(g.score) }} />
                <span className="text-muted">{graderLabel(g.type, g.id)}</span>
                <span className="tabular ml-auto">{g.failed ? "didn't run" : pct(g.score)}</span>
              </li>
            ))}
          </ul>
        )}

        {siblings.length > 0 && (
          <div className="mt-5">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted">
              <Columns2 className="size-3.5" /> Compare with
            </div>
            <div className="grid grid-cols-3 gap-2">
              {siblings.map((s) => (
                <button
                  key={s.key}
                  onClick={() => {
                    setZoom(false);
                    setCompareKey(compareKey === s.key ? null : s.key);
                  }}
                  title={s.modelName}
                  className={cn("overflow-hidden rounded-md border bg-[#0b0b0f]", compareKey === s.key ? "border-accent" : "border-line hover:border-line-strong")}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={imageUrl(s.image)} alt={s.modelName} className="aspect-square w-full object-cover" />
                  <div className="truncate px-1 py-0.5 text-[10px] text-muted">{s.modelName}</div>
                </button>
              ))}
            </div>
            {other && <p className="mt-2 text-[11px] text-faint">Drag the handle to compare. Left: {e.modelName}. Right: {other.modelName}.</p>}
          </div>
        )}
        <p className="mt-5 text-[11px] text-faint">← → to move between images · Z to zoom · Esc to close</p>
      </aside>
    </div>,
    document.body,
  );
}

function CompareView({ left, right, split, onSplit }: { left: GalleryEntry; right: GalleryEntry; split: number; onSplit: (n: number) => void }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const drag = (clientX: number) => {
    if (!box) return;
    const r = box.getBoundingClientRect();
    onSplit(Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)));
  };
  return (
    <div
      ref={setBox}
      className="relative aspect-square max-h-full w-full max-w-[min(100%,80vh)] cursor-ew-resize touch-none select-none"
      onPointerDown={(ev) => {
        (ev.target as HTMLElement).setPointerCapture?.(ev.pointerId);
        drag(ev.clientX);
      }}
      onPointerMove={(ev) => ev.buttons && drag(ev.clientX)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={imageUrl(right.image)} alt={right.modelName} className="absolute inset-0 h-full w-full object-contain" draggable={false} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={imageUrl(left.image)} alt={left.modelName} className="absolute inset-0 h-full w-full object-contain" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} draggable={false} />
      <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.4)]" style={{ left: `${split}%` }}>
        <div className="absolute top-1/2 left-1/2 flex size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-black shadow-lg">
          <Columns2 className="size-4" />
        </div>
      </div>
      <span className="absolute top-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">{left.modelName}</span>
      <span className="absolute top-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">{right.modelName}</span>
      <input type="range" min={0} max={100} value={split} onChange={(ev) => onSplit(Number(ev.target.value))} className="sr-only" aria-label="Comparison split" />
    </div>
  );
}

/** The image(s) a task produced, inline in the answer panel. */
export function AnswerImages({ images, onOpen }: { images: StoredImage[]; onOpen?: (i: number) => void }) {
  return (
    <div className="flex flex-wrap gap-3">
      {images.map((img, i) => (
        <button key={img.file} onClick={() => onOpen?.(i)} className="group relative overflow-hidden rounded-lg border border-line bg-[#0b0b0f]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageUrl(img)} alt="Generated image" className="max-h-80 max-w-full object-contain" />
          <span className="absolute right-2 bottom-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white tabular">
            {img.width && img.height ? `${img.width}×${img.height}` : ""}
          </span>
        </button>
      ))}
    </div>
  );
}

/** Images the case sent with its prompt. */
export function AttachmentStrip({ paths }: { paths: string[] }) {
  if (!paths.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {paths.map((p) => (
        <a key={p} href={attachmentUrl(p)} target="_blank" rel="noreferrer" className="overflow-hidden rounded-md border border-line bg-white" title={p}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={attachmentUrl(p)} alt={p} className="h-28 w-auto object-contain" />
        </a>
      ))}
    </div>
  );
}
