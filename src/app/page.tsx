"use client";

import Link from "next/link";
import { useState } from "react";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/app-shell";
import { StatTile } from "@/components/stat-tile";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  EquityChart,
  DrawdownChart,
  PnlChart,
} from "@/components/charts/equity-chart";
import { AssetChart } from "@/components/charts/asset-chart";
import { MonthCalendar } from "@/components/calendar-heatmap";
import {
  DisciplineSummary,
  StopLossBanner,
} from "@/components/discipline-panel";
import { DemoNotice, EmptyJournal } from "@/components/empty-journal";
import { TradeFormDialog } from "@/components/trade-form";
import { IssueBadges } from "@/components/issue-badges";
import { useJournal } from "@/hooks/use-journal";
import { Portfolio } from "@/components/portfolio";
import { TopCoins } from "@/components/top-coins";
import {
  ConnectWallet,
  SyncButton,
  OnChainCard,
} from "@/components/dashboard-wallet";
import { closeTime, isClosed, netPnl } from "@/core/journal/pnl";
import { dateTime, money, pct, pnlClass, ratio } from "@/lib/format";
import { cn } from "@/lib/utils";

const SMALL_SAMPLE = 30;

export default function DashboardPage() {
  const {
    trades,
    stats: s,
    issues,
    loading,
    demoCount,
    settings,
  } = useJournal();
  const [adding, setAdding] = useState(false);
  const [view, setView] = useState<"pnl" | "equity">("pnl");

  const header = (
    <PageHeader
      title="Dashboard"
      description="Trade statistics use fully closed trades. Equity, returns and drawdown include partial exits and fees."
      actions={
        <Button onClick={() => setAdding(true)}>
          <Plus /> Add trade
        </Button>
      }
    />
  );

  if (loading) return header;
  if (!trades.length)
    return (
      <>
        {header}
        {settings.walletAddress ? (
          <>
            <Portfolio address={settings.walletAddress} />
            <div className="grid gap-4 xl:grid-cols-3">
              <EmptyJournal
                className="xl:col-span-2"
                onAdd={() => setAdding(true)}
                extra={
                  <SyncButton
                    address={settings.walletAddress}
                    variant="default"
                    size="default"
                    label="Import trades from wallet"
                  />
                }
              />
              <OnChainCard
                address={settings.walletAddress}
                rpc={settings.rpcUrl}
              />
            </div>
          </>
        ) : (
          <>
            <ConnectWallet />
            <EmptyJournal onAdd={() => setAdding(true)} />
          </>
        )}
        <div className="mt-4">
          <TopCoins />
        </div>
        <TradeFormDialog open={adding} onOpenChange={setAdding} />
      </>
    );

  const recent = [...trades]
    .filter(isClosed)
    .sort((a, b) => closeTime(b) - closeTime(a))
    .slice(0, 8);
  const small = s.closedCount < SMALL_SAMPLE;

  return (
    <>
      {header}
      {settings.walletAddress ? (
        <Portfolio address={settings.walletAddress} />
      ) : (
        <ConnectWallet />
      )}
      <DemoNotice count={demoCount} />
      <StopLossBanner stats={s} />
      {small && (
        <p className="mb-4 text-sm text-muted-foreground">
          Only {s.closedCount} closed trade{s.closedCount === 1 ? "" : "s"}. Win
          rate, profit factor and expectancy are very noisy below ~
          {SMALL_SAMPLE} trades — don&apos;t draw conclusions yet.
        </p>
      )}

      <div className="mb-4 grid gap-4 xl:grid-cols-3">
        <Card
          className={settings.walletAddress ? "xl:col-span-2" : "xl:col-span-3"}
        >
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Recent closed trades</CardTitle>
            <div className="flex gap-2">
              {settings.walletAddress && (
                <SyncButton address={settings.walletAddress} />
              )}
              <Link
                href="/trades"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                All trades
              </Link>
            </div>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-3 font-normal">Closed</th>
                  <th className="py-2 pr-3 font-normal">Symbol</th>
                  <th className="py-2 pr-3 font-normal">Side</th>
                  <th className="py-2 pr-3 text-right font-normal">Net P&L</th>
                  <th className="py-2 font-normal">Issues</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((t) => {
                  const n = netPnl(t);
                  return (
                    <tr key={t.id} className="border-b last:border-0">
                      <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground tabular">
                        {dateTime(closeTime(t))}
                      </td>
                      <td className="py-2 pr-3 font-medium whitespace-nowrap">
                        {t.symbol}
                      </td>
                      <td
                        className={cn(
                          "py-2 pr-3 capitalize",
                          t.side === "long" ? "text-profit" : "text-loss",
                        )}
                      >
                        {t.side}
                      </td>
                      <td
                        className={cn(
                          "py-2 pr-3 text-right whitespace-nowrap tabular",
                          pnlClass(n),
                        )}
                      >
                        {money(n, { sign: true })}
                      </td>
                      <td className="py-2">
                        <IssueBadges issues={issues.get(t.id) ?? []} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>
        {settings.walletAddress && (
          <OnChainCard address={settings.walletAddress} rpc={settings.rpcUrl} />
        )}
      </div>

      <TopCoins />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {s.equity !== undefined ? (
          <StatTile
            label="Account equity"
            value={money(s.equity)}
            sub={
              <>
                {money(s.startingBalance)} start{" "}
                {s.netDeposits
                  ? `${s.netDeposits > 0 ? "+" : "−"} ${money(Math.abs(s.netDeposits))} net deposits `
                  : ""}
                {s.realizedPnl >= 0 ? "+" : "−"}{" "}
                {money(Math.abs(s.realizedPnl))} P&L
              </>
            }
            hint="Your starting balance + deposits − withdrawals + all realised P&L."
          />
        ) : (
          <StatTile
            label="Realised P&L"
            value={money(s.realizedPnl, { sign: true })}
            tone={s.realizedPnl >= 0 ? "profit" : "loss"}
            sub={
              <Link href="/settings" className="underline underline-offset-2">
                Set balance or wallet for equity & %
              </Link>
            }
            hint="All realised P&L, including partial exits and fees on open trades."
          />
        )}
        <StatTile
          label="Net P&L (closed trades)"
          value={money(s.closedNet, { sign: true })}
          tone={s.closedNet >= 0 ? "profit" : "loss"}
          sub={
            <>
              Gross {money(s.closedGross, { sign: true })} · fees{" "}
              {money(s.closedFees)}
              {s.closedFunding
                ? ` · funding ${money(-s.closedFunding, { sign: true })}`
                : ""}
            </>
          }
          hint="Over fully closed trades. Net = gross − entry fee − exit fees − funding paid (+ funding received)."
        />
        <StatTile
          label="Return (time-weighted)"
          value={s.twrPct === undefined ? "—" : pct(s.twrPct, 1, true)}
          tone={
            s.twrPct === undefined
              ? undefined
              : s.twrPct >= 0
                ? "profit"
                : "loss"
          }
          sub={
            s.startingBalance === undefined
              ? "Needs your balance"
              : s.twrValid
                ? "Deposits/withdrawals excluded"
                : "Undefined: P&L realised while equity ≤ 0"
          }
          hint="Chains each P&L event's % return on equity at that moment, so adding or withdrawing money doesn't count as performance."
        />
        <StatTile
          label="Max drawdown"
          value={
            s.maxDrawdownPct === undefined
              ? money(s.maxDrawdownUsd)
              : pct(s.maxDrawdownPct, 1)
          }
          tone="loss"
          sub={
            s.maxDrawdownPct === undefined ? (
              <>of P&L · now {money(s.curve[s.curve.length - 1].drawdownUsd)}</>
            ) : (
              <>
                {money(s.maxDrawdownUsd)} of P&L · now{" "}
                {pct(s.currentDrawdownPct, 1)}
              </>
            )
          }
          hint="% = largest peak-to-trough fall of the time-weighted return index. $ = largest fall of cumulative P&L. Withdrawals are not drawdowns."
        />
        <StatTile
          label="Win rate"
          value={pct(s.winRate === undefined ? undefined : s.winRate * 100)}
          sub={
            <>
              {s.wins}W / {s.losses}L / {s.breakeven} BE
            </>
          }
          hint="Wins ÷ (wins + losses). Break-even trades (|net| < $0.005) are excluded and shown separately."
        />
        <StatTile
          label="Profit factor"
          value={ratio(s.profitFactor)}
          tone={
            s.profitFactor === undefined
              ? undefined
              : s.profitFactor >= 1
                ? "profit"
                : "loss"
          }
          sub={
            <>
              {money(s.grossProfit)} won / {money(s.grossLoss)} lost
            </>
          }
          hint="Sum of winning nets ÷ sum of losing nets (absolute). ∞ when there are no losses."
        />
        <StatTile
          label="Avg win / avg loss"
          value={ratio(s.winLossRatio)}
          sub={
            <>
              {money(s.avgWin)} vs{" "}
              {money(s.avgLoss === undefined ? undefined : -s.avgLoss)}
            </>
          }
        />
        <StatTile
          label="Expectancy / trade"
          value={money(s.expectancy, { sign: true })}
          tone={
            s.expectancy === undefined
              ? undefined
              : s.expectancy >= 0
                ? "profit"
                : "loss"
          }
          sub={
            s.expectancyR !== undefined
              ? `${s.expectancyR >= 0 ? "+" : "−"}${Math.abs(s.expectancyR).toFixed(2)}R avg over ${s.rTradeCount} trades with a recorded stop`
              : "No trades with a recorded stop → R unavailable"
          }
          hint="Mean net result per closed trade (break-evens included)."
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle>
                {view === "equity" && s.equity !== undefined
                  ? "Account equity"
                  : "Cumulative P&L"}
              </CardTitle>
            </div>
            {s.equity !== undefined && (
              <div className="flex rounded-lg border p-0.5 text-xs">
                {(["pnl", "equity"] as const).map((v) => (
                  <button
                    key={v}
                    onClick={() => setView(v)}
                    className={cn(
                      "rounded-md px-2.5 py-1",
                      view === v ? "bg-accent" : "text-muted-foreground",
                    )}
                  >
                    {v === "pnl" ? "P&L" : "Equity"}
                  </button>
                ))}
              </div>
            )}
          </CardHeader>
          <CardContent>
            {view === "equity" && s.equity !== undefined ? (
              <EquityChart curve={s.curve} />
            ) : (
              <PnlChart curve={s.curve} />
            )}
            <p className="mt-3 mb-1 text-xs font-medium text-muted-foreground">
              {s.startingBalance === undefined
                ? "Drawdown from P&L peak"
                : "Drawdown from peak (time-weighted)"}
            </p>
            <DrawdownChart
              curve={s.curve}
              usd={s.startingBalance === undefined}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Discipline</CardTitle>
            <CardDescription>
              Rule breaks, heuristics and missing data — click to see the
              trades.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <DisciplineSummary issues={issues} total={trades.length} />
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Performance by asset</CardTitle>
            <CardDescription>
              Net P&L of closed trades per symbol (top 10).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AssetChart data={s.byAsset} />
            <div className="mt-4 grid grid-cols-2 gap-2">
              {s.bySide.map((g) => (
                <div key={g.key} className="rounded-lg bg-muted/40 p-3 text-xs">
                  <div className="text-muted-foreground">{g.key} trades</div>
                  <div
                    className={cn(
                      "mt-0.5 text-base font-semibold tabular",
                      pnlClass(g.net),
                    )}
                  >
                    {money(g.net, { sign: true })}
                  </div>
                  <div className="text-muted-foreground tabular">
                    {g.trades} ·{" "}
                    {pct(g.winRate === undefined ? undefined : g.winRate * 100)}{" "}
                    win · PF {ratio(g.profitFactor)}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Trading calendar</CardTitle>
            <CardDescription>
              Daily net P&L of trades by close date (your local time zone).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <MonthCalendar
              byDay={s.byDay}
              initial={recent[0] ? new Date(closeTime(recent[0])) : undefined}
            />
          </CardContent>
        </Card>
      </div>

      <p className="mt-6 text-xs text-muted-foreground">
        Statistics describe your past trades only. Nothing in this app is
        financial advice.
      </p>
      <TradeFormDialog open={adding} onOpenChange={setAdding} />
    </>
  );
}
