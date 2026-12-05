import { z } from "zod";

/** Jupiter Perps markets (mint → symbol), from the perps API's own market enum. */
export const PERP_MARKETS: Record<string, string> = {
  So11111111111111111111111111111111111111112: "SOL",
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH",
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "BTC",
};

const num = z.coerce.number();
const tpsl = z.object({
  requestType: z.string(),
  triggerPrice: num.nullish(),
  triggerPriceUsd: z.string().nullish(),
  entirePosition: z.boolean().nullish(),
});
/** The API returns both human-readable fields (e.g. "entryPrice": "72.62") and raw 6-decimal ones; only human ones are read. */
const positionRow = z.object({
  positionPubkey: z.string(),
  marketMint: z.string(),
  side: z.enum(["long", "short"]),
  size: num,
  collateral: num,
  value: num,
  leverage: num,
  entryPrice: num,
  markPrice: num,
  liquidationPrice: num,
  pnlAfterFeesUsd: num,
  totalFeesUsd: num.optional(),
  createdTime: z.number(),
  tpslRequests: z.array(tpsl).default([]),
});
export const positionsResponse = z.object({ dataList: z.array(positionRow) });

export interface LivePosition {
  id: string;
  symbol: string;
  side: "long" | "short";
  sizeUsd: number;
  collateralUsd: number;
  /** collateral + P&L after fees: what closing now would return */
  valueUsd: number;
  leverage: number;
  entry: number;
  mark: number;
  liquidation: number;
  pnlUsd: number;
  openedAt: number;
  hasStopLoss: boolean;
  hasTakeProfit: boolean;
}

export function parsePositions(json: unknown): LivePosition[] {
  return positionsResponse.parse(json).dataList.map((p) => ({
    id: p.positionPubkey,
    symbol: PERP_MARKETS[p.marketMint] ?? p.marketMint.slice(0, 4),
    side: p.side,
    sizeUsd: p.size,
    collateralUsd: p.collateral,
    valueUsd: p.value,
    leverage: p.leverage,
    entry: p.entryPrice,
    mark: p.markPrice,
    liquidation: p.liquidationPrice,
    pnlUsd: p.pnlAfterFeesUsd,
    openedAt: p.createdTime * 1000,
    hasStopLoss: p.tpslRequests.some((r) => r.requestType === "sl"),
    hasTakeProfit: p.tpslRequests.some((r) => r.requestType === "tp"),
  }));
}

export const balancesResponse = z.record(
  z.string(),
  z.object({ uiAmount: num }),
);
const priceItem = z.object({
  usdPrice: z.number().positive(),
  liquidity: z.number().optional(),
});
export type TokenPrice = z.infer<typeof priceItem> | null;
/** One unusable entry (e.g. no price for a token) makes that token unpriced instead of failing the whole response. */
export const pricesResponse = z
  .record(z.string(), z.unknown())
  .transform((r): Record<string, TokenPrice> =>
    Object.fromEntries(
      Object.entries(r).map(([k, v]) => {
        const p = priceItem.safeParse(v);
        return [k, p.success ? p.data : null];
      }),
    ),
  );

/** Native SOL is keyed "SOL" in the balances API and priced under the wrapped-SOL mint. */
export const SOL_MINT = "So11111111111111111111111111111111111111112";
/** Tokens with less on-chain liquidity than this aren't counted: their "price" can't be realised (spam/airdrops). */
export const MIN_LIQUIDITY_USD = 50_000;

export interface WalletValue {
  totalUsd: number;
  holdings: { mint: string; amount: number; usd: number }[];
  /** tokens held but not counted (no price or too illiquid) */
  uncounted: number;
}

export function valueWallet(
  balances: z.infer<typeof balancesResponse>,
  prices: z.infer<typeof pricesResponse>,
): WalletValue {
  const holdings: WalletValue["holdings"] = [];
  let uncounted = 0;
  for (const [key, b] of Object.entries(balances)) {
    if (!b.uiAmount) continue;
    const mint = key === "SOL" ? SOL_MINT : key;
    const p = prices[mint];
    if (!p || (p.liquidity ?? 0) < MIN_LIQUIDITY_USD) {
      uncounted++;
      continue;
    }
    holdings.push({ mint, amount: b.uiAmount, usd: b.uiAmount * p.usdPrice });
  }
  holdings.sort((a, b) => b.usd - a.usd);
  return {
    totalUsd: holdings.reduce((a, h) => a + h.usd, 0),
    holdings,
    uncounted,
  };
}

/** Rough check that a string is a Solana public key (base58, 32–44 chars). */
export const isSolanaAddress = (s: string) =>
  /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim());
