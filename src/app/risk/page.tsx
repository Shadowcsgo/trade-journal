"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { OctagonAlert, RefreshCw, Save } from "lucide-react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { SEVERITY_STYLE, SeverityIcon } from "@/components/issue-badges";
import { useJournal } from "@/hooks/use-journal";
import { useLiveAccount } from "@/hooks/use-live-account";
import { LevelsVsLiquidations } from "@/components/levels-vs-liquidations";
import { calculateRisk, type RiskResult } from "@/core/risk/position-size";
import { fetchPrice } from "@/data/binance";
import { db, newId } from "@/storage/db";
import { levelAt } from "@/core/journal/schema";
import { money, num, pct, price } from "@/lib/format";
import { cn } from "@/lib/utils";

const n = (s: string) => (s.trim() === "" ? undefined : Number(s));

export default function RiskPage() {
  const { stats, settings, loading } = useJournal();
  if (loading) return <PageHeader title="Risk calculator" />;
  // balance defaults to journal equity, risk to your max-risk setting
  return (
    <RiskCalculator
      equity={stats.equity}
      maxRiskPct={settings.maxRiskPct}
      wallet={settings.walletAddress}
    />
  );
}

function RiskCalculator({
  equity,
  maxRiskPct,
  wallet,
}: {
  equity: number | undefined;
  maxRiskPct: number;
  wallet?: string;
}) {
  const live = useLiveAccount(wallet);
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [balance, setBalance] = useState(
    equity === undefined ? "" : equity.toFixed(2),
  );
  const [riskMode, setRiskMode] = useState<"pct" | "usd">("pct");
  const [riskValue, setRiskValue] = useState(String(maxRiskPct));
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");
  const [tp, setTp] = useState("");
  const [leverage, setLeverage] = useState("5");
  const [feePct, setFeePct] = useState("0.05");
  const [mmrPct, setMmrPct] = useState("0.5");
  const [fetching, setFetching] = useState(false);

  const result = useMemo(
    () =>
      calculateRisk({
        balance: n(balance) ?? 0,
        riskMode,
        riskValue: n(riskValue) ?? 0,
        entry: n(entry) ?? 0,
        stop: n(stop),
        takeProfit: n(tp),
        leverage: n(leverage) ?? 1,
        feePct: n(feePct) ?? 0,
        mmrPct: n(mmrPct) ?? 0,
      }),
    [balance, riskMode, riskValue, entry, stop, tp, leverage, feePct, mmrPct],
  );

  async function useLivePrice() {
    setFetching(true);
    try {
      const p = await fetchPrice(symbol.toUpperCase());
      setEntry(String(p));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setFetching(false);
    }
  }

  async function logTrade(r: RiskResult) {
    await db.trades.put({
      id: newId(),
      symbol: symbol.toUpperCase(),
      side: r.side,
      entryPrice: n(entry)!,
      quantity: +r.quantity.toPrecision(6),
      entryTime: Date.now(),
      entryFee: 0,
      funding: 0,
      exits: [],
      stopLoss: levelAt(n(stop)),
      takeProfit: levelAt(n(tp)),
      leverage: n(leverage),
      source: "manual",
    });
    toast.success("Logged as an open trade — add the exit when you close it.");
  }

  const ok = "error" in result ? undefined : result;
  const noStop = "error" in result && result.error === "NO_STOP";

  return (
    <>
      <PageHeader
        title="Risk calculator"
        description="Size the position from the stop, not the other way round."
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle>Trade plan</CardTitle>
            <CardDescription>
              Side is detected from where your stop sits.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-[1fr_auto] items-end gap-2">
              <Field
                label="Symbol"
                value={symbol}
                onChange={(v) => setSymbol(v.toUpperCase())}
              />
              <Button
                variant="outline"
                onClick={useLivePrice}
                disabled={fetching}
              >
                <RefreshCw className={cn(fetching && "animate-spin")} /> Live
                price
              </Button>
            </div>
            <div className="grid grid-cols-[1fr_auto] items-end gap-2">
              <Field
                label="Account balance (USD)"
                value={balance}
                onChange={setBalance}
              />
              {live.data?.equityUsd !== undefined && (
                <Button
                  variant="outline"
                  onClick={() => setBalance(live.data!.equityUsd!.toFixed(2))}
                >
                  Live {money(live.data.equityUsd, { compact: true })}
                </Button>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>Risk per trade</Label>
              <div className="flex gap-2">
                <Input
                  inputMode="decimal"
                  value={riskValue}
                  onChange={(e) => setRiskValue(e.target.value)}
                />
                <div className="grid shrink-0 grid-cols-2 rounded-lg border p-0.5">
                  {(["pct", "usd"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setRiskMode(m)}
                      className={cn(
                        "rounded-md px-3 text-sm",
                        riskMode === m
                          ? "bg-accent text-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      {m === "pct" ? "%" : "$"}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Entry" value={entry} onChange={setEntry} />
              <Field
                label="Stop loss"
                value={stop}
                onChange={setStop}
                invalid={noStop && !!entry}
              />
              <Field label="Take profit" value={tp} onChange={setTp} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Leverage" value={leverage} onChange={setLeverage} />
              <Field label="Fee % / side" value={feePct} onChange={setFeePct} />
              <Field
                label="Maint. margin %"
                value={mmrPct}
                onChange={setMmrPct}
              />
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          {noStop && entry && (
            <div
              role="alert"
              className="flex gap-3 rounded-xl border border-critical/50 bg-critical/10 p-4 text-sm"
            >
              <OctagonAlert className="mt-0.5 size-5 shrink-0 text-[#ff8f8f]" />
              <div>
                <p className="font-semibold text-[#ffb3b3]">
                  Do not trade without a stop loss.
                </p>
                <p className="mt-1 text-foreground/80">
                  Position size can only be calculated from the distance to your
                  stop. Without one, your risk is whatever the market decides.
                </p>
              </div>
            </div>
          )}
          {"error" in result && !noStop && (
            <p className="text-sm text-muted-foreground">{result.error}</p>
          )}
          {"error" in result && noStop && !entry && (
            <p className="text-sm text-muted-foreground">
              Enter an entry price and a stop loss.
            </p>
          )}

          {ok && (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                <Out
                  label="Position size"
                  value={`${num(ok.quantity, 6)} ${symbol.replace(/USDT|USDC|USD$/, "")}`}
                  big
                />
                <Out label="Position value" value={money(ok.notional)} big />
                <Out
                  label="Margin required"
                  value={money(ok.margin)}
                  sub={`at ${n(leverage) ?? 1}x`}
                  big
                />
                <Out
                  label="Side"
                  value={
                    <span
                      className={
                        ok.side === "long" ? "text-profit" : "text-loss"
                      }
                    >
                      {ok.side.toUpperCase()}
                    </span>
                  }
                />
                <Out
                  label="Loss at stop (incl. fees)"
                  value={
                    <span className="text-loss">{money(-ok.lossAtStop)}</span>
                  }
                  sub={`${pct(ok.riskPct, 2)} of account`}
                />
                <Out
                  label="Profit at target"
                  value={
                    ok.rewardAtTp !== undefined ? (
                      <span className="text-profit">
                        {money(ok.rewardAtTp, { sign: true })}
                      </span>
                    ) : (
                      "—"
                    )
                  }
                />
                <Out
                  label="Risk : reward"
                  value={ok.rr !== undefined ? `1 : ${ok.rr.toFixed(2)}` : "—"}
                  sub={
                    ok.breakevenWinRate !== undefined
                      ? `Break-even win rate ${pct(ok.breakevenWinRate * 100, 0)}`
                      : undefined
                  }
                />
                <Out
                  label="Stop distance"
                  value={pct(ok.stopDistancePct, 2)}
                  sub={price(ok.stopDistance)}
                />
                <Out
                  label="Est. liquidation"
                  value={
                    ok.liquidationPrice
                      ? price(ok.liquidationPrice)
                      : "none (1x)"
                  }
                  sub="isolated margin, approx."
                />
              </div>

              {ok.warnings.length > 0 && (
                <div className="space-y-2">
                  {ok.warnings.map((w, i) => (
                    <div
                      key={i}
                      className={cn(
                        "flex items-start gap-2 rounded-lg border px-3 py-2 text-sm",
                        SEVERITY_STYLE[w.level],
                      )}
                    >
                      <SeverityIcon
                        severity={w.level}
                        className="mt-0.5 size-4"
                      />
                      {w.text}
                    </div>
                  ))}
                </div>
              )}

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    Your levels vs estimated liquidations
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <LevelsVsLiquidations
                    symbol={symbol}
                    levels={{
                      entry: n(entry)!,
                      stop: n(stop),
                      tp: n(tp),
                      liq: ok.liquidationPrice ?? undefined,
                    }}
                  />
                </CardContent>
              </Card>

              <div className="flex flex-wrap items-center gap-3">
                <Button variant="outline" onClick={() => logTrade(ok)}>
                  <Save /> Log as open trade
                </Button>
                <p className="text-xs text-muted-foreground">
                  Liquidation is an estimate — exchanges use tiered maintenance
                  margin. Not financial advice.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

function Field({
  label,
  value,
  onChange,
  invalid,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
}) {
  const id = label.replace(/\W+/g, "-").toLowerCase();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid}
      />
    </div>
  );
}

function Out({
  label,
  value,
  sub,
  big,
}: {
  label: string;
  value: React.ReactNode;
  sub?: string;
  big?: boolean;
}) {
  return (
    <div className="rounded-xl border bg-card p-3.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-1 font-semibold tabular",
          big ? "text-xl" : "text-base",
        )}
      >
        {value}
      </div>
      {sub && (
        <div className="mt-0.5 text-xs text-muted-foreground tabular">
          {sub}
        </div>
      )}
    </div>
  );
}
