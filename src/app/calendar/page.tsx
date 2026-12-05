"use client";

import { PageHeader } from "@/components/app-shell";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { MonthCalendar, YearHeatmap } from "@/components/calendar-heatmap";
import { EmptyJournal } from "@/components/empty-journal";
import { useJournal } from "@/hooks/use-journal";
import { money, pct } from "@/lib/format";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function CalendarPage() {
  const { trades, stats, loading } = useJournal();
  if (loading) return <PageHeader title="Trading calendar" />;

  // P&L by weekday (Mon-first)
  const byWeekday = Array.from({ length: 7 }, () => ({
    net: 0,
    days: 0,
    green: 0,
  }));
  for (const [k, v] of stats.byDay) {
    const [y, m, d] = k.split("-").map(Number);
    const wd = new Date(y, m - 1, d).getDay();
    byWeekday[wd].net += v.net;
    byWeekday[wd].days++;
    if (v.net > 0) byWeekday[wd].green++;
  }
  const order = [1, 2, 3, 4, 5, 6, 0];
  const maxAbs = Math.max(1, ...byWeekday.map((w) => Math.abs(w.net)));
  const days = [...stats.byDay.values()];
  const greenDays = days.filter((d) => d.net > 0).length;

  return (
    <>
      <PageHeader
        title="Trading calendar"
        description="Daily P&L heat map by trade close date."
      />
      {!trades.length ? (
        <EmptyJournal />
      ) : (
        <div className="grid gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Month view</CardTitle>
            </CardHeader>
            <CardContent>
              <MonthCalendar byDay={stats.byDay} />
            </CardContent>
          </Card>
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Last 12 months</CardTitle>
                <CardDescription>
                  {days.length} trading days ·{" "}
                  {pct((greenDays / Math.max(1, days.length)) * 100)} green
                </CardDescription>
              </CardHeader>
              <CardContent>
                <YearHeatmap byDay={stats.byDay} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>By weekday</CardTitle>
                <CardDescription>
                  Which days of the week make or lose you money.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {order.map((i) => {
                  const w = byWeekday[i];
                  const width = (Math.abs(w.net) / maxAbs) * 50;
                  return (
                    <div
                      key={i}
                      className="grid grid-cols-[2.5rem_1fr_5.5rem] items-center gap-2 text-xs"
                    >
                      <span className="text-muted-foreground">
                        {WEEKDAYS[i]}
                      </span>
                      <div className="relative h-4">
                        <div className="absolute inset-y-0 left-1/2 w-px bg-[#383835]" />
                        <div
                          className={cn(
                            "absolute inset-y-0.5 rounded-[3px]",
                            w.net >= 0 ? "bg-profit" : "bg-loss",
                          )}
                          style={
                            w.net >= 0
                              ? { left: "50%", width: `${width}%` }
                              : { right: "50%", width: `${width}%` }
                          }
                        />
                      </div>
                      <span
                        className={cn(
                          "text-right tabular",
                          w.net >= 0 ? "text-profit" : "text-loss",
                        )}
                      >
                        {w.days ? money(w.net, { sign: true }) : "—"}
                      </span>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
