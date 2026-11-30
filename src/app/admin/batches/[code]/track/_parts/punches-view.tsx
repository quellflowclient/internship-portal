/**
 * Daily → Attendance (docs/22 §12.2): one row per student for the picked day – present (punched, with the time)
 * or missing. 10 rows per page. A row opens "Add or correct punch" (?punch=<enrollment id>), which needs a reason.
 */
import { Plus } from "lucide-react";
import { Chevron, End, List, ListRow, MainCell, Pager, Wide } from "@/components/list";
import { ButtonLink, Card, ChipLink, Notice, Pill } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { filterHref, hrefWith, paging, PANEL_PARAMS, sp, type SearchParams } from "@/lib/url";
import type { AttendanceMode, BatchFull, Tone } from "@/lib/types";
import { DayPicker } from "./day-picker";

type Status = "present" | "missing";
const STATUS: Record<Status, { label: string; tone: Tone }> = {
  present: { label: "Present", tone: "ok" },
  missing: { label: "Missing", tone: "bad" },
};

type Enrol = { id: string; status: string; start_date: string; end_date: string; student: { full_name: string; code: string } | null };
type Punch = { enrollment_id: string; punched_at: string; source: "student" | "admin"; reason: string | null };

/** "09:42" in IST */
export const timeIST = (iso: string | Date) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(
    typeof iso === "string" ? new Date(iso) : iso,
  );

const MODE_NOTE: Record<Exclude<AttendanceMode, "punch">, string> = {
  session: "This batch takes attendance per live session, so punches do not count. Change it in Overview → Rules.",
  off: "Attendance is off for this batch, so punches do not count. Change it in Overview → Rules.",
};

export async function PunchesView({ b, path, query, day, today }: { b: BatchFull; path: string; query: SearchParams; day: string; today: string }) {
  const supabase = await createClient();
  const mode = (b.attendance_mode ?? "punch") as AttendanceMode;
  const [enrolRes, classRes] = await Promise.all([
    supabase.from("enrollments").select("id, status, start_date, end_date, student:students(full_name, code)").eq("batch_id", b.id),
    supabase.rpc("is_working_day", { d: day, p_days: b.schedule_days ?? null }),
  ]);
  const enrols = (enrolRes.data ?? []) as unknown as Enrol[];
  const ids = enrols.map((e) => e.id);
  const { data: punchData } = ids.length
    ? await supabase.from("attendance_punches").select("enrollment_id, punched_at, source, reason").in("enrollment_id", ids).eq("day", day)
    : { data: [] };
  const punches = new Map(((punchData ?? []) as Punch[]).map((p) => [p.enrollment_id, p]));
  const classDay = classRes.data !== false;
  const end = (b.punch_end ?? "11:00").slice(0, 5);
  const windowOpen = day === today && timeIST(new Date()) < end;

  const rows = enrols
    .filter((e) => punches.has(e.id) || (e.status === "active" && e.start_date <= day && e.end_date >= day))
    .map((e) => ({ e, p: punches.get(e.id), status: (punches.has(e.id) ? "present" : "missing") as Status }))
    .sort((a, c) => (a.e.student?.full_name ?? "").localeCompare(c.e.student?.full_name ?? ""));
  const count = (s: Status) => rows.filter((x) => x.status === s).length;

  const filter = sp(query, "st") as Status | undefined;
  const shown = filter && STATUS[filter] ? rows.filter((x) => x.status === filter) : rows;
  const pg = paging(query);
  const page = shown.slice(pg.from, pg.to + 1);
  const open = sp(query, "punch");

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <DayPicker path={path} query={query} day={day} today={today} />
        <span className="flex-1" />
        <ButtonLink variant="secondary" href={hrefWith(path, query, { ...PANEL_PARAMS, punch: "new" })} scroll={false} className="max-md:w-full">
          <Plus aria-hidden />
          Add or correct punch
        </ButtonLink>
      </div>
      {mode !== "punch" ? <Notice tone="warn">{MODE_NOTE[mode]}</Notice> : null}
      {!classDay ? <Notice>Not a class day for this batch. Missing punches do not count.</Notice> : null}
      {windowOpen && classDay ? <Notice>The punch window is open until {end} IST. Missing ones may still punch.</Notice> : null}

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
          cols="minmax(0,2fr) 110px minmax(0,1.4fr) 110px 20px"
          head={[["Student"], ["Punched at", "wide"], ["Note", "wide"], ["Status", "wide-right"], ["", "wide"]]}
          empty={rows.length ? "No students with this status." : "No active students on this day."}
        >
          {page.map(({ e, p, status }, i) => (
            <ListRow key={e.id} href={hrefWith(path, query, { ...PANEL_PARAMS, punch: e.id })} i={i} selected={open === e.id}>
              <MainCell
                avatar={e.student?.full_name ?? "Student"}
                title={e.student?.full_name ?? "Student"}
                sub={e.student?.code}
                narrow={p ? `${timeIST(p.punched_at)}${p.source === "admin" ? ", by admin" : ""}` : undefined}
              />
              <Wide className="text-sm">{p ? timeIST(p.punched_at) : "—"}</Wide>
              <Wide className="text-sm text-fg-2">{p?.source === "admin" ? `By admin: ${p.reason ?? ""}` : p ? "Student punch" : "—"}</Wide>
              <End>
                <Pill tone={status === "missing" && (!classDay || windowOpen) ? "mute" : STATUS[status].tone} dot>
                  {status === "missing" && windowOpen ? "Not yet" : STATUS[status].label}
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
