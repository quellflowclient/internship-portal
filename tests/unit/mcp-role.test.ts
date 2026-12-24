import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ role: "student", active: true, user: "user-1" as string | null, audience: "https://portal.example/api/mcp", scope: "portal", client: "client-1" as string | null, reportUpdate: null as Record<string, unknown> | null, reportFails: false, revalidated: [] as string[] }));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => { state.revalidated.push(path); } }));
vi.mock("@/lib/env", () => ({ publicEnv: () => ({ NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_KEY: "test-publishable-key-123456" }) }));
vi.mock("@/server/mcp-oauth/issuer", () => ({ oauthIssuer: () => "https://portal.example/api/oauth" }));
vi.mock("@supabase/server", () => ({ withOAuthProtectedResource: () => ({}) }));
vi.mock("@supabase/server/middleware/required-claims", () => ({ withRequiredClaims: () => ({}) }));
vi.mock("@supabase/middleware", () => ({ pipeline: (_middleware: unknown, handler: (request: Request, context: unknown) => Promise<Response>) => (request: Request) => handler(request, {
  jwtClaims: { sub: state.user, aud: ["authenticated", state.audience], client_id: state.client, role: "authenticated", scope: state.scope },
}) }));
vi.mock("@/server/mcp-oauth/supabase-client", () => ({ createMcpSupabaseClient: async () => ({ rpc: async () => ({ data: { correct: true, explanation: "private" }, error: null }), from: (table: string) => table === "daily_reports" ? {
    select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "report-1" }, error: null }) }) }) }),
    update: (values: Record<string, unknown>) => { state.reportUpdate = values; return { eq: () => ({ select: () => ({ single: async () => state.reportFails ? { data: null, error: { code: "42501" } } : { data: { id: "report-1", report_date: "2026-12-01" }, error: null } }) }) }; },
  } : ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: state.role, is_active: state.active, full_name: "User" }, error: null }) }) }) }) }) }));

import { POST } from "@/app/api/mcp/[[...path]]/route";

async function tools() {
  const response = await POST(new Request("https://portal.example/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) }));
  const body = response.status === 200 ? await response.json() : null;
  return { response, body };
}

describe("portal MCP role boundary", () => {
  beforeEach(() => { vi.stubEnv("MCP_ENABLED", "true"); state.role = "student"; state.active = true; state.user = "user-1"; state.audience = "https://portal.example/api/mcp"; state.scope = "portal"; state.client = "client-1"; state.reportUpdate = null; state.reportFails = false; state.revalidated = []; });
  it("stays unavailable when MCP is disabled", async () => { vi.stubEnv("MCP_ENABLED", "false"); expect((await tools()).response.status).toBe(404); });
  it("rejects a token that was not granted portal access", async () => {
    state.scope = "openid";
    expect((await tools()).response.status).toBe(401);
  });
  it("exposes student tools without admin tools", async () => {
    const { body } = await tools();
    const names = body.result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toContain("mark_my_attendance");
    expect(names).not.toContain("list_students");
    expect(names).not.toContain("update_task_status");
    expect(names).not.toContain("create_internship_project");
  });
  it("exposes admin tools without student write tools", async () => {
    state.role = "admin";
    const { body } = await tools();
    const names = body.result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toContain("list_students");
    expect(names).toContain("update_task_status");
    expect(names).toContain("create_internship_project");
    expect(body.result.tools.find((tool: { name: string }) => tool.name === "create_internship_project").annotations.readOnlyHint).toBe(false);
    expect(names).not.toContain("mark_my_attendance");
  });
  it("rejects inactive profiles", async () => {
    state.active = false;
    const response = await POST(new Request("https://portal.example/api/mcp", { method: "POST" }));
    expect(response.status).toBe(403);
  });
  it("rejects tokens without an OAuth client or for a different resource", async () => {
    state.client = null;
    expect((await POST(new Request("https://portal.example/api/mcp", { method: "POST" }))).status).toBe(401);
    state.client = "client-1";
    state.audience = "https://other.example/api/mcp";
    expect((await POST(new Request("https://portal.example/api/mcp", { method: "POST" }))).status).toBe(401);
  });
  it("does not execute an admin action requested by a student", async () => {
    const response = await POST(new Request("https://portal.example/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "update_task_status", arguments: { task_id: "00000000-0000-4000-8000-000000000001", status: "done" } } }) }));
    const body = await response.json();
    expect(body.result?.isError === true || !!body.error).toBe(true);
  });
  it("rejects an invalid batch weekday before making a database call", async () => {
    state.role = "admin";
    const response = await POST(new Request("https://portal.example/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "create_batch", arguments: { course_plan_id: "00000000-0000-4000-8000-000000000001", start_date: "2027-01-01", capacity: 6, session_time: null, schedule_days: [0] } } }) }));
    const body = await response.json();
    expect(body.result?.isError === true || !!body.error).toBe(true);
  });
  it("rejects work-log hours outside half-hour increments", async () => {
    const response = await POST(new Request("https://portal.example/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "submit_my_work_log", arguments: { enrollment_id: "00000000-0000-4000-8000-000000000001", report_date: "2027-01-01", summary: "A valid work description", hours: 3.1, blockers: null } } }) }));
    const body = await response.json();
    expect(body.result?.isError === true || !!body.error).toBe(true);
  });
  it("returns only the practice check result, matching the student portal", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const response = await POST(new Request("https://portal.example/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "check_my_practice_answer", arguments: { enrollment_id: id, question_id: id, option_id: id } } }) }));
    const body = await response.json();
    expect(JSON.parse(body.result.content[0].text)).toEqual({ correct: true });
  });
  it("preserves existing linked items and links when updating a work log", async () => {
    const response = await POST(new Request("https://portal.example/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "submit_my_work_log", arguments: { enrollment_id: "00000000-0000-4000-8000-000000000001", report_date: "2026-12-01", summary: "Implemented the login page and tested it", hours: 3.5, blockers: null } } }) }));
    const body = await response.json();
    expect(body.result.isError).not.toBe(true);
    expect(state.reportUpdate).toEqual({ summary: "Implemented the login page and tested it", hours: 3.5, blockers: null });
    expect(state.revalidated).toEqual(["/student", "/admin/batches/[code]"]);
  });
  it("reports a rejected work log as an error without revalidating pages", async () => {
    state.reportFails = true;
    const response = await POST(new Request("https://portal.example/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "submit_my_work_log", arguments: { enrollment_id: "00000000-0000-4000-8000-000000000001", report_date: "2026-12-01", summary: "Implemented the login page and tested it", hours: 3.5, blockers: null } } }) }));
    const body = await response.json();
    expect(body.result.isError).toBe(true);
    expect(state.revalidated).toEqual([]);
  });
});
