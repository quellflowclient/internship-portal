/**
 * Daily → Today (docs/22 §2): the composer (plan items due on the day and overdue ones pre-ticked, instructions,
 * Publish / Save draft) and the day's entries (Publish / Unpublish, edit, soft delete with Undo).
 */
import { Eye, EyeOff, Pen, Trash2 } from "lucide-react";
import { KindDot } from "@/components/plan";
import { ActionButton, ActionForm, FieldError, SubmitButton } from "@/components/toast";
import { Button, Card, CardHeader, Checkbox, Field, IconLink, Input, Notice, Pill, Textarea } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { PLAN_KIND } from "@/lib/labels";
import { hrefWith, PANEL_PARAMS, type SearchParams } from "@/lib/url";
import { formatDay, formatDayShort } from "@/lib/utils";
import { publishDay, publishEntry, unpublishEntry } from "@/server/actions/daily";
import { deleteSession, restoreSession } from "@/server/actions/track";
import { planLink, type DayEntry, type ItemStatus } from "./data";
import { DayPicker } from "./day-picker";

const AHEAD = 5;

export async function TodayView({
  batchId,
  path,
  query,
  day,
  today,
  statuses,
}: {
  batchId: string;
  path: string;
  query: SearchParams;
  day: string;
  today: string;
  statuses: ItemStatus[];
}) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("track_entries")
    .select("id, plan_item_id, held_on, kind, title, instructions, link, published_at")
    .eq("batch_id", batchId)
    .eq("held_on", day)
    .is("deleted_at", null)
    .order("created_at");
  const entries = (data ?? []) as DayEntry[];
  const byItem = new Map(statuses.map((s) => [s.id, s]));

  const open = statuses.filter((s) => s.status === "planned" || s.status === "overdue");
  const due = open.filter((s) => s.planned_date <= day);
  const ahead = open.filter((s) => s.planned_date > day).slice(0, AHEAD);
  const isToday = day === today;
  const dayWord = isToday ? "today" : formatDay(day);

  return (
    <>
      <DayPicker path={path} query={query} day={day} today={today} />

      <Card>
        <CardHeader
          title={`What to do ${dayWord}`}
          info="Ticked plan items get one entry each, with the same instructions. Due and overdue items are ticked for you. Publish shows it on the students' Home right away."
        />
        <ActionForm action={publishDay} className="flex flex-col gap-4 p-4">
          <input type="hidden" name="batch_id" value={batchId} />
          <input type="hidden" name="held_on" value={day} />

          <fieldset className="flex min-w-0 flex-col gap-1">
            <legend className="mb-1 text-xs font-semibold text-fg-2">Plan items</legend>
            {due.length || ahead.length ? (
              <>
                {due.map((s) => (
                  <Checkbox
                    key={s.id}
                    name="item"
                    value={s.id}
                    defaultChecked
                    label={
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <KindDot kind={s.kind} />
                        <span className="break-words">{s.title}</span>
                        <span className="text-xs text-fg-3">{formatDayShort(s.planned_date)}</span>
                        {s.status === "overdue" && s.planned_date < day ? <Pill tone="warn">Overdue</Pill> : null}
                      </span>
                    }
                  />
                ))}
                {ahead.length ? <p className="mt-2 text-xs font-semibold text-fg-3">Next in the plan (tick to give it early)</p> : null}
                {ahead.map((s) => (
                  <Checkbox
                    key={s.id}
                    name="item"
                    value={s.id}
                    label={
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <KindDot kind={s.kind} />
                        <span className="break-words">{s.title}</span>
                        <span className="text-xs text-fg-3">{formatDayShort(s.planned_date)}</span>
                      </span>
                    }
                  />
                ))}
              </>
            ) : (
              <p className="text-sm text-fg-3">No open plan items. Add an extra below.</p>
            )}
            <FieldError name="items" />
          </fieldset>

          <Field label="Extra (not in the plan)" htmlFor="d-extra" hint="Optional. A title for work beyond the plan.">
            <Input id="d-extra" name="extra_title" maxLength={200} placeholder="Guest talk on APIs" />
            <FieldError name="extra_title" />
          </Field>

          <Field label="Instructions" htmlFor="d-instr" required hint="What students should do. Plain words, one step per line.">
            <Textarea id="d-instr" name="instructions" rows={5} maxLength={5000} aria-required />
            <FieldError name="instructions" />
          </Field>

          <Field label="Link" htmlFor="d-link" hint="Recording, Classroom post or repo.">
            <Input id="d-link" name="link" inputMode="url" placeholder="classroom.google.com/…" />
            <FieldError name="link" />
          </Field>

          <div className="flex flex-wrap gap-2 max-md:[&>*]:flex-[1_1_auto]">
            <SubmitButton pendingText="Saving…">Publish</SubmitButton>
            <Button type="submit" name="mode" value="draft" variant="secondary">
              Save draft
            </Button>
          </div>
        </ActionForm>
      </Card>

      <Card>
        <CardHeader title={`Given ${dayWord}`} info="Edit any entry all day. Delete is a soft delete; Undo brings it back." />
        {entries.length ? (
          <ul>
            {entries.map((e) => {
              const link = planLink(e, e.plan_item_id ? byItem.get(e.plan_item_id) : undefined);
              return (
                <li key={e.id} className="flex flex-col gap-2 border-t border-line px-4 py-3 first:border-t-0">
                  <div className="flex items-start gap-2">
                    <span className="mt-1.5">
                      <KindDot kind={e.kind} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <b className="block text-sm font-semibold break-words">{e.title}</b>
                      <span className="mt-1 flex flex-wrap gap-1.5">
                        <Pill tone={link.tone}>{link.label}</Pill>
                        <Pill>{PLAN_KIND[e.kind].label}</Pill>
                        {e.published_at ? (
                          <Pill tone="ok" dot>
                            Published
                          </Pill>
                        ) : (
                          <Pill tone="warn" dot>
                            Draft
                          </Pill>
                        )}
                      </span>
                    </div>
                    <IconLink href={hrefWith(path, query, { ...PANEL_PARAMS, open: e.id })} label={`Edit ${e.title}`} scroll={false}>
                      <Pen aria-hidden />
                    </IconLink>
                  </div>
                  {e.instructions ? <p className="line-clamp-3 text-sm whitespace-pre-line text-fg-2">{e.instructions}</p> : null}
                  <div className="flex flex-wrap gap-2">
                    {e.published_at ? (
                      <ActionButton action={unpublishEntry.bind(null, e.id)} undo={publishEntry} variant="ghost">
                        <EyeOff aria-hidden />
                        Unpublish
                      </ActionButton>
                    ) : (
                      <ActionButton action={publishEntry.bind(null, e.id)} undo={unpublishEntry} variant="secondary">
                        <Eye aria-hidden />
                        Publish
                      </ActionButton>
                    )}
                    <ActionButton action={deleteSession.bind(null, e.id)} undo={restoreSession} variant="danger">
                      <Trash2 aria-hidden />
                      Delete
                    </ActionButton>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="p-4">
            <Notice>Nothing given {dayWord} yet. Write the instructions above and publish.</Notice>
          </div>
        )}
      </Card>
    </>
  );
}
