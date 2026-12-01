import Link from "next/link";
import { Eye, User, Users } from "lucide-react";
import { Drawer } from "@/components/drawer";
import { SubmitButton } from "@/components/toast";
import { Button, ButtonLink, Notice } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { BATCH_STATUS, DOC_TYPE_LABEL, ENROLLMENT_STATUS } from "@/lib/labels";
import { formatDate } from "@/lib/utils";
import type { BatchStatus, DocType, EnrollmentStatus, Profile } from "@/lib/types";
import { sp, type SearchParams } from "@/lib/url";
import { DOC_TYPES } from "@/server/documents/rules";
import { documentHref } from "@/server/documents/html/designs";
import { missingData } from "@/server/documents/html/required";
import type { DocData } from "@/server/documents/snapshot";
import { IssueForm } from "./issue-form";
import { BatchIssueForm, type BatchChoice } from "./batch-issue";
import { docHref, isUuid, type IssueInitial, type SignatoryChoice, type StudentChoice, type TemplateChoice } from "./shared";

type StudentRow = {
  id: string;
  code: string;
  full_name: string;
  enrollments: {
    id: string;
    type: string;
    status: EnrollmentStatus;
    start_date: string;
    batch: { code: string } | null;
    program: { name: string; entitlements: { experience_letter?: boolean } | null } | null;
  }[];
  project_members: { role: string; project: { id: string; name: string; kind: string } | null }[];
};

type DraftRow = {
  id: string;
  type: DocType;
  student_id: string;
  enrollment_id: string | null;
  project_id: string | null;
  issue_note: string | null;
  event: { title?: string | null; dates?: string | null } | null;
  data: Partial<DocData> | null;
  signatory_id: string | null;
  supersedes_id: string | null;
  version: number;
};

const STUDENT_FIELDS =
  "id, code, full_name, enrollments(id, type, status, start_date, batch:batches(code), program:programs(name, entitlements)), project_members(role, project:projects(id, name, kind))";
const FORM_ID = "f-doc";

/** Documents → ?new=1 (prefill: type, student, enrollment) or ?new=1&draft=<id> (edit a draft / a new version). */
export async function IssuePanel({ params, profile, closeHref }: { params: SearchParams; profile: Profile; closeHref: string }) {
  if (sp(params, "for") === "batch" && !isUuid(sp(params, "draft"))) return <BatchIssuePanel params={params} closeHref={closeHref} />;
  const supabase = await createClient();
  const draftParam = sp(params, "draft");
  const draftRes = isUuid(draftParam)
    ? await supabase
        .from("documents")
        .select("id, type, student_id, enrollment_id, project_id, issue_note, event, data, signatory_id, supersedes_id, version")
        .eq("id", draftParam)
        .eq("status", "draft")
        .maybeSingle()
    : { data: null };
  const draft = draftRes.data as DraftRow | null;
  const prefillStudent = draft?.student_id ?? sp(params, "student");

  const [studentsRes, extraRes, statsRes, tplRes, sigRes, supRes] = await Promise.all([
    supabase.from("students").select(STUDENT_FIELDS).in("state", ["active", "alumni"]).order("full_name"),
    isUuid(prefillStudent) ? supabase.from("students").select(STUDENT_FIELDS).eq("id", prefillStudent).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("v_enrollment_stats").select("enrollment_id, attendance_pct, tasks_pct, eligible"),
    supabase.from("document_templates").select("id, type, version, title, background_path").eq("active", true),
    supabase.from("signatories").select("id, name, title, title_on_docs, profile_id").eq("is_active", true).order("sort"),
    draft?.supersedes_id ? supabase.from("documents").select("number").eq("id", draft.supersedes_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  const rows = (studentsRes.data ?? []) as unknown as StudentRow[];
  const extra = extraRes.data as unknown as StudentRow | null;
  if (extra && !rows.some((r) => r.id === extra.id)) rows.unshift(extra);
  const stats = new Map(
    ((statsRes.data ?? []) as { enrollment_id: string; attendance_pct: number | null; tasks_pct: number | null; eligible: boolean }[]).map((s) => [
      s.enrollment_id,
      s,
    ]),
  );
  const students: StudentChoice[] = rows.map((s) => ({
    id: s.id,
    label: `${s.full_name}, ${s.code}`,
    enrolments: [...(s.enrollments ?? [])]
      .filter((e) => e.status !== "transferred")
      .sort((a, b) => b.start_date.localeCompare(a.start_date))
      .map((e) => {
        const st = stats.get(e.id);
        return {
          id: e.id,
          label: `${e.batch?.code ?? "Batch"}, ${ENROLLMENT_STATUS[e.status]?.label ?? e.status}`,
          type: e.type,
          status: e.status,
          attendance: st?.attendance_pct ?? null,
          tasks: st?.tasks_pct ?? null,
          eligible: !!st?.eligible,
          program: e.program?.name ?? null,
          experienceOk: e.type === "stipend" || !!e.program?.entitlements?.experience_letter,
        };
      }),
    projects: (s.project_members ?? []).flatMap((m) => (m.project ? [{ ...m.project, role: m.role }] : [])),
  }));

  const templates = (tplRes.data ?? []) as TemplateChoice[];
  const sigRows = (sigRes.data ?? []) as { id: string; name: string; title: string; title_on_docs: string | null; profile_id: string | null }[];
  const mine = sigRows.find((r) => r.profile_id === profile.id) ?? null;
  const signatories: SignatoryChoice[] = sigRows.map((r) => ({
    id: r.id,
    label: `${r.name}, ${r.title_on_docs?.trim() || r.title}${r.profile_id === profile.id ? " (you)" : ""}`,
    mine: r.profile_id === profile.id,
  }));

  const typeParam = sp(params, "type");
  const type = draft?.type ?? ((DOC_TYPES as string[]).includes(typeParam ?? "") ? (typeParam as DocType) : "offer");
  const initial: IssueInitial = {
    draftId: draft?.id ?? "",
    type,
    studentId: students.some((s) => s.id === prefillStudent) ? (prefillStudent as string) : "",
    enrollmentId: draft?.enrollment_id ?? (isUuid(sp(params, "enrollment")) ? (sp(params, "enrollment") as string) : ""),
    projectId: draft?.project_id ?? (isUuid(sp(params, "project")) ? (sp(params, "project") as string) : ""),
    body: draft?.data?.body ?? "",
    eventTitle: draft?.event?.title ?? draft?.data?.event_title ?? "",
    eventDates: draft?.event?.dates ?? draft?.data?.event_dates ?? "",
    issueNote: draft?.issue_note ?? "",
    signatoryId: draft?.signatory_id ?? mine?.id ?? "",
    inputs: draft?.data?.inputs ?? {},
  };
  const supersedes = (supRes.data as { number: string | null } | null)?.number ?? null;
  const previewHref = draft ? documentHref(draft.id, draft.type) : null;
  // Record data the design prints that is still empty (as of the last save / preview); Issue refuses until it is there.
  const gaps = draft?.data?.design && draft.data.fields ? missingData(draft.data.design, draft.data.fields) : [];

  return (
    <Drawer
      closeHref={closeHref}
      title={supersedes ? "Issue new version" : draft ? `Draft: ${DOC_TYPE_LABEL[draft.type]}` : "Issue document"}
      sub={supersedes ? `Replaces ${supersedes} when issued` : "Filled from the template and the student’s record"}
      footer={
        <>
          <ButtonLink variant="ghost" href={closeHref} scroll={false}>
            Cancel
          </ButtonLink>
          <span className="flex-1 max-md:hidden" />
          <Button type="submit" form={FORM_ID} name="intent" value="preview" variant="secondary">
            <Eye aria-hidden />
            Preview
          </Button>
          <SubmitButton form={FORM_ID} pendingText="Issuing…">
            Issue
          </SubmitButton>
        </>
      }
    >
      {draft ? null : <ModeSwitch params={params} batch={false} />}
      {previewHref ? (
        <Notice tone={sp(params, "preview") === "1" ? "success" : "info"} icon={<Eye aria-hidden />}>
          {sp(params, "preview") === "1" ? "Draft saved. " : "This is a draft. "}
          <a href={previewHref} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent-ink underline">
            Open the preview
          </a>{" "}
          to check it before you issue.
        </Notice>
      ) : null}
      {gaps.length ? (
        <Notice tone="warn">
          <strong>Cannot issue yet. Missing:</strong>
          <ul className="mt-1 list-disc pl-5">
            {gaps.map((g) => (
              <li key={g.field}>
                {g.label}: {g.fix}
              </li>
            ))}
          </ul>
          Fill them in, then press Preview again.
        </Notice>
      ) : null}
      <IssueForm
        formId={FORM_ID}
        initial={initial}
        students={students}
        templates={templates}
        signatories={signatories}
        isOwner={profile.is_owner}
        myName={profile.full_name || profile.email}
        hasOwnSignature={!!mine}
        closeHref={closeHref}
      />
    </Drawer>
  );
}

const BATCH_FORM_ID = "f-doc-batch";

/** "One student" / "Whole batch" switch at the top of the issue panel. */
function ModeSwitch({ params, batch }: { params: SearchParams; batch: boolean }) {
  const item = (on: boolean, href: string, icon: React.ReactNode, label: string) => (
    <Link
      href={href}
      scroll={false}
      replace
      aria-current={on ? "page" : undefined}
      className={`flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-[8px] px-3 text-sm font-semibold no-underline md:min-h-9 [&_svg]:size-4 ${
        on ? "bg-surface text-fg shadow-sm" : "text-fg-2 hover:text-fg"
      }`}
    >
      {icon}
      {label}
    </Link>
  );
  return (
    <nav aria-label="Issue for" className="flex gap-1 rounded-[10px] bg-surface-2 p-1">
      {item(!batch, docHref(params, { new: 1, for: null, type: sp(params, "type") ?? null }), <User aria-hidden />, "One student")}
      {item(batch, docHref(params, { new: 1, for: "batch", type: sp(params, "type") ?? null }), <Users aria-hidden />, "Whole batch")}
    </nav>
  );
}

/** Documents → ?new=1&for=batch[&batch=<id>&type=<type>]: one draft per student of a batch. */
async function BatchIssuePanel({ params, closeHref }: { params: SearchParams; closeHref: string }) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("batches")
    .select("id, code, status, start_date")
    .in("status", ["planned", "running", "completed"])
    .order("start_date", { ascending: false })
    .limit(200);
  const batches: BatchChoice[] = ((data ?? []) as { id: string; code: string; status: string; start_date: string }[]).map((b) => ({
    id: b.id,
    label: `${b.code}, ${BATCH_STATUS[b.status as BatchStatus]?.label ?? b.status}, from ${formatDate(b.start_date)}`,
  }));
  const batchParam = sp(params, "batch");
  const typeParam = sp(params, "type");
  return (
    <Drawer
      closeHref={closeHref}
      title="Issue for a whole batch"
      sub="One draft per student, filled from each student’s record"
      footer={
        <>
          <ButtonLink variant="ghost" href={closeHref} scroll={false}>
            Cancel
          </ButtonLink>
          <span className="flex-1 max-md:hidden" />
          <SubmitButton form={BATCH_FORM_ID} pendingText="Making drafts…">
            Make drafts
          </SubmitButton>
        </>
      }
    >
      <ModeSwitch params={params} batch />
      <BatchIssueForm
        formId={BATCH_FORM_ID}
        batches={batches}
        initialBatch={isUuid(batchParam) && batches.some((b) => b.id === batchParam) ? batchParam : ""}
        initialType={(DOC_TYPES as string[]).includes(typeParam ?? "") ? (typeParam as DocType) : "offer"}
        closeHref={closeHref}
      />
    </Drawer>
  );
}
