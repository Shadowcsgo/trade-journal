"use client";

import {
  Bar,
  BarChart,
  Cell,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { GroupStats } from "@/core/journal/stats";
import { money, pct, ratio } from "@/lib/format";

/** Net P&L per asset as horizontal bars from a zero baseline. */
export function AssetChart({ data }: { data: GroupStats[] }) {
  const rows = data.slice(0, 10);
  const height = Math.max(140, rows.length * 34 + 30);
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart
        data={rows}
        layout="vertical"
        margin={{ top: 4, right: 16, bottom: 4, left: 8 }}
        barCategoryGap={6}
      >
        <CartesianGrid horizontal={false} stroke="#2c2c2a" />
        <XAxis
          type="number"
          tickFormatter={(v) => money(v, { compact: true })}
          stroke="#898781"
          tickLine={false}
          axisLine={{ stroke: "#383835" }}
          fontSize={11}
        />
        <YAxis
          type="category"
          dataKey="key"
          width={84}
          stroke="#c3c2b7"
          tickLine={false}
          axisLine={false}
          fontSize={12}
        />
        <ReferenceLine x={0} stroke="#383835" />
        <Tooltip
          cursor={{ fill: "rgba(255,255,255,0.04)" }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const g = payload[0].payload as GroupStats;
            return (
              <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-lg">
                <div className="mb-1 font-medium">{g.key}</div>
                <Row k="Net P&L" v={money(g.net, { sign: true })} />
                <Row k="Trades" v={String(g.trades)} />
                <Row
                  k="Win rate (excl. BE)"
                  v={pct(g.winRate === undefined ? undefined : g.winRate * 100)}
                />
                <Row k="Profit factor" v={ratio(g.profitFactor)} />
                <Row k="Fees" v={money(g.fees)} />
              </div>
            );
          }}
        />
        <Bar dataKey="net" radius={4} maxBarSize={22}>
          {rows.map((r) => (
            <Cell key={r.key} fill={r.net >= 0 ? "#22b573" : "#e66767"} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-6 tabular">
      <span className="text-muted-foreground">{k}</span>
      <span>{v}</span>
    </div>
  );
}
