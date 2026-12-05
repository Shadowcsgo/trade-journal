import { describe, expect, it } from "vitest";
import {
  fillsToTrades,
  parseFillRows,
  parseFillsCsv,
  type Fill,
} from "./fills";
import { netPnl, realizedNet, status } from "./pnl";

let n = 0;
const id = () => `f${++n}`;
let row = 1;
const F = (
  time: number,
  side: "buy" | "sell",
  price: number,
  quantity: number,
  extra: Partial<Fill> = {},
): Fill => ({
  row: ++row,
  time,
  symbol: "BTCUSDT",
  side,
  price,
  quantity,
  fee: 0,
  ...extra,
});

describe("rebuilding positions from fills", () => {
  it("open, scale in, two partial exits — exchange-style P&L", () => {
    // long 1 @100, add 1 @110 → avg 105; sell 1 @120 (+15); sell 1 @100 (−5) → +10 total
    const r = fillsToTrades(
      [
        F(1, "buy", 100, 1, { fee: 0.1 }),
        F(2, "buy", 110, 1, { fee: 0.1 }),
        F(3, "sell", 120, 1, { fee: 0.1 }),
        F(4, "sell", 100, 1, { fee: 0.1 }),
      ],
      id,
    );
    expect(r.trades).toHaveLength(1);
    const t = r.trades[0];
    expect(t.side).toBe("long");
    expect(t.entryPrice).toBeCloseTo(105, 10);
    expect(t.quantity).toBe(2);
    expect(t.entryFee).toBeCloseTo(0.2, 10);
    expect(status(t)).toBe("closed");
    expect(netPnl(t)).toBeCloseTo(10 - 0.4, 10);
  });

  it("scale-in after a partial exit keeps the P&L realised at the time", () => {
    // long 2 @100; sell 1 @110 (+10 vs avg 100); buy 1 @130 → avg (100+130)/2 = 115; sell 2 @120 (+10)
    const r = fillsToTrades(
      [
        F(1, "buy", 100, 2),
        F(2, "sell", 110, 1),
        F(3, "buy", 130, 1),
        F(4, "sell", 120, 2),
      ],
      id,
    );
    const t = r.trades[0];
    expect(t.exits[0].pnl).toBeCloseTo(10, 10); // differs from (110 − final avg) × 1, so it's kept explicitly
    expect(netPnl(t)).toBeCloseTo(20, 10);
  });

  it("a fill larger than the position flips it, splitting the fee", () => {
    // long 1 @100, sell 3 @110 (fee 0.3): close long +10 (fee 0.1), open short 2 @110 (fee 0.2); buy 2 @105 → short +10
    const r = fillsToTrades(
      [
        F(1, "buy", 100, 1),
        F(2, "sell", 110, 3, { fee: 0.3 }),
        F(3, "buy", 105, 2),
      ],
      id,
    );
    expect(r.trades.map((t) => t.side)).toEqual(["long", "short"]);
    expect(netPnl(r.trades[0])).toBeCloseTo(10 - 0.1, 10);
    expect(r.trades[1].entryFee).toBeCloseTo(0.2, 10);
    expect(r.trades[1].quantity).toBe(2);
    expect(netPnl(r.trades[1])).toBeCloseTo(10 - 0.2, 10);
  });

  it("leaves no float residue in flipped sizes", () => {
    const r = fillsToTrades(
      [
        F(1, "buy", 60000, 0.01),
        F(2, "buy", 62000, 0.01),
        F(3, "sell", 63000, 0.03),
        F(4, "buy", 62500, 0.01),
      ],
      id,
    );
    expect(r.trades[1].quantity).toBe(0.01);
    expect(r.trades[1].side).toBe("short");
  });

  it("uses the exchange's realised P&L when given", () => {
    const r = fillsToTrades(
      [F(1, "buy", 100, 1), F(2, "sell", 110, 1, { realizedPnl: 9.8 })],
      id,
    );
    expect(netPnl(r.trades[0])).toBeCloseTo(9.8, 10);
  });

  it("skips closes of positions opened before the export, and says so", () => {
    const r = fillsToTrades(
      [
        F(1, "sell", 110, 1, { realizedPnl: 5 }),
        F(2, "buy", 100, 1),
        F(3, "sell", 105, 1, { realizedPnl: 5 }),
      ],
      id,
    );
    expect(r.skippedFills).toBe(1);
    expect(r.trades).toHaveLength(1);
    expect(r.warnings.join(" ")).toMatch(/before this export/);
  });

  it("keeps symbols and hedge-mode sides separate; leaves unfinished positions open", () => {
    const r = fillsToTrades(
      [
        F(1, "buy", 100, 1, { positionSide: "long" }),
        F(2, "sell", 101, 1, { positionSide: "short" }),
        F(3, "buy", 50, 2, { symbol: "ETHUSDT" }),
        F(4, "sell", 102, 1, { positionSide: "long" }),
      ],
      id,
    );
    const long = r.trades.find(
      (t) => t.symbol === "BTCUSDT" && t.side === "long",
    )!;
    const short = r.trades.find((t) => t.side === "short")!;
    const eth = r.trades.find((t) => t.symbol === "ETHUSDT")!;
    expect(netPnl(long)).toBeCloseTo(2, 10);
    expect(status(short)).toBe("open");
    expect(status(eth)).toBe("open");
    expect(realizedNet(eth)).toBe(0);
    expect(long.stopLoss.status).toBe("unknown");
  });
});

describe("parsing fill rows", () => {
  it("maps a Binance-style trade history and flags non-USD fees", () => {
    const { rows, mapping } = parseFillsCsv(
      "Date(UTC),Symbol,Side,Price,Quantity,Amount,Fee,Realized Profit\n" +
        "2026-11-01 10:00:00,BTCUSDT,BUY,60000,0.01,600,0.24 USDT,0\n" +
        "2026-11-01 12:00:00,BTCUSDT,SELL,61000,0.01,610,0.0004 BNB,10\n",
    );
    expect(mapping).toMatchObject({
      time: "Date(UTC)",
      side: "Side",
      price: "Price",
      quantity: "Quantity",
      fee: "Fee",
      realizedPnl: "Realized Profit",
    });
    const p = parseFillRows(rows, mapping);
    expect(p.errors).toEqual([]);
    expect(p.fills[1]).toMatchObject({
      side: "sell",
      price: 61000,
      quantity: 0.01,
      realizedPnl: 10,
    });
    expect(p.warnings[0]).toMatch(/non-USD asset/);
  });

  it("reports bad rows with line numbers", () => {
    const { rows, mapping } = parseFillsCsv(
      "time,symbol,side,price,qty\n2026-11-01 10:00,BTCUSDT,hold,1,1\n",
    );
    expect(parseFillRows(rows, mapping).errors[0]).toEqual({
      rows: [2],
      message: 'side "hold" not recognised',
    });
  });
});

describe("direction-style sides (Hyperliquid)", () => {
  it("maps open/close/flip wording to buy/sell", async () => {
    const { parseFillSide } = await import("./fills");
    expect(parseFillSide("Open Long")).toBe("buy");
    expect(parseFillSide("Close Long")).toBe("sell");
    expect(parseFillSide("Open Short")).toBe("sell");
    expect(parseFillSide("Close Short")).toBe("buy");
    expect(parseFillSide("Long > Short")).toBe("sell");
    expect(parseFillSide("Short > Long")).toBe("buy");
    expect(parseFillSide("BUY")).toBe("buy");
    expect(parseFillSide("sell")).toBe("sell");
    expect(parseFillSide("blah")).toBeUndefined();
  });

  it("rebuilds a Hyperliquid-format export, including a flip", () => {
    const { rows, mapping } = parseFillsCsv(
      "time,coin,dir,px,sz,ntl,fee,closedPnl\n" +
        "2026-11-01 - 10:00:00,SOL,Open Long,100,2,200,0.1,0\n" +
        "2026-11-01 - 12:00:00,SOL,Long > Short,110,3,330,0.15,20\n" +
        "2026-11-01 - 14:00:00,SOL,Close Short,105,1,105,0.05,5\n",
    );
    expect(mapping).toMatchObject({
      time: "time",
      symbol: "coin",
      side: "dir",
      price: "px",
      quantity: "sz",
      fee: "fee",
      realizedPnl: "closedPnl",
    });
    const p = parseFillRows(rows, mapping);
    expect(p.errors).toEqual([]);
    expect(p.fills[0].time).toBe(new Date(2026, 10, 1, 10, 0, 0).getTime());
    const r = fillsToTrades(p.fills, id);
    expect(r.trades.map((t) => t.side)).toEqual(["long", "short"]);
    expect(netPnl(r.trades[0])).toBeCloseTo(20 - 0.1 - 0.1, 10); // flip fee split 2/3 to the close
    expect(r.trades[1].quantity).toBe(1);
    expect(netPnl(r.trades[1])).toBeCloseTo(5 - 0.05 - 0.05, 10);
  });
});
