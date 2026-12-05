"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dayKey } from "@/core/journal/stats";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

type DayMap = Map<string, { net: number; trades: number }>;

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Diverging fill: intensity scales with |P&L| relative to the biggest day in view. */
function cellStyle(net: number, max: number): React.CSSProperties {
  if (!net || !max) return {};
  const a = 0.14 + 0.6 * Math.min(1, Math.abs(net) / max);
  return {
    backgroundColor:
      net > 0 ? `rgba(34,181,115,${a})` : `rgba(230,103,103,${a})`,
  };
}

export function MonthCalendar({
  byDay,
  initial,
}: {
  byDay: DayMap;
  initial?: Date;
}) {
  const [cursor, setCursor] = useState(() => {
    const d = initial ?? new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const { weeks, monthNet, monthTrades, max, greenDays, redDays } =
    useMemo(() => {
      const y = cursor.getFullYear();
      const m = cursor.getMonth();
      const first = new Date(y, m, 1);
      const offset = (first.getDay() + 6) % 7; // Monday-first
      const daysInMonth = new Date(y, m + 1, 0).getDate();
      const cells: (Date | null)[] = Array(offset).fill(null);
      for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(y, m, d));
      while (cells.length % 7) cells.push(null);
      const weeks: (Date | null)[][] = [];
      for (let i = 0; i < cells.length; i += 7)
        weeks.push(cells.slice(i, i + 7));
      let monthNet = 0,
        monthTrades = 0,
        max = 0,
        greenDays = 0,
        redDays = 0;
      for (const c of cells) {
        if (!c) continue;
        const v = byDay.get(dayKey(c.getTime()));
        if (!v) continue;
        monthNet += v.net;
        monthTrades += v.trades;
        max = Math.max(max, Math.abs(v.net));
        if (v.net > 0) greenDays++;
        else if (v.net < 0) redDays++;
      }
      return { weeks, monthNet, monthTrades, max, greenDays, redDays };
    }, [cursor, byDay]);

  const shift = (n: number) =>
    setCursor((c) => new Date(c.getFullYear(), c.getMonth() + n, 1));
  const [today] = useState(() => dayKey(Date.now()));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => shift(-1)}
            aria-label="Previous month"
          >
            <ChevronLeft />
          </Button>
          <span className="w-36 text-center text-sm font-medium">
            {cursor.toLocaleString("en-US", { month: "long", year: "numeric" })}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => shift(1)}
            aria-label="Next month"
          >
            <ChevronRight />
          </Button>
        </div>
        <div className="flex gap-4 text-xs text-muted-foreground tabular">
          <span>
            Month:{" "}
            <span className={monthNet >= 0 ? "text-profit" : "text-loss"}>
              {money(monthNet, { sign: true })}
            </span>
          </span>
          <span>{monthTrades} trades</span>
          <span>
            {greenDays} green / {redDays} red days
          </span>
        </div>
      </div>

      <div className="grid grid-cols-[repeat(7,minmax(0,1fr))_minmax(0,1.1fr)] gap-1 text-xs">
        {WEEKDAYS.map((d) => (
          <div key={d} className="px-1 pb-1 text-muted-foreground">
            {d}
          </div>
        ))}
        <div className="px-1 pb-1 text-muted-foreground">Week</div>
        {weeks.map((week, wi) => {
          let wNet = 0,
            wTrades = 0;
          week.forEach((d) => {
            const v = d && byDay.get(dayKey(d.getTime()));
            if (v) {
              wNet += v.net;
              wTrades += v.trades;
            }
          });
          return (
            <Week key={wi}>
              {week.map((d, di) => {
                if (!d)
                  return (
                    <div key={di} className="min-h-16 rounded-md bg-muted/20" />
                  );
                const k = dayKey(d.getTime());
                const v = byDay.get(k);
                return (
                  <div
                    key={di}
                    title={
                      v
                        ? `${k}: ${money(v.net, { sign: true })} over ${v.trades} trade(s)`
                        : `${k}: no trades`
                    }
                    className={cn(
                      "flex min-h-16 flex-col justify-between rounded-md border border-transparent bg-muted/40 p-1.5",
                      k === today && "border-ring",
                    )}
                    style={v ? cellStyle(v.net, max) : undefined}
                  >
                    <span className="text-[11px] text-muted-foreground">
                      {d.getDate()}
                    </span>
                    {v && (
                      <div className="tabular leading-tight">
                        <div className="font-medium text-foreground">
                          {money(v.net, {
                            sign: true,
                            compact: Math.abs(v.net) >= 1000,
                          })}
                        </div>
                        <div className="text-[10px] text-foreground/70">
                          {v.trades}t
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              <div className="flex min-h-16 flex-col justify-center rounded-md bg-muted/20 p-1.5 tabular">
                {wTrades ? (
                  <>
                    <span
                      className={cn(
                        "font-medium",
                        wNet >= 0 ? "text-profit" : "text-loss",
                      )}
                    >
                      {money(wNet, {
                        sign: true,
                        compact: Math.abs(wNet) >= 1000,
                      })}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      {wTrades} trades
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </div>
            </Week>
          );
        })}
      </div>
    </div>
  );
}

function Week({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

/** GitHub-style yearly heatmap: one cell per day, 53 columns. */
export function YearHeatmap({ byDay }: { byDay: DayMap }) {
  const { cols, max } = useMemo(() => {
    const end = new Date();
    end.setHours(0, 0, 0, 0);
    const start = new Date(end);
    start.setDate(start.getDate() - 364 - ((start.getDay() + 6) % 7));
    const cols: Date[][] = [];
    let max = 0;
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const wd = (d.getDay() + 6) % 7;
      if (wd === 0 || !cols.length) cols.push([]);
      cols[cols.length - 1].push(new Date(d));
      const v = byDay.get(dayKey(d.getTime()));
      if (v) max = Math.max(max, Math.abs(v.net));
    }
    return { cols, max };
  }, [byDay]);

  return (
    <div className="overflow-x-auto">
      <div className="flex gap-[3px]">
        {cols.map((col, i) => (
          <div key={i} className="flex flex-col gap-[3px]">
            {col.map((d) => {
              const k = dayKey(d.getTime());
              const v = byDay.get(k);
              return (
                <div
                  key={k}
                  title={
                    v
                      ? `${k}: ${money(v.net, { sign: true })} · ${v.trades} trades`
                      : k
                  }
                  className="size-3 rounded-[3px] bg-muted/50"
                  style={v ? cellStyle(v.net, max) : undefined}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
        <span>Loss</span>
        {[0.75, 0.4, 0.14].map((a) => (
          <span
            key={`l${a}`}
            className="size-3 rounded-[3px]"
            style={{ backgroundColor: `rgba(230,103,103,${a})` }}
          />
        ))}
        <span className="size-3 rounded-[3px] bg-muted/50" />
        {[0.14, 0.4, 0.75].map((a) => (
          <span
            key={`p${a}`}
            className="size-3 rounded-[3px]"
            style={{ backgroundColor: `rgba(34,181,115,${a})` }}
          />
        ))}
        <span>Profit</span>
      </div>
    </div>
  );
}
