"use server";

/**
 * Plan library (docs/22 §10): how a course plan is used (runs batches or reference only), its public
 * summary and share link, and adding a tech stack. Items are edited with the template actions
 * (plan-templates.ts). Fees stay in Settings → Course plans.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertAdmin } from "@/server/guard";
import { done, fail, fromDb, fromZod, type ActionResult } from "@/server/result";
import { formToObject, optionalText, requiredText, uuid } from "@/lib/validators";

function refresh() {
  revalidatePath("/admin/plans");
  revalidatePath("/admin/batches");
  revalidatePath("/p/[token]", "page");
}

const useSchema = z.enum(["batches", "reference"], { message: "Pick how this plan is used" });

const planSchema = z.object({
  id: uuid,
  batch_use: useSchema,
  summary: optionalText(600),
  share_enabled: z.string().optional(),
  active: z.string().optional(),
});

export async function updateLibraryPlan(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertAdmin();
  const parsed = planSchema.safeParse(formToObject(fd));
  if (!parsed.success) return fromZod(parsed.error);
  const { id, batch_use, summary } = parsed.data;
  const { data, error } = await supabase
    .from("course_plans")
    .update({ batch_use, summary: summary ?? null, share_enabled: parsed.data.share_enabled === "on", active: parsed.data.active === "on" })
    .eq("id", id)
    .select("id");
  if (error) return fromDb(error);
  if (!data?.length) return fail("This plan was not found. Reload the page.");
  refresh();
  return done("Plan saved");
}

/** Makes a new share token for a library plan, so the old /p/<token> link stops working. */
export async function newPlanShareLink(planId: string): Promise<{ ok: true; token: string } | { ok: false; message: string }> {
  const { supabase } = await assertAdmin();
  const parsed = uuid.safeParse(planId);
  if (!parsed.success) return { ok: false, message: "This plan was not found. Reload the page." };
  const { data, error } = await supabase.rpc("new_plan_share_token", { p_plan: parsed.data });
  if (error || typeof data !== "string") {
    const r = fromDb(error);
    return { ok: false, message: error && r && !r.ok ? r.message : "Could not make a new link. Try again." };
  }
  refresh();
  return { ok: true, token: data };
}

const stackSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "Use 2 letters, for example CY"),
  name: requiredText(80, "Name"),
  batch_use: useSchema,
});

export async function addTechStack(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertAdmin();
  const parsed = stackSchema.safeParse(formToObject(fd));
  if (!parsed.success) return fromZod(parsed.error);
  const { code, name, batch_use } = parsed.data;
  const { error } = await supabase.rpc("add_tech_stack", { p_code: code, p_name: name, p_use: batch_use });
  if (error) {
    if (/already used/i.test(error.message ?? "")) return fail("Please fix the highlighted fields.", { code: `${code} is already used.` });
    return fromDb(error);
  }
  refresh();
  return done(`${name} added with 30, 60 and 90 day plans`, { redirectTo: `/admin/plans?stack=${code}` });
}
