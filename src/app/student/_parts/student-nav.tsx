"use client";

/** Student app tabs: a top nav from tablet up, a fixed bottom tab bar on phones (docs/18 §6, preview "bottomnav"). */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, CircleHelp, FileText, FolderKanban, House, UserRound, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type Tab = { href: string; label: string; short: string; icon: LucideIcon };
const TABS: Tab[] = [
  { href: "/student", label: "Home", short: "Home", icon: House },
  { href: "/student/plan", label: "My plan", short: "Plan", icon: CalendarDays },
  { href: "/student/practice", label: "Practice", short: "Practice", icon: CircleHelp },
  { href: "/student/projects", label: "Project", short: "Project", icon: FolderKanban },
  { href: "/student/documents", label: "Documents", short: "Docs", icon: FileText },
  { href: "/student/profile", label: "Profile", short: "Profile", icon: UserRound },
];

/** The Project tab shows only when the student is on at least one project (docs/22 §5). */
const tabsFor = (hasProject?: boolean) => TABS.filter((t) => hasProject || t.href !== "/student/projects");

function useActive() {
  const pathname = usePathname();
  return (href: string) => (href === "/student" ? pathname === "/student" : (pathname?.startsWith(href) ?? false));
}

/** `toSign` puts a dot on Documents while something waits for the student's signature. */
export function TopNav({ toSign, hasProject }: { toSign: number; hasProject?: boolean }) {
  const isActive = useActive();
  return (
    <nav aria-label="Main" className="hidden items-center gap-0.5 md:flex">
      {tabsFor(hasProject).map(({ href, label, icon: Icon }) => {
        const active = isActive(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative inline-flex h-10 items-center gap-1.5 rounded-lg px-3 text-sm no-underline transition-colors",
              active ? "bg-accent-soft font-semibold text-accent-ink" : "font-medium text-fg-2 hover:bg-hover hover:text-fg",
            )}
          >
            <Icon className="size-[18px]" aria-hidden />
            {label}
            {href === "/student/documents" && toSign ? (
              <span className="grid h-5 min-w-5 place-items-center rounded-full bg-bad px-1.5 text-[11px] font-bold text-bg">
                {toSign}
                <span className="sr-only"> to sign</span>
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

export function BottomTabs({ toSign, hasProject }: { toSign: number; hasProject?: boolean }) {
  const isActive = useActive();
  const tabs = tabsFor(hasProject);
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 grid border-t border-line bg-surface px-1 pt-1 pb-[calc(4px+env(safe-area-inset-bottom,0px))] md:hidden print:hidden"
      style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
    >
      {tabs.map(({ href, short, icon: Icon }) => {
        const active = isActive(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-semibold no-underline",
              active ? "text-accent-ink" : "text-fg-3",
            )}
          >
            <Icon className="size-5" aria-hidden />
            {short}
            {href === "/student/documents" && toSign ? (
              <>
                <span className="absolute top-1.5 left-[calc(50%+6px)] size-2 rounded-full bg-bad" aria-hidden />
                <span className="sr-only">, {toSign} to sign</span>
              </>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
