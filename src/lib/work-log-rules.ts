import { z } from "zod";

/** The same content limits apply to the student portal and integrations. */
export const workLogSummary = z.string().trim()
  .min(20, "Write at least 20 characters about what you learned and did")
  .max(2000, "Keep it under 2000 characters");

export const workLogHoursMessage = "Hours must be 0 to 16, in half hours (for example 2.5)";

export function validWorkLogHours(hours: number): boolean {
  return Number.isFinite(hours) && hours >= 0 && hours <= 16 && Math.round(hours * 2) === hours * 2;
}

export const workLogHours = z.number().min(0).max(16).refine(validWorkLogHours, workLogHoursMessage);
