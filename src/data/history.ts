/**
 * Multi-year Binance USDⓈ-M history for the squeeze model. Paginates until the present; drops the current,
 * unfinished daily candle so the model only ever sees completed days. Any failed request fails the load —
 * there is no fallback or synthetic fill.
 */
import { z } from "zod";
import { FUTURES_REST } from "./binance";
import type {
  DailyBar,
  FundingPoint,
  PremiumBar,
} from "@/core/squeeze/dataset";

const DAY = 86_400_000;
const START = Date.UTC(2019, 8, 1);
const num = z.coerce.number();
const klineRow = z
  .tuple([z.number(), num, num, num, num, num, z.number()])
  .rest(z.unknown());
const fundingRow = z.object({ fundingTime: z.number(), fundingRate: num });

async function get<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${new URL(url).pathname} → HTTP ${res.status}`);
  return schema.parse(await res.json());
}

async function paginateKlines(path: string, symbol: string, now: number) {
  const out: z.infer<typeof klineRow>[] = [];
  let start = START;
  for (let guard = 0; guard < 20; guard++) {
    const rows = await get(
      `${FUTURES_REST}${path}?symbol=${encodeURIComponent(symbol)}&interval=1d&startTime=${start}&limit=1500`,
      z.array(klineRow),
    );
    out.push(...rows);
    if (rows.length < 1500) break;
    start = rows[rows.length - 1][0] + DAY;
  }
  return out.filter((r) => r[6] < now); // completed days only
}

export async function fetchDailyHistory(symbol: string, now = Date.now()) {
  const s = encodeURIComponent(symbol);
  const [k, p] = await Promise.all([
    paginateKlines("/fapi/v1/klines", symbol, now),
    paginateKlines("/fapi/v1/premiumIndexKlines", symbol, now),
  ]);
  const bars: DailyBar[] = k.map((r) => ({
    openTime: r[0],
    open: r[1],
    high: r[2],
    low: r[3],
    close: r[4],
    closeTime: r[6],
  }));
  const premium: PremiumBar[] = p.map((r) => ({ openTime: r[0], close: r[4] }));

  const funding: FundingPoint[] = [];
  let start = START;
  for (let guard = 0; guard < 40; guard++) {
    const rows = await get(
      `${FUTURES_REST}/fapi/v1/fundingRate?symbol=${s}&startTime=${start}&limit=1000`,
      z.array(fundingRow),
    );
    funding.push(
      ...rows
        .filter((r) => r.fundingTime < now)
        .map((r) => ({ time: r.fundingTime, rate: r.fundingRate })),
    );
    if (rows.length < 1000) break;
    start = rows[rows.length - 1].fundingTime + 1;
  }
  return { bars, funding, premium, fetchedAt: now };
}

/* ── 30-day context series (observed, displayed only — too short to backtest) ── */

const oiRow = z.object({ timestamp: z.number(), sumOpenInterestValue: num });
const ratioRow = z.object({ timestamp: z.number(), longShortRatio: num });
const takerRow = z.object({ timestamp: z.number(), buySellRatio: num });

export interface ContextSeries {
  name: string;
  unit: "usd" | "ratio";
  values: { t: number; v: number }[];
  error?: string;
}

export async function fetchContext(symbol: string): Promise<ContextSeries[]> {
  const s = encodeURIComponent(symbol);
  const q = `symbol=${s}&period=4h&limit=180`;
  const wrap = async (
    name: string,
    unit: ContextSeries["unit"],
    p: Promise<{ t: number; v: number }[]>,
  ): Promise<ContextSeries> => {
    try {
      return { name, unit, values: (await p).sort((a, b) => a.t - b.t) };
    } catch (e) {
      return { name, unit, values: [], error: (e as Error).message };
    }
  };
  return Promise.all([
    wrap(
      "Open interest (USD)",
      "usd",
      get(
        `${FUTURES_REST}/futures/data/openInterestHist?${q}`,
        z.array(oiRow),
      ).then((r) =>
        r.map((x) => ({ t: x.timestamp, v: x.sumOpenInterestValue })),
      ),
    ),
    wrap(
      "Long/short accounts (all)",
      "ratio",
      get(
        `${FUTURES_REST}/futures/data/globalLongShortAccountRatio?${q}`,
        z.array(ratioRow),
      ).then((r) => r.map((x) => ({ t: x.timestamp, v: x.longShortRatio }))),
    ),
    wrap(
      "Long/short positions (top traders)",
      "ratio",
      get(
        `${FUTURES_REST}/futures/data/topLongShortPositionRatio?${q}`,
        z.array(ratioRow),
      ).then((r) => r.map((x) => ({ t: x.timestamp, v: x.longShortRatio }))),
    ),
    wrap(
      "Taker buy/sell volume",
      "ratio",
      get(
        `${FUTURES_REST}/futures/data/takerlongshortRatio?${q}`,
        z.array(takerRow),
      ).then((r) => r.map((x) => ({ t: x.timestamp, v: x.buySellRatio }))),
    ),
  ]);
}
