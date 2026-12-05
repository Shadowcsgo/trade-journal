import { describe, expect, it } from "vitest";
import { parseCsvText } from "./csv";
import { fillsToTrades } from "./fills";
import { isJupiterExport, jupiterToFills } from "./jupiter";
import { netPnl, status } from "./pnl";
import { analyseDiscipline } from "./discipline";

// Row structure from a real Jupiter Perps export, anonymised so it can't be matched on-chain: transaction IDs
// replaced, dates shifted, USD amounts and prices rescaled. P&L, fee and collateral relations are preserved.
// Newest first, as exported.
const HEADER =
  "Created at, Transaction ID, Asset, Position, Position change, Order type, Deposit / Withdraw ($), Execution price ($), Trade size ($), Profit / Loss ($), Trade fee ($), Liquidation fee ($), Mint, Collateral, Collateral mint";
const row = (s: string) => s.replace(/TX/g, "txid");
const D = (s: string) => `${s} GMT+0000 (Coordinated Universal Time)`;

const SOL_LONG = [
  row(
    `${D("Mon Apr 27 2026 22:13:49")}, TX, SOL, Long, Decrease, Trigger, 131.0904, 61.32, 1084.3144, 23.5416, 0.884, , SOL, SOL, SOL`,
  ),
  row(
    `${D("Mon Apr 27 2026 14:18:24")}, TX, SOL, Long, Increase, Market, -109.1944, 60.018, 1084.3144, , 0.7616, , SOL, SOL, SOL`,
  ),
];
const ETH_LIQUIDATED = [
  row(
    `${D("Mon Mar 16 2026 14:04:31")}, TX, ETH, Short, Decrease, Liquidation, 0, 2065.6524, 1515.5432, -73.6168, 1.088, 2.5704, ETH, USDC, USDC`,
  ),
  row(
    `${D("Mon Mar 16 2026 12:05:07")}, TX, ETH, Short, Increase, Market, -1.224, 2061.6288, 0, , 0.0544, , ETH, USDC, USDC`,
  ),
  row(
    `${D("Mon Mar 16 2026 07:15:06")}, TX, ETH, Short, Increase, Market, -77.1664, 1969.9596, 1515.5432, , 1.0608, , ETH, USDC, USDC`,
  ),
];
const JUP_SPLIT = [
  row(
    `${D("Mon Mar 09 2026 11:00:51")}, TX, JUP, Short, Increase, Market, 3.57998784, 0.2932188, 33.99104032, , 0.01189592, , JUP, USDC, USDC`,
  ),
  row(
    `${D("Mon Mar 09 2026 08:47:01")}, TX, JUP, Short, Decrease, Market, -9.50947496, 0.3102288, 91.86613408, -0.0124372, 0.03215312, , JUP, USDC, USDC`,
  ),
  row(
    `${D("Mon Mar 09 2026 08:47:01")}, TX, JUP, Short, Decrease, Market, -42.27530896, 0.3098928, 407.95763872, 0.3870356, 0.14278504, , JUP, USDC, USDC`,
  ),
  row(
    `${D("Mon Mar 09 2026 08:47:01")}, TX, JUP, Short, Decrease, Market, -3.51990984, 0.3097584, 33.95247072, 0.04695672, 0.01188232, , JUP, USDC, USDC`,
  ),
  row(
    `${D("Mon Mar 09 2026 08:47:01")}, TX, JUP, Short, Decrease, Market, -2.11090632, 0.309624, 20.3526176, 0.03699472, 0.00712232, , JUP, USDC, USDC`,
  ),
  row(
    `${D("Mon Mar 09 2026 08:47:01")}, TX, JUP, Short, Decrease, Market, -4.28420264, 0.3094308, 41.28101568, 0.1008576, 0.01444728, , JUP, USDC, USDC`,
  ),
  row(
    `${D("Mon Mar 09 2026 06:42:13")}, TX, JUP, Short, Increase, Market, 13.80838872, 0.310128, 133.6622144, , 0.04678128, , JUP, USDC, USDC`,
  ),
  row(
    `${D("Mon Mar 09 2026 06:42:13")}, TX, JUP, Short, Increase, Market, 42.13581648, 0.3102036, 407.96500312, , 0.14278776, , JUP, USDC, USDC`,
  ),
  row(
    `${D("Mon Mar 09 2026 06:42:13")}, TX, JUP, Short, Increase, Market, 3.5065628, 0.3102288, 33.95380352, , 0.01188368, , JUP, USDC, USDC`,
  ),
  row(
    `${D("Mon Mar 09 2026 06:42:13")}, TX, JUP, Short, Increase, Market, 2.10601304, 0.3102624, 20.39458176, , 0.00713728, , JUP, USDC, USDC`,
  ),
];
const PRE_WINDOW_CLOSE = [
  row(
    `${D("Fri Feb 28 2025 10:42:40")}, TX, SOL, Long, Decrease, Market, 21.0664, 176.5344, 272, -27.404, 9.8056, , SOL, SOL, SOL`,
  ),
];

let n = 0;
const load = (rows: string[]) => {
  const csv = parseCsvText([HEADER, ...rows].join("\n"));
  const j = jupiterToFills(csv.rows);
  const r = fillsToTrades(j.fills, () => `j${++n}`);
  return { csv, j, r };
};

describe("Jupiter Perps import", () => {
  it("detects the export", () => {
    expect(isJupiterExport(parseCsvText(HEADER + "\n").headers)).toBe(true);
    expect(isJupiterExport(["symbol", "side", "price"])).toBe(false);
  });

  it("long open + trigger close: net = P&L − both fees, and reconciles with collateral flows", () => {
    const { j, r } = load(SOL_LONG);
    expect(r.trades).toHaveLength(1);
    const t = r.trades[0];
    expect(t.side).toBe("long");
    expect(t.entryPrice).toBeCloseTo(60.018, 10);
    expect(t.quantity).toBeCloseTo(1084.3144 / 60.018, 10); // coins = size / entry
    expect(netPnl(t)).toBeCloseTo(23.5416 - 0.7616 - 0.884, 10);
    expect(t.exits[0].kind).toBe("trigger");
    expect(t.stopLoss.status).toBe("unknown");
    expect(j.reconciliations[0].diff).toBeCloseTo(0, 2); // −109.1944 + 131.0904 = 21.896
  });

  it("liquidation: liquidation fee and collateral-only fee are costs; flagged as liquidated", () => {
    const { j, r } = load(ETH_LIQUIDATED);
    expect(r.trades).toHaveLength(1);
    const t = r.trades[0];
    expect(netPnl(t)).toBeCloseTo(-73.6168 - (1.0608 + 0.0544 + 1.088 + 2.5704), 10); // = −78.3904, all collateral lost
    expect(j.reconciliations[0].collateralNet).toBeCloseTo(-78.3904, 6);
    expect(j.reconciliations[0].diff).toBeCloseTo(0, 6);
    const codes = analyseDiscipline([t], [], {
      startingBalance: 1000,
      maxRiskPct: 1,
    })
      .get(t.id)!
      .map((i) => i.code);
    expect(codes).toContain("LIQUIDATED");
  });

  it("split rows and closes ~0.1% short of the open size still close the position", () => {
    const { r } = load(JUP_SPLIT);
    expect(r.trades).toHaveLength(2);
    const [first, second] = r.trades.sort((a, b) => a.entryTime - b.entryTime);
    expect(status(first)).toBe("closed");
    expect(netPnl(first)).toBeCloseTo(
      0.55940744 -
        (0.04678128 + 0.14278776 + 0.01188368 + 0.00713728) -
        (0.03215312 + 0.14278504 + 0.01188232 + 0.00712232 + 0.01444728),
      8,
    );
    expect(status(second)).toBe("open");
  });

  it("a close of a position opened before the export is skipped and reported", () => {
    const { r } = load([...SOL_LONG, ...PRE_WINDOW_CLOSE]);
    expect(r.trades).toHaveLength(1);
    expect(r.skippedFills).toBe(1);
  });
});
