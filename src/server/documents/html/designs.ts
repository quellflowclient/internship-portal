/**
 * HTML document designs (docs/22 §12.5): which design file a document type uses and the fields the admin
 * types when issuing. Pure data, no server imports: the issue form (client) renders these inputs.
 *
 * Every other value printed on a design (student, enrolment, dates, signatory, organisation) comes from
 * the records and is frozen in documents.data.fields by the snapshot (src/server/documents/html/fields.ts).
 */
import type { DocType } from "@/lib/types";

export type InputKind = "text" | "textarea" | "date" | "select" | "rating";

export interface DesignInput {
  /** The data-field name in the design (also the form name, prefixed with "f_"). */
  key: string;
  label: string;
  kind: InputKind;
  required?: boolean;
  max?: number;
  options?: string[];
  /** What is printed when the field is left empty. */
  hint?: string;
  /** Not offered when one form issues the document for a whole batch (the value is about one student). */
  perStudent?: boolean;
}

/** Document types printed from an HTML design. Every other type keeps the pdfme layout (Canva background). */
export const HTML_DOC_TYPES: DocType[] = [
  "offer",
  "tnc",
  "joining",
  "certificate",
  "experience",
  "lor",
  "kpi_assessment",
  "project_submission",
];

export const isHtmlType = (t: DocType) => HTML_DOC_TYPES.includes(t);

/** Where a document opens: the HTML page (Save as PDF) for HTML designs, else the pdfme PDF. */
export const documentHref = (id: string, type: DocType, part?: "acceptance") =>
  isHtmlType(type) ? `/api/documents/${id}/view${part ? `?part=${part}` : ""}` : `/api/documents/${id}/pdf`;

/**
 * PDF file name: "QF-OFR-2627-AA-0001_QF-2627-0001_Riya-Shah.pdf" (document number, student code, name), so a search for
 * any of the three finds it. Drafts: "DRAFT_…". Without a student code: "QF-OFR-2627-AA-0001_Riya-Shah.pdf". Safe on Windows.
 */
export function docFileName(number: string | null | undefined, name: string | null | undefined, studentCode?: string | null): string {
  const clean = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9.-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  const who = clean((name ?? "").trim());
  const code = clean((studentCode ?? "").trim());
  return `${clean(number ?? "") || "DRAFT"}${code ? `_${code}` : ""}${who ? `_${who}` : ""}.pdf`;
}

/** Types an admin can issue for a whole batch in one go (each document is still its own draft, number and QR). */
export const BULK_DOC_TYPES: DocType[] = ["offer", "tnc", "consent", "joining", "certificate", "course_certificate"];

/** The design file (src/server/documents/html/templates/<key>.html) for a type. Stipend enrolments get the stipend variant. */
export function designKey(type: DocType, stipend = false): string | null {
  switch (type) {
    case "offer":
      return stipend ? "offer_letter_stipend_v2" : "offer_letter_v2";
    case "tnc":
      return "agreement";
    case "joining":
      return "joining";
    case "certificate":
      return "certificate_v2";
    case "experience":
      return "experience";
    case "lor":
      return "lor";
    case "kpi_assessment":
      return "kpi_assessment";
    case "project_submission":
      return "project_submission";
    default:
      return null;
  }
}

/** The acceptance letter printed from an accepted offer (same number and QR as the offer). */
export const acceptanceDesignKey = (stipend: boolean) => (stipend ? "offer_acceptance_stipend" : "offer_acceptance");

/**
 * Max lengths: every document prints on ONE A4 page (owner, 1 Dec). These caps are the worst case the designs were
 * checked with (long name and college, every field full); render.ts sets long text tighter (FIT_LENGTHS).
 */
const LONG = 400;
const MEDIUM = 300;
const SHORT = 120;
const MENTOR: DesignInput = { key: "mentorName", label: "Reporting mentor", kind: "text", max: 60, hint: "Empty: the batch coordinator" };
const DEPARTMENT: DesignInput = { key: "department", label: "Department", kind: "text", max: 60, hint: "Empty: Technology" };
const BRANCH: DesignInput = {
  key: "branch",
  label: "Branch or department of study",
  kind: "text",
  max: 80,
  perStudent: true,
  hint: "Empty: the course in the student's record",
};
/** "Sign by hand": the signature image is left out so the printed copy is signed in ink. */
export const HAND_SIGN = "Sign by hand";
const SIGNING: DesignInput = {
  key: "signing",
  label: "Signature",
  kind: "select",
  options: ["Signature image", HAND_SIGN],
  hint: "Empty: the signatory's signature image",
};
const DELIVERABLE_STATUS = ["Submitted", "Accepted", "Pending", "Not applicable"];

export const DEFAULT_DELIVERABLES = ["Final report and documentation", "Source code and work product", "Demo or presentation", "Testing and review evidence"];

/** KPI rows of the assessment design, in order; the weights are printed on the design and add up to 100. */
export const KPI_WEIGHTS = [25, 25, 20, 15, 15] as const;
export const KPI_LABELS = ["Delivery and timeliness", "Quality of work", "Learning and initiative", "Communication", "Professional conduct"];

const INPUTS: Partial<Record<DocType, DesignInput[]>> = {
  offer: [{ key: "acceptanceDeadline", label: "Accept by", kind: "date", hint: "Empty: 7 days after the issue date" }, BRANCH, SIGNING],
  tnc: [
    BRANCH,
    SIGNING,
    MENTOR,
    {
      key: "scope",
      label: "Responsibilities and scope",
      kind: "textarea",
      max: LONG,
      hint: "Empty: the tasks and project work of the assigned roadmap",
    },
    {
      key: "workArrangement",
      label: "Work location, mode and schedule",
      kind: "text",
      max: SHORT,
      hint: "Empty: online, as per the batch schedule",
    },
    {
      key: "compensationTerms",
      label: "Stipend or fee terms (no amounts)",
      kind: "textarea",
      max: 200,
      hint: "Empty: worded from the enrolment type. Amounts are never printed.",
    },
    { key: "noticeTerms", label: "Notice and termination", kind: "text", max: SHORT, hint: "Empty: 7 days' written notice by either party" },
  ],
  joining: [
    SIGNING,
    { key: "joiningDate", label: "Actual joining date", kind: "date", hint: "Empty: the start date of the enrolment" },
    DEPARTMENT,
    MENTOR,
    BRANCH,
  ],
  certificate: [BRANCH, SIGNING, { key: "mentorSigning", label: "Mentor signature", kind: "select", options: ["Signature image", HAND_SIGN], hint: "Choose hand signing or the mentor profile image" }],
  experience: [
    DEPARTMENT,
    MENTOR,
    { key: "workSummary", label: "Projects and responsibilities", kind: "textarea", required: true, max: LONG, perStudent: true },
    { key: "skills", label: "Skills, tools and areas of work", kind: "textarea", required: true, max: 200, perStudent: true },
    {
      key: "performanceSummary",
      label: "Performance and conduct",
      kind: "textarea",
      required: true,
      max: LONG,
      perStudent: true,
      hint: "Continues “During the engagement, …”, e.g. the intern was punctual and delivered every task on time",
    },
  ],
  lor: [
    { key: "relationship", label: "Your role towards the intern", kind: "text", max: 60, hint: "Empty: Mentor" },
    { key: "workSummary", label: "Assignments or projects you observed", kind: "textarea", required: true, max: LONG, perStudent: true },
    {
      key: "achievementExample",
      label: "A specific contribution",
      kind: "textarea",
      required: true,
      max: LONG,
      perStudent: true,
      hint: "Continues “In particular, …”",
    },
    { key: "strengths", label: "Strengths observed", kind: "textarea", required: true, max: 200, perStudent: true },
    {
      key: "evidenceExample",
      label: "Example that shows these strengths",
      kind: "textarea",
      required: true,
      max: LONG,
      perStudent: true,
      hint: "Continues “These qualities were evident in …”",
    },
    {
      key: "recommendationPurpose",
      label: "Recommended for",
      kind: "text",
      required: true,
      max: SHORT,
      perStudent: true,
      hint: "e.g. a full-time role in software development",
    },
    { key: "recommenderEmail", label: "Your official email", kind: "text", max: 80, hint: "Empty: the support email in Settings" },
    { key: "role", label: "Role (only without an enrolment)", kind: "text", max: 60, perStudent: true },
    { key: "startDate", label: "Start date (only without an enrolment)", kind: "date", perStudent: true },
    { key: "endDate", label: "End date (only without an enrolment)", kind: "date", perStudent: true },
  ],
  kpi_assessment: [
    { key: "reviewCycle", label: "Review cycle", kind: "select", options: ["Final", "Monthly"], hint: "Empty: Final" },
    { key: "reviewStart", label: "Review from", kind: "date", hint: "Empty: the start date of the enrolment" },
    { key: "reviewEnd", label: "Review to", kind: "date", hint: "Empty: the issue date or the end date, whichever is earlier" },
    ...KPI_LABELS.map(
      (label, i): DesignInput => ({ key: `kpi${i + 1}Rating`, label: `${label} (${KPI_WEIGHTS[i]}%)`, kind: "rating", required: true, perStudent: true }),
    ),
    { key: "achievements", label: "Key achievements", kind: "textarea", required: true, max: MEDIUM, perStudent: true },
    { key: "improvementAreas", label: "Improvement areas", kind: "textarea", required: true, max: MEDIUM, perStudent: true },
    { key: "nextTargets", label: "Next actions and targets", kind: "textarea", required: true, max: MEDIUM, perStudent: true },
    { key: "reviewOutcome", label: "Review outcome", kind: "text", max: 60, perStudent: true, hint: "Empty: worded from the overall score" },
  ],
  project_submission: [
    { key: "submissionDate", label: "Submission date", kind: "date", hint: "Empty: the issue date" },
    { key: "projectTitle", label: "Project title", kind: "text", max: 100, perStudent: true, hint: "Empty: the chosen project" },
    { key: "projectId", label: "Project ID", kind: "text", max: 40, perStudent: true, hint: "Empty: the document number" },
    MENTOR,
    { key: "projectSummary", label: "Project summary", kind: "textarea", required: true, max: LONG, perStudent: true },
    ...[1, 2, 3, 4].flatMap((n): DesignInput[] => [
      { key: `deliverable${n}`, label: `Deliverable ${n}`, kind: "text", max: 60, perStudent: true, hint: `Empty: ${DEFAULT_DELIVERABLES[n - 1]}` },
      { key: `deliverableRef${n}`, label: `Deliverable ${n}: link or reference`, kind: "text", max: SHORT, perStudent: true },
      { key: `deliverableStatus${n}`, label: `Deliverable ${n}: status`, kind: "select", options: DELIVERABLE_STATUS, perStudent: true },
    ]),
    { key: "projectResults", label: "Results", kind: "textarea", required: true, max: MEDIUM, perStudent: true },
    { key: "openItems", label: "Open items and handover", kind: "textarea", max: 200, perStudent: true, hint: "Empty: None" },
    {
      key: "submissionStatus",
      label: "Review status",
      kind: "select",
      options: ["Accepted", "Submitted", "Revision required"],
      perStudent: true,
      hint: "Empty: Accepted",
    },
    { key: "reviewRemarks", label: "Reviewer remarks", kind: "textarea", required: true, max: MEDIUM, perStudent: true },
  ],
};

/** The fields typed when issuing this type (empty list for designs that only use records; [] for pdfme types). */
export function inputsFor(type: DocType): DesignInput[] {
  return INPUTS[type] ?? [];
}

/** Allowed rating values (0–5 in half steps). */
export const RATING_VALUES = ["0", "0.5", "1", "1.5", "2", "2.5", "3", "3.5", "4", "4.5", "5"];

/** Money never goes on a document (docs/21 §3): ₹, Rs, INR or "/-" in a typed field is refused. */
export const MONEY_PATTERN = /₹|\bRs\.?\s*\d|\bINR\b|\d\s*\/-/i;

/**
 * Cleans the typed fields of a type: only known keys, trimmed, within length; dates as YYYY-MM-DD,
 * ratings and selects from their lists. Returns the clean map and the first problem (field key + message).
 */
export function cleanInputs(
  type: DocType,
  raw: Record<string, unknown>,
): { inputs: Record<string, string>; error: { key: string; message: string } | null } {
  const inputs: Record<string, string> = {};
  let error: { key: string; message: string } | null = null;
  const flag = (key: string, message: string) => {
    error ??= { key, message };
  };
  for (const spec of inputsFor(type)) {
    const v = raw[spec.key];
    const value = typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "";
    if (!value) continue;
    if (spec.kind === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      flag(spec.key, `${spec.label}: pick a date`);
      continue;
    }
    if (spec.kind === "rating" && !RATING_VALUES.includes(value)) {
      flag(spec.key, `${spec.label}: pick a rating from 0 to 5`);
      continue;
    }
    if (spec.kind === "select" && !(spec.options ?? []).includes(value)) {
      flag(spec.key, `${spec.label}: pick one of the options`);
      continue;
    }
    const max = spec.max ?? 200;
    if (value.length > max) {
      flag(spec.key, `${spec.label}: at most ${max} characters`);
      continue;
    }
    if (MONEY_PATTERN.test(value)) {
      flag(spec.key, `${spec.label}: amounts are never printed on documents. Write “as per the agreed terms”.`);
      continue;
    }
    inputs[spec.key] = value;
  }
  return { inputs, error };
}

/** The required fields still empty (checked before issue; a draft may be previewed with gaps). */
export function missingInputs(type: DocType, inputs: Record<string, string> | null | undefined): DesignInput[] {
  return inputsFor(type).filter((s) => s.required && !inputs?.[s.key]?.trim());
}
