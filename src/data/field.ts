import { fetchLiquidationEstimate } from "./liquidation";
import { mapLimit, topPerps } from "./universe";
import {
  horizonBands,
  sideClusters,
  touchRate,
  type SideCluster,
} from "@/core/market/liquidation";

/** Same gate as the liquidation map and squeeze page. */
const MIN_COVERAGE = 0.9;
/** "14d" estimates use 1-hour candles, so 24 candles = 24 hours. */
const HORIZON_CANDLES = 24;

export interface FieldSide {
  cluster?: SideCluster;
  total: number;
  /** share of past 24h windows (last 14 days) in which price reached the cluster */
  touch24h?: number;
}

export interface FieldCoin {
  symbol: string;
  price: number;
  priceChangePct: number;
  /** clusters are searched within ±this %: the coin's typical (1σ) 3-day move, kept between 2% and 15% */
  rangePct: number;
  long: FieldSide;
  short: FieldSide;
}

export async function fetchField(
  n: number,
  onProgress?: (done: number, total: number) => void,
) {
  const perps = await topPerps(n);
  let done = 0;
  const res = await mapLimit(perps, 4, async (p) => {
    const r = await fetchLiquidationEstimate(p.symbol, "14d");
    onProgress?.(++done, perps.length);
    return r;
  });
  const coins: FieldCoin[] = [];
  const skipped: string[] = [];
  perps.forEach((p, i) => {
    const r = res[i];
    if (!r.ok) {
      skipped.push(p.symbol);
      return;
    }
    const est = r.v.estimate;
    if (est.coverage.withOi / est.coverage.candles < MIN_COVERAGE) {
      skipped.push(p.symbol);
      return;
    }
    const range = Math.min(
      15,
      Math.max(2, horizonBands(est.candles, [3])?.[0] ?? 10),
    );
    const c = sideClusters(est, range, range / 20);
    const side = (s: { cluster?: SideCluster; total: number }): FieldSide => ({
      ...s,
      touch24h: s.cluster
        ? touchRate(est.candles, s.cluster.distPct, HORIZON_CANDLES)?.rate
        : undefined,
    });
    coins.push({
      symbol: p.symbol,
      price: est.lastPrice,
      priceChangePct: p.priceChangePct,
      rangePct: range,
      long: side(c.long),
      short: side(c.short),
    });
  });
  return { coins, skipped, fetchedAt: Date.now() };
}
