"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  BubblePlot,
  symlog,
  type Bubble,
} from "@/components/charts/bubble-plot";
import { fetchCrowding, type CrowdingPoint } from "@/data/crowding";
import { QUADRANTS, quadrant, type Quadrant } from "@/core/market/crowding";
import { money, pct } from "@/lib/format";
import { cn } from "@/lib/utils";

const N = 40;
const COLOR: Record<Quadrant, string> = {
  "longs-adding": "var(--loss)",
  "shorts-adding": "var(--profit)",
  "longs-exiting":
    "color-mix(in oklab, var(--loss) 45%, var(--muted-foreground))",
  "shorts-exiting":
    "color-mix(in oklab, var(--profit) 45%, var(--muted-foreground))",
};

interface State {
  points?: CrowdingPoint[];
  failed?: string[];
  fetchedAt?: number;
  error?: string;
  loading: boolean;
}

export default function CrowdingPage() {
  const [state, setState] = useState<State>({ loading: true });

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true }));
    fetchCrowding(N)
      .then((r) => setState({ ...r, loading: false }))
      .catch((e: Error) =>
        setState((s) => ({ ...s, error: e.message, loading: false })),
      );
  }, []);
  useEffect(() => {
    fetchCrowding(N)
      .then((r) => setState({ ...r, loading: false }))
      .catch((e: Error) => setState({ error: e.message, loading: false }));
  }, []);

  const pts = useMemo(() => state.points ?? [], [state.points]);
  const groups = useMemo(() => {
    const g: Record<Quadrant, CrowdingPoint[]> = {
      "longs-adding": [],
      "shorts-adding": [],
      "longs-exiting": [],
      "shorts-exiting": [],
    };
    for (const p of pts) g[quadrant(p.fundingApr, p.oiChangePct)].push(p);
    for (const k of Object.keys(g) as Quadrant[])
      g[k].sort((a, b) => b.quoteVolume - a.quoteVolume);
    return g;
  }, [pts]);

  const xMax = Math.max(5, ...pts.map((p) => Math.abs(p.oiChangePct)));
  const yMax = Math.max(20, ...pts.map((p) => Math.abs(p.fundingApr)));
  const bubbles: Bubble[] = pts.map((p) => ({
    id: p.symbol,
    x: p.oiChangePct,
    y: p.fundingApr,
    size: p.quoteVolume,
    color: COLOR[quadrant(p.fundingApr, p.oiChangePct)],
    label: p.symbol.replace(/USDT$/, ""),
    tip: `${p.symbol}\nOpen interest 24h  ${pct(p.oiChangePct, 1, true)}\nFunding  ${pct(p.fundingApr, 1, true)} a year (paid every ${p.intervalHours}h)\nPrice 24h  ${pct(p.priceChangePct, 1, true)}\nVolume 24h  ${money(p.quoteVolume, { compact: true })}`,
  }));

  return (
    <>
      <PageHeader
        title="Crowding"
        description="Who is adding positions right now: funding vs 24h open-interest change on Binance's top 40 coins."
        actions={
          <Button variant="outline" onClick={load} disabled={state.loading}>
            <RefreshCw className={cn(state.loading && "animate-spin")} />{" "}
            Refresh
          </Button>
        }
      />
      {state.error && (
        <p className="mb-4 text-sm text-destructive">
          Couldn&apos;t load: {state.error}
        </p>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(Object.keys(QUADRANTS) as Quadrant[]).map((q) => (
          <div
            key={q}
            className="rounded-xl border p-3"
            title={QUADRANTS[q].hint}
          >
            <div className="flex items-center gap-2 text-sm font-medium">
              <span
                className="size-2.5 rounded-full"
                style={{ background: COLOR[q] }}
              />
              {QUADRANTS[q].label}
              <span className="ml-auto text-muted-foreground tabular">
                {groups[q].length}
              </span>
            </div>
            <div className="mt-1 truncate text-xs text-muted-foreground">
              {groups[q]
                .slice(0, 6)
                .map((p) => p.symbol.replace(/USDT$/, ""))
                .join(" · ") || "—"}
            </div>
          </div>
        ))}
      </div>

      <Card>
        <CardContent>
          {pts.length ? (
            <BubblePlot
              bubbles={bubbles}
              x={{
                min: -xMax,
                max: xMax,
                scale: symlog(-xMax, xMax, 2),
                ticks: [-50, -20, -10, -5, -2, 0, 2, 5, 10, 20, 50].filter(
                  (t) => Math.abs(t) <= xMax,
                ),
                format: (v) => pct(v, 0, true),
                title: "Open interest change, 24h (contracts)",
              }}
              y={{
                min: -yMax,
                max: yMax,
                scale: symlog(-yMax, yMax, 5),
                ticks: [
                  -200, -100, -50, -20, -10, 0, 10, 20, 50, 100, 200,
                ].filter((t) => Math.abs(t) <= yMax),
                format: (v) => `${v}%`,
                title: "Funding, % a year",
              }}
              corners={{
                tr: QUADRANTS["longs-adding"].label,
                br: QUADRANTS["shorts-adding"].label,
                tl: QUADRANTS["longs-exiting"].label,
                bl: QUADRANTS["shorts-exiting"].label,
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {state.loading ? `Loading ${N} markets…` : "No data."}
            </p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            Measured, not estimated. Bubble size = 24h volume.{" "}
            {state.fetchedAt &&
              `Updated ${new Date(state.fetchedAt).toLocaleTimeString()}.`}
            {state.failed?.length
              ? ` Skipped (no data): ${state.failed.join(", ")}.`
              : ""}
          </p>
        </CardContent>
      </Card>
    </>
  );
}
