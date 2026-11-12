"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, AudioLines, EyeOff, FileText, Image as ImageIcon, Loader2, RefreshCw, Search, Star, Type, Video, X } from "lucide-react";
import type { Modality, ModelFamily } from "@/db/schema";
import { Badge, Button, Card, LabDot } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatDate, formatPrice, formatTokens } from "@/lib/format";
import { getLab } from "@/lib/labs";
import { FAMILY_LABELS, type ModelView } from "@/lib/model-types";
import { getProvider, PROVIDERS } from "@/lib/providers";
import { ModelDrawer } from "./ModelDrawer";

type SortKey = "name" | "provider" | "context" | "input" | "output" | "released";
interface RefreshResult {
  providerId: string;
  ok: boolean;
  skipped?: string;
  count: number;
  error?: string;
}

const PAGE = 150;

export const MODALITY_ICON: Record<Modality, typeof Type> = { text: Type, image: ImageIcon, audio: AudioLines, video: Video, file: FileText };

export function ModelBrowser({ initial, demo }: { initial: ModelView[]; demo: boolean }) {
  const router = useRouter();
  const [models, setModels] = useState(initial);
  const [query, setQuery] = useState("");
  const [availableOnly, setAvailableOnly] = useState(() => initial.some((m) => m.available));
  const [families, setFamilies] = useState<Set<ModelFamily>>(new Set());
  const [output, setOutput] = useState<"any" | "text" | "image">("any");
  const [provider, setProvider] = useState("");
  const [lab, setLab] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "released", dir: -1 });
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [results, setResults] = useState<RefreshResult[] | null>(null);

  // Keep local state in sync after a server refresh.
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setModels(initial);
  }

  const labsPresent = useMemo(() => [...new Set(models.map((m) => m.lab))].sort((a, b) => getLab(a).name.localeCompare(getLab(b).name)), [models]);
  const providersPresent = useMemo(() => PROVIDERS.filter((p) => models.some((m) => m.providerId === p.id)), [models]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const terms = q ? q.split(/\s+/) : [];
    const list = models.filter((m) => {
      if (!showHidden && m.hidden) return false;
      if (availableOnly && !m.available) return false;
      if (favoritesOnly && !m.favorite) return false;
      if (families.size && !families.has(m.family)) return false;
      if (output !== "any" && !m.outputModalities.includes(output)) return false;
      if (provider && m.providerId !== provider) return false;
      if (lab && m.lab !== lab) return false;
      if (terms.length) {
        const hay = `${m.name} ${m.modelId} ${getLab(m.lab).name} ${getProvider(m.providerId)?.name ?? ""}`.toLowerCase();
        if (!terms.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
    const val = (m: ModelView): number | string | null => {
      switch (sort.key) {
        case "name":
          return m.name.toLowerCase();
        case "provider":
          return getProvider(m.providerId)?.name ?? m.providerId;
        case "context":
          return m.contextWindow;
        case "input":
          return m.inputPrice;
        case "output":
          return m.outputPrice;
        case "released":
          return m.releasedAt;
      }
    };
    return list.sort((a, b) => {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
      const va = val(a);
      const vb = val(b);
      // Unknowns always sink to the bottom, whichever way you sort.
      if (va == null && vb == null) return a.name.localeCompare(b.name);
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir;
    });
  }, [models, query, availableOnly, favoritesOnly, families, output, provider, lab, showHidden, sort]);

  async function refreshAll() {
    setRefreshing(true);
    setResults(null);
    try {
      const res = await fetch("/api/models/refresh", { method: "POST" });
      const json = (await res.json()) as { results?: RefreshResult[] };
      setResults(json.results ?? []);
      router.refresh();
    } finally {
      setRefreshing(false);
    }
  }

  async function patch(id: string, body: object) {
    const res = await fetch(`/api/models/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Save failed");
    const { model } = (await res.json()) as { model: ModelView };
    setModels((ms) => ms.map((m) => (m.id === id ? model : m)));
    return model;
  }

  function toggleFavorite(m: ModelView) {
    setModels((ms) => ms.map((x) => (x.id === m.id ? { ...x, favorite: !x.favorite } : x)));
    patch(m.id, { favorite: !m.favorite }).catch(() => setModels((ms) => ms.map((x) => (x.id === m.id ? m : x))));
  }

  const setSortKey = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: key === "name" || key === "provider" ? 1 : -1 }));
  const selectedModel = models.find((m) => m.id === selected) ?? null;

  return (
    <div className="space-y-4 p-4 md:p-8">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(PAGE);
            }}
            placeholder="Search models, labs, providers…"
            className="h-9 w-full rounded-lg border border-line bg-raised pr-3 pl-9 text-sm placeholder:text-faint focus:border-accent focus:outline-none"
          />
        </div>
        <Select value={provider} onChange={setProvider} label="All providers" options={providersPresent.map((p) => [p.id, p.name])} />
        <Select value={lab} onChange={setLab} label="All labs" options={labsPresent.map((l) => [l, getLab(l).name])} />
        {!demo && (
          <Button variant="primary" onClick={refreshAll} disabled={refreshing}>
            {refreshing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            {refreshing ? "Refreshing…" : "Refresh all"}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Chip active={availableOnly} onClick={() => setAvailableOnly((v) => !v)}>
          Runnable with my keys
        </Chip>
        <Chip active={favoritesOnly} onClick={() => setFavoritesOnly((v) => !v)}>
          <Star className="size-3" /> Favorites
        </Chip>
        <span className="mx-1.5 h-4 w-px bg-line" />
        {(Object.keys(FAMILY_LABELS) as ModelFamily[]).map((f) => (
          <Chip
            key={f}
            active={families.has(f)}
            onClick={() =>
              setFamilies((s) => {
                const n = new Set(s);
                if (n.has(f)) n.delete(f);
                else n.add(f);
                return n;
              })
            }
          >
            {FAMILY_LABELS[f]}
          </Chip>
        ))}
        <span className="mx-1.5 h-4 w-px bg-line" />
        <Chip active={output === "text"} onClick={() => setOutput((o) => (o === "text" ? "any" : "text"))}>
          <Type className="size-3" /> Writes text
        </Chip>
        <Chip active={output === "image"} onClick={() => setOutput((o) => (o === "image" ? "any" : "image"))}>
          <ImageIcon className="size-3" /> Makes images
        </Chip>
        <span className="mx-1.5 h-4 w-px bg-line" />
        <Chip active={showHidden} onClick={() => setShowHidden((v) => !v)}>
          <EyeOff className="size-3" /> Show hidden
        </Chip>
        <span className="ml-auto text-xs text-faint tabular">
          {filtered.length} of {models.length}
        </span>
      </div>

      {results && <RefreshSummary results={results} onClose={() => setResults(null)} />}

      {/* Table */}
      {models.length === 0 ? (
        <EmptyState demo={demo} onRefresh={refreshAll} refreshing={refreshing} />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-sunken/60 text-left text-xs text-muted">
                <tr>
                  <th className="w-10 py-2.5 pl-4" />
                  <Th k="name" sort={sort} onSort={setSortKey}>
                    Model
                  </Th>
                  <Th k="provider" sort={sort} onSort={setSortKey}>
                    Provider
                  </Th>
                  <th className="px-3 py-2.5 font-medium">Type</th>
                  <th className="px-3 py-2.5 font-medium">In → Out</th>
                  <Th k="context" sort={sort} onSort={setSortKey} right>
                    Context
                  </Th>
                  <Th k="input" sort={sort} onSort={setSortKey} right>
                    Input $/M
                  </Th>
                  <Th k="output" sort={sort} onSort={setSortKey} right>
                    Output $/M
                  </Th>
                  <Th k="released" sort={sort} onSort={setSortKey} right>
                    Released
                  </Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filtered.slice(0, limit).map((m) => (
                  <tr key={m.id} onClick={() => setSelected(m.id)} className={cn("cursor-pointer transition-colors hover:bg-hover", !m.available && "opacity-55", m.hidden && "opacity-35")}>
                    <td className="py-2.5 pl-4">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!demo) toggleFavorite(m);
                        }}
                        className="text-faint hover:text-warn"
                        aria-label={m.favorite ? "Remove from favorites" : "Add to favorites"}
                      >
                        <Star className={cn("size-4", m.favorite && "fill-warn text-warn")} />
                      </button>
                    </td>
                    <td className="max-w-[22rem] px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <LabDot lab={m.lab} />
                        <span className="truncate font-medium">{m.name}</span>
                      </div>
                      <div className="truncate pl-[18px] font-mono text-[11px] text-faint">{m.modelId}</div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-muted">{getProvider(m.providerId)?.name ?? m.providerId}</td>
                    <td className="px-3 py-2.5">
                      <Badge tone={m.family === "frontier" ? "neutral" : m.family === "open-weight" ? "good" : "accent"}>{FAMILY_LABELS[m.family]}</Badge>
                    </td>
                    <td className="px-3 py-2.5">
                      <Modalities input={m.inputModalities} output={m.outputModalities} />
                    </td>
                    <td className="tabular px-3 py-2.5 text-right text-muted">{formatTokens(m.contextWindow)}</td>
                    <td className="tabular px-3 py-2.5 text-right">{m.outputModalities.includes("image") && m.imagePrice != null ? <span className="text-muted">{formatPrice(m.imagePrice)}/img</span> : formatPrice(m.inputPrice)}</td>
                    <td className="tabular px-3 py-2.5 text-right">{formatPrice(m.outputPrice)}</td>
                    <td className="tabular px-3 py-2.5 pr-4 text-right whitespace-nowrap text-muted">{formatDate(m.releasedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filtered.length === 0 && <p className="p-10 text-center text-sm text-faint">No models match these filters.</p>}
          {filtered.length > limit && (
            <div className="border-t border-line p-3 text-center">
              <Button size="sm" variant="ghost" onClick={() => setLimit((l) => l + PAGE)}>
                Show {Math.min(PAGE, filtered.length - limit)} more
              </Button>
            </div>
          )}
        </Card>
      )}

      {selectedModel && <ModelDrawer model={selectedModel} demo={demo} onClose={() => setSelected(null)} onPatch={(body) => patch(selectedModel.id, body)} />}
    </div>
  );
}

function Th({ k, sort, onSort, right, children }: { k: SortKey; sort: { key: SortKey; dir: 1 | -1 }; onSort: (k: SortKey) => void; right?: boolean; children: React.ReactNode }) {
  const active = sort.key === k;
  const Arrow = sort.dir === 1 ? ArrowUp : ArrowDown;
  return (
    <th className={cn("px-3 py-2.5 font-medium", right && "text-right")}>
      <button onClick={() => onSort(k)} className={cn("inline-flex items-center gap-1 hover:text-fg", active && "text-fg")}>
        {children}
        {active && <Arrow className="size-3" />}
      </button>
    </th>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
        active ? "border-accent/60 bg-accent-soft text-accent-strong" : "border-line text-muted hover:border-line-strong hover:text-fg",
      )}
    >
      {children}
    </button>
  );
}

function Select({ value, onChange, label, options }: { value: string; onChange: (v: string) => void; label: string; options: [string, string][] }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-9 rounded-lg border border-line bg-raised px-3 text-sm text-fg focus:border-accent focus:outline-none"
    >
      <option value="">{label}</option>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

export function Modalities({ input, output }: { input: Modality[]; output: Modality[] }) {
  const icons = (ms: Modality[]) =>
    ms.map((m) => {
      const Icon = MODALITY_ICON[m];
      return <Icon key={m} className="size-3.5" aria-label={m} />;
    });
  return (
    <span className="inline-flex items-center gap-1.5 text-muted" title={`Takes ${input.join(", ")} · makes ${output.join(", ")}`}>
      <span className="inline-flex gap-1">{icons(input)}</span>
      <span className="text-faint">→</span>
      <span className="inline-flex gap-1 text-fg">{icons(output)}</span>
    </span>
  );
}

function RefreshSummary({ results, onClose }: { results: RefreshResult[]; onClose: () => void }) {
  const ran = results.filter((r) => !r.skipped);
  const total = ran.reduce((s, r) => s + r.count, 0);
  return (
    <Card className="animate-fade-up p-4">
      <div className="flex items-start justify-between">
        <div className="text-sm font-medium">
          Found {total.toLocaleString()} models from {ran.filter((r) => r.ok).length} provider{ran.filter((r) => r.ok).length === 1 ? "" : "s"}
        </div>
        <button onClick={onClose} className="text-faint hover:text-fg" aria-label="Dismiss">
          <X className="size-4" />
        </button>
      </div>
      <ul className="mt-3 flex flex-wrap gap-2">
        {results.map((r) => {
          const local = getProvider(r.providerId)?.host === "local";
          const label = r.skipped ? "no key" : r.ok ? r.count : local ? "not running" : "failed";
          return (
            <li key={r.providerId}>
              <Badge tone={r.skipped || (!r.ok && local) ? "neutral" : r.ok ? "good" : "bad"} title={r.error}>
                {getProvider(r.providerId)?.name}: {label}
              </Badge>
            </li>
          );
        })}
      </ul>
      {ran.some((r) => !r.ok && getProvider(r.providerId)?.host !== "local") && <p className="mt-2 text-xs text-faint">Hover a failed provider for the error, or see Providers & keys.</p>}
    </Card>
  );
}

function EmptyState({ demo, onRefresh, refreshing }: { demo: boolean; onRefresh: () => void; refreshing: boolean }) {
  return (
    <Card className="flex flex-col items-center gap-3 p-14 text-center">
      <div className="text-base font-medium">No models yet</div>
      <p className="max-w-md text-sm text-muted">
        {demo
          ? "The demo's model list hasn't been bundled yet."
          : "Refresh to load OpenRouter's public catalog and the model lists of every provider you have a key for."}
      </p>
      {!demo && (
        <Button variant="primary" onClick={onRefresh} disabled={refreshing}>
          {refreshing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          Refresh models
        </Button>
      )}
    </Card>
  );
}
