"use client";

import { useState } from "react";
import { toast } from "sonner";
import { OctagonAlert, AlertTriangle, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { db, newId } from "@/storage/db";
import { tradeSchema, type Level, type Trade } from "@/core/journal/schema";
import { cn } from "@/lib/utils";

function toLocalInput(ts?: number) {
  if (!ts) return "";
  const d = new Date(ts);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}
const numOrUndef = (s: string) => (s.trim() === "" ? undefined : Number(s));
const timeOrUndef = (s: string) => (s ? new Date(s).getTime() : undefined);

type LevelStatus = Level["status"];
interface ExitRow {
  key: string;
  price: string;
  quantity: string;
  time: string;
  fee: string;
  pnl?: number;
}

export function TradeFormDialog({
  open,
  onOpenChange,
  trade,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  trade?: Trade;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {open && <TradeForm trade={trade} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function TradeForm({ trade, onDone }: { trade?: Trade; onDone: () => void }) {
  const [symbol, setSymbol] = useState(trade?.symbol ?? "");
  const [side, setSide] = useState<"long" | "short">(trade?.side ?? "long");
  const [entryPrice, setEntryPrice] = useState(
    trade?.entryPrice?.toString() ?? "",
  );
  const [quantity, setQuantity] = useState(trade?.quantity?.toString() ?? "");
  const [entryTime, setEntryTime] = useState(() =>
    toLocalInput(trade?.entryTime ?? Date.now()),
  );
  const [entryFee, setEntryFee] = useState(trade?.entryFee?.toString() ?? "0");
  const [fundingStr, setFundingStr] = useState(
    trade?.funding?.toString() ?? "0",
  );
  const [leverage, setLeverage] = useState(trade?.leverage?.toString() ?? "");
  const [notes, setNotes] = useState(trade?.notes ?? "");
  // manual entry: you know whether you used a stop, so the default is "none" not "unknown"
  const [slStatus, setSlStatus] = useState<LevelStatus>(
    trade?.stopLoss.status ?? "set",
  );
  const [slPrice, setSlPrice] = useState(
    trade?.stopLoss.status === "set" ? String(trade.stopLoss.price) : "",
  );
  const [tpStatus, setTpStatus] = useState<LevelStatus>(
    trade?.takeProfit.status ?? "set",
  );
  const [tpPrice, setTpPrice] = useState(
    trade?.takeProfit.status === "set" ? String(trade.takeProfit.price) : "",
  );
  const [exits, setExits] = useState<ExitRow[]>(
    () =>
      trade?.exits.map((e) => ({
        key: newId(),
        price: String(e.price),
        quantity: String(e.quantity),
        time: toLocalInput(e.time),
        fee: String(e.fee),
        pnl: e.pnl,
      })) ?? [],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});

  const closedQty = exits.reduce((a, e) => a + (Number(e.quantity) || 0), 0);
  const remaining = (Number(quantity) || 0) - closedQty;

  function addExit() {
    setExits((x) => [
      ...x,
      {
        key: newId(),
        price: "",
        quantity: remaining > 0 ? String(+remaining.toPrecision(10)) : "",
        time: toLocalInput(Date.now()),
        fee: "0",
      },
    ]);
  }
  const setExit = (key: string, patch: Partial<ExitRow>) =>
    setExits((x) =>
      x.map((e) => (e.key === key ? { ...e, ...patch, pnl: undefined } : e)),
    );

  const level = (status: LevelStatus, price: string): unknown =>
    status === "set" ? { status, price: numOrUndef(price) } : { status };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const res = tradeSchema.safeParse({
      id: trade?.id ?? newId(),
      symbol,
      side,
      entryPrice: numOrUndef(entryPrice),
      quantity: numOrUndef(quantity),
      entryTime: timeOrUndef(entryTime),
      entryFee: numOrUndef(entryFee) ?? 0,
      funding: numOrUndef(fundingStr) ?? 0,
      exits: exits.map((x) => ({
        price: numOrUndef(x.price),
        quantity: numOrUndef(x.quantity),
        time: timeOrUndef(x.time),
        fee: numOrUndef(x.fee) ?? 0,
        pnl: x.pnl,
      })),
      stopLoss: level(slStatus, slPrice),
      takeProfit: level(tpStatus, tpPrice),
      leverage: numOrUndef(leverage),
      notes: notes || undefined,
      source: trade?.source ?? "manual",
    });
    if (!res.success) {
      const errs: Record<string, string> = {};
      for (const i of res.error.issues)
        errs[
          i.path.slice(0, i.path[0] === "exits" ? 2 : 1).join(".") || "form"
        ] = i.message;
      setErrors(errs);
      return;
    }
    await db.trades.put(res.data);
    toast.success(trade ? "Trade updated" : "Trade added");
    if (res.data.stopLoss.status === "none")
      toast.error("Saved without a stop loss — flagged as a rule break.");
    onDone();
  }

  const err = (k: string) =>
    errors[k] && <p className="text-xs text-destructive">{errors[k]}</p>;

  return (
    <form onSubmit={submit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>{trade ? "Edit trade" : "Add trade"}</DialogTitle>
        <DialogDescription>
          Add one exit per (partial) close. No exits = open position.
        </DialogDescription>
      </DialogHeader>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <F label="Symbol" error={err("symbol")}>
          <Input
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            placeholder="BTCUSDT"
            autoFocus
          />
        </F>
        <F label="Side" group>
          <Seg
            value={side}
            onChange={(v) => setSide(v as "long" | "short")}
            options={[
              ["long", "Long"],
              ["short", "Short"],
            ]}
          />
        </F>
        <F label="Leverage">
          <Input
            inputMode="decimal"
            value={leverage}
            onChange={(e) => setLeverage(e.target.value)}
            placeholder="optional"
          />
        </F>
        <F label="Entry price" error={err("entryPrice")}>
          <Input
            inputMode="decimal"
            value={entryPrice}
            onChange={(e) => setEntryPrice(e.target.value)}
          />
        </F>
        <F label="Position size (units)" error={err("quantity")}>
          <Input
            inputMode="decimal"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </F>
        <F label="Entry fee" error={err("entryFee")}>
          <Input
            inputMode="decimal"
            value={entryFee}
            onChange={(e) => setEntryFee(e.target.value)}
          />
        </F>
        <F label="Funding (+ paid, − received)" error={err("funding")}>
          <Input
            inputMode="decimal"
            value={fundingStr}
            onChange={(e) => setFundingStr(e.target.value)}
          />
        </F>
        <F
          label="Entry time"
          error={err("entryTime")}
          className="col-span-2 sm:col-span-1"
        >
          <Input
            type="datetime-local"
            value={entryTime}
            onChange={(e) => setEntryTime(e.target.value)}
          />
        </F>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <LevelField
          label="Stop loss"
          status={slStatus}
          setStatus={setSlStatus}
          price={slPrice}
          setPrice={setSlPrice}
          error={err("stopLoss")}
        />
        <LevelField
          label="Take profit"
          status={tpStatus}
          setStatus={setTpStatus}
          price={tpPrice}
          setPrice={setTpPrice}
          error={err("takeProfit")}
        />
      </div>

      {(slStatus === "none" || tpStatus === "none") && (
        <div
          className={cn(
            "flex gap-2 rounded-lg border p-3 text-sm",
            slStatus === "none"
              ? "border-critical/50 bg-critical/10 text-[#ffb3b3]"
              : "border-warning/40 bg-warning/10 text-warning",
          )}
        >
          {slStatus === "none" ? (
            <OctagonAlert className="mt-0.5 size-4 shrink-0" />
          ) : (
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          )}
          <p>
            {slStatus === "none"
              ? "No stop loss: your risk on this trade is undefined. Do not trade without a stop loss."
              : "No take profit: planned risk:reward can't be measured."}
          </p>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>Exits</Label>
          <span className="text-xs text-muted-foreground tabular">
            closed {+closedQty.toPrecision(10)} / {quantity || 0}
            {remaining > 0 && exits.length > 0 && " · partially open"}
          </span>
        </div>
        {exits.map((x, i) => (
          <div
            key={x.key}
            className="grid grid-cols-[1fr_1fr_1.4fr_0.8fr_auto] items-start gap-2"
          >
            <Input
              aria-label={`Exit ${i + 1} price`}
              placeholder="price"
              inputMode="decimal"
              value={x.price}
              onChange={(e) => setExit(x.key, { price: e.target.value })}
            />
            <Input
              aria-label={`Exit ${i + 1} quantity`}
              placeholder="qty"
              inputMode="decimal"
              value={x.quantity}
              onChange={(e) => setExit(x.key, { quantity: e.target.value })}
            />
            <Input
              aria-label={`Exit ${i + 1} time`}
              type="datetime-local"
              value={x.time}
              onChange={(e) => setExit(x.key, { time: e.target.value })}
            />
            <Input
              aria-label={`Exit ${i + 1} fee`}
              placeholder="fee"
              inputMode="decimal"
              value={x.fee}
              onChange={(e) => setExit(x.key, { fee: e.target.value })}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Remove exit"
              onClick={() =>
                setExits((xs) => xs.filter((e) => e.key !== x.key))
              }
            >
              <Trash2 />
            </Button>
            {errors[`exits.${i}`] && (
              <p className="col-span-5 text-xs text-destructive">
                {errors[`exits.${i}`]}
              </p>
            )}
          </div>
        ))}
        {err("exits")}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={addExit}
          disabled={exits.length > 0 && remaining <= 0}
        >
          <Plus /> Add exit
        </Button>
      </div>

      <F label="Notes">
        <Textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Setup, reason for entry, emotions…"
          rows={2}
        />
      </F>

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit">{trade ? "Save changes" : "Add trade"}</Button>
      </DialogFooter>
    </form>
  );
}

/** Wraps a single control in a <label> so it gets an accessible name; button groups get role="group" instead. */
function F({
  label,
  children,
  error,
  className,
  group,
}: {
  label: string;
  children: React.ReactNode;
  error?: React.ReactNode;
  className?: string;
  group?: boolean;
}) {
  if (group)
    return (
      <div
        role="group"
        aria-label={label}
        className={cn("space-y-1.5", className)}
      >
        <Label>{label}</Label>
        {children}
        {error}
      </div>
    );
  return (
    <div className={cn("space-y-1.5", className)}>
      <label className="block space-y-1.5">
        <span className="flex items-center gap-2 text-sm leading-none font-medium select-none">
          {label}
        </span>
        {children}
      </label>
      {error}
    </div>
  );
}

function Seg({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
}) {
  return (
    <div
      className="grid rounded-lg border p-0.5"
      style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}
    >
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          className={cn(
            "rounded-md px-2 py-1 text-sm transition-colors",
            value === v
              ? "bg-accent text-foreground"
              : "text-muted-foreground hover:bg-accent/50",
          )}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

function LevelField({
  label,
  status,
  setStatus,
  price,
  setPrice,
  error,
}: {
  label: string;
  status: LevelStatus;
  setStatus: (s: LevelStatus) => void;
  price: string;
  setPrice: (s: string) => void;
  error?: React.ReactNode;
}) {
  return (
    <div role="group" aria-label={label} className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex gap-2">
        <Seg
          value={status}
          onChange={(v) => setStatus(v as LevelStatus)}
          options={[
            ["set", "Price"],
            ["none", "None"],
            ["unknown", "Unknown"],
          ]}
        />
        <Input
          inputMode="decimal"
          value={status === "set" ? price : ""}
          disabled={status !== "set"}
          onChange={(e) => setPrice(e.target.value)}
          aria-label={`${label} price`}
        />
      </div>
      {error}
    </div>
  );
}
