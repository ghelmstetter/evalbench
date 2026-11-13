"use client";

import { useMemo } from "react";
import type { EChartsCoreOption } from "echarts/core";
import { axisStyle, baseOption, EChart, INK, SERIES } from "@/components/charts/EChart";

export interface TrendSeries {
  model: { id: string; name: string };
  points: { runId: string; at: number; score: number; cases: number }[];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

/** Each model's score on this suite, run by run. Colors follow the model, not its rank. */
export function TrendChart({ series }: { series: TrendSeries[] }) {
  const option = useMemo<EChartsCoreOption>(() => {
    // Stable color per model: alphabetical by ID, first eight only.
    const shown = [...series].sort((a, b) => a.model.id.localeCompare(b.model.id)).slice(0, SERIES.length);
    const base = baseOption();
    return {
      ...base,
      grid: { left: 40, right: 24, top: 16, bottom: shown.length > 1 ? 64 : 36 },
      legend: shown.length > 1 ? { bottom: 0, textStyle: { color: INK.secondary }, itemWidth: 14, itemHeight: 3, icon: "rect" } : undefined,
      tooltip: {
        ...(base.tooltip as object),
        trigger: "item",
        formatter: (d: { seriesName: string; data: { value: [number, number]; cases: number; runId: string } }) =>
          `<b>${esc(d.seriesName)}</b><br/>Score <b>${d.data.value[1]}</b> on ${d.data.cases} cases<br/><span style="color:${INK.muted}">${day(d.data.value[0])} · ${d.data.runId.slice(0, 8)}</span>`,
      },
      xAxis: { type: "time", ...axisStyle, splitLine: { show: false } },
      yAxis: { type: "value", min: 0, max: 100, ...axisStyle },
      series: shown.map((s, i) => ({
        name: s.model.name,
        type: "line",
        data: s.points.map((p) => ({ value: [p.at, Math.round(p.score * 100)], cases: p.cases, runId: p.runId })),
        lineStyle: { color: SERIES[i], width: 2 },
        itemStyle: { color: SERIES[i], borderColor: INK.surface, borderWidth: 2 },
        symbol: "circle",
        symbolSize: 9,
        emphasis: { focus: "series" },
      })),
    };
  }, [series]);
  return <EChart option={option} className="h-72" ariaLabel="Line chart of each model's score on this suite over time" />;
}
