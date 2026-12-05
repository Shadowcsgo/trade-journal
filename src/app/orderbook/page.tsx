"use client";

import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useOrderBook, type StreamStatus } from "@/data/orderbook-stream";
import { fetchLiquidationEstimate } from "@/data/liquidation";
import {
  aggregateLadder,
  depthBands,
  niceStep,
  type LadderRow,
  type Market,
} from "@/core/market/orderbook";
import {
  liquidationsWithin,
  type LiqEstimate,
} from "@/core/market/liquidation";
import { money, pct, price } from "@/lib/format";
import { cn } from "@/lib/utils";

const SYMBOLS = [
  "BTCUSDT",
  "ETHUSDT",
  "SOLUSDT",
  "BNBUSDT",
  "XRPUSDT",
  "DOGEUSDT",
];
const BANDS = [0.1, 0.25, 0.5, 1, 2];
const STEP_MULTS = [1, 2, 5, 10, 20];
const DEFAULT_ROWS = 25;
const WIDE_PCT = 3;
const LIQ_BANDS = [0.5, 1, 2, 5];
const selectCls =
  "h-8 rounded-lg border border-input bg-input/30 px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

export default function OrderBookPage() {
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [market, setMarket] = useState<Market>("futures");
  const [mult, setMult] = useState(1);
  const [levels, setLevels] = useState(DEFAULT_ROWS);
  const { stream, status } = useOrderBook(symbol, market);
  const book = stream?.book;
  const live = status?.state === "live";

  const [view, setView] = useState<"book" | "wide">("book");
  const mid = live ? book?.mid() : undefined;
  // Base bucket chosen once per symbol/market/view and then fixed, so buckets don't jump as price moves.
  //  - "book": DEFAULT_ROWS buckets span the book's known depth (Binance futures snapshots reach ~0.2% on BTC).
  //  - "wide": DEFAULT_ROWS buckets span ±WIDE_PCT, where liquidation clusters sit; rows past the book's
  //            depth show as unknown, never as zero.
  const viewKey = `${symbol}|${market}|${view}`;
  const [base, setBase] = useState<{ key: string; step: number }>();
  if (mid && book && Number.isFinite(book.askCeil) && base?.key !== viewKey) {
    const reachPct =
      Math.min((mid - book.bidFloor) / mid, (book.askCeil - mid) / mid) * 100;
    const spanPct = view === "wide" ? WIDE_PCT : Math.max(reachPct, 0.01);
    setBase({ key: viewKey, step: niceStep(mid, spanPct / DEFAULT_ROWS) }); // derived state, set during render
  }
  const step = base?.key === viewKey ? base.step * mult : undefined;

  // `status` is a fresh object on every published tick, so it invalidates these when the (mutable) book changes
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `status` is the change signal for the mutable book
  const ladder = useMemo(
    () => (live && book && step ? aggregateLadder(book, step, levels) : []),
    [live, book, step, levels, status],
  );
  const bands = live && book ? depthBands(book, BANDS) : [];

  const liq = useLiqEstimate(symbol, market);
  const liqByRow = useMemo(
    () => bucketLiquidations(liq, ladder, step),
    [liq, ladder, step],
  );

  const maxBook = Math.max(
    1,
    ...ladder.filter((r) => r.known).map((r) => r.usd),
  );
  const maxLiq = Math.max(1, ...liqByRow.values());

  return (
    <>
      <PageHeader
        title="Order book liquidity"
        description="Resting limit orders (observed, live) next to estimated liquidation levels (model). They are different things and are scaled separately."
        actions={
          <>
            <select
              className={selectCls}
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              aria-label="Symbol"
            >
              {SYMBOLS.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <Seg
              value={market}
              onChange={(v) => setMarket(v as Market)}
              options={["futures", "spot"]}
            />
            <Seg
              value={view === "book" ? "book depth" : `±${WIDE_PCT}% range`}
              onChange={(v) => setView(v === "book depth" ? "book" : "wide")}
              options={["book depth", `±${WIDE_PCT}% range`]}
            />
            <select
              className={selectCls}
              value={mult}
              onChange={(e) => setMult(+e.target.value)}
              aria-label="Bucket size"
            >
              {STEP_MULTS.map((m) => (
                <option key={m} value={m}>
                  {base?.key === viewKey
                    ? `$${+(base.step * m).toPrecision(6)} buckets`
                    : `${m}×`}
                </option>
              ))}
            </select>
            <select
              className={selectCls}
              value={levels}
              onChange={(e) => setLevels(+e.target.value)}
              aria-label="Rows per side"
            >
              {[15, 25, 40].map((n) => (
                <option key={n} value={n}>
                  {n} rows/side
                </option>
              ))}
            </select>
          </>
        }
      />

      <StatusBar
        status={status}
        market={market}
        bidFloor={book?.bidFloor}
        askCeil={book?.askCeil}
        mid={mid}
      />

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <CardHeader>
            <CardTitle>Ladder</CardTitle>
            <CardDescription>
              Bids round down and asks round up into buckets, so the spread
              never shares a row. Hatched rows lie beyond the snapshot&apos;s
              depth: liquidity there is unknown, not zero.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!live ? (
              <div className="grid h-96 place-items-center text-sm text-muted-foreground">
                {status?.state === "error"
                  ? `Order book unavailable: ${status.error}`
                  : "Synchronising order book…"}
              </div>
            ) : (
              <div className="text-xs">
                <div className="grid grid-cols-[6.5rem_1fr_1fr] gap-3 border-b pb-1.5 text-muted-foreground">
                  <span>Price bucket</span>
                  <span>Resting orders (observed)</span>
                  <span>
                    {market === "futures"
                      ? "Est. liquidations (model)"
                      : "Est. liquidations — n/a for spot"}
                  </span>
                </div>
                {ladder.map((r, i) => {
                  const isFirstBid =
                    r.side === "bid" && ladder[i - 1]?.side === "ask";
                  const l = liqByRow.get(rowKey(r)) ?? 0;
                  return (
                    <div key={rowKey(r)}>
                      {isFirstBid && (
                        <div className="my-1 border-y border-dashed py-1 text-center text-[11px] text-muted-foreground tabular">
                          mid {price(mid)} · spread{" "}
                          {price(
                            (book?.bestAsk() ?? 0) - (book?.bestBid() ?? 0),
                          )}
                        </div>
                      )}
                      <div className="grid grid-cols-[6.5rem_1fr_1fr] items-center gap-3 py-[1px] tabular">
                        <span
                          className={
                            r.side === "ask" ? "text-loss" : "text-profit"
                          }
                        >
                          {price(r.price)}
                        </span>
                        {r.known ? (
                          <Bar
                            width={r.usd / maxBook}
                            color={
                              r.side === "ask" ? "bg-loss/50" : "bg-profit/50"
                            }
                            label={money(r.usd, { compact: true })}
                          />
                        ) : (
                          <div className="flex h-4 items-center rounded-sm bg-[repeating-linear-gradient(45deg,transparent_0_4px,rgba(255,255,255,0.06)_4px_8px)] px-1.5 text-muted-foreground">
                            beyond snapshot
                          </div>
                        )}
                        {market === "futures" ? (
                          <Bar
                            width={l / maxLiq}
                            color="border border-dashed border-warning/70 bg-warning/15"
                            label={l ? money(l, { compact: true }) : ""}
                          />
                        ) : (
                          <span />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Depth around mid</CardTitle>
              <CardDescription>
                Resting notional within ±x% of mid. Imbalance = (bids − asks) /
                (bids + asks).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <table className="w-full text-sm tabular">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b text-right">
                    <th className="py-1.5 text-left font-normal">±</th>
                    <th className="py-1.5 font-normal">Bids</th>
                    <th className="py-1.5 font-normal">Asks</th>
                    <th className="py-1.5 font-normal">Imbalance</th>
                  </tr>
                </thead>
                <tbody>
                  {bands.map((b) => (
                    <tr
                      key={b.pct}
                      className="border-b text-right last:border-0"
                    >
                      <td className="py-1.5 text-left">{b.pct}%</td>
                      <td className="py-1.5">
                        {b.bidUsd === undefined ? (
                          <Unknown />
                        ) : (
                          money(b.bidUsd, { compact: true })
                        )}
                      </td>
                      <td className="py-1.5">
                        {b.askUsd === undefined ? (
                          <Unknown />
                        ) : (
                          money(b.askUsd, { compact: true })
                        )}
                      </td>
                      <td
                        className={cn(
                          "py-1.5",
                          b.imbalance !== undefined &&
                            (b.imbalance > 0 ? "text-profit" : "text-loss"),
                        )}
                      >
                        {b.imbalance === undefined
                          ? "—"
                          : pct(b.imbalance * 100, 0, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!live && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Waiting for a synchronised book.
                </p>
              )}
            </CardContent>
          </Card>

          {market === "futures" && (
            <Card>
              <CardHeader>
                <CardTitle>Estimated liquidations nearby</CardTitle>
                <CardDescription>
                  Model output (Liquidation page), not orders. Longs below
                  price, shorts above.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {liq && mid ? (
                  <table className="w-full text-sm tabular">
                    <thead className="text-xs text-muted-foreground">
                      <tr className="border-b text-right">
                        <th className="py-1.5 text-left font-normal">±</th>
                        <th className="py-1.5 font-normal">Longs below</th>
                        <th className="py-1.5 font-normal">Shorts above</th>
                      </tr>
                    </thead>
                    <tbody>
                      {liquidationsWithin(liq, mid, LIQ_BANDS).map((b) => (
                        <tr
                          key={b.pct}
                          className="border-b text-right last:border-0"
                        >
                          <td className="py-1.5 text-left">{b.pct}%</td>
                          <td className="py-1.5">
                            {money(b.longBelow, { compact: true })}
                          </td>
                          <td className="py-1.5">
                            {money(b.shortAbove, { compact: true })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {live
                      ? "Loading estimate…"
                      : "Waiting for a synchronised book."}
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Reading this honestly</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              <p>
                <b className="text-foreground">Resting orders</b> are real limit
                orders on Binance {market}, kept in sync from a snapshot plus
                the 100 ms diff stream with sequence checks. They can be
                cancelled at any moment (spoofing), and other exchanges
                aren&apos;t included.
              </p>
              <p>
                <b className="text-foreground">Estimated liquidations</b> come
                from the open-interest model on the Liquidation page — positions
                that might be force-closed if price reaches that level. They
                aren&apos;t orders and don&apos;t sit in the book.
              </p>
              <p>
                A large estimated liquidation cluster with thin resting
                liquidity nearby is where a move could cascade. It&apos;s a
                hypothesis to check, not a signal.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

function rowKey(r: LadderRow) {
  return `${r.side}:${r.price}`;
}

/** Map estimated liquidation levels onto the same buckets: long liqs (below price) → bid rows, shorts → ask rows. */
function bucketLiquidations(
  est: LiqEstimate | undefined,
  ladder: LadderRow[],
  step: number | undefined,
) {
  const out = new Map<string, number>();
  if (!est || !step || !ladder.length) return out;
  const keys = new Set(ladder.map(rowKey));
  const k = (x: number) => Math.round(x * 1e8) / 1e8;
  for (const l of est.current) {
    const key =
      l.side === "long"
        ? `bid:${k(Math.floor(l.price / step) * step)}`
        : `ask:${k(Math.ceil(l.price / step) * step)}`;
    if (keys.has(key)) out.set(key, (out.get(key) ?? 0) + l.size);
  }
  return out;
}

function useLiqEstimate(symbol: string, market: Market) {
  const [res, setRes] = useState<{ symbol: string; est: LiqEstimate }>();
  useEffect(() => {
    if (market !== "futures") return;
    let cancelled = false;
    const load = () =>
      fetchLiquidationEstimate(symbol, "3d")
        .then((d) => !cancelled && setRes({ symbol, est: d.estimate }))
        .catch(() => {});
    load();
    const id = setInterval(load, 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [symbol, market]);
  return market === "futures" && res?.symbol === symbol ? res.est : undefined;
}

function StatusBar({
  status,
  market,
  bidFloor,
  askCeil,
  mid,
}: {
  status?: StreamStatus;
  market: Market;
  bidFloor?: number;
  askCeil?: number;
  mid?: number;
}) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  // the clock ticks every 500 ms but messages arrive every ~100 ms, so a message can be "newer" than `now`
  const age =
    status?.lastMessageAt && now
      ? Math.max(0, now - status.lastMessageAt)
      : undefined;
  const stale = age !== undefined && age > 2000;
  const state = status?.state ?? "connecting";
  const dot =
    state === "live" && !stale
      ? "bg-good"
      : state === "error"
        ? "bg-critical"
        : "bg-warning";
  const reach =
    mid && bidFloor && askCeil && Number.isFinite(askCeil)
      ? Math.min((mid - bidFloor) / mid, (askCeil - mid) / mid) * 100
      : undefined;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border bg-card px-4 py-2.5 text-xs text-muted-foreground tabular">
      <span className="flex items-center gap-2 text-foreground">
        <span className={cn("size-2 rounded-full", dot)} />
        {state === "live" ? (stale ? "Live · STALE" : "Live · in sync") : state}
      </span>
      <span>Binance {market} · 100 ms diff stream</span>
      <span>
        last message{" "}
        {age === undefined ? "—" : `${(age / 1000).toFixed(1)}s ago`}
      </span>
      <span>update id {status?.lastUpdateId ?? "—"}</span>
      <span>
        resyncs {status?.resyncs ?? 0} · reconnects {status?.reconnects ?? 0}
      </span>
      <span>
        known depth ±{reach === undefined ? "—" : `${reach.toFixed(2)}%`}
      </span>
      {status?.error && (
        <span className="text-warning">last issue: {status.error}</span>
      )}
    </div>
  );
}

function Bar({
  width,
  color,
  label,
}: {
  width: number;
  color: string;
  label: string;
}) {
  return (
    <div className="relative h-4">
      <div
        className={cn("absolute inset-y-0 left-0 rounded-sm", color)}
        style={{ width: `${Math.max(0, Math.min(1, width)) * 100}%` }}
      />
      <span className="absolute inset-y-0 left-1.5 flex items-center text-[11px] text-foreground/90">
        {label}
      </span>
    </div>
  );
}

function Unknown() {
  return (
    <span
      className="text-muted-foreground"
      title="Band extends beyond the snapshot's depth"
    >
      beyond depth
    </span>
  );
}

function Seg({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
}) {
  return (
    <div className="flex rounded-lg border p-0.5">
      {options.map((o) => (
        <button
          key={o}
          onClick={() => onChange(o)}
          className={cn(
            "rounded-md px-2.5 py-1 text-xs capitalize",
            o === value
              ? "bg-accent text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o}
        </button>
      ))}
    </div>
  );
}
