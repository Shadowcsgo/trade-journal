"use client";

import Link from "next/link";
import { HelpCircle, OctagonAlert } from "lucide-react";
import {
  ISSUE_INFO,
  type Issue,
  type IssueCode,
} from "@/core/journal/discipline";
import type { Stats } from "@/core/journal/stats";
import { money } from "@/lib/format";
import { SEVERITY_STYLE, SeverityIcon } from "./issue-badges";
import { cn } from "@/lib/utils";

/** Confirmed missing stops → red banner. Unknown stops → neutral data-quality note. Never conflated. */
export function StopLossBanner({ stats }: { stats: Stats }) {
  return (
    <>
      {stats.stopNone > 0 && (
        <div
          role="alert"
          className="mb-4 flex gap-3 rounded-xl border border-critical/50 bg-critical/10 p-4"
        >
          <OctagonAlert className="mt-0.5 size-5 shrink-0 text-[#ff8f8f]" />
          <div className="text-sm">
            <p className="font-semibold text-[#ffb3b3]">
              Do not trade without a stop loss. {stats.stopNone} of your{" "}
              {stats.closedCount} closed trades had none.
            </p>
            <p className="mt-1 text-foreground/80">
              Those trades netted{" "}
              <b className={stats.noStopNet >= 0 ? "text-profit" : "text-loss"}>
                {money(stats.noStopNet, { sign: true })}
              </b>
              ; trades with a recorded stop netted{" "}
              <b
                className={stats.withStopNet >= 0 ? "text-profit" : "text-loss"}
              >
                {money(stats.withStopNet, { sign: true })}
              </b>
              . Without a stop your risk is undefined, so R-multiples and
              planned R:R can&apos;t be measured.{" "}
              <Link
                href="/trades?issue=NO_SL"
                className="underline underline-offset-2 hover:text-foreground"
              >
                Review them →
              </Link>
            </p>
          </div>
        </div>
      )}
      {stats.stopUnknown > 0 && (
        <div className="mb-4 flex gap-3 rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
          <HelpCircle className="mt-0.5 size-4 shrink-0" />
          <p>
            {stats.stopUnknown} closed trade(s) were imported without stop-loss
            data, so we can&apos;t tell whether a stop was used. They
            aren&apos;t counted as rule breaks.{" "}
            <Link
              href="/trades?issue=SL_UNKNOWN"
              className="underline underline-offset-2 hover:text-foreground"
            >
              Record their stops →
            </Link>
          </p>
        </div>
      )}
    </>
  );
}

export function DisciplineSummary({
  issues,
  total,
}: {
  issues: Map<string, Issue[]>;
  total: number;
}) {
  const counts = new Map<IssueCode, number>();
  for (const list of issues.values())
    for (const i of list) counts.set(i.code, (counts.get(i.code) ?? 0) + 1);
  const order = { critical: 0, serious: 1, warning: 2, info: 3 } as const;
  const rows = [...counts.entries()].sort(
    (a, b) =>
      order[ISSUE_INFO[a[0]].severity] - order[ISSUE_INFO[b[0]].severity] ||
      b[1] - a[1],
  );
  const clean = [...issues.values()].filter((l) =>
    l.every((i) => i.severity === "info"),
  ).length;

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-muted-foreground">
          Trades with no rule breaks
        </span>
        <span className="font-semibold tabular">
          {clean}/{total}
        </span>
      </div>
      {rows.length === 0 && (
        <p className="text-sm text-muted-foreground">No issues found.</p>
      )}
      {rows.map(([code, n]) => {
        const info = ISSUE_INFO[code];
        return (
          <Link
            key={code}
            href={`/trades?issue=${code}`}
            className={cn(
              "flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-opacity hover:opacity-85",
              SEVERITY_STYLE[info.severity],
            )}
          >
            <SeverityIcon severity={info.severity} className="size-4" />
            <span className="flex-1 font-medium">
              {info.title}
              {info.kind !== "rule" && (
                <span className="ml-1.5 text-[11px] font-normal opacity-70">
                  ({info.kind === "data" ? "missing data" : "heuristic"})
                </span>
              )}
            </span>
            <span className="tabular">{n}</span>
          </Link>
        );
      })}
    </div>
  );
}
