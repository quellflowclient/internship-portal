/** Student 360 → Daily reports (docs/22 §3 "Student 360 → Work", §4): EOD KPIs and the report history, 10 per page. */
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Pager } from "@/components/list";
import { Card, CardHeader, Kpi, Pill } from "@/components/ui";
import type { SearchParams } from "@/lib/url";
import { formatDay } from "@/lib/utils";
import type { EnrollmentStats } from "@/lib/types";

export type EodRow = { id: string; report_date: string; submitted_at: string; hours: number | null; reviewed_at: string | null; feedback: string | null };

const lateSent = (r: EodRow) => Date.parse(r.submitted_at) >= Date.parse(`${r.report_date}T00:00:00+05:30`) + 86_400_000;

export function EodCard({
  stats,
  minEod,
  rows,
  total,
  page,
  show,
  path,
  query,
  batchCode,
}: {
  stats: EnrollmentStats | null;
  minEod: number;
  rows: EodRow[];
  total: number;
  page: number;
  show: number;
  path: string;
  query: SearchParams;
  batchCode: string | null;
}) {
  const low = stats?.eod_pct != null && stats.eod_pct < minEod;
  const reportHref = (r: EodRow) =>
    batchCode ? `/admin/batches/${encodeURIComponent(batchCode)}/track?view=reports&day=${r.report_date}&report=${r.id}` : null;
  return (
    <Card>
      <CardHeader
        title="Daily reports"
        info={`End-of-day reports of the current enrolment. The certificate needs reports on ${minEod}% of class days. Plan items count as ahead, on plan or late by the first instruction or "done" tick.`}
      />
      <div className="flex flex-col gap-4 p-4">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Kpi
            label="Reports"
            value={stats?.eod_pct != null ? `${stats.eod_pct}%` : "—"}
            sub={stats?.eod_due ? `${stats.eod_submitted} of ${stats.eod_due} days, needs ${minEod}%` : "None due yet"}
            tone={low ? "warn" : undefined}
          />
          <Kpi label="Streak" value={stats?.eod_streak ?? 0} sub="class days in a row" />
          <Kpi label="Avg hours" value={stats?.avg_hours ?? "—"} sub="per report" />
          <Kpi
            label="Plan items"
            value={`${stats?.items_ahead ?? 0} / ${stats?.items_on_plan ?? 0} / ${stats?.items_late ?? 0}`}
            sub={`ahead / on plan / late, ${stats?.items_extra ?? 0} extra, ${stats?.items_behind ?? 0} behind`}
          />
        </div>
        {rows.length ? (
          <div className="rounded-lg border border-line">
            <ul>
              {rows.map((r) => {
                const href = reportHref(r);
                const body = (
                  <>
                    <span className="min-w-0 flex-1">
                      <b className="block text-sm font-semibold">{formatDay(r.report_date)}</b>
                      <small className="block truncate text-xs text-fg-3">
                        {r.hours != null ? `${r.hours} h` : "No hours"}
                        {r.feedback ? `, feedback: ${r.feedback}` : ""}
                      </small>
                    </span>
                    <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
                      {lateSent(r) ? <Pill tone="warn">Late</Pill> : <Pill tone="ok">On time</Pill>}
                      {r.reviewed_at ? <Pill tone="acc">Reviewed</Pill> : null}
                    </span>
                    {href ? <ChevronRight className="size-4 shrink-0 text-fg-3" aria-hidden /> : null}
                  </>
                );
                return (
                  <li key={r.id} className="border-b border-line last:border-b-0">
                    {href ? (
                      <Link href={href} className="flex min-h-[52px] items-center gap-3 px-3 py-2 text-fg no-underline hover:bg-hover">
                        {body}
                      </Link>
                    ) : (
                      <div className="flex min-h-[52px] items-center gap-3 px-3 py-2">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
            <Pager path={path} params={query} total={total} page={page} show={show} />
          </div>
        ) : (
          <p className="text-sm text-fg-3">No reports yet.</p>
        )}
      </div>
    </Card>
  );
}
