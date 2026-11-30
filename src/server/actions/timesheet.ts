"use server";

/**
 * Timesheet export (docs/22 §12.4): issued as document type `timesheet` with a number and a verify QR.
 * Admin: from the working report page, optionally filling class days without a daily log from the roadmap
 *        (reason required; get_work_report logs who and why) → issue_timesheet().
 * Student: own log only, when EOD % >= the minimum → issue_my_timesheet() issues a new one or hands back
 *        the last one when the log has not changed. issue_document() is admin-only, so students use this
 *        narrow function; it never fills from the roadmap and the signer is chosen by the database.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertAdmin, assertStudent } from "@/server/guard";
import { done, fail, fromDb, fromZod, type ActionResult } from "@/server/result";
import { formToObject, optionalText, uuid } from "@/lib/validators";

type Issued = { id: string; number: string; reused: boolean };

const pdfHref = (id: string) => `/api/documents/${id}/pdf`;

const adminSchema = z.object({
  enrollment_id: uuid,
  fill: z.string().optional(),
  reason: optionalText(300),
});

export async function issueTimesheet(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertAdmin();
  const parsed = adminSchema.safeParse(formToObject(fd));
  if (!parsed.success) return fromZod(parsed.error);
  const fill = parsed.data.fill === "1" || parsed.data.fill === "on";
  const reason = parsed.data.reason ?? null;
  if (fill && !reason) return fail("Please fix the highlighted fields.", { reason: "Give a reason to fill days from the roadmap." });

  const { data, error } = await supabase.rpc("issue_timesheet", {
    p_enrollment: parsed.data.enrollment_id,
    p_fill: fill,
    p_reason: reason,
  });
  if (error) return fromDb(error);
  const res = data as Issued;
  revalidatePath("/admin/students/[code]/report", "page");
  revalidatePath("/admin/documents");
  return done(`Timesheet ${res.number} issued. Open it from the list below.`);
}

export async function downloadMyTimesheet(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertStudent();
  const id = String(fd.get("enrollment_id") ?? "");
  if (!uuid.safeParse(id).success) return fail("Pick your batch first.");
  const { data, error } = await supabase.rpc("issue_my_timesheet", { p_enrollment: id });
  if (error) return fromDb(error);
  const res = data as Issued;
  revalidatePath("/student/reports/print");
  revalidatePath("/student/documents");
  return done(res.reused ? `Opening timesheet ${res.number}` : `Timesheet ${res.number} is ready`, { redirectTo: pdfHref(res.id) });
}
