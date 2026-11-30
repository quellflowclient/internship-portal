import Link from "next/link";
import { BookOpen } from "lucide-react";
import { InfoTip } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

/**
 * Batch → Plan header line (docs/22 §10): which library plan version this batch copied and how many
 * items differ from it now (batch_plan_changes). Batch edits never change the library plan.
 */
export async function LibrarySource({
  batchId,
  planId,
  coursePlan,
}: {
  batchId: string;
  planId: string;
  coursePlan: { id: string; duration_days: number; courses: { code: string; name: string } };
}) {
  const supabase = await createClient();
  const [srcRes, changesRes] = await Promise.all([
    supabase.from("batch_plans").select("plan_templates(version)").eq("id", planId).maybeSingle(),
    supabase.rpc("batch_plan_changes", { p_batch: batchId }),
  ]);
  const version = (srcRes.data as { plan_templates: { version: number } | null } | null)?.plan_templates?.version;
  const changes = typeof changesRes.data === "number" ? changesRes.data : null;
  const href = `/admin/plans?open=${coursePlan.id}`;

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line bg-surface px-3.5 py-2 text-sm">
      <BookOpen className="size-4 shrink-0 text-fg-3" aria-hidden />
      {version ? (
        <>
          <span className="font-semibold">
            From {coursePlan.courses.code} {coursePlan.duration_days} days, v{version}
          </span>
          {changes !== null ? (
            <span className={changes ? "text-warn" : "text-fg-3"}>
              {changes === 0 ? "No changes from the library" : `${changes} ${changes === 1 ? "change" : "changes"} from the library`}
            </span>
          ) : null}
        </>
      ) : (
        <span className="text-fg-2">Not copied from the library</span>
      )}
      <InfoTip text="Edits here change this batch only. The library plan in Plans stays the same. A change is an item whose title, kind or date differs, or one added or removed." />
      <Link href={href} className="ml-auto inline-flex min-h-11 items-center text-xs font-semibold text-accent-ink no-underline md:min-h-0">
        Open in Plans
      </Link>
    </div>
  );
}
