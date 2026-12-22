import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ client: null as unknown, env: { NEXT_PUBLIC_SITE_URL: "https://internship.example" }, sender: "Portal <no-reply@example.com>" }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => mocks.client }));
vi.mock("@/lib/env", () => ({ publicEnv: () => mocks.env }));
vi.mock("@/server/digest", () => ({ DIGEST_FROM: mocks.sender }));
import { sendStudentWelcome } from "@/server/student-onboarding";

const make = (existing = false, state = "pending", lastSignIn: string | null = null) => {
  let linked = existing ? "auth-id" : null;
  const student = { id: "student-id", email: "student@example.com", phone: "+919876543210", full_name: "Family Honey", user_id: linked, state: "active" };
  const user = { id: "auth-id", email: student.email, last_sign_in_at: lastSignIn,
    app_metadata: { quellflow_welcome: { firstName: "Honey", mobilePrefix: "98", state } } };
  const createUser = vi.fn(async () => { linked = user.id; return { data: { user }, error: null }; });
  const getUserById = vi.fn(async () => ({ data: { user }, error: null }));
  const updateUserById = vi.fn(async () => ({ error: null }));
  const from = (table: string) => ({ select: (selection: string) => ({ eq: () => ({ maybeSingle: async () => ({
    data: table === "org_settings" ? { sender_name: null, sender_email: null } : selection === "user_id" ? { user_id: linked } : student, error: null,
  }) }) }) });
  mocks.client = { from, auth: { admin: { createUser, getUserById, updateUserById } } };
  return { createUser, getUserById, updateUserById, user };
};

beforeEach(() => { vi.stubEnv("RESEND_API_KEY", "example"); vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true }))); });
describe("student onboarding", () => {
  it("creates and links one account before sending the welcome email", async () => {
    const m = make();
    expect(await sendStudentWelcome("student-id", "Honey")).toEqual({ ok: true, message: "Welcome email sent." });
    expect(m.createUser).toHaveBeenCalledOnce();
    expect(m.updateUserById).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
  });
  it("does not reset existing accounts or re-send an already sent welcome", async () => {
    const m = make(true, "sent");
    expect((await sendStudentWelcome("student-id", "Honey")).ok).toBe(true);
    expect(m.createUser).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not send an initial password after the account has signed in", async () => {
    const m = make(true, "pending", "2027-01-01T00:00:00Z");
    expect((await sendStudentWelcome("student-id", "Honey")).ok).toBe(false);
    expect(m.createUser).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps email delivery pending when the provider rejects it", async () => {
    const m = make(); vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
    expect((await sendStudentWelcome("student-id", "Honey")).ok).toBe(false);
    expect(m.updateUserById).not.toHaveBeenCalled();
  });
});
