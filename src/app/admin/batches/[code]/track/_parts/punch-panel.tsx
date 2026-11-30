/**
 * Daily → Attendance → "Add or correct punch" (?punch=<enrollment id> | new): mark a student present (late punch,
 * with an optional time) or remove a punch. A reason is always required; the database audits it (correct_punch).
 */
import { Info } from "lucide-react";
import { Drawer } from "@/components/drawer";
import { ActionForm, FieldError, SubmitButton } from "@/components/toast";
import { ButtonLink, DL, Field, FormGrid, Input, Notice, RadioSegment, Select, Textarea } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { formatDay } from "@/lib/utils";
import { correctPunch } from "@/server/actions/attendance";
import { timeIST } from "./punches-view";

const FORM_ID = "f-punch";

type Enrol = { id: string; status: string; student: { full_name: string; code: string } | null };
type Punch = { punched_at: string; source: "student" | "admin"; reason: string | null };

export async function PunchPanel({
  batchId,
  enrollmentId,
  day,
  today,
  closeHref,
}: {
  batchId: string;
  /** "new" = pick the student in the form. */
  enrollmentId: string;
  day: string;
  today: string;
  closeHref: string;
}) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("enrollments")
    .select("id, status, student:students(full_name, code)")
    .eq("batch_id", batchId)
    .in("status", ["active", "completed", "not_completed"]);
  const enrols = ((data ?? []) as unknown as Enrol[]).sort((a, c) => (a.student?.full_name ?? "").localeCompare(c.student?.full_name ?? ""));
  const picked = enrollmentId === "new" ? null : (enrols.find((e) => e.id === enrollmentId) ?? null);

  const { data: punchData } = picked
    ? await supabase.from("attendance_punches").select("punched_at, source, reason").eq("enrollment_id", picked.id).eq("day", day).maybeSingle()
    : { data: null };
  const current = punchData as Punch | null;

  return (
    <Drawer
      closeHref={closeHref}
      title="Add or correct punch"
      sub={picked ? `${picked.student?.full_name ?? "Student"}, ${formatDay(day)}` : formatDay(day)}
      footer={
        <>
          <ButtonLink variant="ghost" href={closeHref} scroll={false}>
            Cancel
          </ButtonLink>
          <span className="flex-1 max-md:hidden" />
          <SubmitButton form={FORM_ID}>Save with reason</SubmitButton>
        </>
      }
    >
      {picked ? (
        <DL
          items={[
            ["Student", `${picked.student?.full_name ?? "Student"} (${picked.student?.code ?? ""})`],
            [
              "Now",
              current
                ? `Punched at ${timeIST(current.punched_at)}${current.source === "admin" ? `, by admin: ${current.reason ?? ""}` : ", by the student"}`
                : "No punch on this day",
            ],
          ]}
        />
      ) : null}

      <ActionForm action={correctPunch} closeHref={closeHref} id={FORM_ID} className="flex flex-col gap-4">
        {picked ? (
          <input type="hidden" name="enrollment_id" value={picked.id} />
        ) : (
          <Field label="Student" htmlFor="pp-student" required>
            <Select id="pp-student" name="enrollment_id" defaultValue="" aria-required>
              <option value="" disabled>
                Pick a student
              </option>
              {enrols.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.student?.full_name ?? "Student"} ({e.student?.code ?? ""})
                </option>
              ))}
            </Select>
            <FieldError name="enrollment_id" />
          </Field>
        )}
        <RadioSegment
          name="present"
          label="Attendance"
          defaultValue="yes"
          options={[
            { value: "yes", label: "Present" },
            { value: "no", label: "Remove punch" },
          ]}
        >
          <FieldError name="present" />
        </RadioSegment>
        <FormGrid>
          <Field label="Day" htmlFor="pp-day" required>
            <Input id="pp-day" name="day" type="date" max={today} defaultValue={day} aria-required />
            <FieldError name="day" />
          </Field>
          <Field label="Time (IST)" htmlFor="pp-time" hint="Optional. Empty = now for today, else the window start.">
            <Input id="pp-time" name="time" type="time" defaultValue={current ? timeIST(current.punched_at) : ""} />
            <FieldError name="time" />
          </Field>
        </FormGrid>
        <Field label="Reason" htmlFor="pp-reason" required hint="Saved in the audit log. For example: late punch, network issue, marked by mistake.">
          <Textarea id="pp-reason" name="reason" rows={3} minLength={3} maxLength={500} aria-required />
          <FieldError name="reason" />
        </Field>
      </ActionForm>
      <Notice icon={<Info aria-hidden />}>Students cannot change a punch. Every change here keeps who made it and why.</Notice>
    </Drawer>
  );
}
