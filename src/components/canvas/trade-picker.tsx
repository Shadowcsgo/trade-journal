"use client";

import { useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useTrades } from "@/storage/db";
import { netPnl, realizedNet } from "@/core/journal/pnl";
import { dateTime, money, pnlClass } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Pick a journal trade to place on the canvas (newest first, filter by symbol or note). */
export function TradePicker({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onPick: (id: string) => void;
}) {
  const trades = useTrades();
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const s = q.trim().toUpperCase();
    return [...(trades ?? [])]
      .sort((a, b) => b.entryTime - a.entryTime)
      .filter(
        (t) =>
          !s ||
          t.symbol.includes(s) ||
          t.notes?.toUpperCase().includes(s) ||
          t.side.toUpperCase() === s,
      )
      .slice(0, 100);
  }, [trades, q]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a trade to the canvas</DialogTitle>
        </DialogHeader>
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter: SOL, long, a word from your notes…"
          className="w-full rounded-md border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-ring"
        />
        <div className="max-h-80 overflow-y-auto">
          {!trades?.length && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No trades in the journal yet.
            </p>
          )}
          {list.map((t) => {
            const net = netPnl(t) ?? realizedNet(t);
            return (
              <button
                key={t.id}
                onClick={() => onPick(t.id)}
                className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
              >
                <span>
                  <span className="font-medium">{t.symbol}</span>{" "}
                  <span
                    className={t.side === "long" ? "text-profit" : "text-loss"}
                  >
                    {t.side}
                  </span>
                  <span className="ml-2 text-xs text-muted-foreground">
                    {dateTime(t.entryTime)}
                  </span>
                </span>
                <span className={cn("tabular", pnlClass(net))}>
                  {money(net, { sign: true })}
                </span>
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
