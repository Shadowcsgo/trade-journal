import {
  AlertOctagon,
  AlertTriangle,
  HelpCircle,
  ShieldAlert,
} from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  ISSUE_INFO,
  type Issue,
  type Severity,
} from "@/core/journal/discipline";
import { cn } from "@/lib/utils";

export const SEVERITY_STYLE: Record<Severity, string> = {
  critical: "border-critical/50 bg-critical/15 text-[#ff8f8f]",
  serious: "border-serious/40 bg-serious/10 text-serious",
  warning: "border-warning/40 bg-warning/10 text-warning",
  info: "border-dashed border-muted-foreground/40 bg-transparent text-muted-foreground",
};

export function SeverityIcon({
  severity,
  className,
}: {
  severity: Severity;
  className?: string;
}) {
  const Icon =
    severity === "critical"
      ? AlertOctagon
      : severity === "serious"
        ? ShieldAlert
        : severity === "info"
          ? HelpCircle
          : AlertTriangle;
  return <Icon className={cn("size-3.5 shrink-0", className)} />;
}

export function IssueBadges({
  issues,
  hideInfo,
}: {
  issues: Issue[];
  hideInfo?: boolean;
}) {
  const shown = hideInfo ? issues.filter((i) => i.severity !== "info") : issues;
  if (!shown.length)
    return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((i) => {
        const info = ISSUE_INFO[i.code];
        return (
          <Tooltip key={i.code}>
            <TooltipTrigger
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap",
                SEVERITY_STYLE[i.severity],
              )}
            >
              <SeverityIcon severity={i.severity} className="size-3" />
              {i.title}
            </TooltipTrigger>
            <TooltipContent className="max-w-72">
              <p className="font-medium">
                {i.title}{" "}
                <span className="font-normal opacity-70">
                  · {info.kind === "data" ? "missing data" : info.kind}
                </span>
              </p>
              <p className="mt-0.5 opacity-80">{i.detail}</p>
              <p className="mt-1 opacity-80">{info.advice}</p>
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
