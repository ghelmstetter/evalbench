"use client";

import { useEffect, useState } from "react";
import { Gavel, Info, Loader2, User, Users } from "lucide-react";
import { Button, Card, LabDot } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/format";

interface Row {
  modelId: string;
  name: string;
  lab: string;
  providerId: string;
  rating: number;
  lo: number;
  hi: number;
  votes: number;
  won: number;
  lost: number;
  tied: number;
}
interface Ratings {
  rows: Row[];
  votes: number;
  groups?: number;
  matrix?: Record<string, Record<string, { score: number; n: number }>>;
}
type Voter = "human" | "judges" | "all";

/** Below this many votes per model, ranges from resampling understate the uncertainty. */
const FEW = 8;

export function RatingsPanel({ suiteIds, demo }: { suiteIds: string[]; demo: boolean }) {
  const [voter, setVoter] = useState<Voter>("human");
  const [data, setData] = useState<Ratings | null>(null);
  const [reload, setReload] = useState(0);
  const [fellBack, setFellBack] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`/api/arena/ratings?voter=${voter}&suites=${encodeURIComponent(suiteIds.join(","))}`)
      .then((r) => r.json())
      .then((d: Ratings) => {
        if (!alive) return;
        // No votes of your own yet: show the judges' ratings instead of an empty table (once).
        if (voter === "human" && d.votes === 0 && !fellBack) {
          setFellBack(true);
          setVoter("judges");
          return;
        }
        setData(d);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [voter, suiteIds, reload, fellBack]);

  const rows = data?.rows ?? [];
  const lo = Math.min(...rows.map((r) => r.lo), 900);
  const hi = Math.max(...rows.map((r) => r.hi), 1100);
  const x = (v: number) => ((v - lo) / (hi - lo || 1)) * 100;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-line bg-sunken p-1 text-sm">
          {(
            [
              ["human", "Your votes", User],
              ["judges", "Judges", Gavel],
              ["all", "Both", Users],
            ] as const
          ).map(([v, label, Icon]) => (
            <button key={v} onClick={() => setVoter(v)} className={cn("flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors", voter === v ? "bg-raised font-medium text-fg shadow-sm" : "text-muted hover:text-fg")}>
              <Icon className="size-4" /> {label}
            </button>
          ))}
        </div>
        <span className="text-xs text-faint">{data ? `${data.votes} vote${data.votes === 1 ? "" : "s"}` : ""}</span>
      </div>

      <Card className="overflow-hidden">
        {!data ? (
          <div className="flex h-40 items-center justify-center text-sm text-muted">
            <Loader2 className="mr-2 size-4 animate-spin" /> Loading…
          </div>
        ) : !rows.length ? (
          <div className="p-8 text-center text-sm text-muted">{voter === "judges" ? "No judge votes yet. Let the judges vote below." : "No votes yet. Switch to Vote and pick a few winners."}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-sunken/60 text-left text-xs text-muted">
                <tr>
                  <th className="w-10 px-4 py-2.5 font-medium">#</th>
                  <th className="px-2 py-2.5 font-medium">Model</th>
                  <th className="px-3 py-2.5 text-right font-medium">Rating</th>
                  <th className="min-w-56 px-3 py-2.5 font-medium" title="The middle 95% of ratings when the votes are resampled. Overlapping ranges mean the order isn't settled.">
                    95% range
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium">Won · tied · lost</th>
                  <th className="px-4 py-2.5 text-right font-medium">Votes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r, i) => {
                  const few = r.votes < FEW;
                  return (
                    <tr key={r.modelId}>
                      <td className="tabular px-4 py-2.5 text-xs text-faint">{i + 1}</td>
                      <td className="px-2 py-2.5">
                        <span className="flex items-center gap-2 font-medium whitespace-nowrap">
                          <LabDot lab={r.lab} /> {r.name}
                        </span>
                      </td>
                      <td className="tabular px-3 py-2.5 text-right font-semibold">{r.rating}</td>
                      <td className="px-3 py-2.5">
                        <div className="relative h-4" title={few ? "Too few votes for a meaningful range" : `${r.lo}–${r.hi}`}>
                          <div className="absolute inset-x-0 top-1/2 h-px bg-line" />
                          <div className="absolute top-1/2 h-px w-px bg-line-strong" style={{ left: `${x(1000)}%`, height: 10, marginTop: -5 }} />
                          {!few && <div className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[#3987e5]/45" style={{ left: `${x(r.lo)}%`, width: `${Math.max(0.8, x(r.hi) - x(r.lo))}%` }} />}
                          <div className={cn("absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-raised", few ? "bg-faint" : "bg-[#3987e5]")} style={{ left: `${x(r.rating)}%` }} />
                        </div>
                        <div className="tabular mt-0.5 text-[10px] text-faint">{few ? `needs more votes (${r.votes}/${FEW})` : `${r.lo}–${r.hi}`}</div>
                      </td>
                      <td className="tabular px-3 py-2.5 text-right text-muted">
                        {r.won} · {r.tied} · {r.lost}
                      </td>
                      <td className="tabular px-4 py-2.5 text-right text-muted">{r.votes}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {(data?.groups ?? 1) > 1 && (
          <p className="flex items-start gap-1.5 border-t border-line bg-warn-soft px-4 py-2.5 text-xs text-warn">
            <Info className="mt-px size-3.5 shrink-0" />
            These models fall into {data!.groups} groups that have never met (image models and text models, for example), so ratings are only comparable within a group. Pick suites of one kind to see a single ranking.
          </p>
        )}
        {rows.length > 0 && (
          <p className="flex items-start gap-1.5 border-t border-line px-4 py-2.5 text-[11px] text-faint">
            <Info className="mt-px size-3 shrink-0" />
            Ratings use the Bradley–Terry model on an Elo-like scale: 1000 is average, and 200 points apart means the higher model wins about three times in four. Ties and &quot;both bad&quot; count as half a win each. The thin mark is 1000.
          </p>
        )}
      </Card>

      {data?.matrix && rows.length > 1 && <WinMatrix rows={rows} matrix={data.matrix} />}

      <JudgeVotes suiteIds={suiteIds} demo={demo} onDone={() => setReload((n) => n + 1)} />
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Head-to-head win rates                                            */
/* ---------------------------------------------------------------- */

/** Diverging: blue for winning, red for losing, gray at an even 50%. */
function winColor(rate: number) {
  const t = Math.min(1, Math.abs(rate - 0.5) * 2);
  const pole = rate >= 0.5 ? "#3987e5" : "#e66767";
  return `color-mix(in oklab, ${pole} ${Math.round(15 + t * 55)}%, #383835)`;
}

function WinMatrix({ rows, matrix }: { rows: Row[]; matrix: Record<string, Record<string, { score: number; n: number }>> }) {
  const list = rows.slice(0, 10);
  return (
    <Card className="p-5">
      <h2 className="font-semibold">Head to head</h2>
      <p className="mt-0.5 mb-3 text-xs text-faint">How often the row model beat the column model. Blue means it usually won, red that it usually lost, gray an even split.</p>
      <div className="overflow-x-auto">
        <table className="border-separate border-spacing-1 text-xs">
          <thead>
            <tr>
              <th />
              {list.map((c) => (
                <th key={c.modelId} className="max-w-20 truncate px-1 pb-1 text-left font-normal text-muted" title={c.name}>
                  {c.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.modelId}>
                <td className="pr-2 font-medium whitespace-nowrap">{r.name}</td>
                {list.map((c) => {
                  const cell = matrix[r.modelId]?.[c.modelId];
                  if (r.modelId === c.modelId) return <td key={c.modelId} className="h-8 w-14 rounded-md bg-sunken" />;
                  if (!cell) return <td key={c.modelId} className="h-8 w-14 text-center text-faint/60">–</td>;
                  const rate = cell.score / cell.n;
                  return (
                    <td key={c.modelId} className="tabular h-8 w-14 rounded-md text-center font-semibold text-fg" style={{ background: winColor(rate) }} title={`${r.name} vs ${c.name}: ${Math.round(rate * 100)}% over ${cell.n} vote${cell.n === 1 ? "" : "s"}`}>
                      {Math.round(rate * 100)}%
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ---------------------------------------------------------------- */
/* Judge votes                                                       */
/* ---------------------------------------------------------------- */

interface Plan {
  matchups: number;
  calls: number;
  judges: string[];
  worst: number;
  blocked: string | null;
}

function JudgeVotes({ suiteIds, demo, onDone }: { suiteIds: string[]; demo: boolean; onDone: () => void }) {
  const [count, setCount] = useState(20);
  const [cap, setCap] = useState("1");
  const [plan, setPlan] = useState<{ key: string; plan: Plan } | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const key = `${suiteIds.join(",")}|${count}`;

  useEffect(() => {
    let alive = true;
    fetch("/api/arena/judge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ suites: suiteIds, count }) })
      .then((r) => r.json())
      .then((d: { plan: Plan }) => alive && setPlan({ key, plan: d.plan }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key, suiteIds, count]);

  const p = plan?.key === key ? plan.plan : null;
  const run = async () => {
    setRunning(true);
    setResult(null);
    try {
      const r = await fetch("/api/arena/judge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ suites: suiteIds, count, cap: Number(cap) }) });
      const d = (await r.json()) as { result?: { votes: number; spent: number; stopped: string | null; errors: string[] }; error?: string };
      if (!r.ok || !d.result) throw new Error(d.error ?? "Judging failed");
      const x = d.result;
      setResult(`${x.votes} judge vote${x.votes === 1 ? "" : "s"} added for ${formatMoney(x.spent)}.${x.stopped ? ` ${x.stopped}` : ""}${x.errors.length ? ` Errors: ${x.errors.join("; ")}` : ""}`);
      onDone();
    } catch (err) {
      setResult(err instanceof Error ? err.message : "Judging failed");
    } finally {
      setRunning(false);
    }
  };

  return (
    <Card className="p-5">
      <h2 className="flex items-center gap-2 font-semibold">
        <Gavel className="size-4 text-muted" /> Let the judges vote
      </h2>
      <p className="mt-0.5 text-xs text-faint">
        Your judge panel votes on the matchups with the fewest judge votes. Each judge sees every pair twice, in both orders; if its pick changes with the order, it counts as a tie. Judges skip matchups involving their own lab. Judge ratings stay separate from yours.
      </p>
      <div className="mt-4 flex flex-wrap items-end gap-4">
        <label className="text-xs text-muted">
          Matchups
          <select value={count} onChange={(e) => setCount(Number(e.target.value))} className="mt-1 block h-9 rounded-lg border border-line bg-sunken px-2 text-sm text-fg focus:border-accent focus:outline-none">
            {[10, 20, 50, 100].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted">
          Cap ($)
          <input value={cap} onChange={(e) => setCap(e.target.value)} inputMode="decimal" className="tabular mt-1 block h-9 w-24 rounded-lg border border-line bg-sunken px-2 text-sm text-fg focus:border-accent focus:outline-none" />
        </label>
        <div className="min-w-48 flex-1 text-xs">
          {!p ? (
            <span className="text-faint">Estimating…</span>
          ) : p.blocked ? (
            <span className="text-warn">{p.blocked}</span>
          ) : (
            <span className="text-muted">
              {p.matchups} matchups · {p.calls} judge calls by {p.judges.join(", ")} · up to <span className="font-semibold text-fg">{formatMoney(p.worst)}</span>
              {p.worst > Number(cap) && <span className="text-warn"> (the cap will stop it early)</span>}
            </span>
          )}
        </div>
        <Button variant="primary" onClick={run} disabled={running || demo || !p || !!p.blocked || !(Number(cap) > 0)}>
          {running ? <Loader2 className="size-4 animate-spin" /> : <Gavel className="size-4" />} {running ? "Judging…" : "Start judging"}
        </Button>
      </div>
      {result && <p className="mt-3 text-sm text-muted">{result}</p>}
    </Card>
  );
}
