"use server";

/**
 * Roadmap JSON "Replace roadmap" (docs/22 §12.3) for a library roadmap (Plans) and a batch roadmap
 * (Batch → Plan). The JSON is checked here with the same rules as in the browser, then applied in one
 * database transaction (replace_library_roadmap / replace_batch_roadmap), which checks it once more.
 */
import { revalidatePath } from "next/cache";
import { assertAdmin } from "@/server/guard";
import { done, fail, fromDb, type ActionResult } from "@/server/result";
import { uuid } from "@/lib/validators";
import { parseRoadmapJson } from "@/lib/roadmap-json";
import { batchDays } from "@/server/queries/roadmap";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function checked(text: string, expect: { course_code: string; duration_days: number; max_day?: number }): ActionResult | { items: unknown[] } {
  if (text.length > 1_000_000) return fail("This JSON is too large.");
  const res = parseRoadmapJson(text, expect);
  if (!res.ok) return fail(`The JSON has ${plural(res.errors.length, "problem")}: ${res.errors.slice(0, 3).join("; ")}`);
  return { items: res.doc.items };
}

type Counts = { added: number; changed: number; removed: number; soft_deleted?: number; after_end?: number };
const summary = (c: Counts) => `${plural(c.added, "item")} added, ${c.changed} changed, ${c.removed} removed`;

export async function applyLibraryRoadmap(coursePlanId: string, text: string): Promise<ActionResult> {
  const { supabase } = await assertAdmin();
  if (!uuid.safeParse(coursePlanId).success) return fail("This plan was not found. Reload the page.");
  const { data: cp, error: cErr } = await supabase.from("course_plans").select("duration_days, courses(code)").eq("id", coursePlanId).maybeSingle();
  if (cErr) return fromDb(cErr);
  const plan = cp as unknown as { duration_days: number; courses: { code: string } | null } | null;
  if (!plan?.courses) return fail("This plan was not found. Reload the page.");
  const ok = checked(text, { course_code: plan.courses.code, duration_days: plan.duration_days });
  if (!ok || !("items" in ok)) return ok;

  const { data, error } = await supabase.rpc("replace_library_roadmap", { p_course_plan: coursePlanId, p_items: ok.items });
  if (error) return fromDb(error);
  revalidatePath("/admin/plans");
  revalidatePath("/p/[token]", "page");
  return done(`Roadmap replaced: ${summary(data as Counts)}. New batches copy it; running batches keep their own.`);
}

export async function applyBatchRoadmap(batchId: string, text: string): Promise<ActionResult> {
  const { supabase } = await assertAdmin();
  if (!uuid.safeParse(batchId).success) return fail("This batch was not found. Reload the page.");
  const { data: b, error: bErr } = await supabase
    .from("batches")
    .select("code, start_date, end_date, course_plans(duration_days, courses(code))")
    .eq("id", batchId)
    .maybeSingle();
  if (bErr) return fromDb(bErr);
  const batch = b as unknown as {
    code: string;
    start_date: string;
    end_date: string;
    course_plans: { duration_days: number; courses: { code: string } | null } | null;
  } | null;
  if (!batch?.course_plans?.courses) return fail("This batch was not found. Reload the page.");
  const ok = checked(text, {
    course_code: batch.course_plans.courses.code,
    duration_days: batch.course_plans.duration_days,
    max_day: batchDays(batch.start_date, batch.end_date),
  });
  if (!ok || !("items" in ok)) return ok;

  const { data, error } = await supabase.rpc("replace_batch_roadmap", { p_batch: batchId, p_items: ok.items });
  if (error) return fromDb(error);
  const c = data as Counts;
  revalidatePath("/admin/batches/[code]", "layout");
  revalidatePath("/plan/[token]", "page");
  const kept = !c.soft_deleted ? "" : c.soft_deleted === 1 ? " 1 removed item keeps its history." : ` ${c.soft_deleted} removed items keep their history.`;
  const late = c.after_end ? ` ${plural(c.after_end, "item falls", "items fall")} after the end date.` : "";
  return done(`Roadmap replaced: ${summary(c)}.${kept}${late} Publish a new version with a note.`);
}
