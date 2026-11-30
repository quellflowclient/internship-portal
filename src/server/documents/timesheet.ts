/**
 * Timesheet export (docs/22 §12.4): turns the frozen get_work_report() snapshot of a `timesheet`
 * document (documents.data.report) into weeks of rows and a summary. Shared by the PDF
 * (timesheet-pdf.ts) and the Excel copy (/api/timesheets/<enrollment>/xlsx). Pure: no server imports.
 * Roadmap-filled days are always labelled and counted apart; they never read as the student's own log.
 */
import type { WorkReport } from "@/components/work-report";
import { shortRange, weekOf } from "@/lib/plan";
import type { XlsxSheet } from "@/lib/xlsx";
import type { DocData } from "./snapshot";
import { printDate } from "./snapshot";

/** documents.data of a timesheet (built by make_timesheet() in the database). */
export type TimesheetData = Partial<DocData> & {
  source?: "log" | "log+plan";
  mentor?: string | null;
  report?: WorkReport | null;
};

export interface TimesheetRow {
  sr: number;
  date: string;
  dateText: string;
  day: string;
  activity: string;
  learning: string;
  hours: number | null;
  status: "Done" | "Partial" | "Roadmap";
  links: string[];
  fromRoadmap: boolean;
}

export interface TimesheetWeek {
  week: number;
  range: string;
  rows: TimesheetRow[];
  hours: number;
}

export interface TimesheetModel {
  title: string;
  fromRoadmap: boolean;
  header: [label: string, value: string][];
  weeks: TimesheetWeek[];
  summary: [label: string, value: string][];
  /** "X of Y days from the student's daily log, Z days from the assigned roadmap (confirmed by …)". */
  counts: string;
  totalHours: number;
}

export const ROADMAP_TITLE = "Internship timesheet (prepared from the assigned roadmap)";
export const ROADMAP_LEARNING = "From the assigned roadmap (no daily log)";
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Text the built-in PDF font can print: no control characters, no emoji or other non-BMP symbols. */
export function printable(text: string | null | undefined, max = 1200): string {
  const clean = (text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/[\u{10000}-\u{10ffff}]/gu, "")
    .replace(/[​-‏️]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export const hoursText = (h: number) => (Number.isInteger(h) ? `${h}` : h.toFixed(1));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const pct = (v: number | null | undefined) => (v == null ? "Not recorded" : `${v}%`);

function linkText(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
}

/** Weeks (Monday to Sunday, week 1 holds the start date) of day rows, numbered Sr 1…N across weeks. */
export function timesheetModel(data: TimesheetData): TimesheetModel {
  const rep = data.report ?? null;
  const days = [...(rep?.days ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  const start = rep?.header.start_date ?? data.start_date ?? days[0]?.date ?? "";
  const fromRoadmap = data.source === "log+plan" || days.some((d) => d.source === "plan");

  const rows: TimesheetRow[] = days.map((d, i) => {
    const plan = d.source === "plan";
    const items = (d.items ?? []).map((it) => printable(it.title, 200)).filter(Boolean);
    const partial = (d.items ?? []).some((it) => it.progress === "partial");
    return {
      sr: i + 1,
      date: d.date,
      dateText: printDate(d.date),
      day: WEEKDAY[new Date(`${d.date}T00:00:00Z`).getUTCDay()] ?? "",
      activity: plan ? items.join("; ") || "Roadmap day" : printable(d.summary),
      learning: plan ? ROADMAP_LEARNING : items.length ? items.join("; ") : "",
      hours: plan || d.hours == null ? null : Number(d.hours),
      status: plan ? "Roadmap" : partial ? "Partial" : "Done",
      links: plan ? [] : (d.links ?? []).map((l) => (l.url ? linkText(String(l.url)) : printable(l.label, 80))).filter(Boolean).slice(0, 5),
      fromRoadmap: plan,
    };
  });

  const byWeek = new Map<number, TimesheetRow[]>();
  for (const r of rows) {
    const w = start ? weekOf(r.date, start) : 1;
    byWeek.set(w, [...(byWeek.get(w) ?? []), r]);
  }
  const weeks: TimesheetWeek[] = [...byWeek.entries()]
    .sort(([a], [b]) => a - b)
    .map(([week, list]) => ({
      week,
      range: shortRange(list[0].date, list[list.length - 1].date),
      rows: list,
      hours: list.reduce((s, r) => s + (r.hours ?? 0), 0),
    }));

  const totalHours = rows.reduce((s, r) => s + (r.hours ?? 0), 0);
  const totals = rep?.totals ?? { days_eod: rows.filter((r) => !r.fromRoadmap).length, days_plan: rows.filter((r) => r.fromRoadmap).length, days_total: rows.length };
  const covered = new Set<string>();
  for (const d of days) for (const it of d.items ?? []) if (it.kind === "plan" && it.title) covered.add(it.title.trim().toLowerCase());

  const h = rep?.header;
  const period = `${printDate(h?.start_date ?? data.start_date)} to ${printDate(h?.end_date ?? data.end_date)}`;
  const header: [string, string][] = [
    ["Student", printable(data.name ?? h?.name_on_documents ?? "", 120)],
    ["College", printable(h?.college ?? "", 120) || "Not given"],
    ["Programme", printable(h?.program ?? "", 120) || "Internship"],
    ["Roadmap", printable(h?.plan ?? data.programme ?? "", 120)],
    ["Batch", h?.batch ?? data.batch ?? ""],
    ["Internship period", period],
    ["Mentor", printable(data.mentor ?? "", 120) || "Quellflow team"],
  ];

  const by = rep?.generated?.by ? ` (confirmed by ${printable(rep.generated.by, 80)})` : "";
  const counts = fromRoadmap
    ? `${totals.days_eod} of ${totals.days_total} days from the student's daily log, ${plural(totals.days_plan, "day")} from the assigned roadmap${by}.`
    : `${totals.days_eod} of ${totals.days_total} days from the student's daily log.`;

  const summary: [string, string][] = [
    ["Internship period", period],
    ["Class days in the period", String(totals.days_total)],
    ["Days from the student's daily log", String(totals.days_eod)],
    ...(fromRoadmap ? ([["Days from the assigned roadmap", String(totals.days_plan)]] as [string, string][]) : []),
    ["Total hours logged", `${hoursText(totalHours)} h`],
    ["Attendance", pct(rep?.kpis.attendance_pct)],
    ["Daily log rate", pct(rep?.kpis.eod_pct)],
    ["Roadmap items covered", String(covered.size)],
  ];

  return {
    title: fromRoadmap ? ROADMAP_TITLE : printable(data.title ?? "", 120) || "Internship timesheet",
    fromRoadmap,
    header,
    weeks,
    summary,
    counts,
    totalHours,
  };
}

/* ---------- Excel copy (docs/22 §12.4: editable, "Copy, not verifiable") ---------- */

export const COPY_NOTE = "Copy, not verifiable. The signed PDF with the QR code is the official timesheet.";

/** One sheet per week plus Summary, from the same model as the PDF. */
export function timesheetSheets(model: TimesheetModel): XlsxSheet[] {
  const who = model.header.filter(([k]) => k === "Student" || k === "Batch").map(([k, v]) => `${k}: ${v}`).join("   ");
  const weeks: XlsxSheet[] = model.weeks.map((w) => ({
    name: `Week ${w.week}`,
    widths: [5, 13, 6, 60, 45, 8, 10, 40],
    boldRows: [0, 3, 4 + w.rows.length],
    rows: [
      [`${model.title}: ${COPY_NOTE}`],
      [who],
      [`Week ${w.week}, ${w.range}`],
      ["Sr", "Date", "Day", "Activity / work done", "Learning outcome", "Hours", "Status", "Links"],
      ...w.rows.map((r) => [r.sr, r.dateText, r.day, r.activity, r.learning, r.hours, r.status, r.links.join("\n")]),
      [null, null, null, null, "Week total", w.hours],
    ],
  }));
  const summary: XlsxSheet = {
    name: "Summary",
    widths: [34, 80],
    boldRows: [0],
    rows: [
      [`${model.title}: ${COPY_NOTE}`],
      [],
      ...model.header.map(([k, v]) => [k, v]),
      [],
      ...model.summary.map(([k, v]) => [k, v]),
      [],
      [model.counts],
    ],
  };
  return [...weeks, summary];
}
