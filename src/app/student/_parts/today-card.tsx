/**
 * Student → Home → Today (docs/22 §2, §3, §12): the attendance punch (inside the batch window), today's published
 * instructions and links, own open project tasks, and the timesheet form. The timesheet is always editable,
 * unless the batch sets a last date (the database enforces it). Never shows money or other students.
 */
import Link from "next/link";
import { CircleCheck, Clock, ExternalLink, Fingerprint, History } from "lucide-react";
import { KindDot } from "@/components/plan";
import { ActionButton, ActionForm, FieldError, SubmitButton } from "@/components/toast";
import { ButtonLink, Card, CardHeader, Field, FormGrid, Input, Notice, Pill, Select, Textarea } from "@/components/ui";
import { safeHref } from "@/lib/plan";
import { formatDate, formatDateTime, formatDay, formatDayShort } from "@/lib/utils";
import { saveReport } from "@/server/actions/eod";
import { punchAttendance } from "@/server/actions/attendance";
import type { MyPunch, MyToday, MyTodayEntry, MyTodayItem } from "./data";

const TASK_STATUS: Record<string, string> = { todo: "To do", doing: "Doing", review: "In review", done: "Done" };

/** Entries that share the same instructions are shown as one block. */
function groupEntries(entries: MyTodayEntry[]) {
  const groups: { instructions: string | null; entries: MyTodayEntry[] }[] = [];
  for (const e of entries) {
    const g = groups.find((x) => x.instructions === e.instructions);
    if (g) g.entries.push(e);
    else groups.push({ instructions: e.instructions, entries: [e] });
  }
  return groups;
}

function LinkOut({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold break-all text-accent-ink md:min-h-0">
      {children}
      <ExternalLink className="size-3.5 shrink-0" aria-hidden />
    </a>
  );
}

function TickRow({ name, label, sub, value }: { name: string; label: React.ReactNode; sub?: React.ReactNode; value: string }) {
  return (
    <li className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium break-words">{label}</span>
        {sub ? <span className="block text-xs text-fg-3">{sub}</span> : null}
      </span>
      <Select name={name} defaultValue={value} aria-label={`Progress on ${typeof label === "string" ? label : "this item"}`} className="w-[7.5rem] shrink-0">
        <option value="">Not today</option>
        <option value="done">Done</option>
        <option value="partial">Partly</option>
      </Select>
    </li>
  );
}

function TickGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h4 className="text-xs font-semibold text-fg-2">{title}</h4>
      <ul className="rounded-lg border border-line">{children}</ul>
    </div>
  );
}

const itemSub = (i: MyTodayItem) => `Roadmap: ${formatDayShort(i.date)}`;

/** "09:42" in IST */
const timeIST = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(new Date(iso));

/** Attendance punch (docs/22 §12.2): a big button inside the window, the time once punched, else when it opens. */
function PunchBlock({ p, enrollmentId }: { p: MyPunch; enrollmentId: string }) {
  if (p.mode !== "punch") return null;
  const slot = `${p.window.start}–${p.window.end}`;
  if (p.punched_at) {
    return (
      <div className="flex items-center gap-3 rounded-[10px] bg-ok-soft px-3.5 py-3 text-sm">
        <CircleCheck className="size-5 shrink-0 text-ok" aria-hidden />
        <b className="font-semibold">Punched at {timeIST(p.punched_at)}</b>
      </div>
    );
  }
  if (p.can_punch) {
    return (
      <ActionButton action={punchAttendance.bind(null, enrollmentId)} variant="primary" className="h-14 w-full text-md md:h-12">
        <Fingerprint aria-hidden />
        Punch attendance
      </ActionButton>
    );
  }
  if (!p.class_day) return null;
  return (
    <div className="flex items-center gap-3 rounded-[10px] border border-line bg-surface-2 px-3.5 py-3 text-sm text-fg-2">
      <Clock className="size-5 shrink-0 text-fg-3" aria-hidden />
      <span>Opens {slot} IST</span>
    </div>
  );
}

export function TodayCard({
  t,
  enrollmentId,
  title,
  yesterdayHref,
}: {
  t: MyToday;
  enrollmentId: string;
  title: string;
  /** Set when yesterday's timesheet is missing on a class day. */
  yesterdayHref?: string | null;
}) {
  const isToday = t.date === t.today;
  const r = t.report;
  const tick = new Map<string, string>();
  for (const i of r?.items ?? []) {
    const key = i.plan_item_id ? `p_${i.plan_item_id}` : i.track_entry_id ? `e_${i.track_entry_id}` : `t_${i.project_task_id}`;
    tick.set(key, i.progress);
  }
  const val = (key: string) => tick.get(key) ?? "";
  const groups = groupEntries(t.entries);
  const hasTicks = t.entries.length + t.overdue.length + t.next.length + t.tasks.length > 0;
  const links = (r?.links ?? []).map((l) => l.url).join("\n");
  const formId = `eod-${enrollmentId}`;

  return (
    <Card aria-label={`${isToday ? "Today" : formatDay(t.date)}, ${title}`}>
      <CardHeader
        title={isToday ? "Today" : `Timesheet for ${formatDay(t.date)}`}
        info="Punch your attendance in the morning window. Read what your trainer asked you to do, and fill your timesheet every class day. You can edit it any time."
        actions={
          <ButtonLink size="sm" variant="ghost" href="/student/reports">
            <History aria-hidden />
            Timesheet
          </ButtonLink>
        }
      />
      <div className="flex flex-col gap-4 p-4">
        {isToday && t.punch ? <PunchBlock p={t.punch} enrollmentId={enrollmentId} /> : null}
        {yesterdayHref ? (
          <Notice tone="warn">
            Yesterday&apos;s timesheet is missing.{" "}
            <Link href={yesterdayHref} className="font-semibold text-accent-ink">
              Send it now
            </Link>
          </Notice>
        ) : null}
        {!isToday ? (
          <Notice>
            You are editing an earlier day.{" "}
            <Link href="/student" className="font-semibold text-accent-ink">
              Back to today
            </Link>
          </Notice>
        ) : null}

        <section className="flex flex-col gap-3" aria-label="Instructions">
          {groups.length ? (
            groups.map((g, gi) => (
              <div key={gi} className="flex flex-col gap-2 rounded-[10px] border border-accent bg-accent-soft px-3.5 py-3">
                <ul className="flex flex-col gap-1">
                  {g.entries.map((e) => (
                    <li key={e.id} className="flex items-center gap-2">
                      <KindDot kind={e.kind} />
                      <b className="min-w-0 text-sm font-semibold break-words">{e.title}</b>
                      {!e.plan_item_id ? <Pill tone="vio">Extra</Pill> : null}
                    </li>
                  ))}
                </ul>
                {g.instructions ? <p className="text-sm break-words whitespace-pre-line">{g.instructions}</p> : null}
                {g.entries.map((e) => {
                  const href = safeHref(e.link);
                  return href ? (
                    <LinkOut key={e.id} href={href}>
                      {g.entries.length > 1 ? `Link: ${e.title}` : "Open link"}
                    </LinkOut>
                  ) : null;
                })}
              </div>
            ))
          ) : (
            <p className="text-sm text-fg-3">No instructions {isToday ? "yet today" : "for this day"}. Check the WhatsApp group or your roadmap.</p>
          )}
        </section>

        {t.tasks.length ? (
          <section className="flex flex-col gap-1.5" aria-label="Your project tasks">
            <h3 className="text-xs font-semibold text-fg-2">Your project tasks</h3>
            <ul className="rounded-lg border border-line">
              {t.tasks.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-sm last:border-b-0">
                  <span className="min-w-0 flex-1 break-words">
                    <b className="font-semibold">{x.title}</b>
                    <small className="block text-xs text-fg-3">
                      {x.project}
                      {x.due_on ? `, due ${formatDayShort(x.due_on)}` : ""}
                    </small>
                  </span>
                  <Pill tone={x.due_on && x.due_on <= t.today ? "warn" : "mute"}>{TASK_STATUS[x.status] ?? x.status}</Pill>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="flex flex-col gap-3 border-t border-line pt-4" aria-label="Timesheet">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">Timesheet</h3>
            {r ? <Pill tone="ok">Sent {formatDateTime(r.updated_at)}</Pill> : <Pill tone="warn">Not sent yet</Pill>}
            {r?.reviewed_at ? <Pill tone="acc">Reviewed</Pill> : null}
          </div>
          {r?.feedback ? (
            <Notice tone="success">
              <b>Feedback:</b> {r.feedback}
            </Notice>
          ) : null}

          {t.editable ? (
            <ActionForm action={saveReport} id={formId} className="flex flex-col gap-4">
              <input type="hidden" name="enrollment_id" value={enrollmentId} />
              <input type="hidden" name="report_date" value={t.date} />
              <Field
                label={isToday ? "What did you learn and do today?" : "What did you learn and do that day?"}
                htmlFor={`${formId}-summary`}
                required
                hint="At least 20 characters. Add anything beyond the roadmap here too, marked extra."
              >
                <Textarea id={`${formId}-summary`} name="summary" rows={5} minLength={20} maxLength={2000} defaultValue={r?.summary ?? ""} aria-required />
                <FieldError name="summary" />
              </Field>

              {hasTicks ? (
                <div className="flex flex-col gap-3">
                  {t.entries.length ? (
                    <TickGroup title="Today's work">
                      {t.entries.map((e) => (
                        <TickRow key={e.id} name={`tick_e_${e.id}`} label={e.title} value={val(`e_${e.id}`)} />
                      ))}
                    </TickGroup>
                  ) : null}
                  {t.overdue.length ? (
                    <TickGroup title="Overdue roadmap items (counts as late)">
                      {t.overdue.map((i) => (
                        <TickRow key={i.id} name={`tick_p_${i.id}`} label={i.title} sub={itemSub(i)} value={val(`p_${i.id}`)} />
                      ))}
                    </TickGroup>
                  ) : null}
                  {t.next.length ? (
                    <TickGroup title="Coming up (counts as ahead)">
                      {t.next.map((i) => (
                        <TickRow key={i.id} name={`tick_p_${i.id}`} label={i.title} sub={itemSub(i)} value={val(`p_${i.id}`)} />
                      ))}
                    </TickGroup>
                  ) : null}
                  {t.tasks.length ? (
                    <TickGroup title="Project tasks">
                      {t.tasks.map((x) => (
                        <TickRow key={x.id} name={`tick_t_${x.id}`} label={x.title} sub={x.project} value={val(`t_${x.id}`)} />
                      ))}
                    </TickGroup>
                  ) : null}
                </div>
              ) : null}

              <FormGrid>
                <Field label="Hours" htmlFor={`${formId}-hours`} hint="0 to 16, in half hours.">
                  <Input
                    id={`${formId}-hours`}
                    name="hours"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={16}
                    step={0.5}
                    defaultValue={r?.hours ?? ""}
                    className="md:w-32"
                  />
                  <FieldError name="hours" />
                </Field>
                <Field label="Links" htmlFor={`${formId}-links`} hint="GitHub or other work. One per line, up to 10.">
                  <Textarea id={`${formId}-links`} name="links" rows={2} defaultValue={links} spellCheck={false} placeholder="github.com/you/repo" />
                  <FieldError name="links" />
                </Field>
              </FormGrid>

              <Field label="Blockers" htmlFor={`${formId}-blockers`} hint="Anything stopping you. Your trainer reads this.">
                <Textarea id={`${formId}-blockers`} name="blockers" rows={2} maxLength={1000} defaultValue={r?.blockers ?? ""} />
                <FieldError name="blockers" />
              </Field>

              <div className="flex flex-wrap items-center gap-3">
                <SubmitButton pendingText="Sending…" className="max-md:w-full">
                  {r ? "Save changes" : "Save timesheet"}
                </SubmitButton>
                {t.timesheet_open_until ? <span className="text-xs text-fg-3">Editable until {formatDate(t.timesheet_open_until)}</span> : null}
              </div>
            </ActionForm>
          ) : r ? (
            <div className="flex flex-col gap-2 text-sm">
              <p className="break-words whitespace-pre-line">{r.summary}</p>
              <p className="text-xs text-fg-3">
                {t.timesheet_open_until ? `The timesheet closed on ${formatDate(t.timesheet_open_until)}.` : "The timesheet is read-only now."}
              </p>
            </div>
          ) : (
            <p className="text-sm text-fg-3">
              {t.timesheet_open_until && t.today > t.timesheet_open_until
                ? `The timesheet closed on ${formatDate(t.timesheet_open_until)}.`
                : "The timesheet opens while your enrolment is active."}
            </p>
          )}
        </section>
      </div>
    </Card>
  );
}
