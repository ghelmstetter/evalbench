"use client";

import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, BoxplotChart, LineChart, RadarChart, ScatterChart } from "echarts/charts";
import { GridComponent, LegendComponent, MarkLineComponent, RadarComponent, TooltipComponent } from "echarts/components";
import { SVGRenderer } from "echarts/renderers";
import type { EChartsCoreOption } from "echarts/core";
import { cn } from "@/lib/cn";

// Only the pieces the app uses, so the bundle stays small.
echarts.use([BarChart, BoxplotChart, LineChart, RadarChart, ScatterChart, GridComponent, LegendComponent, MarkLineComponent, RadarComponent, TooltipComponent, SVGRenderer]);

/**
 * Chart colors, validated for the dark card surface (#12151c): eight
 * categorical slots in fixed order, all passing lightness, chroma, CVD and
 * 3:1 contrast checks. Assign them in this order, never cycled or by rank.
 */
export const SERIES = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9", "#e66767"];

/** Chart chrome, matching the app's tokens. */
export const INK = {
  primary: "#e8eaf0",
  secondary: "#9aa3b5",
  muted: "#636c7e",
  grid: "#1e232d",
  axis: "#303746",
  surface: "#12151c",
  /** Points that aren't the story: present but recessive. */
  recessive: "#4a5263",
};

/** Shared defaults: system sans, recessive axes, hover tooltips. */
export function baseOption(): EChartsCoreOption {
  return {
    backgroundColor: "transparent",
    textStyle: { color: INK.secondary, fontSize: 12 },
    animationDuration: 500,
    tooltip: {
      backgroundColor: INK.surface,
      borderColor: INK.axis,
      borderWidth: 1,
      padding: [8, 10],
      textStyle: { color: INK.primary, fontSize: 12 },
      extraCssText: "border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,0.4);",
    },
  };
}

export const axisStyle = {
  axisLine: { lineStyle: { color: INK.axis } },
  axisTick: { show: false },
  axisLabel: { color: INK.muted, fontSize: 11 },
  splitLine: { lineStyle: { color: INK.grid } },
  nameTextStyle: { color: INK.muted, fontSize: 11 },
};

export function EChart({ option, className, ariaLabel }: { option: EChartsCoreOption; className?: string; ariaLabel: string }) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const font = useRef("system-ui, sans-serif");

  useEffect(() => {
    if (!el.current) return;
    // SVG text can't read CSS variables, so pass the page's resolved font family.
    font.current = getComputedStyle(el.current).fontFamily || font.current;
    const c = echarts.init(el.current, null, { renderer: "svg" });
    chart.current = c;
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    const ts = (option.textStyle ?? {}) as Record<string, unknown>;
    chart.current?.setOption({ ...option, textStyle: { ...ts, fontFamily: font.current } }, true);
  }, [option]);

  return <div ref={el} role="img" aria-label={ariaLabel} className={cn("h-72 w-full", className)} />;
}
