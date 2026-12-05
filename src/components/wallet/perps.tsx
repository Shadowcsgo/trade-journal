"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { LiveAccount } from "@/components/live-account";
import { fetchPerpTrades } from "@/data/wallet";
import { newTrades, tradesFromApi } from "@/core/wallet/perp-sync";
import { db, newId } from "@/storage/db";
import type { Trade } from "@/core/journal/schema";
import { netPnl } from "@/core/journal/pnl";
import { money, pnlClass } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Live Jupiter Perps positions, and the wallet's full trade history synced into the journal. */
export function Perps({ address }: { address: string }) {
  const [sync, setSync] = useState<{
    address: string;
    loading: boolean;
    total?: number;
    rows?: number;
    fresh?: Trade[];
    dupes?: number;
    warnings?: string[];
    errors?: number;
    error?: string;
  }>();
  const cur = sync?.address === address ? sync : undefined;

  async function check() {
    setSync({ address, loading: true });
    try {
      const { trades, total } = await fetchPerpTrades(address);
      const rebuilt = tradesFromApi(trades, newId);
      const existing = await db.trades.toArray();
      const fresh = newTrades(rebuilt.trades, existing);
      setSync({
        address,
        loading: false,
        total,
        rows: trades.length,
        fresh,
        dupes: rebuilt.trades.length - fresh.length,
        warnings: rebuilt.warnings,
        errors: rebuilt.errors.length,
      });
    } catch (e) {
      setSync({ address, loading: false, error: (e as Error).message });
    }
  }
  async function importFresh() {
    if (!cur?.fresh?.length) return;
    await db.trades.bulkPut(cur.fresh);
    toast.success(`Imported ${cur.fresh.length} trades into your journal`);
    setSync({ ...cur, fresh: [], dupes: (cur.dupes ?? 0) + cur.fresh.length });
  }

  const net = cur?.fresh?.reduce((s, t) => s + (netPnl(t) ?? 0), 0);
  return (
    <div className="space-y-4">
      <LiveAccount address={address} />
      <div className="rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium">Trade history → journal</div>
            <p className="text-xs text-muted-foreground">
              Reads every Jupiter Perps trade of this wallet and rebuilds
              positions with the same importer as the CSV export. Trades already
              in the journal are skipped.
            </p>
          </div>
          <Button variant="outline" onClick={check} disabled={cur?.loading}>
            {cur?.loading
              ? "Reading history…"
              : cur
                ? "Check again"
                : "Check for new trades"}
          </Button>
        </div>
        {cur?.error && (
          <p className="mt-3 text-sm text-destructive">
            Couldn&apos;t read history: {cur.error}
          </p>
        )}
        {cur && !cur.loading && !cur.error && (
          <div className="mt-3 space-y-2 text-sm">
            <p className="tabular">
              {cur.rows} of {cur.total} history rows read
              {cur.rows! < cur.total! ? " (capped)" : ""} ·{" "}
              <span className="font-medium">
                {cur.fresh?.length ?? 0} new positions
              </span>{" "}
              · {cur.dupes} already in the journal
              {cur.errors ? ` · ${cur.errors} rows skipped` : ""}
            </p>
            {!!cur.fresh?.length && (
              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={importFresh}>
                  Import {cur.fresh.length} into my journal
                </Button>
                {net !== undefined && (
                  <span className={cn("text-sm tabular", pnlClass(net))}>
                    closed net {money(net, { sign: true })}
                  </span>
                )}
              </div>
            )}
            {!!cur.warnings?.length && (
              <ul className="space-y-0.5 text-xs text-muted-foreground">
                {cur.warnings.slice(0, 4).map((w) => (
                  <li key={w}>· {w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
