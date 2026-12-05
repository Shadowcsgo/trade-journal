"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import {
  fetchLiquidationEstimate,
  type LiqFetchResult,
} from "@/data/liquidation";
import { horizonBands, liquidationsWithin } from "@/core/market/liquidation";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Same gate as the liquidation map: below this share of candles with OI data the estimate isn't shown. */
const MIN_COVERAGE = 0.9;

/** Each horizon's band is a typical (1σ) move for this coin over its upper end, from recent volatility. */
const HORIZONS = [
  { label: "Short term", span: "1–3 days", days: 3 },
  { label: "Medium term", span: "7–14 days", days: 14 },
  { label: "Long term", span: "14–30 days", days: 30 },
];

const compact = (v: number) =>
  v >= 1e9
    ? `$${(v / 1e9).toFixed(2)}B`
    : v >= 1e6
      ? `$${(v / 1e6).toFixed(1)}M`
      : v >= 1e3
        ? `$${(v / 1e3).toFixed(0)}K`
        : money(v);

/** Longs (red, liquidated if price falls) vs shorts (green, liquidated if price rises), one line per horizon. */
export function LiqBalance({ symbol }: { symbol: string }) {
  const [state, setState] = useState<{
    symbol: string;
    data?: LiqFetchResult;
    error?: string;
  }>();

  useEffect(() => {
    let cancelled = false;
    fetchLiquidationEstimate(symbol, "14d")
      .then((data) => !cancelled && setState({ symbol, data }))
      .catch(
        (e: Error) => !cancelled && setState({ symbol, error: e.message }),
      );
    return () => {
      cancelled = true;
    };
  }, [symbol]);

  const cur = state?.symbol === symbol ? state : undefined;
  if (!cur) return <Shell>Loading {symbol} liquidations…</Shell>;
  if (cur.error)
    return (
      <Shell className="text-destructive">
        Couldn&apos;t load open interest: {cur.error}
      </Shell>
    );
  const est = cur.data!.estimate;
  const coverage = est.coverage.withOi / est.coverage.candles;
  if (coverage < MIN_COVERAGE)
    return (
      <Shell>
        Not enough open-interest data right now ({Math.round(coverage * 100)}%
        of candles). Nothing shown rather than a guess.
      </Shell>
    );
  const pcts = horizonBands(
    est.candles,
    HORIZONS.map((h) => h.days),
  );
  if (!pcts) return <Shell>Not enough price history to size the bands.</Shell>;
  const rows = liquidationsWithin(est, est.lastPrice, pcts);

  return (
    <Card className="mb-4">
      <CardContent className="space-y-4">
        <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
          <span>
            <span className="text-loss">Longs</span> vs{" "}
            <span className="text-profit">shorts</span> left to liquidate
          </span>
          <Link
            href="/liquidations"
            className="underline underline-offset-2 hover:text-foreground"
          >
            Estimate · 14 days of open interest
          </Link>
        </div>

        {HORIZONS.map((h, i) => (
          <Line key={h.label} {...h} {...rows[i]} />
        ))}
      </CardContent>
    </Card>
  );
}

function Line(p: {
  label: string;
  span: string;
  pct: number;
  longBelow: number;
  shortAbove: number;
}) {
  const t = p.longBelow + p.shortAbove;
  const l = t ? Math.round((p.longBelow / t) * 100) : undefined;
  return (
    <div className="grid grid-cols-[7rem_1fr] items-center gap-4 sm:grid-cols-[9rem_1fr]">
      <div>
        <div className="text-sm font-medium">{p.label}</div>
        <div className="text-xs text-muted-foreground tabular">
          {p.span} · ±{p.pct.toFixed(1)}%
        </div>
      </div>
      {l === undefined ? (
        <div className="text-xs text-muted-foreground">
          No estimated liquidations within ±{p.pct.toFixed(1)}%
        </div>
      ) : (
        <div className="space-y-1">
          <div className="flex justify-between text-sm font-semibold tabular">
            <span className={cn("text-loss", l < 50 && "opacity-60")}>
              {l}% longs
            </span>
            <span className={cn("text-profit", l > 50 && "opacity-60")}>
              shorts {100 - l}%
            </span>
          </div>
          <div className="flex h-3 overflow-hidden rounded-full">
            <div className="bg-loss" style={{ width: `${l}%` }} />
            <div className="bg-profit" style={{ width: `${100 - l}%` }} />
          </div>
          <div className="flex justify-between text-xs text-muted-foreground tabular">
            <span>{compact(p.longBelow)}</span>
            <span>{compact(p.shortAbove)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function Shell({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className="mb-4">
      <CardContent className={cn("text-sm text-muted-foreground", className)}>
        {children}
      </CardContent>
    </Card>
  );
}
