"use client";

import {
  AreaSeries,
  BaselineSeries,
  LineSeries,
  createSeriesMarkers,
  type UTCTimestamp,
} from "lightweight-charts";
import type { CurvePoint } from "@/core/journal/stats";
import { LwChart, uniqueSeconds } from "./lw-chart";

const ts = (d: { time: number; value: number }) => ({
  ...d,
  time: d.time as UTCTimestamp,
});

/** Cumulative realised P&L, baseline at 0. Unaffected by deposits/withdrawals. */
export function PnlChart({
  curve,
  height = 320,
}: {
  curve: CurvePoint[];
  height?: number;
}) {
  return (
    <LwChart
      height={height}
      deps={[curve]}
      setup={(chart) => {
        const s = chart.addSeries(BaselineSeries, {
          baseValue: { type: "price", price: 0 },
          topLineColor: "#22b573",
          topFillColor1: "rgba(34,181,115,0.28)",
          topFillColor2: "rgba(34,181,115,0.02)",
          bottomLineColor: "#e66767",
          bottomFillColor1: "rgba(230,103,103,0.02)",
          bottomFillColor2: "rgba(230,103,103,0.28)",
          lineWidth: 2,
        });
        s.setData(uniqueSeconds(curve, (p) => p.cumPnl).map(ts));
        s.createPriceLine({
          price: 0,
          color: "#6b6a65",
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: false,
          title: "",
        });
        chart.timeScale().fitContent();
      }}
    />
  );
}

/** Account equity including cash flows; deposits/withdrawals marked so jumps aren't mistaken for P&L. */
export function EquityChart({
  curve,
  height = 320,
}: {
  curve: CurvePoint[];
  height?: number;
}) {
  return (
    <LwChart
      height={height}
      deps={[curve]}
      setup={(chart) => {
        const s = chart.addSeries(LineSeries, {
          color: "#3987e5",
          lineWidth: 2,
        });
        const data = uniqueSeconds(curve, (p) => p.equity);
        s.setData(data.map(ts));
        const flowTimes = new Set(
          curve
            .filter((p) => p.kind === "deposit" || p.kind === "withdrawal")
            .map((p) => Math.floor(p.time / 1000)),
        );
        const markers = curve
          .filter((p) => p.kind === "deposit" || p.kind === "withdrawal")
          .map((p) => ({
            time: Math.floor(p.time / 1000) as UTCTimestamp,
            position:
              p.kind === "deposit"
                ? ("belowBar" as const)
                : ("aboveBar" as const),
            shape: "circle" as const,
            color: "#c3c2b7",
            text: p.kind === "deposit" ? "deposit" : "withdrawal",
          }))
          .filter(
            (m) => flowTimes.has(m.time) && data.some((d) => d.time === m.time),
          );
        createSeriesMarkers(s, markers);
        chart.timeScale().fitContent();
      }}
    />
  );
}

/** Underwater chart: % on the time-weighted return index, or $ below the P&L peak when no balance is known. */
export function DrawdownChart({
  curve,
  height = 140,
  usd = false,
}: {
  curve: CurvePoint[];
  height?: number;
  usd?: boolean;
}) {
  return (
    <LwChart
      height={height}
      deps={[curve, usd]}
      setup={(chart) => {
        const s = chart.addSeries(AreaSeries, {
          lineColor: "#e66767",
          topColor: "rgba(230,103,103,0.05)",
          bottomColor: "rgba(230,103,103,0.35)",
          lineWidth: 2,
          invertFilledArea: true,
          priceFormat: {
            type: "custom",
            formatter: (v: number) =>
              usd ? `$${v.toFixed(0)}` : `${v.toFixed(1)}%`,
          },
        });
        const pick = usd
          ? (p: CurvePoint) => p.drawdownUsd
          : (p: CurvePoint) => p.drawdownPct;
        s.setData(
          uniqueSeconds(
            curve.filter((p) => Number.isFinite(pick(p))),
            pick,
          ).map(ts),
        );
        chart.timeScale().fitContent();
      }}
    />
  );
}
