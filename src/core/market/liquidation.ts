/**
 * ESTIMATED liquidation levels. Pure function — no network.
 *
 * Observable inputs (Binance USDⓈ-M, public): candles, aggregate open-interest value, long/short account ratio.
 * Unobservable, ASSUMED: where each position entered, its leverage, and its side mix by size.
 *
 * Method, per candle i (in time order, using only data available at the candle's close):
 *  1. Remove levels price traded through during the candle (low ≤ long-liq / high ≥ short-liq) — they'd be liquidated.
 *  2. ΔOI = OI(close_i) − OI(close_{i−1}).
 *     ΔOI < 0 → positions closed: scale every live level by OI_i / OI_{i−1} (assumes closes are spread pro-rata).
 *     ΔOI > 0 → new positions worth ΔOI opened at the candle's typical price (H+L+C)/3.
 *  3. New size is split long/short by the account ratio (accounts ≠ notional — an approximation; 50/50 if absent and
 *     reported as such), then across LEVERAGE_TIERS (an assumption, not data).
 *  4. Liquidation price ≈ entry × (1 − 1/L + mmr) for longs, entry × (1 + 1/L − mmr) for shorts (isolated margin,
 *     single maintenance tier, fees ignored).
 * Candles with no OI snapshot contribute nothing (no substitution) and are counted in `coverage`.
 */

export interface Candle {
  time: number; // open time, ms
  high: number;
  low: number;
  close: number;
}
export interface OiPoint {
  timestamp: number;
  value: number; // USD
}
export interface RatioPoint {
  timestamp: number;
  longShare: number; // 0..1
}

export const LEVERAGE_TIERS = [
  { lev: 10, weight: 0.3 },
  { lev: 25, weight: 0.3 },
  { lev: 50, weight: 0.25 },
  { lev: 100, weight: 0.15 },
] as const;
export const MMR = 0.004;

export interface LiqLevel {
  price: number;
  side: "long" | "short";
  lev: number;
  size: number;
}

export interface LiqEstimate {
  candles: Candle[]; // displayed window
  priceMin: number;
  priceMax: number;
  buckets: number;
  grid: Float32Array[]; // [col][bucket] USD
  current: LiqLevel[];
  lastPrice: number;
  coverage: {
    candles: number;
    withOi: number;
    withRatio: number;
    warmup: number;
  };
}

/** Latest point with timestamp ≤ t, or undefined (no look-ahead). */
export function asOf<T extends { timestamp: number }>(
  series: T[],
  t: number,
): T | undefined {
  let lo = 0,
    hi = series.length - 1,
    ans: T | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].timestamp <= t) {
      ans = series[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

export function estimateLiquidations(opts: {
  candles: Candle[];
  intervalMs: number;
  oi: OiPoint[];
  ratio?: RatioPoint[];
  show: number;
  buckets?: number;
  maxOiStalenessMs?: number;
}): LiqEstimate {
  const { candles, intervalMs, show } = opts;
  const buckets = opts.buckets ?? 140;
  const oi = [...opts.oi].sort((a, b) => a.timestamp - b.timestamp);
  const ratio = opts.ratio
    ? [...opts.ratio].sort((a, b) => a.timestamp - b.timestamp)
    : undefined;
  const stale = opts.maxOiStalenessMs ?? intervalMs * 2;
  if (candles.length < 2) throw new Error("Not enough candles");

  const startShow = Math.max(0, candles.length - show);
  const shown = candles.slice(startShow);
  const lastPrice = shown[shown.length - 1].close;
  const lo0 = Math.min(...shown.map((k) => k.low));
  const hi0 = Math.max(...shown.map((k) => k.high));
  const pad = Math.max((hi0 - lo0) * 0.25, lastPrice * 0.03);
  const priceMin = lo0 - pad;
  const priceMax = hi0 + pad;
  const bucketOf = (p: number) =>
    Math.floor(((p - priceMin) / (priceMax - priceMin)) * buckets);

  let alive: LiqLevel[] = [];
  const grid: Float32Array[] = [];
  let prevOi: number | undefined;
  let withOi = 0,
    withRatio = 0;

  candles.forEach((k, i) => {
    const closeT = k.time + intervalMs - 1;
    alive = alive.filter((l) =>
      l.side === "long" ? k.low > l.price : k.high < l.price,
    );

    const snap = asOf(oi, closeT);
    const oiNow =
      snap && closeT - snap.timestamp <= stale ? snap.value : undefined;
    if (oiNow !== undefined && i >= startShow) withOi++;

    if (oiNow !== undefined && prevOi !== undefined && prevOi > 0) {
      const delta = oiNow - prevOi;
      if (delta < 0) {
        const keep = oiNow / prevOi;
        for (const l of alive) l.size *= keep;
      } else if (delta > 0) {
        const r = ratio ? asOf(ratio, closeT) : undefined;
        if (r && i >= startShow) withRatio++;
        const longShare = r?.longShare ?? 0.5;
        const entry = (k.high + k.low + k.close) / 3;
        for (const t of LEVERAGE_TIERS) {
          const sz = delta * t.weight;
          alive.push({
            price: entry * (1 - 1 / t.lev + MMR),
            side: "long",
            lev: t.lev,
            size: sz * longShare,
          });
          alive.push({
            price: entry * (1 + 1 / t.lev - MMR),
            side: "short",
            lev: t.lev,
            size: sz * (1 - longShare),
          });
        }
      }
    }
    // OI gap → we cannot attribute the change; reset the reference instead of guessing across the gap
    prevOi = oiNow;

    if (i >= startShow) {
      const col = new Float32Array(buckets);
      for (const l of alive) {
        const b = bucketOf(l.price);
        if (b >= 0 && b < buckets) col[b] += l.size;
      }
      grid.push(col);
    }
  });

  return {
    candles: shown,
    priceMin,
    priceMax,
    buckets,
    grid,
    current: alive,
    lastPrice,
    coverage: { candles: shown.length, withOi, withRatio, warmup: startShow },
  };
}

export interface MapRow {
  price: number;
  byLev: Record<number, number>;
  total: number;
  cumulative: number;
}

/** Live levels within ±span of price, binned — the "liquidation map" view. */
export function currentMap(
  est: LiqEstimate,
  bins = 80,
  spanPct = 0.12,
): MapRow[] {
  const lo = est.lastPrice * (1 - spanPct);
  const hi = est.lastPrice * (1 + spanPct);
  const step = (hi - lo) / bins;
  const rows: MapRow[] = Array.from({ length: bins }, (_, i) => ({
    price: lo + step * (i + 0.5),
    byLev: Object.fromEntries(LEVERAGE_TIERS.map((t) => [t.lev, 0])),
    total: 0,
    cumulative: 0,
  }));
  for (const l of est.current) {
    const b = Math.floor((l.price - lo) / step);
    if (b < 0 || b >= bins) continue;
    rows[b].byLev[l.lev] += l.size;
    rows[b].total += l.size;
  }
  const pivot = rows.findIndex((r) => r.price >= est.lastPrice);
  let acc = 0;
  for (let i = pivot - 1; i >= 0; i--)
    rows[i].cumulative = acc += rows[i].total;
  acc = 0;
  for (let i = Math.max(0, pivot); i < bins; i++)
    rows[i].cumulative = acc += rows[i].total;
  return rows;
}

export function largestCluster(
  est: LiqEstimate,
  side: "long" | "short",
  bucketPct = 0.0025,
) {
  const bucket = est.lastPrice * bucketPct;
  const m = new Map<number, number>();
  for (const l of est.current) {
    if (l.side !== side) continue;
    const k = Math.round(l.price / bucket);
    m.set(k, (m.get(k) ?? 0) + l.size);
  }
  let best: [number, number] | undefined;
  for (const e of m) if (!best || e[1] > best[1]) best = e;
  return best ? { price: best[0] * bucket, size: best[1] } : undefined;
}

/**
 * Price distance (%) of a typical one-standard-deviation move over each horizon, from the candles' own
 * realised volatility: σ(log return per candle) × √(candles in the horizon). Uses only past candles.
 * Returns undefined when there are too few candles to measure volatility.
 */
export function horizonBands(
  candles: Candle[],
  days: number[],
): number[] | undefined {
  if (candles.length < 30) return undefined;
  const step =
    (candles[candles.length - 1].time - candles[0].time) / (candles.length - 1);
  const r: number[] = [];
  for (let i = 1; i < candles.length; i++)
    r.push(Math.log(candles[i].close / candles[i - 1].close));
  const mean = r.reduce((a, x) => a + x, 0) / r.length;
  const sd = Math.sqrt(
    r.reduce((a, x) => a + (x - mean) ** 2, 0) / (r.length - 1),
  );
  return days.map(
    (d) => (Math.exp(sd * Math.sqrt((d * 86_400_000) / step)) - 1) * 100,
  );
}

export interface SideCluster {
  /** centre of the biggest bucket, as signed % from price (long clusters negative) */
  distPct: number;
  price: number;
  size: number;
}

/** Biggest estimated cluster on each side within maxPct of price, in buckets bucketPct wide, plus each side's total. */
export function sideClusters(est: LiqEstimate, maxPct = 15, bucketPct = 0.5) {
  const price = est.lastPrice;
  const side = (s: "long" | "short") => {
    const m = new Map<number, number>();
    let total = 0;
    for (const l of est.current) {
      if (l.side !== s || (s === "long" ? l.price >= price : l.price <= price))
        continue;
      const dist = (Math.abs(l.price - price) / price) * 100;
      if (dist > maxPct) continue;
      total += l.size;
      const k = Math.floor(dist / bucketPct);
      m.set(k, (m.get(k) ?? 0) + l.size);
    }
    let best: [number, number] | undefined;
    for (const e of m) if (!best || e[1] > best[1]) best = e;
    const sign = s === "long" ? -1 : 1;
    const cluster: SideCluster | undefined = best && {
      distPct: sign * (best[0] + 0.5) * bucketPct,
      price: price * (1 + (sign * (best[0] + 0.5) * bucketPct) / 100),
      size: best[1],
    };
    return { cluster, total };
  };
  return { long: side("long"), short: side("short") };
}

/**
 * OBSERVED: share of past windows in which price reached distPct (signed: − below, + above) within `horizon` candles
 * after a candle's close. A plain historical frequency over the given candles, not a forecast.
 */
export function touchRate(
  candles: Candle[],
  distPct: number,
  horizon: number,
): { rate: number; windows: number } | undefined {
  const windows = candles.length - horizon;
  if (windows < 24) return undefined;
  let hits = 0;
  for (let i = 0; i < windows; i++) {
    const target = candles[i].close * (1 + distPct / 100);
    for (let j = i + 1; j <= i + horizon; j++) {
      if (distPct >= 0 ? candles[j].high >= target : candles[j].low <= target) {
        hits++;
        break;
      }
    }
  }
  return { rate: hits / windows, windows };
}

/** Estimated long liquidations within pct% below `price` and short liquidations within pct% above it. */
export function liquidationsWithin(
  est: LiqEstimate,
  price: number,
  pcts: number[],
) {
  return pcts.map((pct) => {
    const lo = price * (1 - pct / 100);
    const hi = price * (1 + pct / 100);
    let longBelow = 0,
      shortAbove = 0;
    for (const l of est.current) {
      if (l.side === "long" && l.price < price && l.price >= lo)
        longBelow += l.size;
      if (l.side === "short" && l.price > price && l.price <= hi)
        shortAbove += l.size;
    }
    return { pct, longBelow, shortAbove };
  });
}
