"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui";
import type { ProviderDef, ProviderSetup } from "@/lib/providers";
import { timeAgo } from "@/lib/format";

interface Row {
  provider: ProviderDef;
  setup: ProviderSetup;
  status: { ok: boolean; error: string | null; modelCount: number; lastRefreshAt: number } | null;
}

const GROUPS: { host: ProviderDef["host"]; title: string; blurb: string }[] = [
  { host: "lab", title: "Labs", blurb: "Model makers selling their own models." },
  { host: "aggregator", title: "Aggregator", blurb: "One key for models from every lab." },
  { host: "open-weight-host", title: "Open-weight hosts", blurb: "Fast, cheap hosting for open models, and fine-tuning." },
  { host: "local", title: "Local", blurb: "Models on this machine or another on your network. No key needed, just a running server." },
];

export function ProviderList({ rows, demo }: { rows: Row[]; demo: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function refresh(id: string) {
    setBusy(id);
    try {
      await fetch(`/api/models/refresh?provider=${encodeURIComponent(id)}`, { method: "POST" });
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-8">
      {GROUPS.map((g) => (
        <section key={g.host}>
          <div className="mb-3 flex items-baseline gap-3">
            <h2 className="font-semibold">{g.title}</h2>
            <span className="text-xs text-faint">{g.blurb}</span>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            {rows
              .filter((r) => r.provider.host === g.host)
              .map((r) => (
                <ProviderCard key={r.provider.id} row={r} demo={demo} busy={busy === r.provider.id} onRefresh={() => refresh(r.provider.id)} />
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function ProviderCard({ row, demo, busy, onRefresh }: { row: Row; demo: boolean; busy: boolean; onRefresh: () => void }) {
  const { provider: p, setup, status } = row;
  const local = p.host === "local";

  let badge: React.ReactNode;
  if (demo) badge = <Badge>Demo</Badge>;
  else if (status && !status.ok && (setup.configured || p.id === "openrouter")) badge = local ? <Badge tone="warn">Not running</Badge> : <Badge tone="bad">Error</Badge>;
  else if (setup.configured && status?.ok) badge = <Badge tone="good">Connected</Badge>;
  else if (setup.configured) badge = <Badge tone="accent">{local ? "Not checked" : "Key set"}</Badge>;
  else badge = <Badge>No key</Badge>;

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-medium">{p.name}</span>
            {badge}
          </div>
          <p className="mt-1 text-xs text-muted">{p.blurb}</p>
        </div>
        {!demo && (setup.configured || p.id === "openrouter") && (
          <Button size="sm" variant="ghost" onClick={onRefresh} disabled={busy} title="Fetch this provider's models">
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            Refresh
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-faint">
        {p.keyEnv && (
          <span>
            Key: <code className="font-mono text-muted">{p.keyEnv}</code>
          </span>
        )}
        {p.baseUrlEnv && (
          <span>
            URL: <code className="font-mono text-muted">{setup.baseUrl}</code> <span className="text-faint">(set {p.baseUrlEnv} to change)</span>
          </span>
        )}
        {status?.ok && (
          <span>
            {status.modelCount} models · {timeAgo(status.lastRefreshAt)}
          </span>
        )}
        {p.keyUrl && (
          <a href={p.keyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-fg">
            {local ? "Download" : "Get a key"} <ExternalLink className="size-3" />
          </a>
        )}
      </div>

      {status && !status.ok && status.error && (
        <p className="rounded-md bg-bad-soft px-2.5 py-1.5 font-mono text-[11px] break-words text-bad">{status.error}</p>
      )}
    </Card>
  );
}
