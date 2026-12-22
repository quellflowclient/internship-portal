/**
 * Batch → Overview → Rules (docs/22 §12.2): how attendance is taken, the punch window, how long the timesheet
 * stays editable, and the batch minimums for the certificate. Edited only here (pen → ?panel=rules).
 */
import type { ReactNode } from "react";
import { Info, Pen } from "lucide-react";
import { Drawer } from "@/components/drawer";
import { ActionForm, SubmitButton } from "@/components/toast";
import { ButtonLink, Card, CardHeader, Checkbox, DL, FormGrid, IconLink, InfoTip, Notice, RadioSegment } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import type { AttendanceMode, BatchFull } from "@/lib/types";
import { updateBatchRules } from "@/server/actions/attendance";
import { Hidden, Spacer, TextField } from "../../_parts/fields";

export const ATTENDANCE_MODE: Record<AttendanceMode, { label: string; hint: string }> = {
  punch: { label: "Student punch", hint: "Students tap Punch attendance on class days, inside the window." },
  session: { label: "Per live session", hint: "You mark present or absent on each live session in Daily." },
  off: { label: "Off", hint: "No attendance. It does not count for the certificate." },
};

export type OrgMins = { min_attendance_pct: number; min_eod_pct: number };

/** "09:00:00" → "09:00" */
export const hhmm = (t: string | null | undefined, fallback: string) => (t ? t.slice(0, 5) : fallback);

export function punchWindow(b: Pick<BatchFull, "punch_start" | "punch_end">) {
  return `${hhmm(b.punch_start, "09:00")}–${hhmm(b.punch_end, "11:00")} IST`;
}

function Label({ text, tip }: { text: string; tip: string }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {text}
      <InfoTip text={tip} />
    </span>
  );
}

const pct = (own: number | null | undefined, org: number) => (own != null ? `${own}% (this batch)` : `${org}% (from Settings)`);

export function RulesCard({ b, org, editHref }: { b: BatchFull; org: OrgMins; editHref: string | null }) {
  const mode = (b.attendance_mode ?? "punch") as AttendanceMode;
  return (
    <Card>
      <CardHeader
        title="Rules"
        info="Attendance, timesheet and certificate rules for this batch only. Students see the punch window and the timesheet date."
        actions={
          editHref ? (
            <IconLink href={editHref} label="Edit batch rules" scroll={false}>
              <Pen aria-hidden />
            </IconLink>
          ) : null
        }
      />
      <div className="p-4">
        <DL
          items={[
            [<Label key="a" text="Attendance" tip="One method per batch, so the % never mixes two methods." />, ATTENDANCE_MODE[mode].label],
            ...(mode === "punch"
              ? ([[<Label key="w" text="Punch window" tip="Class days only. Outside it the button is hidden. You can add late punches in Daily with a reason." />, punchWindow(b)]] as [ReactNode, ReactNode][])
              : []),
            [
              <Label key="t" text="Timesheet" tip="Students can edit their timesheet any time, unless you set a last date." />,
              b.timesheet_open_until ? `Editable until ${formatDate(b.timesheet_open_until)}` : "Always editable",
            ],
            [<Label key="m" text="Min. attendance" tip="Needed for the certificate. Empty = the value in Settings." />, mode === "off" ? "Not counted" : pct(b.min_attendance_pct, org.min_attendance_pct)],
            [<Label key="e" text="Min. timesheet" tip="Share of class days with a timesheet entry, needed for the certificate. Empty = the value in Settings." />, pct(b.min_eod_pct, org.min_eod_pct)],
          ]}
        />
      </div>
    </Card>
  );
}

export function RulesPanel({ b, org, closeHref }: { b: BatchFull; org: OrgMins; closeHref: string }) {
  const mode = (b.attendance_mode ?? "punch") as AttendanceMode;
  return (
    <Drawer
      closeHref={closeHref}
      title="Batch rules"
      sub={b.code}
      footer={
        <>
          <ButtonLink variant="ghost" href={closeHref} scroll={false}>
            Cancel
          </ButtonLink>
          <Spacer />
          <SubmitButton form="f-batch-rules">Save rules</SubmitButton>
        </>
      }
    >
      <ActionForm action={updateBatchRules} closeHref={closeHref} id="f-batch-rules" className="flex flex-col gap-4">
        <Hidden values={{ id: b.id }} />
        <RadioSegment
          name="attendance_mode"
          label="How attendance is taken"
          defaultValue={mode}
          options={(Object.keys(ATTENDANCE_MODE) as AttendanceMode[]).map((k) => ({ value: k, label: ATTENDANCE_MODE[k].label }))}
        >
          <ul className="flex flex-col gap-0.5 text-xs text-fg-3">
            {(Object.keys(ATTENDANCE_MODE) as AttendanceMode[]).map((k) => (
              <li key={k}>
                <b className="font-semibold text-fg-2">{ATTENDANCE_MODE[k].label}:</b> {ATTENDANCE_MODE[k].hint}
              </li>
            ))}
          </ul>
        </RadioSegment>
        <Checkbox name="punch_all_day" label="Allow students to mark present any time on a class day (IST)" defaultChecked={hhmm(b.punch_start, "09:00") === "00:00" && hhmm(b.punch_end, "11:00") === "24:00"} />
        <FormGrid>
          <TextField idPrefix="br" name="punch_start" label="Punch opens at (IST)" type="time" required defaultValue={hhmm(b.punch_start, "09:00")} />
          <TextField
            idPrefix="br"
            name="punch_end"
            label="Punch closes at (IST)"
            type="time"
            required
            defaultValue={hhmm(b.punch_end, "11:00") === "24:00" ? "23:59" : hhmm(b.punch_end, "11:00")}
            hint="Custom window; ignored when all-day attendance is selected."
          />
          <TextField
            idPrefix="br"
            name="timesheet_open_until"
            label="Timesheet editable until"
            type="date"
            defaultValue={b.timesheet_open_until ?? ""}
            hint="Empty = always. For example 7 days after the end date."
            className="md:col-span-2"
          />
          <TextField
            idPrefix="br"
            name="min_attendance_pct"
            label="Min. attendance (%)"
            inputMode="numeric"
            defaultValue={b.min_attendance_pct != null ? String(b.min_attendance_pct) : ""}
            placeholder={String(org.min_attendance_pct)}
            hint={`Empty = ${org.min_attendance_pct}% from Settings.`}
          />
          <TextField
            idPrefix="br"
            name="min_eod_pct"
            label="Min. timesheet (%)"
            inputMode="numeric"
            defaultValue={b.min_eod_pct != null ? String(b.min_eod_pct) : ""}
            placeholder={String(org.min_eod_pct)}
            hint={`Empty = ${org.min_eod_pct}% from Settings.`}
          />
        </FormGrid>
      </ActionForm>
      <Notice icon={<Info aria-hidden />}>
        Changing the attendance method changes how the % is counted for every student in this batch. Punches and session marks are kept.
      </Notice>
    </Drawer>
  );
}
