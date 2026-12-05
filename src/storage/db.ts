"use client";

import Dexie, { type EntityTable } from "dexie";
import { useLiveQuery } from "dexie-react-hooks";
import {
  DEFAULT_SETTINGS,
  type CashFlow,
  type Settings,
  type Trade,
} from "@/core/journal/schema";
import type { Shape } from "@/core/draw/shapes";
import type { CanvasEdge, CanvasNode } from "@/core/canvas/model";

export interface Board {
  id: string;
  name: string;
  updatedAt: number;
  /** freehand ink (older boards: everything, including pasted images) */
  shapes: Shape[];
  /** canvas cards and connections; absent on boards made before the canvas */
  nodes?: CanvasNode[];
  edges?: CanvasEdge[];
  viewport?: { x: number; y: number; zoom: number };
}
/** Drawings on a price chart, per symbol; points are (unix seconds, price). */
export interface ChartDrawing {
  id: string;
  updatedAt: number;
  shapes: Shape[];
}

class JournalDB extends Dexie {
  trades!: EntityTable<Trade, "id">;
  cashflows!: EntityTable<CashFlow, "id">;
  settings!: EntityTable<Settings, "id">;
  boards!: EntityTable<Board, "id">;
  drawings!: EntityTable<ChartDrawing, "id">;

  constructor() {
    super("trading-journal");
    this.version(1).stores({
      trades: "id, symbol, entryTime, exitTime, source",
      settings: "id",
    });
    // v2: exits[] (partial closes), SL/TP provenance, cash flows
    this.version(2)
      .stores({
        trades: "id, symbol, entryTime, source",
        cashflows: "id, time",
        settings: "id",
      })
      .upgrade((tx) =>
        tx
          .table("trades")
          .toCollection()
          .modify((t: Record<string, unknown>) => {
            const exits =
              typeof t.exitPrice === "number"
                ? [
                    {
                      price: t.exitPrice,
                      quantity: t.quantity,
                      time: t.exitTime ?? t.entryTime,
                      fee: t.fees ?? 0,
                      pnl: t.pnlOverride,
                    },
                  ]
                : [];
            const lvl = (v: unknown, src: unknown) =>
              typeof v === "number" && v > 0
                ? { status: "set", price: v }
                : src === "csv"
                  ? { status: "unknown" }
                  : { status: "none" };
            t.exits = exits;
            t.entryFee = exits.length ? 0 : (t.fees ?? 0);
            t.stopLoss = lvl(t.stopLoss, t.source);
            t.takeProfit = lvl(t.takeProfit, t.source);
            for (const k of ["exitPrice", "exitTime", "fees", "pnlOverride"])
              delete t[k];
          }),
      );
    // v3: per-trade funding payments
    this.version(3)
      .stores({
        trades: "id, symbol, entryTime, source",
        cashflows: "id, time",
        settings: "id",
      })
      .upgrade((tx) =>
        tx
          .table("trades")
          .toCollection()
          .modify((t: Record<string, unknown>) => {
            if (typeof t.funding !== "number") t.funding = 0;
          }),
      );
    // v4: the balance is no longer assumed. 10,000 was the old placeholder default, saved by any settings save.
    this.version(4)
      .stores({
        trades: "id, symbol, entryTime, source",
        cashflows: "id, time",
        settings: "id",
      })
      .upgrade((tx) =>
        tx
          .table("settings")
          .toCollection()
          .modify((s: Record<string, unknown>) => {
            if (s.startingBalance === 10000) delete s.startingBalance;
          }),
      );
    // v5: whiteboards and chart drawings
    this.version(5).stores({
      trades: "id, symbol, entryTime, source",
      cashflows: "id, time",
      settings: "id",
      boards: "id, updatedAt",
      drawings: "id",
    });
  }
}

export const db = new JournalDB();

export function newId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function useTrades() {
  return useLiveQuery(
    () => db.trades.orderBy("entryTime").toArray(),
    [],
    undefined,
  );
}

export function useCashFlows() {
  return useLiveQuery(
    () => db.cashflows.orderBy("time").toArray(),
    [],
    undefined,
  );
}

export function useSettingsState(): { settings: Settings; loaded: boolean } {
  const s = useLiveQuery(
    async () => (await db.settings.get("settings")) ?? null,
    [],
    "loading" as const,
  );
  if (s === "loading") return { settings: DEFAULT_SETTINGS, loaded: false };
  return { settings: { ...DEFAULT_SETTINGS, ...(s ?? {}) }, loaded: true };
}

export function useSettings(): Settings {
  return useSettingsState().settings;
}

export async function saveSettings(patch: Partial<Omit<Settings, "id">>) {
  const current = (await db.settings.get("settings")) ?? DEFAULT_SETTINGS;
  await db.settings.put({ ...current, ...patch, id: "settings" });
}
