import type { RunStatus } from "@/db/schema";
import { Badge } from "./ui";

const LABEL: Record<RunStatus, [string, "neutral" | "accent" | "good" | "warn" | "bad"]> = {
  queued: ["Queued", "neutral"],
  running: ["Running", "accent"],
  completed: ["Completed", "good"],
  cancelled: ["Cancelled", "neutral"],
  budget_stopped: ["Stopped at limit", "warn"],
  interrupted: ["Interrupted", "warn"],
  failed: ["Failed", "bad"],
};

export function RunStatusBadge({ status }: { status: RunStatus }) {
  const [label, tone] = LABEL[status] ?? [status, "neutral"];
  return (
    <Badge tone={tone}>
      {status === "running" && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
      {label}
    </Badge>
  );
}

/** Green → amber → red for a 0–1 score. */
export function scoreColor(score: number | null | undefined): string {
  if (score == null) return "var(--fg-faint)";
  if (score >= 0.999) return "var(--good)";
  if (score >= 0.5) return "color-mix(in oklab, var(--good) 45%, var(--warn))";
  if (score > 0) return "var(--warn)";
  return "var(--bad)";
}
