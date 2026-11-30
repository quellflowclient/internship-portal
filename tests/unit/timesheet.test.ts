/** Timesheet model, PDF and Excel copy (docs/22 §12.4): src/server/documents/timesheet*.ts, src/lib/xlsx.ts. */
import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync, unzlibSync } from "fflate";
import type { WorkReport } from "@/components/work-report";
import { buildXlsx, columnName, sheetNames, xmlText } from "@/lib/xlsx";
import { COPY_NOTE, printable, ROADMAP_TITLE, timesheetModel, timesheetSheets, type TimesheetData } from "@/server/documents/timesheet";
import { renderTimesheetPdf } from "@/server/documents/timesheet-pdf";

const report = (withPlan: boolean): WorkReport => ({
  header: {
    student: "Riya Shah",
    name_on_documents: "Riya Shah",
    student_code: "QF-2627-0001",
    college: "LD College of Engineering",
    program: "Complete Internship",
    plan: "AI Automation, 30 days",
    course_code: "AA",
    batch: "AA30-2612-1",
    batch_kind: "group",
    start_date: "2026-12-01",
    end_date: "2026-12-30",
    status: "active",
  },
  kpis: {
    eod_due: 8,
    eod_submitted: 6,
    eod_pct: 75,
    eod_streak: 2,
    min_eod_pct: 70,
    avg_hours: 2,
    total_hours: 12,
    items_ahead: 0,
    items_on_plan: 4,
    items_late: 0,
    items_extra: 0,
    items_behind: 0,
    attendance_pct: 88,
    tasks_pct: 100,
  },
  days: [
    { date: "2026-12-01", source: "eod", summary: "Set up n8n and built the first flow 😀.", items: [{ title: "Kick-off", kind: "plan", progress: "done" }], hours: 2, links: [{ url: "https://github.com/x/y" }], feedback: null },
    { date: "2026-12-02", source: "eod", summary: "Triggers and conditions.", items: [{ title: "Triggers", kind: "plan", progress: "partial" }], hours: 2.5, links: [], feedback: null },
    ...(withPlan
      ? [{ date: "2026-12-03", source: "plan" as const, summary: null, items: [{ title: "Webhooks", kind: "plan" as const, progress: null }], hours: null, links: [], feedback: null }]
      : []),
    { date: "2026-12-08", source: "eod", summary: "Error handling.", items: [], hours: 3, links: [], feedback: null },
  ],
  feedback: [],
  totals: { days_eod: 3, days_plan: withPlan ? 1 : 0, days_total: 6 },
  generated: { at: "2026-12-09T10:00:00Z", by: withPlan ? "Owner One" : null, filled_from_plan: withPlan, reason: withPlan ? "College asked" : null },
});

const data = (withPlan: boolean): TimesheetData => ({
  name: "Riya Shah",
  title: "Internship timesheet",
  text: "This timesheet records the internship work of Riya Shah.",
  issue_date: "2026-12-09",
  org_name: "Quellflow Technologies LLP",
  programme: "AI Automation, 30 days",
  batch: "AA30-2612-1",
  start_date: "2026-12-01",
  end_date: "2026-12-30",
  signatory: "Owner One",
  signatory_title: "Partner",
  source: withPlan ? "log+plan" : "log",
  mentor: "Dharmik",
  report: report(withPlan),
});

/** Page objects in a PDF, also inside compressed object streams. */
function pageCount(pdf: Uint8Array): number {
  const latin = new TextDecoder("latin1").decode(pdf);
  let text = latin;
  const re = /\/Length (\d+)\s*>>\s*stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(latin))) {
    const start = m.index + m[0].length;
    try {
      text += strFromU8(unzlibSync(pdf.slice(start, start + Number(m[1]))), true);
    } catch {
      // not a Flate stream: skip
    }
  }
  return (text.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
}

describe("timesheetModel", () => {
  it("groups days into Monday-to-Sunday weeks with Sr numbers, status and weekly hours", () => {
    const m = timesheetModel(data(false));
    expect(m.title).toBe("Internship timesheet");
    expect(m.weeks.map((w) => [w.week, w.rows.map((r) => r.sr), w.hours])).toEqual([
      [1, [1, 2], 4.5],
      [2, [3], 3],
    ]);
    expect(m.weeks[0].rows.map((r) => [r.day, r.status])).toEqual([
      ["Tue", "Done"],
      ["Wed", "Partial"],
    ]);
    expect(m.weeks[0].rows[0].activity).toBe("Set up n8n and built the first flow .");
    expect(m.weeks[0].rows[0].links).toEqual(["github.com/x/y"]);
    expect(m.counts).toBe("3 of 6 days from the student's daily log.");
    expect(m.summary).toContainEqual(["Roadmap items covered", "2"]);
    expect(m.summary).toContainEqual(["Attendance", "88%"]);
    expect(m.header).toContainEqual(["Mentor", "Dharmik"]);
  });

  it("labels roadmap days and says so in the title and the footer", () => {
    const m = timesheetModel(data(true));
    expect(m.title).toBe(ROADMAP_TITLE);
    const plan = m.weeks[0].rows.find((r) => r.fromRoadmap)!;
    expect(plan).toMatchObject({ status: "Roadmap", hours: null, activity: "Webhooks" });
    expect(m.counts).toBe("3 of 6 days from the student's daily log, 1 day from the assigned roadmap (confirmed by Owner One).");
    expect(m.summary).toContainEqual(["Days from the assigned roadmap", "1"]);
    expect(m.totalHours).toBe(7.5);
  });

  it("works without any day (summary only)", () => {
    const m = timesheetModel({ name: "X", report: null });
    expect(m.weeks).toEqual([]);
  });

  it("cleans text the PDF font cannot print", () => {
    expect(printable("a\u0007b 🚀 c")).toBe("ab  c");
    expect(printable("x".repeat(20), 10)).toHaveLength(10);
  });
});

describe("renderTimesheetPdf", () => {
  it("makes one page per week plus a summary page", async () => {
    const bytes = await renderTimesheetPdf({ number: "QF-TMS-2627-AA-0001", data: data(true) }, "https://internship.quellflow.online/v/abc");
    const head = new TextDecoder().decode(bytes.slice(0, 5));
    expect(head).toBe("%PDF-");
    expect(pageCount(bytes)).toBe(3);
  });

  it("renders a draft with a watermark and no days", async () => {
    const bytes = await renderTimesheetPdf({ number: null, data: { name: "X" } }, "https://example.com/verify", { watermark: "DRAFT – not valid" });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect(pageCount(bytes)).toBe(1);
  });

  it("repeats a one-page letterhead on every page", async () => {
    const letterhead = await renderTimesheetPdf({ number: null, data: { name: "Letterhead" } }, "https://example.com/verify");
    const bytes = await renderTimesheetPdf({ number: "QF-TMS-2627-AA-0002", data: data(false) }, "https://example.com/v/x", { background: letterhead });
    expect(pageCount(bytes)).toBe(3);
  });
});

describe("Excel copy", () => {
  it("writes a valid workbook: one sheet per week plus Summary, marked as a copy", () => {
    const sheets = timesheetSheets(timesheetModel(data(true)));
    expect(sheets.map((s) => s.name)).toEqual(["Week 1", "Week 2", "Summary"]);
    const zip = unzipSync(buildXlsx(sheets, "Timesheet"));
    expect(Object.keys(zip).sort()).toEqual(
      [
        "[Content_Types].xml",
        "_rels/.rels",
        "docProps/core.xml",
        "xl/_rels/workbook.xml.rels",
        "xl/styles.xml",
        "xl/workbook.xml",
        "xl/worksheets/sheet1.xml",
        "xl/worksheets/sheet2.xml",
        "xl/worksheets/sheet3.xml",
      ].sort(),
    );
    const wb = strFromU8(zip["xl/workbook.xml"]);
    expect(wb).toContain('<sheet name="Summary" sheetId="3" r:id="rId3"/>');
    const s1 = strFromU8(zip["xl/worksheets/sheet1.xml"]);
    expect(s1).toContain('<col min="4" max="4" width="60" customWidth="1"/>');
    expect(s1).toContain("Activity / work done");
    expect(s1).toContain(COPY_NOTE);
    expect(s1).toContain('<c r="F5"><v>2</v></c>');
    expect(strFromU8(zip["xl/worksheets/sheet3.xml"])).toContain("from the assigned roadmap");
  });

  it("escapes XML and names columns and sheets the Excel way", () => {
    expect(xmlText('a < b & "c"\u0001')).toBe("a &lt; b &amp; &quot;c&quot;");
    expect([0, 25, 26, 701].map(columnName)).toEqual(["A", "Z", "AA", "ZZ"]);
    expect(sheetNames(["Week 1", "week 1", "a/b:c", "x".repeat(40)])).toEqual(["Week 1", "week 1 2", "a b c", "x".repeat(31)]);
  });
});
