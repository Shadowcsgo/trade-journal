import { describe, expect, it } from "vitest";
import {
  asOf,
  sideClusters,
  touchRate,
  estimateLiquidations,
  horizonBands,
  liquidationsWithin,
  LEVERAGE_TIERS,
  MMR,
} from "./liquidation";

const H = 3600_000;
const candle = (i: number, low: number, high: number, close: number) => ({
  time: i * H,
  low,
  high,
  close,
});

describe("liquidation estimate", () => {
  it("asOf never returns a future point", () => {
    const s = [{ timestamp: 10 }, { timestamp: 20 }, { timestamp: 30 }];
    expect(asOf(s, 25)?.timestamp).toBe(20);
    expect(asOf(s, 5)).toBeUndefined();
  });

  it("places new OI at the expected liquidation prices and conserves size", () => {
    const candles = [
      candle(0, 99, 101, 100),
      candle(1, 99, 101, 100),
      candle(2, 99.5, 100.5, 100),
    ];
    const oi = [
      { timestamp: 1 * H - 1, value: 1_000 },
      { timestamp: 2 * H - 1, value: 2_000 }, // +1000 opened in candle 1 at typical price 100
      { timestamp: 3 * H - 1, value: 2_000 },
    ];
    const est = estimateLiquidations({
      candles,
      intervalMs: H,
      oi,
      ratio: [{ timestamp: 0, longShare: 0.6 }],
      show: 3,
    });
    const total = est.current.reduce((a, l) => a + l.size, 0);
    expect(total).toBeCloseTo(1000, 6);
    const long10 = est.current.find((l) => l.side === "long" && l.lev === 10)!;
    expect(long10.price).toBeCloseTo(100 * (1 - 0.1 + MMR), 9);
    expect(long10.size).toBeCloseTo(1000 * LEVERAGE_TIERS[0].weight * 0.6, 9);
    expect(est.coverage.withOi).toBe(3);
  });

  it("removes levels price trades through and shrinks on OI decline", () => {
    const candles = [
      candle(0, 99, 101, 100),
      candle(1, 99, 101, 100),
      candle(2, 85, 101, 90),
      candle(3, 89, 91, 90),
    ];
    const oi = [
      { timestamp: 1 * H - 1, value: 1_000 },
      { timestamp: 2 * H - 1, value: 2_000 },
      { timestamp: 3 * H - 1, value: 2_000 },
      { timestamp: 4 * H - 1, value: 1_000 }, // half closed
    ];
    const est = estimateLiquidations({ candles, intervalMs: H, oi, show: 4 });
    // candle 2 low 85 wipes all long levels ≥ 85 (10x long liq ≈ 90.4, 25x ≈ 96.4 …)
    expect(est.current.some((l) => l.side === "long")).toBe(false);
    // 500 of shorts opened (50/50 split). Candle 2's high of 101 also takes out the 100x shorts (liq ≈ 100.6),
    // leaving 10x/25x/50x = 500 × 0.85 = 425, then the 2000 → 1000 OI drop halves it → 212.5
    expect(est.current.every((l) => l.side === "short" && l.lev !== 100)).toBe(
      true,
    );
    const shortTotal = est.current.reduce((a, l) => a + l.size, 0);
    expect(shortTotal).toBeCloseTo(500 * 0.85 * 0.5, 6);
  });

  it("does not invent positions when OI is missing", () => {
    const candles = [
      candle(0, 99, 101, 100),
      candle(1, 99, 101, 100),
      candle(2, 99, 101, 100),
    ];
    const est = estimateLiquidations({
      candles,
      intervalMs: H,
      oi: [],
      show: 3,
    });
    expect(est.current).toHaveLength(0);
    expect(est.coverage.withOi).toBe(0);
  });
});

describe("liquidationsWithin", () => {
  it("sums levels inside each band on the correct side of price", () => {
    const est = {
      current: [
        { price: 99.6, side: "long", lev: 100, size: 1 },
        { price: 98.5, side: "long", lev: 50, size: 2 },
        { price: 100.4, side: "short", lev: 100, size: 3 },
        { price: 101.5, side: "long", lev: 10, size: 99 }, // a long level above price can't be "below": ignored
      ],
    } as unknown as Parameters<typeof liquidationsWithin>[0];
    expect(liquidationsWithin(est, 100, [0.5, 2])).toEqual([
      { pct: 0.5, longBelow: 1, shortAbove: 3 },
      { pct: 2, longBelow: 3, shortAbove: 3 },
    ]);
  });
});

describe("horizonBands", () => {
  it("scales a constant per-candle volatility by the square root of time", () => {
    // hourly closes alternating ±1% → σ of log returns is constant
    const candles = Array.from({ length: 200 }, (_, i) => ({
      time: i * 3_600_000,
      high: 0,
      low: 0,
      close: i % 2 ? 101 : 100,
    }));
    const [d1, d4] = horizonBands(candles, [1, 4])!;
    expect(d4).toBeGreaterThan(d1);
    // ln(1+x) at 4 days is twice ln(1+x) at 1 day (√4 = 2)
    expect(Math.log(1 + d4 / 100)).toBeCloseTo(2 * Math.log(1 + d1 / 100), 10);
  });
  it("refuses with too few candles", () => {
    expect(
      horizonBands([{ time: 0, high: 1, low: 1, close: 1 }], [1]),
    ).toBeUndefined();
  });
});

describe("sideClusters", () => {
  it("finds the biggest bucket on the correct side within range", () => {
    const est = {
      lastPrice: 100,
      current: [
        { price: 97.2, side: "long", lev: 25, size: 5 },
        { price: 97.4, side: "long", lev: 25, size: 5 },
        { price: 99.0, side: "long", lev: 100, size: 3 },
        { price: 80, side: "long", lev: 10, size: 999 }, // 20% away: outside 15%
        { price: 104.1, side: "short", lev: 25, size: 4 },
        { price: 101, side: "long", lev: 10, size: 50 }, // long above price: ignored
      ],
    } as unknown as Parameters<typeof sideClusters>[0];
    const c = sideClusters(est, 15, 0.5);
    expect(c.long.cluster).toMatchObject({ distPct: -2.75, size: 10 });
    expect(c.long.total).toBe(13);
    expect(c.short.cluster?.distPct).toBe(4.25);
  });
});

describe("touchRate", () => {
  const flat = (n: number, spikeAt?: number) =>
    Array.from({ length: n }, (_, i) => ({
      time: i,
      close: 100,
      high: i === spikeAt ? 103 : 100.5,
      low: 99.5,
    }));
  it("counts windows where price reached the level after the start candle", () => {
    // one spike to +3% at candle 50: windows starting at 46..49 (horizon 4) see it → 4 of 96
    const r = touchRate(flat(100, 50), 2, 4)!;
    expect(r.windows).toBe(96);
    expect(r.rate).toBeCloseTo(4 / 96, 10);
  });
  it("never counts the start candle itself (no look-ahead into the reference close)", () => {
    expect(touchRate(flat(100), 0.4, 4)!.rate).toBe(1);
    expect(touchRate(flat(100), -1, 4)!.rate).toBe(0);
  });
  it("refuses with too little history", () => {
    expect(touchRate(flat(20), 1, 4)).toBeUndefined();
  });
});
