"use client";

import { useContext } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import { colorOf } from "@/core/canvas/model";
import { CanvasCtx } from "./canvas-nodes";

export interface CanvasEdgeData extends Record<string, unknown> {
  label?: string;
  color?: string;
  fromEnd?: "none" | "arrow";
  toEnd?: "none" | "arrow";
}
export type CanvasRFEdge = Edge<CanvasEdgeData>;

/** Curved connection with an optional label (double-click to edit). Arrowheads come from the edge's markers. */
export function CanvasEdgeView(p: EdgeProps<CanvasRFEdge>) {
  const api = useContext(CanvasCtx)!;
  const [path, lx, ly] = getBezierPath(p);
  const color = colorOf(p.data?.color) ?? "var(--muted-foreground)";
  const editing = api.editingId === p.id;
  const label = p.data?.label ?? "";
  return (
    <>
      <BaseEdge
        id={p.id}
        path={path}
        markerEnd={p.markerEnd}
        markerStart={p.markerStart}
        interactionWidth={18}
        style={{
          stroke: color,
          strokeWidth: p.selected ? 2.5 : 1.75,
          opacity: p.selected ? 1 : 0.85,
        }}
      />
      {(label || editing) && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan absolute"
            style={{
              transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`,
              pointerEvents: "all",
              // labels stay readable when the line passes under a card
              zIndex: 1001,
            }}
          >
            {editing ? (
              <input
                autoFocus
                defaultValue={label}
                placeholder="Label"
                onBlur={(e) => {
                  api.updateEdge(p.id, {
                    label: e.target.value.trim() || undefined,
                  });
                  api.setEditing(undefined);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === "Escape")
                    (e.target as HTMLInputElement).blur();
                  e.stopPropagation();
                }}
                className="w-36 rounded border border-ring bg-background px-1.5 py-0.5 text-xs outline-none"
              />
            ) : (
              <div
                onDoubleClick={() => api.setEditing(p.id)}
                className="max-w-48 rounded bg-background px-1.5 py-0.5 text-xs text-muted-foreground"
                style={{
                  outline: p.selected ? `1px solid ${color}` : undefined,
                }}
              >
                {label}
              </div>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const EDGE_TYPES = { canvas: CanvasEdgeView };
