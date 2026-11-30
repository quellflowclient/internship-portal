"use server";

/**
 * Student → Home → Today: the EOD report (docs/22 §3). One report per enrolment and day (upsert),
 * then its ticked items are replaced. The database re-checks everything: own active enrolment,
 * date not in the future, editable until 12:00 IST the next day, each tick from the student's own
 * batch or own project tasks (guard_daily_reports, guard_daily_report_items, RLS).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertStudent } from "@/server/guard";
import { done, fail, fromDb, fromZod, type ActionResult } from "@/server/result";
import { formToObject, optionalText, uuid } from "@/lib/validators";
import { todayIST } from "@/lib/utils";
import type { DailyReportLink, ReportProgress } from "@/lib/types";

const MAX_LINKS = 10;

const ReportSchema = z.object({
  enrollment_id: uuid,
  report_date: z
    .string()
    .trim()
    .pipe(z.iso.date("Unknown day"))
    .refine((d) => d <= todayIST(), "The day cannot be in the future"),
  summary: z
    .string()
    .trim()
    .min(20, "Write at least 20 characters about what you learned and did")
    .max(2000, "Keep it under 2000 characters"),
  hours: z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (v === "") return null;
      const n = Number(v.replace(",", "."));
      if (!Number.isFinite(n) || n < 0 || n > 16 || Math.round(n * 2) !== n * 2) {
        ctx.addIssue({ code: "custom", message: "Hours must be 0 to 16, in half hours (for example 2.5)" });
        return z.NEVER;
      }
      return n;
    })
    .optional(),
  blockers: optionalText(1000),
  links: z
    .string()
    .optional()
    .transform((raw, ctx) => {
      const lines = (raw ?? "")
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (lines.length > MAX_LINKS) {
        ctx.addIssue({ code: "custom", message: `Add at most ${MAX_LINKS} links` });
        return z.NEVER;
      }
      const out: DailyReportLink[] = [];
      for (const line of lines) {
        const url = /^https?:\/\//i.test(line) ? line : `https://${line}`;
        let host: string;
        try {
          host = new URL(url).hostname.replace(/^www\./, "");
        } catch {
          ctx.addIssue({ code: "custom", message: `Not a valid link: ${line.slice(0, 40)}` });
          return z.NEVER;
        }
        out.push({ label: host.includes("github") ? "GitHub" : host, url });
      }
      return out;
    }),
});

type Tick = { plan_item_id?: string; track_entry_id?: string; project_task_id?: string; progress: ReportProgress };
const REF: Record<string, keyof Omit<Tick, "progress">> = { p: "plan_item_id", e: "track_entry_id", t: "project_task_id" };

/** Form fields `tick_<p|e|t>_<id>` = done | partial | "" (not today). */
function readTicks(fd: FormData): Tick[] {
  const seen = new Set<string>();
  const ticks: Tick[] = [];
  fd.forEach((value, key) => {
    const m = /^tick_([pet])_(.+)$/.exec(key);
    if (!m || typeof value !== "string" || (value !== "done" && value !== "partial")) return;
    if (!uuid.safeParse(m[2]).success || seen.has(key)) return;
    seen.add(key);
    ticks.push({ [REF[m[1]]]: m[2], progress: value });
  });
  return ticks;
}

export async function saveReport(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertStudent();
  const parsed = ReportSchema.safeParse(formToObject(fd));
  if (!parsed.success) return fromZod(parsed.error);
  const v = parsed.data;

  const { data, error } = await supabase
    .from("daily_reports")
    .upsert(
      {
        enrollment_id: v.enrollment_id,
        report_date: v.report_date,
        summary: v.summary,
        hours: v.hours ?? null,
        blockers: v.blockers ?? null,
        links: v.links,
      },
      { onConflict: "enrollment_id,report_date" },
    )
    .select("id")
    .single();
  if (error || !data) return fromDb(error);
  const reportId = (data as { id: string }).id;

  const del = await supabase.from("daily_report_items").delete().eq("report_id", reportId);
  if (del.error) return fromDb(del.error);
  const ticks = readTicks(fd);
  if (ticks.length) {
    const ins = await supabase.from("daily_report_items").insert(ticks.map((t) => ({ report_id: reportId, ...t })));
    if (ins.error) return fail(`Report saved, but the ticks were not: ${fromDb(ins.error)?.message ?? "try again"}`);
  }

  revalidatePath("/student", "layout");
  revalidatePath("/admin/batches/[code]", "layout");
  return done(`Report saved. You can edit it until 12:00 ${v.report_date === todayIST() ? "tomorrow" : "today"}.`);
}
