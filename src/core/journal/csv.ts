/**
 * CSV import. Pure: takes text, returns validated trades + per-row errors.
 *
 * Row semantics:
 *  - Without a position-id column: one row = one trade, fully closed if it has an exit price or a P&L.
 *  - With a position-id column: rows sharing an id are closes (partial or full) of the same position.
 *    Each row's quantity is the quantity closed by that row; the position size is their sum.
 *
 * Funding: signed, + = paid (cost), − = received. Exchanges differ — Binance exports funding received as positive
 * income, so such columns must be negated; the mapping label states the convention.
 *
 * Stop-loss / take-profit provenance:
 *  - column not mapped               → "unknown" (we don't know)
 *  - column mapped, cell empty/0     → "none"    (the export says there wasn't one)
 *  - column mapped, cell has a price → "set"
 */
import Papa from "papaparse";
import {
  tradeSchema,
  UNKNOWN,
  NONE,
  type Level,
  type Trade,
  type Exit,
} from "./schema";

export const IMPORT_FIELDS = [
  { key: "symbol", label: "Symbol", required: true },
  { key: "side", label: "Side (long/short, buy/sell)", required: true },
  { key: "entryPrice", label: "Entry price", required: true },
  { key: "quantity", label: "Quantity (closed by this row)", required: true },
  { key: "entryTime", label: "Entry time", required: true },
  { key: "exitPrice", label: "Exit price", required: false },
  { key: "exitTime", label: "Exit time", required: false },
  { key: "fees", label: "Fees", required: false },
  { key: "pnl", label: "Realised P&L (before fees)", required: false },
  { key: "funding", label: "Funding (+ paid / − received)", required: false },
  { key: "stopLoss", label: "Stop loss", required: false },
  { key: "takeProfit", label: "Take profit", required: false },
  { key: "leverage", label: "Leverage", required: false },
  {
    key: "positionId",
    label: "Position ID (groups partial closes)",
    required: false,
  },
  { key: "notes", label: "Notes", required: false },
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number]["key"];
export type ColumnMapping = Partial<Record<ImportField, string>>;

const ALIASES: Record<ImportField, string[]> = {
  symbol: [
    "symbol",
    "pair",
    "market",
    "instrument",
    "ticker",
    "asset",
    "contract",
    "coin",
  ],
  side: ["side", "direction", "position", "positionside", "long/short", "type"],
  entryPrice: [
    "entryprice",
    "entry",
    "openprice",
    "avgentryprice",
    "avgopenprice",
    "averageentryprice",
    "open",
  ],
  quantity: [
    "quantity",
    "qty",
    "size",
    "amount",
    "volume",
    "contracts",
    "positionsize",
    "units",
    "closedqty",
    "closedsize",
  ],
  entryTime: [
    "entrytime",
    "opentime",
    "opened",
    "entrydate",
    "opendate",
    "date",
    "time",
    "timestamp",
    "datetime",
  ],
  exitPrice: [
    "exitprice",
    "exit",
    "closeprice",
    "avgexitprice",
    "avgcloseprice",
    "averageexitprice",
    "close",
  ],
  exitTime: ["exittime", "closetime", "closed", "exitdate", "closedate"],
  fees: ["fees", "fee", "commission", "commissions", "tradingfee", "totalfee"],
  pnl: [
    "pnl",
    "realizedpnl",
    "realisedpnl",
    "profit",
    "profitloss",
    "p&l",
    "p/l",
    "closedpnl",
    "grosspnl",
  ],
  funding: [
    "funding",
    "fundingfee",
    "fundingfees",
    "fundingpaid",
    "fundingcost",
  ],
  stopLoss: ["stoploss", "sl", "stop", "stopprice"],
  takeProfit: ["takeprofit", "tp", "target", "targetprice", "profittarget"],
  leverage: ["leverage", "lev"],
  positionId: ["positionid", "position_id", "tradeid", "orderid", "id"],
  notes: ["notes", "note", "comment", "comments", "remarks"],
};

const norm = (s: string) => s.toLowerCase().replace(/[\s_\-().]/g, "");

export function guessMapping(headers: string[]): ColumnMapping {
  const used = new Set<string>();
  const mapping: ColumnMapping = {};
  // exact matches for every field first, so a loose match can't steal another field's exact column
  for (const f of IMPORT_FIELDS) {
    const h = headers.find(
      (x) => !used.has(x) && ALIASES[f.key].map(norm).includes(norm(x)),
    );
    if (h) {
      mapping[f.key] = h;
      used.add(h);
    }
  }
  for (const f of IMPORT_FIELDS) {
    if (mapping[f.key]) continue;
    const h = headers.find(
      (x) =>
        !used.has(x) &&
        ALIASES[f.key].some((a) => a.length > 3 && norm(x).startsWith(norm(a))),
    );
    if (h) {
      mapping[f.key] = h;
      used.add(h);
    }
  }
  return mapping;
}

export function parseNumber(v: unknown): number | undefined {
  if (v === null || v === undefined) return undefined;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  let s = String(v).trim();
  if (!s || ["-", "n/a", "na", "none", "null", "--"].includes(s.toLowerCase()))
    return undefined;
  const negParen = /^\(.*\)$/.test(s);
  s = s.replace(/[()$€£¥\s]/g, "");
  // "1.234,56" (EU) vs "1,234.56" (US): the last separator is the decimal one
  if (
    /,\d{1,8}$/.test(s) &&
    s.includes(".") &&
    s.lastIndexOf(",") > s.lastIndexOf(".")
  )
    s = s.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d+,\d+$/.test(s) && !/^-?\d{1,3}(,\d{3})+$/.test(s))
    s = s.replace(",", ".");
  else s = s.replace(/,/g, "");
  s = s.replace(/[a-zA-Z%]+$/g, "").replace(/^[a-zA-Z]+/g, "");
  const n = Number(s);
  if (!Number.isFinite(n)) return undefined;
  return negParen ? -Math.abs(n) : n;
}

export function parseSide(v: unknown): "long" | "short" | undefined {
  const s = String(v ?? "")
    .trim()
    .toLowerCase();
  if (/(^|\b)(long|buy|b|l|bid)(\b|$)/.test(s)) return "long";
  if (/(^|\b)(short|sell|s|ask)(\b|$)/.test(s)) return "short";
  return undefined;
}

export function parseTime(v: unknown): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  // "2025-01-15 - 13:45:22" (Hyperliquid) → "2025-01-15 13:45:22"
  const s = String(v)
    .trim()
    .replace(/^(\S+)\s+-\s+(\d)/, "$1 $2");
  if (/^\d{9,13}(\.\d+)?$/.test(s)) {
    const n = Number(s);
    return n < 1e11 ? Math.round(n * 1000) : Math.round(n);
  }
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)
    ? s.replace(" ", "T")
    : s;
  if (/^\d{4}-\d{2}-\d{2}/.test(iso)) {
    const t = Date.parse(iso);
    if (Number.isFinite(t)) return t;
  }
  const m = s.match(
    /^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (m) {
    const [, d, mo, y, h = "0", mi = "0", se = "0"] = m;
    return new Date(+y, +mo - 1, +d, +h, +mi, +se).getTime();
  }
  // JavaScript Date.toString style, e.g. Jupiter: "Fri Jan 02 2026 12:00:00 GMT+0000 (Coordinated Universal Time)".
  // Parsed explicitly (not via Date.parse) so the result doesn't depend on the browser.
  const js = s.match(
    /^(?:[A-Za-z]{3},?\s+)?([A-Za-z]{3})\s+(\d{1,2}),?\s+(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(?:GMT|UTC|Z)?\s*([+-]\d{2}:?\d{2})?/,
  );
  if (js) {
    const mon = MONTHS.indexOf(js[1].toLowerCase());
    if (mon >= 0) {
      const [, , d, y, h, mi, se = "0", off] = js;
      const offMin = off
        ? (off[0] === "-" ? -1 : 1) * (+off.slice(1, 3) * 60 + +off.slice(-2))
        : 0;
      return Date.UTC(+y, mon, +d, +h, +mi, +se) - offMin * 60_000;
    }
  }
  return undefined;
}

const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

export interface ParsedCsv {
  headers: string[];
  rows: Record<string, string>[];
}

export function parseCsvText(text: string): ParsedCsv {
  const res = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });
  return { headers: res.meta.fields ?? [], rows: res.data };
}

export interface ImportResult {
  trades: Trade[];
  errors: { rows: number[]; message: string }[];
  rowCount: number;
}

function levelFrom(mapped: boolean, raw: unknown): Level {
  if (!mapped) return UNKNOWN;
  const n = parseNumber(raw);
  return n && n > 0 ? { status: "set", price: n } : NONE;
}

export function importRows(
  rows: Record<string, string>[],
  mapping: ColumnMapping,
  makeId: () => string,
): ImportResult {
  const get = (row: Record<string, string>, f: ImportField) =>
    mapping[f] ? row[mapping[f]!] : undefined;
  const errors: ImportResult["errors"] = [];

  // group rows into positions
  const groups = new Map<string, number[]>();
  rows.forEach((row, i) => {
    const pid = mapping.positionId
      ? String(get(row, "positionId") ?? "").trim()
      : "";
    const key = pid ? `pid:${pid}` : `row:${i}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });

  const trades: Trade[] = [];
  for (const idxs of groups.values()) {
    const first = rows[idxs[0]];
    const rowNums = idxs.map((i) => i + 2); // +1 header, +1 one-based
    const side = parseSide(get(first, "side"));
    const entryPrice = parseNumber(get(first, "entryPrice"));
    const entryTime = parseTime(get(first, "entryTime"));
    const symbol = String(get(first, "symbol") ?? "").replace(/[-/_\s]/g, "");

    if (idxs.length > 1) {
      const inconsistent = idxs.some((i) => {
        const r = rows[i];
        return (
          parseNumber(get(r, "entryPrice")) !== entryPrice ||
          parseSide(get(r, "side")) !== side ||
          String(get(r, "symbol") ?? "").replace(/[-/_\s]/g, "") !== symbol
        );
      });
      if (inconsistent) {
        errors.push({
          rows: rowNums,
          message:
            "Rows of this position disagree on symbol, side or entry price",
        });
        continue;
      }
    }

    let quantity = 0;
    let fundingTotal = 0;
    const exits: Exit[] = [];
    let rowError: string | undefined;
    for (const i of idxs) {
      const r = rows[i];
      const qty = parseNumber(get(r, "quantity"));
      if (qty === undefined || qty === 0) {
        rowError = `Row ${i + 2}: quantity missing`;
        break;
      }
      const q = Math.abs(qty);
      quantity += q;
      fundingTotal += parseNumber(get(r, "funding")) ?? 0;
      const exitPrice = parseNumber(get(r, "exitPrice"));
      const pnl = parseNumber(get(r, "pnl"));
      const fee = Math.abs(parseNumber(get(r, "fees")) ?? 0);
      if (exitPrice !== undefined || pnl !== undefined) {
        const time = parseTime(get(r, "exitTime")) ?? entryTime;
        // with only a P&L, back out the implied exit price so the record stays self-consistent
        const dirSign = side === "long" ? 1 : -1;
        const price =
          exitPrice ??
          (entryPrice && pnl !== undefined
            ? entryPrice + pnl / (q * dirSign)
            : undefined);
        if (!price || price <= 0 || !time) {
          rowError = `Row ${i + 2}: exit price/time invalid`;
          break;
        }
        exits.push({
          price,
          quantity: q,
          time,
          fee,
          pnl: pnl !== undefined && exitPrice !== undefined ? pnl : undefined,
        });
      } else if (idxs.length > 1) {
        rowError = `Row ${i + 2}: grouped rows must each be a close (exit price or P&L)`;
        break;
      }
      // single row without exit → open trade; its fee (if any) is treated as the entry fee below
    }
    if (rowError) {
      errors.push({ rows: rowNums, message: rowError });
      continue;
    }

    const openFee =
      exits.length === 0 ? Math.abs(parseNumber(get(first, "fees")) ?? 0) : 0;
    const res = tradeSchema.safeParse({
      id: makeId(),
      symbol,
      side,
      entryPrice,
      quantity,
      entryTime,
      entryFee: openFee,
      funding: fundingTotal,
      exits,
      stopLoss: levelFrom(!!mapping.stopLoss, get(first, "stopLoss")),
      takeProfit: levelFrom(!!mapping.takeProfit, get(first, "takeProfit")),
      leverage: parseNumber(get(first, "leverage")) || undefined,
      notes: get(first, "notes") || undefined,
      source: "csv",
    });
    if (res.success) trades.push(res.data);
    else
      errors.push({
        rows: rowNums,
        message: res.error.issues
          .map((x) => `${x.path.join(".") || "row"}: ${x.message}`)
          .join("; "),
      });
  }
  return { trades, errors, rowCount: rows.length };
}

/** Identity used to skip trades already in the journal on re-import. */
export const fingerprint = (t: Trade) =>
  `${t.symbol}|${t.side}|${t.entryTime}|${t.entryPrice}|${t.quantity}`;

export const CSV_TEMPLATE = `symbol,side,entry_price,exit_price,quantity,fees,entry_time,exit_time,stop_loss,take_profit,leverage,position_id,notes
BTCUSDT,long,64250,65980,0.15,7.80,2026-11-03 09:15,2026-11-03 14:40,63400,66500,5,p1,Breakout retest
ETHUSDT,short,3420,3478,2,4.10,2026-11-04 16:02,2026-11-04 18:30,,,10,p2,No stop - FOMO
SOLUSDT,long,182.4,188.0,20,1.80,2026-11-05 08:30,2026-11-05 15:00,176.9,194,3,p3,Half off at first target
SOLUSDT,long,182.4,193.9,20,1.90,2026-11-05 08:30,2026-11-06 11:05,176.9,194,3,p3,Runner
`;
