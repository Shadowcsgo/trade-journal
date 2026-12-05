"use client";

import { useMemo } from "react";
import { PageHeader } from "@/components/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyJournal } from "@/components/empty-journal";
import { useJournal } from "@/hooks/use-journal";
import { edgeMap, MIN_GROUP, type EdgeDimension } from "@/core/journal/edge";
import { money, pnlClass } from "@/lib/format";
import { cn } from "@/lib/utils";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function EdgePage() {
  const { trades, loading } = useJournal();
  const m = useMemo(() => edgeMap(trades), [trades]);
  const header = (
    <PageHeader
      title="Your edge"
      description="Where your closed trades make and lose money. Times are your local time, at entry."
    />
  );
  if (loading) return header;
  if (!m.count)
    return (
      <>
        {header}
        <EmptyJournal />
      </>
    );

  return (
    <>
      {header}
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <Verdict tone="profit" label="Makes you the most" row={m.best} />
        <Verdict tone="loss" label="Costs you the most" row={m.worst} />
      </div>

      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Net P&L by weekday and hour</CardTitle>
        </CardHeader>
        <CardContent>
          <Heatmap grid={m.grid} />
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {m.dims.map((d) => (
          <DimensionCard key={d.id} dim={d} />
        ))}
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        {m.count} closed trades. Groups with fewer than {MIN_GROUP} trades are
        faded and never called best or worst.
      </p>
    </>
  );
}

function Verdict({
  tone,
  label,
  row,
}: {
  tone: "profit" | "loss";
  label: string;
  row?: { key: string; dim: string; n: number; net: number; winRate: number };
}) {
  return (
    <div
      className={cn(
        "rounded-xl border p-4",
        tone === "profit"
          ? "border-profit/40 bg-profit/[0.06]"
          : "border-loss/40 bg-loss/[0.06]",
      )}
    >
      <div className="text-xs text-muted-foreground">{label}</div>
      {row ? (
        <>
          <div
            className={cn(
              "text-xl font-semibold",
              tone === "profit" ? "text-profit" : "text-loss",
            )}
          >
            {row.key}{" "}
            <span className="text-sm font-normal text-muted-foreground">
              · {row.dim.toLowerCase()}
            </span>
          </div>
          <div className="text-sm tabular">
            {money(row.net, { sign: true })} over {row.n} trades ·{" "}
            {Math.round(row.winRate * 100)}% win rate
          </div>
        </>
      ) : (
        <div className="text-sm text-muted-foreground">
          No group with {MIN_GROUP}+ trades stands out yet.
        </div>
      )}
    </div>
  );
}

function Heatmap({ grid }: { grid: { net: number; n: number }[][] }) {
  const max = Math.max(1, ...grid.flat().map((c) => Math.abs(c.net)));
  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-[640px] grid-cols-[2.5rem_repeat(24,1fr)] gap-[3px] text-[10px]">
        <span />
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} className="text-center text-muted-foreground">
            {h % 3 === 0 ? h : ""}
          </span>
        ))}
        {grid.map((row, d) => (
          <Row key={d} day={DAYS[d]} row={row} max={max} />
        ))}
      </div>
    </div>
  );
}

function Row({
  day,
  row,
  max,
}: {
  day: string;
  row: { net: number; n: number }[];
  max: number;
}) {
  return (
    <>
      <span className="self-center text-muted-foreground">{day}</span>
      {row.map((c, h) => (
        <div
          key={h}
          title={
            c.n
              ? `${day} ${h}:00 · ${c.n} trade${c.n === 1 ? "" : "s"} · ${money(c.net, { sign: true })}`
              : `${day} ${h}:00 · no trades`
          }
          className="aspect-square rounded-[3px] bg-muted/40"
          style={
            c.n
              ? {
                  background: `color-mix(in oklab, var(--${c.net >= 0 ? "profit" : "loss"}) ${Math.round(20 + 80 * Math.sqrt(Math.abs(c.net) / max))}%, transparent)`,
                }
              : undefined
          }
        />
      ))}
    </>
  );
}

function DimensionCard({ dim }: { dim: EdgeDimension }) {
  // long lists: the 5 best and 5 worst
  const rows =
    dim.rows.length > 10 && (dim.id === "symbolSide" || dim.id === "symbol")
      ? [...dim.rows.slice(0, 5), ...dim.rows.slice(-5)]
      : dim.rows;
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.net)));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{dim.title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1.5">
        <div className="grid grid-cols-[minmax(4rem,7rem)_minmax(3rem,1fr)_5.5rem_2.5rem_2rem] gap-2 text-[11px] text-muted-foreground">
          <span />
          <span />
          <span className="text-right">Net</span>
          <span className="text-right">Win</span>
          <span className="text-right">n</span>
        </div>
        {rows.map((r) => (
          <div
            key={r.key}
            className={cn(
              "grid grid-cols-[minmax(4rem,7rem)_minmax(3rem,1fr)_5.5rem_2.5rem_2rem] items-center gap-2 text-xs tabular",
              r.n < MIN_GROUP && "opacity-50",
            )}
          >
            <span className="truncate">{r.key}</span>
            <div className="relative h-2 rounded-full bg-muted/50">
              <div className="absolute inset-y-0 left-1/2 w-px bg-border" />
              <div
                className={cn(
                  "absolute inset-y-0 rounded-full",
                  r.net >= 0 ? "left-1/2 bg-profit" : "right-1/2 bg-loss",
                )}
                style={{ width: `${(Math.abs(r.net) / max) * 50}%` }}
              />
            </div>
            <span className={cn("text-right", pnlClass(r.net))}>
              {money(r.net, { sign: true })}
            </span>
            <span className="text-right">{Math.round(r.winRate * 100)}%</span>
            <span className="text-right text-muted-foreground">{r.n}</span>
          </div>
        ))}
        {dim.rows.length > rows.length && (
          <p className="pt-1 text-[11px] text-muted-foreground">
            Best 5 and worst 5 of {dim.rows.length}.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
