"use client";

import { useEffect, useRef, useState } from "react";
import type { LiqEstimate as LiqModel } from "@/core/market/liquidation";
import { money, price as fmtPrice } from "@/lib/format";

const RIGHT = 72;
const BOTTOM = 22;

/** One-hue sequential ramp (amber), dark → bright, drawn over the dark chart surface. */
function heatColor(v: number) {
  // v in [0,1]
  const r = Math.round(60 + (255 - 60) * v);
  const g = Math.round(40 + (226 - 40) * Math.pow(v, 1.4));
  const b = Math.round(20 + (120 - 20) * Math.pow(v, 3));
  return `rgba(${r},${g},${b},${0.08 + 0.92 * Math.min(1, v * 1.3)})`;
}

function percentile(model: LiqModel, p: number) {
  const vals: number[] = [];
  for (const col of model.grid) for (const v of col) if (v > 0) vals.push(v);
  if (!vals.length) return 1;
  vals.sort((a, b) => a - b);
  return vals[Math.min(vals.length - 1, Math.floor(vals.length * p))];
}

export function LiquidationHeatmap({
  model,
  height = 520,
}: {
  model: LiqModel;
  height?: number;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<{
    x: number;
    y: number;
    col: number;
    bucket: number;
  } | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setWidth(Math.floor(e.contentRect.width)),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const plotW = Math.max(0, width - RIGHT);
  const plotH = height - BOTTOM;
  const cols = model.grid.length;
  const yOfPrice = (p: number) =>
    plotH - ((p - model.priceMin) / (model.priceMax - model.priceMin)) * plotH;

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !width) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr;
    c.height = height * dpr;
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const cap = percentile(model, 0.985);
    const cw = plotW / cols;
    const ch = plotH / model.buckets;

    // heat cells
    for (let x = 0; x < cols; x++) {
      const col = model.grid[x];
      for (let b = 0; b < model.buckets; b++) {
        const v = col[b];
        if (v <= 0) continue;
        ctx.fillStyle = heatColor(Math.sqrt(Math.min(1, v / cap)));
        ctx.fillRect(
          x * cw,
          plotH - (b + 1) * ch,
          Math.ceil(cw) + 0.5,
          Math.ceil(ch) + 0.5,
        );
      }
    }

    // price path (high-low wick + close line)
    ctx.strokeStyle = "rgba(240,239,236,0.35)";
    ctx.lineWidth = 1;
    model.candles.forEach((k, x) => {
      const cx = x * cw + cw / 2;
      ctx.beginPath();
      ctx.moveTo(cx, yOfPrice(k.high));
      ctx.lineTo(cx, yOfPrice(k.low));
      ctx.stroke();
    });
    ctx.strokeStyle = "#f0efec";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    model.candles.forEach((k, x) => {
      const cx = x * cw + cw / 2;
      const y = yOfPrice(k.close);
      if (x === 0) ctx.moveTo(cx, y);
      else ctx.lineTo(cx, y);
    });
    ctx.stroke();

    // axes
    ctx.fillStyle = "#898781";
    ctx.font = "11px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    const ticks = 8;
    for (let i = 0; i <= ticks; i++) {
      const p =
        model.priceMin + ((model.priceMax - model.priceMin) * i) / ticks;
      const y = yOfPrice(p);
      ctx.fillRect(plotW, y, 4, 1);
      ctx.fillText(fmtPrice(p), plotW + 8, Math.min(plotH - 6, Math.max(6, y)));
    }
    ctx.textBaseline = "alphabetic";
    const tTicks = Math.max(2, Math.floor(plotW / 110));
    for (let i = 0; i < tTicks; i++) {
      const x = Math.floor((i / (tTicks - 1)) * (cols - 1));
      const k = model.candles[x];
      if (!k) continue;
      const label = new Date(k.time).toLocaleString("en-GB", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
      const tx = Math.min(plotW - 70, Math.max(0, x * cw - 30));
      ctx.fillText(label, tx, height - 6);
    }

    // last price tag
    const ly = yOfPrice(model.lastPrice);
    ctx.fillStyle = "#3987e5";
    ctx.fillRect(plotW, ly - 9, RIGHT, 18);
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(fmtPrice(model.lastPrice), plotW + 6, ly);
    ctx.strokeStyle = "rgba(57,135,229,0.6)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, ly);
    ctx.lineTo(plotW, ly);
    ctx.stroke();
    ctx.setLineDash([]);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, width, height]);

  // crosshair on a separate overlay so hovering never repaints the heat cells
  useEffect(() => {
    const c = overlayRef.current;
    if (!c || !width) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr;
    c.height = height * dpr;
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);
    if (!hover) return;
    ctx.strokeStyle = "rgba(240,239,236,0.4)";
    ctx.beginPath();
    ctx.moveTo(hover.x, 0);
    ctx.lineTo(hover.x, plotH);
    ctx.moveTo(0, hover.y);
    ctx.lineTo(plotW, hover.y);
    ctx.stroke();
  }, [hover, width, height, plotW, plotH]);

  function onMove(e: React.MouseEvent) {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x < 0 || x >= plotW || y < 0 || y >= plotH) return setHover(null);
    const col = Math.min(cols - 1, Math.floor((x / plotW) * cols));
    const bucket = Math.min(
      model.buckets - 1,
      Math.floor(((plotH - y) / plotH) * model.buckets),
    );
    setHover({ x, y, col, bucket });
  }

  const bucketPrice = (b: number) =>
    model.priceMin +
    ((b + 0.5) / model.buckets) * (model.priceMax - model.priceMin);

  return (
    <div ref={wrapRef} className="relative" style={{ height }}>
      <canvas
        ref={canvasRef}
        className="absolute inset-0"
        style={{ width: "100%", height }}
      />
      <canvas
        ref={overlayRef}
        className="absolute inset-0"
        style={{ width: "100%", height }}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
        role="img"
        aria-label="Estimated liquidation heatmap: time on the horizontal axis, price on the vertical axis, brighter cells mean more estimated liquidations."
      />
      {hover && model.candles[hover.col] && (
        <div
          className="pointer-events-none absolute z-10 rounded-md border bg-popover px-3 py-2 text-xs shadow-lg tabular"
          style={{
            left: Math.min(hover.x + 14, plotW - 190),
            top: Math.max(4, hover.y - 70),
          }}
        >
          <div className="text-muted-foreground">
            {new Date(model.candles[hover.col].time).toLocaleString("en-GB", {
              day: "2-digit",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </div>
          <div className="mt-1 flex justify-between gap-6">
            <span className="text-muted-foreground">Price</span>
            <span>{fmtPrice(bucketPrice(hover.bucket))}</span>
          </div>
          <div className="flex justify-between gap-6">
            <span className="text-muted-foreground">Est. liquidations</span>
            <span className="font-medium">
              {money(model.grid[hover.col][hover.bucket], { compact: true })}
            </span>
          </div>
          <div className="flex justify-between gap-6">
            <span className="text-muted-foreground">Close</span>
            <span>{fmtPrice(model.candles[hover.col].close)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function HeatLegend() {
  const stops = [0.05, 0.2, 0.4, 0.6, 0.8, 1];
  return (
    <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
      <span>Fewer</span>
      <div className="flex overflow-hidden rounded-sm">
        {stops.map((s) => (
          <span
            key={s}
            className="h-3 w-6"
            style={{ background: heatColor(s) }}
          />
        ))}
      </div>
      <span>More estimated liquidations</span>
    </div>
  );
}
