"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Holdings, useHoldings } from "@/components/wallet/holdings";
import { Activity } from "@/components/wallet/activity";
import { Perps } from "@/components/wallet/perps";
import { usePositions } from "@/hooks/use-live-account";
import { isSolanaAddress } from "@/core/live/jupiter";
import { shortAddr } from "@/core/wallet/activity";
import { saveSettings, useSettingsState } from "@/storage/db";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

const RECENT_KEY = "wallet-lookups";
const TABS = ["Holdings", "Activity", "Perps"] as const;

export default function WalletPage() {
  const { settings, loaded } = useSettingsState();
  const [input, setInput] = useState("");
  const [address, setAddress] = useState<string>();
  const [tab, setTab] = useState<(typeof TABS)[number]>("Holdings");
  const recent = useRecent();
  // your own wallet opens by default
  const shown = address ?? (loaded ? settings.walletAddress : undefined);

  function lookUp(a = input) {
    const v = a.trim();
    if (!isSolanaAddress(v)) {
      toast.error("That doesn't look like a Solana address");
      return;
    }
    setAddress(v);
    setInput(v);
    const next = [v, ...recent.filter((x) => x !== v)].slice(0, 6);
    writeRecent(next);
  }

  return (
    <>
      <PageHeader
        title="Wallet"
        description="Spot holdings, on-chain activity and perps for any Solana wallet. Read-only: public addresses only."
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && lookUp()}
          placeholder={
            settings.walletAddress
              ? `Your wallet ${shortAddr(settings.walletAddress)} · or paste any address`
              : "Paste a Solana wallet address"
          }
          spellCheck={false}
          className="h-9 min-w-0 flex-1 rounded-lg border bg-background px-3 text-sm outline-none focus:border-ring"
        />
        <Button onClick={() => lookUp()}>Look up</Button>
        {shown && shown !== settings.walletAddress && (
          <Button
            variant="outline"
            onClick={async () => {
              await saveSettings({ walletAddress: shown });
              toast.success("Saved as your wallet");
            }}
          >
            Set as my wallet
          </Button>
        )}
      </div>
      {(recent.length > 0 || settings.walletAddress) && (
        <div className="-mt-2 mb-4 flex flex-wrap gap-1.5 text-xs">
          {settings.walletAddress && (
            <Chip
              on={shown === settings.walletAddress}
              onClick={() => setAddress(settings.walletAddress)}
            >
              Mine · {shortAddr(settings.walletAddress)}
            </Chip>
          )}
          {recent
            .filter((r) => r !== settings.walletAddress)
            .map((r) => (
              <Chip key={r} on={shown === r} onClick={() => lookUp(r)}>
                {shortAddr(r)}
              </Chip>
            ))}
        </div>
      )}

      {!shown ? (
        <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          Paste any Solana address to see its holdings, activity and perps, or
          set your own wallet in Settings.
        </div>
      ) : (
        <WalletView
          key={shown}
          address={shown}
          rpc={settings.rpcUrl}
          tab={tab}
          setTab={setTab}
        />
      )}
    </>
  );
}

function WalletView({
  address,
  rpc,
  tab,
  setTab,
}: {
  address: string;
  rpc?: string;
  tab: (typeof TABS)[number];
  setTab: (t: (typeof TABS)[number]) => void;
}) {
  const h = useHoldings(address);
  const pos = usePositions(address);
  const perps = pos?.data?.reduce((s, p) => s + p.valueUsd, 0);
  const flagged =
    h?.rows?.filter((r) => r.value != null && r.risk.level === "high").length ??
    0;
  const priced = h?.rows?.filter((r) => r.value != null).length;

  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        {/* "…" while loading, "—" when a source failed (details in its tab) */}
        <Kpi
          label="Spot holdings"
          value={h?.total != null ? money(h.total) : h?.error ? "—" : "…"}
        />
        <Kpi
          label="In perps"
          value={perps != null ? money(perps) : pos?.error ? "—" : "…"}
          sub={
            pos?.data
              ? `${pos.data.length} open`
              : pos?.error
                ? "couldn't load"
                : undefined
          }
        />
        <Kpi
          label="Total"
          value={
            h?.total != null && perps != null
              ? money(h.total + perps)
              : h?.error || pos?.error
                ? "—"
                : "…"
          }
        />
        <Kpi
          label="Tokens"
          value={priced != null ? String(priced) : h?.error ? "—" : "…"}
          sub={
            flagged
              ? `${flagged} high-risk`
              : priced != null
                ? "none high-risk"
                : undefined
          }
          tone={flagged ? "loss" : undefined}
        />
      </div>

      <div className="mb-4 flex gap-1 border-b">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm",
              tab === t
                ? "border-foreground text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t}
          </button>
        ))}
        <a
          href={`https://solscan.io/account/${address}`}
          target="_blank"
          rel="noreferrer noopener"
          className="ml-auto self-center text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          {shortAddr(address)} on Solscan
        </a>
      </div>

      {tab === "Holdings" && <Holdings h={h} />}
      {tab === "Activity" && <Activity address={address} rpc={rpc} />}
      {tab === "Perps" && <Perps address={address} />}
    </>
  );
}

function Kpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "loss";
}) {
  return (
    <div className="rounded-xl border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular">{value}</div>
      {sub && (
        <div
          className={cn(
            "text-xs",
            tone === "loss" ? "text-loss" : "text-muted-foreground",
          )}
        >
          {sub}
        </div>
      )}
    </div>
  );
}
function Chip({
  on,
  children,
  onClick,
}: {
  on: boolean;
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "rounded-md border px-2 py-0.5 tabular",
        on
          ? "border-ring text-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

// recent lookups live in localStorage; read through an external store so the static prerender stays consistent
const listeners = new Set<() => void>();
function writeRecent(list: string[]) {
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  listeners.forEach((l) => l());
}
function useRecent(): string[] {
  const raw = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => localStorage.getItem(RECENT_KEY) ?? "[]",
    () => "[]",
  );
  return useMemo(() => {
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v)
        ? v.filter((x): x is string => typeof x === "string")
        : [];
    } catch {
      return [];
    }
  }, [raw]);
}
