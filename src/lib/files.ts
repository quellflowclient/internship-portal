/**
 * Office-PC file names and folders (org_settings.file_patterns, local_files_root) and the academic-year label
 * used in them. Pure functions, safe in server and client code. Nothing is uploaded; the portal only prints paths.
 */
import type { DocType, MoneyCategory } from "./types";

export interface FilePatterns {
  fee?: string;
  refund?: string;
  stipend?: string;
  bonus?: string;
  other_in?: string;
  other_out?: string;
  /** Old setting, no longer used: records are filed by kind (DOC_FOLDER). */
  student_folder?: string;
}

const DEFAULT_PATTERNS: Required<Omit<FilePatterns, "student_folder">> = {
  fee: "FEE_{code}_{date}_{amount}.jpg",
  refund: "REF_{code}_{date}_{amount}.jpg",
  stipend: "STP_{code}_{month}_{amount}.jpg",
  bonus: "BON_{code}_{date}_{amount}.jpg",
  other_in: "OIN_{code}_{date}_{amount}.jpg",
  other_out: "OUT_{code}_{date}_{amount}.jpg",
};

/** "2627" → "2026-27" (the folder name used on the office PC); other labels unchanged. */
export function yearFolder(label: string | null | undefined): string {
  if (!label) return "";
  const m = /^(\d{2})(\d{2})$/.exec(label);
  return m ? `20${m[1]}-${m[2]}` : label;
}

/** Academic year folder name ("2026-27") for a moment, same rule as public.academic_year_label. */
export function academicYear(at: string | null | undefined, startMonth = 6, override?: string | null): string {
  const o = override?.trim();
  if (o) return yearFolder(o);
  const d = at ? new Date(at) : new Date();
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" })
    .format(Number.isNaN(d.getTime()) ? new Date() : d)
    .split("-")
    .map(Number);
  if (startMonth === 1) return String(y);
  const start = m < startMonth ? y - 1 : y;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** The exact screenshot file name, e.g. FEE_QF-2627-0016_2026-12-09_4999.jpg */
export function proofFileName(
  patterns: FilePatterns | null | undefined,
  e: { category: MoneyCategory; code: string; date?: string | null; month?: string | null; amount?: number | null },
): string {
  const p = patterns?.[e.category] || DEFAULT_PATTERNS[e.category];
  return p
    .replaceAll("{code}", e.code || "CODE")
    .replaceAll("{date}", e.date ? e.date.slice(0, 10) : "YYYY-MM-DD")
    .replaceAll("{month}", e.month ? e.month.slice(0, 7) : "YYYY-MM")
    .replaceAll("{amount}", e.amount ? String(e.amount) : "AMOUNT");
}

/* ---------- office-PC folders (docs/23 §19): one folder per kind of record, right under the records folder ---------- */

/** Sub-folder of the records folder for each issued document type. File names carry number, student code and name. */
export const DOC_FOLDER: Record<DocType, string> = {
  offer: "Offer Letters",
  tnc: "Agreements",
  consent: "Consent Forms",
  joining: "Joining Letters",
  certificate: "Internship Certificates",
  course_certificate: "Course Certificates",
  project_certificate: "Project Certificates",
  participation: "Participation Certificates",
  appreciation: "Appreciation Certificates",
  custom_certificate: "Other Certificates",
  experience: "Experience Letters",
  lor: "Recommendation Letters",
  kpi_assessment: "KPI Assessments",
  project_submission: "Project Submissions",
  timesheet: "Timesheets",
};
/** Payment screenshots (FEE_/REF_/STP_… file names). */
export const PAYMENTS_FOLDER = "Payment Proofs";
/** CV, ID copy, marksheet, form copy: filed by hand as <TYPE>_<student code>_<Name>.<ext>. */
export const APPLICATIONS_FOLDER = "Applications";

const withSlash = (p: string) => (/[\\/]$/.test(p) ? p : `${p}\\`);
const rootOf = (root: string | null | undefined) => (root?.trim() ? withSlash(root.trim()) : "");

/** <records folder>\Applications\ */
export function studentFolder(root: string | null | undefined): string {
  return `${rootOf(root)}${APPLICATIONS_FOLDER}\\`;
}

/** <records folder>\Payment Proofs\ */
export function paymentsFolder(root: string | null | undefined): string {
  return `${rootOf(root)}${PAYMENTS_FOLDER}\\`;
}

/**
 * Where an issued document's PDF is saved: <documents folder, else records folder>\<type folder>\ .
 * `segments` are the sub-folders the browser creates inside the folder the admin picked once.
 */
export function documentsFolder(
  documentsRoot: string | null | undefined,
  recordsRoot: string | null | undefined,
  type: DocType,
): { path: string; root: string; segments: string[] } {
  const root = rootOf(documentsRoot) || rootOf(recordsRoot);
  const segments = [DOC_FOLDER[type] ?? "Other Documents"];
  return { path: `${root}${segments.join("\\")}\\`, root, segments };
}
