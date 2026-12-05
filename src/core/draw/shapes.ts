/**
 * Drawing model shared by the whiteboard and chart drawings.
 * Points are in WORLD coordinates (whiteboard: canvas units; chart: unix seconds × price), so drawings stay put when
 * the view pans/zooms. Stroke widths and font sizes are in screen pixels.
 */
export interface Pt {
  x: number;
  y: number;
}

export type ShapeKind =
  | "pen"
  | "line"
  | "arrow"
  | "rect"
  | "ellipse"
  | "text"
  | "axes"
  | "curve"
  | "hline"
  | "image";

export interface Shape {
  id: string;
  kind: ShapeKind;
  points: Pt[];
  color: string;
  width: number;
  dashed?: boolean;
  text?: string;
  /** image data URL (whiteboard only) */
  src?: string;
}

export type Tool = "pan" | "select" | "eraser" | Exclude<ShapeKind, "image">;

/** Ramer–Douglas–Peucker: drop points closer than eps (screen px) to the simplified line. */
export function simplify(pts: Pt[], eps = 1.5): Pt[] {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let idx = 0,
    max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = distToSegment(pts[i], a, b);
    if (d > max) {
      max = d;
      idx = i;
    }
  }
  if (max <= eps) return [a, b];
  return [
    ...simplify(pts.slice(0, idx + 1), eps).slice(0, -1),
    ...simplify(pts.slice(idx), eps),
  ];
}

export function distToSegment(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2
    ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
    : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Smooth SVG path through points (Catmull–Rom → cubic Bézier). Used for pen strokes and the curve tool. */
export function smoothPath(p: Pt[]): string {
  if (!p.length) return "";
  if (p.length < 3) return `M${p.map((q) => `${q.x},${q.y}`).join(" L")}`;
  let d = `M${p[0].x},${p[0].y}`;
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[i - 1] ?? p[i],
      p1 = p[i],
      p2 = p[i + 1],
      p3 = p[i + 2] ?? p2;
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C${c1.x},${c1.y} ${c2.x},${c2.y} ${p2.x},${p2.y}`;
  }
  return d;
}

/** Hit test in SCREEN space: is p within tol px of the shape? */
export function hits(
  kind: ShapeKind,
  s: Pt[],
  p: Pt,
  tol: number,
  width = 0,
): boolean {
  if (!s.length) return false;
  const box = () => {
    const x0 = Math.min(s[0].x, s[1]?.x ?? s[0].x),
      x1 = Math.max(s[0].x, s[1]?.x ?? s[0].x),
      y0 = Math.min(s[0].y, s[1]?.y ?? s[0].y),
      y1 = Math.max(s[0].y, s[1]?.y ?? s[0].y);
    return { x0, x1, y0, y1 };
  };
  switch (kind) {
    case "hline":
      return Math.abs(p.y - s[0].y) <= tol;
    case "text": {
      const w = Math.max(20, width);
      return (
        p.x >= s[0].x - tol &&
        p.x <= s[0].x + w + tol &&
        p.y >= s[0].y - 22 - tol &&
        p.y <= s[0].y + tol
      );
    }
    case "rect":
    case "image": {
      const b = box();
      const inside =
        p.x >= b.x0 - tol &&
        p.x <= b.x1 + tol &&
        p.y >= b.y0 - tol &&
        p.y <= b.y1 + tol;
      if (kind === "image") return inside;
      return (
        inside &&
        !(
          p.x > b.x0 + tol &&
          p.x < b.x1 - tol &&
          p.y > b.y0 + tol &&
          p.y < b.y1 - tol
        )
      );
    }
    case "ellipse": {
      const b = box();
      const rx = (b.x1 - b.x0) / 2 || 1,
        ry = (b.y1 - b.y0) / 2 || 1;
      const cx = b.x0 + rx,
        cy = b.y0 + ry;
      const r = Math.hypot((p.x - cx) / rx, (p.y - cy) / ry);
      return Math.abs(r - 1) * Math.min(rx, ry) <= tol;
    }
    case "axes": {
      const b = box();
      // L-shape: left edge and bottom edge
      return (
        distToSegment(p, { x: b.x0, y: b.y0 }, { x: b.x0, y: b.y1 }) <= tol ||
        distToSegment(p, { x: b.x0, y: b.y1 }, { x: b.x1, y: b.y1 }) <= tol
      );
    }
    default:
      for (let i = 0; i < s.length - 1; i++)
        if (distToSegment(p, s[i], s[i + 1]) <= tol) return true;
      return s.length === 1 && Math.hypot(p.x - s[0].x, p.y - s[0].y) <= tol;
  }
}

export const snapTo = (v: number, step: number) => Math.round(v / step) * step;
