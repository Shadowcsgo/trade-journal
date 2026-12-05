"use client";

import "@xyflow/react/dist/style.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  MarkerType,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useReactFlow,
  useViewport,
  ViewportPortal,
  getNodesBounds,
  type Connection,
  type EdgeChangeset,
  type FinalConnectionState,
  type NodeChangeset,
  type Viewport,
} from "@xyflow/react";
import {
  ArrowRightLeft,
  Axis3d,
  Circle,
  Coins,
  Eraser,
  Frame,
  Group,
  Hand,
  ImagePlus,
  Keyboard,
  Minus,
  MousePointer2,
  MoveUpRight,
  Pencil,
  Receipt,
  Redo2,
  Spline,
  Square,
  Trash2,
  Type,
  Undo2,
  Wallet,
} from "lucide-react";
import { toPng } from "html-to-image";
import { toast } from "sonner";
import {
  DrawSurface,
  ShapeView,
  type DrawStyle,
} from "@/components/draw/draw-surface";
import { useLiveAccount } from "@/hooks/use-live-account";
import { fetchLiveAccount } from "@/data/jupiter-live";
import { INKS } from "@/components/draw/draw-toolbar";
import {
  CanvasCtx,
  LiveCtx,
  NODE_TYPES,
  type CanvasApi,
  type CanvasRFNode,
} from "./canvas-nodes";
import { EDGE_TYPES, type CanvasRFEdge } from "./canvas-edge";
import { TradePicker } from "./trade-picker";
import {
  colorOf,
  DEFAULT_SIZE,
  fromJsonCanvas,
  migrateLegacy,
  PRESET_COLORS,
  toJsonCanvas,
  type CanvasDoc,
  type CanvasEdge,
  type CanvasNode,
  type CanvasNodeData,
  type Side,
} from "@/core/canvas/model";
import type { Shape, Tool as InkTool } from "@/core/draw/shapes";
import { db, newId, useSettings, type Board } from "@/storage/db";
import { cn } from "@/lib/utils";

type InkKind =
  "pen" | "line" | "arrow" | "rect" | "ellipse" | "curve" | "axes" | "eraser";
type Tool = "select" | "hand" | "text" | "group" | InkKind;
const INK_TOOLS: InkKind[] = [
  "pen",
  "line",
  "arrow",
  "rect",
  "ellipse",
  "curve",
  "axes",
  "eraser",
];
const isInk = (t: Tool): t is InkKind => (INK_TOOLS as string[]).includes(t);
const KEYS: Record<string, Tool> = {
  v: "select",
  h: "hand",
  t: "text",
  f: "group",
  p: "pen",
  l: "line",
  a: "arrow",
  r: "rect",
  o: "ellipse",
  c: "curve",
  g: "axes",
  e: "eraser",
};
const IDENTITY = {
  toScreen: (p: { x: number; y: number }) => p,
  fromScreen: (p: { x: number; y: number }) => p,
};
const EDGE_GREY = "#8f8e88";
const OPPOSITE: Record<Side, Side> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

// ---------- conversion between the stored model and React Flow ----------

const sortGroups = (ns: CanvasRFNode[]) =>
  [...ns].sort(
    (a, b) => Number(b.data.kind === "group") - Number(a.data.kind === "group"),
  );

function toRFNode(n: CanvasNode, selected = false): CanvasRFNode {
  return {
    id: n.id,
    // "group" is a built-in React Flow type with its own styling, so frames use their own type name
    type: n.data.kind === "group" ? "frame" : n.data.kind,
    position: { x: n.x, y: n.y },
    width: n.width,
    height: n.height,
    data: n.data,
    zIndex: n.data.kind === "group" ? -1 : 0,
    selected,
  };
}
function fromRFNode(n: CanvasRFNode): CanvasNode {
  const size = DEFAULT_SIZE[n.data.kind];
  return {
    id: n.id,
    x: n.position.x,
    y: n.position.y,
    width: n.width ?? n.measured?.width ?? size.width,
    height: n.height ?? n.measured?.height ?? size.height,
    data: n.data,
  };
}
function markers(e: Pick<CanvasEdge, "color" | "fromEnd" | "toEnd">) {
  const m = {
    type: MarkerType.ArrowClosed,
    color: colorOf(e.color) ?? EDGE_GREY,
    width: 16,
    height: 16,
  };
  return {
    markerEnd: e.toEnd === "none" ? undefined : m,
    markerStart: e.fromEnd === "arrow" ? m : undefined,
  };
}
function toRFEdge(e: CanvasEdge, selected = false): CanvasRFEdge {
  return {
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.fromSide ?? null,
    targetHandle: e.toSide ?? null,
    type: "canvas",
    data: {
      label: e.label,
      color: e.color,
      fromEnd: e.fromEnd,
      toEnd: e.toEnd,
    },
    selected,
    ...markers(e),
  };
}
function fromRFEdge(e: CanvasRFEdge): CanvasEdge {
  return {
    id: e.id,
    source: e.source,
    target: e.target,
    fromSide: (e.sourceHandle ?? undefined) as Side | undefined,
    toSide: (e.targetHandle ?? undefined) as Side | undefined,
    label: e.data?.label,
    color: e.data?.color,
    fromEnd: e.data?.fromEnd,
    toEnd: e.data?.toEnd,
  };
}

const box = (n: CanvasRFNode) => ({
  x: n.position.x,
  y: n.position.y,
  w: n.width ?? n.measured?.width ?? 0,
  h: n.height ?? n.measured?.height ?? 0,
});
const inside = (outer: CanvasRFNode, inner: CanvasRFNode) => {
  const a = box(outer),
    b = box(inner);
  return (
    b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h
  );
};

/** Re-ids a fragment and moves its top-left to `at`, keeping edges between the copied nodes. */
function reid(doc: CanvasDoc, at?: { x: number; y: number }): CanvasDoc {
  const ids = new Map(doc.nodes.map((n) => [n.id, newId()]));
  const minX = Math.min(...doc.nodes.map((n) => n.x)),
    minY = Math.min(...doc.nodes.map((n) => n.y));
  const dx = at ? at.x - minX : 24,
    dy = at ? at.y - minY : 24;
  return {
    nodes: doc.nodes.map((n) => ({
      ...n,
      id: ids.get(n.id)!,
      x: n.x + dx,
      y: n.y + dy,
    })),
    edges: doc.edges
      .filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => ({
        ...e,
        id: newId(),
        source: ids.get(e.source)!,
        target: ids.get(e.target)!,
      })),
    shapes: [],
  };
}

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return (
    !!el &&
    (el.tagName === "INPUT" ||
      el.tagName === "TEXTAREA" ||
      el.isContentEditable)
  );
};

export function CanvasBoard({ board }: { board: Board }) {
  return (
    <ReactFlowProvider>
      <Inner board={board} />
    </ReactFlowProvider>
  );
}

function Inner({ board }: { board: Board }) {
  const initial = useMemo<CanvasDoc>(
    () =>
      board.nodes
        ? { nodes: board.nodes, edges: board.edges ?? [], shapes: board.shapes }
        : migrateLegacy(board.shapes),
    // the board is read once; afterwards this component owns the state and saves it back
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [nodes, setNodes] = useState<CanvasRFNode[]>(() =>
    sortGroups(initial.nodes.map((n) => toRFNode(n))),
  );
  const [edges, setEdges] = useState<CanvasRFEdge[]>(() =>
    initial.edges.map((e) => toRFEdge(e)),
  );
  const [shapes, setShapes] = useState<Shape[]>(initial.shapes);
  const [tool, setTool] = useState<Tool>("select");
  const [ink, setInk] = useState<DrawStyle>({
    color: INKS[0],
    width: 2,
    dashed: false,
  });
  const [editingId, setEditing] = useState<string>();
  const [snap, setSnap] = useState(false);
  const [tradeOpen, setTradeOpen] = useState(false);
  const [coinOpen, setCoinOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const { walletAddress } = useSettings();
  // only poll the wallet while the board has position cards
  const hasPositions = nodes.some((n) => n.data.kind === "position");
  const live = useLiveAccount(hasPositions ? walletAddress : undefined);
  const rf = useReactFlow<CanvasRFNode, CanvasRFEdge>();
  const vp = useViewport();
  const wrap = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pointer = useRef<{ x: number; y: number } | undefined>(undefined);
  const clip = useRef<CanvasDoc | undefined>(undefined);

  // ---------- history + autosave ----------
  const latest = useRef({ nodes, edges, shapes });
  useEffect(() => {
    latest.current = { nodes, edges, shapes };
  });
  const committed = useRef<CanvasDoc>(initial);
  const hist = useRef<{ past: CanvasDoc[]; future: CanvasDoc[] }>({
    past: [],
    future: [],
  });
  const [histLen, setHistLen] = useState({ past: 0, future: 0 });
  const [rev, setRev] = useState(0);
  const commit = useCallback(() => setRev((r) => r + 1), []);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const snapshot = (): CanvasDoc => ({
    nodes: latest.current.nodes.map(fromRFNode),
    edges: latest.current.edges.map(fromRFEdge),
    shapes: latest.current.shapes,
  });
  const save = useCallback(
    (doc: CanvasDoc) => {
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        db.boards.update(board.id, {
          ...doc,
          viewport: rf.getViewport(),
          updatedAt: Date.now(),
        });
        saveTimer.current = undefined;
      }, 400);
    },
    [board.id, rf],
  );
  useEffect(() => {
    if (!rev) return;
    const snap = snapshot();
    if (JSON.stringify(snap) === JSON.stringify(committed.current)) return;
    hist.current.past = [...hist.current.past.slice(-99), committed.current];
    hist.current.future = [];
    committed.current = snap;
    setHistLen({ past: hist.current.past.length, future: 0 });
    save(snap);
    // snapshot() reads the latest state through a ref
  }, [rev, save]);
  // write any pending change when leaving the board
  useEffect(
    () => () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        db.boards.update(board.id, {
          ...committed.current,
          viewport: rf.getViewport(),
          updatedAt: Date.now(),
        });
      }
    },
    [board.id, rf],
  );

  const restore = (d: CanvasDoc) => {
    setNodes(sortGroups(d.nodes.map((n) => toRFNode(n))));
    setEdges(d.edges.map((e) => toRFEdge(e)));
    setShapes(d.shapes);
    committed.current = d;
    setHistLen({
      past: hist.current.past.length,
      future: hist.current.future.length,
    });
    save(d);
  };
  const undo = () => {
    const prev = hist.current.past.pop();
    if (!prev) return;
    hist.current.future.unshift(committed.current);
    restore(prev);
  };
  const redo = () => {
    const next = hist.current.future.shift();
    if (!next) return;
    hist.current.past.push(committed.current);
    restore(next);
  };

  // ---------- node/edge operations ----------
  const api: CanvasApi = {
    editingId,
    setEditing,
    commit,
    update: (id, patch, c) => {
      setNodes((ns) =>
        ns.map((n) =>
          n.id === id
            ? { ...n, data: { ...n.data, ...patch } as CanvasNodeData }
            : n,
        ),
      );
      if (c) commit();
    },
    remove: (id) => {
      setNodes((ns) => ns.filter((n) => n.id !== id));
      setEdges((es) => es.filter((e) => e.source !== id && e.target !== id));
      commit();
    },
    updateEdge: (id, patch) => {
      setEdges((es) =>
        es.map((e) =>
          e.id === id
            ? {
                ...e,
                data: { ...e.data, ...patch },
                ...markers({ ...e.data, ...patch }),
              }
            : e,
        ),
      );
      commit();
    },
  };

  const center = () => {
    const r = wrap.current!.getBoundingClientRect();
    return rf.screenToFlowPosition({
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
    });
  };

  /** Adds nodes/edges (already in canvas coordinates), selects them and records an undo step. */
  const insert = (doc: CanvasDoc, edit?: string) => {
    setNodes((ns) =>
      sortGroups([
        ...ns.map((n) => ({ ...n, selected: false })),
        ...doc.nodes.map((n) => toRFNode(n, !edit)),
      ]),
    );
    setEdges((es) => [
      ...es.map((e) => ({ ...e, selected: false })),
      ...doc.edges.map((e) => toRFEdge(e)),
    ]);
    if (doc.shapes.length) setShapes((s) => [...s, ...doc.shapes]);
    if (edit) setEditing(edit);
    else commit();
  };
  /** Nearest spot to (x, y) where a w×h card doesn't cover another card (frames don't count). */
  const freeSpot = (
    x: number,
    y: number,
    w: number,
    h: number,
    also: { x: number; y: number; w: number; h: number }[] = [],
  ) => {
    const cards = [
      ...nodes.filter((n) => n.data.kind !== "group").map(box),
      ...also,
    ];
    const clear = (px: number, py: number) =>
      cards.every(
        (b) =>
          px + w + 16 <= b.x ||
          px >= b.x + b.w + 16 ||
          py + h + 16 <= b.y ||
          py >= b.y + b.h + 16,
      );
    for (let ring = 0; ring <= 6; ring++)
      for (const [dx, dy] of ring
        ? [
            [1, 0],
            [0, 1],
            [-1, 0],
            [0, -1],
            [1, 1],
            [-1, 1],
            [1, -1],
            [-1, -1],
          ]
        : [[0, 0]]) {
        const px = x + dx * ring * (w + 24),
          py = y + dy * ring * (h + 24);
        if (clear(px, py)) return { x: px, y: py };
      }
    return { x, y };
  };

  /** Places one card per open Jupiter position that isn't on the board yet, side by side near the centre. */
  const addPositions = async () => {
    if (!walletAddress) {
      toast.error(
        "Add your Solana wallet address in Settings first (public address only).",
      );
      return;
    }
    let acc = live.data;
    if (!acc) {
      const t = toast.loading("Reading your open positions…");
      try {
        acc = await fetchLiveAccount(walletAddress);
      } catch (e) {
        toast.error(`Could not load positions: ${(e as Error).message}`, {
          id: t,
        });
        return;
      }
      toast.dismiss(t);
    }
    const onBoard = new Set(
      nodes.flatMap((n) =>
        n.data.kind === "position" ? [n.data.positionId] : [],
      ),
    );
    const fresh = acc.positions.filter((p) => !onBoard.has(p.id));
    if (!acc.positions.length)
      return void toast.message("No open positions in this wallet right now.");
    if (!fresh.length)
      return void toast.message(
        "All open positions are already on this board.",
      );
    const { width: w, height: h } = DEFAULT_SIZE.position;
    const c = center();
    const placed: CanvasNode[] = [];
    fresh.forEach((p, i) => {
      const want = {
        x: c.x - (fresh.length * (w + 24)) / 2 + i * (w + 24),
        y: c.y - h / 2,
      };
      const spot = freeSpot(
        want.x,
        want.y,
        w,
        h,
        placed.map((n) => ({ x: n.x, y: n.y, w, h })),
      );
      placed.push({
        id: newId(),
        ...spot,
        width: w,
        height: h,
        data: {
          kind: "position",
          positionId: p.id,
          symbol: p.symbol,
          side: p.side,
        },
      });
    });
    insert({ nodes: placed, edges: [], shapes: [] });
    toast.success(
      `Added ${placed.length} open position${placed.length === 1 ? "" : "s"}`,
    );
  };

  /** Renders every card, connection and ink stroke (not just what is on screen) to a PNG. */
  const exportPng = async () => {
    const el = wrap.current?.querySelector<HTMLElement>(
      ".react-flow__viewport",
    );
    const pts = shapes.flatMap((sh) => sh.points);
    if (!el || (!nodes.length && !pts.length))
      return void toast.message("Nothing to export yet.");
    const nb = nodes.length ? getNodesBounds(nodes) : undefined;
    const x0 = Math.min(nb?.x ?? Infinity, ...pts.map((p) => p.x)),
      y0 = Math.min(nb?.y ?? Infinity, ...pts.map((p) => p.y)),
      x1 = Math.max(nb ? nb.x + nb.width : -Infinity, ...pts.map((p) => p.x)),
      y1 = Math.max(nb ? nb.y + nb.height : -Infinity, ...pts.map((p) => p.y));
    const pad = 48;
    const w = x1 - x0 + pad * 2,
      h = y1 - y0 + pad * 2;
    // up to 2x for sharpness, never past 8000px on a side
    const scale = Math.min(2, 8000 / Math.max(w, h));
    const W = Math.round(w * scale),
      H = Math.round(h * scale);
    // selection rings and open editors should not end up in the picture
    setEditing(undefined);
    setNodes((ns) =>
      ns.map((n) => (n.selected ? { ...n, selected: false } : n)),
    );
    setEdges((es) =>
      es.map((e) => (e.selected ? { ...e, selected: false } : e)),
    );
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r)),
    );
    const t = toast.loading("Rendering PNG…");
    try {
      const url = await toPng(el, {
        backgroundColor: "#121211",
        width: W,
        height: H,
        style: {
          width: `${W}px`,
          height: `${H}px`,
          transform: `translate(${(pad - x0) * scale}px, ${(pad - y0) * scale}px) scale(${scale})`,
        },
        filter: (n) =>
          !(
            n instanceof Element &&
            (n.classList.contains("react-flow__handle") ||
              n.classList.contains("react-flow__resize-control"))
          ),
      });
      const a = document.createElement("a");
      a.href = url;
      a.download = `${board.name.replace(/[^\w-]+/g, "_")}.png`;
      a.click();
      toast.success("PNG downloaded", { id: t });
    } catch (e) {
      toast.error(`Could not render the image: ${(e as Error).message}`, {
        id: t,
      });
    }
  };
  const exportRef = useRef(exportPng);
  useEffect(() => {
    exportRef.current = exportPng;
  });
  // the page header's Export menu asks the board for a PNG
  useEffect(() => {
    const on = () => exportRef.current();
    window.addEventListener("canvas:export-png", on);
    return () => window.removeEventListener("canvas:export-png", on);
  }, []);

  /** `avoid`: shift to the nearest free spot (for cards added from the toolbar, not where the user clicked). */
  const addNode = (
    data: CanvasNodeData,
    at: { x: number; y: number },
    centered = true,
    size = DEFAULT_SIZE[data.kind],
    avoid = false,
  ) => {
    const x0 = at.x - (centered ? size.width / 2 : 0),
      y0 = at.y - (centered ? size.height / 2 : 0);
    const pos = avoid
      ? freeSpot(x0, y0, size.width, size.height)
      : { x: x0, y: y0 };
    const n: CanvasNode = { id: newId(), ...pos, ...size, data };
    insert(
      { nodes: [n], edges: [], shapes: [] },
      data.kind === "text" && !data.text ? n.id : undefined,
    );
    return n;
  };

  const selectedNodes = nodes.filter((n) => n.selected);
  const selectedEdges = edges.filter((e) => e.selected);

  const groupSelection = () => {
    const sel = selectedNodes;
    if (sel.length < 1) return;
    const bs = sel.map(box);
    const pad = 28;
    const x = Math.min(...bs.map((b) => b.x)) - pad,
      y = Math.min(...bs.map((b) => b.y)) - pad,
      w = Math.max(...bs.map((b) => b.x + b.w)) - x + pad,
      h = Math.max(...bs.map((b) => b.y + b.h)) - y + pad;
    const g: CanvasNode = {
      id: newId(),
      x,
      y,
      width: w,
      height: h,
      data: { kind: "group", label: "" },
    };
    setNodes((ns) =>
      sortGroups([
        ...ns.map((n) => ({ ...n, selected: false })),
        toRFNode(g, true),
      ]),
    );
    setEditing(g.id);
    commit();
  };

  const copySelection = (): CanvasDoc | undefined => {
    if (!selectedNodes.length) return;
    const ids = new Set(selectedNodes.map((n) => n.id));
    const doc: CanvasDoc = {
      nodes: selectedNodes.map(fromRFNode),
      edges: edges
        .filter((e) => ids.has(e.source) && ids.has(e.target))
        .map(fromRFEdge),
      shapes: [],
    };
    clip.current = doc;
    navigator.clipboard
      ?.writeText(JSON.stringify(toJsonCanvas(doc)))
      .catch(() => {});
    return doc;
  };
  const deleteSelection = () => {
    if (!selectedNodes.length && !selectedEdges.length) return;
    rf.deleteElements({ nodes: selectedNodes, edges: selectedEdges }).then(
      commit,
    );
  };
  const setColor = (c?: string) => {
    const ids = new Set(selectedNodes.map((n) => n.id));
    setNodes((ns) =>
      ns.map((n) =>
        ids.has(n.id)
          ? { ...n, data: { ...n.data, color: c } as CanvasNodeData }
          : n,
      ),
    );
    setEdges((es) =>
      es.map((e) =>
        e.selected
          ? {
              ...e,
              data: { ...e.data, color: c },
              ...markers({ ...e.data, color: c }),
            }
          : e,
      ),
    );
    commit();
  };

  // ---------- groups carry the cards inside them ----------
  const carry = useRef<
    Map<
      string,
      { gx: number; gy: number; kids: Map<string, { x: number; y: number }> }
    >
  >(new Map());
  const onNodeDragStart = (
    _: unknown,
    __: CanvasRFNode,
    dragged: CanvasRFNode[],
  ) => {
    const draggedIds = new Set(dragged.map((d) => d.id));
    carry.current = new Map();
    for (const g of dragged.filter((d) => d.data.kind === "group")) {
      const kids = new Map(
        nodes
          .filter((n) => !draggedIds.has(n.id) && inside(g, n))
          .map((n) => [n.id, { ...n.position }]),
      );
      carry.current.set(g.id, { gx: g.position.x, gy: g.position.y, kids });
    }
  };
  const onNodeDrag = (
    _: unknown,
    __: CanvasRFNode,
    dragged: CanvasRFNode[],
  ) => {
    if (!carry.current.size) return;
    const moves = new Map<string, { x: number; y: number }>();
    for (const g of dragged) {
      const c = carry.current.get(g.id);
      if (!c) continue;
      const dx = g.position.x - c.gx,
        dy = g.position.y - c.gy;
      for (const [id, p] of c.kids) moves.set(id, { x: p.x + dx, y: p.y + dy });
    }
    setNodes((ns) =>
      ns.map((n) =>
        moves.has(n.id) ? { ...n, position: moves.get(n.id)! } : n,
      ),
    );
  };
  const onNodeDragStop = () => {
    carry.current = new Map();
    commit();
  };

  // ---------- connections ----------
  const onConnect = (c: Connection) => {
    if (c.source === c.target) return;
    setEdges((es) => [
      ...es,
      toRFEdge({
        id: newId(),
        source: c.source,
        target: c.target,
        fromSide: (c.sourceHandle ?? undefined) as Side,
        toSide: (c.targetHandle ?? undefined) as Side,
      }),
    ]);
    commit();
  };
  /** Dropping a connection on empty canvas creates a new connected card there (Obsidian-style). */
  const onConnectEnd = (
    e: MouseEvent | TouchEvent,
    s: FinalConnectionState,
  ) => {
    if (s.isValid || !s.fromNode || s.toNode) return;
    const pt = "changedTouches" in e ? e.changedTouches[0] : e;
    const p = rf.screenToFlowPosition({ x: pt.clientX, y: pt.clientY });
    const from = (s.fromHandle?.id ?? "right") as Side;
    const { width: w, height: h } = DEFAULT_SIZE.text;
    const pos = {
      right: { x: p.x, y: p.y - h / 2 },
      left: { x: p.x - w, y: p.y - h / 2 },
      top: { x: p.x - w / 2, y: p.y - h },
      bottom: { x: p.x - w / 2, y: p.y },
    }[from];
    const n: CanvasNode = {
      id: newId(),
      ...pos,
      width: w,
      height: h,
      data: { kind: "text", text: "" },
    };
    insert(
      {
        nodes: [n],
        edges: [
          {
            id: newId(),
            source: s.fromNode.id,
            target: n.id,
            fromSide: from,
            toSide: OPPOSITE[from],
          },
        ],
        shapes: [],
      },
      n.id,
    );
  };

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target) || editingId) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && k === "y") {
        e.preventDefault();
        redo();
      } else if (mod && k === "a") {
        e.preventDefault();
        setNodes((ns) => ns.map((n) => ({ ...n, selected: true })));
      } else if (mod && k === "d") {
        e.preventDefault();
        const d = copySelection();
        if (d) insert(reid(d));
      } else if (mod && k === "c") copySelection();
      else if (mod && k === "x") {
        if (copySelection()) deleteSelection();
      } else if (mod && k === "g") {
        e.preventDefault();
        groupSelection();
      } else if (e.key === "Escape") {
        setTool("select");
        setNodes((ns) =>
          ns.map((n) => (n.selected ? { ...n, selected: false } : n)),
        );
        setEdges((es) =>
          es.map((x) => (x.selected ? { ...x, selected: false } : x)),
        );
      } else if (
        e.key === "Enter" &&
        selectedNodes.length === 1 &&
        ["text", "group"].includes(selectedNodes[0].data.kind)
      ) {
        e.preventDefault();
        setEditing(selectedNodes[0].id);
      } else if (e.shiftKey && e.code === "Digit1")
        rf.fitView({ padding: 0.2, duration: 300 });
      else if (!mod && !e.altKey && KEYS[k]) setTool(KEYS[k]);
      else if (e.key === "?") setHelpOpen((o) => !o);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ---------- paste: canvas fragments (ours or Obsidian's), images, plain text ----------
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (typing(e.target) || editingId) return;
      const at = pointer.current ?? center();
      const file = [...(e.clipboardData?.files ?? [])].find((f) =>
        f.type.startsWith("image/"),
      );
      if (file) {
        e.preventDefault();
        addImage(file, at);
        return;
      }
      const text = e.clipboardData?.getData("text/plain") ?? "";
      let doc: CanvasDoc | undefined;
      try {
        const d = fromJsonCanvas(JSON.parse(text));
        if (d.nodes.length) doc = d;
      } catch {
        // not a canvas fragment
      }
      if (!doc && !text.trim() && clip.current) doc = clip.current;
      e.preventDefault();
      if (doc) insert(reid(doc, at));
      else if (text.trim()) addNode({ kind: "text", text: text.trim() }, at);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  /** Pasted/dropped images go where they were put; ones added from the toolbar go to a free spot near the centre. */
  async function addImage(file: File, at?: { x: number; y: number }) {
    const { src, w, h } = await shrinkImage(file, 1600);
    const s = Math.min(1, 480 / w);
    addNode(
      { kind: "image", src },
      at ?? center(),
      true,
      { width: Math.round(w * s), height: Math.round(h * s) },
      !at,
    );
  }

  // ---------- ink layer ----------
  const proj = useMemo(
    () => ({
      toScreen: (p: { x: number; y: number }) => ({
        x: p.x * vp.zoom + vp.x,
        y: p.y * vp.zoom + vp.y,
      }),
      fromScreen: (p: { x: number; y: number }) => ({
        x: (p.x - vp.x) / vp.zoom,
        y: (p.y - vp.y) / vp.zoom,
      }),
    }),
    [vp],
  );
  const inkActive = isInk(tool);

  const onPaneClick = (e: React.MouseEvent) => {
    if (tool !== "text" && tool !== "group") return;
    const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    if (tool === "text") addNode({ kind: "text", text: "" }, p);
    else {
      const g = addNode({ kind: "group", label: "" }, p);
      setEditing(g.id);
    }
    setTool("select");
  };

  const empty = !nodes.length && !shapes.length;

  return (
    <CanvasCtx.Provider value={api}>
      <LiveCtx.Provider value={{ wallet: walletAddress, ...live }}>
        <div
          ref={wrap}
          className={cn(
            "canvas-root relative isolate h-full w-full",
            tool === "hand" && "cursor-grab",
          )}
          onMouseMove={(e) =>
            (pointer.current = rf.screenToFlowPosition({
              x: e.clientX,
              y: e.clientY,
            }))
          }
          onContextMenu={(e) => e.preventDefault()}
          onDoubleClick={(e) => {
            if (
              tool === "select" &&
              (e.target as Element).classList?.contains("react-flow__pane")
            )
              addNode(
                { kind: "text", text: "" },
                rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }),
              );
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            const f = [...e.dataTransfer.files].find((x) =>
              x.type.startsWith("image/"),
            );
            if (!f) return;
            e.preventDefault();
            addImage(
              f,
              rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }),
            );
          }}
        >
          <ReactFlow<CanvasRFNode, CanvasRFEdge>
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onNodesChange={(c: NodeChangeset<CanvasRFNode>) =>
              setNodes((ns) => c.applyTo(ns))
            }
            onEdgesChange={(c: EdgeChangeset<CanvasRFEdge>) =>
              setEdges((es) => c.applyTo(es))
            }
            onConnect={onConnect}
            onConnectEnd={onConnectEnd}
            onDelete={commit}
            onNodeDragStart={onNodeDragStart}
            onNodeDrag={onNodeDrag}
            onNodeDragStop={onNodeDragStop}
            onSelectionDragStop={commit}
            onNodeDoubleClick={(_, n) =>
              ["text", "group"].includes(n.data.kind) && setEditing(n.id)
            }
            onEdgeDoubleClick={(_, e) => setEditing(e.id)}
            onPaneClick={onPaneClick}
            onMoveEnd={(_, v: Viewport) =>
              db.boards.update(board.id, { viewport: v })
            }
            defaultViewport={board.viewport ?? { x: 0, y: 0, zoom: 1 }}
            fitView={!board.viewport && initial.nodes.length > 0}
            fitViewOptions={{ padding: 0.2 }}
            connectionMode={ConnectionMode.Loose}
            connectionRadius={28}
            minZoom={0.1}
            maxZoom={4}
            panOnDrag={tool === "hand" ? true : [1, 2]}
            selectionOnDrag={tool === "select"}
            selectionMode={SelectionMode.Partial}
            zoomOnDoubleClick={false}
            deleteKeyCode={["Delete", "Backspace"]}
            multiSelectionKeyCode="Shift"
            elevateNodesOnSelect={false}
            snapToGrid={snap}
            snapGrid={[20, 20]}
            nodesDraggable={tool === "select"}
            forceColorMode="dark"
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={20}
              size={1.1}
              color="#3a3a37"
            />
            {nodes.length > 0 && (
              <MiniMap
                pannable
                zoomable
                className="canvas-minimap !hidden md:!block"
                nodeColor={(n) =>
                  n.data.kind === "group"
                    ? "transparent"
                    : (colorOf((n.data as CanvasNodeData).color) ?? "#3a3a37")
                }
                nodeStrokeColor={(n) =>
                  n.data.kind === "group" ? "#55554f" : "transparent"
                }
                maskColor="rgba(13,13,13,0.7)"
              />
            )}

            {(selectedNodes.length > 0 || selectedEdges.length > 0) &&
              !editingId && (
                <Panel position="top-center">
                  <Bar>
                    <ColorDot
                      onClick={() => setColor(undefined)}
                      title="No colour"
                    />
                    {Object.entries(PRESET_COLORS).map(([k, c]) => (
                      <ColorDot key={k} color={c} onClick={() => setColor(k)} />
                    ))}
                    {selectedEdges.length === 1 &&
                      selectedNodes.length === 0 && (
                        <>
                          <Sep />
                          <IconBtn
                            title="Arrow direction"
                            onClick={() => {
                              const d = selectedEdges[0].data ?? {};
                              const next =
                                d.toEnd === "none"
                                  ? {
                                      fromEnd: "none" as const,
                                      toEnd: "arrow" as const,
                                    }
                                  : d.fromEnd === "arrow"
                                    ? {
                                        fromEnd: "none" as const,
                                        toEnd: "none" as const,
                                      }
                                    : {
                                        fromEnd: "arrow" as const,
                                        toEnd: "arrow" as const,
                                      };
                              api.updateEdge(selectedEdges[0].id, next);
                            }}
                          >
                            <ArrowRightLeft />
                          </IconBtn>
                          <IconBtn
                            title="Label (or double-click the line)"
                            onClick={() => setEditing(selectedEdges[0].id)}
                          >
                            <Type />
                          </IconBtn>
                        </>
                      )}
                    {selectedNodes.length > 1 && (
                      <>
                        <Sep />
                        <IconBtn
                          title="Group (Ctrl+G)"
                          onClick={groupSelection}
                        >
                          <Group />
                        </IconBtn>
                      </>
                    )}
                    <Sep />
                    <IconBtn title="Delete (Del)" onClick={deleteSelection}>
                      <Trash2 />
                    </IconBtn>
                  </Bar>
                </Panel>
              )}

            <Panel position="bottom-center" className="!mb-4">
              <div className="flex flex-col items-center gap-1.5">
                {inkActive && (
                  <Bar>
                    {(
                      [
                        ["pen", Pencil, "Pen (P)"],
                        ["line", Minus, "Line (L)"],
                        ["arrow", MoveUpRight, "Arrow (A)"],
                        ["rect", Square, "Box (R)"],
                        ["ellipse", Circle, "Circle (O)"],
                        [
                          "curve",
                          Spline,
                          "Smooth curve: click points, Enter to finish (C)",
                        ],
                        ["axes", Axis3d, "Graph axes (G)"],
                        ["eraser", Eraser, "Eraser (E)"],
                      ] as const
                    ).map(([t, I, title]) => (
                      <IconBtn
                        key={t}
                        on={tool === t}
                        title={title}
                        onClick={() => setTool(t)}
                      >
                        <I />
                      </IconBtn>
                    ))}
                    <Sep />
                    {INKS.map((c) => (
                      <ColorDot
                        key={c}
                        color={c}
                        on={ink.color === c}
                        onClick={() => setInk({ ...ink, color: c })}
                      />
                    ))}
                    <Sep />
                    {[2, 4, 8].map((w) => (
                      <IconBtn
                        key={w}
                        on={ink.width === w}
                        title={`Thickness ${w}`}
                        onClick={() => setInk({ ...ink, width: w })}
                      >
                        <span
                          className="block rounded-full bg-current"
                          style={{ width: 14, height: w }}
                        />
                      </IconBtn>
                    ))}
                  </Bar>
                )}
                <Bar>
                  <IconBtn
                    on={tool === "select"}
                    title="Select (V) · drag on empty space to box-select"
                    onClick={() => setTool("select")}
                  >
                    <MousePointer2 />
                  </IconBtn>
                  <IconBtn
                    on={tool === "hand"}
                    title="Move the view (H, or hold Space / right-drag)"
                    onClick={() => setTool("hand")}
                  >
                    <Hand />
                  </IconBtn>
                  <Sep />
                  <IconBtn
                    on={tool === "text"}
                    title="Card (T, or double-click the canvas)"
                    onClick={() => setTool("text")}
                  >
                    <Type />
                  </IconBtn>
                  <IconBtn
                    on={tool === "group"}
                    title="Group frame (F) · Ctrl+G groups the selection"
                    onClick={() => setTool("group")}
                  >
                    <Frame />
                  </IconBtn>
                  <IconBtn
                    on={inkActive}
                    title="Draw (P)"
                    onClick={() => setTool(inkActive ? "select" : "pen")}
                  >
                    <Pencil />
                  </IconBtn>
                  <Sep />
                  <IconBtn
                    title="Add a trade from your journal"
                    onClick={() => setTradeOpen(true)}
                  >
                    <Receipt />
                  </IconBtn>
                  <div className="relative">
                    <IconBtn
                      title="Add a live coin"
                      on={coinOpen}
                      onClick={() => setCoinOpen((o) => !o)}
                    >
                      <Coins />
                    </IconBtn>
                    {coinOpen && (
                      <CoinPicker
                        onClose={() => setCoinOpen(false)}
                        onPick={(symbol) => {
                          addNode(
                            { kind: "coin", symbol },
                            center(),
                            true,
                            DEFAULT_SIZE.coin,
                            true,
                          );
                          setCoinOpen(false);
                        }}
                      />
                    )}
                  </div>
                  <IconBtn
                    title="Add image (or paste / drop one)"
                    onClick={() => fileRef.current?.click()}
                  >
                    <ImagePlus />
                  </IconBtn>
                  <IconBtn
                    title="Add my open positions (live from your wallet)"
                    onClick={addPositions}
                  >
                    <Wallet />
                  </IconBtn>
                  <Sep />
                  <IconBtn
                    title="Undo (Ctrl+Z)"
                    onClick={undo}
                    disabled={!histLen.past}
                  >
                    <Undo2 />
                  </IconBtn>
                  <IconBtn
                    title="Redo (Ctrl+Y)"
                    onClick={redo}
                    disabled={!histLen.future}
                  >
                    <Redo2 />
                  </IconBtn>
                  <Sep />
                  <button
                    title="Snap to grid"
                    onClick={() => setSnap((s) => !s)}
                    className={cn(
                      "rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:text-foreground",
                      snap && "bg-accent text-foreground",
                    )}
                  >
                    Snap
                  </button>
                  <button
                    title="Zoom to fit (Shift+1)"
                    onClick={() => rf.fitView({ padding: 0.2, duration: 300 })}
                    className="w-12 rounded px-1 py-1 text-[11px] text-muted-foreground tabular hover:text-foreground"
                  >
                    {Math.round(vp.zoom * 100)}%
                  </button>
                  <IconBtn
                    title="Shortcuts (?)"
                    on={helpOpen}
                    onClick={() => setHelpOpen((o) => !o)}
                  >
                    <Keyboard />
                  </IconBtn>
                </Bar>
              </div>
            </Panel>
            {helpOpen && (
              <Panel position="bottom-left" className="!mb-4">
                <Shortcuts />
              </Panel>
            )}
            {/* ink lives in the canvas viewport (it pans, zooms and exports with the cards) except while drawing */}
            {!inkActive && shapes.length > 0 && (
              <ViewportPortal>
                <svg
                  width={1}
                  height={1}
                  className="pointer-events-none absolute top-0 left-0 overflow-visible"
                >
                  {shapes.map((sh) => (
                    <ShapeView key={sh.id} s={sh} proj={IDENTITY} w={0} h={0} />
                  ))}
                </svg>
              </ViewportPortal>
            )}
          </ReactFlow>

          {/* while a drawing tool is active, an interactive ink layer sits over the cards */}
          {inkActive && (
            <div className="absolute inset-0 z-[4]">
              <DrawSurface
                shapes={shapes}
                onChange={(s) => {
                  setShapes(s);
                  commit();
                }}
                tool={tool as InkTool}
                style={ink}
                proj={proj}
                scale={vp.zoom}
                className="absolute inset-0"
                onPan={(dx, dy) =>
                  rf.setViewport({ ...vp, x: vp.x + dx, y: vp.y + dy })
                }
                onZoom={(f, at) => {
                  const zoom = Math.min(4, Math.max(0.1, vp.zoom * f));
                  const r = zoom / vp.zoom;
                  rf.setViewport({
                    zoom,
                    x: at.x - (at.x - vp.x) * r,
                    y: at.y - (at.y - vp.y) * r,
                  });
                }}
              />
            </div>
          )}

          {empty && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <div className="space-y-1 text-center text-sm text-muted-foreground/70">
                <p>Double-click anywhere to write a card</p>
                <p className="text-xs">
                  Drag from a card&apos;s edge to connect or branch · paste text
                  or images · add trades and coins below
                </p>
              </div>
            </div>
          )}

          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => e.target.files?.[0] && addImage(e.target.files[0])}
          />
          <TradePicker
            open={tradeOpen}
            onOpenChange={setTradeOpen}
            onPick={(tradeId) => {
              addNode(
                { kind: "trade", tradeId },
                center(),
                true,
                DEFAULT_SIZE.trade,
                true,
              );
              setTradeOpen(false);
            }}
          />
        </div>
      </LiveCtx.Provider>
    </CanvasCtx.Provider>
  );
}

// ---------- small UI pieces ----------

function Bar({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-0.5 rounded-lg border bg-card/95 p-1 shadow-lg shadow-black/30 backdrop-blur">
      {children}
    </div>
  );
}
function Sep() {
  return <span className="mx-1 h-5 w-px bg-border" />;
}
function IconBtn({
  on,
  children,
  ...rest
}: { on?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      className={cn(
        "grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30 [&_svg]:size-4",
        on && "bg-accent text-foreground",
      )}
    >
      {children}
    </button>
  );
}
function ColorDot({
  color,
  on,
  ...rest
}: {
  color?: string;
  on?: boolean;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      title={rest.title ?? color}
      className={cn(
        "mx-0.5 size-4 rounded-full border",
        on ? "border-foreground" : "border-transparent",
        !color && "border-muted-foreground bg-transparent",
      )}
      style={color ? { background: color } : undefined}
    />
  );
}

function CoinPicker({
  onPick,
  onClose,
}: {
  onPick: (s: string) => void;
  onClose: () => void;
}) {
  const { watchlist } = useSettings();
  const [v, setV] = useState("");
  const ok = (s: string) => /^[A-Z0-9]{5,20}$/.test(s);
  return (
    <div className="absolute bottom-11 left-1/2 w-56 -translate-x-1/2 rounded-lg border bg-card p-2 shadow-lg">
      <input
        autoFocus
        value={v}
        onChange={(e) => setV(e.target.value.toUpperCase().replace(/\s/g, ""))}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onClose();
          if (e.key === "Enter") {
            const s = v.endsWith("USDT") || v.endsWith("USDC") ? v : `${v}USDT`;
            if (ok(s)) onPick(s);
            else toast.error("Use a Binance symbol like SOLUSDT");
          }
        }}
        placeholder="Symbol, e.g. SOL"
        className="w-full rounded border bg-background px-2 py-1 text-sm outline-none focus:border-ring"
      />
      <div className="mt-2 flex flex-wrap gap-1">
        {watchlist.map((s) => (
          <button
            key={s}
            onClick={() => onPick(s)}
            className="rounded border px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            {s.replace(/USDT$/, "")}
          </button>
        ))}
      </div>
    </div>
  );
}

function Shortcuts() {
  const rows: [string, string][] = [
    ["Double-click canvas", "New card"],
    ["Double-click card / Enter", "Edit"],
    ["Ctrl+Enter / Esc", "Finish editing"],
    ["Drag from a card edge", "Connect, or drop on empty space for a new card"],
    ["Drag empty space", "Box-select (Shift adds)"],
    ["Space-drag / right-drag / H", "Move the view"],
    ["Scroll", "Zoom"],
    ["T · F · P", "Card · group frame · draw"],
    ["Ctrl+G", "Group the selection"],
    ["Ctrl+C / X / V / D", "Copy, cut, paste, duplicate"],
    ["Ctrl+Z / Ctrl+Y", "Undo / redo"],
    ["Shift+1", "Zoom to fit"],
    ["- [ ] in a card", "A tickable task"],
  ];
  return (
    <div className="w-80 rounded-lg border bg-card/95 p-3 text-xs shadow-lg backdrop-blur">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3 py-0.5">
          <span className="text-foreground">{k}</span>
          <span className="text-right text-muted-foreground">{v}</span>
        </div>
      ))}
    </div>
  );
}

/** Downscale big images so boards stay small in IndexedDB. */
async function shrinkImage(
  file: File,
  maxW: number,
): Promise<{ src: string; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("Couldn't read the image"));
      i.src = url;
    });
    const s = Math.min(1, maxW / img.naturalWidth);
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * s);
    c.height = Math.round(img.naturalHeight * s);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return { src: c.toDataURL("image/jpeg", 0.88), w: c.width, h: c.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Board as a JSON Canvas (.canvas) file; trades become readable text with their result. */
export async function exportBoard(board: Board) {
  const doc: CanvasDoc = board.nodes
    ? { nodes: board.nodes, edges: board.edges ?? [], shapes: board.shapes }
    : migrateLegacy(board.shapes);
  const ids = doc.nodes.flatMap((n) =>
    n.data.kind === "trade" ? [n.data.tradeId] : [],
  );
  const trades = new Map(
    (await db.trades.bulkGet(ids)).filter(Boolean).map((t) => [t!.id, t!]),
  );
  const json = toJsonCanvas(doc, {
    trade: (id) => {
      const t = trades.get(id);
      return t
        ? `**${t.symbol} ${t.side}** · entry ${t.entryPrice} · ${new Date(t.entryTime).toISOString().slice(0, 10)}`
        : "Trade (deleted)";
    },
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(json, null, 2)], { type: "application/json" }),
  );
  a.download = `${board.name.replace(/[^\w-]+/g, "_")}.canvas`;
  a.click();
}

export async function importBoard(file: File): Promise<string> {
  const doc = fromJsonCanvas(JSON.parse(await file.text()));
  const id = newId();
  await db.boards.put({
    id,
    name: file.name.replace(/\.canvas$|\.json$/i, ""),
    updatedAt: Date.now(),
    ...doc,
  });
  return id;
}
