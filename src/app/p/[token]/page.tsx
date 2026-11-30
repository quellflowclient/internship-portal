/**
 * Public library plan (docs/22 §10): what a course covers, Week → Day N, read through
 * get_shared_course_plan(token) – granted to anon, null when the link is off or the plan is inactive.
 * No dates, no fee, no batch, no sign-in (D-04). "Save as PDF" prints on A4.
 */
import type { Metadata } from "next";
import { cache } from "react";
import { Clock, ExternalLink } from "lucide-react";
import { Logo, Meta } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { sp, type SearchParams } from "@/lib/url";
import type { PlanKind, PlanResource } from "@/lib/types";
import { safeHref } from "@/lib/plan";
import { KindLegend, PlanTitle, WeekCard } from "@/components/plan";
import { SavePdfButton } from "./save-pdf-button";

export const dynamic = "force-dynamic";

type LibraryItem = {
  week: number;
  day: number;
  kind: PlanKind;
  title: string;
  description: string | null;
  resources: PlanResource[] | null;
  duration_min: number | null;
};
type LibraryPlan = {
  course: string;
  code: string;
  duration_days: number;
  summary: string | null;
  version: number | null;
  items: LibraryItem[];
};

const loadPlan = cache(async (token: string): Promise<LibraryPlan | null> => {
  if (!/^[0-9a-f]{32}$/.test(token)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_shared_course_plan", { p_token: token });
  if (error || !data) return null;
  return data as LibraryPlan;
});

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const plan = await loadPlan(token);
  return {
    title: plan ? `${plan.course}, ${plan.duration_days}-day plan` : "Plan link not active",
    description: plan?.summary ?? undefined,
    robots: { index: false, follow: false },
  };
}

function Header() {
  return (
    <header className="border-b border-line bg-surface print:hidden">
      <div className="mx-auto flex max-w-2xl items-center gap-2.5 px-4 py-3.5 font-bold">
        <Logo />
        Quellflow
      </div>
    </header>
  );
}

const PRINT = "print:bg-transparent print:text-black print:**:text-black";
// A4 with room for the browser's header/footer. Links print as text (no underline colour).
const PRINT_CSS = "@page { size: A4; margin: 14mm 12mm; }";

const minutes = (n: number) => (n >= 60 && n % 60 === 0 ? `${n / 60} h` : n > 60 ? `${Math.floor(n / 60)} h ${n % 60} min` : `${n} min`);

/** A week that would not fit on most of a page starts on a new page when printed. */
const isLong = (items: LibraryItem[]) => items.length + items.filter((i) => i.description || i.resources?.length).length >= 10;

function groupWeeks(items: LibraryItem[]) {
  const map = new Map<number, LibraryItem[]>();
  for (const it of items) map.set(it.week, [...(map.get(it.week) ?? []), it]);
  return [...map.entries()]
    .sort(([a], [b]) => a - b)
    .map(([week, list]) => {
      const days = list.map((i) => i.day);
      const lo = Math.min(...days);
      const hi = Math.max(...days);
      return { week, items: list, range: lo === hi ? `Day ${lo}` : `Day ${lo}–${hi}` };
    });
}

export default async function LibraryPlanPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<SearchParams> }) {
  const [{ token }, query] = await Promise.all([params, searchParams]);
  const plan = await loadPlan(token);

  if (!plan) {
    return (
      <div className="min-h-dvh bg-bg">
        <Header />
        <main className="mx-auto flex max-w-2xl flex-col items-center gap-2 px-4 py-16 text-center">
          <h1 className="text-lg font-bold">This plan link is not active</h1>
          <p className="max-w-md text-sm text-fg-2">Ask Quellflow for the current plan link.</p>
        </main>
      </div>
    );
  }

  const weeks = groupWeeks(plan.items);

  return (
    <div className={`min-h-dvh bg-bg ${PRINT}`}>
      <style>{PRINT_CSS}</style>
      <Header />
      <main className="mx-auto flex max-w-2xl flex-col gap-3.5 px-4 pt-5 pb-10 print:max-w-none print:px-0 print:pt-0">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="hidden items-center gap-2 text-sm font-bold print:flex">
              <Logo className="size-5" />
              Quellflow
            </p>
            <h1 className="text-lg font-bold break-words md:text-xl">
              {plan.course}, {plan.duration_days}-day plan
            </h1>
            <div className="mt-1 text-sm text-fg-2">
              <Meta items={[`${plan.duration_days} days`, `${weeks.length} ${weeks.length === 1 ? "week" : "weeks"}`, `${plan.items.length} items`]} />
            </div>
            {plan.version ? <p className="mt-0.5 text-xs text-fg-3">Version {plan.version}</p> : null}
          </div>
          <SavePdfButton auto={sp(query, "print") === "1"} />
        </div>

        {plan.summary ? <p className="text-sm whitespace-pre-line text-fg-2">{plan.summary}</p> : null}

        <KindLegend />

        {weeks.length ? (
          weeks.map((w, wi) => (
            <WeekCard
              key={w.week}
              week={w.week}
              range={w.range}
              className={wi > 0 && isLong(w.items) ? "print:break-before-page print:break-inside-auto" : undefined}
            >
              {w.items.map((it, i) => (
                <div
                  key={i}
                  className="grid grid-cols-[52px_minmax(0,1fr)] gap-3 border-b border-line px-3.5 py-2.5 text-sm last:border-b-0 print:break-inside-avoid md:grid-cols-[64px_minmax(0,1fr)] md:px-4"
                >
                  <span className="pt-0.5 text-xs font-medium whitespace-nowrap text-fg-3 md:text-sm">Day {it.day}</span>
                  <div className="flex min-w-0 flex-col gap-1">
                    <PlanTitle kind={it.kind} title={it.title}>
                      {it.duration_min ? (
                        <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-xs text-fg-3">
                          <Clock className="size-3.5" aria-hidden />
                          {minutes(it.duration_min)}
                        </span>
                      ) : null}
                    </PlanTitle>
                    {it.description ? <p className="pl-[18px] text-sm whitespace-pre-line text-fg-2">{it.description}</p> : null}
                    {it.resources?.length ? (
                      <ul aria-label="Resources" className="flex flex-col gap-0.5 pl-[18px]">
                        {it.resources.map((r, ri) => {
                          const href = safeHref(r.url);
                          return (
                            <li key={ri} className="min-w-0 text-xs">
                              {href ? (
                                <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1 font-semibold break-all text-accent-ink md:min-h-0">
                                  {r.label}
                                  <ExternalLink className="size-3 shrink-0 print:hidden" aria-hidden />
                                  <span className="hidden font-normal print:inline"> ({href})</span>
                                </a>
                              ) : (
                                r.label
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </div>
                </div>
              ))}
            </WeekCard>
          ))
        ) : (
          <p className="py-6 text-center text-sm text-fg-3">This plan has no items yet.</p>
        )}

        <p className="text-center text-xs text-fg-3">Day numbers count class days from the start of a batch. Dates are set per batch.</p>
      </main>
    </div>
  );
}
