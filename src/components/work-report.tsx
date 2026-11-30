/**
 * Internship working report (docs/22 §11.3): the printable body shared by the admin page
 * (/admin/students/[code]/report) and the student page (/student/reports/print).
 * Data comes from get_work_report() and never holds money. Days filled from the plan are always
 * labelled "From plan (no daily log)" and counted separately in the footer.
 * Printing: A4, and only #qf-report prints (the app shell, nav and controls are hidden).
 */
import { Logo } from "@/components/ui";
import { ENROLLMENT_STATUS } from "@/lib/labels";
import { safeHref } from "@/lib/plan";
import { cn, formatDate, formatDay } from "@/lib/utils";
import type { EnrollmentStatus } from "@/lib/types";

export type WorkReportItem = { title: string; kind: "plan" | "daily" | "project"; progress: "done" | "partial" | null };
export type WorkReportDay = {
  date: string;
  source: "eod" | "plan";
  summary: string | null;
  items: WorkReportItem[];
  hours: number | null;
  links: { label?: string; url?: string }[];
  feedback: string | null;
};
export type WorkReport = {
  header: {
    student: string;
    name_on_documents: string;
    student_code: string;
    college: string | null;
    program: string | null;
    plan: string;
    course_code: string;
    batch: string;
    batch_kind: "group" | "individual";
    start_date: string;
    end_date: string;
    status: EnrollmentStatus;
  };
  kpis: {
    eod_due: number | null;
    eod_submitted: number | null;
    eod_pct: number | null;
    eod_streak: number | null;
    min_eod_pct: number;
    avg_hours: number | null;
    total_hours: number;
    items_ahead: number | null;
    items_on_plan: number | null;
    items_late: number | null;
    items_extra: number | null;
    items_behind: number | null;
    attendance_pct: number | null;
    tasks_pct: number | null;
  };
  days: WorkReportDay[];
  feedback: { date: string; text: string }[];
  totals: { days_eod: number; days_plan: number; days_total: number };
  generated: { at: string; by: string | null; filled_from_plan: boolean; reason: string | null };
};

/**
 * Print only the report: everything that does not contain it is hidden, its ancestors are flattened
 * (so a sidebar grid column cannot squeeze it), and the page is A4 portrait.
 */
export const WORK_REPORT_PRINT_CSS = `
@page { size: A4; margin: 14mm 12mm; }
@media print {
  html, body { background: #fff !important; }
  body *:not(:has(#qf-report)):not(#qf-report):not(#qf-report *) { display: none !important; }
  *:has(#qf-report) { display: block !important; position: static !important; margin: 0 !important; padding: 0 !important;
    max-width: none !important; width: auto !important; min-height: 0 !important; overflow: visible !important;
    border: 0 !important; box-shadow: none !important; background: transparent !important; }
  #qf-report, #qf-report * { color: #000 !important; }
}`;

const n = (v: number | null | undefined) => v ?? 0;
const plural = (v: number, one: string, many = `${one}s`) => `${v} ${v === 1 ? one : many}`;
const hoursText = (h: number) => (Number.isInteger(h) ? `${h} h` : `${h.toFixed(1)} h`);

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-line p-3 print:break-inside-avoid print:border-black/30 print:p-2">
      <span className="text-xs text-fg-3">{label}</span>
      <b className="text-md leading-tight font-bold">{value}</b>
      {sub ? <span className="text-xs text-fg-3">{sub}</span> : null}
    </div>
  );
}

function Items({ items }: { items: WorkReportItem[] }) {
  if (!items.length) return null;
  return (
    <ul aria-label="Items" className="flex flex-col gap-0.5">
      {items.map((it, i) => (
        <li key={i} className="flex gap-1.5 text-xs text-fg-2">
          <span aria-hidden>•</span>
          <span className="min-w-0 break-words">
            {it.title}
            {it.kind === "project" ? " (project task)" : it.kind === "daily" ? " (daily instruction)" : ""}
            {it.progress === "partial" ? ", partly done" : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Links({ links }: { links: WorkReportDay["links"] }) {
  const ok = links.map((l) => ({ label: l.label || l.url || "Link", href: safeHref(l.url) })).filter((l) => l.href);
  if (!ok.length) return null;
  return (
    <ul aria-label="Links" className="flex flex-col gap-0.5">
      {ok.map((l, i) => (
        <li key={i} className="min-w-0 text-xs">
          <a href={l.href} target="_blank" rel="noopener noreferrer" className="font-semibold break-all text-accent-ink">
            {l.label}
          </a>
          <span className="hidden break-all print:inline"> ({l.href})</span>
        </li>
      ))}
    </ul>
  );
}

/** "X of Y days from the student's daily log, Z days from the plan (confirmed by <admin>)" (docs/22 §11.3). */
export function sourceLine(r: WorkReport): string {
  const { days_eod: x, days_total: y, days_plan: z } = r.totals;
  const confirmed = z > 0 && r.generated.by ? ` (confirmed by ${r.generated.by})` : "";
  return `${x} of ${plural(y, "day")} from the student's daily log, ${plural(z, "day")} from the plan${confirmed}`;
}

export function WorkReportView({ report: r }: { report: WorkReport }) {
  const h = r.header;
  const k = r.kpis;
  const status = ENROLLMENT_STATUS[h.status];
  const rows: [string, string | null][] = [
    ["Student", h.name_on_documents || h.student],
    ["Student code", h.student_code],
    ["College", h.college],
    ...(h.program ? ([["Program", h.program]] as [string, string][]) : []),
    ["Plan", h.plan],
    ["Batch", `${h.batch}${h.batch_kind === "individual" ? " (individual)" : ""}`],
    ["Dates", `${formatDate(h.start_date)} to ${formatDate(h.end_date)}`],
    ["Status", status?.label ?? h.status],
  ];

  return (
    <article id="qf-report" className="flex flex-col gap-5 rounded-xl border border-line bg-surface p-4 text-fg md:p-6 print:rounded-none print:border-0 print:p-0">
      <header className="flex flex-col gap-3 border-b border-line pb-4 print:border-black/40">
        <p className="flex items-center gap-2 text-sm font-bold">
          <Logo className="size-5" />
          Quellflow
        </p>
        <h1 className="text-lg font-bold md:text-xl">Internship working report</h1>
        <dl className="grid grid-cols-[fit-content(40%)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm md:grid-cols-[fit-content(20%)_minmax(0,1fr)_fit-content(20%)_minmax(0,1fr)] print:grid-cols-[fit-content(20%)_minmax(0,1fr)_fit-content(20%)_minmax(0,1fr)]">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-fg-3">{label}</dt>
              <dd className="min-w-0 font-medium break-words">{value || "—"}</dd>
            </div>
          ))}
        </dl>
      </header>

      <section aria-labelledby="wr-kpis" className="flex flex-col gap-2.5">
        <h2 id="wr-kpis" className="text-sm font-semibold">
          Summary
        </h2>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 print:grid-cols-4">
          <Stat
            label="Daily reports"
            value={k.eod_pct != null ? `${k.eod_pct}%` : "—"}
            sub={k.eod_due ? `${n(k.eod_submitted)} of ${plural(n(k.eod_due), "class day")}` : "None due yet"}
          />
          <Stat
            label="Hours reported"
            value={hoursText(Number(k.total_hours) || 0)}
            sub={k.avg_hours != null ? `Average ${k.avg_hours} h a day` : undefined}
          />
          <Stat label="Ahead / on plan / late" value={`${n(k.items_ahead)} / ${n(k.items_on_plan)} / ${n(k.items_late)}`} sub="plan items" />
          <Stat label="Extra" value={String(n(k.items_extra))} sub="learned beyond the plan" />
        </div>
      </section>

      <section aria-labelledby="wr-days" className="flex flex-col gap-2.5">
        <h2 id="wr-days" className="text-sm font-semibold">
          Day by day
        </h2>
        {r.days.length ? (
          <div role="table" aria-label="Day by day" className="rounded-lg border border-line print:border-black/30">
            <div
              role="row"
              className="hidden grid-cols-[120px_minmax(0,1fr)_56px] gap-3 border-b border-line bg-surface-2 px-3 py-2 text-xs font-semibold text-fg-2 md:grid print:grid print:border-black/30 print:bg-transparent"
            >
              <span role="columnheader">Date</span>
              <span role="columnheader">What was done</span>
              <span role="columnheader" className="text-right">
                Hours
              </span>
            </div>
            {r.days.map((d) => {
              const fromPlan = d.source === "plan";
              return (
                <div
                  key={d.date}
                  role="row"
                  className={cn(
                    "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 border-b border-line px-3 py-2.5 last:border-b-0 md:grid-cols-[120px_minmax(0,1fr)_56px] print:grid-cols-[120px_minmax(0,1fr)_56px] print:break-inside-avoid print:border-black/20",
                    fromPlan && "bg-surface-2 print:bg-transparent",
                  )}
                >
                  <span role="cell" className="flex flex-col gap-1 text-sm font-semibold">
                    {formatDay(d.date)}
                    {fromPlan ? (
                      <span className="w-fit rounded-full border border-warn/40 bg-warn-soft px-2 py-0.5 text-xs font-semibold text-warn print:border-black/50 print:bg-transparent">
                        From plan (no daily log)
                      </span>
                    ) : null}
                  </span>
                  <span role="cell" className="order-last col-span-2 flex min-w-0 flex-col gap-1.5 md:order-none md:col-span-1 print:order-none print:col-span-1">
                    {fromPlan ? (
                      <span className="text-xs text-fg-3 italic">Planned for this day. The student did not send a daily report.</span>
                    ) : d.summary ? (
                      <span className="text-sm break-words whitespace-pre-line">{d.summary}</span>
                    ) : null}
                    <Items items={d.items} />
                    <Links links={d.links} />
                  </span>
                  <span role="cell" className="text-right text-sm text-fg-2">
                    {d.hours != null ? hoursText(Number(d.hours)) : "—"}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="rounded-lg border border-line px-3 py-4 text-sm text-fg-3">No daily reports yet.</p>
        )}
      </section>

      <section aria-labelledby="wr-feedback" className="flex flex-col gap-2 print:break-inside-avoid">
        <h2 id="wr-feedback" className="text-sm font-semibold">
          Feedback from the team
        </h2>
        {r.feedback.length ? (
          <ul className="flex flex-col gap-1.5">
            {r.feedback.map((f, i) => (
              <li key={i} className="text-sm break-words">
                <b className="font-semibold">{formatDay(f.date)}:</b> {f.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-3">No feedback yet.</p>
        )}
      </section>

      <footer className="flex flex-col gap-1 border-t border-line pt-3 text-xs text-fg-2 print:border-black/40">
        <p>{sourceLine(r)}.</p>
        <p>Generated from the Quellflow portal on {formatDate(r.generated.at)}.</p>
      </footer>
    </article>
  );
}
