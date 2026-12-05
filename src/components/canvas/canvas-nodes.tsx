"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import {
  Handle,
  NodeResizer,
  Position,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/storage/db";
import type { Trade } from "@/core/journal/schema";
import {
  colorOf,
  parseBlocks,
  toggleTask,
  type Block,
  type CanvasNodeData,
  type Inline,
} from "@/core/canvas/model";
import {
  avgExitPrice,
  netPnl,
  openQty,
  rMultiple,
  realizedNet,
} from "@/core/journal/pnl";
import { useLiveTickers } from "@/data/binance";
import type { LiveAccount } from "@/data/jupiter-live";
import { fetchLiquidationEstimate } from "@/data/liquidation";
import { horizonBands, liquidationsWithin } from "@/core/market/liquidation";
import { dateTime, money, pct, pnlClass, price } from "@/lib/format";
import { cn } from "@/lib/utils";

export type CanvasRFNode = Node<CanvasNodeData>;

/** What nodes need from the board: editing state and data updates (commit = record an undo step). */
export interface CanvasApi {
  editingId?: string;
  setEditing: (id?: string) => void;
  update: (
    id: string,
    patch: Partial<CanvasNodeData>,
    commit?: boolean,
  ) => void;
  remove: (id: string) => void;
  updateEdge: (
    id: string,
    patch: {
      label?: string;
      color?: string;
      fromEnd?: "none" | "arrow";
      toEnd?: "none" | "arrow";
    },
  ) => void;
  commit: () => void;
}
export const CanvasCtx = createContext<CanvasApi | null>(null);

/** The saved wallet's live Jupiter account, fetched once per board and shared by all position cards. */
export interface LiveState {
  wallet?: string;
  loading: boolean;
  data?: LiveAccount;
  error?: string;
}
export const LiveCtx = createContext<LiveState>({ loading: false });
const useCanvas = () => useContext(CanvasCtx)!;

const SIDE_POS = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left,
} as const;

/** Four connection points (JSON Canvas sides). Any side connects to any side. */
function Sides() {
  return (
    <>
      {(Object.keys(SIDE_POS) as (keyof typeof SIDE_POS)[]).map((s) => (
        <Handle
          key={s}
          id={s}
          type="source"
          position={SIDE_POS[s]}
          className="canvas-handle"
        />
      ))}
    </>
  );
}

/** Shared card frame: border in the node colour, resize handles when selected. */
function Frame({
  id,
  selected,
  color,
  children,
  className,
  minW = 80,
  minH = 40,
  keepRatio,
}: {
  id: string;
  selected?: boolean;
  color?: string;
  children: React.ReactNode;
  className?: string;
  minW?: number;
  minH?: number;
  keepRatio?: boolean;
}) {
  const api = useCanvas();
  const c = colorOf(color);
  return (
    <>
      <NodeResizer
        isVisible={!!selected}
        minWidth={minW}
        minHeight={minH}
        keepAspectRatio={keepRatio}
        onResizeEnd={api.commit}
        lineClassName="canvas-resize-line"
        handleClassName="canvas-resize-handle"
      />
      <div
        data-node-id={id}
        className={cn(
          "canvas-card h-full w-full overflow-hidden rounded-[6px] border bg-card text-card-foreground",
          selected && "canvas-card-selected",
          className,
        )}
        style={
          c
            ? {
                borderColor: c,
                background: `color-mix(in oklab, ${c} 9%, var(--card))`,
              }
            : undefined
        }
      >
        {children}
      </div>
      <Sides />
    </>
  );
}

// ---------- text ----------

export function TextNode({ id, data, selected }: NodeProps<CanvasRFNode>) {
  const api = useCanvas();
  const d = data as Extract<CanvasNodeData, { kind: "text" }>;
  const editing = api.editingId === id;
  const ta = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);

  useEffect(() => {
    if (editing) {
      const el = ta.current!;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [editing]);
  // only capture the wheel (to scroll the card) when its text doesn't fit; otherwise the wheel zooms the canvas
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const check = () => setOverflow(el.scrollHeight > el.clientHeight + 1);
    const ro = new ResizeObserver(check);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [editing]);

  const finish = () => {
    api.setEditing(undefined);
    if (!d.text.trim()) api.remove(id);
    else api.commit();
  };

  return (
    <Frame id={id} selected={selected} color={d.color}>
      {editing ? (
        <textarea
          ref={ta}
          value={d.text}
          onChange={(e) => api.update(id, { text: e.target.value })}
          onBlur={finish}
          onKeyDown={(e) => {
            if (
              e.key === "Escape" ||
              (e.key === "Enter" && (e.ctrlKey || e.metaKey))
            ) {
              e.preventDefault();
              ta.current?.blur();
            }
            e.stopPropagation();
          }}
          placeholder="Write… (# heading, - list, - [ ] task, **bold**)"
          className="nodrag nowheel nopan h-full w-full resize-none bg-transparent px-3 py-2.5 text-sm leading-relaxed outline-none placeholder:text-muted-foreground/60"
        />
      ) : (
        <div
          ref={body}
          className={cn(
            "h-full px-3 py-2.5 text-sm leading-relaxed",
            overflow && "nowheel overflow-y-auto",
          )}
        >
          <Markdown
            text={d.text}
            onToggle={(line) =>
              api.update(id, { text: toggleTask(d.text, line) }, true)
            }
          />
        </div>
      )}
    </Frame>
  );
}

function Markdown({
  text,
  onToggle,
}: {
  text: string;
  onToggle: (line: number) => void;
}) {
  const blocks = parseBlocks(text);
  return (
    <div className="space-y-0.5 break-words">
      {blocks.map((b, i) => (
        <BlockView key={i} b={b} onToggle={onToggle} />
      ))}
    </div>
  );
}

function BlockView({
  b,
  onToggle,
}: {
  b: Block;
  onToggle: (line: number) => void;
}) {
  switch (b.t) {
    case "gap":
      return <div className="h-2" />;
    case "h":
      return (
        <div
          className={cn(
            "font-semibold",
            b.level === 1 ? "text-base" : "text-sm",
            b.level === 3 && "text-muted-foreground",
          )}
        >
          {inline(b.inl)}
        </div>
      );
    case "li":
      return (
        <div className="flex gap-2">
          <span className="text-muted-foreground">•</span>
          <span>{inline(b.inl)}</span>
        </div>
      );
    case "task":
      return (
        <label className="nodrag flex cursor-pointer items-start gap-2">
          <input
            type="checkbox"
            checked={b.done}
            onChange={() => onToggle(b.line)}
            className="mt-1 accent-[var(--profit)]"
          />
          <span className={cn(b.done && "text-muted-foreground line-through")}>
            {inline(b.inl)}
          </span>
        </label>
      );
    case "quote":
      return (
        <div className="border-l-2 border-border pl-2 text-muted-foreground">
          {inline(b.inl)}
        </div>
      );
    case "p":
      return <div>{inline(b.inl)}</div>;
  }
}

function inline(xs: Inline[]) {
  return xs.map((x, i) => {
    switch (x.t) {
      case "bold":
        return <strong key={i}>{x.v}</strong>;
      case "italic":
        return <em key={i}>{x.v}</em>;
      case "code":
        return (
          <code key={i} className="rounded bg-muted px-1 text-[0.85em]">
            {x.v}
          </code>
        );
      case "link":
        return (
          <a
            key={i}
            href={x.href}
            target="_blank"
            rel="noreferrer noopener"
            className="nodrag text-[#5aa9ff] underline underline-offset-2"
          >
            {x.v}
          </a>
        );
      default:
        return <span key={i}>{x.v}</span>;
    }
  });
}

// ---------- group ----------

export function GroupNode({ id, data, selected }: NodeProps<CanvasRFNode>) {
  const api = useCanvas();
  const d = data as Extract<CanvasNodeData, { kind: "group" }>;
  const c = colorOf(d.color) ?? "var(--muted-foreground)";
  const editing = api.editingId === id;
  return (
    <>
      <NodeResizer
        isVisible={!!selected}
        minWidth={120}
        minHeight={80}
        onResizeEnd={api.commit}
        lineClassName="canvas-resize-line"
        handleClassName="canvas-resize-handle"
      />
      <div
        className="h-full w-full rounded-[8px] border"
        style={{
          borderColor: `color-mix(in oklab, ${c} ${selected ? 80 : 45}%, transparent)`,
          background: `color-mix(in oklab, ${c} 6%, transparent)`,
        }}
      />
      <div className="absolute -top-7 left-0 max-w-full">
        {editing ? (
          <input
            autoFocus
            defaultValue={d.label}
            onBlur={(e) => {
              api.update(id, { label: e.target.value.trim() }, true);
              api.setEditing(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape")
                (e.target as HTMLInputElement).blur();
              e.stopPropagation();
            }}
            className="nodrag rounded border border-ring bg-background px-1.5 py-0.5 text-sm outline-none"
          />
        ) : (
          <div
            className="truncate rounded px-1.5 py-0.5 text-sm font-medium"
            style={{ color: colorOf(d.color) ?? "var(--muted-foreground)" }}
          >
            {d.label || "Group"}
          </div>
        )}
      </div>
      <Sides />
    </>
  );
}

// ---------- image ----------

export function ImageNode({ id, data, selected }: NodeProps<CanvasRFNode>) {
  const d = data as Extract<CanvasNodeData, { kind: "image" }>;
  return (
    <Frame
      id={id}
      selected={selected}
      color={d.color}
      minW={40}
      minH={30}
      keepRatio
      className="bg-transparent"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- user images (data URLs), not optimisable */}
      <img
        src={d.src}
        alt=""
        draggable={false}
        className="h-full w-full object-contain"
      />
    </Frame>
  );
}

// ---------- trade (live from the journal) ----------

export function TradeNode({ id, data, selected }: NodeProps<CanvasRFNode>) {
  const d = data as Extract<CanvasNodeData, { kind: "trade" }>;
  const t = useLiveQuery(() => db.trades.get(d.tradeId), [d.tradeId], null);
  return (
    <Frame id={id} selected={selected} color={d.color} minW={180} minH={90}>
      <div className="flex h-full flex-col gap-1.5 px-3 py-2.5 text-sm">
        {t === null ? (
          <span className="text-muted-foreground">Loading trade…</span>
        ) : !t ? (
          <span className="text-muted-foreground">
            This trade was deleted from the journal.
          </span>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold">
                {t.symbol}{" "}
                <span
                  className={t.side === "long" ? "text-profit" : "text-loss"}
                >
                  {t.side}
                </span>
              </span>
              <span className="text-xs text-muted-foreground">
                {dateTime(t.entryTime)}
              </span>
            </div>
            <div className="text-xs text-muted-foreground tabular">
              {price(t.entryPrice)} →{" "}
              {openQty(t) > 0 ? "open" : price(avgExitPrice(t))}
              {t.leverage ? ` · ${t.leverage}x` : ""}
            </div>
            <TradeResult t={t} />
            {t.stopLoss.status === "none" && (
              <div className="text-xs font-medium text-loss">No stop loss</div>
            )}
            {t.notes && (
              <div className="line-clamp-2 text-xs text-muted-foreground">
                {t.notes}
              </div>
            )}
          </>
        )}
      </div>
    </Frame>
  );
}

function TradeResult({ t }: { t: Trade }) {
  const net = netPnl(t);
  const r = rMultiple(t);
  const shown = net ?? realizedNet(t);
  return (
    <div className="flex items-baseline gap-3 tabular">
      <span className={cn("text-lg font-semibold", pnlClass(shown))}>
        {money(shown, { sign: true })}
      </span>
      {net === undefined && (
        <span className="text-xs text-muted-foreground">realised so far</span>
      )}
      {r !== undefined && (
        <span className="text-xs text-muted-foreground">
          {r >= 0 ? "+" : ""}
          {r.toFixed(2)}R
        </span>
      )}
    </div>
  );
}

// ---------- coin (live market) ----------

export function CoinNode({ id, data, selected }: NodeProps<CanvasRFNode>) {
  const d = data as Extract<CanvasNodeData, { kind: "coin" }>;
  const { tickers } = useLiveTickers([d.symbol]);
  const tk = tickers[d.symbol];
  const [liq, setLiq] = useState<
    { sym: string; long: number; short: number } | { sym: string; none: true }
  >();

  useEffect(() => {
    let off = false;
    fetchLiquidationEstimate(d.symbol, "14d")
      .then(({ estimate: e }) => {
        if (off) return;
        const band = horizonBands(e.candles, [3])?.[0];
        if (band === undefined || e.coverage.withOi / e.coverage.candles < 0.9)
          return setLiq({ sym: d.symbol, none: true });
        const [w] = liquidationsWithin(e, e.lastPrice, [band]);
        setLiq({ sym: d.symbol, long: w.longBelow, short: w.shortAbove });
      })
      .catch(() => !off && setLiq({ sym: d.symbol, none: true }));
    return () => {
      off = true;
    };
  }, [d.symbol]);

  const cur = liq?.sym === d.symbol ? liq : undefined;
  const total = cur && !("none" in cur) ? cur.long + cur.short : 0;
  const l =
    cur && !("none" in cur) && total
      ? Math.round((cur.long / total) * 100)
      : undefined;

  return (
    <Frame id={id} selected={selected} color={d.color} minW={160} minH={80}>
      <div className="flex h-full flex-col gap-1.5 px-3 py-2.5 text-sm">
        <div className="flex items-baseline justify-between">
          <span className="font-semibold">{d.symbol.replace(/USDT$/, "")}</span>
          <span
            className={cn(
              "text-xs tabular",
              tk && (tk.changePct >= 0 ? "text-profit" : "text-loss"),
            )}
          >
            {tk ? `${pct(tk.changePct, 2, true)} 24h` : ""}
          </span>
        </div>
        <div className="text-lg font-semibold tabular">
          {tk ? price(tk.price) : "…"}
        </div>
        {l !== undefined ? (
          <div className="mt-auto">
            <div className="mb-0.5 flex justify-between text-[11px] tabular">
              <span className="text-loss">{l}% longs</span>
              <span className="text-profit">shorts {100 - l}%</span>
            </div>
            <div className="flex h-1.5 overflow-hidden rounded-full">
              <div className="bg-loss" style={{ width: `${l}%` }} />
              <div className="bg-profit" style={{ width: `${100 - l}%` }} />
            </div>
          </div>
        ) : (
          <div className="mt-auto text-[11px] text-muted-foreground">
            {cur ? "No liquidation estimate" : "Estimating liquidations…"}
          </div>
        )}
      </div>
    </Frame>
  );
}

// ---------- open position (live from the wallet) ----------

export function PositionNode({ id, data, selected }: NodeProps<CanvasRFNode>) {
  const d = data as Extract<CanvasNodeData, { kind: "position" }>;
  const live = useContext(LiveCtx);
  const p = live.data?.positions.find((x) => x.id === d.positionId);
  const toLiq = p ? ((p.liquidation - p.mark) / p.mark) * 100 : undefined;
  return (
    <Frame id={id} selected={selected} color={d.color} minW={200} minH={100}>
      <div className="flex h-full flex-col gap-1.5 px-3 py-2.5 text-sm">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-semibold">
            {d.symbol}{" "}
            <span className={d.side === "long" ? "text-profit" : "text-loss"}>
              {d.side}
            </span>
            {p && (
              <span className="ml-1 text-xs font-normal text-muted-foreground">
                {p.leverage.toFixed(1)}x
              </span>
            )}
          </span>
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
            {p && <span className="size-1.5 rounded-full bg-profit" />}
            Jupiter
          </span>
        </div>
        {!live.wallet ? (
          <span className="text-xs text-muted-foreground">
            Add your wallet address in Settings to see this position live.
          </span>
        ) : !live.data ? (
          <span className="text-xs text-muted-foreground">
            {live.error ? `Couldn't load: ${live.error}` : "Loading position…"}
          </span>
        ) : !p ? (
          <span className="text-xs text-muted-foreground">
            Closed: no longer open in this wallet.
          </span>
        ) : (
          <>
            <div className="text-xs text-muted-foreground tabular">
              {money(p.sizeUsd)} · {price(p.entry)} → {price(p.mark)}
            </div>
            <div className="flex items-baseline gap-2 tabular">
              <span className={cn("text-lg font-semibold", pnlClass(p.pnlUsd))}>
                {money(p.pnlUsd, { sign: true })}
              </span>
              <span className="text-xs text-muted-foreground">
                {pct((p.pnlUsd / p.collateralUsd) * 100, 1, true)} of margin
              </span>
            </div>
            <div className="text-xs tabular">
              <span className="text-muted-foreground">Liquidation </span>
              {price(p.liquidation)}{" "}
              <span
                className={cn(
                  toLiq !== undefined && Math.abs(toLiq) < 5
                    ? "text-loss"
                    : "text-muted-foreground",
                )}
              >
                {pct(toLiq, 1, true)}
              </span>
            </div>
            <div className="mt-auto text-xs">
              {p.hasStopLoss ? (
                <span>Stop loss ✓</span>
              ) : (
                <span className="font-medium text-loss">No stop loss</span>
              )}
              <span className="ml-2 text-muted-foreground">
                Take profit {p.hasTakeProfit ? "✓" : "—"}
              </span>
            </div>
          </>
        )}
      </div>
    </Frame>
  );
}

export const NODE_TYPES = {
  text: TextNode,
  frame: GroupNode,
  image: ImageNode,
  trade: TradeNode,
  coin: CoinNode,
  position: PositionNode,
};
