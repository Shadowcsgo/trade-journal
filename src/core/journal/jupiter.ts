/**
 * Jupiter Perps trade-history export → fills.
 *
 * Columns: Created at, Transaction ID, Asset, Position (Long/Short), Position change (Increase/Decrease),
 * Order type (Market/Trigger/Liquidation), Deposit / Withdraw ($), Execution price ($), Trade size ($),
 * Profit / Loss ($), Trade fee ($), Liquidation fee ($), Mint, Collateral, Collateral mint.
 *
 * How Jupiter accounts (verified against real exports, see jupiter.test.ts):
 *  - Size is in USD. Coin quantity = size / price on increases, but on decreases it's size / AVERAGE ENTRY
 *    (P&L = size × (exit − entry) / entry). The average entry is the size-weighted harmonic mean.
 *  - "Profit / Loss" is before fees. Fees = trade fee + liquidation fee.
 *  - Rows with size 0 move collateral only; their fees are still costs and are attached to the open position.
 *  - Long and short books on the same asset are separate (hedge-style), so each gets its own position.
 *  - Identity used as a self-check: for a position opened and fully closed inside the export,
 *      Σ Deposit/Withdraw  =  Σ P&L − Σ fees
 *    (collateral in vs out). Any position that doesn't reconcile is reported, not hidden.
 */
import type { Fill } from "./fills";
import { parseNumber, parseTime } from "./csv";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const COL = {
  time: "createdat",
  tx: "transactionid",
  asset: "asset",
  position: "position",
  change: "positionchange",
  orderType: "ordertype",
  collateral: "depositwithdraw",
  price: "executionprice",
  size: "tradesize",
  pnl: "profitloss",
  fee: "tradefee",
  liqFee: "liquidationfee",
} as const;

export function isJupiterExport(headers: string[]) {
  const h = new Set(headers.map(norm));
  return [
    COL.time,
    COL.asset,
    COL.position,
    COL.change,
    COL.price,
    COL.size,
  ].every((c) => h.has(c));
}

export interface Reconciliation {
  asset: string;
  side: "long" | "short";
  closedAt: number;
  collateralNet: number;
  pnlMinusFees: number;
  diff: number;
}

export interface JupiterResult {
  fills: Fill[];
  errors: { rows: number[]; message: string }[];
  warnings: string[];
  reconciliations: Reconciliation[];
}

const clean = (x: number) => +x.toPrecision(12);
const RECONCILE_TOLERANCE = 0.05; // dollars: the export rounds every column to cents
/**
 * Closing sizes don't always sum exactly to the opening size (observed: $437.80 closed vs $438.22 opened, ~0.1%).
 * A close leaving less than this fraction of the size closes the position; otherwise the next position would be
 * merged into the old one.
 */
const CLOSE_TOLERANCE = 0.005;

export function jupiterToFills(rows: Record<string, string>[]): JupiterResult {
  const keyOf = (r: Record<string, string>) => {
    const m = new Map(Object.keys(r).map((k) => [norm(k), k]));
    return (c: string) => {
      const k = m.get(c);
      return k ? String(r[k] ?? "").trim() : "";
    };
  };

  type Parsed = {
    line: number;
    time: number;
    asset: string;
    side: "long" | "short";
    change: "increase" | "decrease";
    kind: "market" | "trigger" | "liquidation";
    price: number;
    size: number;
    pnl?: number;
    fee: number;
    collateral: number;
  };
  const errors: JupiterResult["errors"] = [];
  const parsed: Parsed[] = [];

  rows.forEach((r, i) => {
    const g = keyOf(r);
    const line = i + 2;
    const time = parseTime(g(COL.time));
    const pos = g(COL.position).toLowerCase();
    const change = g(COL.change).toLowerCase();
    const ot = g(COL.orderType).toLowerCase();
    const price = parseNumber(g(COL.price));
    const size = parseNumber(g(COL.size));
    const problems = [
      !time && "date not recognised",
      !["long", "short"].includes(pos) &&
        `position "${g(COL.position)}" not recognised`,
      !["increase", "decrease"].includes(change) &&
        `position change "${g(COL.change)}" not recognised`,
      !(price && price > 0) && "execution price invalid",
      (size === undefined || size < 0) && "trade size invalid",
    ].filter(Boolean);
    if (problems.length) {
      errors.push({ rows: [line], message: problems.join("; ") });
      return;
    }
    parsed.push({
      line,
      time: time!,
      asset: g(COL.asset).toUpperCase(),
      side: pos as "long" | "short",
      change: change as "increase" | "decrease",
      kind: ot.startsWith("liq")
        ? "liquidation"
        : ot.startsWith("trig")
          ? "trigger"
          : "market",
      price: price!,
      size: size!,
      pnl: parseNumber(g(COL.pnl)),
      fee:
        Math.abs(parseNumber(g(COL.fee)) ?? 0) +
        Math.abs(parseNumber(g(COL.liqFee)) ?? 0),
      collateral: parseNumber(g(COL.collateral)) ?? 0,
    });
  });

  // the export is newest-first; process oldest-first (ties: later line = earlier event)
  parsed.sort((a, b) => a.time - b.time || b.line - a.line);

  type Book = {
    base: number;
    size: number;
    peak: number;
    lastFill?: number;
    pendingFee: number;
    cycle?: { collateral: number; pnl: number; fees: number };
  };
  const books = new Map<string, Book>();
  const fills: Fill[] = [];
  const reconciliations: Reconciliation[] = [];
  let overClosed = 0;

  for (const p of parsed) {
    const key = `${p.asset}|${p.side}`;
    const b = books.get(key) ?? { base: 0, size: 0, peak: 0, pendingFee: 0 };
    books.set(key, b);
    const open = b.base > 0;
    const symbol = `${p.asset}-PERP`;

    if (p.size === 0) {
      // collateral-only change: not a trade, but its fee is a real cost of the position
      if (open && b.lastFill !== undefined) fills[b.lastFill].fee += p.fee;
      else b.pendingFee += p.fee;
      if (b.cycle) {
        b.cycle.collateral += p.collateral;
        b.cycle.pnl += p.pnl ?? 0;
        b.cycle.fees += p.fee;
      }
      continue;
    }

    const fill: Fill = {
      row: p.line,
      time: p.time,
      symbol,
      side: (p.side === "long") === (p.change === "increase") ? "buy" : "sell",
      price: p.price,
      quantity: 0,
      fee: p.fee + b.pendingFee,
      positionSide: p.side,
      kind: p.change === "decrease" ? p.kind : undefined,
    };
    b.pendingFee = 0;

    if (p.change === "increase") {
      fill.quantity = clean(p.size / p.price);
      if (!open) {
        b.cycle = { collateral: 0, pnl: 0, fees: 0 };
        b.peak = 0;
      }
      b.base = clean(b.base + fill.quantity);
      b.size = clean(b.size + p.size);
      b.peak = Math.max(b.peak, b.size);
    } else {
      if (!open) {
        // closes a position opened before the export starts — handed on so the rebuild can skip and report it
        fill.quantity = clean(p.size / p.price);
        fill.realizedPnl = p.pnl ?? 0;
        fills.push(fill);
        continue;
      }
      const avg = b.size / b.base;
      // leftover measured against the position's peak size, not what's left of it
      const full = b.size - p.size <= Math.max(0.01, b.peak * CLOSE_TOLERANCE);
      if (p.size > b.size + 0.01) overClosed++;
      fill.quantity = full ? b.base : clean(p.size / avg);
      fill.realizedPnl = p.pnl ?? 0;
      b.base = full ? 0 : clean(b.base - fill.quantity);
      b.size = full ? 0 : clean(b.size - p.size);
    }

    if (b.cycle) {
      b.cycle.collateral += p.collateral;
      b.cycle.pnl += p.pnl ?? 0;
      b.cycle.fees += fill.fee;
    }
    fills.push(fill);
    b.lastFill = fills.length - 1;

    if (p.change === "decrease" && b.base === 0 && b.cycle) {
      const pnlMinusFees = b.cycle.pnl - b.cycle.fees;
      reconciliations.push({
        asset: p.asset,
        side: p.side,
        closedAt: p.time,
        collateralNet: b.cycle.collateral,
        pnlMinusFees,
        diff: b.cycle.collateral - pnlMinusFees,
      });
      b.cycle = undefined;
      b.lastFill = undefined;
    }
  }

  const warnings: string[] = [];
  const bad = reconciliations.filter(
    (r) => Math.abs(r.diff) > RECONCILE_TOLERANCE,
  );
  // mismatches that disappear when the export's Deposit/Withdraw sign is flipped (seen on JUP rows)
  const flipped = bad.filter(
    (r) =>
      Math.abs(-r.collateralNet - r.pnlMinusFees) <=
      Math.max(0.25, Math.abs(r.pnlMinusFees) * 0.01),
  );
  const unexplained = bad.filter((r) => !flipped.includes(r));
  if (reconciliations.length)
    warnings.push(
      `${reconciliations.length - bad.length} of ${reconciliations.length} closed positions reconcile with Jupiter's collateral flows (within $${RECONCILE_TOLERANCE}).`,
    );
  if (flipped.length)
    warnings.push(
      `${flipped.length} more reconcile once the export's Deposit/Withdraw sign is flipped (${[...new Set(flipped.map((r) => r.asset))].join(", ")}); Jupiter appears to record those rows with the opposite sign. P&L and fees are unaffected.`,
    );
  if (unexplained.length)
    warnings.push(
      `${unexplained.length} don't reconcile (largest gap $${Math.max(...unexplained.map((r) => Math.abs(r.diff))).toFixed(2)}) — possibly borrow fees or collateral changes Jupiter doesn't itemise. Check those trades against Jupiter.`,
    );
  if (overClosed)
    warnings.push(
      `${overClosed} close(s) were larger than the position seen in this export — part of that position was opened before the export starts.`,
    );
  return { fills, errors, warnings, reconciliations };
}
