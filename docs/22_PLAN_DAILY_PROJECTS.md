# 22 · Plan, daily work, KPIs and projects (v2.5)

Replaces the "Live track" idea in docs/19 §2.7 / P4 and the project model in docs/19 §2.9 where they differ. Everything else in docs/19 stays.

---

## 0. What the portal is (and is not)

- **Not a course platform (LMS).** Teaching happens elsewhere: Meet, Classroom, YouTube, GitHub, other platforms.
- **The portal is the record and the control room:**
  - who is in which batch;
  - what the plan says;
  - what the admin asked students to do each day;
  - what each student actually did;
  - projects;
  - money;
  - documents.
- Everything per batch is editable by an admin at any time. History is kept (versions, audit), never silently lost.

---

## 1. Four layers, one owner each

| Layer | What it is | Who writes | When | Student sees |
|---|---|---|---|---|
| **Plan** | The roadmap for the batch: what you will learn, day by day. Copied from the course template when the batch is created, then edited freely per batch. Published as versions. | Admin | Before and during the batch, any time | Plan tab (latest published version) |
| **Daily instructions** | What to do today: linked to one or more plan items, or "extra" (not in the plan). Links, notes, task details. | Admin (auto-draft from the plan later, §7) | Morning of the day; editable all day | Home → Today |
| **EOD report** | What I learned and did today, which items I finished, hours, links (GitHub), blockers. | **Student** | Every class day, by 11:59 pm; editable until 12:00 noon next day | Home → Today, Reports |
| **Review and KPIs** | Admin reads reports, gives feedback, marks attendance for live sessions, marks tasks. KPIs and summaries are computed, never typed. | Admin + views | Daily / weekly / at close | Own KPIs only |

**Alignment is computed, never typed.** For every plan item, the first evidence date is the earlier of:
- the day an admin published an instruction for it;
- the day a student ticked it "done" in an EOD report.

| Evidence | Label |
|---|---|
| Before the planned date | **Ahead** |
| On the planned date | **On plan** |
| After the planned date | **Late** |
| None yet, planned date passed | **Behind** |
| An instruction or EOD item with no plan item | **Extra** (learned beyond the plan) |

So the plan can stay a reference while real work runs before, late, or differently. The gap is always visible.

---

## 2. Daily instructions = the existing Live track entries (no new table)

`track_entries` already means "what was given on a day". It becomes **Daily**:

- **New columns:**
  - `instructions text`: what students should do.
  - `published_at timestamptz`: null = draft, hidden from students.
- `plan_item_id` null = **extra**. `held_on` = the day. `link` and `note` stay.
- **Admin flow:**
  1. Batch → **Daily** (renamed from Live track) → *Today*.
  2. The plan items due today and the overdue ones are pre-ticked.
  3. Write or edit the instructions → **Publish**. Students see it immediately.
  4. Edits stay possible all day. Deleting an entry is a soft delete with Undo.
- Attendance and work marks stay on entries of kind session/test/task. They are **optional**, for live sessions only.
- **Student Home → Today:**
  - today's published entries with instructions and links;
  - project tasks due today (§5);
  - the EOD form.

---

## 3. EOD reports (new)

```
daily_reports        id · enrollment_id* · report_date* · summary* (20–2000 chars) · hours (0–16, 0.5 steps)
                     · blockers · links jsonb [{label,url}] · submitted_at · updated_at
                     · reviewed_at · reviewed_by · feedback            unique (enrollment_id, report_date)
daily_report_items   report_id* · plan_item_id | track_entry_id | project_task_id (exactly one) · progress (done | partial)
```

**Rules (database):**
- A student writes only for their own **active** enrolment.
- `report_date` must be ≤ today (IST). Weekends are allowed.
- Editable until 12:00 IST the next day, then frozen. An admin can't edit a report but can add feedback.

**Student form:**
- "What did you learn and do today?" (required)
- Tick list:
  - today's entries;
  - overdue plan items (ticking these counts as late);
  - the next 3 plan items (ticking these counts as ahead);
  - own project tasks.
- Hours, links, blockers.
- Anything not in the plan goes in the summary, marked extra.

**Admin side:**
- Batch → Daily → **Reports** shows a day grid: students × submitted / missing / late. Opening one shows the report, where the admin adds feedback.
- Student 360 → **Work**: report history, KPIs.

---

## 4. KPIs and summary (views only)

`v_enrollment_stats` gains:

| Column | Meaning |
|---|---|
| `eod_due` | Class days since start (up to today or the end date) |
| `eod_submitted` | Reports submitted for those days |
| `eod_pct` | `eod_submitted / eod_due` |
| `eod_streak` | Consecutive class days with a report |
| `items_ahead` / `items_on_plan` / `items_late` | Plan items by first evidence (§1) |
| `items_extra` | EOD items or entries with no plan item |
| `avg_hours` | Average reported hours |

- **Eligibility for the certificate:** existing rules, plus `eod_pct ≥ org_settings.min_eod_pct` (default **70**, set in Settings).
- **Close batch:** each result row shows the KPI summary. The admin writes the result note; later an AI summary can suggest it (§7).

---

## 5. Projects (PMS): managed only in Projects

### Kinds

| Kind | Meaning | Tasks / sprints | Certificate |
|---|---|---|---|
| `ready_made` | Already built by our team; students use it (e.g. to show in college). | No | **No project certificate.** The record shows "used", not "built", so the verify page never claims work the student did not do. |
| `internship` | Students build it during the internship (e.g. the last 30 days of a 90-day batch). Linked to the batch. | Yes | Yes, for members with role **builder** |
| `client` | Real client work (NDA consent needed, as today). | Yes | Yes, for builders |
| `internal` | Our own product. | Yes | Yes, for builders |

The old `college` kind becomes `ready_made`. There is no live data yet. "For college" is no longer a kind: it lives on the student row below, since any project can be submitted in college.

### Project details

- name, code, kind, status, description, tech stack, GitHub URL (+ visibility), demo, docs.
- **Built by:** our dev/team names, for ready-made and internal projects.
- Lead admin.

### Students on a project (`project_members`)

- Fields: student, **role** (`builder` | `user`), **term** (e.g. "2026-27 Sem 8"), and college fields (college, guide, submission due, report status). The college fields move here from `projects`, because many students from different colleges use the same ready-made project.
- This answers "which student used which project in which term".
- Users of ready-made projects have no tasks.

### Tasks

- Fields: sprint (1, 2, 3 …), title, assignee (must be a builder), status, due date, link.
- A student moves their own task todo → doing → review. An admin moves it to done.

### Students see

The **Project** tab, shown only if they are on a project:
- details and GitHub path (client name/contact hidden);
- their role and term;
- their tasks for the current sprint.

---

## 6. 90-day batch: project phase in the last 30 days

- **Plan (reference):** the course template's last weeks hold a *Project phase* block:
  - one `milestone` per sprint, with the sprint goal in its description (e.g. week 9 "Sprint 1: setup, login, database");
  - a final "Project demo" milestone.
- **Execution:** an `internship` project linked to the batch holds the sprint tasks, with assignees and due dates.
  - Plan milestone "Sprint N" ↔ tasks with `sprint = N`. The plan item shows "N tasks, M done" with a link to the project.
  - No separate sheet. A CSV/Sheet import of a task list can come later.
- **What the student sees:**
  - Plan tab: the milestones.
  - Project tab: the tasks.
  - Home → Today: tasks due today.
  - EOD: tick project tasks.

The project phase feeds the same KPIs.

---

## 7. Automation (designed now, built later; daily cron 09:00 IST)

| # | Job |
|---|---|
| A1 | Auto-draft today's Daily entries from plan items due today. Admin publishes, or auto-publish when a batch setting is on. |
| A2 | Missing-EOD list in the admin digest; reminders to students by email/WhatsApp later. |
| A3 | Weekly KPI summary per batch in the digest. **At risk** = `eod_pct` below the minimum, or 3 missed class days in a row. |
| A4 | AI summary of a student's EOD reports for the close result note and the experience letter (needs an API key). |
| A5 | Sprint task due/overdue reminders. |

---

## 8. Step G (built in parallel)

- **Daily cron route** `/api/cron/daily` (Vercel cron 03:30 UTC, `CRON_SECRET`) running docs/19 §9 steps idempotently, with a run log.
- **Digest builder:**
  - shown in the app (Dashboard → Today's digest);
  - emailed through Resend only when `RESEND_API_KEY` is set and the setting is on.
- **Apps Script:** the acknowledgement email uses the portal code.

---

## 9. Decisions (defaults, owner can change)

| # | Decision |
|---|---|
| D1 | EOD editable until 12:00 IST next day, then frozen. |
| D2 | `min_eod_pct` = 70 % for certificate eligibility. |
| D3 | Ready-made projects: role `user`, no project certificate. |
| D4 | "Live track" renamed **Daily**; attendance optional (live sessions only). |
| D5 | Students see only their own reports and KPIs. |
| D6 | Project tasks: student up to *review*, admin sets *done*. |

---

## 10. Plan library: plans live on their own, batches reuse them (owner, 30 Nov)

**Model (already mostly in the schema, now made explicit):**

```
Tech stack (courses: AA, FS, QA, ML, … up to any number)
  └─ Course plan = stack × duration (30 | 60 | 90)       ← THE plan, exists without any batch
       ├─ default fee (admin only, never shared)
       ├─ use: "Runs batches" | "Reference only"        ← new: course_plans.batch_use
       ├─ template items, versioned (plan_templates)     ← edited in the Plan library
       └─ share link + printable page / PDF             ← new: public, no dates, no fee
Batch = picks stack + duration → gets that plan's current version copied (Day N → real dates)
       → admin overrides anything inside the batch (that batch only; the library plan is untouched)
       → Daily instructions / EOD (activity) are measured against the batch's plan (§1)
```

**Rules:**
- A plan is created and edited only in **Plans** (new top-level screen; Settings links there). Batches never change the library plan.
- "Reference only" plans can be shared and printed but are hidden from New batch.
- Batch plan header shows "From AA 30 days, v3" and "N changes from the library". Re-copying the library plan into a running batch is not offered; the admin edits the batch plan directly. This avoids wiping batch history.
- **Share:** `course_plans.share_token` and `share_enabled`. Public page `/p/<token>`:
  - course, duration, weeks and Day 1…N items with descriptions and resources;
  - no dates, no fee, no batch;
  - a **Save as PDF** button (print stylesheet, A4).
- The admin copies the link or PDF and sends it outside the portal (WhatsApp, email) to students who ask "what is covered".
- The batch share link (`/plan/<token>`, with real dates) stays for enrolled students.

---

## 11. Programs (pricing tiers), individual starts, working report (owner, 30 Nov)

### 11.1 Programs = what the student buys (replaces the per-plan fee)

| Code | Program | Price (one-time) | Badge | Gets |
|---|---|---|---|---|
| `basic` | Basic Internship: self-paced learning and basic documentation | ₹499 | Budget friendly | Self-paced recorded content, internship learning modules, offer letter (on selection), course completion certificate, internship certificate (if requirements are met) |
| `complete` | Complete Internship: learning + project for college submission | ₹1,499 | Most popular | Everything in Basic + domain-specific project, source code/files, SRS and project report, project PPT, activity log / timesheet template, college submission guide |
| `mentorship` | Mentorship Internship: learn, build and grow with guidance | ₹2,999 | Guided support | Everything in Complete + mentor support (text and virtual), weekly progress meeting, task tracking and review, live project opportunity (if available), verified timesheet and experience letter |

**Database:**
- Table `programs`: code, name, tagline, price_inr, badge, best_for, benefits text[], entitlements jsonb, sort, active.
- Entitlement keys: `course_certificate`, `internship_certificate`, `project` (none | ready_made | live), `mentor`, `weekly_meeting`, `task_tracking`, `verified_timesheet`, `experience_letter`.

**Single source of truth for price:**
- `enrollments.program_id`, required for **paid** students.
- The fee snapshot = program price at assignment (the admin can lower it with a reason, as today).
- `course_plans.fee_inr` is no longer used anywhere in the UI.

**Entitlements drive the rest:**

| Entitlement | Effect |
|---|---|
| `project = ready_made` | The student is added to a ready-made project as **user** (Complete) |
| `project = live` | The student joins an internship/client project as **builder** (Mentorship) |
| `experience_letter` | Only Mentorship or stipend students |
| Certificates | **Course completion certificate** (new doc type `course_certificate`, all programs) when the enrolment is completed; **internship certificate** (`certificate`) only when eligible (existing rules) |

**Visibility:**
- Prices are never shown to students or on public pages; the student app shows the program name and benefits only.
- Free and stipend students may also carry a program, which decides what they get.

### 11.2 Individual / small starts (1–5 students)

- `batches.kind` = `group` | `individual`.
- An individual batch is a normal batch (same plan copy, Daily, EOD, close, documents) with capacity 1–5 and its own start date.
- **Student 360 → "Start individually":** pick the plan (stack × days), program and start date. The portal creates the batch (kind individual) and assigns the student in one step. Up to 4 more students can be added later.
- Batches list: filter Group / Individual. There is no separate "student plan" concept, so nothing is duplicated.

### 11.3 Internship working report (from activity)

A printable page with "Save as PDF", per enrolment. It shows:
- header (student, program, plan, batch, dates);
- KPIs (EOD %, hours, ahead/late/extra);
- a day-by-day table (date, what was done, items, hours, links);
- admin feedback summary;
- a footer: "Generated from the Quellflow portal on <date>".

| Who | When | Content |
|---|---|---|
| **Student** (student app → Reports) | Only when `eod_pct ≥ min_eod_pct` | Only their own daily reports |
| **Admin** (Student 360 / batch) | Any time | Option "Fill days without a daily report from the plan", which needs a reason |

**Transparency rule:**
- Days filled from the plan are labelled **"From plan (no daily log)"**.
- The footer states "X of Y days from the student's daily log, Z days from the plan (confirmed by <admin>)".
- An activity row records who generated it and the reason.
- The report never presents plan days as the student's own log.

---

## 12. Final separation: roadmap, batch status, timesheet, attendance (owner, 1 Dec)

### 12.1 Names (use these everywhere in the UI)

| Name | What it is | Who writes | Table | Edit window |
|---|---|---|---|---|
| **Roadmap** | The plan: what will be covered, Day 1…N. Library roadmap → copied when assigned to a batch (group or individual), then the admin may override it. | Admin | `plan_template_items` → `batch_plan_items` (+ published versions) | Any time (versioned) |
| **Batch status** | Per class day: what was covered / done / pending, with instructions for students. | Admin | `track_entries` (Daily) | Any time |
| **Attendance** | Student punches "present" for a class day, inside the batch's punch window. | Student (admin can correct with a reason) | `attendance_punches` (new) | Only inside the window; then locked |
| **Timesheet** | The student's daily work log: what I did, hours, links. Used to make the college timesheet. | Student | `daily_reports` (+ items) | **Always editable** by the student (owner decision; replaces the 12:00 next-day rule) |
| **Timesheet export** | The file the student submits in college. | Student (own log) or admin (from the roadmap) | Generated, not stored | – |

Only "Attendance" and "Timesheet" are student inputs, and they are separate: attendance is time-boxed; the timesheet is not.

### 12.2 Per-batch settings (admin, Batch → Overview → Rules)

| Setting | Default | Meaning |
|---|---|---|
| `attendance_mode` | `punch` | `punch` = students punch daily; `session` = admin marks per live session (current flow); `off` |
| `punch_window` | 09:00–11:00 IST on class days | Outside it the button is hidden; the admin can mark late punches with a reason |
| `timesheet_open_until` | `null` (always) | Optional last date the timesheet can be edited, e.g. 7 days after the end date |
| `min_attendance_pct`, `min_eod_pct` | From Settings | Batch override for certificate eligibility |

There is one attendance source per batch (`attendance_mode`), so % and eligibility never mix two methods.

### 12.3 Roadmap bulk edit format

**Canonical format: JSON**, the same shape as the content hand-off (docs/21 §2: `items[]` with seq, week, day, kind, title, description, duration_min, resources). The admin can paste JSON into a "Replace roadmap" box on a library roadmap or a batch roadmap.

**Steps:** validate → preview the diff (added / changed / removed) → apply.

**Batch roadmap rules:**
- Items that already have batch-status entries or timesheet ticks are never hard-deleted; they are marked removed and keep their history.
- The change becomes a new published version with a note.

**Export JSON** gives the current roadmap in the same format (copy, edit, paste back).

A "Paste from Google Sheet" (tab-separated, same columns) option can be added later. HTML is not used for roadmaps: it cannot be validated field by field.

### 12.4 Timesheet export (college submission)

**Content (one page per week, A4 portrait, on the letterhead):**
- **Header:** student, college, programme, roadmap (stack × days), batch, internship period, mentor.
- **Table:** Sr · Date · Day · Activity / work done · Learning outcome · Hours · Status (Done / Partial) · Links.
- **Weekly total hours;** **final summary page:** days, total hours, attendance %, roadmap items covered.
- **Signature block:** intern signature line; supervisor name, title, signature (issuing admin's signature) and date. Verify QR + number in the footer.

**Sources:**
- **Student's own log** (student downloads, any time the log is regular, i.e. EOD % ≥ minimum): rows from their timesheet.
- **From the assigned roadmap** (admin generates in Student 360 for students who did not log):
  - rows are the roadmap items on their class days;
  - the title reads **"Internship timesheet (prepared from the assigned roadmap)"**;
  - the footer says how many days came from the student's log and how many from the roadmap;
  - the admin's reason is logged.
  
  This is still a valid company document for college (the company attests the roadmap that was assigned and followed). It never claims a daily log the student did not write.

**File formats:**
- **PDF** (official: letterhead, signature, QR verify; issued as document type `timesheet` with a number).
- **Excel (.xlsx)** (editable, for colleges that need their own format; marked "Copy, not verifiable").

### 12.5 Document templates from HTML (LOR, offer letter, …)

The owner will supply HTML files. Rules for each file:
- one self-contained `.html`;
- inline CSS only, no external scripts or fonts (or Google Fonts only);
- A4 size via `@page { size: A4; margin: 0 }`;
- images as files in `public/templates/` or base64;
- placeholders `{name}`, `{programme}`… (docs/21 §3 list), plus `{number}`, `{qr}`, `{signature}`, `{signatory}`, `{signatory_title}`, `{issue_date}` where the portal fills them.

**Rendering:**
- The portal shows the filled HTML as the document page; "Save as PDF" prints it.
- For server-side PDFs (batch ZIP), headless Chromium is needed on Vercel (`@sparticuz/chromium` + `puppeteer-core`). Add it when the first HTML template arrives.
- Certificates stay on pdfme (Canva background) unless the owner moves them to HTML too.

**Built (1 Dec):** the owner's 11 designs (offer ×2, acceptance ×2, agreement, joining, certificate, experience, LOR, KPI assessment, project submission) use `data-field` attributes instead of `{…}` placeholders. The internship certificate moved to HTML. Server-side PDF via Chromium is not added: the page prints to PDF in the browser and the ZIP holds the `.html` files. Details: docs/20 §9.
