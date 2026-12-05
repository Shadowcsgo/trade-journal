"use client";

import { useEffect, useRef, useState } from "react";
import {
  hits,
  simplify,
  smoothPath,
  type Pt,
  type Shape,
  type Tool,
} from "@/core/draw/shapes";
import { newId } from "@/storage/db";

export interface Projection {
  toScreen: (p: Pt) => Pt;
  fromScreen: (p: Pt) => Pt;
}

export interface DrawStyle {
  color: string;
  width: number;
  dashed: boolean;
}

/**
 * Interactive SVG drawing layer. Shapes are stored in world coordinates and drawn in screen space through `proj`,
 * so the same layer serves the whiteboard (pan/zoom) and price charts (time/price).
 */
export function DrawSurface(props: {
  shapes: Shape[];
  onChange: (next: Shape[]) => void;
  tool: Tool;
  style: DrawStyle;
  proj: Projection;
  /** grid snapping in screen space, when enabled */
  snap?: (p: Pt) => Pt;
  onPan?: (dx: number, dy: number) => void;
  onZoom?: (factor: number, at: Pt) => void;
  /** label for horizontal lines (e.g. the price) */
  hlineLabel?: (world: Pt) => string;
  className?: string;
  /** re-render signal when the view moves */
  viewKey?: string | number;
  /** multiplies stroke widths and text size (e.g. the canvas zoom) */
  scale?: number;
}) {
  const { proj, shapes, tool, style } = props;
  const ref = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<Shape>();
  const [curvePts, setCurvePts] = useState<Pt[]>([]);
  const [hover, setHover] = useState<Pt>();
  const [selected, setSelected] = useState<string>();
  const [textAt, setTextAt] = useState<Pt>();
  const [textVal, setTextVal] = useState("");
  const drag = useRef<{
    kind: "draw" | "move" | "pan" | "erase";
    start: Pt;
    last: Pt;
    screen: Pt[];
    orig?: Shape;
  } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() =>
      setSize({ w: el.clientWidth, h: el.clientHeight }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const snapped = (p: Pt) => (props.snap ? props.snap(p) : p);
  const base = (kind: Shape["kind"], points: Pt[]): Shape => ({
    id: newId(),
    kind,
    points,
    color: style.color,
    width: style.width,
    dashed: style.dashed || undefined,
  });
  const hitShape = (p: Pt) =>
    [...shapes]
      .reverse()
      .find((s) =>
        hits(
          s.kind,
          s.points.map(proj.toScreen),
          p,
          6 + s.width / 2,
          (s.text?.length ?? 0) * (14 + s.width * 2) * 0.6,
        ),
      );

  // keyboard: delete selection, finish/cancel curve
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.target as HTMLElement)?.tagName === "INPUT" ||
        (e.target as HTMLElement)?.tagName === "TEXTAREA"
      )
        return;
      if ((e.key === "Delete" || e.key === "Backspace") && selected) {
        props.onChange(shapes.filter((s) => s.id !== selected));
        setSelected(undefined);
      }
      if (e.key === "Escape") {
        setCurvePts([]);
        setDraft(undefined);
        setSelected(undefined);
      }
      if (e.key === "Enter" && curvePts.length > 1) finishCurve(curvePts);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function finishCurve(pts: Pt[]) {
    if (pts.length > 1)
      props.onChange([...shapes, base("curve", pts.map(proj.fromScreen))]);
    setCurvePts([]);
  }

  function onDown(e: React.PointerEvent) {
    if (e.button === 1 || tool === "pan") {
      drag.current = {
        kind: "pan",
        start: local(e),
        last: local(e),
        screen: [],
      };
      ref.current!.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const p = local(e);
    if (tool === "text") {
      // keep the browser from moving focus off the text box we're about to open
      e.preventDefault();
      if (textAt) commitText();
      setTextAt(p);
      setTextVal("");
      return;
    }
    if (tool === "curve") {
      setCurvePts((c) => [...c, snapped(p)]);
      return;
    }
    if (tool === "hline") {
      props.onChange([...shapes, base("hline", [proj.fromScreen(p)])]);
      return;
    }
    if (tool === "select") {
      const h = hitShape(p);
      setSelected(h?.id);
      if (h)
        drag.current = { kind: "move", start: p, last: p, screen: [], orig: h };
      ref.current!.setPointerCapture(e.pointerId);
      return;
    }
    if (tool === "eraser") {
      drag.current = { kind: "erase", start: p, last: p, screen: [] };
      const h = hitShape(p);
      if (h) props.onChange(shapes.filter((s) => s.id !== h.id));
      ref.current!.setPointerCapture(e.pointerId);
      return;
    }
    const sp = tool === "pen" ? p : snapped(p);
    drag.current = { kind: "draw", start: sp, last: sp, screen: [sp] };
    ref.current!.setPointerCapture(e.pointerId);
  }

  function onMove(e: React.PointerEvent) {
    const p = local(e);
    setHover(p);
    const d = drag.current;
    if (!d) return;
    if (d.kind === "pan") {
      props.onPan?.(p.x - d.last.x, p.y - d.last.y);
      d.last = p;
      return;
    }
    if (d.kind === "erase") {
      const h = hitShape(p);
      if (h) props.onChange(shapes.filter((s) => s.id !== h.id));
      return;
    }
    if (d.kind === "move" && d.orig) {
      const dx = p.x - d.start.x,
        dy = p.y - d.start.y;
      const moved = {
        ...d.orig,
        points: d.orig.points.map((w) => {
          const s = proj.toScreen(w);
          return proj.fromScreen({ x: s.x + dx, y: s.y + dy });
        }),
      };
      setDraft(moved);
      return;
    }
    if (tool === "pen") d.screen.push(p);
    else d.screen = [d.start, snapped(p)];
    setDraft(base(tool as Shape["kind"], d.screen.map(proj.fromScreen)));
  }

  function onUp() {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === "move" && draft && d.orig) {
      props.onChange(shapes.map((s) => (s.id === d.orig!.id ? draft : s)));
      setDraft(undefined);
      return;
    }
    if (d.kind !== "draw") return;
    setDraft(undefined);
    let pts = d.screen;
    if (tool === "pen") pts = simplify(pts, 1.2);
    if (
      pts.length < 2 ||
      Math.hypot(
        pts[pts.length - 1].x - pts[0].x,
        pts[pts.length - 1].y - pts[0].y,
      ) < 3
    ) {
      if (tool !== "pen" || pts.length < 2) return;
    }
    props.onChange([
      ...shapes,
      base(tool as Shape["kind"], pts.map(proj.fromScreen)),
    ]);
  }

  function commitText() {
    if (textAt && textVal.trim())
      props.onChange([
        ...shapes,
        { ...base("text", [proj.fromScreen(textAt)]), text: textVal.trim() },
      ]);
    setTextAt(undefined);
    setTextVal("");
  }

  const cursor =
    tool === "pan"
      ? "grab"
      : tool === "select"
        ? "default"
        : tool === "eraser"
          ? "cell"
          : tool === "text"
            ? "text"
            : "crosshair";
  const movingId =
    draft && drag.current?.kind === "move" ? drag.current.orig?.id : undefined;
  const visible = shapes.map((s) => (s.id === movingId ? draft! : s));
  const curvePreview =
    curvePts.length && hover && tool === "curve"
      ? [...curvePts, snapped(hover)]
      : curvePts;

  return (
    <>
      <svg
        ref={ref}
        className={props.className}
        // fill the container from the first frame (size state only feeds full-width lines)
        style={{ cursor, touchAction: "none", width: "100%", height: "100%" }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={() => setHover(undefined)}
        onDoubleClick={() =>
          tool === "curve" &&
          finishCurve(
            curvePts.slice(0, -1).length > 1 ? curvePts.slice(0, -1) : curvePts,
          )
        }
        onWheel={(e) => props.onZoom?.(Math.exp(-e.deltaY * 0.0015), local(e))}
      >
        {visible.map((s) => (
          <ShapeView
            scale={props.scale}
            key={s.id}
            s={s}
            proj={proj}
            w={size.w}
            h={size.h}
            selected={s.id === selected}
            hlineLabel={props.hlineLabel}
          />
        ))}
        {draft && !movingId && (
          <ShapeView
            scale={props.scale}
            s={draft}
            proj={proj}
            w={size.w}
            h={size.h}
            hlineLabel={props.hlineLabel}
          />
        )}
        {curvePreview.length > 0 && (
          <>
            <path
              d={smoothPath(curvePreview)}
              fill="none"
              stroke={style.color}
              strokeWidth={style.width}
              strokeDasharray={
                style.dashed
                  ? `${style.width * 3} ${style.width * 2}`
                  : undefined
              }
              strokeLinecap="round"
            />
            {curvePts.map((p, i) => (
              <circle key={i} cx={p.x} cy={p.y} r={3.5} fill={style.color} />
            ))}
          </>
        )}
        {props.snap &&
          hover &&
          tool !== "pen" &&
          tool !== "pan" &&
          tool !== "select" &&
          tool !== "eraser" && (
            <circle
              cx={snapped(hover).x}
              cy={snapped(hover).y}
              r={3}
              fill="none"
              stroke={style.color}
              opacity={0.7}
            />
          )}
      </svg>
      {textAt && (
        <input
          autoFocus
          value={textVal}
          onChange={(e) => setTextVal(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitText();
            if (e.key === "Escape") setTextAt(undefined);
          }}
          placeholder="Type, then Enter"
          className="absolute z-20 rounded border border-ring bg-background/90 px-1.5 py-0.5 text-sm outline-none"
          style={{ left: textAt.x, top: textAt.y - 24, color: style.color }}
        />
      )}
    </>
  );
}

function arrowHead(a: Pt, b: Pt, size: number) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const p = (d: number) =>
    `${b.x - size * Math.cos(ang + d)},${b.y - size * Math.sin(ang + d)}`;
  return `${b.x},${b.y} ${p(0.45)} ${p(-0.45)}`;
}

export function ShapeView({
  s,
  proj,
  w,
  h,
  selected,
  hlineLabel,
  scale = 1,
}: {
  scale?: number;
  s: Shape;
  proj: Projection;
  w: number;
  h: number;
  selected?: boolean;
  hlineLabel?: (p: Pt) => string;
}) {
  const pts = s.points.map(proj.toScreen);
  if (pts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
    // off the chart's data range: skip rather than draw at a wrong place
    if (s.kind !== "hline" || !Number.isFinite(pts[0]?.y)) return null;
  }
  const stroke = {
    stroke: s.color,
    strokeWidth: s.width * scale,
    fill: "none",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    strokeDasharray: s.dashed
      ? `${s.width * scale * 3} ${s.width * scale * 2}`
      : undefined,
  };
  const glow = selected
    ? { filter: "drop-shadow(0 0 4px var(--ring))" }
    : undefined;
  const [a, b] = [pts[0], pts[1] ?? pts[0]];
  const x0 = Math.min(a.x, b.x),
    y0 = Math.min(a.y, b.y),
    bw = Math.abs(b.x - a.x),
    bh = Math.abs(b.y - a.y);
  const head = (6 + s.width * 2.5) * scale;

  switch (s.kind) {
    case "pen":
    case "curve":
      return <path d={smoothPath(pts)} {...stroke} style={glow} />;
    case "line":
      return (
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} {...stroke} style={glow} />
      );
    case "arrow":
      return (
        <g style={glow}>
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} {...stroke} />
          <polygon points={arrowHead(a, b, head)} fill={s.color} />
        </g>
      );
    case "rect":
      return (
        <rect
          x={x0}
          y={y0}
          width={bw}
          height={bh}
          rx={3}
          {...stroke}
          style={glow}
        />
      );
    case "ellipse":
      return (
        <ellipse
          cx={x0 + bw / 2}
          cy={y0 + bh / 2}
          rx={bw / 2}
          ry={bh / 2}
          {...stroke}
          style={glow}
        />
      );
    case "hline":
      return (
        <g style={glow}>
          <line x1={0} x2={w} y1={a.y} y2={a.y} {...stroke} />
          {hlineLabel && (
            <text
              x={w - 6}
              y={a.y - 5}
              textAnchor="end"
              fontSize={11}
              fill={s.color}
            >
              {hlineLabel(s.points[0])}
            </text>
          )}
        </g>
      );
    case "text":
      return (
        <text
          x={a.x}
          y={a.y}
          fontSize={(14 + s.width * 2) * scale}
          fill={s.color}
          fontWeight={500}
          style={glow}
        >
          {s.text}
        </text>
      );
    case "image":
      return (
        <image
          href={s.src}
          x={x0}
          y={y0}
          width={bw}
          height={bh}
          preserveAspectRatio="none"
          style={glow}
          opacity={0.95}
        />
      );
    case "axes": {
      // y axis up the left edge, x axis along the bottom, with ticks every ~40px
      const ticksX = Math.floor(bw / 40),
        ticksY = Math.floor(bh / 40);
      const bottom = y0 + bh;
      return (
        <g style={glow}>
          <line
            x1={x0}
            y1={bottom}
            x2={x0}
            y2={y0}
            {...stroke}
            strokeDasharray={undefined}
          />
          <line
            x1={x0}
            y1={bottom}
            x2={x0 + bw}
            y2={bottom}
            {...stroke}
            strokeDasharray={undefined}
          />
          <polygon
            points={arrowHead({ x: x0, y: bottom }, { x: x0, y: y0 - 2 }, head)}
            fill={s.color}
          />
          <polygon
            points={arrowHead(
              { x: x0, y: bottom },
              { x: x0 + bw + 2, y: bottom },
              head,
            )}
            fill={s.color}
          />
          {Array.from({ length: Math.max(0, ticksX - 1) }, (_, i) => (
            <line
              key={`tx${i}`}
              x1={x0 + (i + 1) * 40}
              x2={x0 + (i + 1) * 40}
              y1={bottom - 4}
              y2={bottom + 4}
              stroke={s.color}
              strokeWidth={1}
            />
          ))}
          {Array.from({ length: Math.max(0, ticksY - 1) }, (_, i) => (
            <line
              key={`ty${i}`}
              x1={x0 - 4}
              x2={x0 + 4}
              y1={bottom - (i + 1) * 40}
              y2={bottom - (i + 1) * 40}
              stroke={s.color}
              strokeWidth={1}
            />
          ))}
        </g>
      );
    }
  }
  void h;
}
