/**
 * GET /api/export/records – the office records for the Google Sheet backup (scripts/apps-script/records_sync.gs).
 * `Authorization: Bearer ${RECORDS_EXPORT_SECRET}` (16+ characters, set by the owner in Vercel); anything else 401.
 * Read-only. Returns students, their enrolments and issued documents (number, status, verify link) and batches.
 * Never money (fee, stipend, payments) and no ID copies: the portal stores none and the sheet must not either.
 */
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { DOC_TYPE_LABEL } from "@/lib/labels";
import type { DocType } from "@/lib/types";
import { verifyBase } from "@/server/documents/links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

function authorised(req: Request): boolean {
  const secret = process.env.RECORDS_EXPORT_SECRET;
  if (!secret || secret.length < 16) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "", "utf8");
  const want = Buffer.from(`Bearer ${secret}`, "utf8");
  return got.length === want.length && timingSafeEqual(got, want);
}

type Student = {
  id: string;
  code: string;
  full_name: string;
  name_on_documents: string;
  email: string;
  phone: string;
  dob: string | null;
  city: string | null;
  college: string;
  course: string | null;
  year_of_study: number | null;
  state: string;
  created_at: string;
};
type Enrol = {
  student_id: string;
  type: string;
  status: string;
  start_date: string;
  end_date: string;
  batch: { code: string; course_plans: { duration_days: number; courses: { name: string } | null } | null } | null;
};
type Doc = {
  student_id: string;
  type: DocType;
  number: string | null;
  status: string;
  issued_at: string | null;
  verify_token: string | null;
  pdf_saved: boolean;
};
type Batch = {
  code: string;
  kind: string;
  status: string;
  start_date: string;
  end_date: string;
  schedule_days: number[];
  course_plans: { duration_days: number; courses: { name: string } | null } | null;
};

const day = (ts: string | null) => (ts ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(ts)) : "");

export async function GET(req: Request) {
  if (!authorised(req)) return json({ ok: false, error: "Unauthorized" }, 401);
  let supabase: ReturnType<typeof createAdminClient>;
  try {
    supabase = createAdminClient();
  } catch {
    return json({ ok: false, error: "Export is not configured" }, 500);
  }

  const [stuRes, enrRes, docRes, batRes, orgRes] = await Promise.all([
    supabase
      .from("students")
      .select("id, code, full_name, name_on_documents, email, phone, dob, city, college, course, year_of_study, state, created_at")
      .order("code"),
    supabase
      .from("enrollments")
      .select("student_id, type, status, start_date, end_date, batch:batches(code, course_plans(duration_days, courses(name)))")
      .order("start_date"),
    supabase
      .from("documents")
      .select("student_id, type, number, status, issued_at, verify_token, pdf_saved")
      .neq("status", "draft")
      .order("issued_at"),
    supabase.from("batches").select("code, kind, status, start_date, end_date, schedule_days, course_plans(duration_days, courses(name))").order("start_date"),
    supabase.from("org_settings").select("verify_base_url").eq("id", 1).maybeSingle(),
  ]);
  const err = stuRes.error ?? enrRes.error ?? docRes.error ?? batRes.error;
  if (err) {
    console.error("[export/records]", err.message);
    return json({ ok: false, error: "The records could not be read" }, 500);
  }

  const students = (stuRes.data ?? []) as Student[];
  const enrols = (enrRes.data ?? []) as unknown as Enrol[];
  const docs = (docRes.data ?? []) as Doc[];
  const batches = (batRes.data ?? []) as unknown as Batch[];
  const base = verifyBase((orgRes.data as { verify_base_url: string | null } | null)?.verify_base_url, new URL(req.url).origin);
  const byId = new Map(students.map((s) => [s.id, s]));

  return json({
    ok: true,
    generated_at: new Date().toISOString(),
    students: students.map((s) => {
      const e = [...enrols].reverse().find((x) => x.student_id === s.id);
      return {
        code: s.code,
        name: s.name_on_documents || s.full_name,
        email: s.email,
        phone: s.phone,
        dob: s.dob ?? "",
        city: s.city ?? "",
        college: s.college,
        course: s.course ?? "",
        year: s.year_of_study ?? "",
        batch: e?.batch?.code ?? "",
        programme: e?.batch?.course_plans?.courses?.name ?? "",
        plan_days: e?.batch?.course_plans?.duration_days ?? "",
        start: e?.start_date ?? "",
        end: e?.end_date ?? "",
        type: e?.type ?? "",
        enrolment_status: e?.status ?? "",
        state: s.state,
        added: day(s.created_at),
      };
    }),
    documents: docs.map((d) => {
      const s = byId.get(d.student_id);
      return {
        number: d.number ?? "",
        student_code: s?.code ?? "",
        name: s ? s.name_on_documents || s.full_name : "",
        document: DOC_TYPE_LABEL[d.type] ?? d.type,
        status: d.status,
        issued: day(d.issued_at),
        verify_url: d.verify_token ? `${base}/v/${d.verify_token}` : "",
        pdf_saved: d.pdf_saved ? "Yes" : "No",
      };
    }),
    batches: batches.map((b) => ({
      code: b.code,
      kind: b.kind,
      programme: b.course_plans?.courses?.name ?? "",
      plan_days: b.course_plans?.duration_days ?? "",
      status: b.status,
      start: b.start_date,
      end: b.end_date,
      class_days: (b.schedule_days ?? []).length === 6 ? "Mon-Sat" : (b.schedule_days ?? []).length === 5 ? "Mon-Fri" : "",
      students: enrols.filter((e) => e.batch?.code === b.code).length,
    })),
  });
}
