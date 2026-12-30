# M24 · University pack

| | |
|---|---|
| Depends on | M18 (speed rules, 02 §6). M19 (tenancy, memberships with details and scope, `can()` and `scopeFilter()`, People and its CSV import, the students' address with sign-in by code or by ID and PIN, `joining: 'added'` for a University (T7b), the marking-policy rewording of T2). M20 (module registry and `requireModule`, the settings page as one page of sections (UX-11), the side panel, words by kind, `tests/e2e/ux.spec.ts`, filters without pills). M23 (the word "batch": its §19 Q7 asks M24 to rename the intake to `Intake`; its partial unique index on runs). M26 (DPDP duties that cover the APAAR id) |
| Requirements | UNI-01 to UNI-05, UNI-06 (Should), UNI-07, UNI-09, UNI-10. UNI-08 (Could) is not built |
| Decisions | D38 (what the pack holds), D1, D4, D5, D6, D8, D10, D16, D17; the owner's UX rules of 16 Dec 2026 (`docs/04-UX.md`) |
| Modules | `structure` (reshaped: guided setup, classes, the attendance rule), `evaluation` (reshaped: the workspace's own marking policy), `outcomes` (reshaped: outcomes per programme, course-exit survey, direct and indirect weights). No new key |
| Permissions | None added. Used: `structure.manage`, `evaluation.manage`, `evaluation.view`, `outcomes.manage`, `reports.view`, `courses.manage`, `courses.view`, `members.manage`, `members.view`, `workspace.settings` |
| Collections | New: `markingPolicies`, `surveys`, `surveyResponses`, `exportFiles`. Renamed: `batches` → `intakes`. Changed: `programs` (outcomes), `courses` (`coMap.outcome`), `attainments` (codes, indirect values), `settings` (`evaluation` and `grading` give way to `markingPolicies`; `attainment`; new `attendanceRule`), `offerings` (`intakeId`, `elective`, `policy`), `internalMarks` (parts), `rubricMarks` (component), `assessments` (`countsToward`), `memberships` (`intakeId`, `apaarId`), `enrollments` (a source), `terms` (`status` gone), `gradeSheets` and `syncRuns` (`intakeId`; kinds), `curriculumentries` (`semester`) |
| Routes | New: `/structure` (Departments), `/structure/programmes`, `/structure/terms`, `/structure/programmes/[id]` with `/outcomes` and `/batches`, `/classes`, `/exams`, `/exams/[intakeId]`. New as well: `/settings/marking-policy`, the full-screen editor (M20 shows the old policy as a Settings section with three Edit modals, which this replaces). Changed: `/courses/[offeringId]/marks`, `/courses/[offeringId]/outcomes`, `/courses/[offeringId]` (survey card), `/reports/attainment`, `/api/files/[...key]` (purpose `export`), M20's settings page (three sections), M19's People (APAAR, import columns), `/home` (setup line). Removed: `/admin`, `/admin/departments`, `/admin/programs/**`, `/admin/terms`, `/admin/offerings`, `/admin/exams/**`, `/courses/[offeringId]/marks/[component]`, `/api/exports/internal-marks` |
| Packages | — (`write-excel-file` 4.1.1 and `papaparse` 5.7.0 are installed, 03 §1.2; their rows gain `worker/jobs/exports.ts` under "May be imported in") |
| Env vars | — |
| Components | Added to the inventory (03 §6.4) as required client boundaries: `marking-policy-editor` (`MarkingPolicyEditor`, the full-screen editor, UX-06), `survey-steps` (`SurveySteps`, one outcome per step in the survey modal, UX-05) |

> **Settled on 30 Dec 2026, before the work started** (`01-PRODUCT.md` D38; the plan the owner approved that day). This file was written on 16 Dec, before M20b to M22b were built. It has since been read against the code and against the rule books of five universities and colleges, left unnamed here. Where a section below disagrees, this list wins until the task that builds the section corrects it in its own commit; file and line numbers below are of 16 Dec.
>
> - **Three parts, each live by itself (§14).** A university and its term set up (T0 to T5); marks by its own rules (T6 to T9); outcomes, the survey and files (T10 to T13). In each the server comes first, then mock-ups for the owner, then the screens as drawn, then a push with the owner's yes.
> - **Two checklists (§4 J1).** Once, on `/structure`: departments, programmes, batches and sections, terms, courses with their semesters, people and, from Part 2, the marking policy. Every term, on `/classes`: make the classes, give them their teachers, open them.
> - **A term in one go (UNI-10).** Each course of a programme has a semester. The academic year turns in June: a term that starts from June to November is odd, from December to May even, so a batch of 2026 is in semester 1 in July 2026 and in 2 in January 2027. One window shows every batch with its semester, which can be changed there, and the classes it will get. The worker makes them, one class a transaction, with the section's students; a course of a basket with a choice gets one class for the whole batch, without students. A second run makes nothing twice. Teachers come from one pasted list. Classes are opened, closed or, while nothing is in them, taken away together.
> - **Who comes later joins their section's classes by themselves,** and who changes section moves, but never out of a class where they have marks or attendance: that one is named instead. Someone a teacher added by hand is never moved.
> - **One file for students and teachers,** which also puts right the details of those already here. A row needs an e-mail or a roll number; without an e-mail the roll number is the ID to sign in with. The file makes no PIN: slips are printed a section at a time, as thousands of PINs would keep a request too long.
> - **A term's state comes from its dates,** not from a field someone must remember to change, and terms may overlap: first-years often begin later.
> - **`batches` (M23) stays on for universities.** Off, it would take away copying lessons between classes and giving a test to a class. There a run is a "class", and "batch" is the yearly intake only.
> - **Several marking policies (UNI-09),** a collection in place of §5.7's one form. Each has a name, the starting year it counts from (empty: every batch), its programmes (empty: all), the parts of §5.7, the least marks to pass (internal, exam, both together, each a percentage or none), the best of a part's tests where the part says so, the rounding, and the grade scale, a setting of its own today. A batch takes a policy that names its programme before one for all, and then the one with the latest year not after its own.
> - **Why least marks:** today 40 of 40 internal marks and 0 of 60 in the exam is grade P, a pass. Below one of them the grade is the scale's last, with the reason on the sheet. A component with no exam asks for no exam mark. Policies made from what exists have none, so no old result changes.
> - **No `confirmed`.** Classes are refused while no policy covers their batch. A class keeps its own copy; one button on the policy gives its new version to its unlocked classes and names those it cannot change, in place of **Use the current policy** on each class.
> - **The survey (§4 J5) starts with nothing chosen,** an exception to `04-UX.md` §3: a ready-made answer gets sent by mistake.
> - **A tenth export, `gradeSheets` (§8.7):** credits, grades, points and the APAAR id, which the national credit bank asks for. Date of birth, gender and the Aadhaar name are not collected.
> - **What exists moves inside each deploy (§13),** at the start of `scripts/sync-indexes.ts`, before the new release is switched on. New names are written beside the old ones, which go only with the next part, so the release before can come back. No dump is taken and the worker is not stopped. In Part 2 every class's marks are worked out with the new code and compared with the stored ones; one difference stops the deploy.
> - **Already true:** the curriculum's `stream` and `courseType` went with M19; the marking policy's old pages, `ChipInput`, `overseenDepartments`, `managesDepartment` and `app/(app)/admin/users/` with M19 and M20; the credits of a pasted course need a reader of their own (`parseCredits` does not exist).

## 1. Goal

A university or college that the superadmin has set up gets, in one sitting, its departments, programmes, batches with sections, terms, courses and students, from a checklist on one page whose every step is a modal with one box to paste lines into or one file to drop. Nothing names the old customer: the marking policy, the programme outcomes, the attendance rule and the grade scale (M20's Grades section) are the workspace's own settings, with neutral defaults it confirms.

With `evaluation` turned on, internal marks follow the workspace's own marking policy: the parts of each component (theory, practical, project), their marks, where each part's marks come from, and how the course percentage is rounded. Locks, unlocking with a reason, grade sheets and the marks exchange with the exam section keep working as before, now gated by `evaluation.manage` and visible to Deans and Heads of department within their scope. With `outcomes` turned on, each programme has its own programme outcomes and specific outcomes (the 11 NBA 2025 outcomes by default), courses map to them, students answer a short course-exit survey, and attainment is shown direct, indirect and overall with weights the workspace sets (80/20 by default).

At the end: a University workspace runs a term end to end without a spreadsheet: setup, classes, marks, locks, grade sheets, attainment, and CSV or Excel files of outcomes, attainment, marks and attendance that assume no accreditation format. The attendance minimum is a setting, the APAAR id sits on the student's membership, the intake "batch" has one name in the code (`Intake`), and every M24 screen follows `docs/04-UX.md`.

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| R2 | "university which has different patterns and structure so research about it" | Policy, outcomes, weights and threshold are settings, not constants |
| R3 | "remove all the unncessary things like co po mapping … single person wont need … co po or department programs" | Everything here sits in `structure`, `evaluation`, `outcomes`; off for other kinds (D5) |
| R5, R6 | grouping for access; "so many forms to fill in this lms makes it very wierd" | Permissions per module; setup by pasted lines, one field per step |
| Owner, 16 Dec 2026 (`docs/04-UX.md`) | read first, new and edit in modals, the right control, little scrolling | §7 gives each screen its pattern and each field its control; the academic screens of 04-UX §6 are put right (T11–T16) |
| D1 | records always live | Marks, attendance, grades, attainment, survey answers, exports: live regions only |
| D4, D16 | the old customer's data, labels and wording go | Its policy values, PSO titles ("Higher education, Entrepreneurship, Placement"), course labels and comments go |
| D5 | CO-PO, attainment, internal marks, grade sheets, exam exchange: optional, off by default, superadmin turns on | Every M24 function calls `requireModule`; jobs skip a workspace with the module off |
| D6 | roles are the workspace's; flexible | Dean and Head of department are scoped presets (01 §7.3–§7.4), not code paths |
| D10 | one box, then a checklist | The setup is a checklist; each step one box |
| `universities-and-regulation.md` §2 | 1,289 universities, 48,246 colleges; about 96 % affiliated (inference) | Internal marks and exam exchange matter to most; curriculum design does not |
| same §1 "NBA" | SAR of 14 Jan 2025 lists PO1–PO11 [P]; secondary sources disagree, 11 or 12 POs (§Conflicts) | 11 POs by default; any count from 1 to 15 allowed; existing 12-code programmes keep their codes (§13) |
| same §1 "NBA" | Tier-II manual: "PO Attainment level will be 80% of direct assessment + 20% of indirect assessment"; "may describe the pre-2025 format" | 80/20 default, editable, combined at outcome level (§10.3); flagged unverified |
| same §1 "NBA" | indirect from exit surveys, employer surveys, co-curricular activity (Mar 2022 webinar) | UNI-04 builds the course-exit survey only; the other two sources are not built (§3 Out) |
| same §1 "NBA" | 2,016 programmes accredited in 2022 | `outcomes` stays "on request" |
| same §1 "NAAC" | binary framework "proposed" (5 Dec 2025), portal not working through Sept 2026 [S] | Exports carry plain tables; no NAAC or NBA template |
| same §1 "Attendance and AICTE" | "No single national 75% mandate was found" [S] | The minimum is a setting with no default value |
| same §1 "UGC online" | "Not found: … CBCS/continuous internal evaluation rules" | No national marking scheme to copy; the default policy is a neutral starting point the university confirms |
| same §1 "NEP 2020 items" | ABC ID is the 12-digit APAAR id [S]; IIT Guwahati June 2025 "Mandatory for All Students" [P]; nationwide mandate unconfirmed | Optional APAAR id on the membership, 12 digits |
| same §1 "UGC online" | SWAYAM up to 40 % per semester; credit transfer has "few takers" [S] | UNI-08 waits (§3 Out) |
| same §6 | faculty compute CO-PO in home-made Excel; training is the barrier (60 % lack of training, 50 % resistance) | Excel and CSV exports; plain words; a guided setup |
| same §3 | incumbents Rs 200–1,200 per student a year | M24 adds no paid service (§12) |
| `product-and-usability-evidence.md` §3–§4 | Google Classroom starts from a class name; ≤ 2 levels of disclosure (NN/g); most checkouts need about 8 fields and field count hurts more than steps (Baymard); a checklist with a head start is finished more often (Nunes and Drèze, about 1/3 against 1/5) | Setup steps of one field each, shown as a checklist with its progress; advanced settings one level down |
| `multi-tenant-architecture-and-roles.md` §3 | a scoped membership, not a new role | Dean and Head of department use M19's scope |
| `research/2026-12-product-and-architecture.md`, Risks | "Weights, PO counts, attendance thresholds and report formats are workspace settings. NAAC exports stay format-neutral" | The milestone's shape |
| `video-live-and-hosting-cost.md` §6 | $0.13, $0.020, $0.013 a learner a month at 1k, 100k, 1M | M24 adds documents and worker minutes only (§12) |

Facts from the code:

- The intake is `Batch` (`lib/models/batch.ts:3-14`: `programId`, `name`, `startYear`, `sections`, `status`). M19 keeps `batchId` in a membership's details and adds `scope.batchIds` for institute batches (M19 §5, membership table), so one document would hold two meanings of "batch"; M23 writes "run" for its batches and asks M24 to rename the intake to `Intake` (M23 §19 Q7).
- Outcome codes are fixed: `OUTCOME_CODES` PO1–PO12, PSO1–PSO3 (`lib/schemas/structure.ts:12-28`); "the codes PO1–PO12 and PSO1–PSO3 are fixed; a programme only titles them" (`lib/models/program.ts:4`); a new programme gets the old customer's PSO titles (`lib/domain/catalog.ts:52-57`, used at `app/(app)/admin/actions.ts:94`). The CO map lives on the course with an enum of those codes (`lib/models/course.ts:19-26`), and so do attainment records (`lib/models/attainment.ts:74,81`).
- The marking policy is one fixed shape of 29 numbers with the old customer's parts (`lib/schemas/settings.ts:102-187`): mid-terms 15 + 15, assignment 5, attendance 5 with bands 90/85/80/75, end-semester 60, a 6-criterion practice rubric of 50, project rubrics of 100. Each credit class copies it when created (`app/(app)/admin/offerings/actions.ts:113`) and reads its copy (`lib/data/internal-marks.ts:25-28`).
- Internal marks: `computeInternalMarks` (`lib/domain/evaluation.ts:104-149`) adds parts per component; the course % is the credit-weighted mean rounded up to a whole number (`:13-24`, `ceilTo`); grade sheets use the policy's maxima (`lib/domain/grades.ts:14-29`).
- The minimum attendance is `attendanceMinPct` inside the policy (`lib/schemas/settings.ts:112`, default 75), read by the course list and People (`lib/data/classroom.ts:313-327`, `:855-909`; `app/(app)/courses/[offeringId]/people/page.tsx:104,110,344`) through `shortOfAttendance` (`lib/domain/attendance.ts:42-44`). The live-class presence share `liveThresholdPct` (`lib/schemas/settings.ts:188-197`) is a different rule and stays in `live`.
- Attainment: CO value = `cieWeight × CIE level + seeWeight × SEE level` (`lib/domain/attainment.ts:75-147`); programme value = mean of courses, sections averaged first (`:151-183`); worked example `:188-230` with vectors in `lib/domain/attainment.test.ts`. No indirect attainment exists.
- The exam-section file is built inside a request and its bytes pass through Next.js (`app/api/exports/internal-marks/route.ts:22-122`), against 02 §5.3. Excel files are already made in the worker with `write-excel-file/node` (`worker/jobs/test-files.ts:10,590-608`) and served through `/api/files` (`app/api/files/[...key]/route.ts:123-134`).
- CSV reading fixes the comma (`lib/domain/csv.ts:23`) and caps files at 5,000 rows (`:13`); server actions accept 2 MB (03 §1.3; `lib/schemas/structure.ts:99-102`).
- Screens that break the UX rules (04-UX §6): standing forms and chip inputs on `app/(app)/admin/programs/[id]/page.tsx:385,445`; an inline file form on `app/(app)/admin/exams/[batchId]/page.tsx:437`; the inline map form in `components/course-outcomes.tsx:146`; a page per list (`app/(app)/admin/page.tsx`).

## 3. Scope

### In

| Id | What is built |
|---|---|
| UNI-01 | Setup checklist on `/structure`: departments (with schools), programmes, batches and sections, terms, courses with codes, credits and semesters (part of `structure`, 01 §6.3), students and teachers from one file; the structure screens rebuilt to 04-UX |
| UNI-10 | The term's classes made in one go with their students, teachers from a pasted list, classes opened, closed or taken away together, who comes later seated by themselves; the classes screen rebuilt to 04-UX |
| UNI-02, UNI-09 | Marking policies as the workspace's own (a name, from which starting year, for which programmes; parts, marks, sources, attendance bands, the best of the tests, least marks to pass, rounding, the grade scale) in a full-screen editor, in place of M20's Edit modals (M20 §7.11); internal marks, locks, unlock with reason, grade sheets and the exam-section exchange on it; the Marks tab and Exams rebuilt to 04-UX |
| UNI-03 | Programme outcomes and specific outcomes per programme (1–15 POs, 0–5 PSOs, each a name and statement); 11 NBA 2025 POs by default; course maps by code |
| UNI-04 | Direct and indirect weights per workspace (80/20 default); a course-exit survey per class; indirect values per CO, per outcome and per programme; overall attainment |
| UNI-05 | The minimum attendance as a workspace setting (none by default) and every reader of it |
| UNI-06 | The APAAR id on a student's membership: entered, imported, masked, exported, audited |
| UNI-07 | Exports of outcomes, CO maps, attainment, internal marks, marks by part, attendance, grade sheets and the exam-section file, as CSV or Excel, made in the worker |

### Out

| Out | Why |
|---|---|
| UNI-08: SWAYAM credits against a programme within the 40 % cap | Could; waits for the owner (01 §12). Credit transfer has "few takers" (`universities-and-regulation.md` §1). §19 Q14 |
| Employer, alumni and graduate-exit surveys; co-curricular indirect attainment | UNI-04 names course-exit surveys only |
| NBA SAR, NAAC SSR or any accreditation template | W10 "exports that do not assume a format"; NAAC's framework not launched |
| Second sittings of an exam, CGPA across terms, grace marks, barring from an exam for low attendance | The exam section's own system does these (D38) |
| Weighting assessments inside a part | Not asked; a part takes the mean of its assessments, or of the best of them (UNI-09) |
| L-T-P credit display | Credits stay theory-practical-project (`lib/domain/catalog.ts:38-39`). §19 Q12 |
| A link to the university's exam system or student information system | 01 §10.2 (SSO and SIS links out); the exchange stays a CSV file |
| A course "type" label replacing `COURSE_TYPES` | Removed with the old customer (M19 T2); a programme's baskets already say core or choice (`lib/schemas/structure.ts:30`) |
| AI writing marks, attendance or attainment | 01 §10.2, AGENTS.md law 7 |
| Renumbering an existing programme's outcomes from 12 to 11 | Renumbering changes what saved maps mean (§13); §19 Q6 |

## 4. Journeys

Typed entries are counted as in 01 §9 rule 8: a field a person types or chooses.

### J1 · The owner sets up the university (UNI-01)

1. The superadmin creates the workspace with kind University; the owner accepts the invitation and lands on Home, which shows one line: "Set up your university: 0 of 8 steps done." with **Continue setup** (7 steps without `evaluation`).
2. **Structure** page, heading "Academic structure", help "Departments, programmes, batches and terms that classes and marks hang from." Above the tabs, the checklist "Set up your university":
   1. Departments · "Not added yet" · **Add departments**
   2. Programmes · **Add programmes**
   3. Batches and sections · **Add batches**
   4. Terms · **Add terms**
   5. Courses · **Add courses**
   6. People · **Import people**
   (Students sign in at the university's address, `<slug>.<our domain>`, shown under the checklist with **Copy**. Only the people imported can join: a University starts with `joining: 'added'`, M19 LRN-05.)
   7. Classes for this term · **Create classes**
   With `evaluation` on, a step 8 "Marking policy · Not confirmed yet" · **Check the marking policy**.
3. **Add departments** opens the modal "Add departments" with one text area, **Departments** (1 entry): "One per line: code, name, and the school's code and name if you have schools." Example in the placeholder only: `CSE, Computer Science and Engineering, SOET, School of Engineering and Technology`. Note: "Paste from a spreadsheet or type. A line whose code is here already changes its name." A line without a school leaves the one the department has; a school is named on one of its lines. Button **Add departments**. Success: "4 departments added. 1 school added." The step shows "4 departments".
4. **Add programmes**: text area **Programmes** (1): "One per line: code, name, department code, semesters." From Part 3 (T10), with `outcomes` on, radio **Start each programme with** (2): "The 11 NBA engineering outcomes" (chosen) · "No outcomes; I will add them". A programme that has classes stays in its department. Button **Add programmes**.
5. **Add batches**: text area **Batches** (1): "One per line: programme code, year it starts, sections." (`BTCSE, 2026, A B C`). Each batch is named from its programme and its years ("BTCSE 2026–30"), here and in every list, so no list needs the programme beside it. A batch that is here gains the sections it does not have and never loses one. Button **Add batches**.
6. **Add terms**: text area **Terms** (1): "One per line: code, name, first day, last day." (`2026-ODD, Odd semester 2026, 15-07-2026, 10-12-2026`). Dates as 15-07-2026, 15/07/2026 or 2026-07-15. A term is current from its first day to its last, and two may overlap. Button **Add terms**.
7. **Add courses**: text area **Courses** (1): "One per line: code, title, credits as theory-practical-project, programme code, semester, and a basket if students choose from one." (`CSE2101, Data Structures, 3-1-0, BTCSE, 3`). A course the catalogue has is added to the programme as it is there: a line with another title or other credits is wrong, as it may name the wrong course. A new code makes the course. A new basket is one students choose from. Button **Add courses**.
8. **Import people** opens M19's **Import from a file** modal with this workspace's columns listed: roll number, name, e-mail, role, programme, batch, section and APAAR id for students, employee id and department for teachers (1 file). Only an e-mail or a roll number is needed, and a column's name is read however it is written ("Roll No."). A batch is its year with the programme, or its name. Nothing is saved until every row is right, and one try names every wrong row, in the modal: "Row 14: Batch 2027 of BTCSE does not exist. Add it under Batches first." Someone here already, by e-mail or by roll number, keeps their name and role, and their row puts the rest right; an empty cell leaves what they have. Success: "598 people added. 600 people without an e-mail: print their slips. Not read: Phone."
   A student with an e-mail signs in with a code. One without signs in with the roll number and a PIN, which the file does not make: **Print slips** on People, for a batch or one of its sections, gives each their first PIN, 200 at a time by roll number (M19 J10). Printed once, a slip that is lost is replaced on the student's own panel.
9. **Create classes** opens "New classes" (§7, S6): **Batch** (1), then **Term** (2), **Courses** (3, ticked from the batch's programme), **Sections** (4, all ticked). Button **Create classes**. Success: "12 classes created; 720 students enrolled."
10. **Check the marking policy** opens the full-screen editor (J2). Saving it ticks the step.
11. When every step is done the checklist folds to one line, "Setup done", with **Show steps**.

Errors, in the modal beside the field (UX-19), nothing saved until every line is right, the first ten named and the rest counted: "Line 3: This line has 2 values; it needs 4. If a name has a comma, put it in quotes." · "Line 5: There is no department EEE. Add it under Departments first." · "Line 2: Write its first and last day like 15-07-2026." · "Line 4: CSE is on line 1 already." · "Add up to 200 lines at a time."

Typed entries for a college with 1 school, 4 departments, 4 programmes, 4 batches of 3 sections, 2 terms, 40 courses and 600 students: **8** (5 text areas, the outcome radio, the file, the batch in the classes modal; the term, courses and sections come pre-chosen; the marking policy step is a review, J2). The lines themselves are pasted from the university's spreadsheet. The same set-up in the first build's forms took 68 entries before any course: departments 4 × 4 fields, programmes 4 × 5, batches 4 × 5, terms 2 × 6 (`lib/schemas/structure.ts:106-184`).

### J2 · The marking policy and a teacher's marks (UNI-02)

1. Settings › **Marking policy** section (read-only, UX-01): "Theory: Internal assessment 40 · End-of-course exam 60", "Practical: Lab work 50 · Examiner 50", "Project: Project work 50 · Examiner 50", "Course percentage: rounded to the nearest whole number". Button **Edit marking policy**. Grades are M20's section beside it.
2. The full-screen editor "Marking policy" (UX-06): three sections, Theory, Practical, Project, each a table of parts: **Name**, **Marks**, **Where the marks come from** (radio: "Assessments that count toward it" · "Entered by the teacher" · "Attendance" · "Project reviews", the last only for Project with `projects` on), and **End-of-course exam marks**; a line under each: "Parts and exam add up to 100." An attendance part shows its bands: "At least __ % attendance gives __ marks". Then **Course percentage** (radio: "Round up to a whole number" · "Round to the nearest whole number" · "Keep two decimals"). **Save marking policy** · **Cancel**.
3. Saved: "Marking policy saved. New classes use it. Existing classes keep the policy they started with until you choose Use the current policy on a class."
4. A teacher creates an assessment; the new-assessment modal's **Counts toward** (radio) lists the class's assessment parts ("Internal assessment") and "Not counted" (1 entry beyond today's fields).
5. The class's **Marks** tab shows the class's marks read-only. **Enter marks** (shown when the class has a part entered by the teacher) turns the table into a grid for those parts only (UX-01 exception: marks in a grid); **Save marks** · **Cancel**. Typed entries: one per student per entered part.
6. Locked marks show "Locked 3 Dec 2026 by the exam section"; the grid is not offered.

### J3 · The exam section closes a term (UNI-02)

1. **Exams** → term dropdown → the batches of that term with "Classes locked 10 of 12" and the grade-sheet state. A row opens `/exams/<batch>?term=…`.
2. The batch page shows four sections in order: "Lock the internal marks", "Send them to the exam section", "Bring back the marks", "Publish grade sheets" (as today, `app/(app)/admin/exams/[batchId]/page.tsx:103,136,166,184`).
3. **Lock complete classes**; a class with gaps shows **Lock…**, a modal "Lock CSE2101 · A?" with **Why lock now?** (text area, at least 10 characters) (1). **Unlock…**: "Unlock CSE2101 · A?" with **Why unlock it?** (1).
4. **Make the file** (the exam-section file) starts an export; the page says "Making the file. We will tell you when it is ready." The bell shows "Your file is ready: File for the exam section, BTCSE 2026–30, Odd semester 2026".
5. **Bring back the marks** opens a modal with a drop area **The exam section's file** (1). Row errors stay in the modal.
6. **Work out grade sheets**, then a student row opens their sheet in a side panel (UX-12) with **Print**. **Publish grade sheets**; **Unpublish…** asks **Why unpublish them?** (1).

### J4 · Programme outcomes and a course map (UNI-03)

1. Structure › Programmes › a programme › **Outcomes** tab: "PO1 Engineering knowledge" … "PO11 Life-long learning", each with its statement, and "Programme-specific outcomes: none yet." Buttons **Add outcome**, and **Edit** on each row (in its side panel).
2. **Add outcome** modal: **Kind** (radio: "Programme outcome (PO12)" · "Programme-specific outcome (PSO1)") (1), **Name** (2), **Statement** (3). **Add outcome**. The code is given by position and never typed.
3. **Remove** appears only on the last PO and the last PSO; its confirm names the code and the courses that map to it: "Remove PSO2? 3 courses map to it; their links stay but are not counted for this programme."
4. On a course's **Outcomes** tab the map shows read-only; **Edit map** opens a large modal with one row per CO and one column per outcome code of the programmes that list the course; each cell a box for 1, 2 or 3, blank for none (entries: the cells changed). **Save map**.

### J5 · Course-exit survey and attainment (UNI-04)

1. Teacher, course **Outcomes** tab, section "Course-exit survey": "Not open. Students rate how well the course met each outcome." **Open survey** → modal **Closes on** (date picker, default today + 14 days) (1) → **Open survey**. Students get the notice "Rate how well Data Structures met its outcomes".
2. Student, course Overview card "Course survey · closes 30 Dec" with **Answer the survey**: a modal, one outcome per step: "CO2 · Use control flow and loops. How well can you do this now?" with radio "Not at all" · "A little" · "Fairly well" · "Very well"; choosing one moves on; **Back**; the last step **Send my answers** (one choice per CO). Above the first step: "Your teacher sees only the class's averages, never your answers." Afterwards the card says "Thank you. You answered on 18 Dec."
3. Teacher sees "41 of 60 answered" and, from 5 answers, the mean per CO. **Close survey** (confirm: "Close the survey? Students who have not answered can no longer answer.").
4. Attainment on the course and in Reports › Attainment shows three rows per outcome: **Direct**, **Indirect**, **Overall** ("80 % direct + 20 % indirect"), and "Direct only" where no survey was answered.

### J6 · A Dean or a Head of department (scope)

A Dean (scoped to a school) opens Reports and Exams and sees only the school's departments, programmes, batches and classes: marks, grade sheets and attainment read-only, no lock or publish buttons (UX-03). A Head of department (scoped to a department) also opens **Classes** and creates and staffs their department's classes (`courses.manage`). Neither sees Structure or the marking policy's Edit button. Typed entries: none.

### J7 · An export (UNI-07)

1. On Reports › Attainment, Exams, a class's Marks or Outcomes tab, or a programme's Outcomes tab: **Export** opens "Export" with **What** (radio of what that screen holds, or a dropdown when there are 5 or more), **Term** where the screen has not fixed one, and **Format** (radio "Excel" · "CSV"). Up to 3 entries. **Make the file**.
2. "Making your file. We will tell you when it is ready." Below, "Your recent files" lists the last five for this screen with **Download** (7 days).

### J8 · The APAAR id (UNI-06)

People › a student's side panel shows "APAAR id •••• •••• 9012". **Edit details** (M19's modal) gains **APAAR id (optional)**, a text box with the number keypad (1). Error: "An APAAR id has 12 digits." The student sees their own id on their profile, read-only.

## 5. Data model

All collections below are tenant-owned (`tenantScoped`, 02 §7.5): `workspaceId` is added by the plugin and leads every index.

### 5.1 `intakes` (renamed from `batches`, T1)

Fields unchanged (`lib/models/intake.ts`): `programId` ObjectId required; `name` String ≤ 80 required; `startYear` Number 1990–2100 required; `sections` [String ≤ 10], ≤ 20, unique; `status` `active` · `graduated`, default `active`. Index `{ programId, startYear }` unique (a programme's batch by year: setup lines, the people file). What means the intake is `intakeId` on `offerings`, `gradeSheets`, `attainments`, `syncRuns`, `memberships` and in job payloads. `batchId` and `batchIds` are left only where they mean a run (M23): `scope.batchIds`, `can(…, { batchId })`, `givenTo.batchIds`. The word on the screens, in the activity log (`entity: 'batch'`), in addresses (`?batch=`) and in what the student app reads (`batch`) stays "batch".

### 5.2 `programs`

| Field | Type | Req. | Default | Limits |
|---|---|---|---|---|
| `outcomes` | [{ `code` String, `kind` `po`·`pso`, `name` String, `statement` String }] | yes | `[]` | ≤ 15 `po` and ≤ 5 `pso`; `name` ≤ 80; `statement` ≤ 500, may be empty for a migrated code (shown "No statement yet") |

Removed: `outcomeTitles` (`lib/models/program.ts:5-11`). Invariants: codes are `PO1…POn` then `PSO1…PSOm` in order, given by position; only the last of a kind is removed; a code is never renumbered. 15 + 5 = 20 columns keeps the map within the large modal (`sm:max-w-6xl`, 72 rem = 1,152 px, `components/form-dialog.tsx:19`): a 160 px CO column plus 20 × 48 px = 1,120 px (UX-24: a modal never scrolls sideways). The caps are this milestone's assumption (§19 Q18). Indexes unchanged.

`OUTCOME_CODE` (`lib/schemas/outcomes.ts`): `/^PO([1-9]|1[0-5])$|^PSO[1-5]$/`. `NBA_ENGINEERING_POS`: the 11 POs of §10.4.

### 5.3 `courses` and `attainments`

- `courses.coMap.outcome`: String matching `OUTCOME_CODE` (was the enum, `lib/models/course.ts:22`). Unchanged: ≤ 225 cells (`CATALOG_LIMITS.coMap`), level 1–3.
- `attainments.cells.outcome`, `attainments.outcomes.code`: String matching `OUTCOME_CODE`. Added:

| Field | Type | Req. | Default | Notes |
|---|---|---|---|---|
| `cos[].indirect` | { `responses` Number ≥ 0, `value` Number 0–3 or null } | yes | `{ responses: 0, value: null }` | from the class's survey |
| `outcomes[].indirect` | Number 0–3 or null | yes | null | mapping-weighted, 2 dp |
| `survey` | { `responses` Number, `enrolled` Number, `closedAt` Date or null } or null | no | null | |
| `config.directPct` | Number 0–100 | yes | 80 | the settings used, as `config` already snapshots (`lib/models/attainment.ts:14-28`) |

`outcomes[].value` keeps its meaning: the direct value.

### 5.4 `surveys` (new)

| Field | Type | Req. | Default | Limits |
|---|---|---|---|---|
| `offeringId` | ObjectId | yes | — | one per class |
| `courseId` | ObjectId | yes | — | |
| `cos` | [{ `coId` ObjectId, `code` String, `statement` String }] | yes | — | the course's COs when opened, ≤ 15 (`CATALOG_LIMITS.cos`) |
| `status` | `open` · `closed` | yes | `open` | |
| `opensAt`, `closesAt` | Date | yes | now, now + `surveyDays` | `closesAt` 1–60 days after opening |
| `openedBy`, `closedBy` | ObjectId | `openedBy` yes | — | |
| `closedAt` | Date | no | null | |

Index `{ workspaceId, offeringId }` unique (a class's survey: Outcomes tab, Overview card, attainment job). Invariant: answers only while `status = open` and now < `closesAt`. Opening again after closing is refused (one survey per class, per run).

### 5.5 `surveyResponses` (new)

`surveyId` ObjectId req; `offeringId` ObjectId req; `studentId` ObjectId req; `ratings` [{ `coId` ObjectId, `rating` 0·1·2·3 }] req, one per CO of the survey; `answeredAt` Date req. Index `{ workspaceId, surveyId, studentId }` unique (one answer each; the job's `$match` on `surveyId` uses its prefix). Never shown one by one to staff (§11).

### 5.6 `exportFiles` (new)

| Field | Type | Req. | Default | Limits |
|---|---|---|---|---|
| `kind` | `EXPORT_KINDS` (§8.7) | yes | — | |
| `params` | { `programId`, `intakeId`, `termId`, `offeringId` } ObjectId or null each | yes | — | what the kind needs |
| `format` | `csv` · `xlsx` | yes | — | `examExchange` is `csv` only |
| `requestedBy` | ObjectId | yes | — | |
| `requestedAt` | Date | yes | now | |
| `status` | `making` · `ready` · `failed` | yes | `making` | |
| `rows` | Number | no | null | ≤ `EXPORT_LIMITS.rows` = 100,000 (§12) |
| `key`, `fileName` | String | no | null | key `<workspaceId>/export/<exportId>/<userId>/<uuid>.<csv|xlsx>` |
| `failure` | String ≤ 300 | no | null | words for the person |
| `madeAt` | Date | no | null | |

Indexes: `{ workspaceId, requestedBy, requestedAt: -1 }` (the modal's recent files); `{ key: 1 }` partial on string (`/api/files`; the key begins with the workspace id, so it is unique on the platform); `{ requestedAt: 1 }`, declared outside the plugin's lead, for the daily sweep that reads only workspace ids (02 §7.4).

### 5.7 `settings` groups

`evaluation` (replaces `lib/schemas/settings.ts:102-187`):

```ts
Part = { key: /^[a-z][a-zA-Z0-9]{0,23}$/, name: string 1–40, max: 0.5–100 in 0.5 steps,
         source: 'assessments' | 'entered' | 'attendance' | 'reviews',
         bands?: { minPct: 1–100, marks: 0–max }[] }   // only with 'attendance', 1–6, both falling
Component = { parts: Part[] (1–8, keys unique in the policy), externalMax: 0–100 }   // Σ max + externalMax = 100
Policy = { theory: Component, practice: Component, project: Component,
           rounding: 'up' | 'nearest' | 'none', confirmed: boolean (false) }
```

Rules: at most one `attendance` part per component; `reviews` only in `project`. Keys are made from the name when a part is added and never change (assessments and entered marks refer to them). Default (no source: a neutral start the university confirms, §19 Q2): theory `internal` "Internal assessment" 40 from assessments + 60; practice `lab` "Lab work" 50 entered + 50; project `project` "Project work" 50 entered + 50; rounding `nearest`; `confirmed: false`.

`grading`: unchanged fields; only the old customer's comment at `lib/schemas/settings.ts:60` goes.

`attainment` gains `directPct` (80; 0–100 in steps of 5) and `surveyDays` (14; 1–60). Existing fields unchanged (`:381-422`).

`attendanceRule` (new, module `structure`, shown only with `live` on): `minPct` (1–100, or null for none; default null). `attendanceMinPct` leaves the policy.

### 5.8 Other changes

- `memberships` (M19): `intakeId` (was `batchId`; `scope.batchIds` keeps institute runs, M23 §19 Q7); `apaarId` String of exactly 12 digits, optional; index `{ workspaceId, apaarId }` unique among the set ones (no two students with one id). It moves with a student to another account (M19 §8.11).
- `offerings.evaluation`: the `Policy` above (copied at creation, as today). `intakeId` replaces `batchId` in the unique index on runs, which M23 makes partial (M23 §5).
- `internalMarks.parts`: [{ `component` theory·practice·project, `key` String ≤ 24, `marks`, `max`, `count` }] (was keyed by `THEORY_PARTS`, `lib/models/internal-mark.ts:12-21`).
- `rubricMarks.component`: theory · practice · project (was practice · project, `lib/models/rubric-mark.ts:10`); `criteria` keyed by part key. Collection name stays.
- `assessments.countsToward`: String ≤ 24 or null (was the enum, `lib/models/assessment.ts:150`); must be the key of an `assessments` part of a component the class has.
- `offerings.elective` (boolean, false; T4): the course is of a basket its students choose from (`scope: 'choice'`). It has one class for the batch, whose students are added by hand.
- `enrollments.source` gains `section` (T4): put there by their batch and section, which also take them out again. Whoever came in any other way was added by a person, and stays.
- `syncRuns`: `intakeId`; index `{ workspaceId, intakeId, termId, startedAt: -1 }`. New kinds (T4): `classes_make` and `classes_remove`, a term's (`intakeId: null`), and `classes_seat`, kept only when some student could not change classes with their section.
- `curriculumentries`: `semester` 1–12 or null, the semester a batch takes the course in. (`stream` and `courseType` went with M19.)
- `terms`: a term's state follows from its days (`termStatus`), and its academic year from its first (`academicYearOf`). `status` is read by nothing; it stays until Part 2 for the release before. Index `{ workspaceId, startsOn: -1 }` in place of the one by state.

## 6. Permissions and modules

| What | Module | Permission | Scope (M19 `can(viewer, p, where)`) |
|---|---|---|---|
| Structure page, setup steps, programmes, batches, curriculum | `structure` | `structure.manage` | Unscoped: all. Department-scoped: their departments' programmes, batches and curriculum, one by one or from pasted lines; no departments, schools or terms. School-scoped: the same for the departments of their schools, and those departments themselves, one by one. A programme outside the scope is not found (404); pasted, it is a wrong line. The checklist is for the unscoped |
| Courses step | `structure` | `structure.manage`; to make a course the catalogue does not have, also `courses.create` | as above, by the programme's department. Who does not run every course coordinates those they make, as in the catalogue |
| Classes page: list | `structure` | `courses.view` or `courses.manage` | by the class's department; `courses.view` alone (a Dean) reads and changes nothing |
| Classes: make, staff, open, close, take away, one by one or a term's at once | `structure` | `courses.manage` | by the class's department: of a term, the classes that are theirs. How the last run went: their own runs |
| Who could not change classes with their section | `structure` | `members.manage` | whoever changed the section |
| Marking policy and grades: see | `evaluation` | `evaluation.view` or `evaluation.manage` | workspace-wide setting |
| Marking policy and grades: edit; "Use the current policy" on a class | `evaluation` | `evaluation.manage` | unscoped only for the setting; by department for a class |
| Exams: see batches, marks, sheets | `evaluation` | `evaluation.view` | by the batch's programme department |
| Exams: lock, unlock, exam file, bring back, work out, publish, unpublish | `evaluation` | `evaluation.manage` | by department |
| Marks tab | `evaluation` | record-based (`teach`, `assist` read, `oversee`, `learn` own) | `oversee` as M19 defines it: `courses.view` or `courses.manage` in scope |
| Programme outcomes: edit | `outcomes` | `outcomes.manage` | by the programme's department |
| Programme outcomes: see | `outcomes` | `outcomes.manage`, `reports.view` or `structure.manage` | by department |
| Course map edit | `outcomes` | record-based: the course's coordinator or `courses.manage` (`lib/auth/access.ts:168-173`) | |
| Survey: open, close, see averages | `outcomes` | record-based `teach`; averages also `oversee` | |
| Survey: answer | `outcomes` | record-based `learn` | own |
| Reports › Attainment | `outcomes` | `reports.view` or `outcomes.manage` | by department |
| Attainment settings | `outcomes` | `outcomes.manage` | unscoped |
| Attendance rule | `structure` (with `live`) | `workspace.settings` | unscoped |
| APAAR id: see in full, edit | `structure` | `members.manage`; the student, own, read-only | |
| APAAR id: masked | `structure` | `members.view` | |
| The people file | `structure` for its columns | `members.manage` | unscoped; changes nobody the viewer could not change by hand, themselves included |
| Slips of a batch or a section | `structure` | `members.reset` | unscoped |
| Exports | kind's module | the kind's read permission (§8.7) | the same scope as the screen |

Presets (01 §7.3): Owner and Admin do everything above. **Dean** (`courses.view`, `reports.view`, `evaluation.view`, `engagement.view`, school scope): sees classes, exams, marks, grade sheets and attainment of the school's departments; exports those; changes nothing. **Head of department** (`courses.manage`, `reports.view`, `evaluation.view`, `engagement.view`, department scope): also creates and staffs classes of the department. Neither holds `outcomes.manage` or `structure.manage`, so neither edits outcomes or structure; that is 01 §7.3 as written (§19 Q9). Teacher and Assistant reach marks, map and survey only through their classes. Support sees the masked APAAR id.

With a module off, its menu items, tabs, sections, fields, permissions and jobs do not appear (02 §10); its data is kept.

## 7. Screens

Patterns and controls cite `docs/04-UX.md`. Every list: 10 rows a page (04-UX §4), search and filters in one row, a status label at most (UX-16), six columns at most (UX-23), and an empty state with its one action (UX-28). Every modal: about eight fields at most, no scrolling at 1366×768 (UX-05), one main button named by what it does (UX-25), focus rules (UX-08); after saving the person stays and sees the value (UX-26). Rendering follows 02 §6: a region is **live** (`await connection()`) or **pre-loadable** (`<Preload>`, `'use cache: private'; cacheLife('screen')`).

| # | Route · pattern | Who | Shows | Actions | Region |
|---|---|---|---|---|---|
| S1 | `/structure` layout · page with tabs Departments, Programmes, Terms (UX-10) | `structure.manage` | Title "Academic structure"; the setup checklist (S1a) while unfinished; `TabNav` | — | pre-loadable (counts and lists, no records) |
| S1a | Setup checklist · section with `Checklist` | as S1 | §4 J1 steps; done when: ≥ 1 department, programme, batch, term, curriculum course, student with a batch, class in the current term, and `evaluation.confirmed` | each step opens its modal (UX-04) through `?new=<step>` | pre-loadable |
| S2 | `/structure` Departments tab · list | as S1 | code, name, school, programmes, status; filter **School** (dropdown, UX-15) | **New department** (modal: Code, Name, School (dropdown with search when > 15 schools), 3 fields); row → side panel (UX-12): facts, **Edit** (modal adds **Status**: radio Active · Archived); **Schools** (secondary) → side panel listing schools with **Edit** (modal: Code, Name, Status) | pre-loadable |
| S3 | `/structure/programmes` · list | as S1 | code, name, department, semesters, batches, status | **New programme** (modal: Code, Name, Department (dropdown with search), Semesters (text box, number keypad, "semesters" beside it), with `outcomes` **Start with** radio; 5 fields); row → `/structure/programmes/[id]` | pre-loadable |
| S4 | `/structure/terms` · list | `structure.manage`, unscoped | code, name, academic year, dates, status label | **New term** (modal: Code, Name, First day and Last day (date pickers sharing a line, UX-18); academic year and status worked out, §10.5); row → side panel, **Edit** (modal; **Make this the current term** checkbox) | pre-loadable |
| S5 | `/structure/programmes/[id]` layout · page (people work in it for minutes, UX-12) with tabs Courses, Outcomes, Batches | `structure.manage` in scope; Outcomes tab also `outcomes.manage`, `reports.view` | Header facts: code, name, department, semesters, status; **Edit** (modal, 5 fields) | | pre-loadable |
| S5a | Courses tab · list | as S5 | course code, title, credits, basket; search; filter **Basket** (dropdown) | **Add courses** (modal: **Courses**, search with checkboxes, UX-15; **Basket**, radio or dropdown by count); **Baskets** (modal: one text box, names separated by commas, replacing `ChipInput` at `app/(app)/admin/programs/[id]/page.tsx:445`); row → side panel with **Remove from programme** (Undo, UX-27) | pre-loadable |
| S5b | Outcomes tab · list | `outcomes` on | POs then PSOs: code, name, statement (two lines, full in the panel); a warning list "Courses that map to outcomes this programme does not have" | **Add outcome** (modal, 3 fields, J4); row → side panel with **Edit** (modal: Name, Statement) and, on the last of a kind, **Remove** (confirm, UX-27); **Export** | pre-loadable |
| S5c | Batches tab · list | as S5 | name, start year, sections, students, status | **New batch** (modal: Start year (text box, number keypad), Sections (text box, "separated by spaces or commas"), 2 fields; name worked out); row → panel, **Edit** (modal adds Status radio) | pre-loadable |
| S6 | `/classes` · list (replaces `/admin/offerings`) | `courses.view` / `courses.manage` in scope, `structure` on | course, batch and section, teachers, students, status label; filters **Term**, **Department** (dropdowns; Department hidden for a department-scoped viewer) | **New classes** (modal; the batch chosen first reloads the courses, `FormDialog` `preface`; Batch (dropdown with search), Term (dropdown), Courses (search with checkboxes), Sections (checkboxes); 4 fields); row → panel: facts, **Open class**, **Edit teachers** (modal, `PeoplePicker`), **Delete class** (confirm, only with no marks) | live (students counts change by enrolment) |
| S7 | `/exams` · list | `evaluation.view` in scope | **Term** dropdown; batches: programme, batch, classes locked x of y, sheets label | row → S8 | live; own `<Suspense fallback={<PageSkeleton />}>` (02 §6.1 exception) |
| S8 | `/exams/[intakeId]?term=` · page | as S7 | four sections (J3); grade sheets list with filter **Show** (dropdown: All · Draft · Incomplete · Published) | lock (`ActionForm`), **Lock…** and **Unlock…** (modals, text area), **Make the file** (starts `examExchange`), **Bring back the marks** (modal with drop area, replacing the inline form at `app/(app)/admin/exams/[batchId]/page.tsx:437`), **Work out grade sheets**, **Publish**, **Unpublish…** (modal), **Export**; student row → side panel `?student=<id>` (UX-14) with `GradeSheetCard` and **Print**; buttons hidden without `evaluation.manage` (UX-03) | live; own Suspense |
| S9 | M20's settings page, section **Marking policy** · section read-only (UX-01, UX-11) | `evaluation.view` | J2 step 1; "Not confirmed yet" label until saved | **Edit marking policy** → S10 (`evaluation.manage`) | pre-loadable |
| S10 | `/settings/marking-policy` · full-screen editor (UX-06 lists it; M24 creates the route in place of M20's three modals) | `evaluation.manage` | J2 step 2. Controls: Name (text box), Marks (text box, number keypad, "marks"), Source (radio, UX-15), End-of-course exam (text box, number keypad), bands (two text boxes per band: % and marks), Course percentage (radio); a running total per component; on a phone each part is a card (UX-23) | **Save marking policy** · **Cancel**; errors beside their field (UX-19) | live (policy plus a count of classes on an older copy) |
| S11 | Settings section **Attainment** · section + modal | `outcomes.manage` | target %, level thresholds, internal/end-of-course shares, direct share, target level, survey days | **Edit** → modal: Target (%), Level 3 from (%), Level 2 from (%), Level 1 from (%), Internal assessments' share (%) (end-of-course = the rest), Direct share (%) (indirect = the rest), Target level (radio 1 · 2 · 3), Survey open for (text box, "days"); 8 fields (UX-05) | pre-loadable |
| S12 | Settings section **Attendance rule** · section + modal | `workspace.settings`; `structure` and `live` on | "Minimum attendance: none" or "75 %" | **Edit** → modal: **Minimum attendance (%) (optional)**, text box with %, empty means none (1 field) | pre-loadable |
| S13 | `/courses/[offeringId]/marks` · course tab (replaces `/marks/[component]`) | record-based | read-only table: student, each part's marks, internal %, complete, trend; filter **Show** (dropdown: All · Dropping · Not complete, replacing pills, UX-16) | **Enter marks** (`?enter=<component>`: grid of entered parts, UX-01 exception; **Save marks** · **Cancel**; disabled when locked, with the lock line instead); **Use the current policy** (`evaluation.manage`, confirm); **Work it out again**; **Export** | live |
| S14 | `/courses/[offeringId]/outcomes` · course tab | record-based; `outcomes` on | COs; the map read-only (`CoPoMatrix`); attainment rows Direct, Indirect, Overall; section "Course-exit survey" | **Edit map** (large modal: grid of boxes 1–3, number keypad; replaces the inline form at `components/course-outcomes.tsx:146`); **Open survey** (modal, date picker), **Close survey** (confirm); **Work it out again**; **Export** | live |
| S15 | `/courses/[offeringId]` student Overview · card | `learn` | "Course survey · closes 30 Dec" or "Thank you" | **Answer the survey** → modal with `SurveySteps` (radio per step, UX-15; one outcome per step keeps every step within one screen on 360×800, UX-21) | live |
| S16 | `/reports/attainment` · Reports tab | `reports.view` or `outcomes.manage` in scope | filters **Programme**, **Batch**, **Term** (dropdowns); per outcome its code and name, Direct, Indirect, Overall; courses below, paginated; "Direct only" label where indirect is missing; the programme name links to its Outcomes tab (S5b, which admits `reports.view` to that tab only) | **Export** | live; own Suspense (`app/(app)/reports/attainment/page.tsx:33`) |
| S17 | Export · modal (S5b, S8, S13, S14, S16) | §8.7 per kind | **What** (radio, dropdown at 5+), **Term** (dropdown, where not fixed), **Format** (radio Excel · CSV); "Your recent files" (last 5, read-only, **Download**) | **Make the file** | live (file states) |
| S18 | M19's People side panel and **Edit details** modal | `members.view` masked, `members.manage` full | "APAAR id •••• •••• 9012"; Batch replaces "batch" id | **APAAR id (optional)**: text box, number keypad, `autocomplete="off"`; the modal stays at M19's six fields plus this one (7, UX-05) | as M19 |
| S19 | `/home` · one line | `structure.manage`, setup unfinished | "Set up your university: 3 of 8 steps done." | **Continue setup** | pre-loadable |

Empty states: S2 "No departments yet. Add them all at once from a list." **Add departments** · S3 "No programmes yet." **New programme** · S4 "No terms yet." **New term** · S5a "No courses in this programme yet." **Add courses** · S5b "No outcomes. Add the programme's outcomes, or start from the 11 NBA engineering outcomes." **Add outcome** · S5c "No batches yet." **New batch** · S6 "No classes this term." **New classes** · S7 "No classes with credits in this term." · S16 "No attainment yet: it appears once a class's assessments have results." · S17 "No files yet."

Errors: an unknown or out-of-scope record is `notFound()` (02 §6.4); a missing permission on a page redirects to `/home`; in an action it is FORBIDDEN, "You do not have access to this action."

## 8. Server

Every function below starts with the session and the permission (02 §9.1), runs inside the viewer's workspace (02 §7.3), calls `requireModule` for its module (02 §10) and checks the record. Every action is `action({ input, can }, run)` and so expires the actor's `screens` tag (02 §6.2). "Structure tag" is `structure:<workspaceId>`; "catalog tag" `catalog:<workspaceId>`; "settings tag" `settings:<workspaceId>:<key>` (02 §6.3).

### 8.1 Setup and structure — `lib/data/structure.ts`, `app/(app)/structure/actions.ts`

| Name | Input (Zod, `lib/schemas/structure.ts`) | Output · errors | Audit · tags · jobs |
|---|---|---|---|
| `getSetupState()` (DAL) | — | what there is of each thing the checklist asks for: departments, programmes, batches, terms, courses, courses without a semester, students, students in no batch; null for someone with a scope | — |
| `getStructureCounts`, `listDepartments`, `listDepartmentsForSelect`, `listSchools`, `listPrograms`, `getProgram`, `listCurriculum(programId, page, basket)`, `listIntakes(programId, page)`, `listTerms(page)` (DAL) | page, filters | 10 a page; the viewer's departments in the query (`scopeDepartments`) | — |
| `termChoices(asked?)` (DAL, `lib/data/terms.ts`) | a term's id | the terms a filter offers, newest first, the one asked for or the one that is now (`termNow`); one place for every page with a **Term** filter | — |
| `addDepartments`, `addPrograms`, `addIntakes`, `addTerms`, `addCourses` | `PasteLines` `{ text: string ≤ 200,000 chars }` | `{ message }`, as "4 departments added, 2 already here." · VALIDATION with `fieldErrors.text`: every wrong line · CONFLICT when someone else added one of them at the same moment · FORBIDDEN for departments and terms with a scope | `structure.imported`: the step, the codes added, what changed from what to what, how many were here already; structure and catalog tags |
| `saveSchool`, `saveDepartment`, `saveProgram`, `saveIntake`, `saveTerm` | `lib/schemas/structure.ts`; a batch without its name and a term without its academic year and state, which are worked out | CONFLICT on a code that is taken, on moving a programme that has classes, on taking away a section that has students or classes | `school.`, `department.`, `programme.`, `batch.`, `term.` with `created` or `updated`, before and after; structure tag, for a programme also catalog |
| `addProgrammeCourse` (with an optional semester), `removeProgrammeCourse`, `saveBaskets`, `saveProgramOutcomes` | as before | as before | `programme.curriculum_changed`, `programme.outcomes_changed` |

Each paste action reads every line with the pure functions of §10.5, looks up the codes they name in one query per kind, refuses with every wrong line at once, then writes in one transaction (`bulkWrite` upserts by code) with one audit entry. Lines are capped: departments 200, programmes 200, batches 500, terms 20, courses 1,000. A changed code or length of a programme renames its batches in the same transaction.

### 8.2 Classes — `lib/data/{offerings,classes}.ts`, `app/(app)/classes/actions.ts`, `worker/jobs/classes.ts`

| Name | Input (Zod, `lib/schemas/structure.ts`) | Output · errors | Audit · tags · jobs |
|---|---|---|---|
| `listOfferings(filters)`, `getOfferingStats()` (DAL) | term, department, state, batch, what is missing, words | 10 a page; `courses.manage`, else `courses.view`, in scope | — |
| `getTermPlan(termId)` (DAL) | — | what making the term's classes would make: each active batch with the semester it is in then (null when it has not started or is over), for each semester how many classes it has yet to get, its students and how many are in no section; and how many courses nobody has said the semester of | — |
| `getClassRun(termId)` (DAL) | — | the last run that made or took away the term's classes: how many it goes through, how many are done, the first 100 that could not be and why; `stopped` when nothing was heard of it for two hours | — |
| `listUnstaffed(termId)` (DAL) | — | the classes without a teacher as lines for `setTeachers`, 1,000 at most, and how many there are | — |
| `getSeatRun(id)` (DAL) | — | the students who could not change classes with the section the viewer gave them | — |
| `makeTermClasses` | `{ termId, 'batches[]': '<batch>:<semester>' }`, 500 batches at most, each once | "Making 336 classes. You can leave this page: it goes on by itself." · CONFLICT when there is nothing to make, when a run of the term is going, when the batches changed meanwhile | `SyncRun` `classes_make`; job `termClasses` |
| `removeTermClasses` | `{ termId }` | the classes nobody opened · CONFLICT when there is none, or a run is going | `SyncRun` `classes_remove`; job `termClasses` |
| `setTermStatus` | `{ termId, status: active or completed }` | "3 classes opened. 1 class without a teacher was not." · CONFLICT when there is none to open or close | `classes.opened` or `classes.closed` on the term, with how many; one `plan.requested` a teacher of a class without a plan |
| `setTeachers` | `{ termId, text }` (§10.5) | "1 class has its teachers. 2 classes of 2026-ODD still have none." · VALIDATION with `fieldErrors.text`: every wrong line; a class has 5 teachers at most | one `offering.faculty_changed` a class that changed |
| `createOfferings` | one course and term, a batch, its sections or all of it; teachers; `projectMode` for a course with project credits; `elective`: nobody is added with the section | as before, in one transaction | `offering.created`: the title and how many students |
| `updateOfferingFaculty`, `setOfferingStatus`, `deleteOffering` | as before | as before | as before |

Two jobs do what takes long (03 §4.5):

- **`termClasses`** makes or takes away one class a transaction, each with its place in the run's count, so a run that stopped goes on where it was, and a class made twice is refused by the unique index on course, term, batch and section. A class gets its section's students (the whole batch's where it has no sections, nobody's where students choose the course), the course's modules and its own copy of the marking policy. What refuses one class (1,000 students at most; lessons, tests, projects, marks or a plan in one to take away) is kept on the run, and the next is still tried. No class is made for an archived course, or for a programme in no department. Projects are kept in the Tracker: a class whose projects are on GitHub is made by hand, where that is asked, and is then there already. At the end whoever asked is told (`classes.done`), and whoever got a section of these batches meanwhile is seated.
- **`seatStudents`**, 500 students a job, queued when a people file, a person's details or lifting a suspension changes who belongs where. In every term that is not over it takes them out of the classes their section put them in and no longer does, and puts them into those it does now, by `toLeave` and `toJoin` (§10.8). A class that is locked, or that has attendance, an answer, a mark or a project of theirs, or that they completed, keeps them: whoever changed the section is told who and where (`classes.done`), and they take no second class of that course. A class that is locked or full takes nobody new, and is named the same way; a closed one is left as it is.

### 8.3 Marking policy and internal marks

| Name | File | Input | Output · errors | Audit · tags · jobs |
|---|---|---|---|---|
| `getMarkingPolicy()` | `lib/data/settings.ts` | — | `{ policy, olderCopies: number }` | — |
| `saveMarkingPolicy` | `app/(app)/settings/actions.ts` | `SaveMarkingPolicy` = `{ policy: Policy }` (posted as JSON from the editor) | VALIDATION per field path; `evaluation.manage` unscoped | `settings.updated` for `evaluation` in a transaction (as `saveSettings` beside it); its settings tag |
| `useCurrentPolicy` | `app/(app)/courses/[offeringId]/marks/actions.ts` | `{ offeringId }` | LOCKED when locked; CONFLICT "An assessment counts toward Mid-term I, which the current policy does not have. Change it first." | `offering.evaluation_refreshed` (as `refreshEvaluation` in `app/(app)/classes/actions.ts`); `queueInternalMarks` |
| `saveEnteredMarks` (was `SaveRubricMarks`) | same | `{ offeringId, component, 'student[]' ≤ 100, 'mark[]' ≤ 800 }` | VALIDATION "At most 10 marks for Lab work."; LOCKED | `marks.rubric_saved`; `queueInternalMarks` |
| `getMarksSheet`, `getMyMarks`, `getCeReport` | `lib/data/marks.ts` | as today | parts from the class's copy (no `PART_LABEL`, `CRITERION_LABEL`, `lib/format.ts:200-219`) | — |
| `recomputeInternalMarks` | `lib/data/internal-marks.ts` | `offeringId` | as today on the new domain | job `internalMarks` `ce-<workspaceId>-<offeringId>` |
| Locks, exam file import, grade sheets, publish | `lib/data/locks.ts`, `lib/data/grade-sheets.ts`, `app/(app)/exams/actions.ts` (moved from `app/(app)/admin/exams/actions.ts`) | today's inputs with `intakeId` | today's errors; `evaluation.manage` in scope | today's entries (`marks.locked`, `marks.unlocked` with reason, `endsem.imported`, `gradesheet.published`, `gradesheet.unpublished` with reason) |
| `countsToward` check | `app/(app)/courses/[offeringId]/assessments/actions.ts` | the field becomes a key | VALIDATION "Choose one of this class's parts." | `assessment.counts_toward` |

Project reviews read their criteria from the class's `reviews` parts instead of `RUBRICS.project` (`lib/data/projects.ts:6,10,51,379,393,406`; `app/(app)/courses/[offeringId]/projects/actions.ts:9,13,344-355`).

### 8.4 Outcomes and attainment

| Name | File | Input | Output · errors | Audit · tags · jobs |
|---|---|---|---|---|
| `getProgramOutcomes(programId)` | `lib/data/structure.ts` | — | outcomes and the courses mapping to missing codes (≤ 50) | — |
| `addOutcome` | `app/(app)/structure/actions.ts` | `{ programId, kind, name, statement }` | CONFLICT "A programme has at most 15 POs." | `programme.outcomes_changed` (before, after); catalog tag; `queueAttainment` for the programme's active credit classes (≤ 200) |
| `editOutcome` | same | `{ programId, code, name, statement }` | NOT_FOUND | as above, no recompute |
| `removeOutcome` | same | `{ programId, code }` | CONFLICT "Only the last PO or PSO can be removed." | as `addOutcome` |
| `getOfferingCourse` | `lib/data/courses.ts:279-301` | — | columns = union of codes of the programmes listing the course, else the default 11 | — |
| `saveCoMap` | `app/(app)/catalog/actions.ts` | cells `coId:code` → 1–3 (regex from `OUTCOME_CODE`, `lib/schemas/structure.ts:245-256`) | as today | `course.map_changed`; course tag; `queueAttainment` |
| `recomputeAttainment` | `lib/data/attainment.ts:125-226` | `offeringId` | adds the survey aggregate (§10.3) | job `attainment` `att-<workspaceId>-<offeringId>` |
| `getProgramAttainment` | `lib/data/attainment-views.ts:88-163` | filters | `{ outcomes: { code, direct, indirect, overall, directOnly }[] }` via `computeProgramAttainment`; `reports.view` or `outcomes.manage` in scope; ≤ 200 classes else "too many" as today | — |

AI suggestions of the map (`app/(app)/catalog/actions.ts:264-268`) and the plan e-mail (`worker/jobs/mail.ts:21,92-95`) read the programme's `outcomes` instead of `OUTCOME_CODES`.

### 8.5 Survey — `lib/data/surveys.ts`, `app/(app)/courses/[offeringId]/outcomes/actions.ts`

| Name | Input | Output · errors | Audit · jobs · notices |
|---|---|---|---|
| `getSurvey(offeringId)` (DAL) | — | `teach`/`oversee`: `{ status, closesAt, answered, enrolled, perCo: { code, mean } \| hidden below 5 }`; `learn`: `{ status, closesAt, answeredAt, cos }` | — |
| `openSurvey` | `{ offeringId, closesOn: istDate }` | `teach` only; CONFLICT "This class has no course outcomes yet." / "The survey was already opened."; VALIDATION "Choose a day 1 to 60 days ahead." | `survey.opened`; `notify` learners `survey.opened`; delayed job `closeSurvey` `survey-close-<workspaceId>-<surveyId>-<closesAt ms>`, delay `closesAt − now` |
| `closeSurvey` | `{ offeringId }` | `teach` | `survey.closed`; `queueAttainment` |
| `answerSurvey` | `{ offeringId, 'rating[]' }` one 0–3 per CO in order | `learn` only; CLOSED "This survey closed on 30 Dec."; CONFLICT "You have already answered." (duplicate key) | none (an answer is not a mark); no recompute until close |
| job `closeSurvey` | `{ workspaceId, surveyId, closesAt }` | does nothing if the survey's `closesAt` changed or it is closed | sets `closed`; `queueAttainment` |

### 8.6 The people file, slips and the APAAR id (M19's actions, `app/(app)/people/actions.ts`)

- `importMembers` `{ file }`, at most 5,000 rows, `members.manage` over the whole workspace. `parseMembersCsv` (`lib/domain/csv.ts`) reads the rows; `matchPeople` (`lib/domain/people-file.ts`, pure) says who each one is, by e-mail or by roll number, and what changes; the wrong rows of both come back together (`csvRejected`). One transaction: `makeMembers` for who is new, the changed details, one audit `member.details` for each person changed with what was there before, and one `member.import` { added, changed, already }. Someone a test's link had let in becomes a member. Invitations go only to who has an e-mail. 2,400 rows take 0.3 s on the laptop, so it stays in the request.
- `printSlips` `{ intakeId, section? }`, `members.reset` over the whole workspace: the next 200 by roll number who have an ID and no PIN (`waitingForSlips`, `lib/data/student-ids.ts`), each with a first PIN, and the sheet (M19 J10). Refused when nobody waits, and when someone else printed them a moment before. Audit `member.pins` with the IDs on the sheet, never a PIN.
- `changeMemberDetails` (M19) accepts `apaarId?` (§10.6). The batch says the programme; a section is one of that batch. A number that is someone else's is refused beside its field, by name. Only what differs is written, with one `member.details`, before and after, the APAAR id masked in both.

### 8.7 Exports — `lib/data/exports.ts`, `app/(app)/exports/actions.ts`, `worker/jobs/exports.ts`

`EXPORT_KINDS` and who may ask (scope as the screen):

| Kind | Rows | Params | Permission |
|---|---|---|---|
| `outcomes` | programme, kind, code, name, statement | programme | `outcomes.manage`, `reports.view`, `structure.manage` |
| `coMap` | programme, course code, course title, CO, CO statement, outcome, level | programme | as above |
| `attainmentProgramme` | programme, batch, term, outcome, direct, indirect, overall, direct only | programme, intake, term? | `outcomes.manage`, `reports.view` |
| `attainmentCourses` | programme, batch, term, course, sections, outcome, direct, indirect | same | same |
| `attainmentCos` | class, CO, CIE assessed, attained, %, level, SEE level, direct value, survey answers, indirect | offering, or programme + intake + term | same, or `teach` on the class |
| `internalMarks` | roll no., name, APAAR*, course, term, section, component, internal, out of, internal %, complete, locked | offering, or intake + term | `evaluation.view`, or `teach`/`assist` on the class |
| `markParts` | roll no., name, course, term, component, part, marks, out of | same | same |
| `attendance` | roll no., name, APAAR*, course, term, section, classes held, attended, %, below minimum | same | `evaluation.view`, `reports.view`, `courses.view`, or `teach`/`assist` |
| `examExchange` | `EXAM_CSV_COLUMNS` (`lib/schemas/exams.ts:15-26`) | intake + term | `evaluation.manage`; CSV only |

\* APAAR column only when the requester holds `members.manage` unscoped.

| Name | Input | Output · errors | Audit · jobs |
|---|---|---|---|
| `requestExport` (action) | `{ kind, format, programId?, intakeId?, termId?, offeringId? }` | `{ exportId }` · FORBIDDEN; NOT_FOUND; RATE_LIMITED (`export`, 20 an hour per person) | `export.requested` (kind, params, format; no data); job `makeExport` `export-<workspaceId>-<exportId>`, 3 tries 10 s apart (as `lib/queue.ts:244-250`) |
| `listMyExports({ kind?, params? })` (DAL) | — | last 5 | — |
| job `makeExport` | `{ workspaceId, exportId }` | rechecks the requester's permission; reads in pages of 500; > 100,000 rows → `failed` "Too many rows. Choose one batch or one term."; builds the file in a temp dir; `uploadFromFile`; `ready` | notice `export.ready` or `export.failed` to the requester; for `examExchange`, in one transaction: `SyncRun` `exam_push_csv`, `lastPushedAt`, audit `ce.exported` (as `app/api/exports/internal-marks/route.ts`) |
| scheduler `exportSweep` | `15 4 * * *` Asia/Kolkata | reads only workspace ids with files older than 7 days (02 §7.4) | job `exportCleanup` `export-clean-<workspaceId>-<IST day>`: `deleteObjects`, then delete the records |
| `/api/files/[...key]` purpose `export` | — | 302 to a presigned GET when the viewer asked for it, it is `ready`, and they still hold the kind's permission; else 404 | — |

Modules of the jobs (02 §11, the wrapper skips a job whose module is off): `makeExport` runs under `structure`, `closeSurvey` under `outcomes`, `exportCleanup` under `core`, so files are deleted even after a module is turned off. Upload purpose `export` (03 §4.4): nobody uploads; CSV or XLSX; 50 MB; the requester downloads. `lib/domain/uploads.ts:3-12` gains `text/csv`.

Removed: `app/api/exports/internal-marks/route.ts` and its row in 03 §4.3. New notification kinds (03 §4.6): `survey.opened` (a class's learners; `/courses/<id>`), `export.ready`, `export.failed` (the requester; `/api/files/<key>` or the screen).

## 9. Integrations

No new vendor. Two installed libraries, read in `node_modules/`:

- `write-excel-file` 4.1.1 (`node_modules/write-excel-file/package.json:3`): `writeXlsxFile(sheets: Sheet[], options?)` returns `{ toBuffer, toStream, toFile }` (`node/index.d.ts`, multiple-sheet overload; `node/ReturnType.d.ts`). One sheet per file with `stickyRowsCount: 1` and `columns: [{ width }]`, as `worker/jobs/test-files.ts:590-608`. Cells are strings or numbers, never formulas. Used only in the worker, so it is not behind an adapter (it calls no outside system).
- `papaparse` 5.7.0: `Papa.unparse` with `escapeFormulae: true` (`node_modules/@types/papaparse/index.d.ts:425`) for CSV out, as `lib/domain/csv.ts:318`; `Papa.parse` with an explicit `delimiter` for pasted lines (§10.5). The library's auto-detection is not used.
- Storage: `uploadFromFile`, `presignDownload`, `deleteObjects` in `lib/integrations/storage.ts:58,74,103` (unchanged).

## 10. Rules and calculations

Pure functions in `lib/domain/`, each with the vectors below in its `*.test.ts`. Rounding with `roundHalfUp` (`lib/domain/round.ts`); nothing is rounded before the end of a calculation unless said.

### 10.1 Marking policy — `lib/domain/evaluation.ts`

- `checkPolicy(policy) → issues[]` (also the Zod `superRefine`): Σ parts + external = 100 per component; band rules; unique keys.
- `partMarks(max, results)` unchanged (`:65-68`): mean of the percentages × max.
- `attendanceMarks(pct, bands)`: the first band (highest `minPct` first) that `pct` reaches, else 0; null when no class was held.
- `computeInternalMarks({ credits, policy, counted: { partKey, counted, maxMarks }[], attendance: { attended, held }, entered: Record<component, Record<partKey, number>> })` → `{ parts, attendancePct, components, complete, internalPct }`; `internalPct = roundHalfUp(100 × total ÷ max, 2)` when complete (as `:147`).
- `coursePercentage(credits, marks, rounding)`: credit-weighted mean; `up` = `ceilTo(x, 0)`, `nearest` = `roundHalfUp(x, 0)`, `none` = `roundHalfUp(x, 2)`.
- `internalMaxima(policy)`, `externalMaxima(policy)` (`lib/domain/grades.ts:14-29`): Σ parts and `externalMax` per component.
- `convertLegacyPolicy(old) → Policy` for the migration (§13).

Vectors:

| # | Input | Expected |
|---|---|---|
| E1 | Default policy, credits 3-0-0; results toward `internal`: 8/10 and 30/50 | internal = 40 × (0.8 + 0.6) ÷ 2 = 28; internal % = 70; with external 45/60 the theory mark is 73; course % 73 (nearest); grade A, 8 points (default scale) |
| E2 | Converted old default, 3-0-0; midTerm1 24/30; midTerm2 18/30; assignment 8/10 and 10/10; attendance 34 of 40 | 15 × 0.8 = 12; 15 × 0.6 = 9; 5 × 0.9 = 4.5; 85 % → 4; total 29.5 of 40; internal % 73.75. The old `computeInternalMarks` gives the same |
| E3 | Converted old default, attendance 30 of 40 (75 %) and 29 of 40 (72.5 %) | 2 marks; 0 marks |
| E4 | Credits 3-0-0, theory mark 74.2 | up 75; nearest 74; none 74.2 |
| E5 | Credits 3-1-0, theory 72.5, practical 81 | (3 × 72.5 + 81) ÷ 4 = 74.625 → up 75, nearest 75, none 74.63 |
| E6 | Default policy 0-1-0; `lab` not entered | practice null; complete false; internal % null |
| E7 | Theory parts 35 + external 60 | issue on `theory.externalMax`: "The theory parts and the end-of-course exam add up to 95; they must add up to 100." |
| E8 | Attendance part max 5 with a band giving 6 | issue: "At most 5, the marks of this part." |
| E9 | `convertLegacyPolicy` of the old default | theory parts `midTerm1` 15, `midTerm2` 15, `assignment` 5 (assessments), `attendance` 5 with bands 90→5, 85→4, 80→3, 75→2, external 60; practice six `entered` parts 5, 10, 10, 10, 5, 10, external 50; project six `reviews` parts 5, 5, 10, 10, 10, 10, external 50 (10 + 20 + 20); rounding `up`; confirmed true |

### 10.2 Attendance — `lib/domain/attendance.ts`

`shortOfAttendance(attended, held, minPct)` unchanged (`:42-44`, the minimum itself is enough); with `minPct` null it is false. Vectors: (29, 40, 75) → true; (30, 40, 75) → false; (0, 0, 75) → false; (10, 40, null) → false.

### 10.3 Attainment — `lib/domain/attainment.ts`

- `coIndirect(ratings[])`: mean, 2 dp; null without answers.
- `computeOfferingAttainment` adds `indirect` per outcome: Σ(CO indirect × level) ÷ Σ level over the cells whose CO has an indirect value, 2 dp, exactly as the direct value; outcome codes come from the cells, not a fixed list.
- `computeProgramAttainment(records, outcomeCodes, directPct)`: per code, direct and indirect each the mean of courses (sections first, `:151-183`), unrounded; `overall = (directPct × direct + (100 − directPct) × indirect) ÷ 100`, rounded once to 2 dp; indirect null → overall = direct and `directOnly`; direct null → null. Cells of codes the programme lacks are left out and counted in a warning.

Vectors (cells and direct values from `ATTAINMENT_EXAMPLE`, `:188-230`; direct PO1 2.21, PO2 2.08, PO3 2, PSO1 2, PSO3 2.25):

| # | Input | Expected |
|---|---|---|
| A1 | ratings CO1 [3, 2, 2, 3, 1]; CO2 [2, 2, 1, 1, 0]; CO3 [3, 3, 2, 2, 3] | 2.2; 1.2; 2.6 |
| A2 | indirect per outcome from A1 | PO1 (2.2 × 3 + 1.2 × 2 + 2.6 × 2) ÷ 7 = 14.2 ÷ 7 = 2.03; PO2 (2.2 + 2.4 + 7.8) ÷ 6 = 2.07; PO3 (1.2 + 5.2) ÷ 3 = 2.13; PSO1 2.6; PSO3 (6.6 + 3.6) ÷ 6 = 1.7 |
| A3 | overall, directPct 80, one course | PO1 (80 × 2.21 + 20 × 2.03) ÷ 100 = 2.174 → 2.17; PO2 2.078 → 2.08; PO3 2.026 → 2.03; PSO1 2.12; PSO3 (180 + 34) ÷ 100 = 2.14 |
| A4 | no answers | indirect null everywhere; overall = direct; `directOnly` true |
| A5 | directPct 100 | overall = direct; indirect still shown |
| A6 | programme: course A direct 2.21, indirect 2.03; course B direct 1.79, indirect null | direct (2.21 + 1.79) ÷ 2 = 2; indirect 2.03; overall (160 + 40.6) ÷ 100 = 2.006 → 2.01 |
| A7 | programme has PO1–PO11; a course cell maps to PO12 | PO12 left out; warning "1 link goes to PO12, which this programme does not have." |

Existing vectors in `lib/domain/attainment.test.ts` stay as they are.

### 10.4 Programme outcomes — `lib/schemas/outcomes.ts`, `lib/domain/outcomes.ts`

`nextCode(outcomes, kind)`: [] po → PO1; 11 POs → PO12; 15 POs → error; 5 PSOs → error. `removable(outcomes, code)`: true only for the last of its kind.

`NBA_ENGINEERING_POS`, as printed in an institution's copy of the NBA 2025 list (https://www.gat.ac.in/documents/EEE/program-outcomes.pdf, 30 Sep 2025; nbaind.org refused the fetch, so T5 checks it against NBA's own file first):

| Code | Name | Statement |
|---|---|---|
| PO1 | Engineering knowledge | Apply knowledge of mathematics, natural science, computing, engineering fundamentals and an engineering specialization as specified in WK1 to WK4 respectively to develop to the solution of complex engineering problems. |
| PO2 | Problem analysis | Identify, formulate, review research literature and analyze complex engineering problems reaching substantiated conclusions with consideration for sustainable development. (WK1 to WK4) |
| PO3 | Design/development of solutions | Design creative solutions for complex engineering problems and design/develop systems/components/processes to meet identified needs with consideration for the public health and safety, whole-life cost, net zero carbon, culture, society and environment as required. (WK5) |
| PO4 | Conduct investigations of complex problems | Conduct investigations of complex engineering problems using research-based knowledge including design of experiments, modelling, analysis & interpretation of data to provide valid conclusions. (WK8) |
| PO5 | Engineering tool usage | Create, select and apply appropriate techniques, resources and modern engineering & IT tools, including prediction and modelling recognizing their limitations to solve complex engineering problems. (WK2 and WK6) |
| PO6 | The engineer and the world | Analyze and evaluate societal and environmental aspects while solving complex engineering problems for its impact on sustainability with reference to economy, health, safety, legal framework, culture and environment. (WK1, WK5, and WK7) |
| PO7 | Ethics | Apply ethical principles and commit to professional ethics, human values, diversity and inclusion; adhere to national & international laws. (WK9) |
| PO8 | Individual and collaborative team work | Function effectively as an individual, and as a member or leader in diverse/multi-disciplinary teams. |
| PO9 | Communication | Communicate effectively and inclusively within the engineering community and society at large, such as being able to comprehend and write effective reports and design documentation, make effective presentations considering cultural, language, and learning differences. |
| PO10 | Project management and finance | Apply knowledge and understanding of engineering management principles and economic decision-making and apply these to one's own work, as a member and leader in a team, and to manage projects and in multidisciplinary environments. |
| PO11 | Life-long learning | Recognize the need for, and have the preparation and ability for i) independent and life-long learning ii) adaptability to new and emerging technologies and iii) critical thinking in the broadest context of technological change. (WK8) |

### 10.5 Setup lines — `lib/domain/setup.ts`

- `splitLine(line)`: tab-separated when the line has a tab, else comma-separated (quotes allowed); cells trimmed. A first line whose first cell is "code" or the name of the step's first column is skipped, and so are blank lines; a line's number is the one the text box shows. A code twice in one list is an error on the later line.
- `readDate(text)`: `YYYY-MM-DD`, `DD-MM-YYYY`, `DD/MM/YYYY`. Vectors: "15-07-2026", "15/07/2026", "2026-07-15" → 2026-07-15; "31-02-2026" → error; "07/15/2026" → error.
- `academicYearOf(day)`: the year turns in June (§19 Q10). 2026-07-15 → "2026-27"; 2027-01-05 → "2026-27"; 2026-06-01 → "2026-27"; 2026-05-31 → "2025-26"; 2099-07-01 → "2099-00".
- `semesterAt(startYear, first day of the term)`: June to November begins an odd semester, December to May an even one. A batch of 2026: 2026-07-15 → 1; 2027-01-05 → 2; 2027-07-15 → 3; 2026-01-05 → below 1, not started.
- `termStatus(term, now)`: last day inclusive, in India. (2026-07-15, 2026-12-10, on 2026-12-16) → closed; on 2026-12-10 → current; (2027-01-05, 2027-05-20, on 2026-12-16) → upcoming.
- `termNow(terms, now)`: the one running, the latest to start when two overlap; between two, the one that ended last; before the first, the first to come.
- `intakeName(programme, startYear, semesters)`: years = ⌈semesters ÷ 2⌉. (BTCSE, 2026, 8) → "BTCSE 2026–30"; (MCA, 2025, 3) → "MCA 2025–27"; (BTCSE, 2099, 8) → "BTCSE 2099–03".
- Sections: "a B C", "A, B; C" → A, B, C, in capitals; "A A" → error "Each section can appear once."
- `readCredits(text)`: "3-1-0", "3+1+0" → theory 3, practical 1, project 0; halves allowed, 30 at most in all; a date that a spreadsheet made of 3-1-0 ("03-01-2000") is read back.
- `readTeachers(text)`: programme code, year the batch starts, section (empty: the whole batch's class), course code, and the teacher's e-mail or employee id; a class with two teachers is on two lines. "BTCSE, 2026, A, CSE2101, asha@example.edu" → that class and that teacher; the year may be written "2026-30"; an employee id is read in capitals. A line without a teacher asks for nothing, so `listUnstaffed`'s lines can be filled in a part at a time. The same teacher twice for one class is an error on the later line.
- `wrongLines(lines, wrong)`: what is wrong beyond how a line is written, such as a programme that is not here.
- `importWords`, `lineErrors`: what the person is told (§4 J1).

### 10.6 APAAR — `ApaarId` in `lib/schemas/workspace.ts`, `maskApaar` in `lib/domain/student-id.ts`

`ApaarId`: strips spaces and hyphens; exactly 12 digits, else error "An APAAR id has 12 digits." In a file, a number the spreadsheet has shortened ("1.23457E+11") is refused as that: its digits are gone. No check digit is applied: none is published (§19 Q8). `maskApaar(id)` → "•••• •••• " + last 4. Vectors: "1234 5678 9012" and "1234-5678-9012" → "123456789012"; "12345678901" → error; "ABCD12345678" → error; mask "123456789012" → "•••• •••• 9012".

### 10.7 Export rows — `lib/domain/exports.ts`

Row builders per kind, pure, numbers as numbers (marks 2 dp, percentages 2 dp), booleans as "yes"/"no", empty for unknown. Vectors: attendance row (held 40, attended 29, minimum 75) → 72.5, "yes"; minimum null → "". `fileName(kind, labels, format)`: ("internalMarks", ["BTCSE 2026–30", "2026-ODD"], "xlsx") → "Internal marks - BTCSE 2026-30 - 2026-ODD.xlsx" (dash for the en dash, `sanitizeFileName`).

### 10.8 A term's classes — `lib/domain/classes.ts`

- `classTitle(course, term, batch, section)`: (CSE2101 "Data Structures", 2026-ODD, "BTCSE 2026–30", A) → "CSE2101 · Data Structures · 2026-ODD · BTCSE 2026–30 A"; without a section the batch's name ends it.
- `classesToMake(sections, courses, there)`: a class for each section and course; one for the whole batch where it has no sections or its students choose the course; never one that is there. Sections A and B with DS and OS → 4; no sections, DS → 1, whole batch; A and B with an elective → 1, whole batch; A, B and C where B has DS → A and C; A and B where DS has one class for the whole batch → none.
- `toJoin(place, classes, seats)`: the classes of someone's batch and section, and those of the whole batch, but not an elective, nor one they were dropped from, nor a second class of a course they take that term. Section A of 2026, with DS A, DS B, OS for the whole batch and an elective → DS A and OS; in no section → OS; already in 2025's DS → OS alone; a course with a class for A and one for the whole batch → A's.
- `toLeave(place, classes, seats)`: the classes their section put them in and no longer does. From A to B → DS A; to the batch of 2025, or to none → DS A and OS; one a person put them in → never.

## 11. Security, privacy and abuse

- **Scope at the data.** Every list and export filters by `scopeFilter(viewer, permission)` inside the query (03 §5.2); a record outside scope is `notFound()`. A Head of department's export of another department's batch is FORBIDDEN, and its download 404s.
- **Marks are sacred.** The policy, its copies and every mark are changed only by people; every change is audited (§8); locked classes are refused (LOCKED); the migration proves equality before it writes (§13). No AI touches policy, marks, survey values or attainment (03 §5.11).
- **Survey answers.** Staff see the count and per-CO means, and the means only from 5 answers (a smaller class would expose a person's answer); never one person's ratings. The student is told so on the first step. Answers are stored with the student's id only to allow one answer each; exports carry counts and means only. Rate: one answer per survey (unique index).
- **APAAR id.** A national id: shown in full only to `members.manage` and to the student; masked for `members.view`; in exports only for unscoped `members.manage`; masked in the audit log; never sent to AI; never in logs (03 §5.6). It is personal data under the DPDP Rules, whose duties begin 13 May 2027 (`payments-tax-and-law-india.md` §6); M26 (LCH-04) covers notice, export and erasure; erasing a membership erases the id.
- **Exports.** Hold personal data: requester-only download (`/api/files` rechecks the permission each time); presigned GET 600 s (03 §5.4); deleted after 7 days; each request audited (`export.requested`). Formula injection: CSV through `escapeFormulae`; Excel cells are values only. Rate limit `export` 20 an hour per person (new row in 03 §5.3).
- **Pasted lines.** Staff-only, capped by lines and 200,000 characters, validated fully before any write; codes upper-cased; names trimmed and limited as today.
- **Abuse.** A teacher cannot open a survey for a class they do not teach (record check); a student cannot answer for another (id from the session); a scoped person cannot widen scope by editing an id in a form (scope in the query).

## 12. Performance and cost

- **Query budgets.** Structure lists: one `find` (25) and one `countDocuments`, each on a `workspaceId`-led index. Programme page: one `findOne` plus the tab's list. Setup state: 8 `countDocuments` on indexed fields, cached under the structure tag. Survey card for a student: one `findOne` on `surveys {workspaceId, offeringId}` and one `exists` on `surveyResponses {workspaceId, surveyId, studentId}`. Attainment job: one aggregation over a class's answers (≤ `MAX_ENROLLMENTS` 1,000, `lib/schemas/structure.ts:413-415`).
- **In the worker.** Exports, the exam file, survey closing, attainment and internal marks. A request never builds a file (fixes `app/api/exports/internal-marks/route.ts`).
- **Excel memory.** `write-excel-file` builds the workbook in memory. The 100,000-row cap is an assumption; T12 measures the worker's peak memory at 100,000 rows × 12 columns and lowers `EXPORT_LIMITS.rows` if it passes 1 GB, recording the figure in `PROGRESS.md`.
- **Load.** The student course Overview gains two indexed reads. T13 reruns `tests/load/pages.js` at 300 requests a second, p95 under 800 ms (02 §15.2).
- **Cost.** No new service. Survey answers: about 200 bytes each; 30,000 students × 6 classes = 180,000 a term ≈ 36 MB. Exports: say 100 files a day × 5 MB kept 7 days = 3.5 GB × $0.015 a GB-month (02 §15.1) ≈ $0.05 a month. Both are rounding errors against the database line of $189 a month at 100,000 learners (`video-live-and-hosting-cost.md` §6). Cost per learner stays $0.020 at 100,000.

## 13. Moving what exists

Every deploy runs `scripts/sync-indexes.ts` before the new release is switched on (`infra/deploy.sh`), while the release before still serves. That script first calls `scripts/migrate-m24.ts`; a failure there stops the deploy, with the site as it was. Each part writes the new names beside the old ones and removes the old names of the part before, so the release before can come back. No dump is taken: the live data is a demonstration (the owner, 29 Dec 2026).

1. **Part 1, batches are intakes** (T1, `moveIntakes`). `batches` are copied to `intakes` with the same ids, and `batchId` to `intakeId` on `offerings`, `memberships`, `gradeSheets`, `attainments` and `syncRuns`. It runs while the old unique index on classes stands, which the same step drops right after: left in place it would see every new class as one of no batch. From then on nothing is copied again, so a batch someone has taken off a person stays off. Each is named after its programme and its years (`intakeName`) where the programme says how long it takes.
2. **Part 1, who came in with a section** (T4, `markSeats`, in the same one-time step). An enrolment that names no other way in, of a student of the class's own batch and section, gets the source `section`, so a change of section takes them along from then on. Everyone else in the class counts as added by a person.
3. **Part 1, the minimum attendance** (T3, `keepLeastAttendance`, in the same one-time step). `attendanceMinPct` → `attendanceRule.minPct` with the value in effect (75 if never saved) for each workspace that has `structure`, so its flags stay; one made later starts with none. A class's own copy of the policy no longer holds a minimum: the workspace's counts for every class.
4. **Part 2, marking policies** (T7). The stored `evaluation` and `grading` settings → one policy for every batch and programme, without least marks (E9); every class's copy → `policy`, beside `evaluation`; `internalMarks.parts` gain their component. Before anything is written, every credit class's internal marks are worked out with the new code and compared with the stored ones (parts, components, internal %, complete). One difference stops the deploy, and the log names the class.
5. **Part 3, outcomes** (T10). `outcomeTitles` → `outcomes`: every old code that has a title or is mapped by a course of the programme, in code order, name = title (or the code), statement empty; no renumbering, so a programme that used PO12 keeps it (§3 Out).

No redirects from `/admin/*`: those pages served only the staff of workspaces made since M19.

## 14. Tasks

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| **Part 1** | **Set up a university and a term** (UNI-01, UNI-05, UNI-06, UNI-10) | | | |
| T0 | The documents | `docs/01-PRODUCT.md`, this file | what the owner approved is written down | M24(docs) |
| T1 | The intake model `Batch` → `Intake`, and what exists moved | `lib/models/batch.ts` → `intake.ts`; every `batchId` that means the intake (models, schemas, jobs, DAL, actions, worker, tests); `scripts/migrate-m24.ts`, called by `scripts/sync-indexes.ts` | `batchId` is left only where it means a run (`scope.batchIds`, `can(…, { batchId })`, `givenTo.batchIds`); an old-shape workspace moves over, twice without harm | M24(rename) |
| T2 | Structure from pasted lines | `lib/domain/setup.ts` (+ test), `lib/schemas/structure.ts`, `lib/data/structure.ts`, `app/(app)/structure/actions.ts`, `lib/models/{curriculum-entry,term}.ts` | §10.5; each paste is all or nothing, names every wrong line and is audited; two-department tests pass | M24(setup) |
| T3 | People: the file, APAAR, slips by section, the minimum attendance | `lib/domain/{csv,people-file,student-id,attendance}.ts`, `app/(app)/people/actions.ts`, `lib/data/{people,members,student-ids,classroom,users}.ts`, `lib/schemas/{workspace,settings}.ts` | §10.2 and §10.6; the file updates who is here; duplicates refused; the audit masked; flags follow the setting | M24(people) |
| T4 | The term's classes, their teachers, opening, closing and taking away, and who comes later | `lib/domain/{classes,setup}.ts` (+ tests), `lib/data/{classes,offerings}.ts`, `worker/jobs/classes.ts`, `app/(app)/classes/actions.ts` (moved from `app/(app)/admin/offerings/`), `app/(app)/people/actions.ts`, `lib/queue.ts`, `lib/schemas/{jobs,structure,store}.ts`, `scripts/migrate-m24.ts` | §10.8; a job stopped halfway and run again seats nobody twice; a late student, a change of section, a class that keeps its student | M24(classes) |
| T5 | Mock-ups for the owner, then S1 to S6, S12, S18, S19 | `app/(app)/structure/**`, `app/(app)/classes/**`, `app/(app)/people/**`, Settings, Home; `app/(app)/admin/{page.tsx,departments,programs,terms,offerings}` deleted | built as drawn; UX check passes; journeys J1 and J8 | M24(ui-setup) |
| **Part 2** | **Marks by its own rules** (UNI-02, UNI-09) | | | |
| T6 | Marking policies and their arithmetic | `lib/models/marking-policy.ts`, `lib/domain/{evaluation,grades}.ts` (+ tests), `lib/schemas/marking.ts`, `lib/data/marking-policies.ts` | §10.1 with the five rule books as vectors; two policies in one term | M24(policy) |
| T7 | What exists moves over | `scripts/migrate-m24.ts` and its test | every mark equal; one changed mark stops it | M24(migrate) |
| T8 | Marks, locks, the exam section and grade sheets on the policy; a Dean and a Head of department see their part | `lib/data/{internal-marks,marks,locks,exams,grade-sheets,projects}.ts`, marks, assessments, projects and exams actions, `lib/format.ts` | integration tests of §15; `PART_LABEL`, `CRITERION_LABEL`, `RUBRICS` gone | M24(marks) |
| T9 | Mock-ups for the owner, then S7 to S10 and S13 | the policy editor, the Marks tab, `app/(app)/exams/**`; `app/(app)/admin/exams` deleted | built as drawn; UX check passes; journeys J2, J3 and J6 | M24(ui-marks) |
| **Part 3** | **Outcomes, the survey, files** (UNI-03, UNI-04, UNI-07) | | | |
| T10 | Outcomes of each programme, and attainment | `lib/schemas/outcomes.ts`, `lib/domain/{outcomes,attainment}.ts`, `lib/data/{structure,courses,attainment,attainment-views}.ts`, catalogue actions, `worker/jobs/mail.ts` | A1 to A7; `OUTCOME_CODES` and `DEFAULT_OUTCOME_TITLES` gone | M24(outcomes) |
| T11 | The survey at the end of a course | `lib/data/surveys.ts`, outcomes actions, the closing job | open, answer, close by hand and by date, attainment | M24(survey) |
| T12 | Files | `lib/domain/exports.ts`, `lib/data/exports.ts`, `app/(app)/exports/actions.ts`, `worker/jobs/exports.ts`, `app/api/files/[...key]/route.ts`; `app/api/exports/internal-marks/` deleted | every kind makes CSV and Excel; memory measured (§12); the sweep deletes | M24(exports) |
| T13 | Mock-ups for the owner, then S5b, S11, S14 to S17; the whole journey and the load | outcomes, survey, attainment and export screens; `tests/e2e/university.spec.ts`; `tests/load` | built as drawn; §15 green; a college of 2,400 students made by the real job; the load bar met on the laptop | M24(ui-outcomes), M24(e2e) |

**T1.** The rename is one commit with no other change of behaviour, following M23 §19 Q7 (`Intake`, collection `intakes`, `intakeId`). The screen word stays "Batch" in a University workspace (01 §6.4).

**T6, T8.** The student app reads `/api/mobile/v1/courses/<id>/marks`. Its fields stay (`components`, `parts[].label`, `max`, `marks`, `assessments`, `attendance`, `internalPct`, `complete`, `trend`, `points`); `parts[].key` becomes free text, and `rubrics` folds into `parts` with their component (§19 Q21). The change is recorded for the app's team in `PROGRESS.md`.

**T7.** The comparison is the guard of law 7: a workspace whose marks would change is not moved, the deploy stops, and the log names the class.

**T10.** The 11 statements of §10.4 were compared word for word with a college's copy of NBA's list; NBA's own site refuses our requests, so they are shown to each university as a start it can edit. The mobile outcomes route keeps its shape; `outcome` is any code.

**T11.** The delayed closing job follows 03 §4.5: its id contains `closesAt`, so a changed date is a new job and the old one finds nothing to do.

**T12.** The rule for `test-file` in `app/api/files/[...key]/route.ts` is the model for `export`.

**Every part.** The registries of 03 (§3.6, §4.4 to §4.8, §5.3, §6.4) and 02 §11 change in the commit that changes the code. Each new function of `lib/data` gets a case in the isolation suite. Each screen uses the side panel, `FormDialog`, `DataTable`, `Checklist` and `Section` that exist (law 4).

## 15. Tests

**Unit (Vitest):** §10's vectors E1–E9, attendance, A1–A7, `nextCode`, `removable`, setup functions, APAAR, export rows and file names; `lib/schemas/settings.test.ts`: the default policy parses, E7 and E8 fail with their messages, `directPct` steps of 5; `lib/schemas/outcomes.test.ts`: `OUTCOME_CODE` accepts PO1, PO15, PSO5 and refuses PO0, PO16, PSO6.

**Integration (`tests/integration/`), each with the access cases of 03 §7.3:**

- `structure-setup.test.ts`: each paste step creates, updates and leaves unchanged; a bad line saves nothing and returns every line error; a department-scoped `structure.manage` holder reads and changes their own programmes, finds none of another department's (404; a wrong line in a paste) and gets FORBIDDEN on schools, departments and terms; a school-scoped one keeps its departments; audit `structure.imported` and one entry a save.
- `classes.test.ts`: what a term would get, by semester; one class a section, one for the whole batch, an elective without students; a class made by hand meanwhile, two workers at once, a run stopped halfway, a class too full, one run a term at a time, a queue that refuses; a Head of department makes, staffs and opens only their department's, a Dean reads; a late student, a change of section, a class that keeps its student, one dropped, one added by hand, one suspended and back; the teachers' list with every wrong line; opening, closing and taking away. From Part 2 (T6): refused while no policy covers a batch, allowed without `evaluation`.
- `marking-policy.test.ts`: save is `evaluation.manage` only, audited in one transaction; a new class copies it; an old class keeps its copy until **Use the current policy**; entered marks above a part's max fail; locked → LOCKED; `countsToward` must be a part key.
- `outcomes.test.ts`: add up to 15 POs and 5 PSOs, remove only the last; course map columns are the union of codes; attainment ignores missing codes with a warning; AI suggestion and plan e-mail read programme outcomes.
- `survey.test.ts`: only teachers open; only enrolled learners answer, once; CLOSED after the date; means hidden below 5; delayed close queues attainment; a changed date leaves the old job harmless.
- `exports.test.ts`: each kind with each format; permission rechecked by the job and by `/api/files`; a Dean's export of another school's batch is FORBIDDEN; the APAAR column only for unscoped `members.manage`; > 100,000 rows fails with the message; the exam file writes `SyncRun`, `lastPushedAt`, `ce.exported`; the sweep deletes objects and records after 7 days.
- `people-file.test.ts`: a file adds students with and without an e-mail and teachers, puts right who is here, saves nothing while a row is wrong and names them all, and changes nobody whom the person importing it could not change by hand; a section's slips open the workspace and are printed once; the APAAR id typed with spaces, refused when it is someone else's, in full for an Admin and the student, masked for Support and in the audit; People by batch and section.
- `migrate-m24.test.ts`: §13, on a database the release before wrote, by the script a deploy runs; run twice.
- **Two workspaces:** for every new DAL function and the export route, a member of workspace A gets nothing of workspace B with the same codes (02 §7.7).

**End to end (`tests/e2e/university.spec.ts`, Playwright):** J1 setup from pasted lines to classes; J2 policy edit and a teacher's marks grid; J3 lock, exam file, bring back, publish, sheet in the side panel; J4 add a PSO and map it; J5 open survey, three students answer, close, Overall shows; J6 a Dean sees and cannot change; J7 an Excel export downloads; J8 APAAR masked for Support. `tests/e2e/ux.spec.ts` lists S1–S19's routes for the automated UX checks (04-UX §5.3).

**Load (k6):** `tests/load/pages.js` at 300 requests a second for 10 minutes with surveys open in the load seed's classes: p95 < 800 ms, errors < 0.5 %.

## 16. Acceptance criteria

- **AC-M24-01** In a new University workspace, the J1 checklist takes a college from nothing to classes with enrolled students with at most 8 typed entries beyond the pasted lines and the file (e2e J1).
- **AC-M24-02** Pasting the same lines twice changes nothing and audits "unchanged" counts; one bad line saves nothing and shows every line's error beside the text area.
- **AC-M24-03** `git grep -nE "OUTCOME_CODES|DEFAULT_OUTCOME_TITLES|COURSE_TYPES|PART_LABEL|CRITERION_LABEL|Examination Policy"` finds nothing in `lib`, `app`, `components`, `worker`, `scripts`.
- **AC-M24-04** A new programme with `outcomes` on has PO1–PO11 with the §10.4 statements; one with "No outcomes" has none; a sixteenth PO and a sixth PSO are refused.
- **AC-M24-05** Vectors E1–E9 and A1–A7 pass (`npm run check`).
- **AC-M24-06** The migration of a workspace in the old shape leaves every internal mark, internal %, grade sheet and attainment value equal (T7 test); a doctored difference stops it.
- **AC-M24-07** A changed marking policy affects new classes only, until **Use the current policy** on a class; that change is audited.
- **AC-M24-08** Locked marks cannot be entered or recomputed; unlocking needs a reason of 10 characters or more and writes `marks.unlocked`.
- **AC-M24-09** Reports › Attainment shows Direct, Indirect and Overall per outcome; Overall = 80 % × Direct + 20 % × Indirect by default and follows the setting; without answers it shows "Direct only".
- **AC-M24-10** A student answers a survey once; a second try is refused; staff never see one person's ratings, and means appear only from 5 answers.
- **AC-M24-11** With no minimum set, no "Below … attendance" flag appears; with 75 %, a student at 72.5 % is flagged and one at 75 % is not.
- **AC-M24-12** The APAAR id is stored as 12 digits, masked for Support, in full for an Admin and the student, masked in the audit log.
- **AC-M24-13** Every export kind downloads as CSV and as Excel (the exam file as CSV), made in the worker; `/api/exports/internal-marks` no longer exists; a file is deleted after 7 days.
- **AC-M24-14** A Dean sees only their school's batches, classes, marks and attainment, with no Edit, Lock or Publish button; a Head of department creates classes only in their department; both get 404 for others (integration).
- **AC-M24-15** Every M24 screen passes `tests/e2e/ux.spec.ts` at 1366×768 and 360×800: no standing field outside search and filters except the marks grid and the policy editor; no modal scrolls; the main button is on the first screen; nothing is chosen by a pill (UX-01, UX-05, UX-16, UX-21, UX-22, UX-30).
- **AC-M24-16** Every new DAL function has a two-workspace isolation case, and the suite passes.
- **AC-M24-17** `tests/load/pages.js` passes at 300 requests a second with p95 under 800 ms.
- **AC-M24-18** A student imported with a roll number and no e-mail signs in at the university's address with that roll number and the printed PIN; someone not imported is refused after the code.

## 17. Validation checklist

- [ ] As superadmin, create a University workspace with `evaluation` and `outcomes` on; as its owner, finish the setup checklist by pasting lines from a spreadsheet (tabs) and typing some (commas); import 20 students from a file; create this term's classes.
- [ ] Paste a line with a wrong department code and a date as 07/15/2026; read the errors; confirm nothing was saved.
- [ ] Open the marking policy; change Theory to 30 internal and 70 exam; see the error until it adds to 100; save; create a new class and see 30/70 there and the old split in an older class.
- [ ] As a teacher, create a quiz counting toward Internal assessment, publish results, enter lab marks in the grid, and see the internal % on the Marks tab.
- [ ] Lock a class, try to enter marks (refused), unlock with a reason, find both in the activity log.
- [ ] Make the exam-section file, add external marks to it, bring it back, work out and publish grade sheets; open one in the side panel and print it.
- [ ] Add PSO1 and PSO2 to a programme; map two COs to PSO1; remove PSO2; check the warning on a course that mapped to it.
- [ ] Open a survey; answer it as three students on a phone (one outcome per screen); as the teacher see "3 of N answered" and no means; with five answers see the means; close it; see Direct, Indirect and Overall in Reports.
- [ ] Set the minimum attendance to 75 % and check the flags on People; clear it and check they go.
- [ ] Enter an APAAR id with spaces; see it masked as Support; export internal marks as Admin and see the column.
- [ ] Export attainment as Excel and attendance as CSV; open both in a spreadsheet; check no cell starts a formula.
- [ ] Sign in as a Dean and a Head of department of different departments; check what each sees and cannot change.
- [ ] **UX (04-UX):** on every M24 screen at 1366×768 and on a 360×800 phone: details are read-only with Edit (UX-01, UX-02); new and edit are modals that do not scroll (UX-04, UX-05); rows open side panels (UX-12); percentages have % beside a box, dates use a date picker, 2–4 choices are radio buttons, long lists are searchable dropdowns (UX-15); no pill is a control (UX-16); the main button is visible without scrolling (UX-21); after saving you stay where you were and see the value (UX-26).
- [ ] Nothing on any screen names the old customer.

## 18. Risks

| Risk | Mitigation |
|---|---|
| The migration changes a mark | Every class's marks compared before anything is written (T7); one difference stops the deploy (§13) |
| The Batch → Intake rename breaks a query or an index | One commit of names only (T1); integration suite; `npm run db:indexes` in the release steps |
| The NBA wording in §10.4 differs from NBA's own file | Compared word for word with a college's copy (§14, T10), as NBA's own site refuses our requests; outcomes are editable per programme |
| The 80/20 rule describes the pre-2025 format | It is a setting; §19 Q5 |
| Excel export runs the worker out of memory | Row cap, measured in T12; CSV for larger files |
| A scope mistake shows another department's marks | Scope in every query; two-department integration cases; isolation suite |
| Survey means reveal a person in a small class | Means hidden below 5 answers |
| "Batch" means two things on a University screen with M23's `batches` module on | §19 Q1 |
| The default marking policy is used without a look | Classes are refused until it is confirmed (with `evaluation` on) |
| The editor or map modal does not fit a laptop | 20-column cap (§5.2); a part per row; the UX check fails the build if a modal scrolls |
| APAAR format changes or gains a check digit | Validation in one pure function; §19 Q8 |
| The student app reads `rubrics` from the marks route and breaks | Fields kept where possible; the change recorded for the app (T8, §19 Q21) |

## 19. Open questions

Settled with the plan of 30 Dec 2026 (D38), unless the row says otherwise.

| # | Question | Answer |
|---|---|---|
| Q1 | Should `batches` (M23) be on for University workspaces? | On. Off, it would take away copying lessons between classes and giving a test to a class. A university's run is a "class", so "batch" means the yearly intake alone |
| Q2 | The marking policy a new university starts from | 40 + 60 for theory, 50 + 50 for practical and project, 35 % in the exam to pass, rounded to the nearest whole number. No regulator sets one; it is checked before the first class |
| Q3 | The default minimum attendance | None: no national rule (`universities-and-regulation.md` §1). A workspace that exists keeps the value in effect |
| Q4 | The survey's scale, and nothing chosen beforehand | Four choices scored 0 to 3, on the scale of the direct levels; nothing chosen, an exception to 04-UX §3 |
| Q5 | Overall attainment when nobody answered | The direct value, marked "Direct only" |
| Q6 | A one-click move of a programme from the old 12 POs to the 11 of 2025 | No: the numbers shift, so a mechanical move would change what saved maps mean |
| Q7 | The CO map per course, or per programme? | Per course, as today |
| Q8 | Has the APAAR id a check digit? | None was found published: 12 digits only |
| Q9 | Should a Head of department edit their programmes' outcomes? | 01 §7.3 as written; a custom role gives it where wanted |
| Q10 | The academic year starts in June | Yes |
| Q11 | The best of a part's tests | Built (UNI-09) |
| Q12 | Credits as L-T-P | Not now |
| Q13 | Pasted lines and the people file pass through a Server Action (2 MB at most) | Yes: text is small and read once; files to storage stay presigned |
| Q14 | UNI-08, SWAYAM credits | Waits for a customer (Could) |
| Q15 | The grade scale: 36 boxes in one modal (M20 §7.11) | Moves into the policy's editor (T9) |
| Q16 | The live-class presence share stays at 75 % | Yes |
| Q17 | Does a people file of 5,000 rows run in a request? | Yes, without PINs, which are made with the slips of a section |
| Q18 | At most 15 POs and 5 PSOs a programme | Yes |
| Q19 | Courses are part of the set-up (UNI-01) | Yes, with their semesters |
| Q20 | Survey means from 5 answers; files kept 7 days; at most 100,000 rows a file | Yes; T12 replaces the last with the measured figure |
| Q21 | Does the student app read `rubrics` or fixed part keys from the marks route? | @dev, open: the app's code is not in this repository. The fields stay for one release (T8) |
| Q22 | The roll number as the ID a student signs in with | Yes |

Open, and not in the way: what a university that sells nothing here pays (Q-P5, `PROGRESS.md` §3).
