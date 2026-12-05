import { z } from "zod";
import { FUTURES_REST } from "./binance";
import { getJson, mapLimit, topPerps } from "./universe";
import { annualise, changeOver } from "@/core/market/crowding";

const premium = z.array(
  z.object({ symbol: z.string(), lastFundingRate: z.coerce.number() }),
);
const fundingInfo = z.array(
  z.object({ symbol: z.string(), fundingIntervalHours: z.number() }),
);
const oiHist = z.array(
  z.object({ timestamp: z.number(), sumOpenInterest: z.coerce.number() }),
);

export interface CrowdingPoint {
  symbol: string;
  fundingApr: number;
  intervalHours: number;
  oiChangePct: number;
  priceChangePct: number;
  quoteVolume: number;
}

export async function fetchCrowding(
  n: number,
): Promise<{ points: CrowdingPoint[]; failed: string[]; fetchedAt: number }> {
  const [perps, prem, fi] = await Promise.all([
    topPerps(n),
    getJson(`${FUTURES_REST}/fapi/v1/premiumIndex`, premium),
    getJson(`${FUTURES_REST}/fapi/v1/fundingInfo`, fundingInfo),
  ]);
  const rate = new Map(prem.map((p) => [p.symbol, p.lastFundingRate]));
  // fundingInfo lists only contracts with a non-default interval; the default is 8 hours
  const interval = new Map(fi.map((f) => [f.symbol, f.fundingIntervalHours]));
  const oi = await mapLimit(perps, 8, (p) =>
    getJson(
      `${FUTURES_REST}/futures/data/openInterestHist?symbol=${p.symbol}&period=1h&limit=25`,
      oiHist,
    ),
  );
  const points: CrowdingPoint[] = [];
  const failed: string[] = [];
  perps.forEach((p, i) => {
    const r = oi[i];
    const f = rate.get(p.symbol);
    const ch = r.ok
      ? changeOver(
          r.v.map((x) => ({
            timestamp: x.timestamp,
            value: x.sumOpenInterest,
          })),
          24 * 3600e3 - 60e3,
        )
      : undefined;
    if (f === undefined || ch === undefined) {
      failed.push(p.symbol);
      return;
    }
    const h = interval.get(p.symbol) ?? 8;
    points.push({
      symbol: p.symbol,
      fundingApr: annualise(f, h),
      intervalHours: h,
      oiChangePct: ch,
      priceChangePct: p.priceChangePct,
      quoteVolume: p.quoteVolume,
    });
  });
  return { points, failed, fetchedAt: Date.now() };
}
