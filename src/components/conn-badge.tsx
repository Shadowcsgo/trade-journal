import type { ConnState } from "@/data/binance";
import { cn } from "@/lib/utils";

export function ConnBadge({
  state,
  labels,
}: {
  state: ConnState;
  labels?: Partial<Record<ConnState, string>>;
}) {
  const map: Record<ConnState, [string, string]> = {
    connecting: ["Connecting…", "bg-muted-foreground"],
    live: ["Live", "bg-good animate-pulse"],
    polling: ["Polling (websocket unavailable)", "bg-warning"],
    error: ["Price feed unavailable", "bg-critical"],
  };
  const [label, dot] = map[state];
  return (
    <span className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs">
      <span className={cn("size-2 rounded-full", dot)} />
      {labels?.[state] ?? label}
    </span>
  );
}
