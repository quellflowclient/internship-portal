/**
 * The values printed on an HTML design, resolved once when the snapshot is made and frozen in documents.data.fields
 * (docs/22 §12.5). Pure: unit-tested in tests/unit/html-documents.test.ts.
 *
 * Not resolved here, because they only exist at issue or view time: the document number (documentId, and offerId
 * on the offer itself), the QR code, the signature image and the student's online acceptance.
 */
import type { DocType, StudentType } from "@/lib/types";
import { DEFAULT_DELIVERABLES, KPI_WEIGHTS } from "./designs";

export interface OrgInfo {
  name: string;
  tagline: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
}

export interface FieldContext {
  type: DocType;
  /** Printed dates are "01 Dec 2026"; this turns an ISO date into that. */
  printDate: (iso: string | null | undefined) => string;
  name: string;
  issueDate: string;
  org: OrgInfo;
  student: { email: string | null; college: string | null; course: string | null; phone?: string | null; collegeEnrollmentNumber?: string | null; residentialAddress?: string | null };
  sessionTime?: string | null;
  enrolment: {
    type: StudentType;
    startDate: string;
    endDate: string;
    early: boolean;
    durationDays: number | null;
    /** Planned hours of the batch roadmap (sessions and tests); offer, agreement and joining letter only. */
    plannedHours?: number | null;
  } | null;
  role: string | null;
  mentor: string | null;
  /** The issued offer of the enrolment (joining letter and agreement refer to it). */
  offerNumber: string | null;
  project: string | null;
  signatory: { name: string; title: string } | null;
  inputs: Record<string, string>;
}

const STIPEND_TEXT = "as per the agreed terms";

/** A multi-line address on one line: "Ahmedabad,⏎Gujarat" → "Ahmedabad, Gujarat". */
const oneLine = (v: string | null | undefined) => (v ?? "").replace(/,?\s*\n\s*/g, ", ").trim();

/**
 * Footer lines: "contact@quellflow.com · quellflow.com" and the phone (empty parts left out).
 * The office address is never printed on documents (owner decision, 01 Dec 2026).
 */
export function contactLines(org: OrgInfo): [string, string] {
  const join = (...parts: (string | null)[]) => parts.map(oneLine).filter(Boolean).join(" · ");
  const site = org.website ? org.website.replace(/^https?:\/\//i, "").replace(/\/+$/, "") : null;
  return [join(org.email, site), join(org.phone)];
}

/** Calendar days from start to end, both included: "30 days" (one day: "1 day"); with planned hours "30 days (120 hours)". */
export function durationText(
  startIso: string | null | undefined,
  endIso: string | null | undefined,
  planDays?: number | null,
  hours?: number | null,
): string {
  const base = durationDays(startIso, endIso, planDays);
  const h = hours && hours > 0 ? Number(hours.toFixed(2)) : 0;
  return base && h ? `${base} (${h} planned ${h === 1 ? "hour" : "hours"})` : base;
}

/** The enrolment's own dates win (a batch may run longer than its plan, e.g. 45 days); the plan length is the fallback. */
function durationDays(startIso: string | null | undefined, endIso: string | null | undefined, planDays?: number | null): string {
  if (!startIso || !endIso) return planDays && planDays > 0 ? `${planDays} ${planDays === 1 ? "day" : "days"}` : "";
  const ms = Date.parse(`${endIso.slice(0, 10)}T00:00:00Z`) - Date.parse(`${startIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(ms) || ms < 0) return "";
  const days = Math.round(ms / 86_400_000) + 1;
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** Adds days to an ISO date (UTC arithmetic, no time zone drift). */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** KPI points: rating / 5 × weight, one decimal; overall out of 100. */
export function kpiScores(ratings: (string | undefined)[]): { points: string[]; overall: string; total: number | null } {
  let total = 0;
  let rated = 0;
  const points = KPI_WEIGHTS.map((w, i) => {
    const r = Number(ratings[i]);
    if (ratings[i] === undefined || ratings[i] === "" || !Number.isFinite(r)) return "";
    rated++;
    const p = Math.round((r / 5) * w * 10) / 10;
    total += p;
    return String(p);
  });
  const t = Math.round(total * 10) / 10;
  return { points, overall: rated ? `${t} / 100` : "", total: rated ? t : null };
}

export function outcomeFor(total: number | null): string {
  if (total === null) return "";
  if (total >= 85) return "Outstanding";
  if (total >= 70) return "Exceeds expectations";
  if (total >= 55) return "Meets expectations";
  return "Needs improvement";
}

/** Compensation line of the agreement from the enrolment type. Never an amount. */
export function compensationFor(type: StudentType | null | undefined): string {
  if (type === "stipend") return `A monthly stipend ${STIPEND_TEXT}, paid as per the stipend schedule in the offer letter`;
  if (type === "paid") return `A Training + Internship programme; the programme fee is ${STIPEND_TEXT} and is not a salary or stipend`;
  return "An unpaid internship: no stipend or fee is payable by either party";
}

/** Every data-field value of the design except the number, QR, signature image and acceptance. */
export function resolveFields(ctx: FieldContext): Record<string, string> {
  const p = ctx.printDate;
  const i = ctx.inputs;
  const en = ctx.enrolment;
  const pick = (key: string, fallback: string) => i[key]?.trim() || fallback;
  const [line1, line2] = contactLines(ctx.org);
  const startIso = en?.startDate ?? i.startDate ?? "";
  const endIso = en?.endDate ?? i.endDate ?? "";
  const sig = ctx.signatory;

  const f: Record<string, string> = {
    orgName: ctx.org.name,
    orgTagline: ctx.org.tagline ?? "",
    orgContactLine1: line1,
    orgContactLine2: line2,
    candidateName: ctx.name,
    candidateEmail: ctx.student.email ?? "",
    candidatePhone: ctx.student.phone ?? "",
    collegeEnrollmentNumber: ctx.student.collegeEnrollmentNumber ?? "",
    residentialAddress: ctx.student.residentialAddress ?? "",
    workingSchedule: ctx.sessionTime ?? "",
    college: ctx.student.college ?? "",
    branch: pick("branch", ctx.student.course?.trim() ?? ""), // empty blocks issuing (required.ts)
    role: pick("role", ctx.role ?? ""),
    startDate: p(startIso),
    endDate: p(endIso),
    duration: durationText(startIso, endIso, en && !en.early ? en.durationDays : null, ctx.type !== "offer" && en && !en.early ? en.plannedHours : null),
    issueDate: p(ctx.issueDate),
    signatoryName: sig?.name ?? "",
    signatoryTitle: sig?.title ?? "",
    mentorName: pick("mentorName", ctx.mentor ?? sig?.name ?? ""),
    mentorTitle: "",
    department: pick("department", "Technology"),
    // The offer itself prints its own number (filled when rendered); the joining letter and agreement refer to it.
    offerId: ctx.type === "joining" || ctx.type === "tnc" ? (ctx.offerNumber ?? "") : "",
  };

  switch (ctx.type) {
    case "offer":
      f.acceptanceDeadline = p(pick("acceptanceDeadline", addDays(ctx.issueDate, 7)));
      f.stipend = STIPEND_TEXT;
      break;
    case "tnc":
      f.agreementDate = p(ctx.issueDate);
      f.scope = pick("scope", `the tasks and project work of the assigned ${f.role ? `${f.role} ` : ""}roadmap`);
      f.workArrangement = pick("workArrangement", "online, as per the batch schedule and the attendance rules of the batch");
      f.compensationTerms = pick("compensationTerms", compensationFor(en?.type));
      f.noticeTerms = pick("noticeTerms", "7 days' written notice by either party");
      break;
    case "joining":
      f.joiningDate = p(pick("joiningDate", startIso));
      break;
    case "experience":
      f.workSummary = pick("workSummary", ctx.project ? `the project ${ctx.project}` : "");
      f.skills = pick("skills", "");
      f.performanceSummary = pick("performanceSummary", "");
      break;
    case "lor":
      for (const k of ["workSummary", "achievementExample", "strengths", "evidenceExample", "recommendationPurpose"]) f[k] = pick(k, "");
      f.relationship = pick("relationship", "Mentor");
      f.recommenderName = sig?.name ?? "";
      f.recommenderDesignation = sig?.title ?? "";
      f.recommenderEmail = pick("recommenderEmail", ctx.org.email ?? "");
      break;
    case "kpi_assessment": {
      const ratings = [1, 2, 3, 4, 5].map((n) => i[`kpi${n}Rating`]);
      const s = kpiScores(ratings);
      KPI_WEIGHTS.forEach((w, n) => {
        f[`kpi${n + 1}Weight`] = `${w}%`;
        f[`kpi${n + 1}Rating`] = ratings[n] ?? "";
        f[`kpi${n + 1}WeightedScore`] = s.points[n];
      });
      f.overallScore = s.overall;
      f.reviewDate = p(ctx.issueDate);
      f.reviewCycle = pick("reviewCycle", "Final");
      f.reviewStart = p(pick("reviewStart", startIso));
      f.reviewEnd = p(pick("reviewEnd", endIso && endIso < ctx.issueDate ? endIso : ctx.issueDate));
      for (const k of ["achievements", "improvementAreas", "nextTargets"]) f[k] = pick(k, "");
      f.reviewOutcome = pick("reviewOutcome", outcomeFor(s.total));
      f.reviewerName = sig?.name ?? "";
      f.reviewerDesignation = sig?.title ?? "";
      break;
    }
    case "project_submission":
      f.submissionDate = p(pick("submissionDate", ctx.issueDate));
      f.projectTitle = pick("projectTitle", ctx.project ?? "");
      f.projectId = i.projectId?.trim() ?? ""; // empty: the document number, filled when rendered
      f.projectSummary = pick("projectSummary", "");
      [1, 2, 3, 4].forEach((n) => {
        f[`deliverable${n}`] = pick(`deliverable${n}`, DEFAULT_DELIVERABLES[n - 1]);
        f[`deliverableRef${n}`] = pick(`deliverableRef${n}`, "");
        f[`deliverableStatus${n}`] = pick(`deliverableStatus${n}`, "");
      });
      f.projectResults = pick("projectResults", "");
      f.openItems = pick("openItems", "None");
      f.submissionStatus = pick("submissionStatus", "Accepted");
      f.reviewDate = p(ctx.issueDate);
      f.reviewRemarks = pick("reviewRemarks", "");
      f.reviewerName = sig?.name ?? "";
      f.reviewerDesignation = sig?.title ?? "";
      break;
  }
  return f;
}
