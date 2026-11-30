import "server-only";
/**
 * Student app data (docs/19 §10 "Student app"). Everything is read as the signed-in student:
 * v_my_enrollments (own enrolments, no fees) and get_my_plan(enrollment) (published plan + own attendance).
 */
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import type { AttendanceMark, DailyReport, EnrollmentStatus, PlanKind, PlanResource, ReportProgress } from "@/lib/types";

export type MyEnrollment = {
  enrollment_id: string;
  status: EnrollmentStatus;
  start_date: string;
  end_date: string;
  batch_id: string;
  batch_code: string;
  session_time: string | null;
  whatsapp_url: string | null;
  classroom_url: string | null;
  meet_url: string | null;
  playlist_url: string | null;
  drive_url: string | null;
  github_url: string | null;
  course_name: string;
  duration_days: number;
  published_version: number | null;
  attendance_pct: number | null;
  tasks_pct: number | null;
};

export type MyPlanItem = {
  seq: number;
  week: number;
  date: string;
  kind: PlanKind;
  title: string;
  description: string | null;
  resources: PlanResource[] | null;
  done: boolean;
  skipped: boolean;
  attendance: AttendanceMark | null;
};

export type MyPlan = {
  batch: string;
  course: string;
  duration_days: number;
  start_date: string;
  end_date: string;
  session_time: string | null;
  version: number | null;
  published_at: string | null;
  change_note: string | null;
  items: MyPlanItem[];
};

/** Explicit columns: never `type` (paid/free/stipend) or anything about money. */
const ENROLLMENT_COLUMNS =
  "enrollment_id, status, start_date, end_date, batch_id, batch_code, session_time, whatsapp_url, classroom_url, meet_url, playlist_url, drive_url, github_url, course_name, duration_days, published_version, attendance_pct, tasks_pct";

export const getMyEnrollments = cache(async (): Promise<MyEnrollment[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from("v_my_enrollments").select(ENROLLMENT_COLUMNS).order("start_date", { ascending: false });
  return (data ?? []) as MyEnrollment[];
});

export const getMyPlan = cache(async (enrollmentId: string): Promise<MyPlan | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_my_plan", { p_enrollment: enrollmentId });
  if (error || !data) return null;
  return data as MyPlan;
});

/** The item to show as "Today" / "Next": the first item from today on that is not skipped or done. */
export function nextItem(items: MyPlanItem[], today: string): MyPlanItem | null {
  return items.find((i) => i.date >= today && !i.skipped && !i.done) ?? null;
}

/* ---------- Home → Today and Reports (docs/22 §2, §3) ---------- */
export type MyTodayEntry = {
  id: string;
  held_on: string;
  kind: PlanKind;
  title: string;
  instructions: string | null;
  link: string | null;
  plan_item_id: string | null;
  planned_date: string | null;
};
export type MyTodayItem = { id: string; date: string; kind: PlanKind; title: string };
export type MyTodayTask = { id: string; title: string; status: string; due_on: string | null; link: string | null; project: string; project_code: string };
export type MyReportItem = { plan_item_id: string | null; track_entry_id: string | null; project_task_id: string | null; progress: ReportProgress };
/** docs/22 §12.2: the attendance punch for today (get_my_today → punch). */
export type MyPunch = {
  mode: "punch" | "session" | "off";
  can_punch: boolean;
  window: { start: string; end: string };
  punched_at: string | null;
  class_day: boolean;
  /** Why the punch is not open now (null when it is). */
  note: string | null;
};
export type MyToday = {
  date: string;
  today: string;
  /** Timesheet: always editable unless the batch sets a last date (timesheet_open_until). */
  editable: boolean;
  deadline: string | null;
  timesheet_open_until: string | null;
  punch: MyPunch | null;
  entries: MyTodayEntry[];
  overdue: MyTodayItem[];
  next: MyTodayItem[];
  tasks: MyTodayTask[];
  report:
    | (Pick<DailyReport, "id" | "report_date" | "summary" | "hours" | "blockers" | "links" | "submitted_at" | "updated_at" | "reviewed_at" | "feedback"> & {
        items: MyReportItem[];
      })
    | null;
};

/** get_my_today(enrollment, day): published entries, overdue / next plan items, own open tasks and the day's report. */
export const getMyToday = cache(async (enrollmentId: string, day?: string): Promise<MyToday | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_my_today", { p_enrollment: enrollmentId, p_day: day ?? null });
  if (error || !data) return null;
  return data as MyToday;
});
