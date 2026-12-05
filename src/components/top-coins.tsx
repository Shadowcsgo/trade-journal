"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fetchTopCoins, type Coin } from "@/data/top-coins";
import { pct, pnlClass, price } from "@/lib/format";
import { cn } from "@/lib/utils";

const compact = (n: number) =>
  new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n);

/** CoinGecko's free tier allows a handful of calls a minute: refresh once a minute. */
const REFRESH_MS = 60_000;

function Spark({ data, up }: { data: number[]; up: boolean }) {
  if (data.length < 2) return <span className="w-20" />;
  // ~168 hourly points: thin to ~42 so the path stays light
  const pts = data.filter((_, i) => i % 4 === 0 || i === data.length - 1);
  const lo = Math.min(...pts);
  const hi = Math.max(...pts);
  const d = pts
    .map(
      (v, i) =>
        `${i ? "L" : "M"}${((i / (pts.length - 1)) * 80).toFixed(1)},${(hi === lo ? 12 : 22 - ((v - lo) / (hi - lo)) * 20).toFixed(1)}`,
    )
    .join("");
  return (
    <svg viewBox="0 0 80 24" className="h-6 w-20 shrink-0" aria-hidden>
      <path
        d={d}
        fill="none"
        strokeWidth={1.25}
        className={up ? "stroke-profit" : "stroke-loss"}
      />
    </svg>
  );
}

export function TopCoins({ n = 25 }: { n?: number }) {
  const [state, setState] = useState<{
    coins?: Coin[];
    at?: number;
    error?: string;
  }>({});
  useEffect(() => {
    let off = false;
    const load = () =>
      fetchTopCoins(n)
        .then((coins) => !off && setState({ coins, at: Date.now() }))
        .catch(
          (e: Error) => !off && setState((s) => ({ ...s, error: e.message })),
        );
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      off = true;
      clearInterval(id);
    };
  }, [n]);

  const { coins, at, error } = state;
  return (
    <Card className="mb-4">
      <CardHeader className="flex flex-row items-baseline justify-between gap-2">
        <CardTitle>Top {n} crypto</CardTitle>
        <span className="text-xs text-muted-foreground">
          {error && coins
            ? "Update failed, showing last prices · "
            : at
              ? `By market cap · ${new Date(at).toLocaleTimeString()} · `
              : "By market cap · "}
          {/* attribution required by CoinGecko's API terms (4.3) */}
          <a
            href="https://www.coingecko.com"
            target="_blank"
            rel="noopener noreferrer"
            className="underline-offset-2 hover:underline"
          >
            Powered by CoinGecko
          </a>
        </span>
      </CardHeader>
      <CardContent>
        {!coins ? (
          <p className="text-sm text-muted-foreground">
            {error ? `Couldn't load prices: ${error}` : "Loading…"}
          </p>
        ) : (
          <div className="grid gap-x-8 lg:grid-cols-2">
            {[
              coins.slice(0, Math.ceil(coins.length / 2)),
              coins.slice(Math.ceil(coins.length / 2)),
            ].map((col, k) => (
              <div key={k}>
                <div className="grid grid-cols-[1.5rem_minmax(0,1fr)_6rem_4.5rem_4.5rem_4.5rem_5rem] items-center gap-2 border-b pb-1.5 text-[11px] text-muted-foreground">
                  <span>#</span>
                  <span>Coin</span>
                  <span className="text-right">Price</span>
                  <span className="text-right">24h</span>
                  <span className="text-right">7d</span>
                  <span className="text-right">Mkt cap</span>
                  <span className="text-right">7 days</span>
                </div>
                {col.map((c) => (
                  <div
                    key={c.id}
                    className="grid grid-cols-[1.5rem_minmax(0,1fr)_6rem_4.5rem_4.5rem_4.5rem_5rem] items-center gap-2 border-b py-1.5 text-sm tabular last:border-0"
                  >
                    <span className="text-xs text-muted-foreground">
                      {c.rank ?? "—"}
                    </span>
                    <span className="flex min-w-0 items-center gap-2">
                      {c.image ? (
                        // eslint-disable-next-line @next/next/no-img-element -- remote coin icons, not optimisable in a static export
                        <img
                          src={c.image}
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
                      <span className="font-medium">{c.symbol}</span>
                      <span className="hidden min-w-0 truncate text-xs text-muted-foreground sm:inline">
                        {c.name}
                      </span>
                    </span>
                    <span className="text-right">
                      {c.price != null ? price(c.price) : "—"}
                    </span>
                    <span
                      className={cn(
                        "text-right text-xs",
                        pnlClass(c.change24h),
                      )}
                    >
                      {pct(c.change24h, 1, true)}
                    </span>
                    <span
                      className={cn("text-right text-xs", pnlClass(c.change7d))}
                    >
                      {pct(c.change7d, 1, true)}
                    </span>
                    <span className="text-right text-xs text-muted-foreground">
                      {c.marketCap != null ? `$${compact(c.marketCap)}` : "—"}
                    </span>
                    <span className="flex justify-end">
                      <Spark
                        data={c.spark}
                        up={(c.spark.at(-1) ?? 0) >= (c.spark[0] ?? 0)}
                      />
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
