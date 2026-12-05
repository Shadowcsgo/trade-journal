/**
 * Rebuild positions (trades with partial exits) from individual fills — the "trade history" / "executions"
 * export most exchanges provide. Pure and deterministic.
 *
 * Accounting (the same as perp exchanges use):
 *  - A fill in the direction of the position (or from flat) opens/adds: average entry is size-weighted.
 *  - A fill against the position reduces it: realised P&L = (price − average entry at that moment) × qty × dir.
 *  - A reducing fill larger than the position closes it and opens the opposite side with the remainder
 *    (one-way mode). Its fee is split pro-rata between the two parts.
 *  - With a position-side column (hedge mode) long and short books are tracked separately and can't flip.
 *  - When the exchange's realised P&L is supplied for a closing fill, it is used as-is.
 *
 * What fills can't tell us, reported rather than guessed:
 *  - stop loss / take profit → "unknown"
 *  - positions already open when the export starts: a fill that carries realised P&L while we see no position
 *    must be closing something earlier; it's skipped with a warning
 *  - fees charged in another asset (e.g. BNB) can't be converted without price history → warning
 */
import Papa from "papaparse";
import { tradeSchema, UNKNOWN, type Exit, type Trade } from "./schema";
import { parseNumber, parseTime } from "./csv";

/** Strip binary float residue (0.03 − 0.02 = 0.009999999999999998) from quantities derived by subtraction. */
const clean = (x: number) => +x.toPrecision(12);

export interface Fill {
  row: number; // source line, for messages
  time: number;
  symbol: string;
  side: "buy" | "sell";
  price: number;
  quantity: number;
  fee: number;
  realizedPnl?: number;
  positionSide?: "long" | "short";
  /** close type, if the source records it */
  kind?: "market" | "trigger" | "liquidation";
}

export const FILL_FIELDS = [
  { key: "time", label: "Time", required: true },
  { key: "symbol", label: "Symbol", required: true },
  { key: "side", label: "Side (buy/sell)", required: true },
  { key: "price", label: "Fill price", required: true },
  { key: "quantity", label: "Quantity", required: true },
  { key: "fee", label: "Fee", required: false },
  { key: "realizedPnl", label: "Realised P&L", required: false },
  { key: "positionSide", label: "Position side (hedge mode)", required: false },
] as const;
export type FillField = (typeof FILL_FIELDS)[number]["key"];
export type FillMapping = Partial<Record<FillField, string>>;

const ALIASES: Record<FillField, string[]> = {
  time: [
    "dateutc",
    "date(utc)",
    "time",
    "date",
    "timestamp",
    "datetime",
    "executedat",
    "filltime",
    "tradetime",
  ],
  symbol: ["symbol", "pair", "market", "instrument", "contract", "coin"],
  side: ["side", "direction", "dir", "buy/sell", "type"],
  price: [
    "price",
    "px",
    "fillprice",
    "execprice",
    "executionprice",
    "avgprice",
  ],
  quantity: [
    "quantity",
    "qty",
    "size",
    "sz",
    "amount",
    "executedqty",
    "filledqty",
    "execqty",
  ],
  fee: ["fee", "fees", "commission", "tradingfee", "execfee"],
  realizedPnl: [
    "realizedprofit",
    "realizedpnl",
    "realisedpnl",
    "closedpnl",
    "pnl",
    "realized",
  ],
  positionSide: ["positionside", "posside"],
};
const norm = (s: string) => s.toLowerCase().replace(/[\s_\-().]/g, "");

export function guessFillMapping(headers: string[]): FillMapping {
  const m: FillMapping = {};
  const used = new Set<string>();
  for (const f of FILL_FIELDS) {
    const h = headers.find(
      (x) => !used.has(x) && ALIASES[f.key].map(norm).includes(norm(x)),
    );
    if (h) {
      m[f.key] = h;
      used.add(h);
    }
  }
  return m;
}

const STABLE = /^(usdt|usdc|usd|busd|fdusd|dai)$/i;

/**
 * Buy/sell from a side or direction field. Handles plain buy/sell and position-direction wording such as
 * Hyperliquid's "Open Long", "Close Short", "Long > Short" (a flip from long to short is a sell).
 */
export function parseFillSide(raw: string): "buy" | "sell" | undefined {
  const s = raw.trim().toLowerCase();
  if (/long\s*>\s*short/.test(s)) return "sell";
  if (/short\s*>\s*long/.test(s)) return "buy";
  if (/\b(open|increase)\s+long\b|\b(close|decrease)\s+short\b/.test(s))
    return "buy";
  if (/\b(open|increase)\s+short\b|\b(close|decrease)\s+long\b/.test(s))
    return "sell";
  if (/^(buy|b|bid)\b/.test(s) || s === "long") return "buy";
  if (/^(sell|s|ask)\b/.test(s) || s === "short") return "sell";
  return undefined;
}

export interface FillParseResult {
  fills: Fill[];
  errors: { rows: number[]; message: string }[];
  warnings: string[];
}

export function parseFillRows(
  rows: Record<string, string>[],
  mapping: FillMapping,
): FillParseResult {
  const get = (r: Record<string, string>, f: FillField) =>
    mapping[f] ? r[mapping[f]!] : undefined;
  const fills: Fill[] = [];
  const errors: FillParseResult["errors"] = [];
  const nonStableFeeRows: number[] = [];

  rows.forEach((r, i) => {
    const line = i + 2;
    const sideRaw = String(get(r, "side") ?? "")
      .trim()
      .toLowerCase();
    const side = parseFillSide(sideRaw);
    const time = parseTime(get(r, "time"));
    const price = parseNumber(get(r, "price"));
    const qty = parseNumber(get(r, "quantity"));
    const feeRaw = String(get(r, "fee") ?? "").trim();
    const feeUnit = feeRaw.match(/[a-zA-Z]+$/)?.[0];
    if (feeUnit && !STABLE.test(feeUnit)) nonStableFeeRows.push(line);
    const fee = Math.abs(parseNumber(feeRaw) ?? 0);
    const ps = String(get(r, "positionSide") ?? "")
      .trim()
      .toLowerCase();
    const symbol = String(get(r, "symbol") ?? "")
      .replace(/[-/_\s]/g, "")
      .toUpperCase();

    const problems = [
      !symbol && "symbol missing",
      !side && `side "${sideRaw}" not recognised`,
      !time && "time not recognised",
      !(price && price > 0) && "price invalid",
      !(qty && qty !== 0) && "quantity invalid",
    ].filter(Boolean);
    if (problems.length) {
      errors.push({ rows: [line], message: problems.join("; ") });
      return;
    }
    fills.push({
      row: line,
      time: time!,
      symbol,
      side: side!,
      price: price!,
      quantity: Math.abs(qty!),
      fee,
      realizedPnl: parseNumber(get(r, "realizedPnl")),
      positionSide:
        ps === "long" ? "long" : ps === "short" ? "short" : undefined,
    });
  });

  const warnings: string[] = [];
  if (nonStableFeeRows.length)
    warnings.push(
      `${nonStableFeeRows.length} fee(s) are in a non-USD asset (e.g. BNB) and were taken at face value, which understates them. Lines: ${nonStableFeeRows.slice(0, 10).join(", ")}${nonStableFeeRows.length > 10 ? "…" : ""}`,
    );
  return { fills, errors, warnings };
}

export function parseFillsCsv(text: string, mapping?: FillMapping) {
  const res = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });
  const headers = res.meta.fields ?? [];
  return {
    headers,
    rows: res.data,
    mapping: mapping ?? guessFillMapping(headers),
  };
}

interface Draft {
  side: "long" | "short";
  entryTime: number;
  openedQty: number;
  openedNotional: number;
  entryFee: number;
  exits: (Exit & { pnl: number })[];
  rows: number[];
}

export interface RebuildResult {
  trades: Trade[];
  errors: { rows: number[]; message: string }[];
  warnings: string[];
  skippedFills: number;
}

export function fillsToTrades(
  input: Fill[],
  makeId: () => string,
): RebuildResult {
  const fills = [...input].sort((a, b) => a.time - b.time || a.row - b.row);
  const errors: RebuildResult["errors"] = [];
  const warnings: string[] = [];
  const trades: Trade[] = [];
  let skipped = 0;
  const skippedRows: number[] = [];

  type Book = { pos: number; avg: number; draft?: Draft; hedge: boolean };
  const books = new Map<string, Book>();
  const symbolOf = new Map<string, string>();

  const finalize = (key: string, b: Book) => {
    const d = b.draft!;
    const entryPrice = d.openedNotional / d.openedQty;
    const dirSign = d.side === "long" ? 1 : -1;
    const exits: Exit[] = d.exits.map((e) => {
      const formula = (e.price - entryPrice) * e.quantity * dirSign;
      // keep the exchange-style P&L only where it differs from the simple formula (scale-ins after exits)
      return Math.abs(formula - e.pnl) <= 1e-9 * Math.max(1, Math.abs(e.pnl))
        ? { ...e, pnl: undefined }
        : e;
    });
    const res = tradeSchema.safeParse({
      id: makeId(),
      symbol: symbolOf.get(key),
      side: d.side,
      entryPrice,
      quantity: d.openedQty,
      entryTime: d.entryTime,
      entryFee: d.entryFee,
      funding: 0,
      exits,
      stopLoss: UNKNOWN,
      takeProfit: UNKNOWN,
      source: "csv",
    });
    if (res.success) trades.push(res.data);
    else
      errors.push({
        rows: d.rows,
        message: res.error.issues.map((i) => i.message).join("; "),
      });
    b.draft = undefined;
  };

  const open = (b: Book, f: Fill, qty: number, fee: number) => {
    const signed = f.side === "buy" ? qty : -qty;
    if (!b.draft)
      b.draft = {
        side: signed > 0 ? "long" : "short",
        entryTime: f.time,
        openedQty: 0,
        openedNotional: 0,
        entryFee: 0,
        exits: [],
        rows: [],
      };
    b.avg = (b.avg * Math.abs(b.pos) + f.price * qty) / (Math.abs(b.pos) + qty);
    b.pos = clean(b.pos + signed);
    b.draft.openedQty = clean(b.draft.openedQty + qty);
    b.draft.openedNotional += f.price * qty;
    b.draft.entryFee += fee;
    b.draft.rows.push(f.row);
  };

  for (const f of fills) {
    const key = f.positionSide ? `${f.symbol}|${f.positionSide}` : f.symbol;
    symbolOf.set(key, f.symbol);
    const b = books.get(key) ?? { pos: 0, avg: 0, hedge: !!f.positionSide };
    books.set(key, b);
    const eps = 1e-9 * Math.max(1, f.quantity, Math.abs(b.pos));
    const signed = f.side === "buy" ? f.quantity : -f.quantity;

    if (Math.abs(b.pos) <= eps) {
      // from flat: in hedge mode the position side decides direction; a non-zero realised P&L means this fill
      // closes a position opened before the export started — we can't reconstruct it, so skip and say so
      if (f.realizedPnl !== undefined && Math.abs(f.realizedPnl) > 1e-12) {
        skipped++;
        skippedRows.push(f.row);
        continue;
      }
      if (
        b.hedge &&
        ((f.positionSide === "long" && f.side === "sell") ||
          (f.positionSide === "short" && f.side === "buy"))
      ) {
        skipped++;
        skippedRows.push(f.row);
        continue;
      }
      b.pos = 0;
      b.avg = 0;
      open(b, f, f.quantity, f.fee);
      continue;
    }

    if (Math.sign(signed) === Math.sign(b.pos)) {
      open(b, f, f.quantity, f.fee);
      continue;
    }

    // reducing
    const closeQty = Math.min(f.quantity, Math.abs(b.pos));
    const rest = clean(f.quantity - closeQty);
    const feeClose = f.fee * (closeQty / f.quantity);
    const dirSign = b.pos > 0 ? 1 : -1;
    const pnl = f.realizedPnl ?? (f.price - b.avg) * closeQty * dirSign;
    b.draft!.exits.push({
      price: f.price,
      quantity: closeQty,
      time: f.time,
      fee: feeClose,
      pnl,
      kind: f.kind,
    });
    b.draft!.rows.push(f.row);
    b.pos = clean(b.pos + (dirSign > 0 ? -closeQty : closeQty));

    if (Math.abs(b.pos) <= eps) {
      b.pos = 0;
      finalize(key, b);
      b.avg = 0;
      if (rest > eps) {
        if (b.hedge) {
          errors.push({
            rows: [f.row],
            message: "Hedge-mode fill reduces more than the open position",
          });
        } else open(b, f, rest, f.fee - feeClose);
      }
    }
  }

  // positions still open at the end of the export
  let stillOpen = 0;
  for (const [key, b] of books)
    if (b.draft) {
      finalize(key, b);
      stillOpen++;
    }

  if (skipped)
    warnings.push(
      `${skipped} fill(s) closed positions opened before this export starts and were skipped (lines ${skippedRows.slice(0, 10).join(", ")}${skippedRows.length > 10 ? "…" : ""}). Export a longer period to include them.`,
    );
  if (stillOpen)
    warnings.push(
      `${stillOpen} position(s) are still open at the end of the export and were imported as open/partial.`,
    );
  if (!fills.some((f) => f.realizedPnl !== undefined))
    warnings.push(
      "No realised-P&L column mapped: positions open before the export window can't be detected and may appear as new trades.",
    );
  return { trades, errors, warnings, skippedFills: skipped };
}
