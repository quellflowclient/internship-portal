/**
 * Daily → Reports (docs/22 §3 "Admin side"): one row per student for the picked day –
 * submitted (by 11:59 pm IST), late (sent after that day; the timesheet stays editable, docs/22 §12.1) or missing. 10 rows per page.
 * A row with a report opens the report panel (?report=<id>); a missing one opens the Student 360.
 */
import { Chevron, End, List, ListRow, MainCell, Pager, Wide } from "@/components/list";
import { Card, ChipLink, Notice, Pill } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { filterHref, hrefWith, paging, PANEL_PARAMS, sp, type SearchParams } from "@/lib/url";
import { formatDateTime } from "@/lib/utils";
import type { Tone } from "@/lib/types";
import { addDays, DayPicker } from "./day-picker";

type Status = "submitted" | "late" | "missing";
const STATUS: Record<Status, { label: string; tone: Tone }> = {
  submitted: { label: "Submitted", tone: "ok" },
  late: { label: "Late", tone: "warn" },
  missing: { label: "Missing", tone: "bad" },
};

type Enrol = { id: string; status: string; student: { full_name: string; code: string } | null };
type Rep = { id: string; enrollment_id: string; submitted_at: string; hours: number | null; reviewed_at: string | null };

export async function ReportsView({
  batchId,
  path,
  query,
  day,
  today,
}: {
  batchId: string;
  path: string;
  query: SearchParams;
  day: string;
  today: string;
}) {
  const supabase = await createClient();
  const [enrolRes, batchRes] = await Promise.all([
    supabase.from("enrollments").select("id, status, student:students(full_name, code)").eq("batch_id", batchId),
    supabase.from("batches").select("schedule_days").eq("id", batchId).maybeSingle(),
  ]);
  const enrols = (enrolRes.data ?? []) as unknown as Enrol[];
  const ids = enrols.map((e) => e.id);
  const [repRes, classRes] = await Promise.all([
    ids.length
      ? supabase.from("daily_reports").select("id, enrollment_id, submitted_at, hours, reviewed_at").in("enrollment_id", ids).eq("report_date", day)
      : Promise.resolve({ data: [] }),
    supabase.rpc("is_working_day", { d: day, p_days: (batchRes.data as { schedule_days: unknown } | null)?.schedule_days ?? null }),
  ]);
  const reports = new Map(((repRes.data ?? []) as Rep[]).map((r) => [r.enrollment_id, r]));
  const classDay = classRes.data !== false;
  const dayEnd = Date.parse(`${addDays(day, 1)}T00:00:00+05:30`);

  const rows = enrols
    .filter((e) => e.status === "active" || reports.has(e.id))
    .map((e) => {
      const r = reports.get(e.id);
      const status: Status = !r ? "missing" : Date.parse(r.submitted_at) >= dayEnd ? "late" : "submitted";
      return { e, r, status };
    })
    .sort((a, b) => (a.e.student?.full_name ?? "").localeCompare(b.e.student?.full_name ?? ""));
  const count = (s: Status) => rows.filter((x) => x.status === s).length;

  const filter = sp(query, "st") as Status | undefined;
  const shown = filter && STATUS[filter] ? rows.filter((x) => x.status === filter) : rows;
  const pg = paging(query);
  const page = shown.slice(pg.from, pg.to + 1);
  const open = sp(query, "report");

  return (
    <>
      <DayPicker path={path} query={query} day={day} today={today} />
      {!classDay ? <Notice>Not a class day for this batch. Reports are optional and do not count as missing.</Notice> : null}
      {day === today ? <Notice>Today is not over yet. Reports are due by 11:59 pm.</Notice> : null}

      <Card>
        <div className="flex gap-2 overflow-x-auto border-b border-line px-4 py-3 [scrollbar-width:none]">
          <ChipLink href={filterHref(path, query, { st: null })} active={!filter}>
            All {rows.length}
          </ChipLink>
          {(Object.keys(STATUS) as Status[]).map((s) => (
            <ChipLink key={s} href={filterHref(path, query, { st: s })} active={filter === s}>
              {STATUS[s].label} {count(s)}
            </ChipLink>
          ))}
        </div>
        <List
          cols="minmax(0,2fr) 170px 70px 110px 20px"
          head={[["Student"], ["Sent at", "wide"], ["Hours", "wide"], ["Status", "wide-right"], ["", "wide"]]}
          empty={rows.length ? "No students with this status." : "No active students in this batch."}
        >
          {page.map(({ e, r, status }, i) => (
            <ListRow
              key={e.id}
              href={
                r ? hrefWith(path, query, { ...PANEL_PARAMS, report: r.id }) : `/admin/students/${encodeURIComponent(e.student?.code ?? "")}`
              }
              i={i}
              selected={!!r && open === r.id}
            >
              <MainCell
                avatar={e.student?.full_name ?? "Student"}
                title={e.student?.full_name ?? "Student"}
                sub={r?.reviewed_at ? `${e.student?.code ?? ""}, reviewed` : e.student?.code}
                narrow={r ? formatDateTime(r.submitted_at) : undefined}
              />
              <Wide className="text-sm text-fg-2">{r ? formatDateTime(r.submitted_at) : "—"}</Wide>
              <Wide className="text-sm">{r?.hours != null ? r.hours : "—"}</Wide>
              <End>
                <Pill tone={status === "missing" && !classDay ? "mute" : STATUS[status].tone} dot>
                  {status === "missing" && day === today ? "Not yet" : STATUS[status].label}
                </Pill>
              </End>
              <Chevron />
            </ListRow>
          ))}
        </List>
        <Pager path={path} params={query} total={shown.length} page={pg.page} show={pg.show} />
      </Card>
    </>
  );
}
