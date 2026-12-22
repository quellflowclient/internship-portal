"use server";

/**
 * Settings (docs/19 §7 "Settings"). Organisation, rules and users are owner-only (RLS: org_settings and
 * role changes are owner-write); programs and prices can be changed by any admin (RLS: programs admin update).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertAdmin, assertOwner } from "@/server/guard";
import { done, fail, fromDb, fromZod, type ActionResult } from "@/server/result";
import { emailSchema, formToObject, optionalEmail, optionalText, optionalUrl, requiredText, uuid } from "@/lib/validators";
import { toE164India } from "@/lib/phone";

const PATH = "/admin/settings";

/* ---------- Organisation ---------- */
const optionalIndianPhone = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (v === "") return null;
    if (!/^[6-9][0-9]{9}$/.test(v)) {
      ctx.addIssue({ code: "custom", message: "Enter exactly 10 Indian mobile digits" });
      return z.NEVER;
    }
    const e = toE164India(v);
    if (!e) {
      ctx.addIssue({ code: "custom", message: "Enter a 10-digit Indian mobile number" });
      return z.NEVER;
    }
    return e;
  })
  .nullish();

const orgSchema = z.object({
  org_name: requiredText(200, "Legal name"),
  website: optionalUrl,
  contact_email: optionalEmail,
  support_whatsapp: optionalIndianPhone,
  contact_phone: optionalIndianPhone,
  tagline: optionalText(80),
  verify_base_url: optionalUrl,
  address: optionalText(500),
});

export async function updateOrg(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertOwner();
  const parsed = orgSchema.safeParse(formToObject(fd));
  if (!parsed.success) return fromZod(parsed.error);
  const v = parsed.data;
  const { data, error } = await supabase
    .from("org_settings")
    .update({
      org_name: v.org_name,
      website: v.website ?? null,
      contact_email: v.contact_email ?? null,
      support_whatsapp: v.support_whatsapp ?? null,
      contact_phone: v.contact_phone ?? null,
      tagline: v.tagline ?? null,
      verify_base_url: v.verify_base_url ? v.verify_base_url.replace(/\/+$/, "") : null,
      address: v.address ?? null,
    })
    .eq("id", 1)
    .select("id");
  if (error) return fromDb(error);
  if (!data?.length) return fail("You don’t have permission to do this.");
  revalidatePath(PATH);
  return done("Organisation details saved");
}

/* ---------- Daily digest email (docs/22 Step G). Goes to every active admin when RESEND_API_KEY is set. ---------- */
export async function updateDigest(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertOwner();
  const on = fd.get("digest_enabled") === "on";
  const { data, error } = await supabase.from("org_settings").update({ digest_enabled: on }).eq("id", 1).select("id");
  if (error) return fromDb(error);
  if (!data?.length) return fail("You don’t have permission to do this.");
  revalidatePath(PATH);
  revalidatePath("/admin");
  return done(on ? "Daily digest email is on" : "Daily digest email is off");
}

/* ---------- Local files and rules ---------- */
const pct = (label: string) =>
  z.coerce.number({ message: `${label} must be a number` }).int(`${label} must be a whole number`).min(0, `${label} must be 0 to 100`).max(100, `${label} must be 0 to 100`);

const rulesSchema = z.object({
  local_files_root: requiredText(300, "Root folder"),
  documents_root: optionalText(300),
  min_attendance_pct: pct("Minimum attendance"),
  min_task_pct: pct("Minimum tasks done"),
  min_eod_pct: pct("Minimum daily reports"),
  stipend_pay_by_day: z.coerce
    .number({ message: "Pay-by day must be a number" })
    .int("Pay-by day must be a whole number")
    .min(1, "Pay-by day must be 1 to 28")
    .max(28, "Pay-by day must be 1 to 28"),
  holidays: z
    .string()
    .optional()
    .transform((raw, ctx) => {
      const parts = (raw ?? "")
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const bad = parts.filter((p) => !isRealDate(p));
      if (bad.length) {
        ctx.addIssue({ code: "custom", message: `Use YYYY-MM-DD dates. Not valid: ${bad.slice(0, 3).join(", ")}` });
        return z.NEVER;
      }
      return [...new Set(parts)].sort();
    }),
});

function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export async function updateRules(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertOwner();
  const parsed = rulesSchema.safeParse(formToObject(fd));
  if (!parsed.success) return fromZod(parsed.error);
  const v = parsed.data;
  const { data, error } = await supabase
    .from("org_settings")
    .update({
      local_files_root: v.local_files_root,
      documents_root: v.documents_root ?? null,
      min_attendance_pct: v.min_attendance_pct,
      min_task_pct: v.min_task_pct,
      min_eod_pct: v.min_eod_pct,
      stipend_pay_by_day: v.stipend_pay_by_day,
      holidays: v.holidays,
    })
    .eq("id", 1)
    .select("id");
  if (error) return fromDb(error);
  if (!data?.length) return fail("You don’t have permission to do this.");
  revalidatePath(PATH);
  revalidatePath("/admin", "layout");
  return done("Files and rules saved");
}

/* ---------- Programs and pricing (docs/22 §11.1). Any admin (RLS: programs admin write). ---------- */
const checked = z.string().optional().transform((v) => v === "on");

const programSchema = z.object({
  id: uuid,
  name: requiredText(80, "Name"),
  tagline: optionalText(200),
  price_inr: z
    .string()
    .trim()
    .min(1, "Enter the price in rupees")
    .transform((v) => Number(v.replace(/[₹,\s]/g, "")))
    .pipe(z.number({ message: "Enter the price in rupees" }).int("Whole rupees only").min(0, "Price cannot be negative").max(10_000_000, "Price is too high")),
  badge: optionalText(40),
  best_for: optionalText(300),
  benefits: z
    .string()
    .optional()
    .transform((v) => (v ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean))
    .pipe(z.array(z.string().max(200, "Keep each benefit under 200 characters")).max(30, "Up to 30 benefits")),
  project: z.enum(["none", "ready_made", "live"], { message: "Pick the project option" }),
  course_certificate: checked,
  internship_certificate: checked,
  mentor: checked,
  weekly_meeting: checked,
  task_tracking: checked,
  verified_timesheet: checked,
  experience_letter: checked,
  active: checked,
});

export async function updateProgram(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase } = await assertAdmin();
  const parsed = programSchema.safeParse(formToObject(fd));
  if (!parsed.success) return fromZod(parsed.error);
  const v = parsed.data;
  const { data, error } = await supabase
    .from("programs")
    .update({
      name: v.name,
      tagline: v.tagline ?? null,
      price_inr: v.price_inr,
      badge: v.badge ?? null,
      best_for: v.best_for ?? null,
      benefits: v.benefits,
      entitlements: {
        course_certificate: v.course_certificate,
        internship_certificate: v.internship_certificate,
        project: v.project,
        mentor: v.mentor,
        weekly_meeting: v.weekly_meeting,
        task_tracking: v.task_tracking,
        verified_timesheet: v.verified_timesheet,
        experience_letter: v.experience_letter,
      },
      active: v.active,
    })
    .eq("id", v.id)
    .select("id");
  if (error) return fromDb(error);
  if (!data?.length) return fail("This program was not found. Reload the page.");
  revalidatePath(PATH);
  revalidatePath("/admin/students", "layout");
  return done("Program saved");
}

/* ---------- Users ---------- */
const inviteSchema = z.object({ email: emailSchema });

export async function inviteAdmin(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase, profile } = await assertOwner();
  const parsed = inviteSchema.safeParse(formToObject(fd));
  if (!parsed.success) return fromZod(parsed.error);
  const { email } = parsed.data;

  const { data: existing } = await supabase.from("profiles").select("id, role").eq("email", email).maybeSingle<{ id: string; role: string }>();
  if (existing) {
    return fail("This person already has an account. Open them in the list and change their role instead.", {
      email: "Already has an account",
    });
  }

  const { error } = await supabase.from("invitations").insert({ email, role: "admin", invited_by: profile.id });
  if (error) {
    if (error.code === "23505") return fail("There is already a pending invitation for this email.", { email: "Already invited" });
    return fromDb(error);
  }
  revalidatePath(PATH);
  return done(`Invitation saved. ${email} becomes an admin on first sign-in.`, { redirectTo: `${PATH}?sec=users` });
}

export async function revokeInvitation(id: string): Promise<ActionResult> {
  const { supabase } = await assertOwner();
  if (!uuid.safeParse(id).success) return fail("This invitation was not found.");
  const { data, error } = await supabase
    .from("invitations")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .is("accepted_at", null)
    .is("revoked_at", null)
    .select("id");
  if (error) return fromDb(error);
  if (!data?.length) return fail("This invitation was already used or cancelled.");
  revalidatePath(PATH);
  return done("Invitation cancelled");
}

const roleSchema = z.object({
  profile_id: uuid,
  role: z.enum(["admin", "student"], { message: "Choose a role" }),
  active: z.string().optional().transform((v) => v === "on"),
  owner: z.string().optional().transform((v) => v === "on"),
});

export async function setUserRole(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const { supabase, profile } = await assertOwner();
  const parsed = roleSchema.safeParse(formToObject(fd));
  if (!parsed.success) return fromZod(parsed.error);
  const v = parsed.data;
  if (v.profile_id === profile.id) return fail("You cannot change your own role, owner flag or access.");
  if (v.owner && v.role !== "admin") return fail("Only an admin can be an owner.", { owner: "Choose Admin to make this person an owner" });

  const { error } = await supabase.rpc("admin_set_user_role", {
    p_profile: v.profile_id,
    p_role: v.role,
    p_active: v.active,
    p_owner: v.owner,
  });
  if (error) {
    if (/own role/i.test(error.message)) return fail("You cannot change your own role, owner flag or access.");
    if (/owner accounts/i.test(error.message)) return fail("Only an owner can change an owner account.");
    if (/not found/i.test(error.message)) return fail("This account was not found.");
    return fromDb(error);
  }
  revalidatePath(PATH);
  return done("Access updated");
}
