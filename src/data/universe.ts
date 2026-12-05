import { z } from "zod";
import { FUTURES_REST } from "./binance";

const info = z.object({
  symbols: z.array(
    z.object({
      symbol: z.string(),
      contractType: z.string(),
      quoteAsset: z.string(),
      status: z.string(),
      underlyingType: z.string().optional(),
    }),
  ),
});
const ticker = z.array(
  z.object({
    symbol: z.string(),
    quoteVolume: z.coerce.number(),
    priceChangePercent: z.coerce.number(),
    lastPrice: z.coerce.number(),
  }),
);

export interface PerpTicker {
  symbol: string;
  quoteVolume: number;
  priceChangePct: number;
  lastPrice: number;
}

export async function getJson<T>(
  url: string,
  schema: z.ZodType<T>,
): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${new URL(url).pathname} → HTTP ${res.status}`);
  return schema.parse(await res.json());
}

/** The n most-traded Binance USDⓈ-M perpetuals on single coins (index and pre-market contracts excluded). */
export async function topPerps(n: number): Promise<PerpTicker[]> {
  const [ex, t] = await Promise.all([
    getJson(`${FUTURES_REST}/fapi/v1/exchangeInfo`, info),
    getJson(`${FUTURES_REST}/fapi/v1/ticker/24hr`, ticker),
  ]);
  const ok = new Set(
    ex.symbols
      .filter(
        (s) =>
          s.contractType === "PERPETUAL" &&
          s.quoteAsset === "USDT" &&
          s.status === "TRADING" &&
          (s.underlyingType ?? "COIN") === "COIN",
      )
      .map((s) => s.symbol),
  );
  return t
    .filter((x) => ok.has(x.symbol))
    .sort((a, b) => b.quoteVolume - a.quoteVolume)
    .slice(0, n)
    .map((x) => ({
      symbol: x.symbol,
      quoteVolume: x.quoteVolume,
      priceChangePct: x.priceChangePercent,
      lastPrice: x.lastPrice,
    }));
}

/** Runs fn over items with at most `limit` in flight; failures are returned, not thrown. */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (x: T) => Promise<R>,
): Promise<({ ok: true; v: R } | { ok: false; e: Error })[]> {
  const out: ({ ok: true; v: R } | { ok: false; e: Error })[] = new Array(
    items.length,
  );
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]).then(
          (v) => ({ ok: true as const, v }),
          (e: Error) => ({ ok: false as const, e }),
        );
      }
    }),
  );
  return out;
}
