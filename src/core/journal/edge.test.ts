import { describe, expect, it } from "vitest";
import { edgeMap, holdBucket, levBucket, MIN_GROUP } from "./edge";
import type { Trade } from "./schema";

const H = 3600e3;
function trade(
  i: number,
  symbol: string,
  side: "long" | "short",
  pnlPerUnit: number,
  opts: { lev?: number; holdMs?: number; at?: number } = {},
): Trade {
  const entryTime = opts.at ?? Date.UTC(2026, 0, 5, 10) + i * 24 * H;
  return {
    id: String(i),
    symbol,
    side,
    entryPrice: 100,
    quantity: 1,
    entryTime,
    entryFee: 0,
    funding: 0,
    exits: [
      {
        price: 100 + (side === "long" ? pnlPerUnit : -pnlPerUnit),
        quantity: 1,
        time: entryTime + (opts.holdMs ?? H),
        fee: 0,
      },
    ],
    stopLoss: { status: "unknown" },
    takeProfit: { status: "unknown" },
    leverage: opts.lev,
    source: "manual",
  };
}

describe("edge map", () => {
  it("groups closed trades and computes win rate and expectancy", () => {
    const trades = [
      trade(1, "SOL", "long", 10),
      trade(2, "SOL", "long", -4),
      trade(3, "BTC", "short", 6),
    ];
    const sol = edgeMap(trades)
      .dims.find((d) => d.id === "symbol")!
      .rows.find((r) => r.key === "SOL")!;
    expect(sol).toMatchObject({
      n: 2,
      wins: 1,
      losses: 1,
      net: 6,
      expectancy: 3,
      winRate: 0.5,
    });
  });
  it("ignores open trades", () => {
    const open = { ...trade(9, "ETH", "long", 5), exits: [] };
    expect(edgeMap([open]).count).toBe(0);
  });
  it("never names a best/worst group below the minimum sample", () => {
    const few = Array.from({ length: MIN_GROUP - 1 }, (_, i) =>
      trade(i, "SOL", "long", 5),
    );
    const other = [trade(100, "BTC", "long", -1)];
    const m = edgeMap([...few, ...other]);
    expect(m.best).toBeUndefined();
  });
  it("names the best group once it has enough trades", () => {
    const sol = Array.from({ length: MIN_GROUP }, (_, i) =>
      trade(i, "SOL", "long", 5),
    );
    const btc = Array.from({ length: MIN_GROUP }, (_, i) =>
      trade(50 + i, "BTC", "short", -2),
    );
    const m = edgeMap([...sol, ...btc]);
    expect(m.best?.net).toBe(50);
    expect(m.worst?.net).toBe(-20);
  });
  it("buckets holding time and leverage", () => {
    expect(holdBucket(10 * 60e3)).toBe("< 15 min");
    expect(holdBucket(2 * H)).toBe("1 – 4 h");
    expect(levBucket(undefined)).toBe("Unknown");
    expect(levBucket(10)).toBe("5 – 10x");
    expect(levBucket(100)).toBe("> 50x");
  });
});
