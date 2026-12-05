"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { BadgeCheck, ChevronRight, ExternalLink } from "lucide-react";
import { fetchBalances, fetchTokenInfos } from "@/data/wallet";
import {
  buildHoldings,
  type Holding,
  type RiskLevel,
} from "@/core/wallet/tokens";
import { money, num, pct, price } from "@/lib/format";
import { cn } from "@/lib/utils";

export const RISK_STYLE: Record<RiskLevel, string> = {
  low: "border-profit/40 text-profit",
  medium: "border-amber-500/50 text-amber-400",
  high: "border-loss/50 text-loss",
  unknown: "border-border text-muted-foreground",
};

/** `refreshMs` re-reads balances and prices on that interval (the dashboard keeps its total current). */
export function useHoldings(address: string, refreshMs?: number) {
  const [state, setState] = useState<{
    address: string;
    rows?: Holding[];
    total?: number;
    error?: string;
  }>();
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const bal = await fetchBalances(address);
        const infos = await fetchTokenInfos(
          Object.keys(bal).filter((m) => bal[m] > 0),
        );
        const { rows, total } = buildHoldings(bal, infos);
        if (!off) setState({ address, rows, total });
      } catch (e) {
        if (!off) setState({ address, error: (e as Error).message });
      }
    })();
    return () => {
      off = true;
    };
  }, [address, nonce]);
  useEffect(() => {
    if (!refreshMs) return;
    const id = setInterval(() => setNonce((n) => n + 1), refreshMs);
    return () => clearInterval(id);
  }, [refreshMs]);
  const cur = state?.address === address ? state : undefined;
  return cur && { ...cur, retry: () => setNonce((n) => n + 1) };
}

export function Holdings({ h }: { h: ReturnType<typeof useHoldings> }) {
  const [open, setOpen] = useState<string>();
  const [showUnpriced, setShowUnpriced] = useState(false);
  const priced = useMemo(
    () => h?.rows?.filter((r) => r.value != null) ?? [],
    [h],
  );
  const unpriced = useMemo(
    () => h?.rows?.filter((r) => r.value == null) ?? [],
    [h],
  );
  if (!h)
    return <p className="text-sm text-muted-foreground">Loading holdings…</p>;
  if (h.error)
    return (
      <p className="text-sm text-destructive">
        Couldn&apos;t load holdings: {h.error}{" "}
        <button onClick={h.retry} className="ml-1 underline underline-offset-2">
          Retry
        </button>
      </p>
    );
  if (!h.rows?.length)
    return (
      <p className="text-sm text-muted-foreground">
        This wallet holds no tokens.
      </p>
    );
  const rows = showUnpriced ? [...priced, ...unpriced] : priced;

  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1.6fr)_1fr_1fr_1fr_4.5rem_5.5rem] gap-3 border-b px-2 pb-2 text-[11px] text-muted-foreground">
        <span>Token</span>
        <span className="text-right">Amount</span>
        <span className="text-right">Price</span>
        <span className="text-right">Value</span>
        <span className="text-right">24h</span>
        <span className="text-right">Risk</span>
      </div>
      {rows.map((r) => (
        <Fragment key={r.mint}>
          <button
            onClick={() => setOpen(open === r.mint ? undefined : r.mint)}
            className="grid w-full grid-cols-[minmax(0,1.6fr)_1fr_1fr_1fr_4.5rem_5.5rem] items-center gap-3 border-b px-2 py-2 text-left text-sm tabular hover:bg-accent/40"
          >
            <span className="flex min-w-0 items-center gap-2">
              <ChevronRight
                className={cn(
                  "size-3.5 shrink-0 text-muted-foreground transition-transform",
                  open === r.mint && "rotate-90",
                )}
              />
              {r.info?.icon ? (
                // eslint-disable-next-line @next/next/no-img-element -- remote token icons, not optimisable in a static export
                <img
                  src={r.info.icon}
                  alt=""
                  className="size-5 shrink-0 rounded-full bg-muted"
                  loading="lazy"
                  // a failed icon (rate limit, dead link) becomes a plain dot instead of a broken image
                  onError={(e) => (e.currentTarget.style.visibility = "hidden")}
                />
              ) : (
                <span className="size-5 shrink-0 rounded-full bg-muted" />
              )}
              <span className="max-w-[9rem] shrink-0 truncate font-medium">
                {r.info?.symbol ?? `${r.mint.slice(0, 4)}…`}
              </span>
              {r.info?.isVerified && (
                <BadgeCheck className="size-3.5 shrink-0 text-[#5aa9ff]" />
              )}
              {r.share != null && (
                <span className="ml-auto hidden h-1 w-16 shrink-0 overflow-hidden rounded-full bg-muted sm:block">
                  <span
                    className="block h-full bg-foreground/50"
                    style={{ width: `${r.share * 100}%` }}
                  />
                </span>
              )}
            </span>
            <span className="text-right">{num(r.amount, 4)}</span>
            <span className="text-right">
              {r.price != null ? price(r.price) : "—"}
            </span>
            <span className="text-right font-medium">
              {r.value != null ? (
                money(r.value)
              ) : (
                <span className="text-xs font-normal text-muted-foreground">
                  not valued
                </span>
              )}
            </span>
            <span
              className={cn(
                "text-right text-xs",
                r.change24h == null
                  ? "text-muted-foreground"
                  : r.change24h >= 0
                    ? "text-profit"
                    : "text-loss",
              )}
            >
              {pct(r.change24h, 1, true)}
            </span>
            <span className="text-right">
              <span
                className={cn(
                  "rounded border px-1.5 py-0.5 text-[11px] capitalize",
                  RISK_STYLE[r.risk.level],
                )}
              >
                {r.risk.level}
              </span>
            </span>
          </button>
          {open === r.mint && <TokenDetail r={r} />}
        </Fragment>
      ))}
      {unpriced.length > 0 && (
        <button
          onClick={() => setShowUnpriced((v) => !v)}
          className="mt-2 px-2 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          {showUnpriced ? "Hide" : "Show"} {unpriced.length} token
          {unpriced.length === 1 ? "" : "s"} without a usable price (spam,
          airdrops or under $50k liquidity)
        </button>
      )}
    </div>
  );
}

function TokenDetail({ r }: { r: Holding }) {
  const i = r.info;
  const a = i?.audit;
  const facts: [string, string][] = [
    [
      "Mint authority",
      a?.mintAuthorityDisabled == null
        ? "—"
        : a.mintAuthorityDisabled
          ? "Renounced"
          : "Active",
    ],
    [
      "Freeze authority",
      a?.freezeAuthorityDisabled == null
        ? "—"
        : a.freezeAuthorityDisabled
          ? "Renounced"
          : "Active",
    ],
    [
      "Top holders",
      a?.topHoldersPercentage == null
        ? "—"
        : `${a.topHoldersPercentage.toFixed(1)}%`,
    ],
    ["Holders", i?.holderCount == null ? "—" : i.holderCount.toLocaleString()],
    [
      "Liquidity",
      i?.liquidity == null ? "—" : money(i.liquidity, { compact: true }),
    ],
    ["Market cap", i?.mcap == null ? "—" : money(i.mcap, { compact: true })],
    [
      "Organic score",
      i?.organicScore == null
        ? "—"
        : `${Math.round(i.organicScore)} (${i.organicScoreLabel ?? "?"})`,
    ],
    [
      "First traded",
      i?.firstPool?.createdAt
        ? new Date(i.firstPool.createdAt).toLocaleDateString()
        : "—",
    ],
  ];
  return (
    <div className="grid gap-4 border-b bg-muted/20 px-4 py-3 text-sm md:grid-cols-[1fr_1.2fr]">
      <div>
        <div className="mb-1 font-medium">{i?.name || r.mint}</div>
        {r.risk.flags.length ? (
          <ul className="space-y-1 text-xs">
            {r.risk.flags.map((f) => (
              <li
                key={f.text}
                className={
                  f.level === "high"
                    ? "text-loss"
                    : f.level === "medium"
                      ? "text-amber-400"
                      : "text-muted-foreground"
                }
              >
                {f.level === "info" ? "·" : "▲"} {f.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-profit">
            No warning signs in the on-chain checks.
          </p>
        )}
        <a
          href={`https://solscan.io/token/${r.mint}`}
          target="_blank"
          rel="noreferrer noopener"
          className="mt-2 inline-flex items-center gap-1 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          {r.mint.slice(0, 6)}…{r.mint.slice(-6)} on Solscan{" "}
          <ExternalLink className="size-3" />
        </a>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs tabular">
        {facts.map(([k, v]) => (
          <Fragment key={k}>
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="text-right">{v}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
}
