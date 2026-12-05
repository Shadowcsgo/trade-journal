/**
 * Decodes Solana transactions (RPC `getTransaction`, jsonParsed) into what they did to ONE wallet:
 * balance changes per asset, the programs used, a kind (swap / send / receive / perps / other) and, for simple
 * transfers, the counterparty. Everything comes from the transaction's own pre/post balances, nothing is guessed
 * from prices. Pure: no network.
 */

export const SOL = "SOL";

/** Well-known programs (mainnet ids). Unknown ones are shown by short address. */
export const PROGRAMS: Record<string, string> = {
  PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu: "Jupiter Perps",
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: "Jupiter swap",
  jupoNjAxXgZ4rjzxzPMP4oxduvQsQtZzyknqvzYNrNu: "Jupiter limit order",
  DCA265Vj8a9CEuX1eb1LWRnDT7uK6q1xMipnNyatn23M: "Jupiter DCA",
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": "Raydium",
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: "Raydium CLMM",
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: "Orca",
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: "Meteora",
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P": "Pump.fun",
  Stake11111111111111111111111111111111111111: "Stake",
  MarBmsSgKXdrN1egZf5sqe1TMai9K1rChYNDJgjq7aD: "Marinade",
  "11111111111111111111111111111111": "System",
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: "Token",
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: "Token-2022",
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: "Token account",
  MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr: "Memo",
};
const PLUMBING = new Set([
  "ComputeBudget111111111111111111111111111111",
  "11111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
  ,
  "Ed25519SigVerify111111111111111111111111111",
  "KeccakSecp256k11111111111111111111111111111",
  "Sysvar1nstructions1111111111111111111111111",
]);
export const shortAddr = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
export const programName = (id: string) => PROGRAMS[id] ?? shortAddr(id);

export type TxKind = "swap" | "send" | "receive" | "perps" | "other";

export interface WalletTx {
  signature: string;
  time?: number;
  ok: boolean;
  /** network fee in SOL, when this wallet paid it */
  fee: number;
  /** net change per asset ("SOL" or a mint), excluding the fee */
  changes: { asset: string; delta: number }[];
  /** non-plumbing programs, in order of appearance */
  programs: string[];
  kind: TxKind;
  counterparty?: string;
}

type Key = string | { pubkey: string };
interface TokenBal {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount: { uiAmountString?: string; uiAmount?: number | null };
}
export interface RpcTx {
  blockTime?: number | null;
  meta: {
    err: unknown;
    fee: number;
    preBalances: number[];
    postBalances: number[];
    preTokenBalances?: TokenBal[];
    postTokenBalances?: TokenBal[];
  } | null;
  transaction: {
    signatures: string[];
    message: { accountKeys: Key[]; instructions: { programId?: string }[] };
  };
}

const EPS_SOL = 1e-6;
const amt = (b: TokenBal) =>
  Number(b.uiTokenAmount.uiAmountString ?? b.uiTokenAmount.uiAmount ?? 0);

export function decodeTx(tx: RpcTx, wallet: string): WalletTx {
  const keys = tx.transaction.message.accountKeys.map((k) =>
    typeof k === "string" ? k : k.pubkey,
  );
  const m = tx.meta;
  const signature = tx.transaction.signatures[0];
  const base = {
    signature,
    time: tx.blockTime ? tx.blockTime * 1000 : undefined,
    ok: !m?.err,
  };
  const programs = [
    ...new Set(
      tx.transaction.message.instructions
        .map((i) => i.programId)
        .filter((p): p is string => !!p && !PLUMBING.has(p)),
    ),
  ];
  if (!m) return { ...base, fee: 0, changes: [], programs, kind: "other" };

  const idx = keys.indexOf(wallet);
  const paidFee = idx === 0;
  const fee = paidFee ? m.fee / 1e9 : 0;
  const changes = new Map<string, number>();
  if (idx >= 0) {
    // add the fee back so the change is what moved, not what the network charged
    const sol =
      (m.postBalances[idx] - m.preBalances[idx] + (paidFee ? m.fee : 0)) / 1e9;
    if (Math.abs(sol) > EPS_SOL) changes.set(SOL, sol);
  }
  // token balances owned by the wallet, netted per mint
  const tokenDelta = new Map<string, number>();
  const other = new Map<string, { owner: string; delta: number }[]>();
  const pre = new Map(
    (m.preTokenBalances ?? []).map((b) => [b.accountIndex, b]),
  );
  const post = new Map(
    (m.postTokenBalances ?? []).map((b) => [b.accountIndex, b]),
  );
  for (const i of new Set([...pre.keys(), ...post.keys()])) {
    const a = pre.get(i),
      b = post.get(i);
    const mint = (b ?? a)!.mint;
    const owner = (b ?? a)!.owner;
    const d = (b ? amt(b) : 0) - (a ? amt(a) : 0);
    if (!d) continue;
    if (owner === wallet) tokenDelta.set(mint, (tokenDelta.get(mint) ?? 0) + d);
    else if (owner)
      other.set(mint, [...(other.get(mint) ?? []), { owner, delta: d }]);
  }
  for (const [mint, d] of tokenDelta)
    if (Math.abs(d) > 1e-12) changes.set(mint, d);

  const list = [...changes].map(([asset, delta]) => ({ asset, delta }));
  const ups = list.filter((c) => c.delta > 0).length,
    downs = list.filter((c) => c.delta < 0).length;
  const kind: TxKind = programs.includes(
    "PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu",
  )
    ? "perps"
    : ups && downs
      ? "swap"
      : downs
        ? "send"
        : ups
          ? "receive"
          : "other";

  // counterparty for simple transfers: the account whose change mirrors ours
  let counterparty: string | undefined;
  if ((kind === "send" || kind === "receive") && list.length === 1) {
    const c = list[0];
    if (c.asset === SOL) {
      let best = 0;
      keys.forEach((k, i) => {
        if (i === idx) return;
        const d = (m.postBalances[i] - m.preBalances[i]) / 1e9;
        if (Math.sign(d) === -Math.sign(c.delta) && Math.abs(d) > best) {
          best = Math.abs(d);
          counterparty = k;
        }
      });
    } else {
      const o = (other.get(c.asset) ?? [])
        .filter((x) => Math.sign(x.delta) === -Math.sign(c.delta))
        .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0];
      counterparty = o?.owner;
    }
  }
  return { ...base, fee, changes: list, programs, kind, counterparty };
}

export interface ActivitySummary {
  count: number;
  failed: number;
  from?: number;
  to?: number;
  feesSol: number;
  byKind: Record<TxKind, number>;
  /** net change per asset over the window */
  flows: { asset: string; net: number; inflow: number; outflow: number }[];
  counterparties: { address: string; count: number }[];
  programs: { id: string; count: number }[];
}

export function summarize(txs: WalletTx[]): ActivitySummary {
  const byKind: Record<TxKind, number> = {
    swap: 0,
    send: 0,
    receive: 0,
    perps: 0,
    other: 0,
  };
  const flows = new Map<
    string,
    { net: number; inflow: number; outflow: number }
  >();
  const cps = new Map<string, number>();
  const progs = new Map<string, number>();
  let feesSol = 0,
    failed = 0;
  for (const t of txs) {
    feesSol += t.fee;
    if (!t.ok) {
      failed++;
      continue;
    }
    byKind[t.kind]++;
    for (const c of t.changes) {
      const f = flows.get(c.asset) ?? { net: 0, inflow: 0, outflow: 0 };
      f.net += c.delta;
      if (c.delta > 0) f.inflow += c.delta;
      else f.outflow -= c.delta;
      flows.set(c.asset, f);
    }
    if (t.counterparty)
      cps.set(t.counterparty, (cps.get(t.counterparty) ?? 0) + 1);
    for (const p of t.programs) progs.set(p, (progs.get(p) ?? 0) + 1);
  }
  const times = txs
    .map((t) => t.time)
    .filter((x): x is number => x !== undefined);
  return {
    count: txs.length,
    failed,
    from: times.length ? Math.min(...times) : undefined,
    to: times.length ? Math.max(...times) : undefined,
    feesSol,
    byKind,
    flows: [...flows].map(([asset, f]) => ({ asset, ...f })),
    counterparties: [...cps]
      .map(([address, count]) => ({ address, count }))
      .sort((a, b) => b.count - a.count),
    programs: [...progs]
      .map(([id, count]) => ({ id, count }))
      .sort((a, b) => b.count - a.count),
  };
}
