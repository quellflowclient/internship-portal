/**
 * Projects (docs/19 §2.9, §6, §7; docs/22 §5, §6, §9 D3/D6).
 * Migrations 20261128000008_projects.sql and 20261128000010_projects_v2.sql.
 * Every rule has an allowed and a denied case.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createDb, createUser } from "./harness";

let db: PGlite;
const u: Record<string, string> = {};
const id: Record<string, string> = {};
const HASH = "b".repeat(64);

type Row = Record<string, unknown>;
async function as<T = Row>(user: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  return asUser(db, user, async () => (await db.query<T>(sql, params)).rows);
}
async function fails(user: string | null, sql: string, params: unknown[], re: RegExp) {
  await expect(as(user, sql, params)).rejects.toThrow(re);
}
const val = async <T>(user: string | null, sql: string, params: unknown[] = []) => Object.values((await as<Row>(user, sql, params))[0] ?? {})[0] as T;

const setStatus = (who: string, project: string, status: string) =>
  as(who, "update public.projects set status = $2::public.project_status where id = $1", [project, status]);
const taskStatus = (taskId: string) => val<string>(u.owner, "select status from public.project_tasks where id = $1", [taskId]);

beforeAll(async () => {
  db = await createDb();
  u.owner = await createUser(db, "owner@qf.test", "Owner");
  await db.query("select public.bootstrap_owner('owner@qf.test')");
  await db.query("insert into public.invitations (email, role) values ('admin2@qf.test', 'admin')");
  u.admin2 = await createUser(db, "admin2@qf.test", "Admin Two");
  await db.query("insert into public.signatories (name, title, profile_id) values ('Owner One', 'Partner', $1)", [u.owner]);

  const plan = (
    await db.query<{ id: string }>(
      "select p.id from public.course_plans p join public.courses c on c.id = p.course_id where c.code = 'AA' and p.duration_days = 30",
    )
  ).rows[0].id;
  id.batch = await val<string>(u.owner, "select public.create_batch($1, '2026-12-01', 20)", [plan]);
  const mk = (name: string, email: string) =>
    val<string>(u.owner, "select public.create_student($1, $2, '+919876500000', 'LD College of Engineering')", [name, email]);
  id.sA = await mk("Riya Shah", "pa@qf.test");
  id.sB = await mk("Aman Patel", "pb@qf.test");
  id.sC = await mk("Kiran Joshi", "pc@qf.test");
  u.sA = await createUser(db, "pa@qf.test", "Riya Shah");
  u.sB = await createUser(db, "pb@qf.test", "Aman Patel");
  u.sC = await createUser(db, "pc@qf.test", "Kiran Joshi");
  id.eB = await val<string>(u.owner, "select public.assign_student($1, $2, 'stipend', null, null, 5000)", [id.sB, id.batch]);

  // Aman accepts the NDA consent; Riya does not.
  const consent = await val<string>(
    u.owner,
    `insert into public.documents (type, template_id, student_id, enrollment_id, data)
     values ('consent', (select id from public.document_templates where type = 'consent' and active), $1, $2,
             jsonb_build_object('name', 'Aman Patel')) returning id`,
    [id.sB, id.eB],
  );
  await as(u.owner, "select public.issue_document($1, $2)", [consent, HASH]);
  await as(u.sB, "select public.accept_document($1, 'Aman Patel', 'I agree')", [consent]);
});

describe("project codes and kinds", () => {
  it("issues the code from the numbering scheme of the kind", async () => {
    id.ready = await val<string>(
      u.admin2,
      "insert into public.projects (name, kind, built_by, tech_stack) values ('Smart attendance', 'ready_made', 'Dev team A', '{Next.js,Supabase}') returning id",
    );
    id.internal = await val<string>(u.admin2, "insert into public.projects (name, kind, code) values ('Portal', 'internal', '') returning id");
    id.intern = await val<string>(
      u.admin2,
      "insert into public.projects (name, kind, batch_id, due_date) values ('Batch app', 'internship', $1, current_date + 5) returning id",
      [id.batch],
    );
    expect(await val(u.owner, "select code from public.projects where id = $1", [id.ready])).toBe("PRJ-RM-0001");
    expect(await val(u.owner, "select code from public.projects where id = $1", [id.internal])).toBe("PRJ-IN-0001");
    expect(await val(u.owner, "select code from public.projects where id = $1", [id.intern])).toBe("PRJ-IS-0001");
    expect(await val(u.owner, "select tech_stack from public.projects where id = $1", [id.ready])).toEqual(["Next.js", "Supabase"]);
  });

  it("has no college kind any more", async () => {
    await fails(u.owner, "insert into public.projects (name, kind) values ('Old', 'college')", [], /invalid input value for enum/);
  });

  it("needs a batch for an internship project", async () => {
    await fails(u.owner, "insert into public.projects (name, kind) values ('No batch', 'internship')", [], /needs a batch/);
    await fails(u.owner, "update public.projects set batch_id = null where id = $1", [id.intern], /needs a batch/);
  });

  it("keeps the code and the kind fixed", async () => {
    await fails(u.owner, "update public.projects set code = 'PRJ-RM-9999' where id = $1", [id.ready], /code cannot change/);
    await fails(u.owner, "update public.projects set kind = 'client', client_name = 'Acme' where id = $1", [id.ready], /kind cannot change/);
    await as(u.owner, "update public.projects set name = 'Smart attendance app' where id = $1", [id.ready]);
  });

  it("needs a client name for client projects and never a public repo", async () => {
    await fails(u.owner, "insert into public.projects (name, kind) values ('No client', 'client')", [], /check constraint/);
    await fails(
      u.owner,
      "insert into public.projects (name, kind, client_name, github_visibility) values ('Open', 'client', 'Acme', 'public')",
      [],
      /check constraint/,
    );
    id.client = await val<string>(
      u.owner,
      "insert into public.projects (name, kind, client_name, client_contact, batch_id) values ('Clinic AI', 'client', 'Acme Clinic', 'ceo@acme.test', $1) returning id",
      [id.batch],
    );
    expect(await val(u.owner, "select code from public.projects where id = $1", [id.client])).toBe("PRJ-CL-0001");
  });

  it("starts a project only as planned or active", async () => {
    await fails(
      u.owner,
      "insert into public.projects (name, kind, status) values ('Done already', 'internal', 'completed')",
      [],
      /starts as planned or active/,
    );
  });

  it("hides the projects table and the admin list from students and anon", async () => {
    await fails(u.sA, "insert into public.projects (name, kind) values ('Mine', 'internal')", [], /row-level security|not allowed/);
    expect(await as(u.sA, "select id from public.projects")).toHaveLength(0);
    expect(await as(u.sA, "select id from public.v_project_list")).toHaveLength(0);
    await fails(null, "select id from public.projects", [], /permission denied/);
    await fails(null, "select id from public.v_project_list", [], /permission denied/);
    await fails(null, "select id from public.v_my_projects", [], /permission denied/);
  });
});

describe("project status", () => {
  it("follows the state machine", async () => {
    await fails(u.owner, "update public.projects set status = 'completed' where id = $1", [id.ready], /cannot go from planned to completed/);
    await setStatus(u.owner, id.ready, "active");
    await setStatus(u.owner, id.ready, "on_hold");
    await fails(u.owner, "update public.projects set status = 'completed' where id = $1", [id.ready], /on_hold to completed/);
    await setStatus(u.owner, id.ready, "active");
    await setStatus(u.owner, id.ready, "completed");
    await setStatus(u.owner, id.ready, "active"); // reopen
    await setStatus(u.owner, id.internal, "cancelled");
    await fails(u.owner, "update public.projects set status = 'active' where id = $1", [id.internal], /cancelled to active/);
    await setStatus(u.owner, id.internal, "planned"); // reopen
  });

  it("archives with undo and blocks edits while archived", async () => {
    await as(u.admin2, "update public.projects set archived_at = now() where id = $1", [id.internal]);
    await fails(u.admin2, "update public.projects set name = 'Changed' where id = $1", [id.internal], /archived/);
    await fails(u.admin2, "insert into public.project_tasks (project_id, title) values ($1, 'Late task')", [id.internal], /archived/);
    await as(u.admin2, "update public.projects set archived_at = null where id = $1", [id.internal]);
    await as(u.admin2, "update public.projects set name = 'Portal v2' where id = $1", [id.internal]);
  });
});

describe("members: roles and college fields", () => {
  it("requires an accepted NDA consent for client project members", async () => {
    await fails(u.admin2, "insert into public.project_members (project_id, student_id) values ($1, $2)", [id.client, id.sA], /NDA/);
    await as(u.admin2, "insert into public.project_members (project_id, student_id, hours) values ($1, $2, 40)", [id.client, id.sB]);
    expect(await val(u.owner, "select role from public.project_members where project_id = $1", [id.client])).toBe("builder");
  });

  it("allows only users on a ready-made project", async () => {
    await fails(u.admin2, "insert into public.project_members (project_id, student_id) values ($1, $2)", [id.ready, id.sA], /users, not builders/);
    await as(
      u.admin2,
      `insert into public.project_members (project_id, student_id, role, term, college_name, guide_name, submission_due, report_status)
       values ($1, $2, 'user', '2026-27 Sem 8', 'LD College', 'Prof. Mehta', current_date + 3, 'draft')`,
      [id.ready, id.sA],
    );
    await as(u.admin2, "insert into public.project_members (project_id, student_id, role, term) values ($1, $2, 'user', '2025-26 Sem 6')", [id.ready, id.sC]);
    await fails(
      u.admin2,
      "update public.project_members set role = 'builder' where project_id = $1 and student_id = $2",
      [id.ready, id.sA],
      /users, not builders/,
    );
  });

  it("allows either role on other kinds, and checks the role, once per student", async () => {
    await as(u.admin2, "insert into public.project_members (project_id, student_id, role) values ($1, $2, 'builder')", [id.intern, id.sA]);
    await as(u.admin2, "insert into public.project_members (project_id, student_id, role) values ($1, $2, 'user')", [id.intern, id.sC]);
    await fails(u.admin2, "insert into public.project_members (project_id, student_id, role) values ($1, $2, 'owner')", [id.intern, id.sB], /check constraint/);
    await fails(u.admin2, "insert into public.project_members (project_id, student_id) values ($1, $2)", [id.intern, id.sA], /duplicate key/);
    await fails(u.admin2, "insert into public.project_members (project_id, student_id, hours) values ($1, $2, -1)", [id.intern, id.sB], /check constraint/);
  });
});

describe("tasks: sprints and assignees", () => {
  it("has no tasks on a ready-made project", async () => {
    await fails(u.admin2, "insert into public.project_tasks (project_id, title) values ($1, 'Login page')", [id.ready], /ready-made project has no tasks/);
  });

  it("assigns tasks only to builders and checks sprint and status", async () => {
    await fails(u.admin2, "insert into public.project_tasks (project_id, title, assignee_student_id) values ($1, 'Login', $2)", [id.intern, id.sB], /builder/);
    await fails(u.admin2, "insert into public.project_tasks (project_id, title, assignee_student_id) values ($1, 'Login', $2)", [id.intern, id.sC], /builder/);
    await fails(u.admin2, "insert into public.project_tasks (project_id, title, sprint) values ($1, 'Login', 0)", [id.intern], /check constraint/);
    await fails(u.admin2, "insert into public.project_tasks (project_id, title, status) values ($1, 'Login', 'blocked')", [id.intern], /check constraint/);
    id.task = await val<string>(
      u.admin2,
      "insert into public.project_tasks (project_id, title, sprint, assignee_student_id) values ($1, 'Login page', 1, $2) returning id",
      [id.intern, id.sA],
    );
    id.task2 = await val<string>(
      u.admin2,
      "insert into public.project_tasks (project_id, title, sprint, assignee_student_id) values ($1, 'Database', 1, $2) returning id",
      [id.intern, id.sA],
    );
    id.teamTask = await val<string>(
      u.admin2,
      "insert into public.project_tasks (project_id, title, sprint, status) values ($1, 'Setup', 1, 'done') returning id",
      [id.intern],
    );
    id.clientTask = await val<string>(
      u.admin2,
      "insert into public.project_tasks (project_id, title, sprint, assignee_student_id) values ($1, 'API', 2, $2) returning id",
      [id.client, id.sB],
    );
  });

  it("counts members, users with a term and tasks in the list view", async () => {
    const r = (await as<Row>(u.owner, "select * from public.v_project_list where id = $1", [id.intern]))[0];
    expect(r.members).toBe(2);
    expect(r.builders).toBe(1);
    expect(r.builder_names).toBe("Riya Shah");
    expect(r.tasks_total).toBe(3);
    expect(r.tasks_done).toBe(1);
    expect(r.sprints).toBe(1);
    expect(r.batch_code).toMatch(/^AA30-/);

    const rm = (await as<Row>(u.owner, "select * from public.v_project_list where id = $1", [id.ready]))[0];
    expect(rm.users).toBe(2);
    expect(rm.in_use).toBe(2);
    expect(rm.user_terms).toBe("Riya Shah (2026-27 Sem 8), Kiran Joshi (2025-26 Sem 6)");
    expect(rm.colleges).toBe("LD College");
    expect(rm.built_by).toBe("Dev team A");
    expect(rm.due_on).not.toBeNull(); // the pending college submission
    expect(rm.report_pending).toBe(true);
    await as(u.owner, "update public.project_members set report_status = 'submitted' where project_id = $1 and student_id = $2", [id.ready, id.sA]);
    expect(await val(u.owner, "select report_pending from public.v_project_list where id = $1", [id.ready])).toBe(false);
    expect(await val(u.owner, "select due_on from public.v_project_list where id = $1", [id.ready])).toBeNull();
  });
});

describe("student access", () => {
  it("shows a student only their own projects, without client fields", async () => {
    const mine = await as<Row>(u.sA, "select code, kind, role, term, college_name from public.v_my_projects order by code");
    expect(mine.map((r) => r.code)).toEqual(["PRJ-IS-0001", "PRJ-RM-0001"]);
    expect(mine.find((r) => r.kind === "ready_made")).toMatchObject({
      role: "user",
      term: "2026-27 Sem 8",
      college_name: "LD College",
    });

    const client = await as<Row>(u.sB, "select * from public.v_my_projects");
    expect(client).toHaveLength(1);
    expect(client[0].name).toBe("Clinic AI");
    expect(client[0]).not.toHaveProperty("client_name");
    expect(client[0]).not.toHaveProperty("client_contact");
    await fails(u.sB, "select client_name from public.v_my_projects", [], /column .*client_name.* does not exist/);
    expect(await as(u.owner, "select id from public.v_my_projects")).toHaveLength(0); // admins use the admin views
  });

  it("lets a student read the tasks of their own projects only", async () => {
    const a = await as<{ id: string }>(u.sA, "select id from public.project_tasks");
    expect(a.map((t) => t.id).sort()).toEqual([id.task, id.task2, id.teamTask].sort());
    const b = await as<{ id: string }>(u.sB, "select id from public.project_tasks");
    expect(b.map((t) => t.id)).toEqual([id.clientTask]);
  });

  it("lets a student move their own task todo, doing, review but not done", async () => {
    await as(u.sA, "update public.project_tasks set status = 'doing' where id = $1", [id.task]);
    expect(await taskStatus(id.task)).toBe("doing");
    await as(u.sA, "update public.project_tasks set status = 'review' where id = $1", [id.task]);
    await as(u.sA, "update public.project_tasks set status = 'todo' where id = $1", [id.task]);
    await as(u.sA, "update public.project_tasks set status = 'review' where id = $1", [id.task]);
    expect(await taskStatus(id.task)).toBe("review");
    await fails(u.sA, "update public.project_tasks set status = 'done' where id = $1", [id.task], /Only an admin can mark a task done/);
  });

  it("lets a student change only the status of their own tasks", async () => {
    await fails(u.sA, "update public.project_tasks set title = 'Renamed' where id = $1", [id.task2], /only the task status/);
    await fails(u.sA, "update public.project_tasks set status = 'doing', sprint = 3 where id = $1", [id.task2], /only the task status/);
    // Not assigned to them: RLS leaves the row alone.
    await as(u.sA, "update public.project_tasks set status = 'review' where id = $1", [id.teamTask]);
    expect(await taskStatus(id.teamTask)).toBe("done");
    await as(u.sB, "update public.project_tasks set status = 'doing' where id = $1", [id.task]);
    expect(await taskStatus(id.task)).toBe("review");
    await fails(u.sA, "insert into public.project_tasks (project_id, title) values ($1, 'Mine')", [id.intern], /row-level security/);
    await as(u.sA, "delete from public.project_tasks where id = $1", [id.task]);
    expect(await as(u.owner, "select id from public.project_tasks where id = $1", [id.task])).toHaveLength(1);
  });

  it("lets an admin set done, after which the student cannot move it back", async () => {
    await as(u.admin2, "update public.project_tasks set status = 'done' where id = $1", [id.task]);
    await fails(u.sA, "update public.project_tasks set status = 'review' where id = $1", [id.task], /Only an admin/);
    await as(u.admin2, "update public.project_tasks set status = 'review' where id = $1", [id.task]);
  });

  it("hides archived projects and their tasks from students", async () => {
    await as(u.owner, "update public.projects set archived_at = now() where id = $1", [id.client]);
    expect(await as(u.sB, "select id from public.v_my_projects")).toHaveLength(0);
    expect(await as(u.sB, "select id from public.project_tasks")).toHaveLength(0);
    await as(u.owner, "update public.projects set archived_at = null where id = $1", [id.client]);
  });
});

describe("project certificate", () => {
  const draft = (student: string, project: string) =>
    val<string>(
      u.owner,
      `insert into public.documents (type, template_id, student_id, project_id, data)
       values ('project_certificate', (select id from public.document_templates where type = 'project_certificate' and active), $1, $2,
               jsonb_build_object('name', 'x', 'project', 'p')) returning id`,
      [student, project],
    );

  it("is issued to a builder on an internship project", async () => {
    const d = await draft(id.sA, id.intern);
    const r = await val<{ number: string }>(u.owner, "select public.issue_document($1, $2)", [d, HASH]);
    expect(r.number).toMatch(/^QF-PRC-/);
  });

  it("is refused to a user of a ready-made project and to a user on other kinds", async () => {
    const d1 = await draft(id.sA, id.ready);
    await fails(u.owner, "select public.issue_document($1, $2)", [d1, HASH], /needs a builder/);
    const d2 = await draft(id.sC, id.intern);
    await fails(u.owner, "select public.issue_document($1, $2)", [d2, HASH], /needs a builder/);
  });
});

describe("removing and roles", () => {
  it("unassigns the tasks of a builder who becomes a user", async () => {
    await as(u.admin2, "update public.project_members set role = 'user' where project_id = $1 and student_id = $2", [id.intern, id.sA]);
    expect(await val(u.owner, "select assignee_student_id from public.project_tasks where id = $1", [id.task2])).toBeNull();
    await as(u.admin2, "update public.project_members set role = 'builder' where project_id = $1 and student_id = $2", [id.intern, id.sA]);
    await as(u.admin2, "update public.project_tasks set assignee_student_id = $2 where id = $1", [id.task2, id.sA]);
  });

  it("lets admins remove a member (their tasks become unassigned) and delete a task", async () => {
    await as(u.admin2, "delete from public.project_members where project_id = $1 and student_id = $2", [id.intern, id.sA]);
    expect(await val(u.owner, "select assignee_student_id from public.project_tasks where id = $1", [id.task])).toBeNull();
    await as(u.admin2, "delete from public.project_tasks where id = $1", [id.task]);
    expect(await as(u.owner, "select id from public.project_tasks where id = $1", [id.task])).toHaveLength(0);
  });

  it("lets only admins change members", async () => {
    await as(u.sB, "delete from public.project_members where project_id = $1", [id.client]);
    expect(await val(u.owner, "select count(*)::int from public.project_members where project_id = $1", [id.client])).toBe(1);
    await fails(u.sB, "insert into public.project_members (project_id, student_id) values ($1, $2)", [id.internal, id.sB], /row-level security/);
  });

  it("lets admins archive but not hard-delete a project", async () => {
    await as(u.admin2, "delete from public.projects where id = $1", [id.client]);
    expect(await as(u.owner, "select id from public.projects where id = $1", [id.client])).toHaveLength(1);
  });
});
