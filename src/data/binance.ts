"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";

/** Public, keyless Binance endpoints — callable straight from the browser, so they work on static hosting. */
export const SPOT_REST = "https://api.binance.com/api/v3";
export const SPOT_WS = "wss://stream.binance.com:9443/stream";
export const FUTURES_REST = "https://fapi.binance.com";

export interface Ticker {
  symbol: string;
  price: number;
  open: number;
  high: number;
  low: number;
  quoteVolume: number;
  changePct: number;
  updatedAt: number;
}

const restTicker = z.object({
  symbol: z.string(),
  lastPrice: z.coerce.number(),
  openPrice: z.coerce.number(),
  highPrice: z.coerce.number(),
  lowPrice: z.coerce.number(),
  quoteVolume: z.coerce.number(),
});

const wsMiniTicker = z.object({
  s: z.string(),
  c: z.coerce.number(),
  o: z.coerce.number(),
  h: z.coerce.number(),
  l: z.coerce.number(),
  q: z.coerce.number(),
  E: z.number(),
});

export async function fetchTickers(symbols: string[]): Promise<Ticker[]> {
  const url = `${SPOT_REST}/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(symbols))}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Binance ${res.status}`);
  const data = z.array(restTicker).parse(await res.json());
  return data.map((t) => ({
    symbol: t.symbol,
    price: t.lastPrice,
    open: t.openPrice,
    high: t.highPrice,
    low: t.lowPrice,
    quoteVolume: t.quoteVolume,
    changePct: t.openPrice
      ? ((t.lastPrice - t.openPrice) / t.openPrice) * 100
      : 0,
    updatedAt: Date.now(),
  }));
}

export async function fetchPrice(symbol: string): Promise<number> {
  const res = await fetch(
    `${SPOT_REST}/ticker/price?symbol=${encodeURIComponent(symbol)}`,
  );
  if (!res.ok) throw new Error(`Unknown symbol ${symbol}`);
  return z.object({ price: z.coerce.number() }).parse(await res.json()).price;
}

export type ConnState = "connecting" | "live" | "polling" | "error";

/**
 * Live tickers: REST snapshot first, then the combined miniTicker websocket.
 * Falls back to polling REST every 5s if the socket can't connect (e.g. blocked network).
 */
export function useLiveTickers(symbols: string[]) {
  const [tickers, setTickers] = useState<Record<string, Ticker>>({});
  const [state, setState] = useState<ConnState>("connecting");
  const key = symbols.join(",");
  const retry = useRef(0);

  useEffect(() => {
    if (!symbols.length) return;
    let ws: WebSocket | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let closed = false;

    const merge = (list: Ticker[]) =>
      setTickers((prev) => ({
        ...prev,
        ...Object.fromEntries(list.map((t) => [t.symbol, t])),
      }));

    fetchTickers(symbols)
      .then(merge)
      .catch(() => setState("error"));

    const startPolling = () => {
      if (poll) return;
      setState("polling");
      poll = setInterval(
        () =>
          fetchTickers(symbols)
            .then(merge)
            .catch(() => setState("error")),
        5000,
      );
    };

    const connect = () => {
      const streams = symbols
        .map((s) => `${s.toLowerCase()}@miniTicker`)
        .join("/");
      ws = new WebSocket(`${SPOT_WS}?streams=${streams}`);
      ws.onopen = () => {
        retry.current = 0;
        setState("live");
        if (poll) {
          clearInterval(poll);
          poll = undefined;
        }
      };
      ws.onmessage = (ev) => {
        const parsed = wsMiniTicker.safeParse(JSON.parse(ev.data).data);
        if (!parsed.success) return;
        const t = parsed.data;
        merge([
          {
            symbol: t.s,
            price: t.c,
            open: t.o,
            high: t.h,
            low: t.l,
            quoteVolume: t.q,
            changePct: t.o ? ((t.c - t.o) / t.o) * 100 : 0,
            updatedAt: t.E,
          },
        ]);
      };
      ws.onclose = () => {
        if (closed) return;
        startPolling();
        retry.current = Math.min(retry.current + 1, 6);
        reconnect = setTimeout(connect, 1000 * 2 ** retry.current);
      };
    };
    connect();

    return () => {
      closed = true;
      ws?.close();
      if (poll) clearInterval(poll);
      if (reconnect) clearTimeout(reconnect);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { tickers, state };
}

export interface Kline {
  time: number; // ms open time
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume: number;
}

const klineRow = z
  .tuple([
    z.number(),
    z.coerce.number(),
    z.coerce.number(),
    z.coerce.number(),
    z.coerce.number(),
    z.coerce.number(),
    z.number(),
    z.coerce.number(),
  ])
  .rest(z.unknown());

export async function fetchKlines(
  symbol: string,
  interval: string,
  limit = 500,
  futures = false,
): Promise<Kline[]> {
  const base = futures
    ? `${FUTURES_REST}/fapi/v1/klines`
    : `${SPOT_REST}/klines`;
  const res = await fetch(
    `${base}?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${limit}`,
  );
  if (!res.ok) throw new Error(`Binance ${res.status}`);
  const rows = z.array(klineRow).parse(await res.json());
  return rows.map((r) => ({
    time: r[0],
    open: r[1],
    high: r[2],
    low: r[3],
    close: r[4],
    volume: r[5],
    quoteVolume: r[7],
  }));
}
