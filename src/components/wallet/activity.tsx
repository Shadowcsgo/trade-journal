"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fetchActivity, fetchTokenInfos, DEFAULT_RPC } from "@/data/wallet";
import {
  programName,
  shortAddr,
  SOL,
  summarize,
  type TxKind,
  type WalletTx,
} from "@/core/wallet/activity";
import { SOL_MINT } from "@/core/live/jupiter";
import { KNOWN_TOKENS, type TokenInfo } from "@/core/wallet/tokens";
import { dateTime, money, num } from "@/lib/format";
import { cn } from "@/lib/utils";

/** transactions per page: free RPCs answer one lookup per request, so keep pages small */
const PAGE = 25;

const KIND_STYLE: Record<TxKind, string> = {
  swap: "text-[#5aa9ff]",
  send: "text-loss",
  receive: "text-profit",
  perps: "text-[#c084fc]",
  other: "text-muted-foreground",
};

/** On-chain history of one wallet: what came in and out, who with, and through which programs. */
export function Activity({ address, rpc }: { address: string; rpc?: string }) {
  const [state, setState] = useState<{
    address: string;
    txs: WalletTx[];
    last?: string;
    done?: boolean;
    error?: string;
    loading: boolean;
    missing?: number;
  }>();
  const [infos, setInfos] = useState<Map<string, TokenInfo>>(new Map());

  const load = useCallback(
    async (before?: string) => {
      setState((s) =>
        s?.address === address
          ? { ...s, loading: true, error: undefined }
          : { address, txs: [], loading: true },
      );
      try {
        const r = await fetchActivity(
          address,
          rpc || DEFAULT_RPC,
          PAGE,
          before,
        );
        setState((s) => ({
          address,
          txs: [...(s?.address === address && before ? s.txs : []), ...r.txs],
          missing:
            (s?.address === address && before ? (s.missing ?? 0) : 0) +
            r.missing,
          last: r.last,
          done: !r.more,
          loading: false,
        }));
        const mints = [
          ...new Set(
            r.txs.flatMap((t) =>
              t.changes.map((c) => (c.asset === SOL ? SOL_MINT : c.asset)),
            ),
          ),
        ];
        const got = await fetchTokenInfos(mints);
        setInfos((m) => new Map([...m, ...got]));
      } catch (e) {
        setState((s) => ({
          address,
          txs: s?.address === address ? s.txs : [],
          loading: false,
          error: (e as Error).message,
        }));
      }
    },
    [address, rpc],
  );

  useEffect(() => {
    let off = false;
    fetchActivity(address, rpc || DEFAULT_RPC, PAGE)
      .then(async (r) => {
        if (off) return;
        setState({
          address,
          txs: r.txs,
          missing: r.missing,
          last: r.last,
          done: !r.more,
          loading: false,
        });
        const mints = [
          ...new Set(
            r.txs.flatMap((t) =>
              t.changes.map((c) => (c.asset === SOL ? SOL_MINT : c.asset)),
            ),
          ),
        ];
        const got = await fetchTokenInfos(mints).catch(
          () => new Map<string, TokenInfo>(),
        );
        if (!off) setInfos((m) => new Map([...m, ...got]));
      })
      .catch(
        (e: Error) =>
          !off &&
          setState({ address, txs: [], loading: false, error: e.message }),
      );
    return () => {
      off = true;
    };
  }, [address, rpc]);

  const cur = state?.address === address ? state : undefined;
  const sum = useMemo(() => summarize(cur?.txs ?? []), [cur?.txs]);
  const sym = (asset: string) =>
    asset === SOL
      ? "SOL"
      : (infos.get(asset)?.symbol ?? KNOWN_TOKENS[asset] ?? shortAddr(asset));
  const usd = (asset: string, amount: number) => {
    const p = infos.get(asset === SOL ? SOL_MINT : asset)?.usdPrice;
    return p == null ? undefined : amount * p;
  };

  if (!cur || (cur.loading && !cur.txs.length))
    return (
      <p className="text-sm text-muted-foreground">
        Reading transactions from the chain…
      </p>
    );
  if (cur.error && !cur.txs.length)
    return (
      <p className="text-sm text-destructive">
        Couldn&apos;t read history: {cur.error}. Free RPCs throttle; a custom
        RPC URL can be set in Settings.
      </p>
    );
  if (!cur.txs.length)
    return (
      <p className="text-sm text-muted-foreground">
        No transactions found for this address.
      </p>
    );

  const flows = [...sum.flows]
    .sort(
      (a, b) =>
        Math.abs(usd(b.asset, b.net) ?? 0) - Math.abs(usd(a.asset, a.net) ?? 0),
    )
    .slice(0, 8);

  return (
    <div className="space-y-5">
      <p className="text-xs text-muted-foreground">
        Last {sum.count} transactions
        {sum.from && sum.to
          ? ` · ${dateTime(sum.from)} → ${dateTime(sum.to)}`
          : ""}{" "}
        · {sum.failed} failed · fees {num(sum.feesSol, 5)} SOL
        {cur.missing ? (
          <span className="text-amber-400">
            {" "}
            · {cur.missing} more couldn&apos;t be fetched (the free RPC
            throttles; a custom RPC in Settings avoids this)
          </span>
        ) : null}
      </p>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Net flow per asset">
          {flows.map((f) => {
            const v = usd(f.asset, f.net);
            return (
              <Row key={f.asset} left={sym(f.asset)}>
                <span className={f.net >= 0 ? "text-profit" : "text-loss"}>
                  {f.net >= 0 ? "+" : "−"}
                  {num(Math.abs(f.net), 4)}
                </span>
                <span className="w-20 text-right text-muted-foreground">
                  {v == null ? "" : money(v, { sign: true, compact: true })}
                </span>
              </Row>
            );
          })}
          <p className="pt-1 text-[11px] text-muted-foreground">
            $ at today&apos;s price, not the price at the time.
          </p>
        </Panel>
        <Panel title="Who it transacts with">
          {sum.counterparties.length ? (
            sum.counterparties.slice(0, 8).map((c) => (
              <Row key={c.address} left={<Addr a={c.address} />}>
                <span className="text-muted-foreground">
                  {c.count} transfer{c.count === 1 ? "" : "s"}
                </span>
              </Row>
            ))
          ) : (
            <p className="text-xs text-muted-foreground">
              No direct transfers in this window.
            </p>
          )}
        </Panel>
        <Panel title="What it does">
          {(Object.keys(sum.byKind) as TxKind[])
            .filter((k) => sum.byKind[k])
            .map((k) => (
              <Row
                key={k}
                left={
                  <span className={cn("capitalize", KIND_STYLE[k])}>{k}</span>
                }
              >
                <span className="text-muted-foreground">{sum.byKind[k]}</span>
              </Row>
            ))}
          <div className="pt-2 text-[11px] text-muted-foreground">
            Programs:{" "}
            {sum.programs
              .slice(0, 5)
              .map((p) => `${programName(p.id)} (${p.count})`)
              .join(" · ") || "—"}
          </div>
        </Panel>
      </div>

      <div>
        <div className="grid grid-cols-[9rem_5rem_minmax(0,1fr)_8rem_1.5rem] gap-3 border-b px-2 pb-2 text-[11px] text-muted-foreground">
          <span>Time</span>
          <span>Type</span>
          <span>Change</span>
          <span>With</span>
          <span />
        </div>
        {cur.txs.map((t) => (
          <div
            key={t.signature}
            className={cn(
              "grid grid-cols-[9rem_5rem_minmax(0,1fr)_8rem_1.5rem] items-center gap-3 border-b px-2 py-1.5 text-xs tabular",
              !t.ok && "opacity-50",
            )}
          >
            <span className="text-muted-foreground">
              {t.time ? dateTime(t.time) : "—"}
            </span>
            <span className={cn("capitalize", KIND_STYLE[t.kind])}>
              {t.ok ? t.kind : "failed"}
            </span>
            <span className="truncate">
              {t.changes.length ? (
                t.changes.map((c) => (
                  <span
                    key={c.asset}
                    className={cn(
                      "mr-2",
                      c.delta >= 0 ? "text-profit" : "text-loss",
                    )}
                  >
                    {c.delta >= 0 ? "+" : "−"}
                    {num(Math.abs(c.delta), 4)} {sym(c.asset)}
                  </span>
                ))
              ) : (
                <span className="text-muted-foreground">
                  {t.programs.map(programName).join(", ") ||
                    "no balance change"}
                </span>
              )}
            </span>
            <span className="truncate">
              {t.counterparty ? (
                <Addr a={t.counterparty} />
              ) : (
                <span className="text-muted-foreground">
                  {t.programs[0] ? programName(t.programs[0]) : ""}
                </span>
              )}
            </span>
            <a
              href={`https://solscan.io/tx/${t.signature}`}
              target="_blank"
              rel="noreferrer noopener"
              title="Open on Solscan"
              className="text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className="size-3.5" />
            </a>
          </div>
        ))}
        <div className="mt-3 flex items-center gap-3">
          {!cur.done && (
            <Button
              variant="outline"
              size="sm"
              disabled={cur.loading}
              onClick={() => load(cur.last)}
            >
              {cur.loading ? "Loading…" : "Load older"}
            </Button>
          )}
          {cur.error && (
            <span className="text-xs text-destructive">{cur.error}</span>
          )}
        </div>
      </div>
    </div>
  );
}

function Panel({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border p-3">
      <div className="mb-2 text-xs font-medium text-muted-foreground">
        {title}
      </div>
      <div className="space-y-1">{children}</div>
    </div>
  );
}
function Row({
  left,
  children,
}: {
  left: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2 text-xs tabular">
      <span className="min-w-0 truncate">{left}</span>
      <span className="flex shrink-0 gap-2">{children}</span>
    </div>
  );
}
function Addr({ a }: { a: string }) {
  return (
    <a
      href={`https://solscan.io/account/${a}`}
      target="_blank"
      rel="noreferrer noopener"
      className="underline decoration-dotted underline-offset-2 hover:text-foreground"
    >
      {shortAddr(a)}
    </a>
  );
}
