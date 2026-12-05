"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertTriangle, Info, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  LiquidationHeatmap,
  HeatLegend,
} from "@/components/charts/liquidation-heatmap";
import {
  RANGES,
  fetchLiquidationEstimate,
  type LiqFetchResult,
  type RangeKey,
} from "@/data/liquidation";
import {
  LEVERAGE_TIERS,
  currentMap,
  largestCluster,
  type LiqEstimate,
  type MapRow,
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
  "SUIUSDT",
];
const TIER_COLORS: Record<number, string> = {
  10: "#3987e5",
  25: "#d95926",
  50: "#199e70",
  100: "#c98500",
};
const MIN_COVERAGE = 0.9;
const selectCls =
  "h-8 rounded-lg border border-input bg-input/30 px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

export default function LiquidationsPage() {
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [range, setRange] = useState<RangeKey>("3d");
  const [nonce, setNonce] = useState(0);
  const reqKey = `${symbol}|${range}|${nonce}`;
  const [res, setRes] = useState<{
    key: string;
    data?: LiqFetchResult;
    error?: string;
  }>();

  useEffect(() => {
    let cancelled = false;
    fetchLiquidationEstimate(symbol, range)
      .then((data) => !cancelled && setRes({ key: reqKey, data }))
      .catch(
        (e: Error) => !cancelled && setRes({ key: reqKey, error: e.message }),
      );
    return () => {
      cancelled = true;
    };
  }, [symbol, range, reqKey]);

  useEffect(() => {
    const id = setInterval(() => setNonce((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  const loading = res?.key !== reqKey;
  const sameView = res?.key.startsWith(`${symbol}|${range}|`);
  const est = sameView ? res?.data?.estimate : undefined;
  const coverage = est ? est.coverage.withOi / est.coverage.candles : 0;
  const usable = est && coverage >= MIN_COVERAGE;

  return (
    <>
      <PageHeader
        title="Liquidation levels (estimated)"
        description="A model of where leveraged positions may be force-closed. Observed inputs, assumed leverage — read the method below."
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
            <div className="flex rounded-lg border p-0.5">
              {(Object.keys(RANGES) as RangeKey[]).map((r) => (
                <button
                  key={r}
                  onClick={() => setRange(r)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs",
                    r === range
                      ? "bg-accent text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setNonce((n) => n + 1)}
              disabled={loading}
            >
              <RefreshCw className={cn(loading && "animate-spin")} /> Refresh
            </Button>
          </>
        }
      />

      {sameView && res?.error && (
        <Card className="mb-4">
          <CardContent className="text-sm text-destructive">
            No estimate: {res.error}. Open-interest history is required and
            there is no substitute for it. Binance futures endpoints are also
            blocked in some countries.
          </CardContent>
        </Card>
      )}

      {est && !usable && (
        <Card className="mb-4">
          <CardContent className="flex gap-2 text-sm text-warning">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            Insufficient data: open interest was available for only{" "}
            {est.coverage.withOi} of {est.coverage.candles} candles (
            {pct(coverage * 100, 0)}). The estimate isn&apos;t shown below{" "}
            {pct(MIN_COVERAGE * 100, 0)} coverage.
          </CardContent>
        </Card>
      )}

      {usable && est && res?.data && <Summary est={est} data={res.data} />}

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>
              {symbol} perpetual · {range} ·{" "}
              <span className="font-normal text-muted-foreground">
                estimated
              </span>
            </CardTitle>
            <CardDescription>
              Time → price. White line = observed close. Cell brightness =
              modelled liquidation notional still resting there.
            </CardDescription>
          </div>
          <HeatLegend />
        </CardHeader>
        <CardContent>
          {usable && est ? (
            <LiquidationHeatmap model={est} />
          ) : (
            <div className="grid h-[520px] place-items-center text-sm text-muted-foreground">
              {loading ? "Loading Binance data…" : "No estimate to show"}
            </div>
          )}
        </CardContent>
      </Card>

      {usable && est && <MapCard est={est} />}

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Info className="size-4" /> What is observed, what is assumed
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm text-muted-foreground md:grid-cols-2">
          <div>
            <p className="font-medium text-foreground">
              Observed (Binance, public)
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              <li>Futures candles (high / low / close)</li>
              <li>Aggregate open-interest value per period</li>
              <li>Long/short ratio by number of accounts</li>
            </ul>
            <p className="mt-3 font-medium text-foreground">
              Assumed (not observable)
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              <li>
                Leverage mix:{" "}
                {LEVERAGE_TIERS.map((t) => `${t.lev}x ${t.weight * 100}%`).join(
                  ", ",
                )}
              </li>
              <li>New positions enter at the candle&apos;s typical price</li>
              <li>
                An OI increase is all new positions; a decrease closes positions
                pro-rata
              </li>
              <li>
                Account ratio ≈ size ratio (it isn&apos;t — whales count once)
              </li>
              <li>
                Isolated margin, one maintenance tier (0.4%), fees ignored
              </li>
            </ul>
          </div>
          <div>
            <p className="font-medium text-foreground">
              Why it can&apos;t be exact
            </p>
            <p className="mt-1">
              Exchanges don&apos;t publish positions. Every public liquidation
              map — CoinGlass included — is a model of this kind with its own
              assumptions and exchange coverage. This one uses Binance only.
            </p>
            <p className="mt-3 font-medium text-foreground">
              Why it isn&apos;t validated here
            </p>
            <p className="mt-1">
              Checking it needs historical liquidation prints. Binance no longer
              offers them over REST; its live liquidation stream sends at most
              one event per symbol per second, so it undercounts. Collecting
              that stream over weeks would allow a rough check. Until then,
              treat bright zones as areas of interest, not prices. Not financial
              advice.
            </p>
          </div>
        </CardContent>
      </Card>
    </>
  );
}

function Summary({ est, data }: { est: LiqEstimate; data: LiqFetchResult }) {
  const lc = largestCluster(est, "long");
  const sc = largestCluster(est, "short");
  const rel = (p: number) =>
    pct(((p - est.lastPrice) / est.lastPrice) * 100, 2, true);
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
      <Tile
        label="Last close (observed)"
        value={price(est.lastPrice)}
        sub={`fetched ${new Date(data.fetchedAt).toLocaleTimeString()}`}
      />
      <Tile
        label="Largest long cluster below (est.)"
        value={lc ? price(lc.price) : "—"}
        sub={
          lc
            ? `${money(lc.size, { compact: true })} · ${rel(lc.price)}`
            : undefined
        }
      />
      <Tile
        label="Largest short cluster above (est.)"
        value={sc ? price(sc.price) : "—"}
        sub={
          sc
            ? `${money(sc.size, { compact: true })} · ${rel(sc.price)}`
            : undefined
        }
      />
      <Tile
        label="Data coverage"
        value={`${est.coverage.withOi}/${est.coverage.candles} candles`}
        sub={
          data.ratioError
            ? `L/S ratio unavailable (${data.ratioError}) → 50/50 split`
            : `L/S ratio on ${est.coverage.withRatio} OI increases`
        }
      />
    </div>
  );
}

function MapCard({ est }: { est: LiqEstimate }) {
  const rows = useMemo(
    () =>
      currentMap(est).map((r) => ({
        ...r,
        label: price(r.price),
        ...Object.fromEntries(
          Object.entries(r.byLev).map(([k, v]) => [`l${k}`, v]),
        ),
      })),
    [est],
  );
  const pivot = rows.find((r) => r.price >= est.lastPrice)?.label;
  return (
    <Card className="mt-4">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Liquidation map now (estimated)</CardTitle>
          <CardDescription>
            Modelled levels still resting within ±12% of price. Below the line:
            longs. Above: shorts.
          </CardDescription>
        </div>
        <div className="flex gap-3 text-xs text-muted-foreground">
          {LEVERAGE_TIERS.map((t) => (
            <span key={t.lev} className="flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-sm"
                style={{ background: TIER_COLORS[t.lev] }}
              />
              {t.lev}x (assumed)
            </span>
          ))}
        </div>
      </CardHeader>
      <CardContent>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart
            data={rows}
            margin={{ top: 8, right: 8, bottom: 0, left: 8 }}
            barCategoryGap={1}
          >
            <CartesianGrid vertical={false} stroke="#2c2c2a" />
            <XAxis
              dataKey="label"
              stroke="#898781"
              fontSize={11}
              tickLine={false}
              axisLine={{ stroke: "#383835" }}
              interval={9}
            />
            <YAxis
              stroke="#898781"
              fontSize={11}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v) => money(v, { compact: true })}
              width={64}
            />
            {pivot && (
              <ReferenceLine
                x={pivot}
                stroke="#f0efec"
                strokeDasharray="4 4"
                label={{
                  value: "price",
                  fill: "#c3c2b7",
                  fontSize: 11,
                  position: "top",
                }}
              />
            )}
            <Tooltip
              cursor={{ fill: "rgba(255,255,255,0.05)" }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const r = payload[0].payload as MapRow & { label: string };
                return (
                  <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-lg tabular">
                    <div className="font-medium">
                      {r.label}{" "}
                      <span className="text-muted-foreground">
                        (
                        {pct(
                          ((r.price - est.lastPrice) / est.lastPrice) * 100,
                          2,
                          true,
                        )}
                        )
                      </span>
                    </div>
                    <div className="mt-1 text-muted-foreground">
                      Estimated {r.price < est.lastPrice ? "long" : "short"}{" "}
                      liquidations
                    </div>
                    {LEVERAGE_TIERS.map((t) => (
                      <div key={t.lev} className="flex justify-between gap-6">
                        <span className="text-muted-foreground">{t.lev}x</span>
                        <span>{money(r.byLev[t.lev], { compact: true })}</span>
                      </div>
                    ))}
                    <div className="mt-1 flex justify-between gap-6 border-t pt-1">
                      <span className="text-muted-foreground">
                        Cumulative from price
                      </span>
                      <span className="font-medium">
                        {money(r.cumulative, { compact: true })}
                      </span>
                    </div>
                  </div>
                );
              }}
            />
            {LEVERAGE_TIERS.map((t, i) => (
              <Bar
                key={t.lev}
                dataKey={`l${t.lev}`}
                stackId="a"
                fill={TIER_COLORS[t.lev]}
                radius={i === LEVERAGE_TIERS.length - 1 ? [3, 3, 0, 0] : 0}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}

function Tile({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-xl border bg-card p-3.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular">{value}</div>
      {sub && (
        <div className="mt-0.5 text-xs text-muted-foreground tabular">
          {sub}
        </div>
      )}
    </div>
  );
}
