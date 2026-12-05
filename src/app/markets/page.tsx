"use client";

import { useState } from "react";
import {
  CandlestickSeries,
  HistogramSeries,
  createSeriesMarkers,
  type IChartApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { PageHeader } from "@/components/app-shell";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { LwChart } from "@/components/charts/lw-chart";
import {
  ChartDrawLayer,
  ChartDrawToolbar,
  useChartDrawing,
  type ChartCtx,
} from "@/components/draw/chart-draw";
import { useJournal } from "@/hooks/use-journal";
import { SPOT_WS, fetchKlines, useLiveTickers } from "@/data/binance";
import { ConnBadge } from "@/components/conn-badge";
import { isClosed } from "@/core/journal/pnl";
import { money, pct, price } from "@/lib/format";
import { cn } from "@/lib/utils";

const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;

export default function MarketsPage() {
  const { settings, trades } = useJournal();
  const { tickers, state } = useLiveTickers(settings.watchlist);
  const [selected, setSelected] = useState<string>();
  const [interval, setIntervalV] = useState<(typeof INTERVALS)[number]>("15m");
  const symbol = selected ?? settings.watchlist[0];
  const openTrades = trades.filter((t) => t.symbol === symbol && !isClosed(t));
  const closedTrades = trades.filter((t) => t.symbol === symbol && isClosed(t));
  const drawing = useChartDrawing(symbol ?? "");
  const [ctx, setCtx] = useState<ChartCtx & { key: string }>();
  const chartKey = `${symbol}:${interval}:${openTrades.length}:${closedTrades.length}`;

  return (
    <>
      <PageHeader
        title="Live markets"
        description="Real-time Binance spot prices. Edit the watchlist in Settings."
        actions={<ConnBadge state={state} />}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {settings.watchlist.map((s) => {
          const t = tickers[s];
          return (
            <button
              key={s}
              onClick={() => setSelected(s)}
              className={cn(
                "rounded-xl border bg-card p-3 text-left transition-colors hover:bg-accent",
                s === symbol && "border-ring",
              )}
            >
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {s.replace(/USDT$/, "")}
                </span>
                <span>/USDT</span>
              </div>
              <div className="mt-1 text-lg font-semibold tabular">
                {t ? price(t.price) : "…"}
              </div>
              <div
                className={cn(
                  "text-xs tabular",
                  t && (t.changePct >= 0 ? "text-profit" : "text-loss"),
                )}
              >
                {t
                  ? `${pct(t.changePct, 2, true)} · vol ${money(t.quoteVolume, { compact: true })}`
                  : " "}
              </div>
            </button>
          );
        })}
      </div>

      <Card className="mt-4">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>{symbol}</CardTitle>
            <CardDescription>
              {openTrades.length
                ? `Your ${openTrades.length} open trade(s) are drawn as entry / stop / target lines.`
                : "Arrows mark your journaled entries on this symbol."}
            </CardDescription>
          </div>
          <div className="flex rounded-lg border p-0.5">
            {INTERVALS.map((iv) => (
              <button
                key={iv}
                onClick={() => setIntervalV(iv)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs",
                  iv === interval
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {iv}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {symbol && (
            <>
              <ChartDrawToolbar
                d={drawing}
                ctx={ctx?.key === chartKey ? ctx : undefined}
                symbol={symbol}
              />
              <div className="relative">
                <LwChart
                  height={460}
                  deps={[
                    symbol,
                    interval,
                    openTrades.length,
                    closedTrades.length,
                  ]}
                  setup={(chart) =>
                    setupCandles(
                      chart,
                      symbol,
                      interval,
                      openTrades,
                      closedTrades,
                      (c) => setCtx({ ...c, key: chartKey }),
                    )
                  }
                />
                {ctx?.key === chartKey && (
                  <ChartDrawLayer d={drawing} ctx={ctx} />
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}

function setupCandles(
  chart: IChartApi,
  symbol: string,
  interval: string,
  openTrades: ReturnType<typeof useJournal>["trades"],
  closedTrades: ReturnType<typeof useJournal>["trades"],
  onReady: (ctx: ChartCtx) => void,
) {
  const candles = chart.addSeries(CandlestickSeries, {
    upColor: "#22b573",
    downColor: "#e66767",
    borderVisible: false,
    wickUpColor: "#22b573",
    wickDownColor: "#e66767",
  });
  const volume = chart.addSeries(HistogramSeries, {
    priceScaleId: "vol",
    priceFormat: { type: "volume" },
  });
  chart
    .priceScale("vol")
    .applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  chart
    .priceScale("right")
    .applyOptions({ scaleMargins: { top: 0.06, bottom: 0.22 } });

  let ws: WebSocket | undefined;
  let disposed = false;

  for (const t of openTrades) {
    candles.createPriceLine({
      price: t.entryPrice,
      color: "#3987e5",
      lineWidth: 1,
      lineStyle: 0,
      title: `${t.side} entry`,
    });
    if (t.stopLoss.status === "set")
      candles.createPriceLine({
        price: t.stopLoss.price,
        color: "#e66767",
        lineWidth: 1,
        lineStyle: 2,
        title: "SL",
      });
    else if (t.stopLoss.status === "none")
      candles.createPriceLine({
        price: t.entryPrice,
        color: "#d03b3b",
        lineWidth: 1,
        lineStyle: 1,
        title: "NO STOP LOSS",
        axisLabelVisible: false,
      });
    if (t.takeProfit.status === "set")
      candles.createPriceLine({
        price: t.takeProfit.price,
        color: "#22b573",
        lineWidth: 1,
        lineStyle: 2,
        title: "TP",
      });
  }

  fetchKlines(symbol, interval, 500)
    .then((ks) => {
      if (disposed) return;
      candles.setData(
        ks.map((k) => ({
          time: (k.time / 1000) as UTCTimestamp,
          open: k.open,
          high: k.high,
          low: k.low,
          close: k.close,
        })),
      );
      volume.setData(
        ks.map((k) => ({
          time: (k.time / 1000) as UTCTimestamp,
          value: k.volume,
          color:
            k.close >= k.open
              ? "rgba(34,181,115,0.35)"
              : "rgba(230,103,103,0.35)",
        })),
      );
      const first = ks[0]?.time ?? 0;
      // snap each entry to the candle it happened in
      const barOf = (ms: number) => {
        let lo = 0,
          hi = ks.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (ks[mid].time <= ms) lo = mid;
          else hi = mid - 1;
        }
        return Math.floor(ks[lo].time / 1000) as UTCTimestamp;
      };
      const markers = [...openTrades, ...closedTrades]
        .filter((t) => t.entryTime >= first)
        .sort((a, b) => a.entryTime - b.entryTime)
        .map((t) => ({
          time: barOf(t.entryTime),
          position:
            t.side === "long" ? ("belowBar" as const) : ("aboveBar" as const),
          color: t.side === "long" ? "#22b573" : "#e66767",
          shape:
            t.side === "long" ? ("arrowUp" as const) : ("arrowDown" as const),
          text: t.stopLoss.status === "none" ? "no SL" : "",
        }));
      createSeriesMarkers(candles, markers);
      if (ks.length > 1)
        onReady({
          chart,
          series: candles,
          t0: ks[0].time / 1000,
          interval: (ks[1].time - ks[0].time) / 1000,
        });

      ws = new WebSocket(
        `${SPOT_WS}?streams=${symbol.toLowerCase()}@kline_${interval}`,
      );
      ws.onmessage = (ev) => {
        const k = JSON.parse(ev.data)?.data?.k;
        if (!k) return;
        const time = Math.floor(k.t / 1000) as UTCTimestamp;
        const close = +k.c,
          open = +k.o;
        candles.update({ time, open, high: +k.h, low: +k.l, close });
        volume.update({
          time,
          value: +k.v,
          color:
            close >= open ? "rgba(34,181,115,0.35)" : "rgba(230,103,103,0.35)",
        });
      };
    })
    .catch(() => {});

  return () => {
    disposed = true;
    ws?.close();
  };
}
