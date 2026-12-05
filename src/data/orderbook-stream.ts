"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import {
  LocalBook,
  type DepthEvent,
  type Market,
  type Snapshot,
} from "@/core/market/orderbook";
import { FUTURES_REST, SPOT_REST } from "./binance";

const level = z.tuple([z.string(), z.string()]);
const snapshotSchema = z.object({
  lastUpdateId: z.number(),
  bids: z.array(level),
  asks: z.array(level),
});
const eventSchema = z.object({
  E: z.number(),
  U: z.number(),
  u: z.number(),
  pu: z.number().optional(),
  b: z.array(level),
  a: z.array(level),
});

export type StreamState =
  "connecting" | "syncing" | "live" | "reconnecting" | "error";
export interface StreamStatus {
  state: StreamState;
  resyncs: number;
  reconnects: number;
  /** local receive time of the last message */
  lastMessageAt?: number;
  /** exchange event time of the last applied update */
  lastEventTime?: number;
  lastUpdateId?: number;
  error?: string;
}

const STALE_MS = 5000; // no message for this long → assume the socket is dead and reconnect

/**
 * Binance local order book: open the diff stream first, buffer, fetch a snapshot, replay the buffer through
 * LocalBook's sequence checks, then apply live. Any gap or crossed book → fresh snapshot. Socket loss or
 * silence → reconnect with exponential backoff. The book is never shown as live unless synced.
 */
export class OrderBookStream {
  readonly book: LocalBook;
  status: StreamStatus = { state: "connecting", resyncs: 0, reconnects: 0 };
  private ws?: WebSocket;
  private buffer: DepthEvent[] = [];
  private snapshotInFlight = false;
  private stopped = false;
  private backoff = 1000;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private watchdog?: ReturnType<typeof setInterval>;

  constructor(
    private symbol: string,
    private market: Market,
    private onChange: () => void,
  ) {
    this.book = new LocalBook(market);
  }

  start() {
    this.stopped = false;
    this.connect();
    this.watchdog = setInterval(() => {
      const last = this.status.lastMessageAt;
      if (this.ws && last && Date.now() - last > STALE_MS) this.ws.close(); // triggers reconnect
    }, 1000);
  }

  stop() {
    this.stopped = true;
    if (this.watchdog) clearInterval(this.watchdog);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.ws?.close();
  }

  private set(patch: Partial<StreamStatus>) {
    this.status = { ...this.status, ...patch };
    this.onChange();
  }

  private connect() {
    const s = this.symbol.toLowerCase();
    const url =
      this.market === "futures"
        ? `wss://fstream.binance.com/ws/${s}@depth@100ms`
        : `wss://stream.binance.com:9443/ws/${s}@depth@100ms`;
    this.buffer = [];
    this.book.loadSnapshot({ lastUpdateId: 0, bids: [], asks: [] });
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.backoff = 1000;
      this.set({
        state: "syncing",
        error: undefined,
        lastMessageAt: Date.now(),
      });
      this.resync();
    };
    ws.onmessage = (m) => {
      const parsed = eventSchema.safeParse(JSON.parse(m.data));
      if (!parsed.success) return;
      this.status.lastMessageAt = Date.now();
      this.handle(parsed.data);
    };
    ws.onerror = () => this.set({ error: "WebSocket error" });
    ws.onclose = () => {
      if (this.stopped || ws !== this.ws) return;
      this.set({
        state: "reconnecting",
        reconnects: this.status.reconnects + 1,
      });
      this.reconnectTimer = setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 30_000);
    };
  }

  private handle(ev: DepthEvent) {
    if (!this.book.isSynced() || this.snapshotInFlight) {
      this.buffer.push(ev);
      if (this.buffer.length > 5000) this.buffer.shift();
      if (!this.snapshotInFlight && this.book.lastUpdateId > 0) this.drain();
      return;
    }
    this.applyOne(ev);
  }

  private applyOne(ev: DepthEvent): boolean {
    const r = this.book.apply(ev);
    if (r === "gap" || r === "crossed") {
      this.set({
        state: "syncing",
        resyncs: this.status.resyncs + 1,
        error:
          r === "crossed" ? "Crossed book detected" : "Sequence gap detected",
      });
      this.resync();
      return false;
    }
    if (r === "applied")
      this.set({ state: "live", lastEventTime: ev.E, lastUpdateId: ev.u });
    return true;
  }

  private drain() {
    const pending = this.buffer;
    this.buffer = [];
    for (const ev of pending) if (!this.applyOne(ev)) return;
  }

  private async resync() {
    if (this.snapshotInFlight || this.stopped) return;
    this.snapshotInFlight = true;
    try {
      const base =
        this.market === "futures"
          ? `${FUTURES_REST}/fapi/v1/depth`
          : `${SPOT_REST}/depth`;
      const limit = this.market === "futures" ? 1000 : 5000;
      const res = await fetch(
        `${base}?symbol=${encodeURIComponent(this.symbol)}&limit=${limit}`,
      );
      if (!res.ok) throw new Error(`Snapshot HTTP ${res.status}`);
      const snap: Snapshot = snapshotSchema.parse(await res.json());
      this.book.loadSnapshot(snap);
      this.snapshotInFlight = false;
      // keep only events that can still matter, then replay through the sequence checks
      this.buffer = this.buffer.filter((e) => e.u >= snap.lastUpdateId);
      this.drain();
    } catch (e) {
      this.snapshotInFlight = false;
      this.set({ state: "error", error: (e as Error).message });
      this.reconnectTimer = setTimeout(() => this.resync(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 30_000);
    }
  }
}

/** React binding: publishes at most every `throttleMs`, so a 10 Hz stream doesn't thrash the UI. */
export function useOrderBook(symbol: string, market: Market, throttleMs = 250) {
  const [view, setView] = useState<{
    stream?: OrderBookStream;
    status?: StreamStatus;
    tick: number;
  }>({ tick: 0 });

  useEffect(() => {
    let dirty = true;
    const stream = new OrderBookStream(symbol, market, () => (dirty = true));
    stream.start();
    const id = setInterval(() => {
      if (!dirty) return;
      dirty = false;
      setView((v) => ({ stream, status: stream.status, tick: v.tick + 1 }));
    }, throttleMs);
    return () => {
      clearInterval(id);
      stream.stop();
    };
  }, [symbol, market, throttleMs]);

  return view;
}
