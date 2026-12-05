"use client";

import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Download, Pencil, Plus, Trash2, X } from "lucide-react";
import { PageHeader } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { IssueBadges } from "@/components/issue-badges";
import { DemoNotice, EmptyJournal } from "@/components/empty-journal";
import { TradeFormDialog } from "@/components/trade-form";
import { useJournal } from "@/hooks/use-journal";
import { db } from "@/storage/db";
import { ISSUE_INFO, type IssueCode } from "@/core/journal/discipline";
import {
  avgExitPrice,
  closeTime,
  closedQty,
  exitGross,
  netPnl,
  outcome,
  plannedRR,
  realizedNet,
  rMultiple,
  status,
} from "@/core/journal/pnl";
import type { Level, Trade } from "@/core/journal/schema";
import { dateTime, money, num, price, pnlClass } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function TradesPage() {
  return (
    <Suspense>
      <TradesInner />
    </Suspense>
  );
}

const selectCls =
  "h-8 rounded-lg border border-input bg-input/30 px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

function LevelCell({ l, kind }: { l: Level; kind: "sl" | "tp" }) {
  if (l.status === "set") return <>{price(l.price)}</>;
  if (l.status === "unknown")
    return (
      <span className="text-muted-foreground" title="Not in imported data">
        ?
      </span>
    );
  return (
    <span
      className={
        kind === "sl" ? "font-semibold text-[#ff8f8f]" : "text-warning"
      }
    >
      {kind === "sl" ? "NONE" : "none"}
    </span>
  );
}

function TradesInner() {
  const { trades, issues, loading, demoCount } = useJournal();
  const params = useSearchParams();
  const router = useRouter();
  const issueFilter = (params.get("issue") as IssueCode | null) ?? "";
  const [q, setQ] = useState("");
  const [side, setSide] = useState("");
  const [result, setResult] = useState("");
  const [editing, setEditing] = useState<Trade | undefined>();
  const [formOpen, setFormOpen] = useState(false);

  const rows = useMemo(
    () =>
      [...trades]
        .sort((a, b) => closeTime(b) - closeTime(a))
        .filter(
          (t) =>
            !q ||
            t.symbol.includes(q.toUpperCase()) ||
            t.notes?.toLowerCase().includes(q.toLowerCase()),
        )
        .filter((t) => !side || t.side === side)
        .filter((t) => {
          if (!result) return true;
          const st = status(t);
          if (result === "open" || result === "partial") return st === result;
          const n = netPnl(t);
          return n !== undefined && outcome(n) === result;
        })
        .filter(
          (t) =>
            !issueFilter ||
            (issues.get(t.id) ?? []).some((i) => i.code === issueFilter),
        ),
    [trades, q, side, result, issueFilter, issues],
  );

  const totalRealized = rows.reduce((a, t) => a + realizedNet(t), 0);

  function setIssue(v: string) {
    const sp = new URLSearchParams(params.toString());
    if (v) sp.set("issue", v);
    else sp.delete("issue");
    router.replace(`/trades${sp.size ? `?${sp}` : ""}`);
  }

  async function remove(t: Trade) {
    await db.trades.delete(t.id);
    toast(`Deleted ${t.symbol} trade`, {
      action: { label: "Undo", onClick: () => db.trades.put(t) },
    });
  }

  /** One row per exit (position_id groups them) so a re-import reproduces partial closes exactly. */
  function exportCsv() {
    const head =
      "position_id,symbol,side,entry_price,quantity,entry_time,exit_price,exit_time,fees,pnl,funding,stop_loss,take_profit,leverage,notes";
    const esc = (v: unknown) =>
      v === undefined || v === "" ? "" : `"${String(v).replace(/"/g, '""')}"`;
    const lvl = (l: Level) => (l.status === "set" ? l.price : "");
    const lines: string[] = [];
    for (const t of rows) {
      const common = (qty: number, extra: unknown[]) =>
        [
          t.id,
          t.symbol,
          t.side,
          t.entryPrice,
          qty,
          new Date(t.entryTime).toISOString(),
          ...extra,
          lvl(t.stopLoss),
          lvl(t.takeProfit),
          t.leverage,
          t.notes,
        ]
          .map(esc)
          .join(",");
      if (!t.exits.length)
        lines.push(
          common(t.quantity, ["", "", t.entryFee, "", t.funding ?? 0]),
        );
      t.exits.forEach((e, i) =>
        lines.push(
          common(e.quantity, [
            e.price,
            new Date(e.time).toISOString(),
            e.fee + (i === 0 ? t.entryFee : 0),
            exitGross(t, e),
            i === 0 ? (t.funding ?? 0) : 0,
          ]),
        ),
      );
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([`${head}\n${lines.join("\n")}`], { type: "text/csv" }),
    );
    a.download = `trades-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const openNew = () => {
    setEditing(undefined);
    setFormOpen(true);
  };
  const anyFilter = q || side || result || issueFilter;

  return (
    <>
      <PageHeader
        title="Trades"
        description="Hover a badge to see what was flagged and why. “?” = not in imported data."
        actions={
          <>
            <Button
              variant="outline"
              onClick={exportCsv}
              disabled={!rows.length}
            >
              <Download /> Export CSV
            </Button>
            <Button onClick={openNew}>
              <Plus /> Add trade
            </Button>
          </>
        }
      />
      <DemoNotice count={demoCount} />

      {!loading && !trades.length ? (
        <EmptyJournal onAdd={openNew} />
      ) : (
        <Card>
          <CardContent>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <Input
                placeholder="Search symbol or notes"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="w-52"
              />
              <select
                className={selectCls}
                value={side}
                onChange={(e) => setSide(e.target.value)}
                aria-label="Side"
              >
                <option value="">All sides</option>
                <option value="long">Long</option>
                <option value="short">Short</option>
              </select>
              <select
                className={selectCls}
                value={result}
                onChange={(e) => setResult(e.target.value)}
                aria-label="Result"
              >
                <option value="">All results</option>
                <option value="win">Winners</option>
                <option value="loss">Losers</option>
                <option value="breakeven">Break-even</option>
                <option value="partial">Partially closed</option>
                <option value="open">Open</option>
              </select>
              <select
                className={selectCls}
                value={issueFilter}
                onChange={(e) => setIssue(e.target.value)}
                aria-label="Issue"
              >
                <option value="">Any issue</option>
                {(Object.keys(ISSUE_INFO) as IssueCode[]).map((c) => (
                  <option key={c} value={c}>
                    {ISSUE_INFO[c].title}
                  </option>
                ))}
              </select>
              {anyFilter && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setQ("");
                    setSide("");
                    setResult("");
                    setIssue("");
                  }}
                >
                  <X /> Clear
                </Button>
              )}
              <span className="ml-auto text-sm text-muted-foreground tabular">
                {rows.length} trades · realised{" "}
                <span className={pnlClass(totalRealized)}>
                  {money(totalRealized, { sign: true })}
                </span>
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    {[
                      "Opened",
                      "Last exit",
                      "Symbol",
                      "Side",
                      "Status",
                      "Entry",
                      "Avg exit",
                      "Closed / size",
                      "SL",
                      "TP",
                      "Plan R:R",
                      "Result",
                      "Net P&L",
                      "Issues",
                      "",
                    ].map((h, i) => (
                      <th
                        key={i}
                        className={cn(
                          "py-2 pr-3 font-normal whitespace-nowrap",
                          i >= 5 && i <= 12 && "text-right",
                        )}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => {
                    const st = status(t);
                    const n = netPnl(t);
                    const rr = plannedRR(t);
                    const r = rMultiple(t);
                    return (
                      <tr
                        key={t.id}
                        className={cn(
                          "border-b last:border-0 hover:bg-muted/30",
                          t.stopLoss.status === "none" && "bg-critical/[0.04]",
                        )}
                      >
                        <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground tabular">
                          {dateTime(t.entryTime)}
                        </td>
                        <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground tabular">
                          {t.exits.length ? dateTime(closeTime(t)) : "—"}
                        </td>
                        <td className="py-2 pr-3 font-medium">
                          {t.symbol}
                          {t.source === "demo" && (
                            <span className="ml-1.5 rounded bg-chart-1/20 px-1 text-[10px] text-chart-1">
                              demo
                            </span>
                          )}
                        </td>
                        <td
                          className={cn(
                            "py-2 pr-3 capitalize",
                            t.side === "long" ? "text-profit" : "text-loss",
                          )}
                        >
                          {t.side}
                        </td>
                        <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground">
                          {st}
                          {t.exits.some((e) => e.kind === "liquidation") && (
                            <span className="ml-1 text-[#ff8f8f]">
                              · liquidated
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-right tabular">
                          {price(t.entryPrice)}
                        </td>
                        <td className="py-2 pr-3 text-right tabular">
                          {price(avgExitPrice(t))}
                        </td>
                        <td className="py-2 pr-3 text-right whitespace-nowrap tabular">
                          {num(closedQty(t))} / {num(t.quantity)}
                        </td>
                        <td className="py-2 pr-3 text-right tabular">
                          <LevelCell l={t.stopLoss} kind="sl" />
                        </td>
                        <td className="py-2 pr-3 text-right tabular">
                          <LevelCell l={t.takeProfit} kind="tp" />
                        </td>
                        <td className="py-2 pr-3 text-right tabular">
                          {rr !== undefined ? (
                            `1:${rr.toFixed(2)}`
                          ) : (
                            <span className="text-muted-foreground">n/a</span>
                          )}
                        </td>
                        <td
                          className={cn(
                            "py-2 pr-3 text-right tabular",
                            pnlClass(r),
                          )}
                        >
                          {r !== undefined ? (
                            `${r >= 0 ? "+" : "−"}${Math.abs(r).toFixed(2)}R`
                          ) : (
                            <span className="text-muted-foreground">n/a</span>
                          )}
                        </td>
                        <td
                          className={cn(
                            "py-2 pr-3 text-right font-medium whitespace-nowrap tabular",
                            pnlClass(n ?? realizedNet(t)),
                          )}
                        >
                          {n !== undefined
                            ? money(n, { sign: true })
                            : st === "partial"
                              ? `${money(realizedNet(t), { sign: true })} so far`
                              : "open"}
                        </td>
                        <td className="py-2 pr-3">
                          <IssueBadges issues={issues.get(t.id) ?? []} />
                        </td>
                        <td className="py-2 whitespace-nowrap">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Edit"
                            onClick={() => {
                              setEditing(t);
                              setFormOpen(true);
                            }}
                          >
                            <Pencil />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Delete"
                            onClick={() => remove(t)}
                          >
                            <Trash2 />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!rows.length && (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  No trades match these filters.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}
      <TradeFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        trade={editing}
      />
    </>
  );
}
