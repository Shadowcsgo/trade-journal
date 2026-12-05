import { z } from "zod";

/**
 * Protective level (stop loss / take profit) with explicit provenance:
 *  - "set":     a level existed at this price
 *  - "none":    confirmed that no level was used (entered manually, or the import column existed and was empty)
 *  - "unknown": the data source didn't say (e.g. the CSV had no such column) — NOT treated as a rule break
 */
export const levelSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("set"), price: z.number().positive() }),
  z.object({ status: z.literal("none") }),
  z.object({ status: z.literal("unknown") }),
]);
export type Level = z.infer<typeof levelSchema>;
export const UNKNOWN: Level = { status: "unknown" };
export const NONE: Level = { status: "none" };
export const levelAt = (price: number | undefined): Level =>
  price && price > 0 ? { status: "set", price } : NONE;
export const levelPrice = (l: Level) =>
  l.status === "set" ? l.price : undefined;

export const sideSchema = z.enum(["long", "short"]);
export type Side = z.infer<typeof sideSchema>;

/** One (partial or full) close of a position. */
export const exitSchema = z.object({
  price: z.number().positive("Exit price must be > 0"),
  quantity: z.number().positive("Exit quantity must be > 0"),
  time: z.number().int().positive(),
  fee: z.number().min(0).default(0),
  /** Realised P&L before fees as reported by the exchange; overrides (price − entry) × qty when present. */
  pnl: z.number().optional(),
  /** How the close happened, when the source says (e.g. Jupiter: market / trigger / liquidation). */
  kind: z.enum(["market", "trigger", "liquidation"]).optional(),
});
export type Exit = z.infer<typeof exitSchema>;

const QTY_EPS = 1e-9;

export const tradeSchema = z
  .object({
    id: z.string().min(1),
    symbol: z
      .string()
      .trim()
      .min(1, "Symbol is required")
      .transform((s) => s.toUpperCase()),
    side: sideSchema,
    entryPrice: z.number().positive("Entry price must be > 0"),
    /** Total position size opened (base units). */
    quantity: z.number().positive("Quantity must be > 0"),
    entryTime: z.number().int().positive(),
    entryFee: z.number().min(0).default(0),
    /** Net perpetual funding over the position's life: + paid (cost), − received. */
    funding: z.number().default(0),
    exits: z.array(exitSchema).default([]),
    stopLoss: levelSchema.default(UNKNOWN),
    takeProfit: levelSchema.default(UNKNOWN),
    leverage: z.number().positive().optional(),
    notes: z.string().max(5000).optional(),
    source: z.enum(["manual", "csv", "demo"]).default("manual"),
  })
  .superRefine((t, ctx) => {
    const closed = t.exits.reduce((a, e) => a + e.quantity, 0);
    if (closed > t.quantity * (1 + QTY_EPS) + QTY_EPS) {
      ctx.addIssue({
        code: "custom",
        path: ["exits"],
        message: `Closed quantity (${closed}) exceeds position size (${t.quantity})`,
      });
    }
    t.exits.forEach((e, i) => {
      if (e.time < t.entryTime)
        ctx.addIssue({
          code: "custom",
          path: ["exits", i, "time"],
          message: "Exit is before entry",
        });
    });
    const dirOk = (p: number, below: boolean) =>
      below ? p < t.entryPrice : p > t.entryPrice;
    if (
      t.stopLoss.status === "set" &&
      !dirOk(t.stopLoss.price, t.side === "long")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["stopLoss"],
        message: `Stop loss for a ${t.side} must be ${t.side === "long" ? "below" : "above"} entry`,
      });
    }
    if (
      t.takeProfit.status === "set" &&
      !dirOk(t.takeProfit.price, t.side === "short")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["takeProfit"],
        message: `Take profit for a ${t.side} must be ${t.side === "long" ? "above" : "below"} entry`,
      });
    }
  });

export type Trade = z.infer<typeof tradeSchema>;
export type TradeInput = z.input<typeof tradeSchema>;

/** Deposit (+) or withdrawal (−). Moves equity without being profit or loss. */
export const cashFlowSchema = z.object({
  id: z.string().min(1),
  time: z.number().int().positive(),
  amount: z.number().refine((n) => n !== 0, "Amount can't be zero"),
  note: z.string().max(500).optional(),
});
export type CashFlow = z.infer<typeof cashFlowSchema>;

export const settingsSchema = z.object({
  id: z.literal("settings"),
  /** Real account balance before the first trade. Unset = unknown: equity and % figures are not shown. */
  startingBalance: z.number().min(0).optional(),
  maxRiskPct: z.number().min(0.01).max(100),
  /** Public Solana wallet address for read-only live positions and balance (Jupiter). Never a private key. */
  walletAddress: z.string().optional(),
  /** Custom Solana RPC URL for wallet history (default: a free public endpoint). */
  rpcUrl: z.string().url().optional(),
  watchlist: z.array(z.string()),
});
export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  id: "settings",
  maxRiskPct: 1,
  watchlist: [
    "BTCUSDT",
    "ETHUSDT",
    "SOLUSDT",
    "BNBUSDT",
    "XRPUSDT",
    "DOGEUSDT",
  ],
};
