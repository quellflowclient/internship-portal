# 23 · Status and hand-off (as of 30 Nov 2026)

Read this first when starting a new session. It holds the context of the build conversation (Steps A–G + v2.5).

---

## 1. What this is

**Quellflow Internship Portal v2:**
- CRM (leads), students, batches, plans, Daily (instructions + EOD), payments, documents and certificates, projects (PMS), student app, daily cron.
- **Not an LMS.** Teaching happens on other platforms; the portal is the record and control room (docs/22 §0).

| Item | Value |
|---|---|
| Live | https://internship.quellflow.online (Vercel, Hobby, region `bom1`) |
| Repo | github.com/quellflowclient/internship-portal (**PUBLIC**: never commit secrets or `project-docs/`) |
| Local path | `C:\Users\15ind\OneDrive\Desktop\Quellflow\code\Internship portal` |
| Database | Supabase project `oowsjohdhpujqhinhury` (Mumbai), publishable key prefix `sb_publishable_WVdxyw…` |
| Email | Resend SMTP, sender `no-reply@internship.quellflow.online` (domain verified) |
| Stack | Next.js 15 App Router, Supabase Postgres + RLS, Tailwind v4, pdfme (PDFs), fflate (ZIP), PGlite tests (vitest) |

---

## 2. Docs index (source of truth, in order)

| Doc | What |
|---|---|
| `docs/18_PLAN_V2.md` | Product plan v2.4 (screens, roles) |
| `docs/19_DB_FLOWS_PIPELINES.md` | DB spec, action map (one owner per button), pipelines P1–P8, daily jobs, build steps A–G |
| `docs/20_DOCUMENTS_SPEC.md` | Documents and certificates (Step E), decisions E-1…E-6 |
| `docs/21_CONTENT_HANDOFF.md` | Format the other developer must use for plans (JSON) and document templates (.md) |
| `docs/22_PLAN_DAILY_PROJECTS.md` | **v2.5 model:** Plan vs Daily vs EOD vs KPIs, Projects v2, 90-day project phase, automation A1–A5, plan library §10 |
| `docs/23_STATUS_HANDOFF.md` | This file |

---

## 3. Build status

| Step | Scope | State |
|---|---|---|
| A | Schema, RLS, functions, seed, PGlite tests | Live |
| B | App shell, Leads, Students, Student 360, convert/assign | Live |
| C | Batches, plan editor/publish/share, live track, attendance | Live (track now "Daily") |
| D | Payments (ledger, pending fees, stipend run, void/undo) | Live |
| E | Documents: issue, PDF (pdfme), verify `/v/<token>` + `/verify`, student click-wrap acceptance, signatories per admin | Live; **not yet tested end to end** (no signatory linked) |
| F | Student app (Home, Plan, Documents, Profile), Projects, Batch close (results, ZIP, archive with 2-min Undo) | Live |
| v2.5 | Plan library + `/p/<token>` share/PDF; Daily instructions + EOD reports + KPIs; Projects v2 (ready_made / internship / client / internal, builder vs user, term, sprints, student Project tab); Step G cron + digest | **Migrations 0010–0013 pushed live 30 Nov; deploy of commit `18a024c` in progress; live click-test pending** |

**Migrations live:** `20261128000001` … `20261128000013`.

**Latest commits:**
- `18a024c`: v2.5
- `e0d9a6d`: desktop drawer fix (`.qf-enter` animation fill `backwards`)
- `0b1dc09`: Step F
- `be7c4b2`: Step E

---

## 4. Key design decisions (do not undo without the owner)

- **Plan library** (docs/22 §10):
  - A plan = tech stack × 30/60/90 days, and exists without a batch.
  - `batch_use` = batches | reference.
  - The public share `/p/<token>` shows no dates and no fee, and has "Save as PDF".
  - A batch copies the plan and the admin overrides it inside the batch; the library is untouched.
  - The batch plan shows "N changes from the library".
- **Four layers:**
  - Plan (reference, admin).
  - Daily instructions (`track_entries` + `instructions`, `published_at`; admin).
  - EOD report (`daily_reports`; student, editable until 12:00 IST next day).
  - KPIs (views).
- **Alignment is computed:** ahead / on plan / late / behind / extra (`v_plan_item_alignment`).
- **Eligibility:** attendance ≥ min, tasks, and EOD ≥ `org_settings.min_eod_pct` (default 70).
- **Projects:**
  - `ready_made` = built by our team, students are `user` and get **no project certificate** (honest verify page).
  - `internship` / `client` / `internal` builders can get one.
  - College fields live on the member row (term, college, guide, submission, report status).
  - Students move their own tasks todo → doing → review; an admin sets done.
- **Certificates:**
  - The issuing admin's signature is used (signatory linked to profile).
  - Early, not-eligible and standalone certificates (participation, appreciation, custom) need an owner plus a reason.
  - Issued documents are frozen; revoke is owner only.
- **No money shown to students anywhere.** Fees and stipend are never printed on documents or shared plans.
- **Digest email:** goes to all active admins. No recipient list in `org_settings`, because students can read that row.
- **No hard deletes of history:** void, archive, revoke and soft delete with Undo.

---

## 5. Working rules (security and process)

- **Never** put passwords, API keys or tokens into fields or config on the owner's behalf. The owner adds Vercel env values and Supabase/Resend secrets directly. **Never ask for the DB password in chat.**
- The Resend key once pasted in chat must be **rotated** (still open).
- **Mutating the live DB** (`npx supabase db push --remote --yes`) only after the owner's explicit OK for that step.
- **Push** without switching the global gh account:
  ```
  GH_TOKEN="$(gh auth token --user quellflowclient)" git -c credential.helper= -c "credential.helper=!gh auth git-credential" push
  ```
- **Commit identity:** `-c user.name=avarmora -c user.email=286556778+avarmora@users.noreply.github.com`. Commits end with `Co-Authored-By: Claude …`.
- **Checks before every deploy:**
  - `npx tsc --noEmit`
  - `npx eslint src --max-warnings=0`
  - `npx vitest run` (186 tests, 9 files)
  - `npx next build`
- **Parallel agents:** give each its own files and its own migration number. Agents must not run `next build`, commit, or touch remote.
- No files stored in the cloud. Canva PDFs go in `public/templates/`; batch ZIPs are saved on the office PC (`local_files_root`).
- **UI rules:**
  - English, short and plain.
  - Icon buttons with aria-label; (i) tips.
  - 10-row lists with a pager.
  - Details in a Drawer via URL params (side panel on desktop, bottom sheet on phones).
  - Single source of truth (links, not duplicate forms).
  - Mobile first (375px).

---

## 6. Live test data

| Data | Value |
|---|---|
| Lead/student | QF-2627-0001 "Test Lead QA" (walk-in) |
| Form lead | QF-2627-0002 "Dhamo" (from the Google Form, import works) |
| Batch | AA30-2611-1 "QA test batch" (23 Nov–22 Dec 2026), the test student assigned, one session logged |
| Holidays | 2026-12-25, 2027-01-26 |
| Verify domain | https://internship.quellflow.online |

---

## 7. Owner to-do

1. **Vercel env:** add `CRON_SECRET` (16+ random chars) so the 09:00 IST cron runs. Optional: turn on the digest email in Settings (needs `RESEND_API_KEY`, already set).
2. **Apps Script:** paste the new `processResponse_()` from `Quellflow/docs/##/hiring/create_internship_form.gs` into the form's Apps Script. The acknowledgement email then uses the portal code.
3. **Signatories:** Settings → Signatories → add Ashish and Dharmik (signature PNG + title to print). Until then, documents cannot be issued.
4. **Canva PDFs** (certificate A4 landscape, letterhead A4 portrait), with no variable text. Put them in `public/templates/`.
5. **Document wording:** templates still say "[Wording pending owner approval]".
6. **Plans and templates content** from the other developer, in the docs/21 format. Then import it.
7. **Rotate the Resend API key** that was pasted in chat.
8. **Decide:**
   - keep project "reopen" (completed→active, cancelled→planned)?
   - transfer: void or move expected stipend rows?

---

## 8. Next work (engineering)

- **Live click-test of v2.5:**
  - Plans screen and `/p/<token>`;
  - Daily → Today publish → student Home Today + EOD submit → admin Reports + feedback;
  - Projects (ready-made + internship with sprint tasks) → student Project tab;
  - Dashboard digest card;
  - cron route returns 401 without the secret.
- **End-to-end batch close** on the test batch, after a signatory exists: mark completed → issue certificate → PDF/QR → verify page → ZIP → archive → Undo.
- **Import content** from docs/21 hand-off files: plan JSON → plan library; documents .md → `document_templates`.
- **Automation (designed, not built):**
  - A1: auto-draft today's Daily entries from the plan;
  - A2: missing-EOD reminders;
  - A3: weekly KPI / at-risk;
  - A4: AI summary of EOD reports;
  - A5: sprint reminders.
  - Hook point: `EXTRA_SOURCES` in `src/server/digest.ts`.
- **Known small items:**
  - Plan library: no "new share token" button, and no new version number when items are edited (edits change the active version in place).
  - Project certificate numbers still use track code `CO`; Settings numbering labels still say "College project".
  - Settings toggle for `digest_enabled` is not built (set it in the DB or add the toggle).
  - Tablet-width squeeze in the batch Students list; `aria-describedby` for field errors.
  - docs/06 and docs/07 are not updated for v2.5.

---

## 9. Update 30 Nov (later): programs, individual starts, working report (docs/22 §11)

- **Programs (pricing tiers):** Basic ₹499, Complete ₹1,499, Mentorship ₹2,999.
  - Table `programs`; `enrollments.program_id` is required for paid students; the fee snapshot comes from the program price.
  - Settings → Programs and pricing.
  - Students see the program and its benefits, never the price (`v_my_programs`).
  - New doc type `course_certificate` (QF-CRS).
  - Experience letter only for Mentorship or stipend students (an owner can override with a reason).
  - The plan Active toggle now lives in the Plans panel.
- **Individual starts:** `batches.kind` = group | individual (1–5 seats, codes like `AA30-2611-S1`).
  - Student 360 → Start individually (`start_individual`).
- **Working report:** admin page `/admin/students/<code>/report` and student page `/student/reports/print`.
  - The student version only appears when EOD % ≥ the minimum.
  - The admin can fill missing days from the plan, with a reason. Those days are labelled "From plan (no daily log)" and the footer states the counts; the generation is logged in activities.
- **Migrations:** `20261130000001` (enum), `…0002` (programs), `…0003` (individual + report). Push live only after the owner's OK.
- **Owner to check:**
  - the `best_for` wording of the 3 programs (written by the agent);
  - whether the Google Form should also show the 3 programs.
- Existing paid enrolments without a program stay editable until their type or program changes.

## 10. Pending (1 Dec)

**Built, not live:** commit `f58d600` (programs, individual starts, working report) + migrations `20261130000001–3`. They wait for the owner's go-live OK.

**To build (docs/22 §12):**
1. Attendance punch (`attendance_punches`, per-batch `attendance_mode` and `punch_window`, admin correction with a reason).
2. Timesheet always editable (drop the 12:00 rule; optional `timesheet_open_until` per batch).
3. Per-batch Rules panel (attendance mode, punch window, timesheet window, minimum overrides).
4. Roadmap JSON replace/export with diff preview (library + batch; history-safe).
5. Timesheet export: PDF as document type `timesheet` (letterhead, QR, weekly pages) + .xlsx copy; replaces the working-report print page.
6. HTML document templates (when the owner sends the files); headless Chromium for ZIP.

**Owner inputs:**
- `CRON_SECRET`
- Apps Script `processResponse_()`
- signatories
- Canva PDFs / HTML templates
- document wording
- rotate the Resend key
- the `best_for` wording
- programs on the Google Form?
- project "reopen"
- the stipend-on-transfer decision

**Not yet click-tested live:**
- Daily / EOD
- Projects v2
- batch close end to end
- documents issue → verify → ZIP

## 11. Status snapshot (1 Dec, end of session)

**Live now:**
- migrations up to `20261130000003`;
- code `9924300`: programs ₹499 / ₹1,499 / ₹2,999, individual starts, working report, plus everything earlier.

**Built locally, NOT committed, NOT live (§12 of docs/22):**
1. **Attendance punch + batch Rules + timesheet always editable.** Done; tsc, eslint and vitest are green (235 tests).
   - Migration `20261201000001_attendance_rules.sql`:
     - batch rule columns; existing batches set to `session` mode;
     - `attendance_punches` plus `correct_punch()` (admin, reason audited);
     - timesheet guard: no 12:00 rule, only `timesheet_open_until`;
     - `v_enrollment_stats`: attendance follows the batch mode, plus `attendance_mode`, `att_min_pct`, `eod_min_pct`;
     - `get_my_today` adds `punch`.
   - UI: Overview Rules card + drawer; Home punch button; Daily → Attendance view + "Add or correct punch"; Reports retitled **Timesheet**.
   - Tests: `attendance-rules.test.ts`; daily-eod and v2 tests adjusted.
2. **Roadmap JSON replace/export + Timesheet PDF/.xlsx export.** An agent was still working on this when the session ended.
   - Files: `src/lib/roadmap-json.ts`, replace panels in `/admin/plans` and the batch Plan tab, `src/server/documents/timesheet-pdf.ts` (or pdf.ts), `src/app/api/timesheets/[enrollment]/xlsx/route.ts`.
   - Migrations: `20261201000002_doc_timesheet.sql` (enum), `20261201000003_roadmap_timesheet.sql` (`replace_batch_roadmap`, `replace_library_roadmap`, `doc:timesheet` numbering, template, `guard_documents`).
   - Tests: `roadmap-timesheet.test.ts`, plus unit tests for the JSON validator.
   - **If it is incomplete:** run the checks, finish the missing parts against docs/22 §12.3–§12.4, keep the rules in §5 of this file.

**To ship §12 (next session):**
1. `cd "C:\Users\15ind\OneDrive\Desktop\Quellflow\code\Internship portal"`, then `git status`.
2. Run `npx tsc --noEmit`, `npx eslint src --max-warnings=0`, `npx vitest run`, `npx next build`.
3. Commit with the avarmora identity.
4. With the owner's OK: `npx supabase db push --remote --yes`, then push via the GH_TOKEN command (§5).
5. Live check:
   - punch button in the window;
   - Rules drawer;
   - roadmap export → edit → replace preview;
   - timesheet PDF (needs a signatory) and .xlsx.

**Open owner items (unchanged):**
- `CRON_SECRET` in Vercel
- Apps Script `processResponse_()`
- signatories (sign PNG + title)
- Canva PDFs / HTML templates (rules in docs/22 §12.5)
- document wording
- rotate the Resend key
- the programs' `best_for` text
- programs on the Google Form?
- project "reopen"
- stipend on transfer

**Not yet click-tested live:** Daily/EOD, Projects v2, programs, individual start, batch close end to end, documents issue → verify → ZIP.

## 12. §12 complete (1 Dec, later)

- **Roadmap JSON + timesheet export finished.** All checks green: 276 tests in 15 files, plus the build. Committed locally with the attendance work.
- **Migrations waiting for the live push:** `20261201000001` (attendance + rules), `…0002` (timesheet enum), `…0003` (roadmap replace functions, `get_batch_roadmap`, QF-TMS numbering, template, `guard_documents`, `issue_timesheet`, `issue_my_timesheet`).
- **Student self-issue (`issue_my_timesheet`):**
  - uses the student's own log only;
  - reuses the last timesheet if the log is unchanged;
  - is signed by the batch coordinator's signatory, else the first active signatory. **Owner to confirm this signer rule.**
- **Roadmap matching:** "seq N" is the N-th live item, sorted by date then seq. Removed items with Daily entries, timesheet ticks or a published version are soft-deleted. Library replace updates matched items in place, so batch links stay.

## 13. §12 LIVE (1 Dec)

- Migrations up to `20261201000003` are applied live; commit `e5487c5` is deployed.
- **Live-checked:** batch Overview Rules card, Plan tab "Roadmap JSON: export or replace", "From AA 30 days, v1 · No changes from the library", timesheet .xlsx route (401 without login).
- **Not click-tested:**
  - punch flow as a student;
  - roadmap replace apply;
  - timesheet PDF (needs a signatory);
  - Daily/EOD, Projects v2, programs assign, individual start, batch close end to end.
- **Owner decision pending:** who signs student self-issued timesheets (now: the batch coordinator's signatory, else the first active one).

## 14. HTML document designs (1 Dec, later) – built locally, NOT live

- **What:** the owner's 11 HTML designs are now the documents for offer (+ stipend variant), offer acceptance (from an accepted offer), internship agreement (`tnc`), joining, internship certificate, experience, LOR, and two new types **KPI assessment** (QF-KPI) and **final project submission** (QF-PSR). Original logo (`public/brand/quellflow-logo.png`, bundled inline). Spec: docs/20 §9.
- **Dynamic:** name, college, branch, role, dates, duration, mentor (batch coordinator), offer number, signatory (issuing admin), organisation name, tagline, address, phone, email, website (Settings, Organisation: new fields **Phone on documents** and **Tagline**). Per-type fields are typed in the issue form; required ones block Issue, not Preview. Stipend prints "as per the agreed terms"; amounts in typed fields are refused.
- **Flow:** Issue document → **One student** (fields → Preview, watermarked → Issue) or **Whole batch** (batch + shared fields → Make drafts → list filtered to the batch, preview any → **Issue all**). Batch header has a **Documents** button. Documents open at `/api/documents/<id>/view` with **Save as PDF**; the batch ZIP holds `.html` files for these types.
- **Migrations waiting for the live push:** `20261202000001` (enum: kpi_assessment, project_submission), `20261202000002` (org_settings tagline + contact_phone, numbering, templates, guard_documents). Empty org values get the designs' values; the saved address (Surendranagar, from the seed) is **not** changed.
- **Owner to do:**
  1. Settings → Signatories: upload the signatures. Transparent, trimmed PNGs were made from the files in the repo folder (those files are git-ignored, never committed).
  2. Settings → Organisation: check **Address** (the footer prints it; the designs said Ahmedabad, the saved one is Surendranagar), add **Phone on documents**.
  3. Fill **course** (branch) in student records, or type the branch when issuing; a document is not issued without it.
- **Not click-tested live:** issue → preview → issue for each type, whole-batch drafts + Issue all, student view and acceptance letter, ZIP with HTML files.

## 15. PAUSED (1 Dec, night) – Download PDF + documents folder, half built, NOT committed

**Live:** commit `0df7e8d` (HTML designs) + migrations up to `20261202000002`.

**Local, uncommitted (resume here):**
- Done: `@sparticuz/chromium@158` + `puppeteer-core@25.19` added; `src/server/documents/html/pdf-browser.ts` (local Chrome/Edge or CHROME_PATH, Vercel chromium); PDF route prints HTML designs via Chromium (`?download=1` = attachment, name `<number>_<Name>.pdf` from `docFileName`); batch ZIP prints PDFs (40 s budget, rest as .html); `next.config.ts` serverExternalPackages + outputFileTracingIncludes; migration `20261202000003_documents_folder.sql` (`org_settings.documents_root`); `documentsFolder()` in `src/lib/files.ts`; Settings → Local files "Documents folder" field + action.
- Owner decisions: folder = `<documents_root>\<year>\<code>_<Name>\` (root to set in Settings: `C:\Users\15ind\OneDrive\Desktop\Quellflow\docs\Hiring\`); Chrome/Edge save **straight into the folder** (File System Access API: pick once, handle in IndexedDB, auto-tick "PDF saved"); other browsers = normal download.
- **To do:** (1) client `SavePdfButton` (folder save + download fallback + "Change folder") in the admin doc panel, replacing the file name / folder copy block, and a plain "Download PDF" on the student page; server action `markPdfSavedById(id)`; (2) **every PDF must fit on ONE page** (owner, 1 Dec): the agreement design is 2 pages, so compact it to one A4 page (and check long typed fields on other designs: cap lengths or shrink); (3) tests for `documentsFolder`/`docFileName`, tsc, eslint, vitest, build; (4) check Vercel function size with Chromium, commit, `db push`, push, live test of Download PDF.
- **Owner e2e test (next day):** full flow with realistic dummy data: lead → student → batch → offer (preview, issue, student accepts, acceptance letter) → agreement → joining → daily/attendance → KPI → project submission → complete → certificate → whole-batch drafts + Issue all → verify QR → ZIP. Signatories: link Dharmik to his admin account, fix titles ("founder").

## 16. §15 finished (2 Dec) – Download PDF + documents folder + one-page designs

- **Save PDF** (`src/components/save-pdf-button.tsx`):
  - In Chrome/Edge, the admin picks the documents root once (handle kept in IndexedDB). PDFs save into `<year>\<code>_<Name>\` and "PDF saved" is ticked automatically (`markPdfSavedById`).
  - "Change folder" link; other browsers download normally.
  - Students get "Download PDF" for their own issued or accepted documents only (route checked).
- **All 11 designs fit one A4 page** at worst-case field lengths, checked with local Chrome. The agreement is 2 columns with every clause kept; long text switches to the `fit-1`/`fit-2` styles; max lengths are tightened in `designs.ts`.
  - **Recheck page counts on Vercel**, because its Chromium fonts differ.
- `docFileName` strips accents ("María" → "Maria").
- **Checks:** 324 tests, tsc, eslint and build green. The PDF function with Chromium traces to 82 MB (limit 250 MB).
- **To ship (needs OK):** `db push` (migration `20261202000003_documents_folder.sql`), git push, then live test: Settings → Documents folder; Save PDF on one issued document; page count of each design.

## 17. §16 LIVE (2 Dec)

- Migration `20261202000003` is applied; commit `db154b3` is deployed.
- **First deploy failed:** "invalid deployment package … symlinked directories". Fixed by tracing Chromium from pnpm's real folder (`node_modules/.pnpm/@sparticuz+chromium@*/…/bin/**`) in `next.config.ts`. Keep this path whenever Chromium is upgraded.
- **Not yet live-tested** (the browser pane was signed out):
  - Save PDF on the issued offer `QF-OFR-2627-AA-0001`;
  - PDF page count per design on Vercel's Chromium;
  - Settings → Documents folder.
- **Live test (2 Dec):**
  - Issued offer PDF through Vercel Chromium returns 200, 1 page, file name `QF-OFR-2627-AA-0001_Test-Lead-QA.pdf`. A cold start takes about 10 s.
  - The "Save PDF" button and Settings → "Documents folder (issued PDFs)" are present.
  - The old draft (made before the HTML designs) still prints with pdfme; saving it again switches it to the design.
  - **Owner to try in real Chrome/Edge:** the folder picker (a native dialog), saving into `<year>\<code>_<Name>\`, and the auto "PDF saved" tick.
  - Other designs' page counts on Vercel are unchecked (none issued yet).

## 18. Records folder, pending fixes, E2E (2 Dec)

- **Records folder** (owner): `C:\Users\15ind\OneDrive\Desktop\Quellflow\docs\Hiring\`, with `README.txt` inside. Layout: `2026-27\students\<code>_<Name>\{01_application, 02_payments, 03_documents}`, plus `batches\<code>\close\`.
  - Live Settings: `local_files_root` = that path; `documents_root` is **empty**, so PDFs go to each student's `03_documents`. Payment proof names and folders are shown in the payment form (checked live).
- **Pending fixes:** digest toggle (Settings → Organisation), plan "New share link" (`new_plan_share_token`), project certificate track `PR`, tablet students list, `aria-describedby` on field errors. Default document role is now "`<course>` Intern". Migration `20261202000004_pending_fixes.sql`. 329 tests and the build are green; committed locally; needs the live push OK.
- **E2E on live (dummy student QF-2627-0003 "Riya Shah", batch AA30-2612-S1):**
  - Passed:
    - lead → convert → student (planned program carried over);
    - Start individually (plan, program and date prefilled) → batch + enrolment, fee ₹1,499 from Complete;
    - roadmap v1 published;
    - offer QF-OFR-2627-AA-0002 issued; PDF is 1 page and named `QF-OFR-2627-AA-0002_Riya-Shah.pdf`; no money in the text; `/v/<token>` shows "Valid document … Signed by Ashish Patel";
    - fee recorded, proof path shown;
    - Daily instruction published;
    - working report page with roadmap fill + Issue timesheet.
  - **Findings:**
    1. Assigning does NOT create offer/agreement/consent drafts (docs/19 action map says it should); offers are made by hand.
    2. The offer said "internship as AI Automation"; now fixed to "AI Automation Intern".
    3. **`CRON_SECRET` not set**, so the daily job never runs and enrolments never become active (assigned → active needs accepted docs + cron). Completion, certificates and close are blocked until then.
    4. The report page has two toggles with the same meaning (fill from plan / roadmap); merge them.
  - **Not tested (needs a student login, owner):** accept offer/agreement/consent, punch, timesheet entry, student PDF download; then activation, mark completed, certificates, ZIP, archive.

## 19. 01 Dec 2026: CRON_SECRET live, FE course, first real solo student

- **CRON_SECRET** set in Vercel (production) by the owner; redeployed. `/api/cron/daily` answers 401 without the secret. First automatic run: 03:30 UTC (09:00 IST) daily.
- **Commits:** `9da6043` roadmap JSON accepts Mon–Sat plans (week may count 5 or 6 class days; day up to the plan length; past 22/44/66 is a warning). `83486d0` offer, agreement and joining letter print planned hours from the batch roadmap ("30 days (120 hours)", sessions + tests, skipped/removed items left out); signatory select remounts on the draft's value. `c103268` "Signature: Sign by hand" input on offer, agreement, joining letter and certificate (no signature image; sign the printed copy in ink).
- **New course FE – Frontend Development** (batches). FE 30 library roadmap v1: 24 class days × 300 min = 120 h, day 25 = final review + demo (file copy: `Hiring\2026-27\students\QF-2627-0004_…\01_application\ROADMAP_FE30-2612-S1_120h.json`).
- **First real student QF-2627-0004** (personal details only in the portal and the local records folder, never in this public repo): free, no program, solo batch **FE30-2612-S1**, 01–30 Dec 2026, Mon–Sat, 25 Dec holiday, roadmap v1 published. Offer **QF-OFR-2627-FE-0001** issued by the owner (Dharmik Patel, accept by 02 Dec, 120 hours, with signature image). Agreement and consent are drafts. The student needs the portal invite, then accepts, punches attendance and logs EOD daily (the honest 120-hour record for college).
- Rule: real students' names, contacts, colleges and IDs never go into the repo (it is public); refer to them by portal code.
- **Required record data (src/server/documents/html/required.ts):** every value a design prints from the records (student name, email, college, course/branch, role, dates, duration, signatory, mentor, project title, and for the agreement/joining letter the issued offer number) must be filled, or Issue refuses with "Fill in before issuing: … (where to fill it)". The draft panel lists the gaps. Batch "Issue all" skips a student with gaps and carries on. Typed fields stay checked by `missingInputs()`. Documents never print the office address (footer: email · website, phone).
- **Live reset (01 Dec 2026, evening):** all test data removed from production (test students, leads, batches, documents, payments, invites, unlinked student logins). Kept: courses, library roadmaps, programs, signatories, settings, admins, audit log, and the one real student, renumbered to **QF-2627-0001** (batch FE30-2612-S1). Number counters reset (next offer QF-OFR-2627-FE-0001). Local Hiring folder cleaned to match.
- **PDF file names** now carry the student code: `<document number>_<student code>_<Name>.pdf` (e.g. `QF-OFR-2627-FE-0001_QF-2627-0001_Riya-Shah.pdf`); `documents.data.student_code` is stored from now on. Hand-filed records in `01_application` follow `<TYPE>_<student code>_<Name>.<ext>` (see Hiring\README.txt).
- **Records folder by type (01 Dec 2026, late):** `Hiring\<type folder>\` instead of `<year>\students\<code>_<Name>\…`. Folders: Offer Letters, Agreements, Consent Forms, Joining Letters, Internship/Course/Project Certificates, Recommendation Letters, Experience Letters, KPI Assessments, Project Submissions, Timesheets, Payment Proofs, Applications (`DOC_FOLDER` in src/lib/files.ts). File names carry number + student code + name, so Windows search finds everything of a student by code. Save PDF: folder picked once; afterwards at most one "Allow" prompt (Chrome "Allow on every visit" makes it zero) and never a second picker; if not allowed it downloads instead. `file_patterns.student_folder` is no longer used.
- **Speed (01 Dec 2026, night):** middleware and `getSession()` use `auth.getClaims()` (ES256 JWT checked locally, no Auth round trip); the PDF route sends an ETag (status + content hash) and answers 304 when unchanged, Save PDF revalidates with it; icons cached (1 day browser, 1 week CDN). Warm admin pages 250–500 ms; PDF 5 s cold, ~1 s warm, 304 when unchanged.
- **Batches longer than their plan:** a batch's end date may go past the plan length (Batch → Overview → Details). Its roadmap JSON may use class days up to the batch's calendar days; documents print the duration from the enrolment dates (e.g. "45 days (120 hours)").
- **Real student QF-2627-0001:** batch FE30-2612-S1 now 01 Dec 2026 – 14 Jan 2027 (45 days, Mon–Sat), roadmap v2 published (30 timed days × 4 h = 120 h, 8 untimed catch-up days, daily quiz tasks, Book Finder project; JSON copy in Hiring\Applications). Offer re-issued as QF-OFR-2627-FE-0002 (version 2, sign by hand), FE-0001 replaced.
- **Logo:** the portal shows the official Q mark (`public/brand/quellflow-mark-160.webp`); favicon, icon.png and apple-icon.png made from `Social Media/logo/quellflow-mark-512.png`.
- **Correction (same night):** 38 working days (Mon–Sat, 25 Dec off) × 4 h = **152 h**, not 120. Batch FE30-2612-S1 roadmap v3: every working day is a 4-hour session or test (Saturdays are practice and revision). Offer re-issued as **QF-OFR-2627-FE-0003** and agreement as **QF-TNC-2627-FE-0003** ("45 days (152 hours)", sign by hand); FE-0001/FE-0002 of both are replaced.
- **Start moved (same night):** batch FE30-2612-S1 and the enrolment now run **07 Dec 2026 – 20 Jan 2027** (45 days, 38 working days × 4 h = 152 h). Roadmap re-dated and published as v4. Offer **QF-OFR-2627-FE-0004** (accept by 05 Dec) and agreement **QF-TNC-2627-FE-0004** issued; earlier versions replaced.
- **Documents reset (same night):** all document records, QR scans, acceptances and enrolment change history removed from live (all were test versions); document counters reset. Kept: student QF-2627-0001, batch FE30-2612-S1 (07 Dec 2026 – 20 Jan 2027), roadmap v4. Fresh: offer **QF-OFR-2627-FE-0001** (accept by 05 Dec, sign by hand) and agreement **QF-TNC-2627-FE-0001** (offer ref FE-0001), both "45 days (152 hours)". Consent left as a draft: its template still says "[Wording pending owner approval]" with the demo layout; approve the wording in Settings → Templates before issuing.

## 20. Standard plans: FE, FS, AA × 45 and 90 days (2 Dec) – data LIVE, code commit not pushed yet

- **Owner standard:** 4-hour class days, Mon–Sat, at least 120 hours; roadmap phases explore (light tasks) → intermediate → project; hours are **not** written in the roadmaps (`duration_min` null; the validator no longer asks for it), so documents print the duration only ("45 days").
- **Plans (library, `content/plans/*.json`, checked by `tests/unit/content-plans.test.ts`):** FE-45, FS-45, AA-45 = 38 class days; FE-90, FS-90, AA-90 = 75 class days. Saturday = test or review; buffer day and "Final project demo" milestone at the end.
- **Migration `20261202000005_plan_45_days.sql` (live):** `course_plans.duration_days` allows 30/45/60/90; `add_tech_stack()` makes 45- and 90-day plans. `roadmap-json.ts` accepts 45 (needs the code push for "Replace roadmap" on 45-day plans in the UI).
- **Live reset (2 Dec):** deleted all documents, QR scans and acceptances; the old batch FE30-2612-S1 with its enrolment and roadmap; all old course plans and library roadmaps; courses DA, DO, ML, QA; document and batch number counters. Kept: student QF-2627-0001, lead, programs, signatories, settings, admins, audit log.
- **Created:** 6 library plans with roadmaps v1; batch **FE45-2612-1** (group, 07 Dec 2026 – 20 Jan 2027, Mon–Sat, 38 class days, punch 09:00–11:00, capacity 20), roadmap v1 published; QF-2627-0001 assigned (free, "Referred by a friend; no fee").
- **Not done (owner):** offer, agreement and consent were not drafted (assignment ran in SQL, not through the app): Documents → Issue document → Whole batch → FE45-2612-1 → Offer letter → Make drafts → preview → Issue all; same for the agreement. Consent wording still pending. Student portal invite not sent yet. Plan summaries (public share page text) are empty.

## 21. Google Sheet records backup (2 Dec)

- `GET /api/export/records` (Bearer `RECORDS_EXPORT_SECRET`, 16+ chars, owner sets it in Vercel): students, latest enrolment, issued documents (number, status, verify link, PDF saved) and batches. No money, no ID copies. 401 without the secret.
- `scripts/apps-script/records_sync.gs`: paste into the Google Sheet's Apps Script, set Script properties `RECORDS_URL` and `RECORDS_SECRET`, run `setupRecordsSync` once: sheets Students / Documents / Batches are rewritten every 15 minutes, plus a "Quellflow > Sync from portal now" menu. Other sheets (notes, attendance log) are never touched.
- Local Excel `Hiring\Quellflow_Internship_Records.xlsx` stays as the offline copy.
