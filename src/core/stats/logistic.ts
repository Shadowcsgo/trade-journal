/**
 * L2-regularised logistic regression fitted by Newton–Raphson (IRLS).
 * Features are standardised with the TRAINING set's mean/std only (stored in the model), so test data never
 * leaks into the scaling. The intercept is not penalised.
 */

export interface LogisticModel {
  weights: number[]; // per standardised feature
  bias: number;
  mean: number[];
  std: number[];
  iterations: number;
  converged: boolean;
}

const sigmoid = (z: number) =>
  z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z));

/** Solve A x = b for small dense symmetric positive-definite A (Gaussian elimination with partial pivoting). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++)
      if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / d;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / (M[r][r] || 1e-12);
  }
  return x;
}

export function fitLogistic(
  X: number[][],
  y: number[],
  lambda = 1,
  maxIter = 50,
): LogisticModel {
  const n = X.length;
  const p = X[0]?.length ?? 0;
  const mean = new Array(p).fill(0);
  const std = new Array(p).fill(0);
  for (const row of X) row.forEach((v, j) => (mean[j] += v / n));
  for (const row of X)
    row.forEach((v, j) => (std[j] += (v - mean[j]) ** 2 / n));
  for (let j = 0; j < p; j++) std[j] = Math.sqrt(std[j]) || 1;
  const Z = X.map((row) => row.map((v, j) => (v - mean[j]) / std[j]));

  // parameters: [bias, w1..wp]
  let beta = new Array(p + 1).fill(0);
  const ybar = y.reduce((a, b) => a + b, 0) / n;
  beta[0] = Math.log(Math.max(1e-6, ybar) / Math.max(1e-6, 1 - ybar));
  let converged = false;
  let it = 0;
  for (; it < maxIter; it++) {
    const H = Array.from({ length: p + 1 }, () => new Array(p + 1).fill(0));
    const g = new Array(p + 1).fill(0);
    for (let i = 0; i < n; i++) {
      const xi = [1, ...Z[i]];
      let z = 0;
      for (let j = 0; j <= p; j++) z += beta[j] * xi[j];
      const mu = sigmoid(z);
      const w = Math.max(mu * (1 - mu), 1e-10);
      const r = y[i] - mu;
      for (let j = 0; j <= p; j++) {
        g[j] += xi[j] * r;
        for (let k = j; k <= p; k++) H[j][k] += w * xi[j] * xi[k];
      }
    }
    for (let j = 0; j <= p; j++) for (let k = 0; k < j; k++) H[j][k] = H[k][j];
    for (let j = 1; j <= p; j++) {
      H[j][j] += lambda;
      g[j] -= lambda * beta[j];
    }
    const step = solve(H, g);
    beta = beta.map((b, j) => b + step[j]);
    if (Math.max(...step.map(Math.abs)) < 1e-8) {
      converged = true;
      break;
    }
  }
  return {
    bias: beta[0],
    weights: beta.slice(1),
    mean,
    std,
    iterations: it + 1,
    converged,
  };
}

export function predictLogistic(m: LogisticModel, x: number[]): number {
  let z = m.bias;
  for (let j = 0; j < x.length; j++)
    z += m.weights[j] * ((x[j] - m.mean[j]) / m.std[j]);
  return sigmoid(z);
}
