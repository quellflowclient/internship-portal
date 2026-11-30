import "server-only";

/**
 * Current roadmaps in the hand-off shape (docs/21 §2, docs/22 §12.3), for "Export JSON" and the
 * "Replace roadmap" diff. seq = position in roadmap order, which is how replace_*_roadmap() matches items.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CurrentItem } from "@/lib/roadmap-json";
import type { PlanKind, PlanResource } from "@/lib/types";

export interface CurrentRoadmap {
  course_code: string;
  duration_days: number;
  items: CurrentItem[];
}

type TplItem = {
  seq: number;
  week: number;
  day_offset: number;
  kind: PlanKind;
  title: string;
  description: string | null;
  duration_min: number | null;
  resources: PlanResource[] | null;
};

/** The active library template of a course plan. Null when the course plan does not exist. */
export async function getLibraryRoadmap(supabase: SupabaseClient, coursePlanId: string): Promise<CurrentRoadmap | null> {
  const { data: cp } = await supabase.from("course_plans").select("duration_days, courses(code)").eq("id", coursePlanId).maybeSingle();
  const plan = cp as unknown as { duration_days: number; courses: { code: string } | null } | null;
  if (!plan?.courses) return null;
  const { data: tpl } = await supabase.from("plan_templates").select("id").eq("course_plan_id", coursePlanId).eq("active", true).maybeSingle();
  const tplId = (tpl as { id: string } | null)?.id;
  const rows = tplId
    ? (((
        await supabase
          .from("plan_template_items")
          .select("seq, week, day_offset, kind, title, description, duration_min, resources")
          .eq("template_id", tplId)
          .order("day_offset")
          .order("seq")
      ).data ?? []) as TplItem[])
    : [];
  return {
    course_code: plan.courses.code,
    duration_days: plan.duration_days,
    items: rows.map((r, i) => ({
      seq: i + 1,
      week: r.week,
      day: r.day_offset,
      kind: r.kind,
      title: r.title,
      description: r.description,
      duration_min: r.duration_min,
      resources: r.resources ?? [],
    })),
  };
}

/** The batch roadmap (live items), with has_history / moves per item. Admin only (get_batch_roadmap). */
export async function getBatchRoadmap(supabase: SupabaseClient, batchId: string): Promise<CurrentRoadmap | null> {
  const { data, error } = await supabase.rpc("get_batch_roadmap", { p_batch: batchId });
  if (error || !data) return null;
  const r = data as CurrentRoadmap;
  return { ...r, items: (r.items ?? []).map((it) => ({ ...it, resources: it.resources ?? [] })) };
}
