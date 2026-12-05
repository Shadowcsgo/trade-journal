import type { Trade } from "./schema";
import { closeTime, netPnl, outcome } from "./pnl";

/** Fewer closed trades than this in a group: shown, but never called best/worst. */
export const MIN_GROUP = 10;

export interface EdgeRow {
  key: string;
  n: number;
  wins: number;
  losses: number;
  net: number;
  /** average net P&L per trade */
  expectancy: number;
  winRate: number;
}

export interface EdgeDimension {
  id: string;
  title: string;
  rows: EdgeRow[];
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (h: number) => String(h).padStart(2, "0");

const HOLD = [
  [15 * 60e3, "< 15 min"],
  [60 * 60e3, "15 min – 1 h"],
  [4 * 3600e3, "1 – 4 h"],
  [24 * 3600e3, "4 – 24 h"],
  [3 * 86400e3, "1 – 3 days"],
  [Infinity, "> 3 days"],
] as const;
const LEV = [
  [5, "≤ 5x"],
  [10, "5 – 10x"],
  [25, "10 – 25x"],
  [50, "25 – 50x"],
  [Infinity, "> 50x"],
] as const;

export const holdBucket = (ms: number) => HOLD.find(([max]) => ms < max)![1];
export const levBucket = (lev: number | undefined) =>
  lev === undefined ? "Unknown" : LEV.find(([max]) => lev <= max)![1];

function group(
  trades: { t: Trade; net: number }[],
  key: (t: Trade) => string,
  order?: readonly string[],
): EdgeRow[] {
  const m = new Map<string, EdgeRow>();
  for (const { t, net } of trades) {
    const k = key(t);
    const r = m.get(k) ?? {
      key: k,
      n: 0,
      wins: 0,
      losses: 0,
      net: 0,
      expectancy: 0,
      winRate: 0,
    };
    r.n++;
    r.net += net;
    const o = outcome(net);
    if (o === "win") r.wins++;
    if (o === "loss") r.losses++;
    m.set(k, r);
  }
  const rows = [...m.values()].map((r) => ({
    ...r,
    expectancy: r.net / r.n,
    winRate: r.wins / r.n,
  }));
  return order
    ? rows.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
    : rows.sort((a, b) => b.net - a.net);
}

/** Closed-trade results split by when, what and how you traded. Times are in the viewer's local time zone, at entry. */
export function edgeMap(all: Trade[]) {
  const closed = all.flatMap((t) => {
    const net = netPnl(t);
    return net === undefined ? [] : [{ t, net }];
  });
  const dims: EdgeDimension[] = [
    { id: "symbol", title: "Coin", rows: group(closed, (t) => t.symbol) },
    {
      id: "side",
      title: "Direction",
      rows: group(closed, (t) => (t.side === "long" ? "Long" : "Short"), [
        "Long",
        "Short",
      ]),
    },
    {
      id: "symbolSide",
      title: "Coin × direction",
      rows: group(closed, (t) => `${t.symbol} ${t.side}`),
    },
    {
      id: "weekday",
      title: "Weekday (entry)",
      rows: group(closed, (t) => WEEKDAYS[new Date(t.entryTime).getDay()], [
        "Mon",
        "Tue",
        "Wed",
        "Thu",
        "Fri",
        "Sat",
        "Sun",
      ]),
    },
    {
      id: "session",
      title: "Time of day (entry)",
      rows: group(
        closed,
        (t) => {
          const h = Math.floor(new Date(t.entryTime).getHours() / 4) * 4;
          return `${pad(h)}–${pad(h + 4)}h`;
        },
        [0, 4, 8, 12, 16, 20].map((h) => `${pad(h)}–${pad(h + 4)}h`),
      ),
    },
    {
      id: "hold",
      title: "Holding time",
      rows: group(
        closed,
        (t) => holdBucket(closeTime(t) - t.entryTime),
        HOLD.map((h) => h[1]),
      ),
    },
    {
      id: "lev",
      title: "Leverage",
      rows: group(closed, (t) => levBucket(t.leverage), [
        ...LEV.map((l) => l[1]),
        "Unknown",
      ]),
    },
  ];

  // weekday × hour grid of net P&L (Mon-first rows)
  const grid = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => ({ net: 0, n: 0 })),
  );
  for (const { t, net } of closed) {
    const d = new Date(t.entryTime);
    const c = grid[(d.getDay() + 6) % 7][d.getHours()];
    c.net += net;
    c.n++;
  }

  // best/worst only among groups with enough trades, and not the whole sample in one group
  const candidates = dims
    .filter((d) => d.id !== "side" || d.rows.length > 1)
    .flatMap((d) => d.rows.map((r) => ({ ...r, dim: d.title })))
    .filter((r) => r.n >= MIN_GROUP && r.n < closed.length);
  const best = candidates
    .filter((r) => r.net > 0)
    .sort((a, b) => b.net - a.net)[0];
  const worst = candidates
    .filter((r) => r.net < 0)
    .sort((a, b) => a.net - b.net)[0];

  return { count: closed.length, dims, grid, best, worst };
}
