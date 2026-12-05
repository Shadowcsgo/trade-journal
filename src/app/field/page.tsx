"use client";

import Link from "next/link";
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
import { fetchField, type FieldCoin, type FieldSide } from "@/data/field";
import { money, pct, price } from "@/lib/format";
import { cn } from "@/lib/utils";

const N = 25;
const X_MAX = 15;

interface State {
  coins?: FieldCoin[];
  skipped?: string[];
  fetchedAt?: number;
  error?: string;
  progress?: [number, number];
  loading: boolean;
}

export default function FieldPage() {
  const [state, setState] = useState<State>({ loading: true });
  const [show, setShow] = useState({ long: true, short: true });
  const [sel, setSel] = useState<string>();

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: undefined }));
    fetchField(N, (d, t) => setState((s) => ({ ...s, progress: [d, t] })))
      .then((r) => setState({ ...r, loading: false }))
      .catch((e: Error) =>
        setState((s) => ({ ...s, error: e.message, loading: false })),
      );
  }, []);
  useEffect(() => {
    fetchField(N, (d, t) => setState((s) => ({ ...s, progress: [d, t] })))
      .then((r) => setState({ ...r, loading: false }))
      .catch((e: Error) => setState({ error: e.message, loading: false }));
  }, []);

  const coins = useMemo(() => state.coins ?? [], [state.coins]);
  const bubbles = useMemo(() => {
    const out: Bubble[] = [];
    for (const c of coins) {
      const name = c.symbol.replace(/USDT$/, "");
      for (const s of ["long", "short"] as const) {
        const side = c[s];
        if (!show[s] || !side.cluster || side.touch24h === undefined) continue;
        out.push({
          id: `${c.symbol}:${s}`,
          x: side.cluster.distPct,
          y: side.touch24h * 100,
          size: side.cluster.size,
          color: s === "long" ? "var(--loss)" : "var(--profit)",
          label: name,
          tip: `${name} · ${s === "long" ? "longs liquidated below" : "shorts liquidated above"}\nCluster ${price(side.cluster.price)} (${pct(side.cluster.distPct, 1, true)})\nEst. size ${money(side.cluster.size, { compact: true })}\nReached within 24h: ${Math.round(side.touch24h * 100)}% of the time (last 14 days)`,
        });
      }
    }
    return out;
  }, [coins, show]);

  const selected = coins.find((c) => c.symbol === sel?.split(":")[0]);

  return (
    <>
      <PageHeader
        title="Liquidation field"
        description="Each coin's biggest estimated liquidation cluster within a typical 3-day move, and how often price got that far in a day."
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

      <div className="mb-3 flex flex-wrap gap-2">
        <Toggle
          on={show.long}
          onClick={() => setShow((s) => ({ ...s, long: !s.long }))}
          dot="bg-loss"
        >
          Longs below
        </Toggle>
        <Toggle
          on={show.short}
          onClick={() => setShow((s) => ({ ...s, short: !s.short }))}
          dot="bg-profit"
        >
          Shorts above
        </Toggle>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
        <Card>
          <CardContent>
            {coins.length ? (
              <BubblePlot
                bubbles={bubbles}
                selected={sel}
                onSelect={setSel}
                height={560}
                x={{
                  min: -X_MAX,
                  max: X_MAX,
                  scale: symlog(-X_MAX, X_MAX, 1),
                  ticks: [-15, -8, -5, -3, -2, -1, 0, 1, 2, 3, 5, 8, 15],
                  format: (v) => (v === 0 ? "Price" : pct(v, 0, true)),
                  title: "Distance from price to the biggest cluster",
                }}
                y={{
                  min: 0,
                  max: 100,
                  ticks: [0, 25, 50, 75, 100],
                  format: (v) => `${v}%`,
                  title: "Reached within 24h (last 14 days)",
                }}
                corners={{
                  tl: "← Longs liquidated below",
                  tr: "Shorts liquidated above →",
                }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                {state.loading
                  ? `Estimating ${N} markets… ${state.progress ? `${state.progress[0]}/${state.progress[1]}` : ""}`
                  : "No data."}
              </p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              Cluster sizes are estimates from 14 days of open interest (see{" "}
              <Link
                href="/liquidations"
                className="underline underline-offset-2"
              >
                liquidation map
              </Link>
              ). &ldquo;Reached within 24h&rdquo; is what actually happened over
              the last 14 days, not a forecast. Bubble size = estimated $ in the
              cluster.
              {state.skipped?.length
                ? ` Not enough data: ${state.skipped.join(", ")}.`
                : ""}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent>
            {selected ? (
              <Detail c={selected} />
            ) : (
              <p className="text-sm text-muted-foreground">
                Click a bubble for details.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Toggle({
  on,
  onClick,
  dot,
  children,
}: {
  on: boolean;
  onClick: () => void;
  dot: string;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm",
        on ? "bg-accent" : "text-muted-foreground",
      )}
    >
      <span className={cn("size-2 rounded-full", dot, !on && "opacity-40")} />
      {children}
    </button>
  );
}

function Detail({ c }: { c: FieldCoin }) {
  const t = c.long.total + c.short.total;
  const l = t ? (c.long.total / t) * 100 : 50;
  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between">
        <div className="text-lg font-semibold">
          {c.symbol.replace(/USDT$/, "")}
        </div>
        <div className="text-right tabular">
          <div className="font-semibold">{price(c.price)}</div>
          <div
            className={cn(
              "text-xs",
              c.priceChangePct >= 0 ? "text-profit" : "text-loss",
            )}
          >
            {pct(c.priceChangePct, 2, true)} 24h
          </div>
        </div>
      </div>
      <SideBox title="Shorts liquidated above" tone="profit" s={c.short} />
      <SideBox title="Longs liquidated below" tone="loss" s={c.long} />
      <div>
        <div className="mb-1 flex justify-between text-xs tabular">
          <span className="text-loss">Longs {Math.round(l)}%</span>
          <span className="text-profit">{100 - Math.round(l)}% Shorts</span>
        </div>
        <div className="flex h-2 overflow-hidden rounded-full">
          <div className="bg-loss" style={{ width: `${l}%` }} />
          <div className="bg-profit" style={{ width: `${100 - l}%` }} />
        </div>
        <div className="mt-1 text-[11px] text-muted-foreground">
          Estimated within ±{c.rangePct.toFixed(1)}% (a typical 3-day move)
        </div>
      </div>
    </div>
  );
}

function SideBox({
  title,
  tone,
  s,
}: {
  title: string;
  tone: "profit" | "loss";
  s: FieldSide;
}) {
  return (
    <div
      className={cn(
        "rounded-lg border p-3 text-xs tabular",
        tone === "profit" ? "border-profit/40" : "border-loss/40",
      )}
    >
      <div
        className={cn(
          "mb-1 font-medium",
          tone === "profit" ? "text-profit" : "text-loss",
        )}
      >
        {title}
      </div>
      {s.cluster ? (
        <div className="grid grid-cols-2 gap-y-1">
          <span className="text-muted-foreground">Biggest cluster</span>
          <span className="text-right font-semibold">
            {price(s.cluster.price)}
          </span>
          <span className="text-muted-foreground">From price</span>
          <span className="text-right">{pct(s.cluster.distPct, 2, true)}</span>
          <span className="text-muted-foreground">Est. size</span>
          <span className="text-right">
            {money(s.cluster.size, { compact: true })}
          </span>
          <span className="text-muted-foreground">Reached in 24h</span>
          <span className="text-right">
            {s.touch24h === undefined
              ? "—"
              : `${Math.round(s.touch24h * 100)}% of the time`}
          </span>
        </div>
      ) : (
        <div className="text-muted-foreground">None estimated in range.</div>
      )}
    </div>
  );
}
