import { z } from "zod";
import { FUTURES_REST, fetchKlines } from "./binance";
import {
  estimateLiquidations,
  type LiqEstimate,
} from "@/core/market/liquidation";

/** Binance serves at most 500 OI-history points and only the last 30 days, which bounds every range below. */
export const RANGES = {
  "24h": { interval: "5m", show: 288, ms: 5 * 60e3 },
  "3d": { interval: "15m", show: 288, ms: 15 * 60e3 },
  "7d": { interval: "30m", show: 336, ms: 30 * 60e3 },
  "14d": { interval: "1h", show: 336, ms: 60 * 60e3 },
} as const;
export type RangeKey = keyof typeof RANGES;

const oiRow = z.object({
  timestamp: z.number(),
  sumOpenInterestValue: z.coerce.number(),
});
const ratioRow = z.object({
  timestamp: z.number(),
  longAccount: z.coerce.number(),
});

async function getJson<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${new URL(url).pathname} → HTTP ${res.status}`);
  return schema.parse(await res.json());
}

export interface LiqFetchResult {
  estimate: LiqEstimate;
  ratioError?: string;
  fetchedAt: number;
}

export async function fetchLiquidationEstimate(
  symbol: string,
  range: RangeKey,
): Promise<LiqFetchResult> {
  const r = RANGES[range];
  const s = encodeURIComponent(symbol);
  // OI is required — its failure fails the whole estimate. The ratio is optional and its absence is reported.
  const [klines, oi, ratio] = await Promise.all([
    fetchKlines(symbol, r.interval, 500, true),
    getJson(
      `${FUTURES_REST}/futures/data/openInterestHist?symbol=${s}&period=${r.interval}&limit=500`,
      z.array(oiRow),
    ),
    getJson(
      `${FUTURES_REST}/futures/data/globalLongShortAccountRatio?symbol=${s}&period=${r.interval}&limit=500`,
      z.array(ratioRow),
    ).then(
      (v) => ({ ok: true as const, v }),
      (e: Error) => ({ ok: false as const, e }),
    ),
  ]);
  const estimate = estimateLiquidations({
    candles: klines,
    intervalMs: r.ms,
    oi: oi.map((o) => ({
      timestamp: o.timestamp,
      value: o.sumOpenInterestValue,
    })),
    ratio: ratio.ok
      ? ratio.v.map((x) => ({
          timestamp: x.timestamp,
          longShare: x.longAccount,
        }))
      : undefined,
    show: r.show,
  });
  return {
    estimate,
    ratioError: ratio.ok ? undefined : ratio.e.message,
    fetchedAt: Date.now(),
  };
}
