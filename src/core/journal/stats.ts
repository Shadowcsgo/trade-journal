/**
 * Account-level statistics.
 *
 * Two different things are measured and kept apart:
 *  1. Trade statistics (win rate, profit factor, expectancy…) — over FULLY CLOSED trades only.
 *  2. Account path (equity, returns, drawdown) — over every cash event in time order:
 *     entry fees, each (partial) exit, funding, and deposits/withdrawals.
 *     Funding is stored as one total per trade, so it's booked at the trade's last exit (or entry, if no exits yet).
 *
 * Deposits/withdrawals change equity but are not performance. Returns and %-drawdown therefore use a
 * time-weighted return index (TWR): each P&L event multiplies the index by (1 + pnl / equityBefore);
 * cash flows don't move it. $-drawdown uses the cumulative P&L curve, which also ignores cash flows.
 */
import {
  closeTime,
  exitGross,
  funding,
  isClosed,
  netPnl,
  outcome,
  grossPnl,
  rMultiple,
  status,
  totalFees,
  type Outcome,
} from "./pnl";
import { levelPrice, type CashFlow, type Trade } from "./schema";

export type LedgerKind =
  "start" | "entry-fee" | "exit" | "funding" | "deposit" | "withdrawal";

export interface LedgerEvent {
  time: number;
  kind: LedgerKind;
  /** change in equity */
  amount: number;
  /** true for trading P&L (fees, exits); false for capital movements */
  isPnl: boolean;
  tradeId?: string;
}

export interface CurvePoint {
  time: number;
  equity: number;
  cumPnl: number;
  /** time-weighted return index, starts at 1 */
  twr: number;
  /** % below the TWR peak (≤ 0) */
  drawdownPct: number;
  /** $ below the cumulative-P&L peak (≤ 0) */
  drawdownUsd: number;
  kind: LedgerKind;
}

/** All equity-changing events, time-ordered. At equal timestamps cash flows apply before trading events. */
export function buildLedger(
  trades: Trade[],
  flows: CashFlow[],
  startingBalance: number,
  startTime?: number,
): LedgerEvent[] {
  const ev: LedgerEvent[] = [];
  for (const t of trades) {
    if (t.entryFee > 0)
      ev.push({
        time: t.entryTime,
        kind: "entry-fee",
        amount: -t.entryFee,
        isPnl: true,
        tradeId: t.id,
      });
    for (const e of t.exits)
      ev.push({
        time: e.time,
        kind: "exit",
        amount: exitGross(t, e) - e.fee,
        isPnl: true,
        tradeId: t.id,
      });
    if (funding(t))
      ev.push({
        time: closeTime(t),
        kind: "funding",
        amount: -funding(t),
        isPnl: true,
        tradeId: t.id,
      });
  }
  for (const f of flows)
    ev.push({
      time: f.time,
      kind: f.amount >= 0 ? "deposit" : "withdrawal",
      amount: f.amount,
      isPnl: false,
    });
  ev.sort((a, b) => a.time - b.time || Number(a.isPnl) - Number(b.isPnl));
  const t0 = startTime ?? (ev.length ? ev[0].time - 1 : Date.now());
  return [
    { time: t0, kind: "start", amount: startingBalance, isPnl: false },
    ...ev,
  ];
}

export function buildCurve(ledger: LedgerEvent[]): {
  curve: CurvePoint[];
  twrValid: boolean;
} {
  const curve: CurvePoint[] = [];
  let equity = 0,
    cumPnl = 0,
    twr = 1,
    twrPeak = 1,
    pnlPeak = 0,
    twrValid = true;
  for (const e of ledger) {
    if (e.isPnl) {
      // a % return needs positive capital at risk; with equity ≤ 0 it is undefined from here on
      if (twrValid && equity > 0) twr *= 1 + e.amount / equity;
      else twrValid = false;
      cumPnl += e.amount;
    }
    equity += e.amount;
    if (twr <= 0) twrValid = false; // account wiped out
    if (twrValid) twrPeak = Math.max(twrPeak, twr);
    pnlPeak = Math.max(pnlPeak, cumPnl);
    curve.push({
      time: e.time,
      equity,
      cumPnl,
      twr,
      drawdownPct: twrValid ? (twr / twrPeak - 1) * 100 : NaN,
      drawdownUsd: cumPnl - pnlPeak,
      kind: e.kind,
    });
  }
  return { curve, twrValid };
}

export interface GroupStats {
  key: string;
  trades: number;
  wins: number;
  losses: number;
  breakeven: number;
  net: number;
  gross: number;
  fees: number;
  funding: number;
  /** wins / (wins + losses); break-evens excluded */
  winRate: number | undefined;
  profitFactor: number | undefined;
}

function summarise(key: string, closed: Trade[]): GroupStats {
  let wins = 0,
    losses = 0,
    be = 0,
    gp = 0,
    gl = 0,
    net = 0,
    gross = 0,
    fees = 0,
    fund = 0;
  for (const t of closed) {
    const n = netPnl(t)!;
    net += n;
    gross += grossPnl(t)!;
    fees += totalFees(t);
    fund += funding(t);
    const o = outcome(n);
    if (o === "win") {
      wins++;
      gp += n;
    } else if (o === "loss") {
      losses++;
      gl -= n;
    } else be++;
  }
  return {
    key,
    trades: closed.length,
    wins,
    losses,
    breakeven: be,
    net,
    gross,
    fees,
    funding: fund,
    winRate: wins + losses ? wins / (wins + losses) : undefined,
    profitFactor: gl > 0 ? gp / gl : gp > 0 ? Infinity : undefined,
  };
}

export interface Stats {
  closedCount: number;
  openCount: number;
  partialCount: number;
  wins: number;
  losses: number;
  breakeven: number;
  /** gross / fees / net over closed trades only */
  closedGross: number;
  closedFees: number;
  closedFunding: number;
  closedNet: number;
  /** all realised trading P&L incl. partial exits and fees of open trades */
  realizedPnl: number;
  grossProfit: number;
  grossLoss: number;
  winRate: number | undefined;
  profitFactor: number | undefined;
  avgWin: number | undefined;
  avgLoss: number | undefined;
  winLossRatio: number | undefined;
  expectancy: number | undefined;
  expectancyR: number | undefined;
  rTradeCount: number;
  largestWin: number | undefined;
  largestLoss: number | undefined;
  maxConsecWins: number;
  maxConsecLosses: number;
  /** undefined = balance not set; equity and every % figure are then undefined too */
  startingBalance: number | undefined;
  netDeposits: number;
  equity: number | undefined;
  /** time-weighted return, % */
  twrPct: number | undefined;
  maxDrawdownPct: number | undefined;
  maxDrawdownUsd: number;
  /** NaN when the return is undefined */
  currentDrawdownPct: number;
  /** false if equity was ever ≤ 0 when a trade realised P&L (return % undefined) */
  twrValid: boolean;
  curve: CurvePoint[];
  byAsset: GroupStats[];
  bySide: GroupStats[];
  byDay: Map<string, { net: number; trades: number }>;
  stopSet: number;
  stopNone: number;
  stopUnknown: number;
  tpNone: number;
  tpUnknown: number;
  noStopNet: number;
  withStopNet: number;
}

export function dayKey(ts: number) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function computeStats(
  trades: Trade[],
  flows: CashFlow[],
  startingBalance: number | undefined,
): Stats {
  const known = startingBalance !== undefined;
  const closed = trades
    .filter(isClosed)
    .sort((a, b) => closeTime(a) - closeTime(b));
  const nets = closed.map((t) => netPnl(t)!);
  const outcomes: Outcome[] = nets.map(outcome);
  const sum = summarise("all", closed);

  let cw = 0,
    cl = 0,
    maxW = 0,
    maxL = 0;
  for (const o of outcomes) {
    cw = o === "win" ? cw + 1 : 0;
    cl = o === "loss" ? cl + 1 : 0;
    maxW = Math.max(maxW, cw);
    maxL = Math.max(maxL, cl);
  }

  // with no known balance the ledger still gives cumulative P&L and $ drawdown; % figures need real capital
  const ledger = buildLedger(trades, flows, startingBalance ?? 0);
  const { curve: raw, twrValid } = buildCurve(ledger);
  const curve = known ? raw : raw.map((p) => ({ ...p, drawdownPct: NaN }));
  const last = curve[curve.length - 1];

  const winsArr = nets.filter((_, i) => outcomes[i] === "win");
  const lossArr = nets.filter((_, i) => outcomes[i] === "loss");
  const gp = winsArr.reduce((a, b) => a + b, 0);
  const gl = -lossArr.reduce((a, b) => a + b, 0);
  const avgWin = winsArr.length ? gp / winsArr.length : undefined;
  const avgLoss = lossArr.length ? gl / lossArr.length : undefined;
  const rs = closed.map(rMultiple).filter((r): r is number => r !== undefined);

  const byDay = new Map<string, { net: number; trades: number }>();
  closed.forEach((t, i) => {
    const k = dayKey(closeTime(t));
    const cur = byDay.get(k) ?? { net: 0, trades: 0 };
    byDay.set(k, { net: cur.net + nets[i], trades: cur.trades + 1 });
  });

  const group = (keyOf: (t: Trade) => string) => {
    const m = new Map<string, Trade[]>();
    for (const t of closed) m.set(keyOf(t), [...(m.get(keyOf(t)) ?? []), t]);
    return [...m.entries()]
      .map(([k, ts]) => summarise(k, ts))
      .sort((a, b) => b.net - a.net);
  };

  const netOf = (pred: (t: Trade) => boolean) =>
    closed.filter(pred).reduce((a, t) => a + netPnl(t)!, 0);
  const netDeposits = flows.reduce((a, f) => a + f.amount, 0);

  return {
    closedCount: closed.length,
    openCount: trades.filter((t) => status(t) === "open").length,
    partialCount: trades.filter((t) => status(t) === "partial").length,
    wins: sum.wins,
    losses: sum.losses,
    breakeven: sum.breakeven,
    closedGross: sum.gross,
    closedFees: sum.fees,
    closedFunding: sum.funding,
    closedNet: sum.net,
    realizedPnl: last.cumPnl,
    grossProfit: gp,
    grossLoss: gl,
    winRate: sum.winRate,
    profitFactor: sum.profitFactor,
    avgWin,
    avgLoss,
    winLossRatio:
      avgWin !== undefined && avgLoss ? avgWin / avgLoss : undefined,
    expectancy: closed.length ? sum.net / closed.length : undefined,
    expectancyR: rs.length
      ? rs.reduce((a, b) => a + b, 0) / rs.length
      : undefined,
    rTradeCount: rs.length,
    largestWin: winsArr.length ? Math.max(...winsArr) : undefined,
    largestLoss: lossArr.length ? Math.min(...lossArr) : undefined,
    maxConsecWins: maxW,
    maxConsecLosses: maxL,
    startingBalance,
    netDeposits,
    equity: known ? last.equity : undefined,
    twrPct: known && twrValid ? (last.twr - 1) * 100 : undefined,
    maxDrawdownPct: known
      ? Math.min(0, ...curve.map((p) => p.drawdownPct).filter(Number.isFinite))
      : undefined,
    maxDrawdownUsd: Math.min(0, ...curve.map((p) => p.drawdownUsd)),
    currentDrawdownPct: last.drawdownPct,
    twrValid,
    curve,
    byAsset: group((t) => t.symbol),
    bySide: group((t) => (t.side === "long" ? "Long" : "Short")),
    byDay,
    stopSet: closed.filter((t) => t.stopLoss.status === "set").length,
    stopNone: closed.filter((t) => t.stopLoss.status === "none").length,
    stopUnknown: closed.filter((t) => t.stopLoss.status === "unknown").length,
    tpNone: closed.filter((t) => t.takeProfit.status === "none").length,
    tpUnknown: closed.filter((t) => t.takeProfit.status === "unknown").length,
    noStopNet: netOf((t) => t.stopLoss.status === "none"),
    withStopNet: netOf((t) => levelPrice(t.stopLoss) !== undefined),
  };
}

/** Equity just before `time` (start + flows + realised P&L of events strictly earlier). */
export function equityBefore(ledger: LedgerEvent[], time: number) {
  let eq = 0;
  for (const e of ledger) {
    if (e.time >= time && e.kind !== "start") break;
    eq += e.amount;
  }
  return eq;
}
