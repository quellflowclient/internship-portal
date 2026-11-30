"use server";

/**
 * Student → Project (docs/22 §5, D6): a student moves their own task To do → Doing → Review.
 * RLS ("project_tasks: student update own status") and guard_project_tasks() allow only the status,
 * only on the student's own task and never to or from Done (an admin sets Done).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertStudent } from "@/server/guard";
import { done, fail, fromDb, type ActionResult } from "@/server/result";
import { formToObject, uuid } from "@/lib/validators";

const Input = z.object({
  id: uuid,
  status: z.enum(["todo", "doing", "review"]),
});

export async function setMyTaskStatus(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertStudent();
  const parsed = Input.safeParse(formToObject(fd));
  if (!parsed.success) return fail("Pick To do, Doing or Review.");
  const { data, error } = await supabase.from("project_tasks").update({ status: parsed.data.status }).eq("id", parsed.data.id).select("id").maybeSingle();
  if (error) {
    if (/Only an admin/i.test(error.message ?? "")) return fail("This task is done. Ask your mentor to reopen it.");
    return fromDb(error);
  }
  if (!data) return fail("This task is not assigned to you any more.");
  revalidatePath("/student/projects");
  return done(parsed.data.status === "review" ? "Sent for review" : "Task updated");
}
