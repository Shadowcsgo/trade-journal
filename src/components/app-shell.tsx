"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  LayoutDashboard,
  ListOrdered,
  Upload,
  CalendarDays,
  Calculator,
  Activity,
  Flame,
  Layers,
  Gauge,
  Settings,
  Target,
  Users,
  ChartScatter,
  Presentation,
  Wallet,
  Menu,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/trades", label: "Trades", icon: ListOrdered },
  { href: "/import", label: "Import CSV", icon: Upload },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/edge", label: "Your edge", icon: Target },
  { href: "/wallet", label: "Wallet", icon: Wallet },
  { href: "/risk", label: "Risk calculator", icon: Calculator },
  { href: "/markets", label: "Live markets", icon: Activity },
  { href: "/liquidations", label: "Liquidation map", icon: Flame },
  { href: "/orderbook", label: "Order book", icon: Layers },
  { href: "/squeeze", label: "Squeeze risk", icon: Gauge },
  { href: "/field", label: "Liquidation field", icon: ChartScatter },
  { href: "/crowding", label: "Crowding", icon: Users },
  { href: "/canvas", label: "Canvas", icon: Presentation },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  const nav = (
    <nav className="flex flex-col gap-0.5">
      {NAV.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          onClick={() => setOpen(false)}
          className={cn(
            "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground",
            isActive(href) &&
              "bg-sidebar-accent font-medium text-sidebar-foreground",
          )}
        >
          <Icon className="size-4" />
          {label}
        </Link>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col border-r border-sidebar-border bg-sidebar p-3 lg:flex">
        <Brand />
        <div className="mt-5">{nav}</div>
        <p className="mt-auto px-1 text-[11px] leading-snug text-muted-foreground">
          Data stays in this browser (IndexedDB). Nothing here is financial
          advice.
        </p>
      </aside>

      {/* mobile header */}
      <div className="fixed inset-x-0 top-0 z-40 flex h-12 items-center justify-between border-b bg-background/95 px-3 backdrop-blur lg:hidden">
        <Brand />
        <button
          aria-label="Open menu"
          onClick={() => setOpen((o) => !o)}
          className="rounded-md p-2 hover:bg-accent"
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>
      {open && (
        <div className="fixed inset-x-0 top-12 z-40 border-b bg-sidebar p-3 lg:hidden">
          {nav}
        </div>
      )}

      <main className="min-w-0 flex-1 px-4 pt-16 pb-10 lg:px-8 lg:pt-6">
        {children}
      </main>
    </div>
  );
}

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2 px-1">
      <span className="grid size-7 place-items-center rounded-md bg-sidebar-primary text-xs font-bold text-white">
        TJ
      </span>
      <span className="text-sm font-semibold tracking-tight">
        Trade Journal
      </span>
    </Link>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description && (
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}
