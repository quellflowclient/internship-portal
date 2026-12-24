import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { pipeline } from "@supabase/middleware";
import { withOAuthProtectedResource } from "@supabase/server";
import { withRequiredClaims } from "@supabase/server/middleware/required-claims";
import { z } from "zod";
import { publicEnv } from "@/lib/env";
import { todayIST } from "@/lib/utils";
import { workLogHours, workLogSummary } from "@/lib/work-log-rules";
import { revalidatePath } from "next/cache";
import { oauthIssuer } from "@/server/mcp-oauth/issuer";
import { createMcpSupabaseClient } from "@/server/mcp-oauth/supabase-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function handle(request: Request) {
  if (process.env.MCP_ENABLED !== "true") return new Response("Not found", { status: 404 });
  const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_KEY: key } = publicEnv();
  const issuer = oauthIssuer();
  const origin = new URL(issuer).origin;
  const resource = `${origin}/api/mcp`;
  if (new URL(request.url).pathname === "/api/mcp/oauth-protected-resource" && request.method === "GET") {
    return Response.json({ resource, authorization_servers: [issuer], scopes_supported: ["portal"], bearer_methods_supported: ["header"] }, { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" } });
  }
  const serve = pipeline(
    [withOAuthProtectedResource({ resourceServer: resource, authorizationServer: issuer }),
      withRequiredClaims({ issuer, audience: resource, jwks: new URL(`${issuer}/jwks`) })],
    async (req, ctx) => {
      const userId = ctx.jwtClaims.sub;
      if (typeof userId !== "string" || !userId) return new Response("Unauthorized", { status: 401 });
      const audience = ctx.jwtClaims?.aud;
      const clientId = ctx.jwtClaims?.client_id;
      const scope = ctx.jwtClaims?.scope;
      if (ctx.jwtClaims?.role !== "authenticated" || typeof scope !== "string" || !scope.split(" ").includes("portal") || typeof clientId !== "string" || !clientId || !(Array.isArray(audience) ? audience.includes(resource) : audience === resource)) {
        return new Response("Token is not authorized for this MCP resource", { status: 401 });
      }
      const supabase = await createMcpSupabaseClient(url, key, userId);
      const { data: profile, error: profileError } = await supabase.from("profiles").select("role, is_active, full_name").eq("id", userId).maybeSingle();
      if (profileError || !profile?.is_active || !["admin", "student"].includes(profile.role)) return new Response("Forbidden", { status: 403 });
      const server = new McpServer({ name: "Quellflow Internship Portal", version: "0.1.0" });
      const output = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
      server.registerTool("my_portal_account", { description: "Show the signed-in portal account and role.", annotations: { readOnlyHint: true } }, async () => output({ name: profile.full_name, role: profile.role }));
      if (profile.role === "student") {
        server.registerTool("my_enrollments", { description: "List only your internship enrollments.", annotations: { readOnlyHint: true } }, async () => {
          const { data, error } = await supabase.from("v_my_enrollments").select("enrollment_id,status,start_date,end_date,batch_code,course_name,attendance_pct").order("start_date", { ascending: false });
          if (error) throw new Error("Could not read enrollments");
          return output(data);
        });
        server.registerTool("my_plan", { description: "Read your published roadmap for an enrollment from my_enrollments.", inputSchema: { enrollment_id: z.string().uuid() }, annotations: { readOnlyHint: true } }, async ({ enrollment_id }) => {
          const { data, error } = await supabase.rpc("get_my_plan", { p_enrollment: enrollment_id });
          if (error) throw new Error("Could not read the plan");
          return output(data);
        });
        server.registerTool("my_today", { description: "Read your daily learning, attendance, project tasks and report for one enrollment.", inputSchema: { enrollment_id: z.string().uuid(), day: z.iso.date().optional() }, annotations: { readOnlyHint: true } }, async ({ enrollment_id, day }) => {
          const { data, error } = await supabase.rpc("get_my_today", { p_enrollment: enrollment_id, p_day: day ?? null });
          if (error) throw new Error("Could not read daily information");
          return output(data);
        });
        server.registerTool("my_projects", { description: "List projects assigned to your student account.", annotations: { readOnlyHint: true } }, async () => {
          const { data, error } = await supabase.from("v_my_projects").select("id,code,name,status,description,batch_code,github_url,demo_url,docs_url").limit(50);
          if (error) throw new Error("Could not read projects");
          return output(data);
        });
        server.registerTool("my_documents", { description: "List your issued portal documents; open them in the portal to review and sign.", annotations: { readOnlyHint: true } }, async () => {
          const { data, error } = await supabase.from("documents").select("id,type,number,status,issued_at,version").neq("status", "draft").order("issued_at", { ascending: false }).limit(50);
          if (error) throw new Error("Could not read documents");
          return output(data);
        });
        server.registerTool("my_practice_quizzes", { description: "List published self-check quizzes for your own enrollment.", inputSchema: { enrollment_id: z.string().uuid() }, annotations: { readOnlyHint: true } }, async ({ enrollment_id }) => {
          const { data, error } = await supabase.rpc("student_practice_quizzes", { p_enrollment: enrollment_id });
          if (error) throw new Error("Could not read quizzes");
          return output(data);
        });
        server.registerTool("my_practice_quiz", { description: "Read published practice questions and options from your own quiz.", inputSchema: { enrollment_id: z.string().uuid(), quiz_id: z.string().uuid() }, annotations: { readOnlyHint: true } }, async ({ enrollment_id, quiz_id }) => {
          const { data, error } = await supabase.rpc("student_practice_quiz", { p_enrollment: enrollment_id, p_quiz: quiz_id });
          if (error) throw new Error("Could not read the quiz");
          return output(data);
        });
        server.registerTool("check_my_practice_answer", { description: "Check the answer selected by the student; this is practice, not a graded test.", inputSchema: { enrollment_id: z.string().uuid(), question_id: z.string().uuid(), option_id: z.string().uuid() }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false } }, async ({ enrollment_id, question_id, option_id }) => {
          const { data, error } = await supabase.rpc("check_practice_answer", { p_enrollment: enrollment_id, p_question: question_id, p_option: option_id });
          if (error || !data) throw new Error("Could not check the answer");
          return output({ correct: (data as { correct: boolean }).correct });
        });
        server.registerTool("update_my_task", { description: "Update an assigned task to todo, doing or review. Done is reserved for admins.", inputSchema: { task_id: z.string().uuid(), status: z.enum(["todo", "doing", "review"]) }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } }, async ({ task_id, status }) => {
          const { data, error } = await supabase.from("project_tasks").update({ status }).eq("id", task_id).select("id,status").maybeSingle();
          if (error || !data) throw new Error("Could not update your assigned task");
          revalidatePath("/student/projects");
          return output(data);
        });
        server.registerTool("submit_my_work_log", { description: "Save your actual daily work. Only include facts the student supplied. Existing linked work items and links are preserved.", inputSchema: { enrollment_id: z.string().uuid(), report_date: z.iso.date(), summary: workLogSummary, hours: workLogHours, blockers: z.string().trim().max(1000).nullable() }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } }, async ({ enrollment_id, report_date, summary, hours, blockers }) => {
          const today = todayIST();
          if (report_date > today) throw new Error("A work log cannot be in the future");
          const { data: existing, error: readError } = await supabase.from("daily_reports").select("id").eq("enrollment_id", enrollment_id).eq("report_date", report_date).maybeSingle();
          if (readError) throw new Error("Could not check your existing work log");
          const values = { summary, hours, blockers: blockers || null };
          const result = existing
            ? await supabase.from("daily_reports").update(values).eq("id", existing.id).select("id,report_date").single()
            : await supabase.from("daily_reports").insert({ enrollment_id, report_date, ...values }).select("id,report_date").single();
          if (result.error || !result.data) throw new Error("Could not save your work log");
          revalidatePath("/student", "layout");
          revalidatePath("/admin/batches/[code]", "layout");
          return output(result.data);
        });
        server.registerTool("mark_my_attendance", { description: "Mark yourself present today for your own enrollment. Call only after the student asks to mark attendance.", inputSchema: { enrollment_id: z.string().uuid() }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false } }, async ({ enrollment_id }) => {
          const day = todayIST();
          const { error } = await supabase.from("attendance_punches").insert({ enrollment_id, day });
          if (error) throw new Error(error.code === "23505" ? "Attendance already marked for today" : "Could not mark attendance");
          revalidatePath("/student", "layout");
          revalidatePath("/admin/batches/[code]", "layout");
          return output({ present: true, day });
        });
      }
      if (profile.role === "admin") {
        server.registerTool("list_batches", { description: "List internship batches for an admin.", inputSchema: { limit: z.number().int().min(1).max(50).default(20) }, annotations: { readOnlyHint: true } }, async ({ limit }) => {
          const { data, error } = await supabase.from("batches").select("id,code,status,start_date,end_date").order("start_date", { ascending: false }).limit(limit);
          if (error) throw new Error("Could not read batches");
          return output(data);
        });
        server.registerTool("list_students", { description: "List student records for an admin.", inputSchema: { limit: z.number().int().min(1).max(50).default(20) }, annotations: { readOnlyHint: true } }, async ({ limit }) => {
          const { data, error } = await supabase.from("students").select("id,code,full_name,email,phone,college,state").order("code").limit(limit);
          if (error) throw new Error("Could not read students");
          return output(data);
        });
        server.registerTool("list_plans", { description: "List existing course plans for an admin.", inputSchema: { limit: z.number().int().min(1).max(50).default(20) }, annotations: { readOnlyHint: true } }, async ({ limit }) => {
          const { data, error } = await supabase.from("course_plans").select("id,duration_days,active,batch_use,courses(name,code)").limit(limit);
          if (error) throw new Error("Could not read plans");
          return output(data);
        });
        server.registerTool("create_batch", { description: "Create a batch from an existing batch-enabled plan. Its copied roadmap starts as a draft.", inputSchema: { course_plan_id: z.string().uuid(), start_date: z.iso.date(), capacity: z.number().int().min(1).max(500), session_time: z.string().trim().max(60).nullable(), schedule_days: z.array(z.number().int().min(1).max(7)).min(1).max(7).refine(days => new Set(days).size === days.length) }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false } }, async ({ course_plan_id, start_date, capacity, session_time, schedule_days }) => {
          const { data, error } = await supabase.rpc("create_batch", { p_course_plan: course_plan_id, p_start: start_date, p_capacity: capacity, p_session_time: session_time, p_schedule: schedule_days });
          if (error || !data) throw new Error("Could not create the batch; check the selected plan and schedule");
          revalidatePath("/admin/batches");
          revalidatePath("/admin/batches/[code]", "layout");
          revalidatePath("/admin");
          return output({ batch_id: data, roadmap_status: "draft" });
        });
        server.registerTool("list_projects", { description: "List projects for an admin.", inputSchema: { limit: z.number().int().min(1).max(50).default(20) }, annotations: { readOnlyHint: true } }, async ({ limit }) => {
          const { data, error } = await supabase.from("projects").select("id,code,name,status,batch_id,start_date,due_date").order("name").limit(limit);
          if (error) throw new Error("Could not read projects");
          return output(data);
        });
        server.registerTool("list_project_tasks", { description: "List tasks and sprint numbers for an admin's selected project.", inputSchema: { project_id: z.string().uuid(), limit: z.number().int().min(1).max(100).default(50) }, annotations: { readOnlyHint: true } }, async ({ project_id, limit }) => {
          const { data, error } = await supabase.from("project_tasks").select("id,title,status,sprint,assignee_student_id,due_on,link").eq("project_id", project_id).order("created_at").limit(limit);
          if (error) throw new Error("Could not read project tasks");
          return output(data);
        });
        server.registerTool("create_internship_project", { description: "Create a planned internship project linked to an existing batch. Ask for details instead of inventing them.", inputSchema: { batch_id: z.string().uuid(), name: z.string().trim().min(1).max(160), description: z.string().trim().max(2000).nullable(), lead_admin_id: z.string().uuid().nullable() }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false } }, async ({ batch_id, name, description, lead_admin_id }) => {
          const { data, error } = await supabase.from("projects").insert({ kind: "internship", status: "planned", batch_id, name, description, lead_admin_id }).select("id,code,name,status,batch_id").single();
          if (error || !data) throw new Error("Could not create the project; check the batch and lead");
          revalidatePath("/admin/projects");
          revalidatePath("/admin/batches/[code]/projects", "page");
          return output(data);
        });
        server.registerTool("create_project_task", { description: "Create a project task for a sprint. An assigned student must already be a project builder.", inputSchema: { project_id: z.string().uuid(), title: z.string().trim().min(1).max(200), sprint: z.number().int().min(1).max(99).nullable(), assignee_student_id: z.string().uuid().nullable(), due_on: z.iso.date().nullable() }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false } }, async ({ project_id, title, sprint, assignee_student_id, due_on }) => {
          const { data, error } = await supabase.from("project_tasks").insert({ project_id, title, sprint, assignee_student_id, due_on, status: "todo" }).select("id,title,status,sprint,project_id").single();
          if (error || !data) throw new Error("Could not create the task; check the project and assigned builder");
          revalidatePath("/admin/projects");
          revalidatePath("/admin/batches/[code]/projects", "page");
          return output(data);
        });
        server.registerTool("update_task_status", { description: "Update a project task's status as an admin.", inputSchema: { task_id: z.string().uuid(), status: z.enum(["todo", "doing", "review", "done"]) }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } }, async ({ task_id, status }) => {
          const { data, error } = await supabase.from("project_tasks").update({ status }).eq("id", task_id).select("id,status").maybeSingle();
          if (error || !data) throw new Error("Could not update the project task");
          revalidatePath("/admin/projects");
          revalidatePath("/admin/batches/[code]/projects", "page");
          return output(data);
        });
      }
      const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
      await server.connect(transport);
      return transport.handleRequest(req);
    },
  );
  const response = await serve(request);
  if (response.status === 401 && response.headers.has("WWW-Authenticate")) response.headers.set("WWW-Authenticate", `${response.headers.get("WWW-Authenticate")}, scope="portal"`);
  return response;
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
export const OPTIONS = handle;
