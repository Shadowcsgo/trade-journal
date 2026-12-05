/**
 * Jupiter Perps trade history from the public API (/v1/trades) → journal trades, via the SAME importer the CSV
 * export uses (jupiterToFills → fillsToTrades), so both paths account identically and run the same
 * reconciliation checks. Pure: no network.
 */
import { z } from "zod";
import { jupiterToFills } from "@/core/journal/jupiter";
import { fillsToTrades } from "@/core/journal/fills";
import type { Trade } from "@/core/journal/schema";

const s = z.union([z.string(), z.number()]).nullish();
export const apiTradeSchema = z.object({
  positionName: z.string(),
  side: z.string(),
  action: z.string(),
  orderType: z.string().nullish(),
  collateralUsdDelta: s,
  price: s,
  size: s,
  pnl: s,
  fee: s,
  liquidationFee: s,
  txHash: z.string(),
  createdTime: z.number(),
});
export type ApiTrade = z.infer<typeof apiTradeSchema>;

const str = (v: string | number | null | undefined) =>
  v == null ? "" : String(v);
const n = (v: string | number | null | undefined) =>
  v == null || v === "" ? 0 : Number(v);

/** API rows → rows shaped like Jupiter's CSV export (same column names, same sign conventions). */
export function apiTradesToRows(trades: ApiTrade[]): Record<string, string>[] {
  return trades.map((t) => ({
    "Created at": new Date(t.createdTime * 1000).toISOString(),
    "Transaction ID": t.txHash,
    Asset: t.positionName.replace(/-PERP$/i, ""),
    Position: t.side,
    "Position change": t.action,
    "Order type": str(t.orderType),
    "Deposit / Withdraw ($)": str(t.collateralUsdDelta),
    "Execution price ($)": str(t.price),
    "Trade size ($)": str(t.size),
    "Profit / Loss ($)": str(t.pnl),
    // the API's fee already includes the liquidation fee; the CSV lists them separately
    "Trade fee ($)": String(Math.max(0, n(t.fee) - n(t.liquidationFee))),
    "Liquidation fee ($)": str(t.liquidationFee),
  }));
}

export function tradesFromApi(trades: ApiTrade[], makeId: () => string) {
  const j = jupiterToFills(apiTradesToRows(trades));
  const r = fillsToTrades(j.fills, makeId);
  return {
    trades: r.trades,
    errors: [...j.errors, ...r.errors],
    warnings: [...j.warnings, ...r.warnings],
    reconciliations: j.reconciliations,
  };
}

const HOURS_14 = 14 * 3_600_000;
const close = (a: number, b: number, rel: number) =>
  Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b));

/**
 * Same position already in the journal? Exact match on symbol and side, prices/sizes within rounding, and entry
 * times within 14 h: a CSV export can be written in another time zone than the API's UTC timestamps.
 */
export function sameTrade(a: Trade, b: Trade) {
  return (
    a.symbol === b.symbol &&
    a.side === b.side &&
    close(a.entryPrice, b.entryPrice, 1e-6) &&
    close(a.quantity, b.quantity, 1e-4) &&
    Math.abs(a.entryTime - b.entryTime) <= HOURS_14
  );
}

export function newTrades(incoming: Trade[], existing: Trade[]) {
  return incoming.filter((t) => !existing.some((e) => sameTrade(t, e)));
}
