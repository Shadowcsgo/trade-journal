import { describe, expect, it } from "vitest";
import {
  calculateRisk,
  type RiskInput,
  type RiskResult,
} from "./position-size";

const base: RiskInput = {
  balance: 10_000,
  riskMode: "pct",
  riskValue: 1,
  entry: 100,
  stop: 95,
  leverage: 1,
  feePct: 0,
  mmrPct: 0.5,
};
const ok = (i: Partial<RiskInput>) => {
  const r = calculateRisk({ ...base, ...i });
  if ("error" in r) throw new Error(r.error);
  return r as RiskResult;
};

describe("position sizing", () => {
  it("size = risk / stop distance without fees", () => {
    const r = ok({});
    expect(r.side).toBe("long");
    expect(r.riskUsd).toBe(100);
    expect(r.quantity).toBeCloseTo(20, 10);
    expect(r.notional).toBeCloseTo(2000, 10);
  });

  it("fees on both legs are included so the stop-out loss equals the risk amount", () => {
    const r = ok({ feePct: 0.1 });
    const q = 100 / (5 + 0.1 + 0.095);
    expect(r.quantity).toBeCloseTo(q, 10);
    const lossAtStop = (100 - 95) * q + 0.001 * 100 * q + 0.001 * 95 * q;
    expect(lossAtStop).toBeCloseTo(100, 10);
  });

  it("short side detected from a stop above entry; reward and R:R", () => {
    const r = ok({ stop: 105, takeProfit: 85, riskMode: "usd", riskValue: 50 });
    expect(r.side).toBe("short");
    expect(r.quantity).toBeCloseTo(10, 10);
    expect(r.rewardAtTp).toBeCloseTo(150, 10);
    expect(r.rr).toBeCloseTo(3, 10);
    expect(r.breakevenWinRate).toBeCloseTo(0.25, 10);
  });

  it("isolated liquidation estimate and liquidation-before-stop warning", () => {
    const r = ok({ leverage: 10 });
    expect(r.margin).toBeCloseTo(200, 10);
    expect(r.liquidationPrice).toBeCloseTo(100 * (1 - 0.1 + 0.005), 10);
    const tight = ok({ leverage: 50, stop: 90 });
    expect(
      tight.warnings.some(
        (w) => w.level === "critical" && /Liquidation/.test(w.text),
      ),
    ).toBe(true);
  });

  it("refuses to size without a stop", () => {
    expect(calculateRisk({ ...base, stop: undefined })).toEqual({
      error: "NO_STOP",
    });
  });
});
