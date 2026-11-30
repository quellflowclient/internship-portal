/**
 * Programs (pricing tiers, docs/22 §11.1). Shared by Settings, Student 360, Payments and the student app.
 * The price is admin only: student screens read v_my_programs, which has no price column.
 */
import { inr } from "@/lib/utils";

export type ProgramProject = "none" | "ready_made" | "live";

export interface ProgramEntitlements {
  course_certificate?: boolean;
  internship_certificate?: boolean;
  project?: ProgramProject;
  mentor?: boolean;
  weekly_meeting?: boolean;
  task_tracking?: boolean;
  verified_timesheet?: boolean;
  experience_letter?: boolean;
}

/** public.programs (admin only). */
export interface Program {
  id: string;
  code: string;
  name: string;
  tagline: string | null;
  price_inr: number;
  badge: string | null;
  best_for: string | null;
  benefits: string[];
  entitlements: ProgramEntitlements;
  sort: number;
  active: boolean;
}

/** A program as offered in admin pickers. */
export type ProgramOption = Pick<Program, "id" | "code" | "name" | "price_inr" | "badge" | "active" | "sort">;

export const PROGRAM_OPTION_SELECT = "id, code, name, price_inr, badge, active, sort";

/** The on/off entitlements, in the order Settings lists them. */
export const ENTITLEMENT_FLAGS: { key: Exclude<keyof ProgramEntitlements, "project">; label: string }[] = [
  { key: "course_certificate", label: "Course completion certificate" },
  { key: "internship_certificate", label: "Internship certificate (if eligible)" },
  { key: "mentor", label: "Mentor support" },
  { key: "weekly_meeting", label: "Weekly progress meeting" },
  { key: "task_tracking", label: "Task tracking and review" },
  { key: "verified_timesheet", label: "Verified timesheet" },
  { key: "experience_letter", label: "Experience letter" },
];

export const PROJECT_OPTIONS: { value: ProgramProject; label: string }[] = [
  { value: "none", label: "None" },
  { value: "ready_made", label: "Ready-made" },
  { value: "live", label: "Live" },
];

/** "Complete Internship, ₹1,499, Most popular" (admin pickers only). */
export function programOptionLabel(p: Pick<ProgramOption, "name" | "price_inr" | "badge">): string {
  return [p.name, inr(p.price_inr), p.badge].filter(Boolean).join(", ");
}

/** Active programs first, by sort order (an inactive current program stays visible). */
export function sortPrograms<T extends { active: boolean; sort?: number; price_inr: number }>(list: T[]): T[] {
  return [...list].sort((a, b) => Number(b.active) - Number(a.active) || (a.sort ?? 0) - (b.sort ?? 0) || a.price_inr - b.price_inr);
}
