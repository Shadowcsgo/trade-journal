import {
  balancesResponse,
  parsePositions,
  pricesResponse,
  SOL_MINT,
  type TokenPrice,
  valueWallet,
  type LivePosition,
  type WalletValue,
} from "@/core/live/jupiter";

import { fetchJson, fetchJsonShared } from "@/lib/fetch-json";

const PERPS = "https://perps-api.jup.ag/v1";
const LITE = "https://lite-api.jup.ag";
/** Prices are reused for this long, so polling doesn't hit Jupiter's rate limit. */
const PRICE_TTL_MS = 120_000;
/** At most this many tokens are priced (two requests); the rest count as "not counted". */
const MAX_PRICED = 100;
const STABLES = new Set([
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

const get = (url: string) => fetchJson(url);

type Price = TokenPrice;
const priceCache = new Map<string, { p: Price; at: number }>();

async function getPrices(mints: string[]): Promise<Record<string, Price>> {
  const now = Date.now();
  const missing = mints.filter((m) => {
    const c = priceCache.get(m);
    return !c || now - c.at > PRICE_TTL_MS;
  });
  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50);
    const got = pricesResponse.parse(
      await get(`${LITE}/price/v3?ids=${batch.join(",")}`),
    );
    for (const m of batch) priceCache.set(m, { p: got[m] ?? null, at: now });
  }
  return Object.fromEntries(
    mints.map((m) => [m, priceCache.get(m)?.p ?? null]),
  );
}

export interface LiveAccount {
  positions: LivePosition[];
  /** undefined when balances or prices couldn't be loaded (see walletError) */
  wallet?: WalletValue;
  walletError?: string;
  /** wallet tokens + what open positions would return if closed now; undefined without a wallet value */
  equityUsd?: number;
  fetchedAt: number;
}

/** Read-only: public wallet address only, no keys. Sources: Jupiter Perps API, Jupiter balances + price APIs. */
export async function fetchLiveAccount(address: string): Promise<LiveAccount> {
  const a = encodeURIComponent(address.trim());
  // positions are required; the wallet value is best-effort and its failure is reported, not hidden
  const [pos, wallet] = await Promise.all([
    get(`${PERPS}/positions?walletAddress=${a}`),
    (async () => {
      try {
        const balances = balancesResponse.parse(
          await fetchJsonShared(`${LITE}/ultra/v1/balances/${a}`),
        );
        const mints = Object.entries(balances)
          .filter(([, b]) => b.uiAmount > 0)
          .map(([k]) => (k === "SOL" ? SOL_MINT : k))
          .sort(
            (x, y) =>
              Number(y === SOL_MINT || STABLES.has(y)) -
              Number(x === SOL_MINT || STABLES.has(x)),
          )
          .slice(0, MAX_PRICED);
        return {
          ok: true as const,
          v: valueWallet(balances, await getPrices(mints)),
        };
      } catch (e) {
        return { ok: false as const, e: (e as Error).message };
      }
    })(),
  ]);
  const positions = parsePositions(pos);
  const inPositions = positions.reduce((s, p) => s + p.valueUsd, 0);
  return wallet.ok
    ? {
        positions,
        wallet: wallet.v,
        equityUsd: wallet.v.totalUsd + inPositions,
        fetchedAt: Date.now(),
      }
    : { positions, walletError: wallet.e, fetchedAt: Date.now() };
}

/** Open perp positions only (one light request; no balances or prices). */
export async function fetchPositions(address: string): Promise<LivePosition[]> {
  return parsePositions(
    await get(
      `${PERPS}/positions?walletAddress=${encodeURIComponent(address.trim())}`,
    ),
  );
}
