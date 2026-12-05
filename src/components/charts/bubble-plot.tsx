"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export interface Bubble {
  id: string;
  x: number;
  y: number;
  /** relative size, any positive scale */
  size: number;
  color: string;
  label: string;
  tip: string;
}

export interface Axis {
  min: number;
  max: number;
  ticks: number[];
  format: (v: number) => string;
  /** maps data → 0..1; default linear */
  scale?: (v: number) => number;
  title?: string;
}

/** Signed log scale: readable when most points sit near zero and a few far out. */
export function symlog(min: number, max: number, c = 1) {
  const f = (v: number) => Math.sign(v) * Math.log1p(Math.abs(v) / c);
  const a = f(min),
    b = f(max);
  return (v: number) => (f(Math.min(max, Math.max(min, v))) - a) / (b - a);
}

/** Dependency-free SVG bubble chart with zero lines, corner labels, hover tips and click selection. */
export function BubblePlot(props: {
  bubbles: Bubble[];
  x: Axis;
  y: Axis;
  height?: number;
  corners?: { tl?: string; tr?: string; bl?: string; br?: string };
  selected?: string;
  onSelect?: (id: string) => void;
  maxRadius?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  const [hover, setHover] = useState<string>();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const h = props.height ?? 520;
  const m = { l: 56, r: 16, t: 16, b: 40 };
  const lin = (a: Axis) => (u: number) => (u - a.min) / (a.max - a.min);
  const sx = (v: number) =>
    m.l + (props.x.scale ?? lin(props.x))(v) * (w - m.l - m.r);
  const sy = (v: number) =>
    h - m.b - (props.y.scale ?? lin(props.y))(v) * (h - m.t - m.b);
  const maxSize = Math.max(1e-9, ...props.bubbles.map((b) => b.size));
  const R = props.maxRadius ?? 34;
  const r = (s: number) => 5 + Math.sqrt(s / maxSize) * (R - 5);
  const hov = props.bubbles.find((b) => b.id === hover);
  const sorted = [...props.bubbles].sort((a, b) => b.size - a.size);
  // where each bubble is drawn after pushing overlapping ones apart; its true spot keeps a dot and a leader line
  const placed = useMemo(
    () =>
      spread(
        sorted.map((b) => ({
          id: b.id,
          x: sx(b.x),
          y: sy(b.y),
          r: r(b.size),
          label: b.label,
        })),
        { x0: m.l, x1: w - m.r, y0: m.t, y1: h - m.b },
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.bubbles, w, h, props.x, props.y],
  );
  const corners = [
    ["tl", m.l + 10, m.t + 18, "start"],
    ["tr", w - m.r - 10, m.t + 18, "end"],
    ["bl", m.l + 10, h - m.b - 10, "start"],
    ["br", w - m.r - 10, h - m.b - 10, "end"],
  ] as const;

  return (
    <div ref={ref} className="relative w-full select-none">
      <svg width={w} height={h} className="block">
        {props.x.ticks.map((t) => (
          <g key={`x${t}`}>
            <line
              x1={sx(t)}
              x2={sx(t)}
              y1={m.t}
              y2={h - m.b}
              stroke="var(--border)"
              strokeDasharray={t === 0 ? undefined : "2 4"}
            />
            <text
              x={sx(t)}
              y={h - m.b + 16}
              textAnchor="middle"
              fontSize={11}
              fill="var(--muted-foreground)"
            >
              {props.x.format(t)}
            </text>
          </g>
        ))}
        {props.y.ticks.map((t) => (
          <g key={`y${t}`}>
            <line
              x1={m.l}
              x2={w - m.r}
              y1={sy(t)}
              y2={sy(t)}
              stroke="var(--border)"
              strokeDasharray={t === 0 ? undefined : "2 4"}
            />
            <text
              x={m.l - 8}
              y={sy(t) + 4}
              textAnchor="end"
              fontSize={11}
              fill="var(--muted-foreground)"
            >
              {props.y.format(t)}
            </text>
          </g>
        ))}
        {props.x.title && (
          <text
            x={(m.l + w - m.r) / 2}
            y={h - 4}
            textAnchor="middle"
            fontSize={11}
            fill="var(--muted-foreground)"
          >
            {props.x.title}
          </text>
        )}
        {props.y.title && (
          <text
            transform={`translate(12 ${(m.t + h - m.b) / 2}) rotate(-90)`}
            textAnchor="middle"
            fontSize={11}
            fill="var(--muted-foreground)"
          >
            {props.y.title}
          </text>
        )}
        {corners.map(([k, x, y, a]) =>
          props.corners?.[k] ? (
            <text
              key={k}
              x={x}
              y={y}
              textAnchor={a}
              fontSize={12}
              fontWeight={600}
              fill="var(--muted-foreground)"
              opacity={0.8}
            >
              {props.corners[k]}
            </text>
          ) : null,
        )}
        {sorted.map((b) => {
          const p = placed.get(b.id)!;
          const tx = sx(b.x),
            ty = sy(b.y);
          return Math.hypot(p.x - tx, p.y - ty) > 2 ? (
            <g key={`a${b.id}`} pointerEvents="none" opacity={0.6}>
              <line
                x1={tx}
                y1={ty}
                x2={p.x}
                y2={p.y}
                stroke={b.color}
                strokeWidth={1}
              />
              <circle cx={tx} cy={ty} r={2} fill={b.color} />
            </g>
          ) : null;
        })}
        {sorted.map((b) => {
          const p = placed.get(b.id)!;
          const cx = p.x,
            cy = p.y,
            rr = r(b.size),
            sel = props.selected === b.id;
          return (
            <g
              key={b.id}
              className="cursor-pointer"
              onMouseEnter={() => setHover(b.id)}
              onMouseLeave={() => setHover(undefined)}
              onClick={() => props.onSelect?.(b.id)}
            >
              <circle
                cx={cx}
                cy={cy}
                r={rr}
                fill={b.color}
                fillOpacity={hover === b.id || sel ? 0.45 : 0.22}
                stroke={b.color}
                strokeWidth={sel ? 3 : 1.5}
              />
              {rr > 13 ? (
                <text
                  x={cx}
                  y={cy + 4}
                  textAnchor="middle"
                  fontSize={Math.min(13, rr / 2.2)}
                  fontWeight={600}
                  fill="var(--foreground)"
                  pointerEvents="none"
                >
                  {b.label}
                </text>
              ) : (
                <text
                  x={cx}
                  y={cy + rr + 10}
                  textAnchor="middle"
                  fontSize={10}
                  fill="var(--muted-foreground)"
                  pointerEvents="none"
                >
                  {b.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hov && (
        <div
          className="pointer-events-none absolute z-10 rounded-md border bg-popover px-2.5 py-1.5 text-xs whitespace-pre text-popover-foreground shadow-md"
          style={{
            left: Math.min((placed.get(hov.id)?.x ?? 0) + 12, w - 230),
            top: Math.max(0, (placed.get(hov.id)?.y ?? 0) - 12),
          }}
        >
          {hov.tip}
        </div>
      )}
    </div>
  );
}

/** Labels of small bubbles sit underneath; this is the space a bubble plus its label needs. */
const LABEL_CHAR = 5.6;
const SMALL = 13;

/**
 * Pushes overlapping bubbles apart (and keeps them inside the plot) with a few hundred relaxation passes,
 * while a weak pull keeps each one near its true position. Deterministic for the same input.
 */
export function spread(
  nodes: { id: string; x: number; y: number; r: number; label: string }[],
  b: { x0: number; x1: number; y0: number; y1: number },
  gap = 2,
): Map<string, { x: number; y: number }> {
  // collision circle: the bubble, or bubble + label below it for small ones
  const n = nodes.map((d) => {
    const small = d.r <= SMALL;
    const off = small ? 6 : 0;
    const cr = small
      ? Math.max(d.r + 6, (d.label.length * LABEL_CHAR) / 2 + 2)
      : d.r;
    return { id: d.id, x: d.x, y: d.y, tx: d.x, ty: d.y, r: d.r, off, cr };
  });
  for (let it = 0; it < 300; it++) {
    let moved = false;
    for (let i = 0; i < n.length; i++) {
      for (let j = i + 1; j < n.length; j++) {
        const a = n[i],
          c = n[j];
        let dx = c.x - a.x,
          dy = c.y + c.off - (a.y + a.off);
        let d = Math.hypot(dx, dy);
        const need = a.cr + c.cr + gap;
        if (d >= need) continue;
        if (d < 1e-6) {
          // identical spot: separate along a fixed, index-based direction
          const ang = (i * 2.39996 + j) % (2 * Math.PI);
          dx = Math.cos(ang);
          dy = Math.sin(ang);
          d = 1;
        }
        const push = (need - d) / 2;
        a.x -= (dx / d) * push;
        a.y -= (dy / d) * push;
        c.x += (dx / d) * push;
        c.y += (dy / d) * push;
        moved = true;
      }
    }
    for (const d of n) {
      d.x += (d.tx - d.x) * 0.01;
      d.y += (d.ty - d.y) * 0.01;
      d.x = Math.min(b.x1 - d.r, Math.max(b.x0 + d.r, d.x));
      d.y = Math.min(b.y1 - d.r - d.off * 2, Math.max(b.y0 + d.r, d.y));
    }
    if (!moved && it > 10) break;
  }
  return new Map(n.map((d) => [d.id, { x: d.x, y: d.y }]));
}
