/**
 * Admin → Student 360 → Working report (docs/22 §11.3): /admin/students/<code>/report?e=<enrollment>.
 * Any enrolment of this student. "Fill missing days from the plan" needs a reason (?fill=1&reason=…);
 * get_work_report() then labels those days "From plan (no daily log)" and logs an activity (who + reason).
 * "Save as PDF" prints the report alone on A4 (a preview). The official file is "Issue timesheet (PDF)"
 * (docs/22 §12.4, document type `timesheet`) with an Excel copy. Not indexed.
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Info, TriangleAlert } from "lucide-react";
import { Button, Card, Checkbox, Crumbs, Field, InfoTip, Input, Notice, Segmented } from "@/components/ui";
import { WORK_REPORT_PRINT_CSS, WorkReportView, type WorkReport } from "@/components/work-report";
import { createClient } from "@/lib/supabase/server";
import { sp, type SearchParams } from "@/lib/url";
import { SavePdfButton } from "@/app/p/[token]/save-pdf-button";
import { STUDENTS_PATH, studentHref } from "../../_parts/shared";
import { TimesheetCard } from "./timesheet-card";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params;
  return { title: `Working report ${decodeURIComponent(code)}`, robots: { index: false, follow: false } };
}

type EnrolmentOption = { id: string; status: string; start_date: string; batch: { code: string } | null };

export default async function AdminWorkReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const [{ code: rawCode }, query] = await Promise.all([params, searchParams]);
  let code: string;
  try {
    code = decodeURIComponent(rawCode);
  } catch {
    notFound();
  }
  const supabase = await createClient();
  const { data: sData } = await supabase.from("students").select("id, code, full_name").eq("code", code).maybeSingle();
  const s = sData as { id: string; code: string; full_name: string } | null;
  if (!s) notFound();

  const { data: eData } = await supabase
    .from("enrollments")
    .select("id, status, start_date, batch:batches(code)")
    .eq("student_id", s.id)
    .order("start_date", { ascending: false })
    .order("created_at", { ascending: false });
  const enrolments = (eData ?? []) as unknown as EnrolmentOption[];
  const base = `${studentHref(s.code)}/report`;
  const crumbs = (
    <Crumbs items={[{ label: "Students", href: STUDENTS_PATH }, { label: s.full_name, href: studentHref(s.code) }, { label: "Working report" }]} />
  );

  const target =
    enrolments.find((e) => e.id === sp(query, "e")) ?? enrolments.find((e) => e.status === "active" || e.status === "assigned") ?? enrolments[0];
  if (!target) {
    return (
      <div className="flex flex-col gap-4">
        {crumbs}
        <Notice icon={<Info aria-hidden />}>This student has no enrolment yet, so there is no working report.</Notice>
      </div>
    );
  }

  const wantFill = sp(query, "fill") === "1";
  const reason = (sp(query, "reason") ?? "").trim().slice(0, 300);
  const fill = wantFill && reason.length > 0;
  const { data, error } = await supabase.rpc("get_work_report", {
    p_enrollment: target.id,
    p_fill_from_plan: fill,
    p_reason: fill ? reason : null,
  });
  const report = data as WorkReport | null;

  return (
    <div className="flex flex-col gap-4 md:gap-5">
      <style>{WORK_REPORT_PRINT_CSS}</style>
      <div className="flex flex-col gap-4 print:hidden">
        {crumbs}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="flex items-center gap-1 text-lg font-bold md:text-xl">
              Working report
              <InfoTip text="Built from the student's daily reports. Days filled from the plan are labelled and counted in the footer." />
            </h1>
            <p className="text-sm text-fg-2">{s.full_name}. No fees or payments are shown.</p>
          </div>
          {report ? <SavePdfButton /> : null}
        </div>

        {enrolments.length > 1 ? (
          <Segmented
            label="Choose an enrolment"
            items={enrolments.map((e) => ({
              href: `${base}?e=${e.id}`,
              label: e.batch?.code ?? "Batch",
              active: e.id === target.id,
            }))}
          />
        ) : null}

        <Card className="p-4">
          <form method="get" action={base} className="flex flex-col gap-3">
            <input type="hidden" name="e" value={target.id} />
            <Checkbox name="fill" value="1" defaultChecked={wantFill} label="Fill days without a daily log from the roadmap" />
            <Field
              label="Reason"
              htmlFor="wr-reason"
              hint="Needed to fill days. Used for the preview, the timesheet PDF and the Excel copy; saved in the student's timeline with your name."
            >
              <Input id="wr-reason" name="reason" maxLength={300} defaultValue={reason} placeholder="College asks for a full day-by-day log" />
            </Field>
            <div>
              <Button type="submit" variant="secondary">
                Update report
              </Button>
            </div>
          </form>
        </Card>

        <TimesheetCard enrollmentId={target.id} fill={wantFill} reason={reason} />

        {wantFill && !reason ? (
          <Notice tone="warn" icon={<TriangleAlert aria-hidden />}>
            Give a reason to fill days from the plan. The report below shows the daily log only.
          </Notice>
        ) : null}
        {error ? (
          <Notice tone="error" icon={<TriangleAlert aria-hidden />}>
            {(error.message ?? "The report could not be made.").replace(/^ERROR:\s*/i, "")}
          </Notice>
        ) : null}
      </div>

      {report ? <WorkReportView report={report} /> : null}
    </div>
  );
}
