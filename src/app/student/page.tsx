/**
 * Student → Home (docs/18 §6, docs/19 §10). Greeting, "To do" (documents to sign) and one card per enrolment:
 * course, batch, dates, timing, today's or next plan item, attendance and the batch links.
 * "Today" card per active enrolment (docs/22 §2, §3): published instructions, own project tasks and the EOD form;
 * ?day=<past date> edits that day's timesheet (always editable unless the batch sets a last date, docs/22 §12.1);
 * the attendance punch sits at the top of Today. Links to /student/reports (the nav is not changed).
 * Program name and benefits from v_my_programs (docs/22 §11.1, no price).
 * Never shows fees, stipend amounts or the student type (D-04).
 */
import type { Metadata } from "next";
import { runDays } from "@/lib/plan";
import Link from "next/link";
import { ChevronRight, CircleCheck, PenLine } from "lucide-react";
import { Card, CardHeader, DL, EmptyState, InfoTip, Kpi, Meta, PageHeader, Pill } from "@/components/ui";
import { KindDot } from "@/components/plan";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth/session";
import { ACCEPT_DOC_TYPES, DOC_TYPE_LABEL, ENROLLMENT_STATUS, PLAN_KIND } from "@/lib/labels";
import { cn, formatDate, formatDay, todayIST } from "@/lib/utils";
import type { DocType } from "@/lib/types";
import type { SearchParams } from "@/lib/url";
import { getMyEnrollments, getMyPlan, getMyToday, nextItem, type MyEnrollment, type MyPlan } from "./_parts/data";
import { TodayCard } from "./_parts/today-card";
import { BatchLinks } from "./_parts/batch-links";
import { getMyPrograms, ProgramBlock } from "./_parts/program-card";

export const metadata: Metadata = { title: "Home" };

type ToSign = { id: string; type: DocType; version: number; issued_at: string | null };

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

/** "Day 9 of 30", "Starts 01 Dec 2026", or null after the end. */
function dayOf(e: MyEnrollment, today: string): string | null {
  const n = dayDiff(e.end_date, e.start_date) + 1;
  const x = dayDiff(today, e.start_date) + 1;
  if (x < 1) return `Starts ${formatDate(e.start_date)}`;
  return x > n ? null : `Day ${x} of ${n}`;
}

function NextUp({ e, plan, today, planHref }: { e: MyEnrollment; plan: MyPlan | null; today: string; planHref: string }) {
  if (!plan?.version) return <p className="text-sm text-fg-3">The plan appears here when your trainer publishes it.</p>;
  const next = nextItem(plan.items, today);
  if (!next) return <p className="text-sm text-fg-3">No more plan items in this batch.</p>;
  const isToday = next.date === today;
  return (
    <Link
      href={planHref}
      className={cn(
        "flex items-center gap-3 rounded-[10px] border px-3.5 py-3 text-fg no-underline transition-colors hover:border-accent",
        isToday ? "border-accent bg-accent-soft" : "border-line bg-surface-2",
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <Pill tone={isToday ? "acc" : "mute"}>{isToday ? "Today" : "Next"}</Pill>
          <span className="inline-flex items-center gap-1.5 text-xs text-fg-2">
            <KindDot kind={next.kind} />
            {PLAN_KIND[next.kind].label}
          </span>
        </span>
        <b className="text-md leading-snug font-semibold break-words">{next.title}</b>
        <span className="text-xs text-fg-2">
          <Meta items={[isToday ? "Today" : formatDay(next.date), e.session_time ? `${e.session_time} IST` : null]} />
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-fg-3" aria-hidden />
    </Link>
  );
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export default async function StudentHome({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { profile } = await requireRole(["student"]);
  const supabase = await createClient();
  const today = todayIST();
  const query = await searchParams;
  const yesterday = addDays(today, -1);
  const dayParam = typeof query.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(query.day) ? query.day : null;
  const day = dayParam && dayParam < today ? dayParam : today;
  const [rows, docsRes, programs] = await Promise.all([
    getMyEnrollments(),
    // RLS: only the student's own non-draft documents.
    supabase.from("documents").select("id, type, version, issued_at").eq("status", "issued").in("type", ACCEPT_DOC_TYPES).order("issued_at"),
    getMyPrograms(),
  ]);
  const plans = await Promise.all(rows.map((r) => getMyPlan(r.enrollment_id)));
  // Timesheet cards: active enrolments; a completed one too when an earlier day is opened from the timesheet list.
  const active = rows.filter((r) => r.status === "active" || (r.status === "completed" && day !== today));
  const todays = await Promise.all(active.map((r) => getMyToday(r.enrollment_id, day)));
  // Yesterday's timesheet missing on a class day → prompt (it stays editable, no 12:00 rule any more).
  const morning = day === today;
  const { data: yRows } =
    morning && active.length
      ? await supabase.from("daily_reports").select("enrollment_id").eq("report_date", yesterday).in("enrollment_id", active.map((r) => r.enrollment_id))
      : { data: [] };
  const sentYesterday = new Set(((yRows ?? []) as { enrollment_id: string }[]).map((x) => x.enrollment_id));
  const yDow = new Date(`${yesterday}T00:00:00Z`).getUTCDay() || 7;
  const yesterdayOpen = (r: MyEnrollment) => {
    const plan = plans[rows.indexOf(r)] as (MyPlan & { schedule_days?: number[] }) | null;
    const days = Array.isArray(plan?.schedule_days) ? plan.schedule_days : [1, 2, 3, 4, 5];
    return morning && r.status === "active" && r.start_date <= yesterday && days.includes(yDow) && !sentYesterday.has(r.enrollment_id);
  };
  const toSign = (docsRes.data ?? []) as ToSign[];
  const first = rows.find((r) => r.status === "active" || r.status === "assigned") ?? rows[0];
  const firstName = profile.full_name?.trim().split(/\s+/)[0] || "there";

  return (
    <>
      <PageHeader
        title={`Hi ${firstName}`}
        description={first ? <Meta items={[`${first.course_name}, ${runDays(first.start_date, first.end_date, first.duration_days)} days`, dayOf(first, today)]} /> : "Your batch, plan and documents appear here."}
      />

      <Card>
        <CardHeader title="To do" info="Documents waiting for you. You sign them in the portal by typing your name." />
        {toSign.length ? (
          <ul>
            {toSign.map((d) => (
              <li key={d.id} className="border-t border-line first:border-t-0">
                <Link href={`/student/documents/${d.id}`} className="flex min-h-[60px] items-center gap-3 px-4 py-2.5 text-fg no-underline hover:bg-hover">
                  <span className="grid size-[34px] shrink-0 place-items-center rounded-[9px] bg-warn-soft text-warn [&_svg]:size-[17px]">
                    <PenLine aria-hidden />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <b className="text-sm break-words">
                      Sign {DOC_TYPE_LABEL[d.type]}
                      {d.version > 1 ? ` v${d.version}` : ""}
                    </b>
                    <small className="text-xs text-fg-2">Sent {formatDate(d.issued_at)}, takes 2 minutes</small>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-fg-3" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex items-center gap-3 px-4 py-2 text-sm text-fg-2">
            <CircleCheck className="size-[18px] shrink-0 text-ok" aria-hidden />
            <span className="min-w-0 flex-1">Nothing to sign right now.</span>
            <Link href="/student/documents" className="inline-flex min-h-11 items-center font-semibold text-accent-ink no-underline">
              Documents
            </Link>
          </div>
        )}
      </Card>

      {active.map((r, i) => {
        const t = todays[i];
        if (!t) return null;
        return (
          <TodayCard
            key={`today-${r.enrollment_id}`}
            t={t}
            enrollmentId={r.enrollment_id}
            title={`${r.course_name}, batch ${r.batch_code}`}
            yesterdayHref={yesterdayOpen(r) ? `/student?day=${yesterday}` : null}
          />
        );
      })}

      {rows.length === 0 ? (
        <Card>
          <EmptyState title="You are not in a batch yet">The Quellflow team will add you to a batch. You will see its plan and links here.</EmptyState>
        </Card>
      ) : (
        rows.map((r, i) => {
          const plan = plans[i];
          const items = plan?.items ?? [];
          const doneCount = items.filter((it) => it.done).length;
          const planHref = rows.length > 1 ? `/student/plan?e=${r.enrollment_id}` : "/student/plan";
          return (
            <Card key={r.enrollment_id} aria-label={`${r.course_name}, batch ${r.batch_code}`}>
              <CardHeader
                title={`${r.course_name}, ${runDays(r.start_date, r.end_date, r.duration_days)} days`}
                actions={
                  <Pill tone={ENROLLMENT_STATUS[r.status].tone} dot>
                    {ENROLLMENT_STATUS[r.status].label}
                  </Pill>
                }
              />
              <div className="flex flex-col gap-4 p-4">
                <NextUp e={r} plan={plan} today={today} planHref={planHref} />
                <DL
                  items={[
                    ...(programs.get(r.enrollment_id) ? ([["Program", programs.get(r.enrollment_id)!.name]] as [string, string][]) : []),
                    ["Batch", r.batch_code],
                    ["Dates", `${formatDate(r.start_date)} to ${formatDate(r.end_date)}`],
                    ["Timing", r.session_time ? `${r.session_time} IST` : "Shared in the WhatsApp group"],
                  ]}
                />
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  <Kpi
                    label="Attendance"
                    value={r.attendance_pct != null ? `${r.attendance_pct}%` : "—"}
                    sub={r.attendance_pct != null ? "so far" : "Not counted yet"}
                  />
                  <Kpi label="Tasks" value={r.tasks_pct != null ? `${r.tasks_pct}%` : "—"} sub={r.tasks_pct != null ? "submitted" : "None given yet"} />
                  {plan?.version ? <Kpi label="Plan" value={`${doneCount} of ${items.length}`} sub="items done" href={planHref} /> : null}
                </div>
                <ProgramBlock p={programs.get(r.enrollment_id)} />
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-1">
                    <h3 className="text-xs font-semibold text-fg-2">Batch links</h3>
                    <InfoTip text="Your batch uses these free tools. Tap an icon to open it." />
                  </div>
                  <BatchLinks e={r} />
                </div>
              </div>
            </Card>
          );
        })
      )}
    </>
  );
}
