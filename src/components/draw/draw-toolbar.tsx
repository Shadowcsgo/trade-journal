"use client";

import {
  Axis3d,
  Circle,
  Eraser,
  Grid3x3,
  Hand,
  Minus,
  MousePointer2,
  MoveUpRight,
  Pencil,
  Redo2,
  SeparatorHorizontal,
  Spline,
  Square,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";
import type { Tool } from "@/core/draw/shapes";
import type { DrawStyle } from "./draw-surface";
import { cn } from "@/lib/utils";

/** Colours chosen to read on the dark background. */
export const INKS = [
  "#e8e6df",
  "#e66767",
  "#22b573",
  "#f0a030",
  "#5aa9ff",
  "#c084fc",
  "#2dd4bf",
];
const WIDTHS = [2, 4, 8];

export const TOOLS: {
  id: Tool;
  label: string;
  key: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "pan", label: "Move view", key: "h", icon: Hand },
  {
    id: "select",
    label: "Select / move (Delete removes)",
    key: "v",
    icon: MousePointer2,
  },
  { id: "pen", label: "Pen (smoothed)", key: "p", icon: Pencil },
  { id: "line", label: "Line", key: "l", icon: Minus },
  { id: "arrow", label: "Arrow", key: "a", icon: MoveUpRight },
  {
    id: "hline",
    label: "Horizontal line",
    key: "-",
    icon: SeparatorHorizontal,
  },
  { id: "rect", label: "Box", key: "r", icon: Square },
  { id: "ellipse", label: "Circle", key: "o", icon: Circle },
  {
    id: "curve",
    label: "Smooth curve: click points, double-click or Enter to finish",
    key: "c",
    icon: Spline,
  },
  { id: "axes", label: "Graph axes: drag a box", key: "g", icon: Axis3d },
  { id: "text", label: "Text", key: "t", icon: Type },
  {
    id: "eraser",
    label: "Eraser: click or drag over shapes",
    key: "e",
    icon: Eraser,
  },
];

export function DrawToolbar(props: {
  tool: Tool;
  setTool: (t: Tool) => void;
  style: DrawStyle;
  setStyle: (s: DrawStyle) => void;
  tools?: Tool[];
  snap?: boolean;
  setSnap?: (v: boolean) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onClear: () => void;
  children?: React.ReactNode;
  className?: string;
}) {
  const tools = props.tools
    ? TOOLS.filter((t) => props.tools!.includes(t.id))
    : TOOLS;
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-1 rounded-xl border bg-card/95 p-1 shadow-sm backdrop-blur",
        props.className,
      )}
    >
      {tools.map((t) => (
        <Btn
          key={t.id}
          on={props.tool === t.id}
          onClick={() => props.setTool(t.id)}
          title={`${t.label} (${t.key.toUpperCase()})`}
        >
          <t.icon className="size-4" />
        </Btn>
      ))}
      <Sep />
      {INKS.map((c) => (
        <button
          key={c}
          title={c}
          onClick={() => props.setStyle({ ...props.style, color: c })}
          className={cn(
            "size-5 rounded-full border-2",
            props.style.color === c
              ? "border-foreground"
              : "border-transparent",
          )}
          style={{ background: c }}
        />
      ))}
      <Sep />
      {WIDTHS.map((w) => (
        <Btn
          key={w}
          on={props.style.width === w}
          onClick={() => props.setStyle({ ...props.style, width: w })}
          title={`Thickness ${w}`}
        >
          <span
            className="block rounded-full bg-current"
            style={{ width: 14, height: w }}
          />
        </Btn>
      ))}
      <Btn
        on={props.style.dashed}
        onClick={() =>
          props.setStyle({ ...props.style, dashed: !props.style.dashed })
        }
        title="Dashed"
      >
        <span className="block w-4 border-t-2 border-dashed border-current" />
      </Btn>
      {props.setSnap && (
        <Btn
          on={!!props.snap}
          onClick={() => props.setSnap!(!props.snap)}
          title="Snap to grid"
        >
          <Grid3x3 className="size-4" />
        </Btn>
      )}
      <Sep />
      <Btn
        onClick={props.onUndo}
        disabled={!props.canUndo}
        title="Undo (Ctrl+Z)"
      >
        <Undo2 className="size-4" />
      </Btn>
      <Btn
        onClick={props.onRedo}
        disabled={!props.canRedo}
        title="Redo (Ctrl+Y)"
      >
        <Redo2 className="size-4" />
      </Btn>
      <Btn onClick={props.onClear} title="Clear all">
        <Trash2 className="size-4" />
      </Btn>
      {props.children}
    </div>
  );
}

function Btn({
  on,
  children,
  ...rest
}: { on?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      className={cn(
        "grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30",
        on && "bg-accent text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function Sep() {
  return <span className="mx-1 h-5 w-px bg-border" />;
}

/** Undo/redo history over a list of shapes. */
export function pushHistory<T>(
  h: { past: T[]; present: T; future: T[] },
  next: T,
) {
  return { past: [...h.past.slice(-99), h.present], present: next, future: [] };
}
export function undo<T>(h: { past: T[]; present: T; future: T[] }) {
  if (!h.past.length) return h;
  return {
    past: h.past.slice(0, -1),
    present: h.past[h.past.length - 1],
    future: [h.present, ...h.future],
  };
}
export function redo<T>(h: { past: T[]; present: T; future: T[] }) {
  if (!h.future.length) return h;
  return {
    past: [...h.past, h.present],
    present: h.future[0],
    future: h.future.slice(1),
  };
}

/** Tool shortcuts + Ctrl+Z / Ctrl+Y, ignored while typing. */
export function handleDrawKeys(
  e: KeyboardEvent,
  tools: Tool[],
  setTool: (t: Tool) => void,
  onUndo: () => void,
  onRedo: () => void,
) {
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) onRedo();
    else onUndo();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
    e.preventDefault();
    onRedo();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k =
    e.code === "Minus" || e.code === "NumpadSubtract"
      ? "-"
      : e.key.toLowerCase();
  const t = TOOLS.find((x) => x.key === k && tools.includes(x.id));
  if (t) setTool(t.id);
}
