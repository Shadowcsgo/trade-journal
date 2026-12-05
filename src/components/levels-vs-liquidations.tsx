"use client";

import { useEffect, useRef, useState } from "react";
import {
  fetchLiquidationEstimate,
  type LiqFetchResult,
} from "@/data/liquidation";
import { currentMap, type LiqEstimate } from "@/core/market/liquidation";
import { money, pct, price } from "@/lib/format";

const MIN_COVERAGE = 0.9;
const BINS = 60;

interface Levels {
  entry: number;
  stop?: number;
  tp?: number;
  liq?: number;
}

/** Your planned levels drawn over the estimated liquidation map for the symbol (Binance futures, 14 days of OI). */
export function LevelsVsLiquidations({
  symbol,
  levels,
}: {
  symbol: string;
  levels: Levels;
}) {
  const [state, setState] = useState<{
    symbol: string;
    data?: LiqFetchResult;
    error?: string;
  }>();

  useEffect(() => {
    if (!/^[A-Z0-9]{5,20}$/.test(symbol)) return;
    let cancelled = false;
    const t = setTimeout(() => {
      fetchLiquidationEstimate(symbol, "14d")
        .then((data) => !cancelled && setState({ symbol, data }))
        .catch(
          (e: Error) => !cancelled && setState({ symbol, error: e.message }),
        );
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [symbol]);

  const cur = state?.symbol === symbol ? state : undefined;
  if (!cur) return <Note>Loading estimated liquidations for {symbol}…</Note>;
  if (cur.error)
    return (
      <Note>
        No liquidation estimate for {symbol} ({cur.error}). Use the futures
        symbol, e.g. SOLUSDT.
      </Note>
    );
  const est = cur.data!.estimate;
  if (est.coverage.withOi / est.coverage.candles < MIN_COVERAGE)
    return (
      <Note>
        Not enough open-interest data for {symbol} to estimate liquidations.
      </Note>
    );
  return <Ladder est={est} levels={levels} />;
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

function Ladder({ est, levels }: { est: LiqEstimate; levels: Levels }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(300);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || 560));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const p0 = est.lastPrice;
  const marks = [levels.entry, levels.stop, levels.tp, levels.liq].filter(
    (v): v is number => v !== undefined && v > 0,
  );
  const far = Math.max(...marks.map((m) => Math.abs(m - p0) / p0));
  const span = Math.min(0.3, Math.max(0.03, far * 1.25));
  const rows = currentMap(est, BINS, span);
  const step = rows.length > 1 ? rows[1].price - rows[0].price : 1;
  const max = Math.max(1, ...rows.map((r) => r.total));
  const lo = rows[0].price - step / 2;
  const hi = rows[rows.length - 1].price + step / 2;
  const H = 340,
    L = 70;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const near = (v: number | undefined) => {
    if (v === undefined) return undefined;
    // estimated $ within ±0.5% of the level
    const r = rows.filter((x) => Math.abs(x.price - v) / v <= 0.005);
    return r.reduce((a, x) => a + x.total, 0);
  };

  const lines = [
    { v: p0, label: "Price", color: "var(--muted-foreground)", dash: "2 3" },
    {
      v: levels.entry,
      label: "Entry",
      color: "var(--foreground)",
      dash: "6 4",
    },
    levels.stop && {
      v: levels.stop,
      label: "Stop",
      color: "#f0a030",
      dash: undefined,
    },
    levels.tp && {
      v: levels.tp,
      label: "Target",
      color: "var(--profit)",
      dash: undefined,
    },
    levels.liq && {
      v: levels.liq,
      label: "Your liq.",
      color: "#c084fc",
      dash: undefined,
    },
  ].filter(Boolean) as {
    v: number;
    label: string;
    color: string;
    dash?: string;
  }[];

  const stopNear = near(levels.stop);
  const liqNear = near(levels.liq);

  return (
    <div ref={box} className="min-w-0 space-y-3 overflow-hidden">
      <svg width={W} height={H} className="block">
        {rows.map((r, i) => (
          <rect
            key={i}
            x={L}
            y={y(r.price + step / 2)}
            height={Math.max(1, (H / BINS) * 0.85)}
            width={(r.total / max) * (W - L - 10)}
            fill={r.price < p0 ? "var(--loss)" : "var(--profit)"}
            opacity={0.55}
          >
            <title>{`${price(r.price)} · est. ${money(r.total, { compact: true })}`}</title>
          </rect>
        ))}
        {lines.map((l) => (
          <g key={l.label}>
            <line
              x1={L}
              x2={W}
              y1={y(l.v)}
              y2={y(l.v)}
              stroke={l.color}
              strokeWidth={1.5}
              strokeDasharray={l.dash}
            />
            <text
              x={L - 6}
              y={y(l.v) + 4}
              textAnchor="end"
              fontSize={11}
              fill={l.color}
            >
              {l.label}
            </text>
          </g>
        ))}
      </svg>
      <ul className="space-y-1 text-sm">
        {levels.stop !== undefined && (
          <li>
            Stop {price(levels.stop)} (
            {pct(((levels.stop - p0) / p0) * 100, 2, true)} from price):{" "}
            {stopNear ? (
              <>
                about {money(stopNear, { compact: true })} of estimated
                liquidations within ±0.5%.
              </>
            ) : (
              "no estimated cluster within ±0.5%."
            )}
          </li>
        )}
        {levels.liq !== undefined && (
          <li>
            Your liquidation {price(levels.liq)} (
            {pct(((levels.liq - p0) / p0) * 100, 2, true)}):{" "}
            {liqNear ? (
              <>
                sits among about {money(liqNear, { compact: true })} of other
                estimated liquidations.
              </>
            ) : (
              "no estimated cluster within ±0.5%."
            )}
          </li>
        )}
      </ul>
      <p className="text-xs text-muted-foreground">
        Red = longs liquidated if price falls, green = shorts if it rises.
        Estimated from 14 days of Binance open interest.
      </p>
    </div>
  );
}
