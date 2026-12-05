"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { Presentation } from "lucide-react";
import type {
  IChartApi,
  ISeriesApi,
  Logical,
  SeriesType,
} from "lightweight-charts";
import { DrawSurface, type DrawStyle, type Projection } from "./draw-surface";
import {
  DrawToolbar,
  handleDrawKeys,
  INKS,
  pushHistory,
  redo,
  undo,
} from "./draw-toolbar";
import type { Shape, Tool } from "@/core/draw/shapes";
import { db, newId } from "@/storage/db";
import { price } from "@/lib/format";

export interface ChartCtx {
  chart: IChartApi;
  series: ISeriesApi<SeriesType>;
  /** first bar's open time and the bar interval, in seconds: converts bar index ↔ time */
  t0: number;
  interval: number;
}

const PLAN_TEMPLATE = [
  "## Plan",
  "- [ ] Entry",
  "- [ ] Stop loss",
  "- [ ] Target",
  "> What would prove this wrong?",
].join(String.fromCharCode(10));
const CHART_TOOLS: Tool[] = [
  "pan",
  "select",
  "pen",
  "line",
  "arrow",
  "hline",
  "rect",
  "ellipse",
  "curve",
  "text",
  "eraser",
];

/** Toolbar for drawing on a price chart. Drawings are saved per symbol in (time, price), so they survive timeframe changes. */
export function useChartDrawing(symbol: string) {
  const key = `chart:${symbol}`;
  const stored = useLiveQuery(
    async () => (await db.drawings.get(key))?.shapes ?? [],
    [key],
    undefined,
  );
  const [hist, setHist] = useState<{
    key: string;
    past: Shape[][];
    present: Shape[];
    future: Shape[][];
  }>();
  const [tool, setTool] = useState<Tool>("pan");
  const [style, setStyle] = useState<DrawStyle>({
    color: INKS[4],
    width: 2,
    dashed: false,
  });

  const h =
    hist?.key === key
      ? hist
      : stored
        ? { key, past: [], present: stored, future: [] }
        : undefined;
  const save = useCallback((next: typeof h) => {
    if (!next) return;
    setHist(next);
    db.drawings.put({
      id: next.key,
      shapes: next.present,
      updatedAt: Date.now(),
    });
  }, []);
  const change = (s: Shape[]) => h && save({ ...pushHistory(h, s), key });
  const doUndo = () => h && save({ ...undo(h), key });
  const doRedo = () => h && save({ ...redo(h), key });

  return {
    shapes: h?.present ?? [],
    change,
    tool,
    setTool,
    style,
    setStyle,
    doUndo,
    doRedo,
    canUndo: !!h?.past.length,
    canRedo: !!h?.future.length,
  };
}

export function ChartDrawToolbar({
  d,
  ctx,
  symbol,
}: {
  d: ReturnType<typeof useChartDrawing>;
  ctx?: ChartCtx;
  symbol: string;
}) {
  const router = useRouter();
  const { setTool, doUndo, doRedo } = d;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) =>
      handleDrawKeys(e, CHART_TOOLS, setTool, doUndo, doRedo);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function toWhiteboard() {
    if (!ctx) return;
    const canvas = ctx.chart.takeScreenshot();
    // include the drawings: paint the overlay SVG on top of the chart screenshot
    const svg = document.querySelector<SVGSVGElement>("[data-chart-draw] svg");
    if (svg) {
      const clone = svg.cloneNode(true) as SVGSVGElement;
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      const img = new Image();
      await new Promise<void>((res) => {
        img.onload = () => res();
        img.onerror = () => res();
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
      });
      canvas
        .getContext("2d")!
        .drawImage(img, 0, 0, canvas.width, canvas.height);
    }
    const w = canvas.width / (window.devicePixelRatio || 1),
      hgt = canvas.height / (window.devicePixelRatio || 1);
    // a ready-made thinking space: the marked-up chart, the live coin, and a plan card wired to the chart
    const img = newId(),
      coin = newId(),
      plan = newId();
    await db.boards.put({
      id: newId(),
      name: `${symbol} ${new Date().toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`,
      updatedAt: Date.now(),
      shapes: [],
      nodes: [
        {
          id: img,
          x: 0,
          y: 0,
          width: w,
          height: hgt,
          data: { kind: "image", src: canvas.toDataURL("image/png") },
        },
        {
          id: coin,
          x: w + 80,
          y: 0,
          width: 240,
          height: 130,
          data: { kind: "coin", symbol },
        },
        {
          id: plan,
          x: w + 80,
          y: 180,
          width: 280,
          height: 170,
          data: { kind: "text", text: PLAN_TEMPLATE },
        },
      ],
      edges: [
        {
          id: newId(),
          source: img,
          target: plan,
          fromSide: "right",
          toSide: "left",
        },
      ],
    });
    router.push("/canvas");
  }

  return (
    <DrawToolbar
      tool={d.tool}
      setTool={d.setTool}
      tools={CHART_TOOLS}
      style={d.style}
      setStyle={d.setStyle}
      onUndo={d.doUndo}
      onRedo={d.doRedo}
      canUndo={d.canUndo}
      canRedo={d.canRedo}
      onClear={() =>
        d.shapes.length &&
        confirm(`Remove all drawings on ${symbol}?`) &&
        d.change([])
      }
      className="mb-2"
    >
      <span className="mx-1 h-5 w-px bg-border" />
      <button
        title="Open this chart, with your drawings, on a new canvas board"
        disabled={!ctx}
        onClick={toWhiteboard}
        className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"
      >
        <Presentation className="size-4" /> To canvas
      </button>
    </DrawToolbar>
  );
}

/** The drawing layer itself, laid over the chart. Passes clicks through to the chart while the Move tool is active. */
export function ChartDrawLayer({
  d,
  ctx,
}: {
  d: ReturnType<typeof useChartDrawing>;
  ctx: ChartCtx;
}) {
  const [tick, setTick] = useState(0);

  // follow the chart's scroll/zoom/autoscale: re-render when two reference points move on screen
  useEffect(() => {
    let raf = 0,
      last = "";
    const ts = ctx.chart.timeScale();
    const loop = () => {
      const sig = [
        ts.logicalToCoordinate(0 as Logical),
        ts.logicalToCoordinate(100 as Logical),
        ctx.series.coordinateToPrice(0),
        ctx.series.coordinateToPrice(100),
      ].join();
      if (sig !== last) {
        last = sig;
        setTick((t) => t + 1);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [ctx]);

  const proj: Projection = useMemo(() => {
    const ts = ctx.chart.timeScale();
    return {
      toScreen: (p) => ({
        x:
          ts.logicalToCoordinate(((p.x - ctx.t0) / ctx.interval) as Logical) ??
          NaN,
        y: ctx.series.priceToCoordinate(p.y) ?? NaN,
      }),
      fromScreen: (p) => ({
        x: ctx.t0 + (ts.coordinateToLogical(p.x) ?? NaN) * ctx.interval,
        y: ctx.series.coordinateToPrice(p.y) ?? NaN,
      }),
    };
    // tick: the chart moved, so screen positions changed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, tick]);

  return (
    <div
      data-chart-draw
      className="absolute inset-0 z-10"
      style={{ pointerEvents: d.tool === "pan" ? "none" : "auto" }}
    >
      <DrawSurface
        shapes={d.shapes}
        onChange={d.change}
        tool={d.tool}
        style={d.style}
        proj={proj}
        viewKey={tick}
        hlineLabel={(w) => price(w.y)}
        className="absolute inset-0"
      />
    </div>
  );
}
