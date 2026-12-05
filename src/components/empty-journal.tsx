"use client";

import Link from "next/link";
import { toast } from "sonner";
import { Upload, Sparkles, Plus } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { db, newId } from "@/storage/db";
import { generateDemoTrades } from "@/core/journal/demo";
import { cn } from "@/lib/utils";

export async function loadDemo() {
  const trades = generateDemoTrades(newId, Date.now());
  await db.trades.bulkPut(trades);
  toast.success(`Loaded ${trades.length} synthetic demo trades`);
}

export async function removeDemo() {
  const n = await db.trades.where("source").equals("demo").delete();
  toast.success(`Removed ${n} demo trades`);
}

export function EmptyJournal({
  onAdd,
  extra,
  className,
}: {
  onAdd?: () => void;
  extra?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid place-items-center rounded-xl border border-dashed bg-card/50 px-6 py-16 text-center",
        className,
      )}
    >
      <h2 className="text-lg font-semibold">Your journal is empty</h2>
      <p className="mt-1 max-w-md text-sm text-muted-foreground">
        Import a CSV export from your exchange, add trades by hand, or load
        clearly-labelled synthetic demo data to explore.
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {extra}
        <Link href="/import" className={buttonVariants()}>
          <Upload /> Import CSV
        </Link>
        {onAdd && (
          <Button variant="outline" onClick={onAdd}>
            <Plus /> Add trade
          </Button>
        )}
        <Button variant="outline" onClick={loadDemo}>
          <Sparkles /> Load demo data
        </Button>
      </div>
    </div>
  );
}

/** Persistent notice whenever synthetic trades are in the journal. */
export function DemoNotice({ count }: { count: number }) {
  if (!count) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-chart-1/40 bg-chart-1/10 px-4 py-2.5 text-sm">
      <span>
        <b>Demo data:</b> {count} synthetic trades are included in the numbers
        on this page.
      </span>
      <Button size="sm" variant="outline" onClick={removeDemo}>
        Remove demo trades
      </Button>
    </div>
  );
}
