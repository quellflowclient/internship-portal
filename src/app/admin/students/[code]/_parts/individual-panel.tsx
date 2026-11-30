/**
 * Student 360: "Start individually" (docs/22 §11.2) and the link to the working report (§11.3).
 * Rendered once below the Enrolment card. `?panel=individual` opens the drawer, which posts to
 * src/server/actions/individual.ts (start_individual: individual batch + assignment in one step).
 */
import { FileText, Info, UserPlus } from "lucide-react";
import { Drawer } from "@/components/drawer";
import { ActionForm, SubmitButton } from "@/components/toast";
import { ButtonLink, EmptyState, FormGrid, InfoTip, Notice, RadioSegment } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/utils";
import { startIndividual } from "@/server/actions/individual";
import { DaysField, Hidden, Spacer } from "@/app/admin/batches/_parts/fields";
import { PlanSelect } from "@/app/admin/batches/_parts/plan-select";
import { planLabel, type CoursePlanRow } from "@/app/admin/batches/_parts/shared";
import { SelectField, TextField } from "../../_parts/fields";
import { studentHref, TYPE_OPTIONS } from "../../_parts/shared";

type Student = {
  id: string;
  code: string;
  full_name: string;
  planned_type?: string | null;
  planned_course_plan_id?: string | null;
  planned_program_id?: string | null;
};
type ProgramOption = { id: string; name: string; tagline: string | null };

export function IndividualStart({
  s,
  open,
  canStart,
  reportEnrolment,
  openHref,
  closeHref,
}: {
  s: Student;
  open: boolean;
  /** No open enrolment and not archived. */
  canStart: boolean;
  /** The enrolment the working report opens on (current, else the latest). */
  reportEnrolment: string | null;
  openHref: string;
  closeHref: string;
}) {
  if (!canStart && !reportEnrolment) return null;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {canStart ? (
          <ButtonLink size="sm" href={openHref} scroll={false}>
            <UserPlus aria-hidden />
            Start individually
          </ButtonLink>
        ) : null}
        {reportEnrolment ? (
          <ButtonLink size="sm" href={`${studentHref(s.code)}/report?e=${reportEnrolment}`}>
            <FileText aria-hidden />
            Working report
          </ButtonLink>
        ) : null}
        <InfoTip text="Start individually makes a batch for this student alone (up to 5 students) with its own start date. The working report is a printable day-by-day log." />
      </div>
      {open && canStart ? <StartIndividualPanel s={s} closeHref={closeHref} /> : null}
    </>
  );
}

async function StartIndividualPanel({ s, closeHref }: { s: Student; closeHref: string }) {
  const supabase = await createClient();
  const [plansRes, templatesRes, programsRes] = await Promise.all([
    // Only plans that run batches (docs/22 §10); reference-only plans are never started.
    supabase
      .from("course_plans")
      .select("id, duration_days, course:courses(code, name, active)")
      .eq("active", true)
      .eq("batch_use", "batches"),
    supabase.from("plan_templates").select("course_plan_id").eq("active", true),
    // Programs (docs/22 §11.1) only when the table exists; otherwise the picker is skipped.
    supabase.from("programs").select("id, name, tagline").eq("active", true).order("sort"),
  ]);
  const withTemplate = new Set(((templatesRes.data ?? []) as { course_plan_id: string }[]).map((t) => t.course_plan_id));
  const plans = ((plansRes.data ?? []) as unknown as CoursePlanRow[])
    .filter((p) => p.course?.active !== false)
    .sort((a, b) => (a.course?.name ?? "").localeCompare(b.course?.name ?? "") || a.duration_days - b.duration_days)
    .map((p) => ({ id: p.id, label: planLabel(p), hasTemplate: withTemplate.has(p.id) }));
  // Put the student's planned plan first so it is the default.
  const plannedIdx = plans.findIndex((p) => p.id === s.planned_course_plan_id);
  if (plannedIdx > 0) plans.unshift(...plans.splice(plannedIdx, 1));
  const programs = programsRes.error ? null : ((programsRes.data ?? []) as ProgramOption[]);
  const plannedType = TYPE_OPTIONS.some((t) => t.value === s.planned_type) ? (s.planned_type as string) : "paid";

  return (
    <Drawer
      closeHref={closeHref}
      title="Start individually"
      sub={`${s.full_name}, ${s.code}`}
      footer={
        plans.length ? (
          <>
            <ButtonLink variant="ghost" href={closeHref} scroll={false}>
              Cancel
            </ButtonLink>
            <Spacer />
            <SubmitButton form="f-individual" pendingText="Starting…">
              Start
            </SubmitButton>
          </>
        ) : undefined
      }
    >
      {plans.length ? (
        <>
          <ActionForm action={startIndividual} closeHref={closeHref} id="f-individual" className="flex flex-col gap-4">
            <Hidden values={{ student_id: s.id, code: s.code, has_programs: programs ? "1" : "0" }} />
            <FormGrid>
              <PlanSelect options={plans} />
              <TextField idPrefix="si" name="start_date" label="Start date" type="date" required defaultValue={todayIST()} />
              <DaysField defaultDays={[1, 2, 3, 4, 5]} className="md:col-span-2" />
            </FormGrid>
            <RadioSegment name="type" label="Student type" options={TYPE_OPTIONS} defaultValue={plannedType} />
            {programs ? (
              <SelectField
                idPrefix="si"
                name="program_id"
                label="Program"
                defaultValue={s.planned_program_id ?? ""}
                hint="Needed for Paid. Sets what the student gets."
              >
                <option value="">No program</option>
                {programs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.tagline ? `: ${p.tagline}` : ""}
                  </option>
                ))}
              </SelectField>
            ) : null}
            <TextField idPrefix="si" name="free_reason" label="Why free" hint="Only for Free. Saved with your name." />
          </ActionForm>
          <Notice icon={<Info aria-hidden />}>
            A batch with 5 seats is made for this student, with its own code and plan copy. Add up to 4 more students later with Assign. A
            stipend amount is added later with Change.
          </Notice>
        </>
      ) : (
        <EmptyState
          title="No plan runs batches"
          action={
            <ButtonLink href="/admin/plans" variant="secondary">
              Open Plans
            </ButtonLink>
          }
        >
          Set a plan to “Runs batches” in Plans first.
        </EmptyState>
      )}
    </Drawer>
  );
}
