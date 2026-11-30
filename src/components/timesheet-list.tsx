/**
 * Issued timesheets of one enrolment (docs/22 §12.4), with a link to each PDF. Shared by the admin working
 * report page and the student's report page. Server-safe (no hooks).
 */
import { FileText } from "lucide-react";
import { IconAnchor, Pill } from "@/components/ui";
import { DOC_DISPLAY } from "@/lib/labels";
import { formatDate } from "@/lib/utils";

export type TimesheetDocRow = {
  id: string;
  number: string | null;
  status: string;
  issued_at: string | null;
  source: string | null;
};

export const TIMESHEET_DOC_SELECT = "id, number, status, issued_at, source:data->>source";

export function TimesheetList({ rows, empty }: { rows: TimesheetDocRow[]; empty: string }) {
  if (!rows.length) return <p className="text-xs text-fg-3">{empty}</p>;
  return (
    <ul className="overflow-hidden rounded-xl border border-line">
      {rows.map((d) => {
        const st = DOC_DISPLAY[d.status] ?? { label: d.status, tone: "mute" as const };
        return (
          <li key={d.id} className="flex min-h-12 items-center gap-3 border-b border-line px-3 py-2 text-sm last:border-b-0">
            <div className="min-w-0 flex-1">
              <b className="block truncate font-semibold">{d.number ?? "Draft"}</b>
              <span className="text-xs text-fg-3">
                {[d.issued_at ? formatDate(d.issued_at) : null, d.source === "log+plan" ? "Own log + roadmap days" : "Own daily log"].filter(Boolean).join(", ")}
              </span>
            </div>
            <Pill tone={st.tone}>{st.label}</Pill>
            <IconAnchor href={`/api/documents/${d.id}/pdf`} label={`Open timesheet ${d.number ?? ""} (PDF)`} outline>
              <FileText aria-hidden />
            </IconAnchor>
          </li>
        );
      })}
    </ul>
  );
}
