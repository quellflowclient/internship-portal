"use server";

/**
 * Student 360 → Start individually (docs/22 §11.2). One step in the database (start_individual):
 * creates an individual batch (5 seats, code …-S<n>) from the plan and assigns the student.
 * Up to 4 more students join later through the normal Assign flow.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertAdmin } from "@/server/guard";
import { makeOnboardingDrafts, onboardingNote } from "@/server/documents/onboarding";
import { done, fail, fromDb, fromZod, type ActionResult } from "@/server/result";
import { formToObject, optionalText, uuid } from "@/lib/validators";

const optionalId = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .pipe(uuid.nullable())
  .nullish();

const StartForm = z
  .object({
    student_id: uuid,
    code: z.string().trim().min(1),
    course_plan_id: z.string().trim().min(1, "Pick a plan").pipe(uuid),
    start_date: z.string().trim().min(1, "Start date is required").pipe(z.iso.date("Start date: enter a valid date")),
    days: z
      .array(z.coerce.number().int().min(1).max(7))
      .min(1, "Pick at least one class day")
      .transform((d) => [...new Set(d)].sort((a, b) => a - b)),
    type: z.enum(["paid", "free", "stipend"], "Pick the student type"),
    program_id: optionalId,
    free_reason: optionalText(300),
    has_programs: z.string().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.type === "paid" && v.has_programs === "1" && !v.program_id) {
      ctx.addIssue({ code: "custom", path: ["program_id"], message: "Pick a program for a paid student" });
    }
    if (v.type === "free" && !v.free_reason) {
      ctx.addIssue({ code: "custom", path: ["free_reason"], message: "Say why this student is free" });
    }
  });

export async function startIndividual(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase, profile } = await assertAdmin();
  const parsed = StartForm.safeParse({ ...formToObject(fd), days: fd.getAll("days").map(String) });
  if (!parsed.success) return fromZod(parsed.error);
  const v = parsed.data;

  const { data, error } = await supabase.rpc("start_individual", {
    p_student: v.student_id,
    p_course_plan: v.course_plan_id,
    p_start: v.start_date,
    p_type: v.type,
    p_program: v.program_id ?? null,
    p_free_reason: v.type === "free" ? (v.free_reason ?? null) : null,
    p_schedule: v.days,
  });
  if (error) {
    if (/program/i.test(error.message ?? "")) return fail(error.message.replace(/^ERROR:\s*/i, ""), { program_id: "Pick a program" });
    return fromDb(error);
  }
  const code = (data as { batch_code?: string } | null)?.batch_code;
  const made = await makeOnboardingDrafts({ supabase, userId: profile.id, isOwner: profile.is_owner }, v.student_id);
  revalidatePath(`/admin/students/${encodeURIComponent(v.code)}`);
  revalidatePath("/admin/batches");
  revalidatePath("/admin");
  revalidatePath("/admin/documents");
  return done(
    `Started in ${code ?? "a new individual batch"}. Its plan is a draft – review and publish it.${onboardingNote(made)}`,
    code ? { redirectTo: `/admin/batches/${encodeURIComponent(code)}/plan` } : {},
  );
}
