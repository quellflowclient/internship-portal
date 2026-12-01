import type { DocType } from "@/lib/types";
import { cleanInputs } from "@/server/documents/html/designs";
import { saveDraft, type IssueCtx } from "@/server/documents/issue";

/** Made as drafts as soon as a student is assigned (docs/19 §7: Assign → offer / T&C / consent drafts). */
const ONBOARDING: DocType[] = ["offer", "tnc", "consent"];

/**
 * Drafts the onboarding documents for the student's newest open enrolment, skipping any type that already
 * has a draft or an issued copy. A convenience only: it never throws, so the assignment itself always stands.
 * Typed fields (e.g. accept-by date) stay empty; the admin fills them in the draft before issuing.
 */
export async function makeOnboardingDrafts(ctx: IssueCtx, studentId: string): Promise<number> {
  try {
    const { data: en } = await ctx.supabase
      .from("enrollments")
      .select("id")
      .eq("student_id", studentId)
      .in("status", ["assigned", "active"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const enrollmentId = (en as { id: string } | null)?.id;
    if (!enrollmentId) return 0;
    const { data: docs } = await ctx.supabase
      .from("documents")
      .select("type")
      .eq("enrollment_id", enrollmentId)
      .in("type", ONBOARDING)
      .in("status", ["draft", "issued", "accepted"]);
    const have = new Set(((docs ?? []) as { type: DocType }[]).map((d) => d.type));
    let made = 0;
    for (const type of ONBOARDING) {
      if (have.has(type)) continue;
      const { inputs } = cleanInputs(type, {});
      const saved = await saveDraft(ctx, {
        type,
        studentId,
        enrollmentId,
        projectId: null,
        body: null,
        eventTitle: null,
        eventDates: null,
        issueNote: null,
        signatoryId: null,
        inputs,
      });
      if (saved.ok) made++;
    }
    return made;
  } catch {
    return 0;
  }
}

export const onboardingNote = (made: number) =>
  made ? ` Offer, agreement and consent drafts are ready in Documents (${made}).` : "";
