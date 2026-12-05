"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { Download, Sparkles, Trash2, Upload } from "lucide-react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { loadDemo, removeDemo } from "@/components/empty-journal";
import {
  db,
  newId,
  saveSettings,
  useCashFlows,
  useSettingsState,
  useTrades,
} from "@/storage/db";
import {
  cashFlowSchema,
  tradeSchema,
  type Settings,
} from "@/core/journal/schema";
import { dateTime, money } from "@/lib/format";
import { isSolanaAddress } from "@/core/live/jupiter";
import { useJournal } from "@/hooks/use-journal";
import { useLiveAccount } from "@/hooks/use-live-account";

const backupSchema = z.object({
  version: z.literal(2),
  trades: z.array(tradeSchema),
  cashflows: z.array(cashFlowSchema).default([]),
});

export default function SettingsPage() {
  const { settings, loaded } = useSettingsState();
  if (!loaded) return <PageHeader title="Settings" />;
  // re-mount the form whenever stored settings change so inputs start from saved values
  return <SettingsForm key={JSON.stringify(settings)} settings={settings} />;
}

function SettingsForm({ settings }: { settings: Settings }) {
  const trades = useTrades();
  const flows = useCashFlows();
  const [flowAmount, setFlowAmount] = useState("");
  const [flowKind, setFlowKind] = useState<"deposit" | "withdrawal">("deposit");
  const [flowTime, setFlowTime] = useState(() =>
    new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16),
  );
  const [balance, setBalance] = useState(
    settings.startingBalance === undefined
      ? ""
      : String(settings.startingBalance),
  );
  const [risk, setRisk] = useState(String(settings.maxRiskPct));
  const [watch, setWatch] = useState(settings.watchlist.join(", "));
  const [wallet, setWallet] = useState(settings.walletAddress ?? "");
  const [rpc, setRpc] = useState(settings.rpcUrl ?? "");
  const [current, setCurrent] = useState("");
  const { stats } = useJournal();
  const live = useLiveAccount(settings.walletAddress);
  const [confirmClear, setConfirmClear] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const parsed = z
      .object({
        startingBalance: z.preprocess(
          (v) => (String(v).trim() === "" ? undefined : Number(v)),
          z.number().min(0).optional(),
        ),
        maxRiskPct: z.coerce.number().min(0.01).max(100),
        walletAddress: z
          .string()
          .trim()
          .refine(
            (s) => s === "" || isSolanaAddress(s),
            "That doesn't look like a Solana wallet address",
          )
          .transform((s) => s || undefined),
        rpcUrl: z
          .string()
          .trim()
          .refine(
            (s) => s === "" || /^https:\/\/\S+$/.test(s),
            "The RPC URL must start with https://",
          )
          .transform((s) => s || undefined),
        watchlist: z
          .array(
            z.string().regex(/^[A-Z0-9]{3,20}$/, "Symbols look like BTCUSDT"),
          )
          .min(1),
      })
      .safeParse({
        startingBalance: balance,
        maxRiskPct: risk,
        walletAddress: wallet,
        rpcUrl: rpc,
        watchlist: watch
          .split(/[\s,]+/)
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
      });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0].message);
      return;
    }
    await saveSettings(parsed.data);
    toast.success("Settings saved");
  }

  /** Back-solve the starting balance from today's balance: start = now − realised P&L − net deposits. */
  function fromCurrent() {
    const now = Number(current);
    if (!current.trim() || !Number.isFinite(now) || now < 0) {
      toast.error("Enter your balance now");
      return;
    }
    const start = now - stats.realizedPnl - stats.netDeposits;
    if (start < 0) {
      toast.error(
        `That gives a negative starting balance (${money(start)}). Check deposits/withdrawals or the trades imported.`,
      );
      return;
    }
    setBalance(start.toFixed(2));
    toast.message(
      `Starting balance set to ${money(start)}. Press Save settings to keep it.`,
    );
  }

  function exportBackup() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            version: 2,
            trades: trades ?? [],
            cashflows: flows ?? [],
            settings,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `trade-journal-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  }

  async function importBackup(file: File) {
    try {
      const data = backupSchema.parse(JSON.parse(await file.text()));
      await db.trades.bulkPut(data.trades);
      await db.cashflows.bulkPut(data.cashflows);
      toast.success(
        `Restored ${data.trades.length} trades and ${data.cashflows.length} cash flows`,
      );
    } catch (e) {
      toast.error(`Invalid backup file: ${(e as Error).message.slice(0, 120)}`);
    }
  }

  async function addFlow(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(flowAmount);
    const res = cashFlowSchema.safeParse({
      id: newId(),
      time: new Date(flowTime).getTime(),
      amount: flowKind === "deposit" ? Math.abs(amt) : -Math.abs(amt),
    });
    if (!res.success || !Number.isFinite(amt)) {
      toast.error("Enter a non-zero amount and a valid date");
      return;
    }
    await db.cashflows.put(res.data);
    setFlowAmount("");
    toast.success(
      `${flowKind === "deposit" ? "Deposit" : "Withdrawal"} recorded`,
    );
  }

  async function clearAll() {
    await db.trades.clear();
    setConfirmClear(false);
    toast.success("All trades deleted");
  }

  return (
    <>
      <PageHeader
        title="Settings"
        description="Account settings and data management. Everything is stored in this browser only."
      />
      <div className="grid max-w-3xl gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Account</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="bal">Starting balance (USD)</Label>
                <Input
                  id="bal"
                  inputMode="decimal"
                  placeholder="Not set"
                  value={balance}
                  onChange={(e) => setBalance(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Your real balance before the first trade. Leave empty to see
                  P&L only.
                </p>
              </div>
              <div className="space-y-1.5 sm:col-span-2 rounded-lg border border-dashed p-3">
                <Label htmlFor="cur">
                  Or: your balance right now (USD, excluding open positions)
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="cur"
                    inputMode="decimal"
                    placeholder="e.g. 4,250"
                    value={current}
                    onChange={(e) =>
                      setCurrent(e.target.value.replace(/,/g, ""))
                    }
                  />
                  {live.data?.equityUsd !== undefined && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setCurrent(
                          (
                            live.data!.equityUsd! -
                            live.data!.positions.reduce(
                              (s, p) => s + p.pnlUsd,
                              0,
                            )
                          ).toFixed(2),
                        )
                      }
                    >
                      Use wallet
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={fromCurrent}
                  >
                    Work out start
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Start = now − realised P&L (
                  {money(stats.realizedPnl, { sign: true })}) − net deposits (
                  {money(stats.netDeposits, { sign: true })}). Only right if
                  every trade is imported.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="risk">Max risk per trade (%)</Label>
                <Input
                  id="risk"
                  inputMode="decimal"
                  value={risk}
                  onChange={(e) => setRisk(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Trades whose stop risked more than this get flagged.
                </p>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="wallet">
                  Solana wallet address (live Jupiter positions)
                </Label>
                <Input
                  id="wallet"
                  value={wallet}
                  onChange={(e) => setWallet(e.target.value)}
                  placeholder="Public address only, never a private key or seed phrase"
                  spellCheck={false}
                />
                <p className="text-xs text-muted-foreground">
                  Read-only. Your browser asks Jupiter&apos;s public API for
                  this address&apos;s positions and balances.
                  {live.data &&
                    ` Now: ${money(live.data.equityUsd)} across wallet and ${live.data.positions.length} open position${live.data.positions.length === 1 ? "" : "s"}.`}
                  {live.error && (
                    <span className="text-destructive"> {live.error}</span>
                  )}
                </p>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="rpc">Solana RPC URL (optional)</Label>
                <Input
                  id="rpc"
                  value={rpc}
                  onChange={(e) => setRpc(e.target.value)}
                  placeholder="Default: free public endpoint (solana-rpc.publicnode.com)"
                  spellCheck={false}
                />
                <p className="text-xs text-muted-foreground">
                  Used for wallet transaction history. A free key from a
                  provider such as Helius is faster and less throttled. It is
                  stored in this browser only.
                </p>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="watch">Live markets watchlist</Label>
                <Input
                  id="watch"
                  value={watch}
                  onChange={(e) => setWatch(e.target.value)}
                  placeholder="BTCUSDT, ETHUSDT"
                />
                <p className="text-xs text-muted-foreground">
                  Binance spot symbols, comma separated.
                </p>
              </div>
              <div className="sm:col-span-2">
                <Button type="submit">Save settings</Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Deposits & withdrawals</CardTitle>
            <CardDescription>
              Change equity without counting as profit or loss, so returns and
              drawdown stay correct.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form onSubmit={addFlow} className="flex flex-wrap items-end gap-2">
              <div className="flex rounded-lg border p-0.5 text-sm">
                {(["deposit", "withdrawal"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setFlowKind(k)}
                    className={
                      flowKind === k
                        ? "rounded-md bg-accent px-2.5 py-1 capitalize"
                        : "rounded-md px-2.5 py-1 capitalize text-muted-foreground"
                    }
                  >
                    {k}
                  </button>
                ))}
              </div>
              <Input
                aria-label="Amount"
                className="w-32"
                inputMode="decimal"
                placeholder="Amount"
                value={flowAmount}
                onChange={(e) => setFlowAmount(e.target.value)}
              />
              <Input
                aria-label="Date"
                className="w-52"
                type="datetime-local"
                value={flowTime}
                onChange={(e) => setFlowTime(e.target.value)}
              />
              <Button type="submit" variant="outline">
                Add
              </Button>
            </form>
            {flows && flows.length > 0 ? (
              <table className="w-full text-sm">
                <tbody>
                  {[...flows].reverse().map((f) => (
                    <tr key={f.id} className="border-b last:border-0">
                      <td className="py-1.5 text-muted-foreground tabular">
                        {dateTime(f.time)}
                      </td>
                      <td className="py-1.5">
                        {f.amount > 0 ? "Deposit" : "Withdrawal"}
                      </td>
                      <td className="py-1.5 text-right tabular">
                        {money(f.amount, { sign: true })}
                      </td>
                      <td className="w-10 py-1.5 text-right">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Delete"
                          onClick={() => db.cashflows.delete(f.id)}
                        >
                          <Trash2 />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-muted-foreground">None recorded.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Data</CardTitle>
            <CardDescription>
              {trades?.length ?? 0} trades stored. Browser storage can be wiped
              if you clear site data — export a backup regularly.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={exportBackup}>
              <Download /> Export backup (JSON)
            </Button>
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <Upload /> Restore backup
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) importBackup(f);
                e.target.value = "";
              }}
            />
            <Button variant="outline" onClick={loadDemo}>
              <Sparkles /> Load demo trades
            </Button>
            <Button variant="outline" onClick={removeDemo}>
              Remove demo trades
            </Button>
            <Button
              variant="destructive"
              onClick={() => setConfirmClear(true)}
              disabled={!trades?.length}
            >
              <Trash2 /> Delete all trades
            </Button>
          </CardContent>
        </Card>
      </div>

      <Dialog open={confirmClear} onOpenChange={setConfirmClear}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete all {trades?.length} trades?</DialogTitle>
            <DialogDescription>
              This permanently removes every trade from this browser. It
              can&apos;t be undone unless you have a backup.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmClear(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={clearAll}>
              Delete everything
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
