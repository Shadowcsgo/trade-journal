/**
 * Walk-forward evaluation with purging.
 *
 * For each refit date s (every REFIT days after MIN_TRAIN), the model is trained only on rows i whose label
 * window ended before s:  i + H ≤ s − 1. It then forecasts rows s … s+REFIT−1. Nothing from the test period —
 * features, labels, or scaling statistics — reaches training.
 *
 * Competing forecasts, all produced under the same purge:
 *  - "base":    expanding historical frequency of the event
 *  - "recent":  frequency over the last 365 purged days
 *  - "funding": one-feature logistic on 7-day funding (the obvious single signal)
 *  - "model":   ridge logistic on all features
 * The model is only "shown" if the GATE_QUANTILE of its block-bootstrapped out-of-sample Brier skill vs the
 * base rate is above zero, and the effective sample (n / H) is at least MIN_EFFECTIVE.
 * GATE_QUANTILE = 0.05 / 6 ≈ 0.01: six targets (3 horizons × 2 sides) are tested, so a Bonferroni correction keeps
 * the chance of showing at least one lucky model near 5% rather than ~26%.
 */
import { fitLogistic, predictLogistic } from "@/core/stats/logistic";
import {
  auc,
  blockBootstrap,
  brier,
  brierSkill,
  calibration,
  logLoss,
  type CalibrationBin,
} from "@/core/stats/scoring";
import { FEATURES, type Row } from "./dataset";

export const MIN_TRAIN = 540;
export const REFIT = 60;
export const MIN_EFFECTIVE = 30;
export const RIDGE = 2;
export const TARGETS_TESTED = 6;
export const GATE_QUANTILE = 0.05 / TARGETS_TESTED;
const FUND7 = FEATURES.findIndex((f) => f.key === "fund7d");

export type Forecaster = "base" | "recent" | "funding" | "model";

export interface Prediction {
  t: number;
  y: 0 | 1;
  p: Record<Forecaster, number>;
}

export interface Scores {
  n: number;
  brier: number;
  logLoss: number;
  auc: number | undefined;
}

export interface BacktestResult {
  horizon: number;
  predictions: Prediction[];
  scores: Record<Forecaster, Scores>;
  skillVsBase: { model: number; funding: number; recent: number };
  skillCI: { lo: number; median: number; hi: number; gate: number } | undefined;
  calibration: CalibrationBin[];
  effectiveN: number;
  eventRate: number;
  verdict: "skill" | "no-skill" | "insufficient-data";
  /** training-window ends actually used, for auditing the purge */
  trainEnds: { refitAt: number; lastTrainRow: number }[];
}

function usable(rows: Row[], y: (0 | 1 | undefined)[]) {
  return rows.filter((r) => r.x && y[r.t] !== undefined).map((r) => r.t);
}

export function walkForward(
  rows: Row[],
  y: (0 | 1 | undefined)[],
  H: number,
): BacktestResult {
  const all = usable(rows, y);
  const predictions: Prediction[] = [];
  const trainEnds: BacktestResult["trainEnds"] = [];

  if (all.length > MIN_TRAIN + H + 30) {
    const first = all[0];
    for (let s = first + MIN_TRAIN; s <= all[all.length - 1]; s += REFIT) {
      const train = all.filter((i) => i + H <= s - 1);
      const test = all.filter((i) => i >= s && i < s + REFIT);
      if (train.length < 200 || !test.length) continue;
      trainEnds.push({ refitAt: s, lastTrainRow: train[train.length - 1] });

      const ty = train.map((i) => y[i]!);
      const base = ty.reduce((a: number, b) => a + b, 0) / ty.length;
      const rec = train.filter((i) => i >= s - 1 - H - 365);
      const recent = rec.reduce((a, i) => a + y[i]!, 0) / rec.length;
      const model = fitLogistic(
        train.map((i) => rows[i].x!),
        ty,
        RIDGE,
      );
      const fund = fitLogistic(
        train.map((i) => [rows[i].x![FUND7]]),
        ty,
        RIDGE,
      );
      for (const i of test) {
        predictions.push({
          t: i,
          y: y[i]!,
          p: {
            base,
            recent,
            funding: predictLogistic(fund, [rows[i].x![FUND7]]),
            model: predictLogistic(model, rows[i].x!),
          },
        });
      }
    }
  }

  const ys = predictions.map((p) => p.y);
  const col = (f: Forecaster) => predictions.map((p) => p.p[f]);
  const score = (f: Forecaster): Scores =>
    predictions.length
      ? {
          n: predictions.length,
          brier: brier(col(f), ys),
          logLoss: logLoss(col(f), ys),
          auc: auc(col(f), ys),
        }
      : { n: 0, brier: NaN, logLoss: NaN, auc: undefined };

  const effectiveN = predictions.length / H;
  const enough =
    effectiveN >= MIN_EFFECTIVE &&
    ys.some((v) => v === 1) &&
    ys.some((v) => v === 0);

  const boot = enough
    ? blockBootstrap(predictions.length, Math.max(H, 10), 1000, (idx) =>
        brierSkill(
          idx.map((k) => predictions[k].p.model),
          idx.map((k) => predictions[k].p.base),
          idx.map((k) => predictions[k].y),
        ),
      )
    : undefined;
  const skillCI = boot
    ? {
        lo: boot.lo,
        median: boot.median,
        hi: boot.hi,
        gate: boot.quantile(GATE_QUANTILE),
      }
    : undefined;

  return {
    horizon: H,
    predictions,
    scores: {
      base: score("base"),
      recent: score("recent"),
      funding: score("funding"),
      model: score("model"),
    },
    skillVsBase: enough
      ? {
          model: brierSkill(col("model"), col("base"), ys),
          funding: brierSkill(col("funding"), col("base"), ys),
          recent: brierSkill(col("recent"), col("base"), ys),
        }
      : { model: NaN, funding: NaN, recent: NaN },
    skillCI,
    calibration: calibration(col("model"), ys, 10),
    effectiveN,
    eventRate: ys.length
      ? ys.reduce((a: number, b) => a + b, 0) / ys.length
      : NaN,
    verdict: !enough
      ? "insufficient-data"
      : skillCI && skillCI.gate > 0
        ? "skill"
        : "no-skill",
    trainEnds,
  };
}

/** Today's forecast: fit on every row whose label is already known, apply to the latest feature row. */
export function currentForecast(rows: Row[], y: (0 | 1 | undefined)[]) {
  const labelled = usable(rows, y);
  const last = [...rows].reverse().find((r) => r.x);
  if (!last || labelled.length < 200) return undefined;
  const ty = labelled.map((i) => y[i]!);
  const m = fitLogistic(
    labelled.map((i) => rows[i].x!),
    ty,
    RIDGE,
  );
  return {
    asOf: last.time,
    model: predictLogistic(m, last.x!),
    base: ty.reduce((a: number, b) => a + b, 0) / ty.length,
    features: last.x!,
    coefficients: m.weights,
  };
}
