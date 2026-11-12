"use client";

import { Fragment, useMemo } from "react";
import { cn } from "@/lib/cn";
import type { TellConfig, TellReport } from "@/lib/tells";

/** One hue per category, shared by highlights, chips and charts. */
export const CATEGORY_COLOR: Record<string, string> = {
  vocabulary: "#f5b84b",
  construction: "#f2667a",
  framing: "#a597ff",
  "cover-letter": "#3ecf8e",
  formatting: "#22d3ee",
  rhythm: "#f472b6",
};
export const categoryColor = (c: string) => CATEGORY_COLOR[c] ?? "#9aa3b5";

/** Text with each tell underlined in its category's color; hover for why. */
export function TellHighlight({ text, report, config, focusRule, className }: { text: string; report: TellReport; config: TellConfig; focusRule?: string | null; className?: string }) {
  const ruleById = useMemo(() => new Map(report.rules.map((r) => [r.id, r])), [report]);
  const parts = useMemo(() => {
    const out: { text: string; hit?: TellReport["hits"][number] }[] = [];
    let pos = 0;
    for (const h of report.hits) {
      if (h.start < pos) continue; // overlapping hit: keep the first
      if (h.start > pos) out.push({ text: text.slice(pos, h.start) });
      out.push({ text: text.slice(h.start, h.end), hit: h });
      pos = h.end;
    }
    if (pos < text.length) out.push({ text: text.slice(pos) });
    return out;
  }, [text, report]);

  return (
    <div className={cn("leading-relaxed whitespace-pre-wrap", className)}>
      {parts.map((p, i) => {
        if (!p.hit) return <Fragment key={i}>{p.text}</Fragment>;
        const rule = ruleById.get(p.hit.ruleId);
        const color = categoryColor(rule?.category ?? "");
        const dim = focusRule && focusRule !== p.hit.ruleId;
        return (
          <mark
            key={i}
            title={`${rule?.label ?? p.hit.ruleId}${config.categories[rule?.category ?? ""] ? ` · ${config.categories[rule!.category]}` : ""}${p.hit.counted ? "" : " · within normal use"}\n${rule?.why ?? ""}`}
            className={cn("rounded-[3px] px-px text-inherit transition-opacity", dim && "opacity-40")}
            style={{
              background: p.hit.counted ? `color-mix(in oklab, ${color} 22%, transparent)` : "transparent",
              boxShadow: `inset 0 -2px 0 ${p.hit.counted ? color : `color-mix(in oklab, ${color} 45%, transparent)`}`,
            }}
          >
            {p.text}
          </mark>
        );
      })}
    </div>
  );
}
