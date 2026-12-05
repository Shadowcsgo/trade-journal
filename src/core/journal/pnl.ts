/**
 * Per-trade arithmetic. Conventions (documented in docs/METHODOLOGY.md):
 *  - gross P&L of an exit  = (exitPrice − entryPrice) × qty × (+1 long / −1 short), unless the exchange's P&L is given
 *  - net P&L of a trade    = Σ gross − entry fee − Σ exit fees − funding (funding: + paid, − received)
 *  - a trade is "closed" when Σ exit qty equals the position size (relative tolerance 1e-9)
 *  - break-even            = |net| < BREAKEVEN_EPS (half a cent), to absorb float noise
 */
import { levelPrice, type Exit, type Trade } from "./schema";

export const BREAKEVEN_EPS = 0.005;
const REL_EPS = 1e-9;

export const dir = (t: Pick<Trade, "side">) => (t.side === "long" ? 1 : -1);

export function exitGross(t: Trade, e: Exit): number {
  return e.pnl ?? (e.price - t.entryPrice) * e.quantity * dir(t);
}

export function closedQty(t: Trade) {
  return t.exits.reduce((a, e) => a + e.quantity, 0);
}

export function openQty(t: Trade) {
  const q = t.quantity - closedQty(t);
  return q <= t.quantity * REL_EPS ? 0 : q;
}

export type TradeStatus = "open" | "partial" | "closed";
export function status(t: Trade): TradeStatus {
  if (!t.exits.length) return "open";
  return openQty(t) === 0 ? "closed" : "partial";
}

export const isClosed = (t: Trade) => status(t) === "closed";

/** Σ gross over exits so far (realised, before fees). */
export function realizedGross(t: Trade) {
  return t.exits.reduce((a, e) => a + exitGross(t, e), 0);
}

export function totalFees(t: Trade) {
  return t.entryFee + t.exits.reduce((a, e) => a + e.fee, 0);
}

/** Net funding paid (+) or received (−); older records without the field count as 0. */
export function funding(t: Trade) {
  return t.funding ?? 0;
}

/** Realised net so far (entry fee charged in full at entry; funding recorded as a trade total). */
export function realizedNet(t: Trade) {
  return realizedGross(t) - totalFees(t) - funding(t);
}

/** Net P&L of a fully closed trade; undefined while any quantity is open. */
export function netPnl(t: Trade): number | undefined {
  return isClosed(t) ? realizedNet(t) : undefined;
}

export function grossPnl(t: Trade): number | undefined {
  return isClosed(t) ? realizedGross(t) : undefined;
}

/** Quantity-weighted average exit price. */
export function avgExitPrice(t: Trade): number | undefined {
  const q = closedQty(t);
  if (!q) return undefined;
  return t.exits.reduce((a, e) => a + e.price * e.quantity, 0) / q;
}

export function lastExitTime(t: Trade) {
  return t.exits.length ? Math.max(...t.exits.map((e) => e.time)) : undefined;
}

/** Time the trade's result is attributed to (last exit, or entry while open). */
export function closeTime(t: Trade) {
  return lastExitTime(t) ?? t.entryTime;
}

export function notional(t: Trade) {
  return t.entryPrice * t.quantity;
}

/** Money lost if the full position hit its stop (price risk only, excludes fees). Undefined unless a stop is set. */
export function plannedRisk(t: Trade): number | undefined {
  const sl = levelPrice(t.stopLoss);
  return sl === undefined
    ? undefined
    : Math.abs(t.entryPrice - sl) * t.quantity;
}

export function plannedReward(t: Trade): number | undefined {
  const tp = levelPrice(t.takeProfit);
  return tp === undefined
    ? undefined
    : Math.abs(tp - t.entryPrice) * t.quantity;
}

export function plannedRR(t: Trade): number | undefined {
  const r = plannedRisk(t);
  const w = plannedReward(t);
  return r && w !== undefined ? w / r : undefined;
}

/** Net result in multiples of planned risk (R). Only for closed trades with a set stop. */
export function rMultiple(t: Trade): number | undefined {
  const r = plannedRisk(t);
  const n = netPnl(t);
  return r && n !== undefined ? n / r : undefined;
}

export type Outcome = "win" | "loss" | "breakeven";
export function outcome(net: number): Outcome {
  if (Math.abs(net) < BREAKEVEN_EPS) return "breakeven";
  return net > 0 ? "win" : "loss";
}
