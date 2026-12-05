import { z } from "zod";
import { fetchJson } from "@/lib/fetch-json";

const coin = z.object({
  id: z.string(),
  symbol: z.string(),
  name: z.string(),
  image: z.string().nullish(),
  current_price: z.number().nullish(),
  market_cap: z.number().nullish(),
  market_cap_rank: z.number().nullish(),
  total_volume: z.number().nullish(),
  price_change_percentage_24h_in_currency: z.number().nullish(),
  price_change_percentage_7d_in_currency: z.number().nullish(),
  sparkline_in_7d: z.object({ price: z.array(z.number()) }).nullish(),
});

export interface Coin {
  id: string;
  symbol: string;
  name: string;
  image?: string;
  price?: number;
  marketCap?: number;
  rank?: number;
  volume?: number;
  change24h?: number;
  change7d?: number;
  spark: number[];
}

/** Stablecoins and wrapped/staked copies of other coins: they'd crowd the list without adding information. */
const SKIP = new Set([
  "usdt",
  "usdc",
  "dai",
  "usde",
  "usds",
  "fdusd",
  "pyusd",
  "tusd",
  "usdd",
  "usd1",
  "rlusd",
  "usdtb",
  "bsc-usd",
  "susde",
  "buidl",
  "usyc",
  "usdf",
  "usdg",
  "usdx",
  "steth",
  "wsteth",
  "wbtc",
  "weth",
  "weeth",
  "cbbtc",
  "wbeth",
  "reth",
  "meth",
  "jitosol",
  "msol",
  "bnsol",
  "lbtc",
  "solvbtc",
  "wbnb",
  "clbtc",
  "rseth",
  "ezeth",
  "tbtc",
  "xaut",
  "paxg",
  "usdy",
  "ousg",
  "figr_heloc",
  "syrupusdc",
  "bfusd",
  "usd0",
  "gho",
  "frax",
  "usdo",
  "usdai",
]);

/** Top coins by market cap (CoinGecko, free, no key), stablecoins and wrapped tokens left out. */
export async function fetchTopCoins(n = 25): Promise<Coin[]> {
  const json = await fetchJson(
    "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=60&page=1&sparkline=true&price_change_percentage=24h,7d",
  );
  return z
    .array(coin)
    .parse(json)
    .filter((c) => !SKIP.has(c.symbol.toLowerCase()))
    .slice(0, n)
    .map((c) => ({
      id: c.id,
      symbol: c.symbol.toUpperCase(),
      name: c.name,
      image: c.image ?? undefined,
      price: c.current_price ?? undefined,
      marketCap: c.market_cap ?? undefined,
      rank: c.market_cap_rank ?? undefined,
      volume: c.total_volume ?? undefined,
      change24h: c.price_change_percentage_24h_in_currency ?? undefined,
      change7d: c.price_change_percentage_7d_in_currency ?? undefined,
      spark: c.sparkline_in_7d?.price ?? [],
    }));
}
