/** Daily → Reports → report panel (?report=<id>): the student's EOD report, read-only, plus the admin's feedback (docs/22 §3). */
import { ExternalLink } from "lucide-react";
import { Drawer } from "@/components/drawer";
import { ActionForm, FieldError, SubmitButton } from "@/components/toast";
import { ButtonLink, DL, EmptyState, Field, Pill, Textarea } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { safeHref } from "@/lib/plan";
import { formatDateTime, formatDay, formatDayShort } from "@/lib/utils";
import type { DailyReport, ReportProgress, Tone } from "@/lib/types";
import { reviewReport } from "@/server/actions/daily";

const FORM_ID = "f-review";

type ReportRow = DailyReport & {
  enrollment: { batch_id: string; student: { full_name: string; code: string } | null } | null;
};
type ItemRow = { plan_item_id: string | null; track_entry_id: string | null; project_task_id: string | null; progress: ReportProgress };

/** Tick vs plan date: ahead / on plan / late (docs/22 §1). */
export function tickLabel(reportDate: string, plannedDate: string | null | undefined): { label: string; tone: Tone } {
  if (!plannedDate) return { label: "Extra", tone: "vio" };
  if (reportDate < plannedDate) return { label: "Ahead", tone: "ok" };
  if (reportDate === plannedDate) return { label: "On plan", tone: "acc" };
  return { label: "Late", tone: "warn" };
}

export async function ReportPanel({ reportId, batchId, closeHref }: { reportId: string; batchId: string; closeHref: string }) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("daily_reports")
    .select(
      "id, enrollment_id, report_date, summary, hours, blockers, links, submitted_at, updated_at, reviewed_at, reviewed_by, feedback, enrollment:enrollments(batch_id, student:students(full_name, code))",
    )
    .eq("id", reportId)
    .maybeSingle();
  const r = data as unknown as ReportRow | null;

  if (!r || r.enrollment?.batch_id !== batchId) {
    return (
      <Drawer closeHref={closeHref} title="Daily report">
        <EmptyState
          title="This report is not available"
          action={
            <ButtonLink href={closeHref} scroll={false}>
              Back to the list
            </ButtonLink>
          }
        >
          The link is wrong, or the report belongs to another batch.
        </EmptyState>
      </Drawer>
    );
  }

  const { data: itemData } = await supabase
    .from("daily_report_items")
    .select("plan_item_id, track_entry_id, project_task_id, progress")
    .eq("report_id", r.id);
  const items = (itemData ?? []) as ItemRow[];
  const ids = (k: keyof Omit<ItemRow, "progress">) => items.map((i) => i[k]).filter((x): x is string => !!x);
  const [planRes, entryRes, taskRes, reviewerRes] = await Promise.all([
    ids("plan_item_id").length ? supabase.from("batch_plan_items").select("id, title, planned_date").in("id", ids("plan_item_id")) : Promise.resolve({ data: [] }),
    ids("track_entry_id").length
      ? supabase.from("track_entries").select("id, title, plan_item:batch_plan_items(planned_date)").in("id", ids("track_entry_id"))
      : Promise.resolve({ data: [] }),
    ids("project_task_id").length ? supabase.from("project_tasks").select("id, title").in("id", ids("project_task_id")) : Promise.resolve({ data: [] }),
    r.reviewed_by ? supabase.from("profiles").select("full_name, email").eq("id", r.reviewed_by).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const plans = new Map(((planRes.data ?? []) as { id: string; title: string; planned_date: string }[]).map((p) => [p.id, p]));
  const entries = new Map(
    ((entryRes.data ?? []) as unknown as { id: string; title: string; plan_item: { planned_date: string } | null }[]).map((p) => [p.id, p]),
  );
  const tasks = new Map(((taskRes.data ?? []) as { id: string; title: string }[]).map((p) => [p.id, p]));
  const reviewer = reviewerRes.data as { full_name: string | null; email: string } | null;

  const ticks = items.map((i, n) => {
    if (i.plan_item_id) {
      const p = plans.get(i.plan_item_id);
      return { key: `p${n}`, title: p?.title ?? "A removed plan item", progress: i.progress, tag: tickLabel(r.report_date, p?.planned_date) };
    }
    if (i.track_entry_id) {
      const e = entries.get(i.track_entry_id);
      return { key: `e${n}`, title: e?.title ?? "A removed entry", progress: i.progress, tag: tickLabel(r.report_date, e?.plan_item?.planned_date) };
    }
    const t = tasks.get(i.project_task_id ?? "");
    return { key: `t${n}`, title: t?.title ?? "A removed task", progress: i.progress, tag: { label: "Project task", tone: "info" as Tone } };
  });

  const links = Array.isArray(r.links) ? r.links : [];
  return (
    <Drawer
      closeHref={closeHref}
      title={r.enrollment?.student?.full_name ?? "Daily report"}
      sub={`Report for ${formatDay(r.report_date)}`}
      footer={
        <>
          <ButtonLink variant="ghost" href={closeHref} scroll={false}>
            Close
          </ButtonLink>
          <span className="flex-1 max-md:hidden" />
          <SubmitButton form={FORM_ID} pendingText="Saving…">
            {r.reviewed_at ? "Save feedback" : "Mark reviewed"}
          </SubmitButton>
        </>
      }
    >
      <DL
        items={[
          ["Sent", formatDateTime(r.submitted_at)],
          ...(r.updated_at && r.updated_at !== r.submitted_at ? ([["Last edit", formatDateTime(r.updated_at)]] as [string, string][]) : []),
          ["Hours", r.hours != null ? String(r.hours) : null],
          ["Reviewed", r.reviewed_at ? `${formatDateTime(r.reviewed_at)}${reviewer ? ` by ${reviewer.full_name || reviewer.email}` : ""}` : "Not yet"],
        ]}
      />

      <section className="flex flex-col gap-1.5">
        <h3 className="text-xs font-semibold text-fg-2">What they learned and did</h3>
        <p className="text-sm break-words whitespace-pre-line">{r.summary}</p>
      </section>

      <section className="flex flex-col gap-1.5">
        <h3 className="text-xs font-semibold text-fg-2">Ticked ({ticks.length})</h3>
        {ticks.length ? (
          <ul className="rounded-lg border border-line">
            {ticks.map((t) => (
              <li key={t.key} className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-sm last:border-b-0">
                <span className="min-w-0 flex-1 break-words">{t.title}</span>
                <Pill tone={t.tag.tone}>{t.tag.label}</Pill>
                <Pill tone={t.progress === "done" ? "ok" : "mute"}>{t.progress === "done" ? "Done" : "Partly"}</Pill>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-3">Nothing ticked.</p>
        )}
      </section>

      {links.length ? (
        <section className="flex flex-col gap-1.5">
          <h3 className="text-xs font-semibold text-fg-2">Links</h3>
          <ul className="flex flex-col gap-1">
            {links.map((l, i) => {
              const href = safeHref(l.url);
              return (
                <li key={i} className="text-sm break-all">
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-accent-ink">
                      {l.label || l.url}
                      <ExternalLink className="size-3.5 shrink-0" aria-hidden />
                    </a>
                  ) : (
                    l.url
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {r.blockers ? (
        <section className="flex flex-col gap-1.5">
          <h3 className="text-xs font-semibold text-fg-2">Blockers</h3>
          <p className="text-sm break-words whitespace-pre-line">{r.blockers}</p>
        </section>
      ) : null}

      <ActionForm action={reviewReport} closeHref={closeHref} id={FORM_ID} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={r.id} />
        <Field label="Feedback" htmlFor="rv-feedback" hint={`The student sees this on their Reports page. Sent ${formatDayShort(r.report_date)}.`}>
          <Textarea id="rv-feedback" name="feedback" rows={4} maxLength={2000} defaultValue={r.feedback ?? ""} />
          <FieldError name="feedback" />
        </Field>
      </ActionForm>
    </Drawer>
  );
}
