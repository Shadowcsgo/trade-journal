import { describe, expect, it } from "vitest";
import { fitLogistic, predictLogistic } from "./logistic";
import {
  auc,
  blockBootstrap,
  brier,
  brierSkill,
  calibration,
  logLoss,
  mulberry32,
} from "./scoring";

describe("logistic regression", () => {
  it("recovers known coefficients on simulated data", () => {
    const rnd = mulberry32(1);
    const gauss = () =>
      Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
    const X: number[][] = [];
    const y: number[] = [];
    for (let i = 0; i < 20000; i++) {
      const x1 = gauss();
      const x2 = gauss();
      const p = 1 / (1 + Math.exp(-(-1 + 1.5 * x1 - 0.7 * x2)));
      X.push([x1, x2]);
      y.push(rnd() < p ? 1 : 0);
    }
    const m = fitLogistic(X, y, 1e-6);
    expect(m.converged).toBe(true);
    // weights are on standardised features; x1, x2 ≈ N(0,1) so they're comparable to the true coefficients
    // tolerance ≈ 4 standard errors at n = 20 000
    const near = (a: number, b: number) =>
      expect(Math.abs(a - b)).toBeLessThan(0.1);
    near(m.bias, -1);
    near(m.weights[0] / m.std[0], 1.5);
    near(m.weights[1] / m.std[1], -0.7);
    expect(predictLogistic(m, [0, 0])).toBeCloseTo(1 / (1 + Math.exp(1)), 1);
  });

  it("ridge shrinks weights toward zero", () => {
    const X = [[0], [1], [2], [3], [4], [5]];
    const y = [0, 0, 1, 0, 1, 1];
    expect(Math.abs(fitLogistic(X, y, 100).weights[0])).toBeLessThan(
      Math.abs(fitLogistic(X, y, 0.01).weights[0]),
    );
  });
});

describe("scoring", () => {
  it("Brier and log loss on known values", () => {
    expect(brier([1, 0], [1, 0])).toBe(0);
    expect(brier([0.5, 0.5], [1, 0])).toBe(0.25);
    expect(logLoss([0.5, 0.5], [1, 0])).toBeCloseTo(Math.log(2), 10);
  });
  it("AUC", () => {
    expect(auc([0.1, 0.2, 0.8, 0.9], [0, 0, 1, 1])).toBe(1);
    expect(auc([0.9, 0.8, 0.2, 0.1], [0, 0, 1, 1])).toBe(0);
    expect(auc([0.5, 0.5, 0.5, 0.5], [0, 1, 0, 1])).toBe(0.5);
    expect(auc([0.3, 0.4], [1, 1])).toBeUndefined();
  });
  it("Brier skill score", () => {
    expect(brierSkill([1, 0], [0.5, 0.5], [1, 0])).toBe(1);
    expect(brierSkill([0.5, 0.5], [0.5, 0.5], [1, 0])).toBe(0);
  });
  it("calibration bins", () => {
    const c = calibration([0.05, 0.05, 0.95], [0, 1, 1], 10);
    expect(c[0]).toMatchObject({ n: 2, observed: 0.5 });
    expect(c[9]).toMatchObject({ n: 1, observed: 1 });
  });
  it("block bootstrap of a constant statistic is that constant", () => {
    const r = blockBootstrap(100, 10, 50, () => 3);
    expect([r.lo, r.median, r.hi, r.quantile(0.01)]).toEqual([3, 3, 3, 3]);
  });
});
