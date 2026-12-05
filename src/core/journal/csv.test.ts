import { describe, expect, it } from "vitest";
import {
  guessMapping,
  importRows,
  parseCsvText,
  parseNumber,
  parseSide,
  parseTime,
} from "./csv";
import { netPnl, status } from "./pnl";

let i = 0;
const id = () => `x${++i}`;

describe("field parsing", () => {
  it("numbers in common formats", () => {
    expect(parseNumber("1,234.56")).toBe(1234.56);
    expect(parseNumber("1.234,56")).toBe(1234.56);
    expect(parseNumber("0,5")).toBe(0.5);
    expect(parseNumber("1,000")).toBe(1000);
    expect(parseNumber("$12.5")).toBe(12.5);
    expect(parseNumber("(12.5)")).toBe(-12.5);
    expect(parseNumber("-3.2 USDT")).toBe(-3.2);
    expect(parseNumber("")).toBeUndefined();
    expect(parseNumber("n/a")).toBeUndefined();
  });
  it("sides", () => {
    expect(parseSide("BUY")).toBe("long");
    expect(parseSide("Close Short")).toBe("short");
    expect(parseSide("sell")).toBe("short");
    expect(parseSide("flat")).toBeUndefined();
  });
  it("times", () => {
    expect(parseTime("1700000000")).toBe(1_700_000_000_000);
    expect(parseTime("1700000000000")).toBe(1_700_000_000_000);
    expect(parseTime("2026-11-03 09:15")).toBe(
      new Date(2026, 10, 3, 9, 15).getTime(),
    );
    expect(parseTime("03/11/2026 09:15")).toBe(
      new Date(2026, 10, 3, 9, 15).getTime(),
    );
    expect(parseTime("garbage")).toBeUndefined();
    expect(
      parseTime(
        "Fri Jan 02 2026 12:00:00 GMT+0000 (Coordinated Universal Time)",
      ),
    ).toBe(Date.UTC(2026, 0, 2, 12, 0, 0));
    expect(
      parseTime(
        "Sat Apr 18 2026 20:30:00 GMT+0200 (Central European Summer Time)",
      ),
    ).toBe(Date.UTC(2026, 3, 18, 18, 30, 0));
  });
});

describe("import", () => {
  it("stop-loss provenance: unmapped → unknown, empty → none, value → set", () => {
    const csv = parseCsvText(
      "symbol,side,entry,exit,qty,time,sl\nBTCUSDT,long,100,110,1,1700000000,\nBTCUSDT,long,100,110,1,1700000100,95\n",
    );
    const mapped = importRows(csv.rows, guessMapping(csv.headers), id);
    expect(mapped.errors).toEqual([]);
    expect(mapped.trades.map((t) => t.stopLoss.status)).toEqual([
      "none",
      "set",
    ]);

    const noSl = { ...guessMapping(csv.headers), stopLoss: undefined };
    const unmapped = importRows(csv.rows, noSl, id);
    expect(unmapped.trades.map((t) => t.stopLoss.status)).toEqual([
      "unknown",
      "unknown",
    ]);
  });

  it("groups partial closes by position id", () => {
    const csv = parseCsvText(
      "position_id,symbol,side,entry_price,exit_price,quantity,fees,entry_time,exit_time\n" +
        "p1,SOLUSDT,long,100,105,1,0.1,1700000000,1700000100\n" +
        "p1,SOLUSDT,long,100,95,3,0.3,1700000000,1700000200\n",
    );
    const r = importRows(csv.rows, guessMapping(csv.headers), id);
    expect(r.errors).toEqual([]);
    expect(r.trades).toHaveLength(1);
    const t = r.trades[0];
    expect(t.quantity).toBe(4);
    expect(status(t)).toBe("closed");
    expect(netPnl(t)).toBeCloseTo(5 - 15 - 0.4, 10);
  });

  it("rejects inconsistent grouped rows instead of guessing", () => {
    const csv = parseCsvText(
      "position_id,symbol,side,entry_price,exit_price,quantity,entry_time\np1,SOLUSDT,long,100,105,1,1700000000\np1,SOLUSDT,long,101,95,3,1700000000\n",
    );
    const r = importRows(csv.rows, guessMapping(csv.headers), id);
    expect(r.trades).toHaveLength(0);
    expect(r.errors[0].message).toMatch(/disagree/);
  });

  it("P&L-only rows imply a consistent exit price", () => {
    const csv = parseCsvText(
      "symbol,side,entry_price,quantity,entry_time,realized_pnl\nETHUSDT,short,2000,2,1700000000,40\n",
    );
    const r = importRows(csv.rows, guessMapping(csv.headers), id);
    expect(r.trades[0].exits[0].price).toBeCloseTo(1980, 10);
    expect(netPnl(r.trades[0])).toBeCloseTo(40, 10);
  });

  it("reports invalid rows with their line numbers", () => {
    const csv = parseCsvText(
      "symbol,side,entry,qty,time\nBTCUSDT,sideways,100,1,1700000000\n",
    );
    const r = importRows(csv.rows, guessMapping(csv.headers), id);
    expect(r.trades).toHaveLength(0);
    expect(r.errors[0].rows).toEqual([2]);
  });
});

describe("funding column", () => {
  it("sums funding across a position's rows", () => {
    const csv = parseCsvText(
      "position_id,symbol,side,entry_price,exit_price,quantity,entry_time,exit_time,funding_fee\n" +
        "p1,BTCUSDT,long,100,110,1,1700000000,1700000100,0.4\n" +
        "p1,BTCUSDT,long,100,120,1,1700000000,1700000200,0.6\n",
    );
    const r = importRows(csv.rows, guessMapping(csv.headers), id);
    expect(r.trades[0].funding).toBeCloseTo(1, 10);
    expect(netPnl(r.trades[0])).toBeCloseTo(30 - 1, 10);
  });
});
