/**
 * Student → My reports → Working report (docs/22 §11.3): /student/reports/print?e=<enrollment>.
 * Only the student's own daily reports, and only once eod_pct >= org_settings.min_eod_pct
 * (get_work_report() enforces the same rule). Never filled from the plan, never shows money.
 * "Save as PDF" prints the report alone on A4. Not indexed.
 */
import type { Metadata } from "next";
import { ArrowLeft, Info, TriangleAlert } from "lucide-react";
import { ButtonLink, Card, EmptyState, Notice, PageHeader, Segmented } from "@/components/ui";
import { WORK_REPORT_PRINT_CSS, WorkReportView, type WorkReport } from "@/components/work-report";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { sp, type SearchParams } from "@/lib/url";
import { SavePdfButton } from "@/app/p/[token]/save-pdf-button";
import { getMyEnrollments } from "../../_parts/data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Working report", robots: { index: false, follow: false } };

const PATH = "/student/reports/print";

export default async function StudentWorkReportPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireRole(["student"]);
  const params = await searchParams;
  const rows = await getMyEnrollments();
  const back = (
    <ButtonLink variant="ghost" size="sm" href="/student/reports">
      <ArrowLeft aria-hidden />
      My reports
    </ButtonLink>
  );

  if (!rows.length) {
    return (
      <>
        <PageHeader title="Working report" />
        <Card>
          <EmptyState title="You are not in a batch yet">Your working report appears here after you join a batch.</EmptyState>
        </Card>
      </>
    );
  }

  const current =
    rows.find((r) => r.enrollment_id === sp(params, "e")) ?? rows.find((r) => r.status === "active" || r.status === "assigned") ?? rows[0];
  const supabase = await createClient();
  const [statsRes, settingsRes] = await Promise.all([
    supabase.from("v_enrollment_stats").select("eod_pct, eod_submitted, eod_due").eq("enrollment_id", current.enrollment_id).maybeSingle(),
    supabase.from("org_settings").select("min_eod_pct").eq("id", 1).maybeSingle(),
  ]);
  const st = statsRes.data as { eod_pct: number | null; eod_submitted: number | null; eod_due: number | null } | null;
  const minEod = (settingsRes.data as { min_eod_pct: number } | null)?.min_eod_pct ?? 70;
  const eligible = st?.eod_pct != null && st.eod_pct >= minEod;

  const res = eligible ? await supabase.rpc("get_work_report", { p_enrollment: current.enrollment_id }) : null;
  const report = (res?.data ?? null) as WorkReport | null;

  return (
    <>
      <style>{WORK_REPORT_PRINT_CSS}</style>
      <div className="flex flex-col gap-4 print:hidden">
        <div>{back}</div>
        <PageHeader
          title="Working report"
          info="A day-by-day record of your internship from your daily reports. Save it as a PDF for your college."
          description={`${current.course_name}, batch ${current.batch_code}`}
          actions={report ? <SavePdfButton /> : undefined}
        />
        {rows.length > 1 ? (
          <Segmented
            label="Choose a batch"
            items={rows.map((r) => ({ href: `${PATH}?e=${r.enrollment_id}`, label: r.batch_code, active: r.enrollment_id === current.enrollment_id }))}
          />
        ) : null}
        {!eligible ? (
          <Notice icon={<Info aria-hidden />}>
            Your working report opens when at least {minEod}% of your class days have a daily report.{" "}
            {st?.eod_due
              ? `You are at ${st.eod_pct ?? 0}% (${st.eod_submitted ?? 0} of ${st.eod_due} class days).`
              : "No class days are due yet."}{" "}
            Keep sending your report at the end of each class day.
          </Notice>
        ) : null}
        {res?.error ? (
          <Notice tone="error" icon={<TriangleAlert aria-hidden />}>
            {(res.error.message ?? "The report could not be made.").replace(/^ERROR:\s*/i, "")}
          </Notice>
        ) : null}
      </div>
      {report ? <WorkReportView report={report} /> : null}
    </>
  );
}
