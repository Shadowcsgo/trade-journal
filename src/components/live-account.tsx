"use client";

import { ShieldAlert } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useLiveAccount } from "@/hooks/use-live-account";
import type { LivePosition } from "@/core/live/jupiter";
import { money, pct, pnlClass, price } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Live Jupiter account for the saved wallet: equity, wallet tokens and open positions. Renders nothing without a wallet. */
export function LiveAccount({ address }: { address: string | undefined }) {
  const live = useLiveAccount(address);
  if (!live.enabled) return null;
  if (live.loading)
    return (
      <Card className="mb-4">
        <CardContent className="text-sm text-muted-foreground">
          Loading live account…
        </CardContent>
      </Card>
    );
  const d = live.data;
  if (!d)
    return (
      <Card className="mb-4">
        <CardContent className="text-sm text-destructive">
          Couldn&apos;t load the live account: {live.error}
        </CardContent>
      </Card>
    );
  const upnl = d.positions.reduce((s, p) => s + p.pnlUsd, 0);
  const noSl = d.positions.filter((p) => !p.hasStopLoss);

  return (
    <Card className="mb-4">
      <CardHeader className="flex flex-row flex-wrap items-baseline justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <span className="relative flex size-2">
            <span
              className={cn(
                "absolute inline-flex size-full rounded-full",
                live.error ? "bg-amber-500" : "animate-ping bg-profit/60",
              )}
            />
            <span
              className={cn(
                "relative inline-flex size-2 rounded-full",
                live.error ? "bg-amber-500" : "bg-profit",
              )}
            />
          </span>
          Live account
        </CardTitle>
        <span className="text-xs text-muted-foreground">
          {live.error
            ? `Update failed, showing ${new Date(d.fetchedAt).toLocaleTimeString()}`
            : `Jupiter · updated ${new Date(d.fetchedAt).toLocaleTimeString()}`}
        </span>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Figure
            label="Equity"
            value={money(d.equityUsd)}
            sub={d.wallet ? undefined : "Needs the wallet value"}
          />
          <Figure
            label="Wallet"
            value={money(d.wallet?.totalUsd)}
            sub={
              !d.wallet
                ? `Couldn't value tokens: ${(d.walletError ?? "").slice(0, 80)}`
                : d.wallet.uncounted
                  ? `${d.wallet.uncounted} token${d.wallet.uncounted === 1 ? "" : "s"} not counted (no price or illiquid)`
                  : undefined
            }
          />
          <Figure
            label="In positions"
            value={money(d.positions.reduce((s, p) => s + p.valueUsd, 0))}
            sub={`${d.positions.length} open`}
          />
          <Figure
            label="Unrealised P&L"
            value={money(upnl, { sign: true })}
            className={pnlClass(upnl)}
          />
        </div>

        {noSl.length > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-loss/40 bg-loss/[0.06] px-3 py-2 text-sm text-loss">
            <ShieldAlert className="size-4 shrink-0" />
            {noSl.map((p) => `${p.symbol} ${p.side}`).join(", ")}{" "}
            {noSl.length === 1 ? "has" : "have"} no stop loss. Do not trade
            without a stop loss.
          </div>
        )}

        <PositionsTable positions={d.positions} />
      </CardContent>
    </Card>
  );
}

/** Open perp positions: size, entry → mark, distance to liquidation, P&L and whether stops are set. */
export function PositionsTable({ positions }: { positions: LivePosition[] }) {
  if (!positions.length) return null;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Market</TableHead>
          <TableHead className="text-right">Size</TableHead>
          <TableHead className="text-right">Entry → mark</TableHead>
          <TableHead className="text-right">Liquidation</TableHead>
          <TableHead className="text-right">P&L</TableHead>
          <TableHead>Stops</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {positions.map((p) => {
          const toLiq = ((p.liquidation - p.mark) / p.mark) * 100;
          return (
            <TableRow key={p.id}>
              <TableCell>
                <span className="font-medium">{p.symbol}</span>{" "}
                <span
                  className={p.side === "long" ? "text-profit" : "text-loss"}
                >
                  {p.side} {p.leverage.toFixed(1)}x
                </span>
              </TableCell>
              <TableCell className="text-right tabular">
                {money(p.sizeUsd)}
              </TableCell>
              <TableCell className="text-right tabular">
                {price(p.entry)} → {price(p.mark)}
              </TableCell>
              <TableCell className="text-right tabular">
                {price(p.liquidation)}{" "}
                <span
                  className={cn(
                    "text-xs",
                    Math.abs(toLiq) < 5 ? "text-loss" : "text-muted-foreground",
                  )}
                >
                  {pct(toLiq, 1, true)}
                </span>
              </TableCell>
              <TableCell
                className={cn("text-right tabular", pnlClass(p.pnlUsd))}
              >
                {money(p.pnlUsd, { sign: true })}
              </TableCell>
              <TableCell className="text-xs">
                <span
                  className={p.hasStopLoss ? "text-foreground" : "text-loss"}
                >
                  SL {p.hasStopLoss ? "✓" : "✗"}
                </span>{" "}
                <span className="text-muted-foreground">
                  TP {p.hasTakeProfit ? "✓" : "—"}
                </span>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

function Figure({
  label,
  value,
  sub,
  className,
}: {
  label: string;
  value: string;
  sub?: string;
  className?: string;
}) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("text-lg font-semibold tabular", className)}>
        {value}
      </div>
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}
