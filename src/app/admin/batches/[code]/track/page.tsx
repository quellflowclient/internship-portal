/**
 * Batch → Daily (docs/22 §2, §3; renamed from "Live track", same route).
 *   ?view=today (default): what students should do on ?day= (default today) – publish, edit, soft delete with Undo.
 *   ?view=reports: EOD reports of ?day= per student (submitted / late / missing) with a report panel (?report=).
 *   ?view=attendance: punches of ?day= per student (present / missing) and "Add or correct punch" (?punch=, docs/22 §12.2).
 *   ?view=log: every entry, newest first (the old Live track list). Attendance and results stay optional per entry.
 */
import { notFound } from "next/navigation";
import { Plus } from "lucide-react";
import { ButtonLink, Card, EmptyState, InfoTip, Pill, Segmented, Toolbar } from "@/components/ui";
import { Chevron, End, List, ListRow, MainCell, Pager, Wide } from "@/components/list";
import { createClient } from "@/lib/supabase/server";
import { PLAN_KIND } from "@/lib/labels";
import { hrefWith, PANEL_PARAMS, paging, sp, type SearchParams } from "@/lib/url";
import { formatDay, todayIST } from "@/lib/utils";
import { KindDot } from "@/components/plan";
import { batchPath, getBatch } from "@/server/queries/batch";
import { planLink, type EntryRow, type ItemStatus } from "./_parts/data";
import { SessionPanel } from "./_parts/session-panel";
import { TodayView } from "./_parts/today-view";
import { ReportsView } from "./_parts/reports-view";
import { ReportPanel } from "./_parts/report-panel";
import { PunchesView } from "./_parts/punches-view";
import { PunchPanel } from "./_parts/punch-panel";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return { title: `Daily ${decodeURIComponent(code)}` };
}

const VIEWS = [
  { view: "today", label: "Today" },
  { view: "reports", label: "Reports" },
  { view: "attendance", label: "Attendance" },
  { view: "log", label: "All entries" },
] as const;
type View = (typeof VIEWS)[number]["view"];

export default async function DailyPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SearchParams> }) {
  const [{ code: raw }, query] = await Promise.all([params, searchParams]);
  const data = await getBatch(decodeURIComponent(raw));
  if (!data) notFound();
  const b = data.batch;
  const path = batchPath(b.code, "track");
  const supabase = await createClient();
  const today = todayIST();

  const viewParam = sp(query, "view");
  const view: View = VIEWS.some((v) => v.view === viewParam) ? (viewParam as View) : "today";
  const dayParam = sp(query, "day");
  const day = dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam) && dayParam <= today ? dayParam : today;

  const open = sp(query, "open");
  const report = sp(query, "report");
  const punch = sp(query, "punch");
  const isNew = sp(query, "new") === "1";
  const logHref = hrefWith(path, query, { ...PANEL_PARAMS, new: 1 });
  const closeHref = hrefWith(path, query, PANEL_PARAMS);

  const statusRes = await supabase
    .from("v_plan_item_status")
    .select("id, planned_date, kind, title, status, delay_days, delivered_on")
    .eq("batch_id", b.id)
    .order("planned_date")
    .order("seq");
  const statuses = (statusRes.data ?? []) as ItemStatus[];

  return (
    <div className="flex flex-col gap-4 md:gap-5">
      <Toolbar>
        <div className="flex items-center gap-1">
          <Segmented
            label="Daily view"
            items={VIEWS.map((v) => ({
              href: hrefWith(path, query, { ...PANEL_PARAMS, view: v.view === "today" ? null : v.view, page: null, show: null }),
              label: v.label,
              active: v.view === view,
            }))}
          />
          <InfoTip text="What students were asked to do each day, their timesheets and attendance punches. Students see only published entries. The roadmap text never changes." />
        </div>
        <span className="flex-1" />
        <ButtonLink variant="secondary" href={logHref} scroll={false} className="max-md:w-full">
          <Plus aria-hidden />
          Log session
        </ButtonLink>
      </Toolbar>

      {view === "today" ? <TodayView batchId={b.id} path={path} query={query} day={day} today={today} statuses={statuses} /> : null}
      {view === "reports" ? <ReportsView batchId={b.id} path={path} query={query} day={day} today={today} /> : null}
      {view === "attendance" ? <PunchesView b={b} path={path} query={query} day={day} today={today} /> : null}
      {view === "log" ? <LogView batchId={b.id} path={path} query={query} statuses={statuses} logHref={logHref} open={open} /> : null}

      {isNew || open ? (
        <SessionPanel
          batchId={b.id}
          entryId={isNew ? undefined : open}
          itemId={isNew ? sp(query, "item") : undefined}
          statuses={statuses}
          closeHref={closeHref}
        />
      ) : null}
      {report && !isNew && !open ? <ReportPanel reportId={report} batchId={b.id} closeHref={closeHref} /> : null}
      {punch && view === "attendance" && !isNew && !open ? (
        <PunchPanel batchId={b.id} enrollmentId={punch} day={day} today={today} closeHref={closeHref} />
      ) : null}
    </div>
  );
}

async function LogView({
  batchId,
  path,
  query,
  statuses,
  logHref,
  open,
}: {
  batchId: string;
  path: string;
  query: SearchParams;
  statuses: ItemStatus[];
  logHref: string;
  open?: string;
}) {
  const supabase = await createClient();
  const pg = paging(query);
  const [list, fromPlan] = await Promise.all([
    supabase
      .from("track_entries")
      .select("id, plan_item_id, held_on, kind, title, published_at", { count: "exact" })
      .eq("batch_id", batchId)
      .is("deleted_at", null)
      .order("held_on", { ascending: false })
      .order("created_at", { ascending: false })
      .range(pg.from, pg.to),
    supabase
      .from("track_entries")
      .select("id", { count: "exact", head: true })
      .eq("batch_id", batchId)
      .is("deleted_at", null)
      .not("plan_item_id", "is", null),
  ]);
  const entries = (list.data ?? []) as EntryRow[];
  const total = list.count ?? 0;
  const planned = fromPlan.count ?? 0;
  const byItem = new Map(statuses.map((s) => [s.id, s]));

  const att = new Map<string, { present: number; marked: number }>();
  if (entries.length) {
    const { data: rows } = await supabase
      .from("attendance")
      .select("track_entry_id, mark")
      .in(
        "track_entry_id",
        entries.map((e) => e.id),
      );
    for (const r of (rows ?? []) as { track_entry_id: string; mark: string }[]) {
      const a = att.get(r.track_entry_id) ?? { present: 0, marked: 0 };
      a.marked += 1;
      if (r.mark === "present") a.present += 1;
      att.set(r.track_entry_id, a);
    }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <Pill>{total} logged</Pill>
        <Pill tone="acc">{planned} from plan</Pill>
        <Pill tone="vio">{total - planned} extra</Pill>
      </div>
      {total === 0 ? (
        <EmptyState
          title="Nothing logged yet"
          action={
            <ButtonLink href={logHref} scroll={false}>
              <Plus aria-hidden />
              Log session
            </ButtonLink>
          }
        >
          Publish instructions from Today, or log a past class here.
        </EmptyState>
      ) : (
        <>
          <List
            cols="110px minmax(0,2fr) 190px 90px 20px"
            head={[["Date", "wide"], ["What was given"], ["Plan link", "wide"], ["Present", "wide-right"], ["", "wide"]]}
          >
            {entries.map((e, i) => {
              const link = planLink(e, e.plan_item_id ? byItem.get(e.plan_item_id) : undefined);
              const a = att.get(e.id);
              return (
                <ListRow key={e.id} href={hrefWith(path, query, { ...PANEL_PARAMS, open: e.id })} i={i} selected={open === e.id}>
                  <Wide className="font-semibold">{formatDay(e.held_on)}</Wide>
                  <MainCell
                    icon={<KindDot kind={e.kind} />}
                    title={e.title}
                    sub={`${PLAN_KIND[e.kind].label}${e.published_at ? "" : ", draft"}`}
                    narrow={formatDay(e.held_on)}
                  />
                  <Wide>
                    <Pill tone={link.tone}>{link.label}</Pill>
                  </Wide>
                  <End>
                    {a ? (
                      <span className="text-sm font-semibold">
                        {a.present} / {a.marked}
                        <span className="sr-only"> present</span>
                      </span>
                    ) : (
                      <span className="text-sm text-fg-3">—</span>
                    )}
                  </End>
                  <Chevron />
                </ListRow>
              );
            })}
          </List>
          <Pager path={path} params={query} total={total} page={pg.page} show={pg.show} />
        </>
      )}
    </Card>
  );
}
