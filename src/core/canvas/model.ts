/**
 * Canvas model. Mirrors JSON Canvas 1.0 (https://jsoncanvas.org, Obsidian's open format) so boards can be exported to
 * and imported from `.canvas` files, plus two app-specific node kinds that show live journal and market data.
 * Pure: no React, no storage.
 */
import { z } from "zod";
import type { Shape } from "@/core/draw/shapes";

export type Side = "top" | "right" | "bottom" | "left";
export const SIDES: Side[] = ["top", "right", "bottom", "left"];

/** JSON Canvas preset colours "1"–"6", tuned to the app's palette; any other value is used as a CSS colour. */
export const PRESET_COLORS: Record<string, string> = {
  "1": "#e66767",
  "2": "#f0a030",
  "3": "#e5c35a",
  "4": "#22b573",
  "5": "#2dd4bf",
  "6": "#c084fc",
};
export const colorOf = (c?: string) =>
  c ? (PRESET_COLORS[c] ?? c) : undefined;

export type CanvasNodeData =
  | { kind: "text"; text: string; color?: string }
  | { kind: "group"; label: string; color?: string }
  | { kind: "image"; src: string; color?: string }
  | { kind: "trade"; tradeId: string; color?: string }
  | { kind: "coin"; symbol: string; color?: string }
  /** a live Jupiter Perps position from the saved wallet (positionId = the position's on-chain account) */
  | {
      kind: "position";
      positionId: string;
      symbol: string;
      side: "long" | "short";
      color?: string;
    };
export type NodeKind = CanvasNodeData["kind"];

export interface CanvasNode {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  data: CanvasNodeData;
}

export interface CanvasEdge {
  id: string;
  source: string;
  target: string;
  fromSide?: Side;
  toSide?: Side;
  label?: string;
  color?: string;
  /** arrowheads; JSON Canvas defaults: none at the start, arrow at the end */
  fromEnd?: "none" | "arrow";
  toEnd?: "none" | "arrow";
}

export interface CanvasDoc {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  /** freehand ink, in canvas coordinates */
  shapes: Shape[];
}

export const DEFAULT_SIZE: Record<NodeKind, { width: number; height: number }> =
  {
    text: { width: 260, height: 120 },
    group: { width: 520, height: 360 },
    image: { width: 400, height: 260 },
    trade: { width: 280, height: 150 },
    coin: { width: 240, height: 130 },
    position: { width: 290, height: 170 },
  };

/** Older boards stored only ink shapes; pasted images become real (movable, resizable) image nodes. */
export function migrateLegacy(shapes: Shape[]): CanvasDoc {
  const nodes: CanvasNode[] = [];
  const ink: Shape[] = [];
  for (const s of shapes) {
    if (s.kind === "image" && s.src && s.points.length >= 2) {
      const [a, b] = s.points;
      nodes.push({
        id: s.id,
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        width: Math.abs(b.x - a.x),
        height: Math.abs(b.y - a.y),
        data: { kind: "image", src: s.src },
      });
    } else ink.push(s);
  }
  return { nodes, edges: [], shapes: ink };
}

// ---------- JSON Canvas export / import ----------

const int = (n: number) => Math.round(n);

/** Exports as JSON Canvas 1.0. Trade/coin nodes become readable text nodes and keep their link in an extra field. */
export function toJsonCanvas(
  doc: CanvasDoc,
  describe: { trade?: (id: string) => string } = {},
) {
  // groups first so they sit underneath (JSON Canvas orders nodes by z-index)
  const ordered = [...doc.nodes].sort(
    (a, b) => Number(b.data.kind === "group") - Number(a.data.kind === "group"),
  );
  return {
    nodes: ordered.map((n) => {
      const base = {
        id: n.id,
        x: int(n.x),
        y: int(n.y),
        width: int(n.width),
        height: int(n.height),
        ...(n.data.color ? { color: n.data.color } : {}),
      };
      switch (n.data.kind) {
        case "text":
          return { ...base, type: "text", text: n.data.text };
        case "group":
          return { ...base, type: "group", label: n.data.label };
        case "image":
          return { ...base, type: "link", url: n.data.src };
        case "trade":
          return {
            ...base,
            type: "text",
            text: describe.trade?.(n.data.tradeId) ?? "Trade",
            tradeId: n.data.tradeId,
          };
        case "coin":
          return {
            ...base,
            type: "text",
            text: `**${n.data.symbol}**`,
            coin: n.data.symbol,
          };
        case "position":
          return {
            ...base,
            type: "text",
            text: `**${n.data.symbol} ${n.data.side}** · Jupiter position`,
            positionId: n.data.positionId,
            symbol: n.data.symbol,
            side: n.data.side,
          };
      }
    }),
    edges: doc.edges.map((e) => ({
      id: e.id,
      fromNode: e.source,
      toNode: e.target,
      ...(e.fromSide ? { fromSide: e.fromSide } : {}),
      ...(e.toSide ? { toSide: e.toSide } : {}),
      ...(e.fromEnd && e.fromEnd !== "none" ? { fromEnd: e.fromEnd } : {}),
      ...(e.toEnd && e.toEnd !== "arrow" ? { toEnd: e.toEnd } : {}),
      ...(e.color ? { color: e.color } : {}),
      ...(e.label ? { label: e.label } : {}),
    })),
    ink: doc.shapes,
  };
}

const side = z.enum(["top", "right", "bottom", "left"]).optional();
const jcNode = z
  .object({
    id: z.string(),
    type: z.string(),
    x: z.number(),
    y: z.number(),
    width: z.number().positive(),
    height: z.number().positive(),
    color: z.string().optional(),
    text: z.string().optional(),
    label: z.string().optional(),
    url: z.string().optional(),
    file: z.string().optional(),
    tradeId: z.string().optional(),
    coin: z.string().optional(),
    positionId: z.string().optional(),
    symbol: z.string().optional(),
    side: z.enum(["long", "short"]).optional(),
  })
  .passthrough();
const jcEdge = z
  .object({
    id: z.string(),
    fromNode: z.string(),
    toNode: z.string(),
    fromSide: side,
    toSide: side,
    fromEnd: z.enum(["none", "arrow"]).optional(),
    toEnd: z.enum(["none", "arrow"]).optional(),
    color: z.string().optional(),
    label: z.string().optional(),
  })
  .passthrough();
const jcDoc = z.object({
  nodes: z.array(jcNode).default([]),
  edges: z.array(jcEdge).default([]),
  ink: z.array(z.unknown()).optional(),
});

const IMAGE_URL = /^data:image\/|\.(png|jpe?g|gif|webp|svg)(\?|$)/i;

/** Imports a JSON Canvas file. Unknown node types become text nodes rather than being dropped. */
export function fromJsonCanvas(json: unknown): CanvasDoc {
  const d = jcDoc.parse(json);
  const nodes: CanvasNode[] = d.nodes.map((n) => {
    const box = { id: n.id, x: n.x, y: n.y, width: n.width, height: n.height };
    const color = n.color;
    if (n.tradeId)
      return { ...box, data: { kind: "trade", tradeId: n.tradeId, color } };
    if (n.positionId && n.symbol && n.side)
      return {
        ...box,
        data: {
          kind: "position",
          positionId: n.positionId,
          symbol: n.symbol,
          side: n.side,
          color,
        },
      };
    if (n.coin)
      return { ...box, data: { kind: "coin", symbol: n.coin, color } };
    if (n.type === "group")
      return { ...box, data: { kind: "group", label: n.label ?? "", color } };
    if (n.type === "link" && n.url && IMAGE_URL.test(n.url))
      return { ...box, data: { kind: "image", src: n.url, color } };
    if (n.type === "link")
      return { ...box, data: { kind: "text", text: n.url ?? "", color } };
    if (n.type === "file")
      return {
        ...box,
        data: { kind: "text", text: `📎 ${n.file ?? "file"}`, color },
      };
    return { ...box, data: { kind: "text", text: n.text ?? "", color } };
  });
  const ids = new Set(nodes.map((n) => n.id));
  const edges: CanvasEdge[] = d.edges
    .filter((e) => ids.has(e.fromNode) && ids.has(e.toNode))
    .map((e) => ({
      id: e.id,
      source: e.fromNode,
      target: e.toNode,
      fromSide: e.fromSide,
      toSide: e.toSide,
      fromEnd: e.fromEnd,
      toEnd: e.toEnd,
      color: e.color,
      label: e.label,
    }));
  const shapes = Array.isArray(d.ink)
    ? (d.ink.filter(
        (s) => typeof s === "object" && s && "kind" in s && "points" in s,
      ) as Shape[])
    : [];
  return { nodes, edges, shapes };
}

// ---------- Markdown-lite for text nodes ----------

export type Inline =
  | { t: "text" | "bold" | "italic" | "code"; v: string }
  | { t: "link"; v: string; href: string };
export type Block =
  | { t: "h"; level: 1 | 2 | 3; inl: Inline[] }
  | { t: "li"; inl: Inline[] }
  | { t: "task"; done: boolean; line: number; inl: Inline[] }
  | { t: "quote"; inl: Inline[] }
  | { t: "p"; inl: Inline[] }
  | { t: "gap" };

const INLINE =
  /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s)]+|\*[^*\s][^*]*\*)/g;

export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of s.matchAll(INLINE)) {
    if (m.index! > last) out.push({ t: "text", v: s.slice(last, m.index) });
    const x = m[0];
    if (x.startsWith("**")) out.push({ t: "bold", v: x.slice(2, -2) });
    else if (x.startsWith("`")) out.push({ t: "code", v: x.slice(1, -1) });
    else if (x.startsWith("[")) {
      const i = x.indexOf("](");
      out.push({ t: "link", v: x.slice(1, i), href: x.slice(i + 2, -1) });
    } else if (x.startsWith("http")) out.push({ t: "link", v: x, href: x });
    else out.push({ t: "italic", v: x.slice(1, -1) });
    last = m.index! + x.length;
  }
  if (last < s.length) out.push({ t: "text", v: s.slice(last) });
  return out;
}

/** Headings, bullets, task boxes ("- [ ] …", toggleable), quotes and paragraphs. Never produces raw HTML. */
export function parseBlocks(text: string): Block[] {
  return text.split("\n").map((raw, line): Block => {
    const s = raw.trimEnd();
    if (!s.trim()) return { t: "gap" };
    const h = /^(#{1,3})\s+(.*)$/.exec(s);
    if (h)
      return {
        t: "h",
        level: h[1].length as 1 | 2 | 3,
        inl: parseInline(h[2]),
      };
    const task = /^\s*[-*]\s+\[([ xX])\]\s*(.*)$/.exec(s);
    if (task)
      return {
        t: "task",
        done: task[1] !== " ",
        line,
        inl: parseInline(task[2]),
      };
    const li = /^\s*[-*]\s+(.*)$/.exec(s);
    if (li) return { t: "li", inl: parseInline(li[1]) };
    const q = /^>\s?(.*)$/.exec(s);
    if (q) return { t: "quote", inl: parseInline(q[1]) };
    return { t: "p", inl: parseInline(s) };
  });
}

/** Flips the task box on one line of the text. */
export function toggleTask(text: string, line: number): string {
  const lines = text.split("\n");
  lines[line] = lines[line].replace(/\[([ xX])\]/, (_, c: string) =>
    c === " " ? "[x]" : "[ ]",
  );
  return lines.join("\n");
}
