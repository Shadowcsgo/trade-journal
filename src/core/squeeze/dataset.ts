/**
 * Daily dataset for the squeeze model.
 *
 * Only inputs with multi-year free history are used, so the model can be tested out of sample:
 * daily futures candles, funding-rate history and the daily premium index (perp vs spot index).
 * Open interest and long/short ratios exist for only ~30 days on Binance and are deliberately excluded.
 *
 * Every feature for day t uses information with timestamps ≤ the close of day t. `dataset.test.ts` checks this
 * by perturbing future data and asserting earlier features don't change.
 */

export interface DailyBar {
  openTime: number; // ms, 00:00 UTC
  closeTime: number; // ms, 23:59:59.999 UTC
  open: number;
  high: number;
  low: number;
  close: number;
}
export interface FundingPoint {
  time: number;
  rate: number;
}
export interface PremiumBar {
  openTime: number;
  close: number; // premium index at day close (fraction)
}

export const FEATURES = [
  {
    key: "fund1d",
    label: "Funding, last 24h (mean of 3)",
    group: "positioning",
  },
  { key: "fund7d", label: "Funding, last 7d (mean)", group: "positioning" },
  { key: "prem3d", label: "Futures premium, 3-day mean", group: "positioning" },
  { key: "ret7", label: "7-day log return", group: "price" },
  { key: "ret30", label: "30-day log return", group: "price" },
  { key: "volRatio", label: "log(7d vol / 30d vol)", group: "volatility" },
  { key: "rv30", label: "30-day realised vol (daily)", group: "volatility" },
  { key: "fromHigh30", label: "log(close / 30d high)", group: "price" },
  { key: "fromLow30", label: "log(close / 30d low)", group: "price" },
] as const;
export type FeatureKey = (typeof FEATURES)[number]["key"];

export interface Row {
  t: number; // index into bars
  time: number; // bar open time
  close: number;
  rv30: number; // daily σ of log returns, last 30 days
  x: number[] | undefined; // undefined when not enough history
}

const LOOKBACK = 31;

function std(a: number[]) {
  const m = a.reduce((x, y) => x + y, 0) / a.length;
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1));
}

export function buildRows(
  bars: DailyBar[],
  funding: FundingPoint[],
  premium: PremiumBar[],
): Row[] {
  const fund = [...funding].sort((a, b) => a.time - b.time);
  const premByDay = new Map(premium.map((p) => [p.openTime, p.close]));
  const logRet = bars.map((b, i) =>
    i ? Math.log(b.close / bars[i - 1].close) : 0,
  );
  let fi = 0; // pointer: fundings with time ≤ current close
  const seen: number[] = [];

  return bars.map((b, t) => {
    while (fi < fund.length && fund[fi].time <= b.closeTime)
      seen.push(fund[fi++].rate);
    const row: Row = {
      t,
      time: b.openTime,
      close: b.close,
      rv30: NaN,
      x: undefined,
    };
    if (t < LOOKBACK || seen.length < 21) return row;

    const r30 = logRet.slice(t - 29, t + 1);
    const r7 = logRet.slice(t - 6, t + 1);
    const rv30 = std(r30);
    const rv7 = std(r7);
    row.rv30 = rv30;
    const prem = [0, 1, 2].map((k) => premByDay.get(bars[t - k].openTime));
    if (prem.some((p) => p === undefined) || !(rv30 > 0) || !(rv7 > 0))
      return row;
    const win = bars.slice(t - 29, t + 1);
    const hi30 = Math.max(...win.map((w) => w.high));
    const lo30 = Math.min(...win.map((w) => w.low));
    const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

    row.x = [
      mean(seen.slice(-3)),
      mean(seen.slice(-21)),
      mean(prem as number[]),
      Math.log(b.close / bars[t - 7].close),
      Math.log(b.close / bars[t - 30].close),
      Math.log(rv7 / rv30),
      rv30,
      Math.log(b.close / hi30),
      Math.log(b.close / lo30),
    ];
    return row;
  });
}

export const THRESHOLD_SIGMA = 1.5;

/**
 * Event labels, defined BEFORE looking at results:
 *  longFlush(t, H)    = min(low over days t+1..t+H) ≤ close_t · exp(−k · σ30_t · √H)
 *  shortSqueeze(t, H) = max(high over days t+1..t+H) ≥ close_t · exp(+k · σ30_t · √H)
 * σ30_t is known at t, so the threshold has no look-ahead. Undefined when the future window isn't complete.
 */
export function labels(
  bars: DailyBar[],
  rows: Row[],
  H: number,
  k = THRESHOLD_SIGMA,
) {
  const down: (0 | 1 | undefined)[] = [];
  const up: (0 | 1 | undefined)[] = [];
  for (const r of rows) {
    if (r.t + H >= bars.length || !(r.rv30 > 0)) {
      down.push(undefined);
      up.push(undefined);
      continue;
    }
    const fut = bars.slice(r.t + 1, r.t + H + 1);
    const band = k * r.rv30 * Math.sqrt(H);
    down.push(
      Math.log(Math.min(...fut.map((b) => b.low)) / r.close) <= -band ? 1 : 0,
    );
    up.push(
      Math.log(Math.max(...fut.map((b) => b.high)) / r.close) >= band ? 1 : 0,
    );
  }
  return { down, up };
}
