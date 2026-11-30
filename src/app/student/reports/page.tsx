/**
 * Student → My reports (docs/22 §3, §4, §9 D5): the student's own EOD history (10 per page) and KPIs –
 * reports sent (% of class days), streak, plan items ahead / on plan / late / extra, average hours.
 * Read as the student: v_enrollment_stats and daily_reports are filtered to their own rows. Never shows money.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Pager } from "@/components/list";
import { ButtonLink, Card, CardHeader, EmptyState, Kpi, PageHeader, Pill, Segmented } from "@/components/ui";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { paging, sp, type SearchParams } from "@/lib/url";
import { formatDay, todayIST } from "@/lib/utils";
import type { EnrollmentStats } from "@/lib/types";
import { getMyEnrollments } from "../_parts/data";

export const metadata: Metadata = { title: "My reports" };

const PATH = "/student/reports";
const DAY_MS = 86_400_000;

type Row = { id: string; report_date: string; summary: string; hours: number | null; submitted_at: string; reviewed_at: string | null; feedback: string | null };
type Stats = Pick<
  EnrollmentStats,
  "eod_due" | "eod_submitted" | "eod_pct" | "eod_streak" | "items_ahead" | "items_on_plan" | "items_late" | "items_extra" | "items_behind" | "avg_hours"
>;

const dayStart = (d: string) => Date.parse(`${d}T00:00:00+05:30`);

export default async function StudentReportsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireRole(["student"]);
  const params = await searchParams;
  const rows = await getMyEnrollments();

  if (!rows.length) {
    return (
      <>
        <PageHeader title="My reports" />
        <Card>
          <EmptyState title="You are not in a batch yet">Your daily reports appear here after the team adds you to a batch.</EmptyState>
        </Card>
      </>
    );
  }

  const wanted = sp(params, "e");
  const current = rows.find((r) => r.enrollment_id === wanted) ?? rows.find((r) => r.status === "active" || r.status === "assigned") ?? rows[0];
  const supabase = await createClient();
  const pg = paging(params);
  const [statsRes, listRes, settingsRes] = await Promise.all([
    supabase
      .from("v_enrollment_stats")
      .select("eod_due, eod_submitted, eod_pct, eod_streak, items_ahead, items_on_plan, items_late, items_extra, items_behind, avg_hours")
      .eq("enrollment_id", current.enrollment_id)
      .maybeSingle(),
    supabase
      .from("daily_reports")
      .select("id, report_date, summary, hours, submitted_at, reviewed_at, feedback", { count: "exact" })
      .eq("enrollment_id", current.enrollment_id)
      .order("report_date", { ascending: false })
      .range(pg.from, pg.to),
    supabase.from("org_settings").select("min_eod_pct").eq("id", 1).maybeSingle(),
  ]);
  const st = statsRes.data as Stats | null;
  const list = (listRes.data ?? []) as Row[];
  const total = listRes.count ?? 0;
  const minEod = (settingsRes.data as { min_eod_pct: number } | null)?.min_eod_pct ?? 70;
  const today = todayIST();
  const now = Date.now();
  const pagerParams = rows.length > 1 ? { ...params, e: current.enrollment_id } : params;

  return (
    <>
      <PageHeader
        title="My reports"
        info="Your end-of-day reports and what they add up to. Only you and the Quellflow team see them."
        description={`${current.course_name}, batch ${current.batch_code}`}
        actions={
          <ButtonLink size="sm" href={`${PATH}/print?e=${current.enrollment_id}`}>
            Working report
          </ButtonLink>
        }
      />

      {rows.length > 1 ? (
        <Segmented
          label="Choose a batch"
          items={rows.map((r) => ({ href: `${PATH}?e=${r.enrollment_id}`, label: r.batch_code, active: r.enrollment_id === current.enrollment_id }))}
        />
      ) : null}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Kpi
          label="Reports sent"
          value={st?.eod_pct != null ? `${st.eod_pct}%` : "—"}
          sub={st?.eod_due ? `${st.eod_submitted} of ${st.eod_due} class days, needs ${minEod}%` : "None due yet"}
          tone={st?.eod_pct != null ? (st.eod_pct >= minEod ? "ok" : "warn") : undefined}
        />
        <Kpi label="Streak" value={st?.eod_streak ?? 0} sub="class days in a row" />
        <Kpi label="Ahead / late" value={`${st?.items_ahead ?? 0} / ${st?.items_late ?? 0}`} sub={`${st?.items_on_plan ?? 0} on plan, ${st?.items_behind ?? 0} behind`} />
        <Kpi label="Extra" value={st?.items_extra ?? 0} sub={st?.avg_hours != null ? `Avg ${st.avg_hours} h a day` : "beyond the plan"} />
      </div>

      <Card>
        <CardHeader
          title="History"
          info="A report sent after 11:59 pm counts as late. You can edit a report until 12:00 the next day."
          actions={
            <ButtonLink size="sm" variant="ghost" href="/student">
              Today
            </ButtonLink>
          }
        />
        {list.length ? (
          <>
            <ul>
              {list.map((r) => {
                const late = Date.parse(r.submitted_at) >= dayStart(r.report_date) + DAY_MS;
                const editable = current.status === "active" && now < dayStart(r.report_date) + DAY_MS + 12 * 3_600_000;
                const editHref = r.report_date === today ? "/student" : `/student?day=${r.report_date}`;
                const body = (
                  <>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <b className="text-sm font-semibold">{formatDay(r.report_date)}</b>
                      <span className="line-clamp-2 text-sm break-words text-fg-2">{r.summary}</span>
                      {r.feedback ? <span className="text-xs break-words text-accent-ink">Feedback: {r.feedback}</span> : null}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      {late ? <Pill tone="warn">Late</Pill> : <Pill tone="ok">On time</Pill>}
                      {r.hours != null ? <span className="text-xs text-fg-3">{r.hours} h</span> : null}
                      {editable ? <span className="text-xs font-semibold text-accent-ink">Edit</span> : null}
                    </span>
                    {editable ? <ChevronRight className="size-4 shrink-0 text-fg-3" aria-hidden /> : null}
                  </>
                );
                return (
                  <li key={r.id} className="border-t border-line first:border-t-0">
                    {editable ? (
                      <Link href={editHref} className="flex min-h-[60px] items-center gap-3 px-4 py-3 text-fg no-underline hover:bg-hover">
                        {body}
                      </Link>
                    ) : (
                      <div className="flex min-h-[60px] items-center gap-3 px-4 py-3">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
            <Pager path={PATH} params={pagerParams} total={total} page={pg.page} show={pg.show} />
          </>
        ) : (
          <EmptyState title="No reports yet">Send your first report from Home → Today at the end of a class day.</EmptyState>
        )}
      </Card>
    </>
  );
}
