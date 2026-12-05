"use client";

import { useEffect, useRef } from "react";
import {
  ColorType,
  CrosshairMode,
  createChart,
  type DeepPartial,
  type ChartOptions,
  type IChartApi,
} from "lightweight-charts";

export const LW_THEME: DeepPartial<ChartOptions> = {
  layout: {
    background: { type: ColorType.Solid, color: "transparent" },
    textColor: "#898781",
    fontFamily: "var(--font-geist-sans), system-ui, sans-serif",
    fontSize: 11,
    // required by the Lightweight Charts™ license: links to tradingview.com (see NOTICE)
    attributionLogo: true,
  },
  grid: { vertLines: { visible: false }, horzLines: { color: "#2c2c2a" } },
  rightPriceScale: { borderColor: "#383835" },
  timeScale: {
    borderColor: "#383835",
    timeVisible: true,
    secondsVisible: false,
  },
  crosshair: {
    mode: CrosshairMode.Magnet,
    vertLine: { color: "#6b6a65", labelBackgroundColor: "#2c2c2a" },
    horzLine: { color: "#6b6a65", labelBackgroundColor: "#2c2c2a" },
  },
};

/**
 * Mounts a TradingView lightweight chart and hands it to `setup`.
 * `setup` runs again whenever `deps` change; return a cleanup fn if needed.
 */
export function LwChart({
  height = 300,
  options,
  setup,
  deps,
  className,
}: {
  height?: number;
  options?: DeepPartial<ChartOptions>;
  setup: (chart: IChartApi) => void | (() => void);
  deps: unknown[];
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = createChart(ref.current, {
      ...LW_THEME,
      ...options,
      autoSize: true,
      height,
    });
    const cleanup = setup(chart);
    return () => {
      cleanup?.();
      chart.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return <div ref={ref} className={className} style={{ height }} />;
}

/** lightweight-charts needs strictly increasing second timestamps. */
export function uniqueSeconds<T extends { time: number }>(
  points: T[],
  toValue: (p: T) => number,
) {
  const out: { time: number; value: number }[] = [];
  for (const p of points) {
    const s = Math.floor(p.time / 1000);
    const last = out[out.length - 1];
    if (last && s <= last.time) {
      if (s === last.time) last.value = toValue(p);
      else out.push({ time: last.time + 1, value: toValue(p) });
    } else out.push({ time: s, value: toValue(p) });
  }
  return out;
}
