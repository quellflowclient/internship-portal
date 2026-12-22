import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { publicEnv } from "@/lib/env";
import { initialStudentPassword, studentWelcomeEmail } from "@/lib/student-welcome";
import { DIGEST_FROM } from "@/server/digest";

type WelcomeMeta = { firstName: string; mobilePrefix: string; state: "pending" | "sent" };
type Outcome = { ok: true; message: string } | { ok: false; message: string };

/** Admin guard belongs at each calling action. Never logs credentials or email contents. */
export async function sendStudentWelcome(studentId: string, firstName: string): Promise<Outcome> {
  if (!process.env.RESEND_API_KEY) return { ok: false, message: "Welcome email is not configured. Retry after the mail service is configured." };
  let site: string;
  try {
    const base = publicEnv().NEXT_PUBLIC_SITE_URL;
    if (!base || new URL(base).protocol !== "https:") throw new Error("site");
    site = base.replace(/\/+$/, "");
  } catch { return { ok: false, message: "A secure portal URL is not configured." }; }
  const admin = createAdminClient();
  const { data: raw, error: studentError } = await admin.from("students").select("id,email,phone,full_name,user_id,state").eq("id", studentId).maybeSingle();
  const student = raw as { id: string; email: string; phone: string; full_name: string; user_id: string | null; state: string } | null;
  if (studentError || !student || student.state !== "active") return { ok: false, message: "Active student not found." };
  let password: string;
  try { password = initialStudentPassword(firstName, student.phone); }
  catch { return { ok: false, message: "Enter a single first name and a valid mobile number." }; }
  let user;
  if (student.user_id) {
    const result = await admin.auth.admin.getUserById(student.user_id);
    if (result.error || !result.data.user) return { ok: false, message: "The linked account could not be checked." };
    user = result.data.user;
  } else {
    const result = await admin.auth.admin.createUser({ email: student.email, password, email_confirm: true,
      user_metadata: { full_name: student.full_name },
      app_metadata: { quellflow_welcome: { firstName, mobilePrefix: student.phone.replace(/^\+91/, "").slice(0, 2), state: "pending" } satisfies WelcomeMeta } });
    if (result.error || !result.data.user) return { ok: false, message: "Account creation failed or an account with this email already exists. Check the account before retrying." };
    user = result.data.user;
  }
  const meta = user.app_metadata?.quellflow_welcome as WelcomeMeta | undefined;
  if (!meta || !["pending", "sent"].includes(meta.state) || user.email?.toLowerCase() !== student.email.toLowerCase())
    return { ok: false, message: "This account was not created by this welcome flow. No password was changed." };
  if (meta.state === "sent") return { ok: true, message: "Welcome email was already sent." };
  if (user.last_sign_in_at) return { ok: false, message: "This account has already signed in. Use password recovery instead of sending an initial password." };
  try {
    if (!/^[6-9][0-9]$/.test(meta.mobilePrefix)) throw new Error("Invalid prefix");
    password = initialStudentPassword(meta.firstName, `${meta.mobilePrefix}00000000`);
  }
  catch { return { ok: false, message: "Saved welcome details are invalid; check the account." }; }
  const linked = await admin.from("students").select("user_id").eq("id", student.id).maybeSingle();
  if (linked.error || linked.data?.user_id !== user.id) return { ok: false, message: "Account linking could not be verified. No email was sent." };
  const org = await admin.from("org_settings").select("sender_name,sender_email,contact_email").eq("id", 1).maybeSingle();
  if (org.error) return { ok: false, message: "Sender settings could not be checked." };
  const sender = org.data?.sender_email ? `${org.data.sender_name || "Quellflow"} <${org.data.sender_email}>` : DIGEST_FROM;
  const mail = studentWelcomeEmail({ firstName: meta.firstName, email: student.email, password, setupUrl: `${site}/account/password`, contactEmail: org.data?.contact_email });
  let sent: Response;
  try {
    sent = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json", "Idempotency-Key": `student-welcome-${user.id}` },
      body: JSON.stringify({ from: sender, ...(org.data?.contact_email ? { reply_to: org.data.contact_email } : {}), to: [student.email], ...mail }), signal: AbortSignal.timeout(10000) });
  } catch { return { ok: false, message: "Email delivery could not be confirmed. Retry from the student profile." }; }
  if (!sent.ok) return { ok: false, message: "Email provider did not accept the message. Retry from the student profile." };
  const saved = await admin.auth.admin.updateUserById(user.id, { app_metadata: { ...user.app_metadata, quellflow_welcome: { ...meta, state: "sent" } } });
  if (saved.error) return { ok: false, message: "Email was accepted, but its delivery status could not be saved. Check before retrying." };
  return { ok: true, message: "Welcome email sent." };
}
