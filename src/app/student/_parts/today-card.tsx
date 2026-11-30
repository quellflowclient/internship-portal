/**
 * Student → Home → Today (docs/22 §2, §3): today's published instructions and links, own open project tasks,
 * and the EOD report form. The form stays editable until 12:00 IST the next day (the database enforces it).
 * Never shows money or other students.
 */
import Link from "next/link";
import { ExternalLink, History } from "lucide-react";
import { KindDot } from "@/components/plan";
import { ActionForm, FieldError, SubmitButton } from "@/components/toast";
import { ButtonLink, Card, CardHeader, Field, FormGrid, Input, Notice, Pill, Select, Textarea } from "@/components/ui";
import { safeHref } from "@/lib/plan";
import { formatDateTime, formatDay, formatDayShort } from "@/lib/utils";
import { saveReport } from "@/server/actions/eod";
import type { MyToday, MyTodayEntry, MyTodayItem } from "./data";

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

const itemSub = (i: MyTodayItem) => `Plan: ${formatDayShort(i.date)}`;

export function TodayCard({
  t,
  enrollmentId,
  title,
  yesterdayHref,
}: {
  t: MyToday;
  enrollmentId: string;
  title: string;
  /** Set when yesterday's report is missing and still open (before 12:00). */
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
        title={isToday ? "Today" : `Report for ${formatDay(t.date)}`}
        info="What your trainer asked you to do, and your end-of-day report. Send the report every class day by 11:59 pm. You can edit it until 12:00 the next day."
        actions={
          <ButtonLink size="sm" variant="ghost" href="/student/reports">
            <History aria-hidden />
            My reports
          </ButtonLink>
        }
      />
      <div className="flex flex-col gap-4 p-4">
        {yesterdayHref ? (
          <Notice tone="warn">
            Yesterday&apos;s report is missing. You can still send it until 12:00.{" "}
            <Link href={yesterdayHref} className="font-semibold text-accent-ink">
              Send it now
            </Link>
          </Notice>
        ) : null}
        {!isToday ? (
          <Notice>
            You are editing an earlier report.{" "}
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
            <p className="text-sm text-fg-3">No instructions {isToday ? "yet today" : "for this day"}. Check the WhatsApp group or your plan.</p>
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

        <section className="flex flex-col gap-3 border-t border-line pt-4" aria-label="End-of-day report">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">End-of-day report</h3>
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
                hint="At least 20 characters. Add anything beyond the plan here too, marked extra."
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
                    <TickGroup title="Overdue plan items (counts as late)">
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
                  {r ? "Save changes" : "Send report"}
                </SubmitButton>
                <span className="text-xs text-fg-3">Editable until {formatDateTime(t.deadline)}</span>
              </div>
            </ActionForm>
          ) : r ? (
            <div className="flex flex-col gap-2 text-sm">
              <p className="break-words whitespace-pre-line">{r.summary}</p>
              <p className="text-xs text-fg-3">This report is closed. Reports can be edited until 12:00 the next day.</p>
            </div>
          ) : (
            <p className="text-sm text-fg-3">Reports open while your enrolment is active.</p>
          )}
        </section>
      </div>
    </Card>
  );
}
