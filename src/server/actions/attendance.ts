"use server";

/**
 * Attendance punch and per-batch rules (docs/22 §12.1, §12.2; migration 20261201000001).
 * Owners: Batch → Overview → Rules (admin), Home → Today → Punch attendance (student),
 * Batch → Daily → Attendance → Add or correct punch (admin, with a reason).
 * The database re-checks everything: window, class day, mode, own active enrolment
 * (guard_attendance_punches), and the reason for admin changes (correct_punch, audited).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertAdmin, assertStudent } from "@/server/guard";
import { done, fail, fromDb, fromZod, type ActionResult } from "@/server/result";
import { formToObject, optionalDate, uuid } from "@/lib/validators";
import { todayIST } from "@/lib/utils";

function refreshBatch() {
  revalidatePath("/admin/batches/[code]", "layout");
  revalidatePath("/admin/students/[code]", "page");
}

/* =====================================================================
 * Batch → Overview → Rules (pen)
 * ===================================================================== */
const time = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, `${label}: enter a time like 09:00`)
    .transform((v) => v.slice(0, 5));

const optionalPct = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (v === "") return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 100) {
      ctx.addIssue({ code: "custom", message: "Enter a whole number from 0 to 100, or leave it empty" });
      return z.NEVER;
    }
    return n;
  })
  .nullish();

const RulesForm = z
  .object({
    id: uuid,
    attendance_mode: z.enum(["punch", "session", "off"], { message: "Pick how attendance is taken" }),
    punch_start: time("Opens at"),
    punch_end: time("Closes at"),
    punch_all_day: z.string().optional(),
    timesheet_open_until: optionalDate,
    min_attendance_pct: optionalPct,
    min_eod_pct: optionalPct,
  })
  .refine((v) => v.punch_all_day === "on" || v.punch_start < v.punch_end, { path: ["punch_end"], message: "The window must close after it opens" });

export async function updateBatchRules(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertAdmin();
  const parsed = RulesForm.safeParse(formToObject(fd));
  if (!parsed.success) return fromZod(parsed.error);
  const v = parsed.data;

  const { data, error } = await supabase
    .from("batches")
    .update({
      attendance_mode: v.attendance_mode,
      punch_start: v.punch_all_day === "on" ? "00:00" : v.punch_start,
      punch_end: v.punch_all_day === "on" ? "24:00" : v.punch_end,
      timesheet_open_until: v.timesheet_open_until ?? null,
      min_attendance_pct: v.min_attendance_pct ?? null,
      min_eod_pct: v.min_eod_pct ?? null,
    })
    .eq("id", v.id)
    .neq("status", "cancelled")
    .select("id")
    .maybeSingle();
  if (error) return fromDb(error);
  if (!data) return fail("This batch no longer exists or is cancelled.");
  refreshBatch();
  revalidatePath("/student", "layout");
  return done("Rules saved");
}

/* =====================================================================
 * Student → Home → Today: Punch attendance
 * ===================================================================== */
export async function punchAttendance(enrollmentId: string): Promise<ActionResult> {
  const { supabase } = await assertStudent();
  if (!uuid.safeParse(enrollmentId).success) return fail("Unknown enrolment.");
  const { error } = await supabase.from("attendance_punches").insert({ enrollment_id: enrollmentId, day: todayIST() });
  if (error) {
    if (error.code === "23505") return fail("You already punched today.");
    return fromDb(error);
  }
  revalidatePath("/student", "layout");
  revalidatePath("/admin/batches/[code]", "layout");
  return done("Attendance punched. Have a good class.");
}

/* =====================================================================
 * Batch → Daily → Attendance: Add or correct punch (reason required)
 * ===================================================================== */
const optionalTime = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .pipe(
    z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time like 09:40")
      .nullable(),
  )
  .nullish();

const CorrectForm = z.object({
  enrollment_id: uuid,
  day: z
    .string()
    .trim()
    .pipe(z.iso.date("Enter a valid date"))
    .refine((d) => d <= todayIST(), "The day cannot be in the future"),
  present: z.enum(["yes", "no"], { message: "Pick present or not present" }),
  time: optionalTime,
  reason: z.string().trim().min(3, "Write the reason (for example: late punch, network issue)").max(500, "Keep the reason under 500 characters"),
});

export async function correctPunch(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertAdmin();
  const parsed = CorrectForm.safeParse(formToObject(fd));
  if (!parsed.success) return fromZod(parsed.error);
  const v = parsed.data;

  const { error } = await supabase.rpc("correct_punch", {
    p_enrollment: v.enrollment_id,
    p_day: v.day,
    p_present: v.present === "yes",
    p_reason: v.reason,
    p_time: v.present === "yes" ? (v.time ?? null) : null,
  });
  if (error) return fromDb(error);
  refreshBatch();
  revalidatePath("/student", "layout");
  return done(v.present === "yes" ? "Punch saved with the reason" : "Punch removed with the reason");
}
