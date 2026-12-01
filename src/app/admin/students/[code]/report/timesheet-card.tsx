import { FileSpreadsheet } from "lucide-react";
import { ActionForm, FieldError, SubmitButton } from "@/components/toast";
import { Card, CardHeader } from "@/components/ui";
import { TIMESHEET_DOC_SELECT, TimesheetList, type TimesheetDocRow } from "@/components/timesheet-list";
import { createClient } from "@/lib/supabase/server";
import { issueTimesheet } from "@/server/actions/timesheet";

/**
 * Working report → "Issue timesheet (PDF)" (docs/22 §12.4): a numbered `timesheet` document signed by the
 * issuing admin. Filling class days without a daily log from the roadmap needs a reason; those rows are
 * labelled "Roadmap" and the title says "prepared from the assigned roadmap". The Excel copy is not verifiable.
 */
export async function TimesheetCard({ enrollmentId, fill, reason }: { enrollmentId: string; fill: boolean; reason: string }) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("documents")
    .select(TIMESHEET_DOC_SELECT)
    .eq("enrollment_id", enrollmentId)
    .eq("type", "timesheet")
    .neq("status", "draft")
    .order("issued_at", { ascending: false })
    .limit(10);
  const rows = (data ?? []) as unknown as TimesheetDocRow[];
  const xlsx = `/api/timesheets/${enrollmentId}/xlsx${fill && reason ? `?fill=1&reason=${encodeURIComponent(reason)}` : ""}`;

  return (
    <Card>
      <CardHeader
        title="Timesheet for college"
        info="A numbered PDF with your signature and a verify QR. Days filled from the roadmap are labelled and counted in the footer; your reason is saved."
        actions={
          <a
            href={xlsx}
            download
            aria-label="Download the Excel copy (not verifiable)"
            data-tip="Excel copy, not verifiable"
            className="inline-grid size-11 shrink-0 place-items-center rounded-lg border border-line-strong bg-surface text-fg-2 hover:bg-hover hover:text-fg md:size-9 [&_svg]:size-[18px]"
          >
            <FileSpreadsheet aria-hidden />
          </a>
        }
      />
      <div className="flex flex-col gap-3 p-4">
        <ActionForm key={`${enrollmentId}-${fill}-${reason}`} action={issueTimesheet} className="flex flex-col gap-3">
          <input type="hidden" name="enrollment_id" value={enrollmentId} />
          {/* One control for the whole page: the "Fill days … from the roadmap" choice and reason above. */}
          {fill ? <input type="hidden" name="fill" value="1" /> : null}
          <input type="hidden" name="reason" value={reason} />
          <p className="text-sm text-fg-2">
            {fill && reason
              ? "Days without a daily log are filled from the roadmap, as chosen above, and labelled so."
              : "Uses the student's daily log only. To fill missing days from the roadmap, tick it above and give a reason."}
          </p>
          <FieldError name="reason" />
          <div>
            <SubmitButton pendingText="Issuing…">Issue timesheet (PDF)</SubmitButton>
          </div>
        </ActionForm>
        <TimesheetList rows={rows} empty="No timesheet issued for this enrolment yet." />
      </div>
    </Card>
  );
}
