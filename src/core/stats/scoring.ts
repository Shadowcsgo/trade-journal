/** Probabilistic forecast scoring. All functions take matched arrays of probabilities p and outcomes y ∈ {0,1}. */

export function brier(p: number[], y: number[]) {
  let s = 0;
  for (let i = 0; i < p.length; i++) s += (p[i] - y[i]) ** 2;
  return s / p.length;
}

export function logLoss(p: number[], y: number[], eps = 1e-6) {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const q = Math.min(1 - eps, Math.max(eps, p[i]));
    s -= y[i] ? Math.log(q) : Math.log(1 - q);
  }
  return s / p.length;
}

/** ROC AUC via the Mann–Whitney U statistic (ties get half credit). Undefined if only one class is present. */
export function auc(p: number[], y: number[]): number | undefined {
  const idx = p.map((v, i) => i).sort((a, b) => p[a] - p[b]);
  let rankSumPos = 0,
    nPos = 0;
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && p[idx[j + 1]] === p[idx[i]]) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++)
      if (y[idx[k]]) {
        rankSumPos += avgRank;
        nPos++;
      }
    i = j + 1;
  }
  const nNeg = p.length - nPos;
  if (!nPos || !nNeg) return undefined;
  return (rankSumPos - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
}

/** 1 − BS_model / BS_reference. > 0 means better than the reference forecast. */
export function brierSkill(pModel: number[], pRef: number[], y: number[]) {
  const ref = brier(pRef, y);
  return ref === 0 ? 0 : 1 - brier(pModel, y) / ref;
}

export interface CalibrationBin {
  lo: number;
  hi: number;
  n: number;
  meanPredicted: number;
  observed: number;
}

export function calibration(
  p: number[],
  y: number[],
  bins = 10,
): CalibrationBin[] {
  const out: CalibrationBin[] = Array.from({ length: bins }, (_, b) => ({
    lo: b / bins,
    hi: (b + 1) / bins,
    n: 0,
    meanPredicted: 0,
    observed: 0,
  }));
  for (let i = 0; i < p.length; i++) {
    const b = Math.min(bins - 1, Math.floor(p[i] * bins));
    out[b].n++;
    out[b].meanPredicted += p[i];
    out[b].observed += y[i];
  }
  for (const b of out)
    if (b.n) {
      b.meanPredicted /= b.n;
      b.observed /= b.n;
    }
  return out;
}

/** Deterministic PRNG for reproducible bootstraps. */
export function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Moving-block bootstrap of a statistic over a time-ordered test set. Blocks preserve the autocorrelation
 * created by overlapping forecast horizons; use block length ≥ the horizon.
 */
export function blockBootstrap(
  n: number,
  blockLen: number,
  reps: number,
  stat: (idx: number[]) => number,
  seed = 7,
) {
  const rnd = mulberry32(seed);
  const L = Math.max(1, Math.min(blockLen, n));
  const values: number[] = [];
  for (let r = 0; r < reps; r++) {
    const idx: number[] = [];
    while (idx.length < n) {
      const start = Math.floor(rnd() * (n - L + 1));
      for (let k = 0; k < L && idx.length < n; k++) idx.push(start + k);
    }
    values.push(stat(idx));
  }
  values.sort((a, b) => a - b);
  const q = (x: number) =>
    values[
      Math.min(values.length - 1, Math.max(0, Math.floor(x * values.length)))
    ];
  return { lo: q(0.05), median: q(0.5), hi: q(0.95), quantile: q };
}
