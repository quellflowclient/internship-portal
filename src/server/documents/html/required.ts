/**
 * Data a design prints from the records (student profile, enrolment, batch, signatory, earlier documents).
 * A document is not issued while any of these is empty: the admin is told what is missing and where to fill it.
 * Typed fields (Accept by, KPI ratings …) are checked separately by missingInputs().
 */
import { designFields } from "./render";

export interface MissingData {
  field: string;
  /** What is missing, in plain words. */
  label: string;
  /** Where to fill it. */
  fix: string;
}

const STUDENT = "Students → the student → Edit";
const SIGN = "pick who signs in “Signed by” (Settings → Signatories)";

/** data-field → [label, where to fill it]. Fields not listed here are optional or typed when issuing. */
export const RECORD_FIELDS: Record<string, [string, string]> = {
  candidateName: ["Student name", STUDENT],
  candidateEmail: ["Student email", STUDENT],
  candidatePhone: ["Student mobile", STUDENT],
  collegeEnrollmentNumber: ["College enrollment number", STUDENT],
  residentialAddress: ["Residential address", STUDENT],
  workingSchedule: ["Working schedule", "Batch → Overview → Edit → Session time"],
  college: ["College", STUDENT],
  branch: ["Course or branch of study", `${STUDENT} (Course), or type “Branch or department of study” here`],
  role: ["Role", "pick the enrolment (the role comes from the batch course), or type the role"],
  startDate: ["Start date", "pick the enrolment"],
  endDate: ["End date", "pick the enrolment"],
  duration: ["Duration", "pick the enrolment"],
  issueDate: ["Issue date", "issue the document again"],
  signatoryName: ["Signatory", SIGN],
  signatoryTitle: ["Signatory title", SIGN],
  reviewerName: ["Reviewer", SIGN],
  reviewerDesignation: ["Reviewer title", SIGN],
  recommenderName: ["Recommender", SIGN],
  recommenderDesignation: ["Recommender title", SIGN],
  recommenderEmail: ["Recommender email", "Settings → Organisation (email), or type it"],
  mentorName: ["Reporting mentor", "set the batch mentor, or type “Reporting mentor”"],
  mentorTitle: ["Mentor title", "Settings → Signatories → mentor"],
  offerId: ["Offer letter number", "issue the offer letter of this enrolment first"],
  projectTitle: ["Project title", "pick the project, or type “Project title”"],
  orgName: ["Organisation name", "Settings → Organisation"],
};

/** Filled when the document is rendered (number, QR, signatures, acceptance), never checked here. */
const RENDER_TIME = new Set(["documentId", "verificationQr", "authorizedSignature", "reviewerSignature", "candidateSignature", "mentorSignature", "acceptanceDate"]);

/** The record data `design` prints that is still empty in `fields`, in the order of the design. */
export function missingData(design: string, fields: Record<string, string>): MissingData[] {
  const out: MissingData[] = [];
  for (const field of designFields(design)) {
    if (RENDER_TIME.has(field)) continue;
    // The offer prints its own number when rendered.
    if (field === "offerId" && design.startsWith("offer_letter")) continue;
    const spec = RECORD_FIELDS[field];
    if (spec && !(fields[field] ?? "").trim()) out.push({ field, label: spec[0], fix: spec[1] });
  }
  return out;
}

/** "Fill in before issuing: College (Students → …); Offer letter number (issue the offer …)." */
export function missingDataMessage(missing: MissingData[]): string {
  return `Fill in before issuing: ${missing.map((m) => `${m.label} (${m.fix})`).join("; ")}.`;
}
