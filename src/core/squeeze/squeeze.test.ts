import { describe, expect, it } from "vitest";
import {
  buildRows,
  labels,
  type DailyBar,
  type FundingPoint,
  type PremiumBar,
} from "./dataset";
import { walkForward, MIN_TRAIN } from "./backtest";
import { mulberry32 } from "@/core/stats/scoring";

const DAY = 86_400_000;

function synth(n: number, seed = 3) {
  const rnd = mulberry32(seed);
  const bars: DailyBar[] = [];
  const funding: FundingPoint[] = [];
  const premium: PremiumBar[] = [];
  let px = 100;
  for (let i = 0; i < n; i++) {
    const open = px;
    px *= Math.exp((rnd() - 0.5) * 0.06);
    const hi = Math.max(open, px) * (1 + rnd() * 0.02);
    const lo = Math.min(open, px) * (1 - rnd() * 0.02);
    bars.push({
      openTime: i * DAY,
      closeTime: (i + 1) * DAY - 1,
      open,
      high: hi,
      low: lo,
      close: px,
    });
    for (let k = 0; k < 3; k++)
      funding.push({
        time: i * DAY + k * 8 * 3600_000,
        rate: (rnd() - 0.45) * 0.0004,
      });
    premium.push({ openTime: i * DAY, close: (rnd() - 0.5) * 0.001 });
  }
  return { bars, funding, premium };
}

describe("no look-ahead", () => {
  it("features at day t don't change when data after t changes", () => {
    const { bars, funding, premium } = synth(120);
    const base = buildRows(bars, funding, premium);
    const t = 80;
    const bars2 = bars.map((b, i) =>
      i > t
        ? { ...b, close: b.close * 3, high: b.high * 3, low: b.low * 3 }
        : b,
    );
    const funding2 = funding.map((f) =>
      f.time > bars[t].closeTime ? { ...f, rate: 0.01 } : f,
    );
    const premium2 = premium.map((p, i) => (i > t ? { ...p, close: 0.05 } : p));
    const pert = buildRows(bars2, funding2, premium2);
    for (let i = 0; i <= t; i++) expect(pert[i].x).toEqual(base[i].x);
  });

  it("labels look only at days t+1..t+H and are undefined near the end", () => {
    const { bars, funding, premium } = synth(100);
    const rows = buildRows(bars, funding, premium);
    const { down, up } = labels(bars, rows, 5);
    expect(down[96]).toBeUndefined();
    expect(up[95]).toBeUndefined();
    // a crash on day t+6 must not affect the 5-day label at t
    const t = 60;
    const crashed = bars.map((b, i) =>
      i === t + 6 ? { ...b, low: b.low * 0.1 } : b,
    );
    expect(labels(crashed, rows, 5).down[t]).toBe(down[t]);
  });

  it("walk-forward never trains on a label that overlaps the test period", () => {
    const { bars, funding, premium } = synth(MIN_TRAIN + 400);
    const rows = buildRows(bars, funding, premium);
    const H = 14;
    const res = walkForward(rows, labels(bars, rows, H).down, H);
    expect(res.trainEnds.length).toBeGreaterThan(0);
    for (const e of res.trainEnds)
      expect(e.lastTrainRow + H).toBeLessThan(e.refitAt);
  });

  it("random-walk data shows no skill (the gate doesn't fire on noise)", () => {
    const { bars, funding, premium } = synth(MIN_TRAIN + 900, 11);
    const rows = buildRows(bars, funding, premium);
    const res = walkForward(rows, labels(bars, rows, 3).up, 3);
    expect(res.verdict).not.toBe("skill");
  });
});
