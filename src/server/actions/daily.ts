"use server";

/**
 * Batch → Daily (docs/22 §2, §3 "Admin side"). Daily instructions are track_entries rows:
 * one row per ticked plan item (or one "extra" row), all with the same instructions.
 * published_at null = draft (students cannot see it). Delete / restore stay in ./track.ts (soft delete + Undo).
 * EOD reports: an admin adds feedback only; the database refuses anything else (guard_daily_reports).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertAdmin } from "@/server/guard";
import { done, fail, fromDb, fromZod, type ActionResult } from "@/server/result";
import { formToObject, optionalText, optionalUrl, uuid } from "@/lib/validators";
import { todayIST } from "@/lib/utils";
import type { PlanKind } from "@/lib/types";

function refresh() {
  revalidatePath("/admin/batches/[code]", "layout");
  revalidatePath("/admin/students/[code]", "page");
  revalidatePath("/student", "layout");
}

const DaySchema = z.object({
  batch_id: uuid,
  held_on: z
    .string()
    .trim()
    .pipe(z.iso.date("Pick the day"))
    .refine((d) => d <= todayIST(), "The day cannot be in the future"),
  instructions: z.string().trim().min(1, "Write what students should do").max(5000, "Instructions are too long"),
  extra_title: optionalText(200),
  link: optionalUrl,
  mode: z.enum(["publish", "draft"]).catch("publish"),
});

/** Today composer: ticked plan items (+ an optional extra) → one entry each, published or draft. */
export async function publishDay(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertAdmin();
  const parsed = DaySchema.safeParse(formToObject(fd));
  if (!parsed.success) return fromZod(parsed.error);
  const v = parsed.data;

  const ticked = [...new Set(fd.getAll("item").map(String))].filter((x) => uuid.safeParse(x).success);
  if (!ticked.length && !v.extra_title) {
    return fail("Please fix the highlighted fields.", { items: "Tick a plan item, or give an extra a title" });
  }

  let items: { id: string; title: string; kind: PlanKind }[] = [];
  if (ticked.length) {
    const { data, error } = await supabase
      .from("batch_plan_items")
      .select("id, title, kind, plan:batch_plans!inner(batch_id)")
      .in("id", ticked)
      .eq("plan.batch_id", v.batch_id)
      .is("deleted_at", null);
    if (error) return fromDb(error);
    items = (data ?? []) as unknown as typeof items;
    if (items.length !== ticked.length) return fail("Some plan items changed. Reload the page and try again.");
  }

  const publishedAt = v.mode === "publish" ? new Date().toISOString() : null;
  const base = { batch_id: v.batch_id, held_on: v.held_on, instructions: v.instructions, link: v.link ?? null, published_at: publishedAt };
  const rows = [
    ...items.map((i) => ({ ...base, plan_item_id: i.id, kind: i.kind, title: i.title })),
    ...(v.extra_title ? [{ ...base, plan_item_id: null, kind: "session" as PlanKind, title: v.extra_title }] : []),
  ];
  const { error } = await supabase.from("track_entries").insert(rows);
  if (error) return fromDb(error);

  refresh();
  const n = rows.length;
  const what = `${n} ${n === 1 ? "entry" : "entries"}`;
  return done(publishedAt ? `Published ${what}. Students see it now.` : `Saved ${what} as draft`);
}

async function setPublished(id: string, on: boolean): Promise<ActionResult> {
  const { supabase } = await assertAdmin();
  if (!uuid.safeParse(id).success) return fail("Unknown entry.");
  const { data, error } = await supabase
    .from("track_entries")
    .update({ published_at: on ? new Date().toISOString() : null })
    .eq("id", id)
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();
  if (error) return fromDb(error);
  if (!data) return fail("This entry was deleted.");
  refresh();
  return on ? done("Published. Students see it now.", { undoId: id }) : done("Unpublished. Students no longer see it.", { undoId: id });
}

export async function publishEntry(id: string): Promise<ActionResult> {
  return setPublished(id, true);
}
export async function unpublishEntry(id: string): Promise<ActionResult> {
  return setPublished(id, false);
}

const ReviewSchema = z.object({ id: uuid, feedback: optionalText(2000) });

/** Report panel: save feedback and mark the report reviewed. */
export async function reviewReport(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertAdmin();
  const parsed = ReviewSchema.safeParse(formToObject(fd));
  if (!parsed.success) return fromZod(parsed.error);
  const v = parsed.data;
  const { data, error } = await supabase
    .from("daily_reports")
    .update({ feedback: v.feedback ?? null, reviewed_at: new Date().toISOString() })
    .eq("id", v.id)
    .select("id")
    .maybeSingle();
  if (error) return fromDb(error);
  if (!data) return fail("This report is no longer available.");
  refresh();
  return done(v.feedback ? "Feedback saved" : "Marked reviewed");
}
