"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CheckCircle2, CircleSlash, HelpCircle } from "lucide-react";
import { PageHeader } from "@/components/app-shell";
import { LiqBalance } from "@/components/liq-balance";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  fetchContext,
  fetchDailyHistory,
  type ContextSeries,
} from "@/data/history";
import {
  FEATURES,
  THRESHOLD_SIGMA,
  buildRows,
  labels,
  type Row,
} from "@/core/squeeze/dataset";
import {
  GATE_QUANTILE,
  MIN_EFFECTIVE,
  MIN_TRAIN,
  REFIT,
  RIDGE,
  TARGETS_TESTED,
  currentForecast,
  walkForward,
  type BacktestResult,
} from "@/core/squeeze/backtest";
import { money, pct } from "@/lib/format";
import { cn } from "@/lib/utils";

const SYMBOLS = [
  "BTCUSDT",
  "ETHUSDT",
  "SOLUSDT",
  "BNBUSDT",
  "XRPUSDT",
  "DOGEUSDT",
];
const HORIZONS = [
  { H: 3, label: "Short term", window: "next 3 days" },
  { H: 14, label: "Medium term", window: "next 14 days" },
  { H: 30, label: "Long term", window: "next 30 days" },
];
const selectCls =
  "h-8 rounded-lg border border-input bg-input/30 px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

interface SideResult {
  bt: BacktestResult;
  now?: ReturnType<typeof currentForecast>;
  movePct: number; // the threshold for this horizon, as % from today's close
}
interface Analysis {
  symbol: string;
  days: number;
  firstDay: number;
  lastDay: number;
  fetchedAt: number;
  results: { H: number; down: SideResult; up: SideResult }[];
  lastRow?: Row;
  funding: { last: number; mean7: number; pctile: number } | undefined;
}

const yieldToUi = () => new Promise((r) => setTimeout(r, 0));

async function analyse(
  symbol: string,
  onStage: (s: string) => void,
): Promise<Analysis> {
  onStage("Downloading daily history from Binance…");
  const h = await fetchDailyHistory(symbol);
  if (h.bars.length < 60)
    throw new Error(`Only ${h.bars.length} days of history`);
  const rows = buildRows(h.bars, h.funding, h.premium);
  const lastRow = [...rows].reverse().find((r) => r.x);
  const results: Analysis["results"] = [];
  for (const { H } of HORIZONS) {
    onStage(`Walk-forward backtest, ${H}-day horizon…`);
    await yieldToUi();
    const y = labels(h.bars, rows, H);
    const move = lastRow
      ? (1 - Math.exp(-THRESHOLD_SIGMA * lastRow.rv30 * Math.sqrt(H))) * 100
      : NaN;
    const moveUp = lastRow
      ? (Math.exp(THRESHOLD_SIGMA * lastRow.rv30 * Math.sqrt(H)) - 1) * 100
      : NaN;
    const down = {
      bt: walkForward(rows, y.down, H),
      now: currentForecast(rows, y.down),
      movePct: move,
    };
    await yieldToUi();
    const up = {
      bt: walkForward(rows, y.up, H),
      now: currentForecast(rows, y.up),
      movePct: moveUp,
    };
    results.push({ H, down, up });
  }
  const rates = h.funding.map((f) => f.rate);
  const last7 = rates.slice(-21);
  const mean7 = last7.reduce((a, b) => a + b, 0) / Math.max(1, last7.length);
  // percentile of the current 7-day mean among all historical 7-day means
  const roll: number[] = [];
  for (let i = 20; i < rates.length; i++)
    roll.push(rates.slice(i - 20, i + 1).reduce((a, b) => a + b, 0) / 21);
  const pctile = roll.length
    ? roll.filter((v) => v <= mean7).length / roll.length
    : NaN;
  return {
    symbol,
    days: h.bars.length,
    firstDay: h.bars[0].openTime,
    lastDay: h.bars[h.bars.length - 1].openTime,
    fetchedAt: h.fetchedAt,
    results,
    lastRow,
    funding: rates.length
      ? { last: rates[rates.length - 1], mean7, pctile }
      : undefined,
  };
}

export default function SqueezePage() {
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [state, setState] = useState<{
    symbol: string;
    stage?: string;
    data?: Analysis;
    error?: string;
  }>({ symbol: "BTCUSDT" });
  const [context, setContext] = useState<{
    symbol: string;
    series: ContextSeries[];
  }>();

  useEffect(() => {
    let cancelled = false;
    analyse(symbol, (stage) => !cancelled && setState({ symbol, stage }))
      .then((data) => !cancelled && setState({ symbol, data }))
      .catch(
        (e: Error) => !cancelled && setState({ symbol, error: e.message }),
      );
    fetchContext(symbol).then(
      (series) => !cancelled && setContext({ symbol, series }),
    );
    return () => {
      cancelled = true;
    };
  }, [symbol]);

  const cur = state.symbol === symbol ? state : { symbol, stage: "Starting…" };
  const a = cur.data;

  return (
    <>
      <PageHeader
        title="Squeeze risk"
        description="Who has more to liquidate: longs or shorts."
        actions={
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
        }
      />

      <LiqBalance symbol={symbol} />

      <details className="group">
        <summary className="mb-4 cursor-pointer text-sm text-muted-foreground select-none hover:text-foreground">
          Historical model, backtest and method
        </summary>

        {cur.error && (
          <Card className="mb-4">
            <CardContent className="text-sm text-destructive">
              Couldn&apos;t load history: {cur.error}. Nothing is shown rather
              than a partial result.
            </CardContent>
          </Card>
        )}
        {!a && !cur.error && (
          <p className="mb-4 text-sm text-muted-foreground">{cur.stage}</p>
        )}

        {a && (
          <>
            <p className="mb-4 text-xs text-muted-foreground tabular">
              {a.days} completed daily candles (
              {new Date(a.firstDay).toISOString().slice(0, 10)} →{" "}
              {new Date(a.lastDay).toISOString().slice(0, 10)} UTC) · fetched{" "}
              {new Date(a.fetchedAt).toLocaleTimeString()} · Binance USDⓈ-M{" "}
              {a.symbol}
            </p>
            <div className="grid gap-4 xl:grid-cols-3">
              {a.results.map((r, i) => (
                <Card key={r.H}>
                  <CardHeader>
                    <CardTitle>
                      {HORIZONS[i].label} · {HORIZONS[i].window}
                    </CardTitle>
                    <CardDescription>
                      Event threshold = {THRESHOLD_SIGMA}× 30-day daily
                      volatility × √{r.H}, measured from today&apos;s close.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <SideCard
                      title="Longs flushed"
                      what={`price trades ≥ ${r.down.movePct.toFixed(1)}% below today's close`}
                      s={r.down}
                    />
                    <SideCard
                      title="Shorts squeezed"
                      what={`price trades ≥ ${r.up.movePct.toFixed(1)}% above today's close`}
                      s={r.up}
                    />
                  </CardContent>
                </Card>
              ))}
            </div>

            <BacktestTable a={a} />
          </>
        )}

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <ObservedCard
            a={a}
            context={context?.symbol === symbol ? context.series : undefined}
          />
          <Card>
            <CardHeader>
              <CardTitle>Estimated positioning</CardTitle>
              <CardDescription>
                Model outputs, not observations. Not inputs to the probabilities
                above.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm text-muted-foreground">
              <p>
                Where liquidations might sit is estimated from open-interest
                changes with an assumed leverage mix — see the{" "}
                <Link
                  href="/liquidations"
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  liquidation map
                </Link>{" "}
                and the{" "}
                <Link
                  href="/orderbook"
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  order book
                </Link>{" "}
                page, which puts it next to real resting liquidity.
              </p>
              <p>
                It isn&apos;t in the probability because it can&apos;t be
                backtested: Binance keeps only 30 days of open-interest history
                and publishes no historical liquidations.
              </p>
            </CardContent>
          </Card>
        </div>

        <Method />
      </details>
    </>
  );
}

function SideCard({
  title,
  what,
  s,
}: {
  title: string;
  what: string;
  s: SideResult;
}) {
  const { bt, now } = s;
  const base = now?.base ?? bt.eventRate;
  return (
    <div className="rounded-lg border p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">{title}</span>
        <Verdict v={bt.verdict} />
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">{what}</p>
      <div className="mt-2 grid grid-cols-2 gap-2 tabular">
        <div>
          <div className="text-[11px] text-muted-foreground">
            Historical base rate
          </div>
          <div className="text-xl font-semibold">{pct(base * 100, 0)}</div>
        </div>
        <div>
          <div className="text-[11px] text-muted-foreground">Model, today</div>
          {bt.verdict === "skill" && now ? (
            <div className="text-xl font-semibold">
              {pct(now.model * 100, 0)}
            </div>
          ) : (
            <div className="pt-1 text-xs text-muted-foreground">
              {bt.verdict === "insufficient-data"
                ? "not enough history to test"
                : "withheld — didn't beat the base rate"}
            </div>
          )}
        </div>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground tabular">
        Out-of-sample skill vs base rate:{" "}
        {bt.skillCI ? (
          <>
            {pct(bt.skillVsBase.model * 100, 1, true)} (90% CI{" "}
            {pct(bt.skillCI.lo * 100, 1, true)} to{" "}
            {pct(bt.skillCI.hi * 100, 1, true)}; gate{" "}
            {(GATE_QUANTILE * 100).toFixed(1)}% quantile{" "}
            {pct(bt.skillCI.gate * 100, 1, true)}) · n<sub>eff</sub>≈
            {bt.effectiveN.toFixed(0)}
          </>
        ) : (
          `n/a (effective sample ${bt.effectiveN.toFixed(0)} < ${MIN_EFFECTIVE})`
        )}
      </p>
    </div>
  );
}

function Verdict({ v }: { v: BacktestResult["verdict"] }) {
  if (v === "skill")
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-good/40 bg-good/10 px-1.5 py-0.5 text-[11px] text-[#5fd35f]">
        <CheckCircle2 className="size-3" /> beats baseline
      </span>
    );
  if (v === "no-skill")
    return (
      <span className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] text-muted-foreground">
        <CircleSlash className="size-3" /> no demonstrated skill
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-dashed px-1.5 py-0.5 text-[11px] text-muted-foreground">
      <HelpCircle className="size-3" /> insufficient data
    </span>
  );
}

function BacktestTable({ a }: { a: Analysis }) {
  const rows = a.results.flatMap((r) => [
    { name: `${r.H}d · longs flushed`, bt: r.down.bt },
    { name: `${r.H}d · shorts squeezed`, bt: r.up.bt },
  ]);
  const f = (x: number) => (Number.isFinite(x) ? x.toFixed(4) : "—");
  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>Walk-forward backtest</CardTitle>
        <CardDescription>
          Out-of-sample only. Brier score: lower is better. Skill = 1 − Brier /
          Brier(base rate). AUC 0.5 = no ranking ability. Every forecaster is
          trained under the same purge.
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-xs tabular">
          <thead className="text-muted-foreground">
            <tr className="border-b text-right">
              <th className="py-2 pr-3 text-left font-normal">Event</th>
              <th className="py-2 pr-3 font-normal">Test days</th>
              <th className="py-2 pr-3 font-normal">Event rate</th>
              <th className="py-2 pr-3 font-normal">Brier: base</th>
              <th className="py-2 pr-3 font-normal">recent 1y</th>
              <th className="py-2 pr-3 font-normal">funding only</th>
              <th className="py-2 pr-3 font-normal">model</th>
              <th className="py-2 pr-3 font-normal">Model AUC</th>
              <th className="py-2 pr-3 font-normal">Skill: funding</th>
              <th className="py-2 font-normal">Skill: model</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ name, bt }) => (
              <tr key={name} className="border-b text-right last:border-0">
                <td className="py-1.5 pr-3 text-left">{name}</td>
                <td className="py-1.5 pr-3">{bt.scores.model.n}</td>
                <td className="py-1.5 pr-3">{pct(bt.eventRate * 100, 1)}</td>
                <td className="py-1.5 pr-3">{f(bt.scores.base.brier)}</td>
                <td className="py-1.5 pr-3">{f(bt.scores.recent.brier)}</td>
                <td className="py-1.5 pr-3">{f(bt.scores.funding.brier)}</td>
                <td className="py-1.5 pr-3">{f(bt.scores.model.brier)}</td>
                <td className="py-1.5 pr-3">
                  {bt.scores.model.auc?.toFixed(3) ?? "—"}
                </td>
                <td className="py-1.5 pr-3">
                  {pct(bt.skillVsBase.funding * 100, 1, true)}
                </td>
                <td
                  className={cn(
                    "py-1.5",
                    bt.verdict === "skill" && "text-[#5fd35f]",
                  )}
                >
                  {pct(bt.skillVsBase.model * 100, 1, true)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

function percentile(values: number[], v: number) {
  return values.length
    ? values.filter((x) => x <= v).length / values.length
    : NaN;
}

function ObservedCard({
  a,
  context,
}: {
  a?: Analysis;
  context?: ContextSeries[];
}) {
  const x = a?.lastRow?.x;
  const fi = (k: string) => FEATURES.findIndex((f) => f.key === k);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Observed now</CardTitle>
        <CardDescription>
          Raw market data. Percentiles are against the history available for
          that series.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <table className="w-full text-sm tabular">
          <tbody>
            {a?.funding && (
              <Obs
                name="Funding, 7-day mean (per 8h)"
                value={`${(a.funding.mean7 * 100).toFixed(4)}%`}
                note={`${pct(a.funding.pctile * 100, 0)} percentile since ${new Date(a.firstDay).getUTCFullYear()} · in model`}
              />
            )}
            {x && (
              <Obs
                name="Futures premium, 3-day mean"
                value={`${(x[fi("prem3d")] * 100).toFixed(3)}%`}
                note="in model"
              />
            )}
            {x && (
              <Obs
                name="30-day realised vol (daily)"
                value={`${(x[fi("rv30")] * 100).toFixed(2)}%`}
                note="in model"
              />
            )}
            {x && (
              <Obs
                name="7d / 30d vol ratio"
                value={Math.exp(x[fi("volRatio")]).toFixed(2)}
                note="in model"
              />
            )}
            {context?.map((c) => {
              const last = c.values[c.values.length - 1];
              if (c.error || !last)
                return (
                  <Obs
                    key={c.name}
                    name={c.name}
                    value="unavailable"
                    note={c.error ?? "no data"}
                  />
                );
              const first = c.values[0];
              const p = percentile(
                c.values.map((v) => v.v),
                last.v,
              );
              return (
                <Obs
                  key={c.name}
                  name={c.name}
                  value={
                    c.unit === "usd"
                      ? money(last.v, { compact: true })
                      : last.v.toFixed(2)
                  }
                  note={`${c.unit === "usd" ? `${pct(((last.v - first.v) / first.v) * 100, 1, true)} over ${Math.round((last.t - first.t) / 86400000)}d · ` : ""}${pct(p * 100, 0)} pct of last 30d · not in model (30d history only)`}
                />
              );
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

function Obs({
  name,
  value,
  note,
}: {
  name: string;
  value: string;
  note: string;
}) {
  return (
    <tr className="border-b align-top last:border-0">
      <td className="py-1.5 pr-3 text-muted-foreground">{name}</td>
      <td className="py-1.5 pr-3 text-right font-medium">{value}</td>
      <td className="py-1.5 text-right text-[11px] text-muted-foreground">
        {note}
      </td>
    </tr>
  );
}

function Method() {
  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>Method, assumptions and limits</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 text-sm text-muted-foreground md:grid-cols-2">
        <div className="space-y-2">
          <p>
            <b className="text-foreground">What is predicted.</b> Not
            liquidations — there&apos;s no free historical liquidation data to
            learn from — but their price footprint: a move of at least{" "}
            {THRESHOLD_SIGMA}× recent daily volatility × √horizon against one
            side, judged on intraday highs/lows. The threshold uses only
            volatility known today.
          </p>
          <p>
            <b className="text-foreground">Inputs.</b>{" "}
            {FEATURES.map((f) => f.label).join("; ")}. All computed from data
            timestamped at or before each day&apos;s close. Open interest,
            long/short ratios and taker flow are shown above but excluded:
            Binance serves only 30 days of them, which can&apos;t be tested.
          </p>
          <p>
            <b className="text-foreground">Model.</b> Logistic regression with
            ridge penalty λ={RIDGE} on standardised features (scaling fitted on
            training data only).
          </p>
        </div>
        <div className="space-y-2">
          <p>
            <b className="text-foreground">Testing.</b> Walk-forward from day{" "}
            {MIN_TRAIN}, refitting every {REFIT} days. Training rows must have
            their whole label window end before the test block (purge), so
            overlapping horizons can&apos;t leak. Compared with the expanding
            base rate, a rolling 1-year base rate and funding alone.
          </p>
          <p>
            <b className="text-foreground">When a number is shown.</b> Only if
            the {(GATE_QUANTILE * 100).toFixed(1)}% quantile of the model&apos;s
            moving-block-bootstrapped Brier skill over the base rate is above
            zero (5% split across the {TARGETS_TESTED} targets tested — a
            Bonferroni correction, so one lucky target doesn&apos;t get shown)
            and the effective sample (test days ÷ horizon) is at least{" "}
            {MIN_EFFECTIVE}. Otherwise you see the base rate and the reason. The
            threshold ({THRESHOLD_SIGMA}σ), features and gate were fixed before
            looking at results.
          </p>
          <p>
            <b className="text-foreground">Limits.</b> Regimes change; one
            exchange; daily resolution; overlapping windows make samples
            dependent (handled approximately by block bootstrap). A probability
            is not a trade signal. Not financial advice.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
