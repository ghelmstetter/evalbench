"use client";

import { useMemo } from "react";
import type { EChartsCoreOption } from "echarts/core";
import { axisStyle, baseOption, EChart, INK, SERIES } from "@/components/charts/EChart";
import { formatMoney } from "@/lib/format";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const pct = (x: number) => Math.round(x * 100);

/* ---------------------------------------------------------------- */
/* Cost vs quality, with the frontier                                */
/* ---------------------------------------------------------------- */

export interface CostPoint {
  id: string;
  name: string;
  cost: number;
  score: number;
  note?: string;
}

/** Models no other model beats on both price and score, cheapest first. */
export function frontier(points: CostPoint[]): CostPoint[] {
  const sorted = [...points].sort((a, b) => a.cost - b.cost || b.score - a.score);
  const out: CostPoint[] = [];
  let best = -Infinity;
  for (const p of sorted)
    if (p.score > best + 1e-9) {
      out.push(p);
      best = p.score;
    }
  return out;
}

export function CostQualityChart({ points, height = "h-80" }: { points: CostPoint[]; height?: string }) {
  const option = useMemo<EChartsCoreOption>(() => {
    const front = frontier(points);
    const onFront = new Set(front.map((p) => p.id));
    // A log axis can't show $0, so free models sit at a floor and say so.
    const positive = points.map((p) => p.cost).filter((c) => c > 0);
    const floor = positive.length ? Math.min(...positive) / 3 : 1e-6;
    const x = (c: number) => (c > 0 ? c : floor);
    const datum = (p: CostPoint) => ({ value: [x(p.cost), pct(p.score)], name: p.name, p });
    const tip = (p: CostPoint) =>
      `<b>${esc(p.name)}</b><br/>Score <b>${pct(p.score)}</b><br/>Cost per task <b>${p.cost > 0 ? formatMoney(p.cost) : "free"}</b>${p.note ? `<br/><span style="color:${INK.muted}">${esc(p.note)}</span>` : ""}${onFront.has(p.id) ? `<br/><span style="color:${SERIES[0]}">On the frontier</span>` : ""}`;
    return {
      ...baseOption(),
      grid: { left: 44, right: 24, top: 36, bottom: 44 },
      legend: { top: 0, right: 0, textStyle: { color: INK.secondary }, itemWidth: 10, itemHeight: 10, data: ["Best for the money", "Others"] },
      tooltip: { ...(baseOption().tooltip as object), trigger: "item", formatter: (d: { data: { p: CostPoint } }) => tip(d.data.p) },
      xAxis: {
        type: "log",
        name: "Cost per task (log scale)",
        nameLocation: "middle",
        nameGap: 28,
        ...axisStyle,
        splitLine: { show: false },
        axisLabel: { ...axisStyle.axisLabel, formatter: (v: number) => (v <= floor * 1.0001 && positive.length < points.length ? "free" : formatMoney(v)) },
      },
      yAxis: { type: "value", min: 0, max: 100, name: "Score", nameGap: 12, ...axisStyle },
      series: [
        {
          name: "Others",
          type: "scatter",
          symbolSize: 9,
          itemStyle: { color: INK.recessive, borderColor: INK.surface, borderWidth: 2 },
          data: points.filter((p) => !onFront.has(p.id)).map(datum),
          emphasis: { scale: 1.4, itemStyle: { color: INK.secondary } },
        },
        {
          name: "Best for the money",
          type: "line",
          data: front.map(datum),
          lineStyle: { color: SERIES[0], width: 2, type: "dashed" },
          itemStyle: { color: SERIES[0], borderColor: INK.surface, borderWidth: 2 },
          symbol: "circle",
          symbolSize: 11,
          label: { show: front.length <= 6, position: "top", color: INK.primary, fontSize: 11, formatter: (d: { name: string }) => d.name },
          labelLayout: { hideOverlap: true },
          emphasis: { scale: 1.3 },
          z: 3,
        },
      ],
    };
  }, [points]);
  return <EChart option={option} className={height} ariaLabel="Scatter chart of score against cost per task, with the best-value frontier highlighted" />;
}

/* ---------------------------------------------------------------- */
/* Radar (or grouped bars when there are fewer than three suites)    */
/* ---------------------------------------------------------------- */

export interface ProfileModel {
  id: string;
  name: string;
  slot: number;
  scores: (number | null)[];
}

export function ProfileChart({ models: allModels, suites: allSuites }: { models: ProfileModel[]; suites: { id: string; name: string }[] }) {
  const option = useMemo<EChartsCoreOption>(() => {
    const base = baseOption();
    const legend = { bottom: 0, textStyle: { color: INK.secondary }, itemWidth: 10, itemHeight: 10, data: allModels.map((m) => m.name) };
    // A radar can't show a gap, and drawing "not run" as 0 would read as a bad score.
    // So it uses only suites every model ran; with fewer than three of those, bars (which can show gaps) take over.
    const shared = allSuites.map((s, i) => ({ s, i })).filter(({ i }) => allModels.every((m) => m.scores[i] != null));
    const radar = shared.length >= 3;
    const suites = radar ? shared.map((x) => x.s) : allSuites;
    const models = radar ? allModels.map((m) => ({ ...m, scores: shared.map((x) => m.scores[x.i]) })) : allModels;
    if (radar)
      return {
        ...base,
        legend,
        tooltip: { ...(base.tooltip as object), trigger: "item" },
        radar: {
          indicator: suites.map((s) => ({ name: s.name, max: 100 })),
          radius: "62%",
          center: ["50%", "46%"],
          splitNumber: 4,
          axisName: { color: INK.secondary, fontSize: 11 },
          splitLine: { lineStyle: { color: INK.grid } },
          splitArea: { show: false },
          axisLine: { lineStyle: { color: INK.grid } },
        },
        series: [
          {
            type: "radar",
            symbolSize: 6,
            data: models.map((m) => ({
              name: m.name,
              value: m.scores.map((s) => (s == null ? 0 : pct(s))),
              lineStyle: { color: SERIES[m.slot], width: 2 },
              itemStyle: { color: SERIES[m.slot] },
              areaStyle: { color: SERIES[m.slot], opacity: 0.08 },
            })),
          },
        ],
      };
    return {
      ...base,
      legend,
      grid: { left: 110, right: 24, top: 12, bottom: 44 },
      tooltip: { ...(base.tooltip as object), trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: "rgba(255,255,255,0.03)" } } },
      xAxis: { type: "value", min: 0, max: 100, ...axisStyle },
      yAxis: { type: "category", data: suites.map((s) => s.name), ...axisStyle, axisLabel: { ...axisStyle.axisLabel, color: INK.secondary } },
      series: models.map((m) => ({
        name: m.name,
        type: "bar",
        barMaxWidth: 14,
        barGap: "20%",
        itemStyle: { color: SERIES[m.slot], borderRadius: [0, 4, 4, 0] },
        data: m.scores.map((s) => (s == null ? null : pct(s))),
      })),
    };
  }, [allModels, allSuites]);
  return <EChart option={option} className="h-80" ariaLabel="Chart comparing each model's score on each suite" />;
}

/* ---------------------------------------------------------------- */
/* Distribution of case scores                                       */
/* ---------------------------------------------------------------- */

function quantile(sorted: number[], q: number) {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function DistributionChart({ models }: { models: { id: string; name: string; scores: number[] }[] }) {
  const option = useMemo<EChartsCoreOption>(() => {
    const list = models.filter((m) => m.scores.length > 0);
    const names = list.map((m) => m.name);
    const boxes = list.map((m) => {
      const s = [...m.scores].sort((a, b) => a - b).map(pct);
      return [s[0], quantile(s, 0.25), quantile(s, 0.5), quantile(s, 0.75), s[s.length - 1]];
    });
    // Each case as a dot, spread a little vertically so ties stay visible.
    const dots = list.flatMap((m, i) => m.scores.map((v, j) => ({ value: [pct(v), i + (((j * 37) % 11) / 11 - 0.5) * 0.36], m: m.name })));
    const base = baseOption();
    return {
      ...base,
      grid: { left: 110, right: 24, top: 12, bottom: 36 },
      tooltip: {
        ...(base.tooltip as object),
        trigger: "item",
        formatter: (d: { seriesType: string; dataIndex: number; data: { value: number[]; m?: string } }) => {
          if (d.seriesType === "boxplot") {
            const b = boxes[d.dataIndex];
            return `<b>${esc(names[d.dataIndex])}</b><br/>Median <b>${Math.round(b[2])}</b><br/>Middle half ${Math.round(b[1])}–${Math.round(b[3])}<br/>Range ${b[0]}–${b[4]}<br/><span style="color:${INK.muted}">${list[d.dataIndex].scores.length} cases</span>`;
          }
          return `${esc(d.data.m ?? "")}: one case scored <b>${d.data.value[0]}</b>`;
        },
      },
      xAxis: { type: "value", min: 0, max: 100, name: "Case score", nameLocation: "middle", nameGap: 24, ...axisStyle },
      yAxis: { type: "category", data: names, inverse: true, ...axisStyle, splitLine: { show: false }, axisLabel: { ...axisStyle.axisLabel, color: INK.secondary } },
      series: [
        {
          type: "boxplot",
          data: boxes,
          boxWidth: [8, 18],
          itemStyle: { color: "rgba(57,135,229,0.18)", borderColor: SERIES[0], borderWidth: 1.5 },
          emphasis: { itemStyle: { borderColor: "#86b6ef" } },
        },
        {
          type: "scatter",
          data: dots,
          symbolSize: 5,
          itemStyle: { color: INK.secondary, opacity: 0.55 },
          z: 3,
        },
      ],
    };
  }, [models]);
  const h = Math.max(160, 48 + models.length * 34);
  return (
    <div style={{ height: h }}>
      <EChart option={option} className="h-full" ariaLabel="Box plot of each model's case scores" />
    </div>
  );
}
