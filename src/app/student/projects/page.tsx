/**
 * Student → Project (docs/22 §5, §6). The student's own projects through v_my_projects (no client name or
 * contact): details, GitHub, their role and term, college details, and their tasks for the current sprint.
 * They move their own task To do → Doing → Review; an admin sets Done (D6).
 * Current sprint = the lowest sprint that still has an open task (or the last sprint when all are done).
 */
import type { Metadata } from "next";
import { BookOpen, ExternalLink, FolderGit2, FolderKanban, Link2 } from "lucide-react";
import { Card, DL, EmptyState, IconAnchor, InfoTip, PageHeader, Pill } from "@/components/ui";
import { Pager } from "@/components/list";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { paging, type SearchParams } from "@/lib/url";
import { formatDate, todayIST } from "@/lib/utils";
import {
  KIND,
  REPORT_STATUS,
  ROLE,
  STATUS,
  TASK_STATUS,
  hasTasks,
  shortUrl,
  type MemberRole,
  type ProjectKind,
  type ProjectStatus,
  type ReportStatus,
  type TaskStatus,
} from "@/app/admin/projects/_parts/shared";
import { MyTaskStatus } from "./_parts/task-status";

export const metadata: Metadata = { title: "Project" };

const PATH = "/student/projects";

type MyProject = {
  id: string;
  code: string;
  name: string;
  kind: ProjectKind;
  status: ProjectStatus;
  description: string | null;
  tech_stack: string[] | null;
  built_by: string | null;
  start_date: string | null;
  due_date: string | null;
  github_url: string | null;
  demo_url: string | null;
  docs_url: string | null;
  batch_code: string | null;
  role: MemberRole;
  term: string | null;
  college_name: string | null;
  guide_name: string | null;
  submission_due: string | null;
  report_status: ReportStatus | null;
};

type MyTask = {
  id: string;
  project_id: string;
  title: string;
  status: TaskStatus;
  sprint: number | null;
  due_on: string | null;
  link: string | null;
  assignee_student_id: string | null;
};

function currentSprint(tasks: MyTask[]): number | null {
  const sprints = tasks.filter((t) => t.sprint != null);
  if (!sprints.length) return null;
  const open = sprints.filter((t) => t.status !== "done").map((t) => t.sprint as number);
  return open.length ? Math.min(...open) : Math.max(...sprints.map((t) => t.sprint as number));
}

export default async function StudentProjectsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireRole(["student"]);
  const params = await searchParams;
  const pg = paging(params);
  const supabase = await createClient();

  const [projectsRes, meRes] = await Promise.all([
    supabase
      .from("v_my_projects")
      .select(
        "id, code, name, kind, status, description, tech_stack, built_by, start_date, due_date, github_url, demo_url, docs_url, batch_code, role, term, college_name, guide_name, submission_due, report_status",
        { count: "exact" },
      )
      .order("name")
      .range(pg.from, pg.to),
    supabase.from("students").select("id").maybeSingle(), // RLS: the student's own row only
  ]);
  const projects = (projectsRes.data ?? []) as MyProject[];
  const me = (meRes.data as { id: string } | null)?.id ?? null;

  // RLS: tasks of the student's own (not archived) projects only.
  const tasksRes = projects.length
    ? await supabase
        .from("project_tasks")
        .select("id, project_id, title, status, sprint, due_on, link, assignee_student_id")
        .in(
          "project_id",
          projects.map((p) => p.id),
        )
        .order("due_on", { ascending: true, nullsFirst: false })
        .order("created_at")
    : { data: [] };
  const tasks = (tasksRes.data ?? []) as MyTask[];
  const today = todayIST();

  if (!projects.length) {
    return (
      <>
        <PageHeader title="Project" />
        <Card>
          <EmptyState title="You are not on a project yet">Your project appears here after the team adds you to one.</EmptyState>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Project" description="Your projects, your role and your tasks for the current sprint." />

      {projects.map((p) => {
        const all = tasks.filter((t) => t.project_id === p.id);
        const sprint = currentSprint(all);
        const mine = all.filter((t) => me && t.assignee_student_id === me);
        const shown = mine.filter((t) => (sprint == null ? true : t.sprint === sprint || (t.sprint == null && t.status !== "done")));
        const sprintAll = sprint == null ? all : all.filter((t) => t.sprint === sprint);
        const sprintDone = sprintAll.filter((t) => t.status === "done").length;
        const later = mine.filter((t) => t.status !== "done" && !shown.includes(t)).length;

        const items: [React.ReactNode, React.ReactNode][] = [];
        items.push([
          "Your role",
          <span key="r" className="flex flex-wrap items-center gap-1">
            <Pill tone={ROLE[p.role].tone}>{ROLE[p.role].label}</Pill>
            {p.term ? <Pill>{p.term}</Pill> : null}
          </span>,
        ]);
        if (p.batch_code) items.push(["Batch", p.batch_code]);
        if (p.start_date || p.due_date) items.push(["Dates", `${formatDate(p.start_date)} to ${formatDate(p.due_date)}`]);
        if (p.kind === "ready_made") items.push(["Built by", p.built_by ? `Quellflow team: ${p.built_by}` : "Quellflow team"]);
        if (p.tech_stack?.length) {
          items.push([
            "Tech stack",
            <span key="ts" className="flex flex-wrap gap-1">
              {p.tech_stack.map((t) => (
                <Pill key={t}>{t}</Pill>
              ))}
            </span>,
          ]);
        }
        items.push([
          "GitHub",
          p.github_url ? (
            <a key="gh" href={p.github_url} target="_blank" rel="noopener noreferrer" className="font-semibold break-all text-accent-ink">
              {shortUrl(p.github_url)}
            </a>
          ) : (
            "—"
          ),
        ]);
        if (p.college_name || p.guide_name || p.submission_due) {
          items.push(["College", [p.college_name, p.guide_name ? `guide ${p.guide_name}` : null].filter(Boolean).join(", ") || "—"]);
          items.push(["Submission due", formatDate(p.submission_due)]);
        }
        if (p.report_status) {
          items.push([
            "College report",
            <Pill key="rs" tone={REPORT_STATUS[p.report_status].tone}>
              {REPORT_STATUS[p.report_status].label}
            </Pill>,
          ]);
        }
        if (p.description)
          items.push([
            "About",
            <span key="d" className="font-normal whitespace-pre-line">
              {p.description}
            </span>,
          ]);

        return (
          <Card key={p.id} aria-labelledby={`pj-${p.id}`}>
            <div className="flex items-start gap-3 border-b border-line px-4 py-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-2 text-fg-2 [&_svg]:size-4">
                <FolderKanban aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <h2 id={`pj-${p.id}`} className="text-md font-semibold break-words">
                  {p.name}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <small className="text-xs text-fg-3">{p.code}</small>
                  <Pill tone={KIND[p.kind].tone}>{KIND[p.kind].label}</Pill>
                  <Pill tone={STATUS[p.status].tone} dot>
                    {STATUS[p.status].label}
                  </Pill>
                </div>
              </div>
              <div className="flex shrink-0 items-center">
                {p.github_url ? (
                  <IconAnchor href={p.github_url} label="Open the GitHub repo">
                    <FolderGit2 aria-hidden />
                  </IconAnchor>
                ) : null}
                {p.demo_url ? (
                  <IconAnchor href={p.demo_url} label="Open the demo">
                    <ExternalLink aria-hidden />
                  </IconAnchor>
                ) : null}
                {p.docs_url ? (
                  <IconAnchor href={p.docs_url} label="Open the docs">
                    <BookOpen aria-hidden />
                  </IconAnchor>
                ) : null}
              </div>
            </div>

            <div className="flex flex-col gap-4 p-4">
              <DL items={items} />

              {hasTasks(p.kind) && p.role === "builder" ? (
                <section className="flex flex-col gap-2" aria-labelledby={`pj-${p.id}-tasks`}>
                  <div className="flex items-center gap-1.5">
                    <h3 id={`pj-${p.id}-tasks`} className="text-sm font-semibold">
                      {sprint ? `Sprint ${sprint}` : "Your tasks"}{" "}
                      {sprintAll.length ? <span className="font-medium text-fg-3">{`${sprintDone} of ${sprintAll.length} team tasks done`}</span> : null}
                    </h3>
                    <InfoTip text="Move your task to Doing when you start and to Review when it is ready. Your mentor marks it Done." />
                  </div>
                  {shown.length ? (
                    <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
                      {shown.map((t) => {
                        const overdue = !!t.due_on && t.due_on < today && t.status !== "done";
                        return (
                          <li key={t.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 pr-1 pl-3">
                            <div className="min-w-0 flex-[1_1_160px]">
                              <b
                                className={
                                  t.status === "done"
                                    ? "block text-sm font-semibold break-words text-fg-3 line-through"
                                    : "block text-sm font-semibold break-words"
                                }
                              >
                                {t.title}
                              </b>
                              <small className={overdue ? "block text-xs font-semibold text-bad" : "block text-xs text-fg-3"}>
                                {t.due_on ? `Due ${formatDate(t.due_on)}${t.due_on === today ? " (today)" : ""}` : "No due date"}
                              </small>
                            </div>
                            <div className="flex shrink-0 items-center gap-0.5">
                              {t.link ? (
                                <IconAnchor href={t.link} label={`Open the link for ${t.title}`}>
                                  <Link2 aria-hidden />
                                </IconAnchor>
                              ) : null}
                              {t.status === "done" ? (
                                <Pill tone={TASK_STATUS.done.tone}>{TASK_STATUS.done.label}</Pill>
                              ) : (
                                <MyTaskStatus id={t.id} status={t.status} title={t.title} />
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="text-sm text-fg-3">No tasks for you in this sprint yet.</p>
                  )}
                  {later ? <p className="text-xs text-fg-3">{`${later} more open ${later === 1 ? "task" : "tasks"} in later sprints.`}</p> : null}
                </section>
              ) : p.kind === "ready_made" ? (
                <p className="text-xs text-fg-3">You use this project. It was built by the Quellflow team, so there are no tasks here.</p>
              ) : null}
            </div>
          </Card>
        );
      })}

      <Pager path={PATH} params={params} total={projectsRes.count ?? 0} page={pg.page} show={pg.show} />
    </>
  );
}
