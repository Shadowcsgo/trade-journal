/**
 * Spot holdings and token risk from Jupiter's public token data (lite-api.jup.ag/tokens/v2).
 * Risk flags are rule-of-thumb checks on OBSERVED on-chain facts (authorities, holder concentration, liquidity,
 * age); they are not a verdict on a token. Pure: no network.
 */
import { z } from "zod";

const num = z.number();
export const tokenInfoSchema = z
  .object({
    id: z.string(),
    name: z.string().default(""),
    symbol: z.string().default("?"),
    icon: z.string().nullish(),
    decimals: z.number().optional(),
    usdPrice: num.nullish(),
    liquidity: num.nullish(),
    mcap: num.nullish(),
    holderCount: num.nullish(),
    isVerified: z.boolean().nullish(),
    organicScore: num.nullish(),
    organicScoreLabel: z.string().nullish(),
    tags: z.array(z.string()).nullish(),
    audit: z
      .object({
        mintAuthorityDisabled: z.boolean().nullish(),
        freezeAuthorityDisabled: z.boolean().nullish(),
        topHoldersPercentage: num.nullish(),
        devBalancePercentage: num.nullish(),
      })
      .partial()
      .nullish(),
    stats24h: z.object({ priceChange: num.nullish() }).partial().nullish(),
    firstPool: z
      .object({ createdAt: z.string().nullish() })
      .partial()
      .nullish(),
  })
  .passthrough();
export type TokenInfo = z.infer<typeof tokenInfoSchema>;

/** Lenient list parse: one malformed token entry is dropped, not the whole response. */
export function parseTokenInfos(json: unknown): TokenInfo[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((x) => {
    const r = tokenInfoSchema.safeParse(x);
    return r.success ? [r.data] : [];
  });
}

export type RiskLevel = "low" | "medium" | "high" | "unknown";
export interface RiskFlag {
  level: "high" | "medium" | "info";
  text: string;
}

const DAY = 86_400_000;

export function tokenRisk(
  t: TokenInfo | undefined,
  now = Date.now(),
): { level: RiskLevel; flags: RiskFlag[] } {
  if (!t)
    return {
      level: "unknown",
      flags: [{ level: "info", text: "No token data from Jupiter" }],
    };
  const flags: RiskFlag[] = [];
  // a famous ticker on a different mint is the classic scam airdrop
  const real = Object.entries(KNOWN_TOKENS).find(
    ([, sym]) => sym === t.symbol.toUpperCase(),
  )?.[0];
  if (real && real !== t.id)
    flags.push({
      level: "high",
      text: `Uses the name ${t.symbol} but is not the real ${t.symbol} token (likely a scam airdrop: don't interact)`,
    });
  const a = t.audit ?? {};
  if (a.mintAuthorityDisabled === false)
    flags.push({
      level: "high",
      text: "Mint authority is active: more tokens can be created",
    });
  if (a.freezeAuthorityDisabled === false)
    flags.push({
      level: "high",
      text: "Freeze authority is active: holders' tokens can be frozen",
    });
  const top = a.topHoldersPercentage;
  if (top != null && top > 50)
    flags.push({
      level: "high",
      text: `Top holders own ${top.toFixed(1)}% of supply`,
    });
  else if (top != null && top > 25)
    flags.push({
      level: "medium",
      text: `Top holders own ${top.toFixed(1)}% of supply`,
    });
  const dev = a.devBalancePercentage;
  if (dev != null && dev > 10)
    flags.push({
      level: "medium",
      text: `Developer wallet holds ${dev.toFixed(1)}%`,
    });
  const liq = t.liquidity;
  if (liq != null && liq < 50_000)
    flags.push({
      level: "high",
      text: `Very thin liquidity ($${Math.round(liq).toLocaleString()})`,
    });
  else if (liq != null && liq < 500_000)
    flags.push({
      level: "medium",
      text: `Thin liquidity ($${Math.round(liq).toLocaleString()})`,
    });
  if (t.organicScoreLabel === "low")
    flags.push({
      level: "medium",
      text: "Low organic score: trading looks largely inorganic",
    });
  const born = t.firstPool?.createdAt ? Date.parse(t.firstPool.createdAt) : NaN;
  if (Number.isFinite(born) && now - born < 7 * DAY)
    flags.push({ level: "medium", text: "First traded less than a week ago" });
  if (!t.isVerified)
    flags.push({ level: "info", text: "Not verified by Jupiter" });
  if (!t.audit) flags.push({ level: "info", text: "No audit data" });

  const highs = flags.filter((f) => f.level === "high").length;
  const meds = flags.filter((f) => f.level === "medium").length;
  return {
    level: highs ? "high" : meds || !t.isVerified ? "medium" : "low",
    flags,
  };
}

/** Below this on-chain liquidity a token's "price" can't be realised, so it isn't counted in the wallet's value. */
export const MIN_VALUED_LIQUIDITY = 50_000;

export interface Holding {
  mint: string;
  amount: number;
  info?: TokenInfo;
  price?: number;
  /** undefined when not priced or too illiquid to value */
  value?: number;
  change24h?: number;
  share?: number;
  risk: ReturnType<typeof tokenRisk>;
}

export function buildHoldings(
  balances: Record<string, number>,
  infos: Map<string, TokenInfo>,
  now = Date.now(),
): { rows: Holding[]; total: number } {
  const rows: Holding[] = Object.entries(balances)
    .filter(([, amt]) => amt > 0)
    .map(([mint, amount]) => {
      const info = infos.get(mint);
      const price = info?.usdPrice ?? undefined;
      const valued =
        price != null && (info?.liquidity ?? 0) >= MIN_VALUED_LIQUIDITY;
      return {
        mint,
        amount,
        info,
        price,
        value: valued ? amount * price : undefined,
        change24h: info?.stats24h?.priceChange ?? undefined,
        risk: tokenRisk(info, now),
      };
    });
  const total = rows.reduce((s, r) => s + (r.value ?? 0), 0);
  for (const r of rows)
    r.share = r.value != null && total ? r.value / total : undefined;
  rows.sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  return { rows, total };
}

/** Names for major mints, used when token data can't be fetched (e.g. rate limited). */
export const KNOWN_TOKENS: Record<string, string> = {
  So11111111111111111111111111111111111111112: "SOL",
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: "JUP",
  "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4": "JLP",
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "WBTC",
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "WETH",
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: "BONK",
};
