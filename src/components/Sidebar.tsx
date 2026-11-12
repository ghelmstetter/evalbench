"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Play,
  History,
  BarChart3,
  Swords,
  ListChecks,
  Boxes,
  ScanText,
  GraduationCap,
  Cpu,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/cn";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Milestone that builds it; shown dimmed until then. */
  soon?: number;
}

const NAV: { title?: string; items: NavItem[] }[] = [
  {
    items: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard },
      { href: "/run", label: "New run", icon: Play },
      { href: "/runs", label: "Runs", icon: History },
      { href: "/results", label: "Results", icon: BarChart3, soon: 5 },
      { href: "/arena", label: "Arena", icon: Swords, soon: 7 },
    ],
  },
  {
    title: "Build",
    items: [
      { href: "/suites", label: "Suites", icon: ListChecks, soon: 4 },
      { href: "/models", label: "Models", icon: Boxes },
      { href: "/check", label: "Text check", icon: ScanText, soon: 3 },
    ],
  },
  {
    title: "Train",
    items: [
      { href: "/train", label: "Fine-tune & distill", icon: GraduationCap, soon: 9 },
      { href: "/compute", label: "Compute", icon: Cpu, soon: 9 },
    ],
  },
];

export function Sidebar({ demo }: { demo: boolean }) {
  const pathname = usePathname();
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/"));

  return (
    <aside className="sticky top-0 flex h-screen w-14 shrink-0 flex-col md:w-60 border-r border-line bg-sunken">
      <Link href="/" className="flex items-center gap-2.5 px-3.5 pt-5 pb-6 md:px-5">
        <Logo />
        <div className="hidden leading-tight md:block">
          <div className="text-[15px] font-semibold tracking-tight">Evalbench</div>
          <div className="text-[11px] text-faint">{demo ? "Demo · canned results" : "Local · your keys"}</div>
        </div>
      </Link>

      <nav className="flex-1 space-y-3 overflow-y-auto px-2 md:space-y-5 md:px-3">
        {NAV.map((section, i) => (
          <div key={i}>
            {section.title && <div className="mb-1.5 hidden px-2 text-[11px] font-medium tracking-wider text-faint uppercase md:block">{section.title}</div>}
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const active = isActive(item.href);
                const Icon = item.icon;
                if (item.soon) {
                  return (
                    <li key={item.href}>
                      <span
                        className="flex cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-faint"
                        title={`${item.label}: coming in milestone ${item.soon}`}
                      >
                        <Icon className="size-4" />
                        <span className="hidden flex-1 md:inline">{item.label}</span>
                        <span className="hidden rounded border border-line px-1.5 text-[10px] tracking-wide md:inline">SOON</span>
                      </span>
                    </li>
                  );
                }
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      title={item.label}
                      className={cn(
                        "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors",
                        active ? "bg-accent-soft text-fg" : "text-muted hover:bg-hover hover:text-fg",
                      )}
                    >
                      <Icon className={cn("size-4", active && "text-accent-strong")} />
                      <span className="hidden md:inline">{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-line p-2 md:p-3">
        <Link
          href="/settings"
          title="Settings"
          className={cn(
            "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors",
            isActive("/settings") ? "bg-accent-soft text-fg" : "text-muted hover:bg-hover hover:text-fg",
          )}
        >
          <Settings className={cn("size-4", isActive("/settings") && "text-accent-strong")} />
          <span className="hidden md:inline">Settings</span>
        </Link>
      </div>
    </aside>
  );
}

/** A clipboard with a checklist: the eval. */
function Logo() {
  return (
    <svg viewBox="0 0 24 24" className="size-7 text-accent" aria-hidden>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M9 2.5h6a1.5 1.5 0 0 1 1.5 1.5H18a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h1.5A1.5 1.5 0 0 1 9 2.5Zm0 1.5v1.5h6V4H9ZM7.8 10.2l-.9.9 1.6 1.6 2.7-2.7-.9-.9-1.8 1.8-.7-.7ZM12.5 10.4v1.3H17v-1.3h-4.5ZM7.8 14.7l-.9.9 1.6 1.6 2.7-2.7-.9-.9-1.8 1.8-.7-.7ZM12.5 14.9v1.3H17v-1.3h-4.5Z"
      />
    </svg>
  );
}
