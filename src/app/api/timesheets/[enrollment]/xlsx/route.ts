/**
 * GET /api/timesheets/<enrollment>/xlsx – the Excel copy of the timesheet (docs/22 §12.4): one sheet per week
 * plus Summary, marked "Copy, not verifiable". Made on demand from get_work_report(), never stored.
 * Same rules as the PDF: a student gets only their own log, once EOD % >= the minimum (the database checks);
 * an admin may add ?fill=1&reason=… to fill class days without a daily log from the roadmap (logged with the reason).
 */
import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { buildXlsx } from "@/lib/xlsx";
import type { WorkReport } from "@/components/work-report";
import { timesheetModel, timesheetSheets, type TimesheetData } from "@/server/documents/timesheet";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const text = (status: number, message: string) =>
  new NextResponse(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "_");

export async function GET(req: NextRequest, { params }: { params: Promise<{ enrollment: string }> }) {
  const { enrollment } = await params;
  if (!UUID.test(enrollment)) return text(404, "Enrolment not found");
  const session = await getSession();
  if (!session?.profile?.is_active) return text(401, "Sign in to download the timesheet");
  const isAdmin = session.profile.role === "admin";

  const fill = isAdmin && req.nextUrl.searchParams.get("fill") === "1";
  const reason = (req.nextUrl.searchParams.get("reason") ?? "").trim().slice(0, 300);
  if (fill && !reason) return text(400, "Give a reason to fill days from the roadmap.");

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_work_report", {
    p_enrollment: enrollment,
    p_fill_from_plan: fill,
    p_reason: fill ? reason : null,
  });
  if (error || !data) {
    const msg = (error?.message ?? "The timesheet could not be made.").replace(/^ERROR:\s*/i, "");
    return text(/not allowed/i.test(msg) ? 403 : 400, /not allowed/i.test(msg) ? "You cannot download this timesheet." : msg);
  }
  const report = data as WorkReport;

  let mentor: string | null = null;
  if (isAdmin) {
    const { data: en } = await supabase
      .from("enrollments")
      .select("batch:batches(coordinator:profiles(full_name))")
      .eq("id", enrollment)
      .maybeSingle();
    mentor = (en as unknown as { batch: { coordinator: { full_name: string | null } | null } | null } | null)?.batch?.coordinator?.full_name ?? null;
  }

  const fromPlan = report.days.some((d) => d.source === "plan");
  const ts: TimesheetData = {
    name: report.header.name_on_documents,
    title: "Internship timesheet",
    programme: report.header.plan,
    batch: report.header.batch,
    start_date: report.header.start_date,
    end_date: report.header.end_date,
    source: fromPlan ? "log+plan" : "log",
    mentor,
    report,
  };
  const model = timesheetModel(ts);
  const bytes = buildXlsx(timesheetSheets(model), `${model.title} (copy, not verifiable)`);
  const file = `timesheet-${safe(report.header.student_code)}-${safe(report.header.batch)}-copy.xlsx`;
  return new NextResponse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${file}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
