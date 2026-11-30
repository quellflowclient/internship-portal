/** Plan library rows (docs/22 §10), from the untyped Supabase client. */
export const PLANS_PATH = "/admin/plans";

export type BatchUse = "batches" | "reference";

export const USE_LABEL: Record<BatchUse, string> = { batches: "Runs batches", reference: "Reference only" };
export const USE_OPTIONS = (Object.keys(USE_LABEL) as BatchUse[]).map((value) => ({ value, label: USE_LABEL[value] }));

export interface LibraryPlan {
  id: string;
  duration_days: number;
  active: boolean;
  batch_use: BatchUse;
  share_enabled: boolean;
  share_token: string;
  summary: string | null;
  courses: { code: string; name: string; active: boolean } | null;
}

export const LIBRARY_SELECT = "id, duration_days, active, batch_use, share_enabled, share_token, summary, courses(code, name, active)";

/** Public page of a library plan (no dates, no fee). */
export const publicPath = (token: string) => `/p/${token}`;

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
