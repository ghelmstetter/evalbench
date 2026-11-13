"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronRight, EyeOff, Loader2, Scale, SkipForward, Swords, ThumbsDown, Trophy, Undo2 } from "lucide-react";
import { Badge, Button, Card, LabDot, PageHeader } from "@/components/ui";
import { cn } from "@/lib/cn";
import type { TellConfig } from "@/lib/tells";
import { AnswerText } from "@/app/runs/[id]/GraderResults";
import { AnswerImages, AttachmentStrip, type StoredImage } from "@/app/runs/[id]/ImageViews";
import { RatingsPanel } from "./RatingsPanel";

export interface ArenaSuite {
  id: string;
  name: string;
  category: string;
  matchups: number;
}

interface Side {
  itemId: string;
  output: string;
  images: StoredImage[] | null;
}
interface Matchup {
  suiteId: string;
  suiteName: string;
  case: { id: string; title: string; prompt: string; attachments: string[] };
  a: Side;
  b: Side;
  votesSoFar: number;
}
type Outcome = "a" | "b" | "tie" | "both_bad";
interface Reveal {
  outcome: Outcome;
  a: { name: string; lab: string };
  b: { name: string; lab: string };
}

/** Creative, writing and image suites are where votes matter most, so they're on by default. */
const DEFAULT_CATEGORIES = ["creative", "writing", "image"];

export function ArenaView({ suites, initialTab, tellConfig, demo }: { suites: ArenaSuite[]; initialTab: "vote" | "ratings"; tellConfig: TellConfig; demo: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState(initialTab);
  const [suiteIds, setSuiteIds] = useState<string[]>(() => {
    const preferred = suites.filter((s) => DEFAULT_CATEGORIES.includes(s.category)).map((s) => s.id);
    return preferred.length ? preferred : suites.map((s) => s.id);
  });

  const switchTab = (t: "vote" | "ratings") => {
    setTab(t);
    router.replace(t === "ratings" ? "/arena?tab=ratings" : "/arena", { scroll: false });
  };

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Arena"
        description="Two answers to the same prompt, names hidden. Pick the better one; the models are revealed after you vote. Votes become ratings with error ranges."
        actions={
          <div className="inline-flex rounded-lg border border-line bg-sunken p-1">
            {(["vote", "ratings"] as const).map((t) => (
              <button key={t} onClick={() => switchTab(t)} className={cn("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors", tab === t ? "bg-raised font-medium text-fg shadow-sm" : "text-muted hover:text-fg")}>
                {t === "vote" ? <Swords className="size-4" /> : <Trophy className="size-4" />}
                {t === "vote" ? "Vote" : "Ratings"}
              </button>
            ))}
          </div>
        }
      />
      <div className="space-y-5 p-4 md:p-8">
        {suites.length === 0 ? (
          <Card className="p-8 text-center">
            <Swords className="mx-auto size-8 text-faint" />
            <p className="mt-3 font-medium">Nothing to vote on yet</p>
            <p className="mt-1 text-sm text-muted">
              The arena needs at least two models that have answered the same suite.{" "}
              <Link href="/run" className="text-accent hover:underline">
                Start a run
              </Link>{" "}
              with two or more models.
            </p>
          </Card>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-muted">Suites</span>
              {suites.map((s) => {
                const on = suiteIds.includes(s.id);
                return (
                  <button
                    key={s.id}
                    onClick={() => setSuiteIds((l) => (on ? (l.length > 1 ? l.filter((x) => x !== s.id) : l) : [...l, s.id]))}
                    className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors", on ? "border-accent/60 bg-accent-soft text-fg" : "border-line text-muted hover:border-line-strong")}
                    title={`${s.matchups} possible matchups`}
                  >
                    {on && <Check className="size-3" strokeWidth={3} />}
                    {s.name}
                  </button>
                );
              })}
            </div>
            {tab === "vote" ? <VotePanel key={suiteIds.join(",")} suiteIds={suiteIds} tellConfig={tellConfig} demo={demo} onRatings={() => switchTab("ratings")} /> : <RatingsPanel suiteIds={suiteIds} demo={demo} />}
          </>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Voting                                                            */
/* ---------------------------------------------------------------- */

async function fetchMatchup(suiteIds: string[], exclude: string[]): Promise<Matchup | null> {
  const q = new URLSearchParams({ suites: suiteIds.join(","), exclude: exclude.slice(-50).join(",") });
  const r = await fetch(`/api/arena/next?${q}`);
  return ((await r.json()) as { matchup: Matchup | null }).matchup;
}

const pairOf = (m: Matchup) => (m.a.itemId < m.b.itemId ? `${m.a.itemId}|${m.b.itemId}` : `${m.b.itemId}|${m.a.itemId}`);

function VotePanel({ suiteIds, tellConfig, demo, onRatings }: { suiteIds: string[]; tellConfig: TellConfig; demo: boolean; onRatings: () => void }) {
  const [m, setM] = useState<Matchup | null | undefined>(undefined);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState(0);
  const [tells, setTells] = useState(false);
  const shownAt = useRef(0);
  // Pairs seen this session, so skipping or voting doesn't bring the same pair straight back.
  const seen = useRef<string[]>([]);
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    setReveal(null);
    setError(null);
    setM(undefined);
    try {
      const next = await fetchMatchup(suiteIds, seen.current);
      if (next) seen.current.push(pairOf(next));
      setM(next);
      shownAt.current = performance.now();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setError("Couldn't load the next matchup.");
      setM(null);
    }
  }, [suiteIds]);

  useEffect(() => {
    // Load the first matchup once; later ones load on vote or skip.
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  const vote = useCallback(
    async (outcome: Outcome) => {
      if (!m || reveal || busy || demo) return;
      setBusy(true);
      setError(null);
      try {
        const r = await fetch("/api/arena/vote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ itemA: m.a.itemId, itemB: m.b.itemId, outcome, seconds: Math.round((performance.now() - shownAt.current) / 100) / 10 }),
        });
        const d = (await r.json()) as { a: Reveal["a"]; b: Reveal["b"]; error?: string };
        if (!r.ok) throw new Error(d.error ?? "Vote failed");
        setReveal({ outcome, a: d.a, b: d.b });
        setCount((c) => c + 1);
        advanceTimer.current = setTimeout(load, 2200);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Vote failed");
      } finally {
        setBusy(false);
      }
    },
    [m, reveal, busy, demo, load],
  );

  const undo = async () => {
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    await fetch("/api/arena/undo", { method: "POST" });
    setReveal(null);
    setCount((c) => Math.max(0, c - 1));
    shownAt.current = performance.now();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey || e.altKey) return;
      if (reveal) {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          load();
        }
        return;
      }
      const map: Record<string, Outcome> = { ArrowLeft: "a", "1": "a", ArrowRight: "b", "4": "b", ArrowDown: "tie", "2": "tie", "3": "both_bad" };
      if (map[e.key]) {
        e.preventDefault();
        vote(map[e.key]);
      } else if (e.key === "s") load();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [vote, load, reveal]);

  if (m === undefined)
    return (
      <Card className="flex h-80 items-center justify-center text-sm text-muted">
        <Loader2 className="mr-2 size-4 animate-spin" /> Finding a matchup…
      </Card>
    );
  if (m === null)
    return (
      <Card className="p-8 text-center text-sm text-muted">
        {error ?? "No matchups left in these suites. Pick more suites, or run more models on them."}
      </Card>
    );

  const isImage = !!(m.a.images?.length || m.b.images?.length);
  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-faint">
              {m.suiteName} · {m.case.title}
            </div>
            <p className="mt-1.5 max-h-44 overflow-y-auto text-sm whitespace-pre-wrap">{m.case.prompt}</p>
            <AttachmentStrip paths={m.case.attachments} />
          </div>
          <div className="flex shrink-0 items-center gap-3 text-xs text-muted">
            {!isImage && (
              <label className="flex cursor-pointer items-center gap-1.5 select-none" title="Off by default, so the highlighting doesn't sway your vote">
                <input type="checkbox" checked={tells} onChange={(e) => setTells(e.target.checked)} className="accent-[var(--accent)]" />
                Highlight AI tells
              </label>
            )}
            <span className="tabular">
              {count} vote{count === 1 ? "" : "s"} this session
            </span>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {(["a", "b"] as const).map((side) => {
          const s = m[side];
          const r = reveal?.[side];
          const won = reveal && (reveal.outcome === side ? "won" : reveal.outcome === "tie" ? "tie" : reveal.outcome === "both_bad" ? "bad" : "lost");
          return (
            <Card key={side} className={cn("flex min-w-0 flex-col overflow-hidden transition-colors", won === "won" && "border-good/60", won === "lost" && "opacity-75")}>
              <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
                <span className="flex size-6 items-center justify-center rounded-md bg-sunken text-xs font-semibold">{side.toUpperCase()}</span>
                {r ? (
                  <span className="animate-fade-up flex items-center gap-2 text-sm font-medium">
                    <LabDot lab={r.lab} /> {r.name}
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-xs text-faint">
                    <EyeOff className="size-3.5" /> Hidden until you vote
                  </span>
                )}
                {won === "won" && <Badge tone="good">Your pick</Badge>}
                {won === "tie" && <Badge>Tie</Badge>}
                {won === "bad" && <Badge tone="bad">Both bad</Badge>}
              </div>
              <div className="flex-1 p-4">
                {s.images?.length ? <AnswerImages images={s.images} /> : <AnswerText output={s.output} tellConfig={tellConfig} tellsOn={tells} className="max-h-[60vh]" />}
              </div>
            </Card>
          );
        })}
      </div>

      {/* Voting bar */}
      <div className="sticky bottom-3 z-10">
        <Card className="flex flex-wrap items-center justify-center gap-2 p-3 shadow-xl">
          {reveal ? (
            <>
              <span className="text-sm text-muted">Saved. Next matchup in a moment…</span>
              <Button variant="primary" onClick={load}>
                Next <ChevronRight className="size-4" />
              </Button>
              <Button variant="ghost" onClick={undo}>
                <Undo2 className="size-4" /> Undo
              </Button>
              <Button variant="ghost" onClick={onRatings}>
                <Trophy className="size-4" /> Ratings
              </Button>
            </>
          ) : (
            <>
              <VoteButton label="A is better" keys="← or 1" onClick={() => vote("a")} disabled={busy || demo} />
              <VoteButton label="Tie" keys="↓ or 2" icon={<Scale className="size-4" />} onClick={() => vote("tie")} disabled={busy || demo} />
              <VoteButton label="Both bad" keys="3" icon={<ThumbsDown className="size-4" />} onClick={() => vote("both_bad")} disabled={busy || demo} />
              <VoteButton label="B is better" keys="→ or 4" onClick={() => vote("b")} disabled={busy || demo} />
              <Button variant="ghost" onClick={load} title="Skip (S)">
                <SkipForward className="size-4" /> Skip
              </Button>
            </>
          )}
        </Card>
        {error && <p className="mt-2 text-center text-sm text-bad">{error}</p>}
        {demo && <p className="mt-2 text-center text-xs text-faint">Voting is off in the demo.</p>}
      </div>
    </div>
  );
}

function VoteButton({ label, keys, icon, onClick, disabled }: { label: string; keys: string; icon?: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} className="group flex min-w-28 flex-col items-center rounded-lg border border-line bg-sunken px-4 py-2 transition-colors hover:border-accent/60 hover:bg-accent-soft disabled:opacity-50">
      <span className="flex items-center gap-1.5 text-sm font-medium">
        {icon}
        {label}
      </span>
      <span className="text-[10px] text-faint">{keys}</span>
    </button>
  );
}
