"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ShieldAlert } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PositionsTable } from "@/components/live-account";
import { useHoldings, RISK_STYLE } from "@/components/wallet/holdings";
import { usePositions } from "@/hooks/use-live-account";
import { shortAddr } from "@/core/wallet/activity";
import { money, num, pct, pnlClass, price } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Categorical slots (dark-surface steps), in fixed order. Perps and "Other" keep their own colours. */
const SLOTS = [
  "#338ced",
  "#e76624",
  "#00a888",
  "#d28e05",
  "#e24d8b",
  "#0aac23",
];
const PERPS_COLOR = "#9887ef";
const OTHER_COLOR = "#6b6b6b";
/** Snapshots for the value-over-time line: at most one per this interval, this many kept. */
const SNAP_EVERY_MS = 10 * 60_000;
const SNAP_MAX = 2000;

type Snap = { t: number; v: number };
const snapKey = (a: string) => `portfolio-history:${a}`;
const NO_SNAPS: Snap[] = [];
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
const parsed = new Map<string, { raw: string | null; list: Snap[] }>();

/** Saved snapshots for a wallet; the same array back until storage changes (useSyncExternalStore needs that). */
function readSnaps(address: string): Snap[] {
  const raw = localStorage.getItem(snapKey(address));
  const hit = parsed.get(address);
  if (hit && hit.raw === raw) return hit.list;
  let list: Snap[] = [];
  try {
    const j = JSON.parse(raw ?? "[]");
    if (Array.isArray(j))
      list = j.filter(
        (x): x is Snap => typeof x?.t === "number" && typeof x?.v === "number",
      );
  } catch {}
  parsed.set(address, { raw, list });
  return list;
}

/** Records the total now and then, so the value-over-time line fills in as the dashboard is used. */
function useHistory(address: string, total: number | undefined) {
  const saved = useSyncExternalStore(
    subscribe,
    () => readSnaps(address),
    () => NO_SNAPS,
  );
  useEffect(() => {
    if (total == null) return;
    const list = readSnaps(address);
    const last = list.at(-1);
    if (last && Date.now() - last.t < SNAP_EVERY_MS) return;
    localStorage.setItem(
      snapKey(address),
      JSON.stringify([...list, { t: Date.now(), v: total }].slice(-SNAP_MAX)),
    );
    listeners.forEach((f) => f());
  }, [address, total]);
  return saved;
}

function HistoryLine({ data }: { data: Snap[] }) {
  const [hover, setHover] = useState<number>();
  if (data.length < 2)
    return (
      <p className="text-xs text-muted-foreground">
        Value over time builds up from here: one point every 10 minutes while
        the dashboard is open.
      </p>
    );
  const W = 600;
  const H = 80;
  const t0 = data[0].t;
  const t1 = data.at(-1)!.t;
  const lo = Math.min(...data.map((d) => d.v));
  const hi = Math.max(...data.map((d) => d.v));
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * W;
  const y = (v: number) =>
    hi === lo ? H / 2 : H - 4 - ((v - lo) / (hi - lo)) * (H - 8);
  const d = data
    .map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`)
    .join("");
  const up = data.at(-1)!.v >= data[0].v;
  const h = hover != null ? data[hover] : undefined;
  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="h-20 w-full"
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const t = t0 + ((e.clientX - r.left) / r.width) * (t1 - t0);
          let best = 0;
          for (let i = 1; i < data.length; i++)
            if (Math.abs(data[i].t - t) < Math.abs(data[best].t - t)) best = i;
          setHover(best);
        }}
        onMouseLeave={() => setHover(undefined)}
      >
        <path
          d={`${d}L${W},${H}L0,${H}Z`}
          className={up ? "fill-profit/10" : "fill-loss/10"}
        />
        <path
          d={d}
          fill="none"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          className={up ? "stroke-profit" : "stroke-loss"}
        />
        {h && (
          <line
            x1={x(h.t)}
            x2={x(h.t)}
            y1={0}
            y2={H}
            vectorEffect="non-scaling-stroke"
            className="stroke-muted-foreground/60"
          />
        )}
      </svg>
      {h && (
        <div className="pointer-events-none absolute top-0 right-0 rounded-md border bg-popover px-2 py-1 text-xs tabular shadow">
          {money(h.v)} ·{" "}
          {new Date(h.t).toLocaleString("en-GB", {
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </div>
      )}
    </div>
  );
}

/** Everything the wallet holds, in one place: spot tokens + perp positions, how it's split, and how it's moving. */
export function Portfolio({ address }: { address: string }) {
  const h = useHoldings(address, 120_000);
  const pos = usePositions(address);

  const priced = useMemo(
    () => (h?.rows ?? []).filter((r) => r.value != null),
    [h],
  );
  const spot = h?.total;
  const perps = pos?.data?.reduce((s, p) => s + p.valueUsd, 0);
  const upnl = pos?.data?.reduce((s, p) => s + p.pnlUsd, 0);
  const total = spot != null && perps != null ? spot + perps : undefined;
  // what the priced spot tokens were worth 24h ago, from each token's own 24h move
  const change24 = priced.reduce((s, r) => {
    if (r.change24h == null) return s;
    return s + r.value! - r.value! / (1 + r.change24h / 100);
  }, 0);
  const change24Pct =
    spot && spot - change24 ? (change24 / (spot - change24)) * 100 : undefined;
  const history = useHistory(address, total);

  const slices = useMemo(() => {
    if (total == null || total <= 0) return [];
    const top = priced.slice(0, SLOTS.length);
    const rest = priced.slice(SLOTS.length).reduce((s, r) => s + r.value!, 0);
    return [
      ...top.map((r, i) => ({
        key: r.mint,
        label: r.info?.symbol ?? shortAddr(r.mint),
        value: r.value!,
        color: SLOTS[i],
      })),
      ...(rest > 0
        ? [{ key: "other", label: "Other", value: rest, color: OTHER_COLOR }]
        : []),
      ...(perps
        ? [{ key: "perps", label: "Perps", value: perps, color: PERPS_COLOR }]
        : []),
    ].filter((s) => s.value > 0);
  }, [priced, perps, total]);

  const noSl = pos?.data?.filter((p) => !p.hasStopLoss) ?? [];
  const unpriced = (h?.rows?.length ?? 0) - priced.length;
  const loading = (x: unknown, failed?: string) =>
    x != null ? undefined : failed ? "—" : "…";

  return (
    <Card className="mb-4">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle>Portfolio</CardTitle>
          <div className="text-xs text-muted-foreground">
            {shortAddr(address)} · spot wallet + Jupiter Perps
          </div>
        </div>
        <Link
          href="/wallet"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Wallet details
        </Link>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
          <div className="col-span-2 md:col-span-1">
            <div className="text-xs text-muted-foreground">Total</div>
            <div className="text-2xl font-semibold tabular">
              {total != null
                ? money(total)
                : (loading(total, h?.error ?? pos?.error) ?? "")}
            </div>
          </div>
          <Fig
            label="24h (spot)"
            value={
              spot != null
                ? money(change24, { sign: true })
                : (loading(spot, h?.error) ?? "")
            }
            sub={change24Pct != null ? pct(change24Pct, 2, true) : undefined}
            className={spot != null ? pnlClass(change24) : undefined}
          />
          <Fig
            label="Spot"
            value={spot != null ? money(spot) : (loading(spot, h?.error) ?? "")}
            sub={
              h?.rows
                ? `${priced.length} token${priced.length === 1 ? "" : "s"}${unpriced ? ` · ${unpriced} not valued` : ""}`
                : undefined
            }
          />
          <Fig
            label="Perps"
            value={
              perps != null ? money(perps) : (loading(perps, pos?.error) ?? "")
            }
            sub={pos?.data ? `${pos.data.length} open` : undefined}
          />
          <Fig
            label="Unrealised P&L"
            value={
              upnl != null
                ? money(upnl, { sign: true })
                : (loading(upnl, pos?.error) ?? "")
            }
            className={pnlClass(upnl)}
          />
        </div>

        {total != null && <HistoryLine data={history} />}

        {slices.length > 0 && total != null && (
          <div>
            <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded">
              {slices.map((s) => (
                <div
                  key={s.key}
                  title={`${s.label}: ${money(s.value)} (${pct((s.value / total) * 100, 1)})`}
                  className="h-full first:rounded-l last:rounded-r"
                  style={{
                    width: `${(s.value / total) * 100}%`,
                    background: s.color,
                    minWidth: 2,
                  }}
                />
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {slices.map((s) => (
                <span key={s.key} className="flex items-center gap-1.5">
                  <span
                    className="size-2.5 rounded-sm"
                    style={{ background: s.color }}
                  />
                  <span className="font-medium">{s.label}</span>
                  <span className="text-muted-foreground tabular">
                    {pct((s.value / total) * 100, 1)}
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}

        {h?.error ? (
          <p className="text-sm text-destructive">
            Couldn&apos;t load holdings.{" "}
            <button onClick={h.retry} className="underline underline-offset-2">
              Retry
            </button>
          </p>
        ) : priced.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-3 font-normal">Token</th>
                  <th className="py-2 pr-3 text-right font-normal">Amount</th>
                  <th className="py-2 pr-3 text-right font-normal">Price</th>
                  <th className="py-2 pr-3 text-right font-normal">Value</th>
                  <th className="py-2 pr-3 text-right font-normal">24h</th>
                  <th className="py-2 pr-3 text-right font-normal">Share</th>
                  <th className="py-2 text-right font-normal">Risk</th>
                </tr>
              </thead>
              <tbody>
                {priced.slice(0, 10).map((r) => (
                  <tr key={r.mint} className="border-b last:border-0">
                    <td className="py-2 pr-3">
                      <span className="flex items-center gap-2">
                        {r.info?.icon ? (
                          // eslint-disable-next-line @next/next/no-img-element -- remote token icons, not optimisable in a static export
                          <img
                            src={r.info.icon}
                            alt=""
                            className="size-5 shrink-0 rounded-full bg-muted"
                            loading="lazy"
                            onError={(e) =>
                              (e.currentTarget.style.visibility = "hidden")
                            }
                          />
                        ) : (
                          <span className="size-5 shrink-0 rounded-full bg-muted" />
                        )}
                        <span className="font-medium">
                          {r.info?.symbol ?? shortAddr(r.mint)}
                        </span>
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-right tabular">
                      {num(r.amount, 4)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular">
                      {r.price != null ? price(r.price) : "—"}
                    </td>
                    <td className="py-2 pr-3 text-right font-medium tabular">
                      {money(r.value)}
                    </td>
                    <td
                      className={cn(
                        "py-2 pr-3 text-right tabular",
                        pnlClass(r.change24h),
                      )}
                    >
                      {pct(r.change24h, 1, true)}
                    </td>
                    <td className="py-2 pr-3 text-right text-muted-foreground tabular">
                      {total ? pct((r.value! / total) * 100, 1) : "—"}
                    </td>
                    <td className="py-2 text-right">
                      <span
                        className={cn(
                          "rounded border px-1.5 py-0.5 text-[11px] capitalize",
                          RISK_STYLE[r.risk.level],
                        )}
                      >
                        {r.risk.level}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {priced.length > 10 && (
              <Link
                href="/wallet"
                className="mt-2 inline-block text-xs text-muted-foreground underline underline-offset-2"
              >
                {priced.length - 10} more tokens
              </Link>
            )}
          </div>
        ) : !h ? (
          <p className="text-sm text-muted-foreground">Loading holdings…</p>
        ) : null}

        {noSl.length > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-loss/40 bg-loss/[0.06] px-3 py-2 text-sm text-loss">
            <ShieldAlert className="size-4 shrink-0" />
            {noSl.map((p) => `${p.symbol} ${p.side}`).join(", ")}{" "}
            {noSl.length === 1 ? "has" : "have"} no stop loss.
          </div>
        )}
        {pos?.data && pos.data.length > 0 && (
          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">
              Open positions
            </div>
            <PositionsTable positions={pos.data} />
          </div>
        )}
        {pos?.error && !pos.data && (
          <p className="text-xs text-muted-foreground">
            Couldn&apos;t load perp positions: {pos.error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function Fig({
  label,
  value,
  sub,
  className,
}: {
  label: string;
  value: string;
  sub?: string;
  className?: string;
}) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("text-lg font-semibold tabular", className)}>
        {value}
      </div>
      {sub && (
        <div className="text-xs text-muted-foreground tabular">{sub}</div>
      )}
    </div>
  );
}
