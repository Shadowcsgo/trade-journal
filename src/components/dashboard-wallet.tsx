"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { RefreshCw, Wallet } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useHoldings } from "@/components/wallet/holdings";
import { DEFAULT_RPC, fetchActivity, fetchPerpTrades } from "@/data/wallet";
import { newTrades, tradesFromApi } from "@/core/wallet/perp-sync";
import {
  shortAddr,
  SOL,
  type TxKind,
  type WalletTx,
} from "@/core/wallet/activity";
import { KNOWN_TOKENS } from "@/core/wallet/tokens";
import { isSolanaAddress } from "@/core/live/jupiter";
import { db, newId, saveSettings } from "@/storage/db";
import { dateTime, num } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Paste-your-address box shown on the dashboard until a wallet is saved. */
export function ConnectWallet() {
  const [addr, setAddr] = useState("");
  const valid = isSolanaAddress(addr.trim());
  return (
    <Card className="mb-4">
      <CardContent className="flex flex-wrap items-center gap-3">
        <Wallet className="size-5 text-muted-foreground" />
        <span className="text-sm font-medium">Add your wallet</span>
        <form
          className="flex min-w-0 flex-1 gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!valid) return;
            await saveSettings({ walletAddress: addr.trim() });
            toast.success("Wallet saved");
          }}
        >
          <input
            value={addr}
            onChange={(e) => setAddr(e.target.value)}
            placeholder="Solana address (public, read-only)"
            className="h-8 min-w-0 flex-1 rounded-lg border bg-transparent px-3 text-sm outline-none focus:border-ring"
          />
          <Button type="submit" size="sm" disabled={!valid}>
            Save
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

/** Pulls the wallet's Jupiter Perps history and adds positions the journal doesn't have yet. */
export function useTradeSync(address: string | undefined) {
  const [busy, setBusy] = useState(false);
  async function sync() {
    if (!address || busy) return;
    setBusy(true);
    try {
      const { trades } = await fetchPerpTrades(address);
      const rebuilt = tradesFromApi(trades, newId);
      const fresh = newTrades(rebuilt.trades, await db.trades.toArray());
      if (fresh.length) await db.trades.bulkPut(fresh);
      toast.success(
        fresh.length
          ? `Added ${fresh.length} new trade${fresh.length === 1 ? "" : "s"} from your wallet`
          : "Journal is up to date with your wallet",
      );
    } catch (e) {
      toast.error(`Couldn't read trade history: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }
  return { sync, busy };
}

export function SyncButton({
  address,
  size = "sm",
  variant = "outline",
  label = "Sync from wallet",
}: {
  address: string;
  size?: "sm" | "default";
  variant?: "outline" | "default";
  label?: string;
}) {
  const { sync, busy } = useTradeSync(address);
  return (
    <Button size={size} variant={variant} onClick={sync} disabled={busy}>
      <RefreshCw className={cn(busy && "animate-spin")} />
      {busy ? "Reading history…" : label}
    </Button>
  );
}

const KIND_STYLE: Record<TxKind, string> = {
  swap: "text-[#5aa9ff]",
  send: "text-loss",
  receive: "text-profit",
  perps: "text-[#c084fc]",
  other: "text-muted-foreground",
};

/** The wallet's latest on-chain transactions, decoded, compact. */
export function OnChainCard({
  address,
  rpc,
  className,
}: {
  address: string;
  rpc?: string;
  className?: string;
}) {
  // same request the Portfolio card makes (shared and cached): only used for token names here
  const h = useHoldings(address);
  const [tx, setTx] = useState<{
    address: string;
    txs?: WalletTx[];
    error?: string;
  }>();
  useEffect(() => {
    let off = false;
    fetchActivity(address, rpc || DEFAULT_RPC, 10)
      .then((r) => !off && setTx({ address, txs: r.txs }))
      .catch((e: Error) => !off && setTx({ address, error: e.message }));
    return () => {
      off = true;
    };
  }, [address, rpc]);
  const txs = tx?.address === address ? tx : undefined;

  const symbols = new Map((h?.rows ?? []).map((r) => [r.mint, r.info?.symbol]));
  const sym = (a: string) =>
    a === SOL ? "SOL" : (symbols.get(a) ?? KNOWN_TOKENS[a] ?? shortAddr(a));

  return (
    <Card className={className}>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>Latest on-chain</CardTitle>
        <Link
          href="/wallet"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Activity
        </Link>
      </CardHeader>
      <CardContent>
        <div>
          {txs?.error ? (
            <p className="text-xs text-muted-foreground">
              Couldn&apos;t load transactions (free RPC busy).
            </p>
          ) : !txs?.txs ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : !txs.txs.length ? (
            <p className="text-xs text-muted-foreground">No transactions.</p>
          ) : (
            <ul className="space-y-1">
              {txs.txs.map((t) => (
                <li key={t.signature}>
                  <a
                    href={`https://solscan.io/tx/${t.signature}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-2 rounded px-1 py-0.5 text-xs hover:bg-accent/40"
                  >
                    <span className="w-28 shrink-0 text-muted-foreground tabular">
                      {t.time ? dateTime(t.time) : "—"}
                    </span>
                    <span
                      className={cn(
                        "w-14 shrink-0 capitalize",
                        KIND_STYLE[t.kind],
                      )}
                    >
                      {t.ok ? t.kind : "failed"}
                    </span>
                    <span className="min-w-0 truncate tabular">
                      {t.changes
                        .slice(0, 2)
                        .map(
                          (c) =>
                            `${c.delta > 0 ? "+" : "−"}${num(Math.abs(c.delta), 3)} ${sym(c.asset)}`,
                        )
                        .join("  ") || "—"}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
