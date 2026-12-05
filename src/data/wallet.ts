import { z } from "zod";
import { balancesResponse, SOL_MINT } from "@/core/live/jupiter";
import { parseTokenInfos, type TokenInfo } from "@/core/wallet/tokens";
import { decodeTx, type RpcTx, type WalletTx } from "@/core/wallet/activity";
import { apiTradeSchema, type ApiTrade } from "@/core/wallet/perp-sync";
import { mapLimit } from "./universe";
import { fetchJson, fetchJsonShared } from "@/lib/fetch-json";

/** Per RPC URL: does it accept batched getTransaction calls? Learned on first use. */
const batchOk = new Map<string, boolean>();

/** Free, keyless and browser-friendly. A custom RPC (e.g. your own Helius URL) can be set in Settings. */
export const DEFAULT_RPC = "https://solana-rpc.publicnode.com";
const LITE = "https://lite-api.jup.ag";
const PERPS = "https://perps-api.jup.ag/v1";

const getJson = (url: string) => fetchJson(url);

class RpcError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function rpcBatch<T>(
  rpc: string,
  calls: { method: string; params: unknown[] }[],
): Promise<(T | undefined)[]> {
  if (!calls.length) return [];
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(
      calls.map((c, i) => ({ jsonrpc: "2.0", id: i, ...c })),
    ),
  });
  if (!res.ok) {
    // RPCs explain refusals in the body (batch limits, auth, throttling): pass that on
    const detail = await res
      .json()
      .then((j: { error?: { message?: string } }) => j?.error?.message)
      .catch(() => undefined);
    throw new RpcError(
      `RPC → HTTP ${res.status}${res.status === 429 ? " (rate limited)" : ""}${detail ? `: ${detail.slice(0, 140)}` : ""}`,
      res.status,
    );
  }
  const out = (await res.json()) as
    | { id: number; result?: T; error?: { message: string } }[]
    | { error?: { message: string } };
  if (!Array.isArray(out))
    throw new Error(`RPC: ${out.error?.message ?? "unexpected response"}`);
  const byId = new Map(out.map((r) => [r.id, r]));
  const firstErr = out.find((r) => r.error)?.error?.message;
  if (firstErr && out.every((r) => r.error))
    throw new Error(`RPC: ${firstErr}`);
  return calls.map((_, i) => byId.get(i)?.result);
}

/** Token balances (native SOL keyed by the wrapped-SOL mint). */
export async function fetchBalances(
  address: string,
): Promise<Record<string, number>> {
  const b = balancesResponse.parse(
    await fetchJsonShared(
      `${LITE}/ultra/v1/balances/${encodeURIComponent(address)}`,
    ),
  );
  return Object.fromEntries(
    Object.entries(b).map(([k, v]) => [k === "SOL" ? SOL_MINT : k, v.uiAmount]),
  );
}

const infoCache = new Map<string, { info?: TokenInfo; at: number }>();
const INFO_TTL = 120_000;

/** Jupiter token data (price, liquidity, holders, audit) for up to a few hundred mints, cached for 2 minutes. */
export async function fetchTokenInfos(
  mints: string[],
): Promise<Map<string, TokenInfo>> {
  const now = Date.now();
  const missing = mints.filter((m) => {
    const c = infoCache.get(m);
    return !c || now - c.at > INFO_TTL;
  });
  for (let i = 0; i < missing.length; i += 100) {
    const batch = missing.slice(i, i + 100);
    const got = parseTokenInfos(
      await getJson(`${LITE}/tokens/v2/search?query=${batch.join(",")}`),
    );
    const byId = new Map(got.map((t) => [t.id, t]));
    for (const m of batch) infoCache.set(m, { info: byId.get(m), at: now });
  }
  return new Map(
    mints.flatMap((m) =>
      infoCache.get(m)?.info ? [[m, infoCache.get(m)!.info!] as const] : [],
    ),
  );
}

const sigRow = z.object({ signature: z.string() });

/** The wallet's most recent transactions (newest first), decoded. `before` pages further back. */
export async function fetchActivity(
  address: string,
  rpc = DEFAULT_RPC,
  limit = 25,
  before?: string,
): Promise<{ txs: WalletTx[]; last?: string; more: boolean; missing: number }> {
  const [sigs] = await rpcBatch<unknown[]>(rpc, [
    {
      method: "getSignaturesForAddress",
      params: [address, { limit, ...(before ? { before } : {}) }],
    },
  ]);
  const list = z.array(sigRow).parse(sigs ?? []);
  const call = (sig: string) => ({
    method: "getTransaction",
    params: [
      sig,
      { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 },
    ],
  });
  const got: (RpcTx | undefined)[] = [];
  let batched = batchOk.get(rpc) ?? true;
  for (let i = 0; i < list.length && batched; i += 10) {
    try {
      got.push(
        ...(await rpcBatch<RpcTx>(
          rpc,
          list.slice(i, i + 10).map((x) => call(x.signature)),
        )),
      );
    } catch (e) {
      // free endpoints often allow one getTransaction per request: remember that and go one by one
      if (!(e instanceof RpcError) || e.status !== 400) throw e;
      batched = false;
      batchOk.set(rpc, false);
      got.length = 0;
    }
  }
  if (!batched) {
    // retry a throttled lookup a couple of times with a growing pause
    const one = async (sig: string, tries = 3): Promise<RpcTx | undefined> => {
      try {
        return (await rpcBatch<RpcTx>(rpc, [call(sig)]))[0];
      } catch (e) {
        if (tries > 1 && e instanceof RpcError && e.status === 429) {
          await new Promise((r) => setTimeout(r, 900 * (4 - tries)));
          return one(sig, tries - 1);
        }
        throw e;
      }
    };
    const singles = await mapLimit(list, 2, (x) => one(x.signature));
    const failed = singles.filter((r) => !r.ok);
    if (failed.length === singles.length && failed[0] && !failed[0].ok)
      throw failed[0].e;
    got.push(...singles.map((r) => (r.ok ? r.v : undefined)));
  }
  const txs = got.flatMap((r) => (r ? [decodeTx(r, address)] : []));
  return {
    txs,
    last: list[list.length - 1]?.signature,
    more: list.length === limit,
    /** signatures whose transaction couldn't be fetched (throttled or not found) */
    missing: list.length - txs.length,
  };
}

/** Full Jupiter Perps trade history for a wallet, oldest pages included (capped). */
export async function fetchPerpTrades(
  address: string,
  cap = 5000,
): Promise<{ trades: ApiTrade[]; total: number }> {
  const page = z.object({ dataList: z.array(z.unknown()), count: z.number() });
  const trades: ApiTrade[] = [];
  let total = 0;
  for (let start = 0; start < cap; start += 100) {
    const p = page.parse(
      await getJson(
        `${PERPS}/trades?walletAddress=${encodeURIComponent(address)}&start=${start}&end=${start + 100}`,
      ),
    );
    total = p.count;
    for (const row of p.dataList) {
      const r = apiTradeSchema.safeParse(row);
      if (r.success) trades.push(r.data);
    }
    if (start + 100 >= p.count || !p.dataList.length) break;
  }
  return { trades, total };
}
