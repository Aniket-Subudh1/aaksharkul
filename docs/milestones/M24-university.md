# M24 · University pack

| | |
|---|---|
| Depends on | M18 (speed rules, 02 §6). M19 (tenancy, memberships with details and scope, `can()` and `scopeFilter()`, People and its CSV import, the students' address with sign-in by code or by ID and PIN, `joining: 'added'` for a University (T7b), the marking-policy rewording of T2). M20 (module registry and `requireModule`, the settings page as one page of sections (UX-11), the side panel, words by kind, `tests/e2e/ux.spec.ts`, filters without pills). M23 (the word "batch": its §19 Q7 asks M24 to rename the intake to `Intake`; its partial unique index on runs). M26 (DPDP duties that cover the APAAR id) |
| Requirements | UNI-01 to UNI-05, UNI-06 (Should), UNI-07, UNI-09, UNI-10. UNI-08 (Could) is not built |
| Decisions | D38 (what the pack holds), D39 (several records at once are rows of boxes on the page), D1, D4, D5, D6, D8, D10, D16, D17; the owner's UX rules of 16 Dec 2026 (`docs/04-UX.md`) |
| Modules | `structure` (reshaped: guided setup, classes, the attendance rule), `evaluation` (reshaped: the workspace's own marking policy), `outcomes` (reshaped: outcomes per programme, course-exit survey, direct and indirect weights). No new key |
| Permissions | None added. Used: `structure.manage`, `evaluation.manage`, `evaluation.view`, `outcomes.manage`, `reports.view`, `courses.manage`, `courses.view`, `members.manage`, `members.view`, `workspace.settings` |
| Collections | New: `markingPolicies`, `surveys`, `surveyResponses`, `exportFiles`. Renamed: `batches` → `intakes`. Changed: `programs` (outcomes), `courses` (`coMap.outcome`), `attainments` (codes, indirect values), `settings` (`evaluation` and `grading` give way to `markingPolicies`; `attainment`; new `attendanceRule`), `offerings` (`intakeId`, `elective`, `policy`), `internalMarks` (parts), `rubricMarks` (component), `assessments` (`countsToward`), `memberships` (`intakeId`, `apaarId`), `enrollments` (a source), `terms` (`status` gone), `gradeSheets` and `syncRuns` (`intakeId`; kinds), `curriculumentries` (`semester`) |
| Routes | Part 1: `/structure` (Departments), `/structure/programmes`, `/structure/programmes/[id]` (its tabs are in the address: `?tab=batches`), `/structure/terms`, `/classes`; gone: `/admin`, `/admin/departments`, `/admin/programs/**`, `/admin/terms`, `/admin/offerings`. Part 2: `/exams` and `/exams/[intakeId]` in place of `/admin/exams/**`; `/settings/marking-policy`, the policies with their full-screen editor (M20 showed the old policy as a Settings section with three Edit modals, which this replaces); `/courses/[offeringId]/marks` without its `/[component]`. Part 3: `/courses/[offeringId]/outcomes`, `/courses/[offeringId]` (survey card), `/reports/attainment`, `/api/files/[...key]` (purpose `export`); gone: `/api/exports/internal-marks`. Changed as well: M20's settings page (three sections), M19's People (batches and sections, rows, the file, slips, the APAAR id), `/home` (setup line) |
| Packages | — (`write-excel-file` 4.1.1 and `papaparse` 5.7.2 are installed, 03 §1.2; their rows gain `worker/jobs/exports.ts` and `lib/domain/exports.ts` under "May be imported in") |
| Env vars | — |
| Components | Added to the inventory (03 §6.4). Part 1: `rows-input` (`RowsInput`, several records in rows of boxes), `file-drop` (`FileDrop`, every place that takes a list as a file), `class-run` (`RunLine`, `RunRows`, how far a term's run is). Part 2: `marking-policy-editor` (`MarkingPolicyEditor`, the full-screen editor, UX-06). Part 3: `survey-steps` (`SurveySteps`, one outcome per step in the survey modal, UX-05), `outcome-values` (`OutcomeValues`, `ReachTiles`, `LevelBox` and the rest: how far each outcome is reached, on a class's Outcomes tab and in Reports), `export-window` (`Export`, `MyFile`: the button and window of every screen that gives out files) |

> **Settled on 30 Dec 2026, before the work started** (`01-PRODUCT.md` D38; the plan the owner approved that day). This file was written on 16 Dec, before M20b to M22b were built. It has since been read against the code and against the rule books of five universities and colleges, left unnamed here. Where a section below disagrees, this list wins until the task that builds the section corrects it in its own commit; file and line numbers below are of 16 Dec.
>
> - **Three parts, each live by itself (§14).** A university and its term set up (T0 to T5); marks by its own rules (T6 to T9); outcomes, the survey and files (T10 to T13). In each the server comes first, then mock-ups for the owner, then the screens as drawn, then a push with the owner's yes.
> - **One checklist, and a line for every term (§4 J1).** Once, on `/structure`: departments, programmes, batches and sections, terms, courses with their semesters, students and teachers, classes and, from Part 2, the marking policy; it goes away once every step is done. Every term, on `/classes`: three numbers, each with its next step: make the classes, give them their teachers, open them.
> - **A term in one go (UNI-10).** Each course of a programme has a semester. The academic year turns in June: a term that starts from June to November is odd, from December to May even, so a batch of 2026 is in semester 1 in July 2026 and in 2 in January 2027. One window shows every batch with its semester, which can be changed there, and the classes it will get. The worker makes them, one class a transaction, with the section's students; a course of a basket with a choice gets one class for the whole batch, without students. A second run makes nothing twice. Teachers are chosen on the page, a batch at a time (D39). Classes are opened, closed or, while nothing is in them, taken away together.
> - **Who comes later joins their section's classes by themselves,** and who changes section moves, but never out of a class where they have marks or attendance: that one is named instead. Someone a teacher added by hand is never moved.
> - **Several records at once are rows of boxes on the page (D39, the owner the same day).** One fact a box, a dropdown for what is here already, the error right under the wrong box; nobody needs a spreadsheet or another program. A copied list can be pasted into the rows, as a shortcut. The first plan had one box of pasted lines for each list; none is left.
> - **The screens of Part 1 are built as drawn (D39):** the menu says "Academic structure" and "Classes" in place of five items; a long list scrolls in its own box; the checklist goes once all seven steps are done; on a phone people are short cards; one box for a file in all four places that take a list; six words for how a class stands.
> - **One file for students and teachers,** beside the rows, for a whole year at once. It also puts right the details of those already here. A row needs an e-mail or a roll number; without an e-mail the roll number is the ID to sign in with. The file makes no PIN: slips are printed a section at a time, as thousands of PINs would keep a request too long.
> - **A term's state comes from its dates,** not from a field someone must remember to change, and terms may overlap: first-years often begin later.
> - **`batches` (M23) stays on for universities.** Off, it would take away copying lessons between classes and giving a test to a class. There a run is a "class", and "batch" is the yearly intake only.
> - **Several marking policies (UNI-09),** a collection in place of §5.7's one form. Each has a name, the starting year it counts from (empty: every batch), its programmes (empty: all), the parts of §5.7, the least marks to pass (internal, exam, both together, each a percentage or none), the best of a part's tests where the part says so, the rounding, and the grade scale, a setting of its own today. A batch takes a policy that names its programme before one for all, and then the one with the latest year not after its own.
> - **Why least marks:** today 40 of 40 internal marks and 0 of 60 in the exam is grade P, a pass. Below one of them the grade is the scale's last, with the reason on the sheet. A component with no exam asks for no exam mark. Policies made from what exists have none, so no old result changes.
> - **Found in the rule books while Part 2 was built (31 Dec 2026), and confirmed by the owner with its mock-ups:** a policy may name single courses, as four of the five books mark an internship, a mini-project or a seminar in a way of its own; and an exam's paper may be marked out of another number than it counts for, as one book's papers of 100 count 50. Whoever is below the least internal marks does not sit the exam, so no mark of it is waited for. Nothing is assumed where the books say nothing: no weights within a part, and the rounding is asked, as one book alone states it.
> - **The screens of Part 2 are built as drawn (the owner, 31 Dec 2026):** a policy may be for single courses; an exam's paper may be out of another number than it counts for; exam marks are typed on the page, class by class, or come as a file; the SGPA counts every course, one not passed with 0 points; on a laptop three small groups of the policy editor stand side by side (04-UX §6).
> - **The screens of Part 3 are built as drawn (the owner, 31 Dec 2026):** a Dean and a Head of department read a programme's outcomes and change none; the attainment report shows the outcomes or the courses, ten a page, and its Excel file has the wide table of both; how much a course's tests count in its outcomes is one box in per cent, and the exam is the rest.
> - **No `confirmed`.** Classes are refused while no policy covers their batch. A class keeps its own copy; one button on the policy gives it to a term's classes that are marked by other rules and not locked, and names those it cannot change, in place of **Use the current policy** on each class. A class is not changed where a test, a typed mark, a review or an exam mark of its own would lose its place (§8.3).
> - **The survey (§4 J5) starts with nothing chosen,** an exception to `04-UX.md` §3: a ready-made answer gets sent by mistake.
> - **A tenth export, `gradeSheets` (§8.7):** credits, grades, points and the APAAR id, which the national credit bank asks for. Date of birth, gender and the Aadhaar name are not collected.
> - **What exists moves inside each deploy (§13),** at the start of `scripts/sync-indexes.ts`, before the new release is switched on. New names are written beside the old ones, which go only with the next part, so the release before can come back. No dump is taken and the worker is not stopped. In Part 2 every class's marks and grades are worked out twice from what is stored that day, as the release before does it and as the new one does; one difference stops the deploy. (The plan compared with the marks as stored: those can be older than what they were made of, which is no fault of the move.)
> - **Already true:** the curriculum's `stream` and `courseType` went with M19; the marking policy's old pages, `ChipInput`, `overseenDepartments`, `managesDepartment` and `app/(app)/admin/users/` with M19 and M20.

## 1. Goal

A university or college that the superadmin has set up gets, in one sitting, its departments, programmes, batches with sections, terms, courses and students, from a checklist on one page whose every step is a modal with a row of boxes for each record; a whole year of students may come from one file. Nothing names the old customer: the marking policy, the programme outcomes, the attendance rule and the grade scale (M20's Grades section) are the workspace's own settings, with neutral defaults it confirms.

With `evaluation` turned on, internal marks follow the workspace's own marking policy: the parts of each component (theory, practical, project), their marks, where each part's marks come from, and how the course percentage is rounded. Locks, unlocking with a reason, grade sheets and the marks exchange with the exam section keep working as before, now gated by `evaluation.manage` and visible to Deans and Heads of department within their scope. With `outcomes` turned on, each programme has its own programme outcomes and specific outcomes (the 11 NBA 2025 outcomes by default), courses map to them, students answer a short course-exit survey, and attainment is shown direct, indirect and overall with weights the workspace sets (80/20 by default).

At the end: a University workspace runs a term end to end without a spreadsheet: setup, classes, marks, locks, grade sheets, attainment, and CSV or Excel files of outcomes, attainment, marks and attendance that assume no accreditation format. The attendance minimum is a setting, the APAAR id sits on the student's membership, the intake "batch" has one name in the code (`Intake`), and every M24 screen follows `docs/04-UX.md`.

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| R2 | "university which has different patterns and structure so research about it" | Policy, outcomes, weights and threshold are settings, not constants |
| R3 | "remove all the unncessary things like co po mapping … single person wont need … co po or department programs" | Everything here sits in `structure`, `evaluation`, `outcomes`; off for other kinds (D5) |
| R5, R6 | grouping for access; "so many forms to fill in this lms makes it very wierd" | Permissions per module; several records in one window, with one control for each fact (D39) |
| Owner, 16 Dec 2026 (`docs/04-UX.md`) | read first, new and edit in modals, the right control, little scrolling | §7 gives each screen its pattern and each field its control; the academic screens of 04-UX §6 are put right (T11–T16) |
| D1 | records always live | Marks, attendance, grades, attainment, survey answers, exports: live regions only |
| D4, D16 | the old customer's data, labels and wording go | Its policy values, PSO titles ("Higher education, Entrepreneurship, Placement"), course labels and comments go |
| D5 | CO-PO, attainment, internal marks, grade sheets, exam exchange: optional, off by default, superadmin turns on | Every M24 function calls `requireModule`; jobs skip a workspace with the module off |
| D6 | roles are the workspace's; flexible | Dean and Head of department are scoped presets (01 §7.3–§7.4), not code paths |
| D10 | one box, then a checklist | The setup is a checklist, a step at a time |
| D39 | "follow all ui ux rules especially the input fields … easy to understand and fill no third party reliance" | Every list is written on the page in rows of boxes; a paste or a file is only a shortcut |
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
| `product-and-usability-evidence.md` §3–§4 | Google Classroom starts from a class name; ≤ 2 levels of disclosure (NN/g); most checkouts need about 8 fields and field count hurts more than steps (Baymard); a checklist with a head start is finished more often (Nunes and Drèze, about 1/3 against 1/5) | The setup is a checklist with its progress; what most do not need sits one level down ("More options") |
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
| UNI-01 | Setup checklist on `/structure`: departments (with schools), programmes, batches and sections, terms, courses with codes, credits and semesters (part of `structure`, 01 §6.3), written in rows on the page (D39); students and teachers the same way or from one file; the structure screens rebuilt to 04-UX |
| UNI-10 | The term's classes made in one go with their students, their teachers chosen on the page batch by batch, classes opened, closed or taken away together, who comes later seated by themselves; the classes screen rebuilt to 04-UX |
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

1. The superadmin creates the workspace with kind University; the owner accepts the invitation and lands on Home, which shows one line, "Set up your university · 0 of 7 steps done", with **Start** (**Continue setup** once a step is done, and no line once all are).
2. **Academic structure**, help "Departments, programmes, batches and terms that classes and marks hang from." While a step is left, the checklist "Set up your university" stands above the tabs, with a school beside it on a laptop that is built as the steps are; while there is nothing yet (no department, school or term) it stands alone:
   1. Departments · "The name of each, and the school it is in if you have schools." · **Add departments**, and beside it **Add schools first** while there is none
   2. Programmes · "Each with its department, and how many semesters it takes." · **Add programmes**
   3. Batches and sections · "The students who began in a year, and how many sections they are in." · **Add batches**
   4. Terms · "The first and the last day of each semester." · **Add terms**
   5. Courses · "What each programme teaches in each of its semesters." · **Add courses**
   6. Students and teachers · "Their names and roll numbers, a section at a time or all in one file." · **Add people**
   7. Marking policy, only where marks are kept (`evaluation`), which makes it eight steps · "How marks add up, what it takes to pass, and the grades." · **Set it up**
   8. Classes · "Made for you: one for each course and each section." · **Make the classes**

   A step that needs another says so in place of its button ("After programmes"). One that is done says what it brought ("4 departments in 1 school") and has **Add more**.
3. Each of the first five steps opens a window with rows of boxes: a row a record, a box a fact, a dropdown for what is here already. A new row comes by itself as the last one is begun, and a row with nothing in it is left out. **Enter** goes on to the same box of the next row; on a phone, where a row is a card, through the card's own boxes first. A list copied from anywhere can be pasted into the rows, as the line under them says; nothing asks for one. An empty line in it keeps its place, and a name it has that is not here is said under its row ("“Engg” is not here. Choose one."). Nothing that is here is changed from these windows: that is each record's own **Edit**.
   - **Add departments**: Name; Short code, written from the name's first letters until someone writes another ("Computer Science and Engineering" → CSE); School, where there are schools, taken over from the row above. **Add schools** asks for a name and a short code, and the first ones go on to the departments.
   - **Add programmes**: Name; Short code; Department (the only one is chosen) and Semesters (8 at first), both taken over from the row above.
   - **Add batches** is a table, not rows: every programme by the years in which the students who are here began, "2026 · 1st year", with one number to write in each: how many sections they are in, 1 where the whole year sits together. From January the coming June's year is among them. The sections are called A, B, C and so on until the batch's own **Edit** renames them, and a batch is named from its programme and its years ("BTCSE 2026–30"), here and in every list. One that is here shows its sections in place of the box.
   - **Add terms**: Name, First day, Last day. The first row's name is written already, from today's date or after the latest term ("Even semester 2027"), and each name follows its row's first day until someone writes another. The code in the titles of its classes is made from the name (2027-EVEN). A term is current from its first day to its last, and two may overlap.
   - **Add courses**: the programme (the only one is chosen), then rows of Semester (one a batch is in that has no courses yet, else the first without any; then as the row above), Code, Title, and the credits for theory, practical and project. A course the catalogue has needs its code alone; another title or other credits are wrong, as they may name the wrong course. A new code makes the course. **More options**: the group students choose these courses from, a new one or one they choose from already, and the other programmes that teach them in the same semesters.
4. **Add people** opens "Add people": students, a section at a time (Batch; Section, each with how many it has, the first empty one chosen; then rows of Roll number, the next one offered after the row above, Name and E-mail (optional)), or teachers and staff (what they do here; their department, the only one chosen, "No department" an answer like the others; then rows of Name, E-mail and Employee id (optional)). Before the first batch it starts with teachers and staff. A student needs a roll number or an e-mail. Someone who is here with other details, with another role or under a name that shares no word with the one written is named and stays as they are; what was missing of them is filled in.
   **Import from a file** beside it takes a whole year at once: one Excel or CSV file for students and teachers, with roll number, name, programme, batch, section, e-mail and APAAR id, or e-mail, name, role, employee id and department. Only an e-mail or a roll number is needed, and a column's name is read however it is written ("Roll No."). A batch is its year with the programme, or its name, and is a student's alone. Nothing is saved until every row is right, and one try names every wrong row, in the window, by the number the spreadsheet shows beside it: "Row 14: Batch 2027 of BTCSE does not exist. Add it under Batches first." Someone here already, by e-mail or by roll number, keeps their name and role, and their row puts the rest right; an empty cell leaves what they have. The answer names whoever's row gives another role than they have. Success: "598 people added. 600 people without an e-mail: choose their batch in the list to print their slips. Not read: Phone." Where they are all of one batch, the list opens at it.
   A student with an e-mail signs in with a code. One without signs in with the roll number and a PIN, which neither way makes: People, filtered by the batch or one of its sections, says "60 students of BTCSE 2026–30 A cannot sign in yet: they have no PIN." with **Print 60 slips**, 200 at a time by roll number (M19 J10). Printed once, a slip that is lost is replaced on the student's own panel. (Students sign in at the university's address, `<slug>.<our domain>`, shown there with **Copy**. Only the people added can join: a University starts with `joining: 'added'`, M19 LRN-05.)
5. **Make the classes** opens the window on **Classes**: the batches year by year with their students, the semester each is in this term, which can be changed for a year or for one batch, and how many classes that gives. Nothing is made before **Make 276 classes**; then the worker makes them, and the page says how far it is. Where marks are kept, a batch that no marking policy counts for gets none of a semester with credits: the window says so beside it ("No policy"), and the page names it ("BTCSE 2025–29 has no marking policy") with **Add a policy**, which starts a new one from the year that batch began.
6. **Classes** then has three numbers, each with its next step: **Classes made** (**Make the classes**), **Have a teacher** (**Add the teachers**) and **Open to students** (**Open 276**). **Add the teachers** shows a batch at a time, a row a course and a box a section, each a searchable dropdown of who teaches in its department and, by typing, of everyone who teaches here; "Asha Rao for all of them" fills the row. What is chosen stays while the next batch is looked at, and is saved together. A class without a teacher is not opened. Once the term is over the third step is **Close them**.
7. When every step is done the checklist goes, and each tab has its own **Add** button.

Errors stand under the row they are about, and their box is marked (UX-19); nothing is saved until every one is right: "CSE is here already: Computer Science and Engineering. Give this one another code, or change that one on its own." · "CSE is on a row above already." · "The last day comes after the first." · "BTMECH takes 8 semesters." · "CSE2101 is Data Structures in the catalogue. Leave this empty, or give the course another code." · "Roll number 26CSE001 is already Ravi Kumar's." · above the button, "Nothing is saved yet. Put the marked boxes right first." At most 200 rows at a time.

Counted by the journey test for a small college written by hand (2 departments, 2 programmes, 2 batches with 3 sections in all, 1 term, 2 courses, 5 students, 2 teachers, 6 classes): the seven steps take 29 typed boxes, 2 dropdowns and 30 clicks; saying who teaches, 2 boxes and 11 clicks; opening the classes, 2 clicks. In all **31 boxes, 2 dropdowns and 43 clicks**. A box holds a fact only the university knows (a name, a code, a day, a credit, a roll number); codes, names of batches and terms, sections, semesters, departments and the next roll number are filled in. For a whole year of students the rows of step 6 are one file.

### J2 · The marking policy and a teacher's marks (UNI-02)

1. Settings › **Marking policies** (UX-01). Before the first one: "How does your university mark?", what most rule books say as three bars (Theory 40 + 60, Practical 50 + 50, Project 50 + 50), and **Set up the marking policy**. After it a list: each policy with whom it is for ("Batches from 2026 · every programme"), what theory, practical and project add up from, and what is needed to pass; **New policy**. A policy opens in a side panel: its classes, each kind of teaching with its parts, its exam and its least marks, the grades; **Edit**, and under ⋮ **Start a new one from it** and **Delete…**.
2. The full-screen editor (UX-06) lies over the page in five sections, listed beside it with what stands in each ("40 + 60", in red "35 + 60 = 95"); below a laptop's width a dropdown names them. A new policy is gone through section by section (**Next**, **Back**, "Step 2 of 5"), one that is there opens at any and is saved from any.
   - **Whom it is for**: Name; For batches that began in (a year "or later", or any year); Programmes (none ticked: every one); under "Only for some courses", Courses.
   - **Theory**, **Practical**, **Project**: a bar out of 100 with "It adds up", "10 still to share out" or "5 too many"; the parts in rows of Part, Marks, Where the marks come from (Tests that count toward it · Typed by the teacher · Attendance · Project reviews, the last only for a project) and, for tests, Which tests count (all of them, or the best 1 to 10). Then side by side on a laptop: what attendance gives, in steps, where a part comes from it; the exam ("End-of-course exam" in theory, "Examiner at the end" in the others): It counts for, The paper is out of; and what a student needs at least: In the exam, In the internal marks, In both together, each a % that says what it comes to ("21 of 60 marks").
   - **Percentage and grades**: the scale as a bar and in rows of Grade, From %, Points, in any order; how the course percentage is rounded (radio: to the nearest whole number · up to a whole number · not at all, each with an example); the grade and points of someone absent in the exam; whether the SGPA is shown.

   The first policy starts with what most rule books say, a later one as a copy of the latest for every programme, for the year after it. **Save marking policy** · **Cancel**; after a new one its panel opens.
3. Saved: "Saved. Classes made from now on are marked by it." Classes that are there keep the copy they have. The policy shows how many classes of each term are marked by other rules, with one button that gives it to them; its confirm says that their students were told other rules at the start of the term, and that classes with locked marks keep theirs. It goes on by itself, a class at a time, and the marks are worked out again. A class that cannot take it keeps its own and is named with what is in the way: "Its tests or marks for Quizzes have no place in this policy." · "Its marks for Lab work are out of 50; in this policy they are out of 40." · "Its theory exam was marked out of 60; in this policy it is out of 100."
4. A teacher creates an assessment; the new-assessment modal's **Counts toward** (radio) lists the class's assessment parts ("Internal assessment") and "Not counted" (1 entry beyond today's fields).
5. The class's **Marks** tab shows the class's marks read-only: how many students are complete, the average and how many drop; what counts, part by part, with the tests, classes or person behind it and the policy's name; then the students with each part's marks where the screen has room, else each kind's total. A student opens in a side panel with every part, what stands behind it and what is still open. **Enter marks** ("Enter practical marks" where a teacher types in more than one kind) turns the table into a grid of the parts a teacher types, ten students at a time (UX-01 exception: marks in a grid); **Save marks** · **Cancel**. Typed entries: one per student per typed part.
6. Locked marks show "Locked 3 Dec 2026 by Latha Subramaniam. Nothing here changes until the exam section unlocks it."; the grid is not offered.

### J3 · The exam section closes a term (UNI-02)

1. **Exams** → term dropdown → four numbers of the whole term (Marks locked, Sent to the exam section, Exam marks back, Grade sheets) and its batches, each with how far it is and what is next ("3 classes to lock"). A row opens `/exams/<batch>?term=…`.
2. The batch page has the same four as steps, each with how far it is, and opens at the first that is not done: "Lock the marks", "Send them", "Exam marks back", "Grade sheets". A press opens another (`?step=`).
3. **Lock the 6 complete classes** (confirm; the worker does it, and the page says how far it is). A class opens in a side panel with what is missing, student by student, and who marks it by which policy: **Lock** (confirm) when it is complete, **Lock anyway…** with **Why lock now?** (text area, at least 10 characters) (1) when it is not, **Unlock…** with **Why unlock it?** (1) once it is locked.
4. **Make the file**: a line for each student in each locked class that has an exam. The worker makes it (§4 J7), then **Download** stands in the same place.
5. **Upload the file** opens a modal with a drop area, "The exam section's file" (1). A file with a wrong line saves nothing: the modal names each, and the page keeps the first of them until a file is right. Or **Type marks**, class by class: ten students at a time, a box for each exam, **AB** for someone absent, an empty box for a mark still to come; "May not sit the exam: too few internal marks" stands beside whoever that is; **Save exam marks** · **Cancel**.
6. **Work out the grade sheets** (the worker), then a student opens their sheet in a side panel (UX-12) with **Print**, which prints the sheet alone under the university's name. **Publish 118** (confirm); **Unpublish…** asks **Why unpublish them?** (1).

### J4 · Programme outcomes and a course map (UNI-03)

1. Structure › Programmes › a programme › **Outcomes** tab: "PO1 Engineering knowledge" … "PO11 Life-long learning", each with its statement and how many of the programme's courses support it. A row opens its side panel: the whole statement, those courses, and **Edit**. **Add outcome** above the list. A programme without any says "No outcomes yet" and offers **Start from the 11 NBA engineering outcomes**.
2. **Add outcome** modal: **Kind** (radio: "Programme outcome (PO12)" · "Programme-specific outcome (PSO1)") (1), **Name** (2), **Statement** (3). **Add outcome**. The code is given by position and never typed.
3. **Remove PSO2** stands only in the panel of the last PO and the last PSO; its confirm names the code and says how many courses link to it: "Remove PSO2? 3 courses link to it. The links stay, but do not count for this programme." From then on the list says so above itself: "CSE2101 supports PSO2, which this programme does not have. It counts for nothing here."
4. On a class's **Outcomes** tab, under Course outcomes, and on the course's page in the catalogue, the map shows read-only; **Edit map** opens a large modal with one row per CO and one column per outcome code of the programmes that list the course; each cell a box for 1, 2 or 3, empty for none (entries: the cells changed). The arrow keys go from box to box, and the two outcomes of the box the cursor is on are named in full under the grid; **Same as CO1** and **Clear row** stand at the end of a row; on a phone one CO at a time, its outcomes in a list. **Save map**.

### J5 · Course-exit survey and attainment (UNI-04)

1. Teacher, class **Outcomes** tab, card "Survey at the end of the course": "Students say how well they can do each course outcome now." **Open survey** → modal **Closes on** (date picker, default today + 14 days) (1) → **Open survey**. Students get the notice "Rate how well Data Structures met its outcomes". A class that is not open to its students yet has no such button, and says why.
2. Student, class Overview card "How well did this course teach you? 6 questions, about a minute. Open until 30 Dec 2026." with **Answer the survey**: a modal, one outcome per step: "Use control flow and loops. How well can you do this now?" with radio "Not at all" · "A little" · "Fairly well" · "Very well", none of them chosen; a press on one goes on by itself, and with the keyboard **Next** does, as the arrow keys go through the answers; a double press answers one question; **Back**; the last step **Send my answers** (one choice per CO). At its head all through: "Your teacher sees only the class's averages, never your answers." Afterwards the card says "Thank you. You answered the course survey on 18 Dec 2026."
3. Teacher sees "41 of 60 students answered" and may **Change the day** while it is open. **Close survey** (confirm: "Close the survey? Students who have not answered can no longer answer."). Once it is over, from 5 answers, the mean per CO stands beside the marks, under "Students say".
4. The class's **Outcomes** tab is in three parts once its attainment is worked out: **Attainment** (how many course outcomes and programme outcomes are reached and how many exam marks are in; each course outcome with the students who reach it, its level and what the class says; the survey), **Programme** (what the class adds to each outcome of its own programme; what its course's map links to beside that is named under "Worth knowing") and **Course outcomes** (the outcomes and their map). Programme, and Reports › Attainment for a whole batch, show for each outcome **Direct**, **Indirect** and **Overall** ("Overall is 80 % direct, from the marks, and 20 % indirect, from what students said in the survey."), and "Direct only" where no survey counts. An outcome's side panel says where its value comes from: the course outcomes, or the courses, that support it by the map, with a dash for one that no test asks yet.

### J6 · A Dean or a Head of department (scope)

A Dean (scoped to a school) opens Reports and Exams and sees only the school's departments, programmes, batches and classes: marks, grade sheets and attainment read-only, no lock or publish buttons (UX-03). Reports shows whom only the tabs they may open, and opens on the first. From Reports › Attainment an outcome leads to its programme's Outcomes tab, the only one of that page they see, to be read and not changed; so does a Head of department's. A Head of department (scoped to a department) also opens **Classes** and creates and staffs their department's classes (`courses.manage`). They change its marks as its teachers do, until the exam section locks them. Both read the marking policies, which are the whole university's, by **Marking policies** on Exams; neither sees the rest of Structure or a policy's Edit button. Another department's batch, class or sheet is not found. Typed entries: none.

### J7 · An export (UNI-07)

1. On Reports › Attainment, a batch's page in Exams, a class's Marks or Outcomes tab, or a programme's Outcomes tab: **Export** opens "Export. Only you can download the file, for a week." with **What** (radio of what that screen holds and the person may take, each with a line that says what stands in it), **Term** where the screen shows several, and **Format** (radio "Excel" · "CSV"). Up to 3 entries, each with its default. **Make the file**.
2. The window stays: "Making your file. We will tell you when it is ready.", and in its place, some seconds later, the file with its number of lines and **Download**. The person's four files before it are under "Earlier files", whatever screen they were asked for on (7 days).

### J8 · The APAAR id (UNI-06)

People › a student's side panel shows "APAAR id •••• •••• 9012". **Edit details** (M19's window) gains **APAAR id (optional)**, a text box with the number keypad (1); a new student's comes with the file. Error: "An APAAR id has 12 digits." The student sees their own id on their profile, read-only.

## 5. Data model

All collections below are tenant-owned (`tenantScoped`, 02 §7.5): `workspaceId` is added by the plugin and leads every index.

### 5.1 `intakes` (renamed from `batches`, T1)

Fields unchanged (`lib/models/intake.ts`): `programId` ObjectId required; `name` String ≤ 80 required; `startYear` Number 1990–2100 required; `sections` [String ≤ 10], ≤ 20, unique; `status` `active` · `graduated`, default `active`. Indexes `{ programId, startYear }` unique (a programme's batch by year: the set-up windows, the people file) and `{ workspaceId, status, startYear: -1, name }` (the batches that study now, the latest first: the lists of batches, a term's classes). What means the intake is `intakeId` on `offerings`, `gradeSheets`, `attainments`, `syncRuns`, `memberships` and in job payloads. `batchId` and `batchIds` are left only where they mean a run (M23): `scope.batchIds`, `can(…, { batchId })`, `givenTo.batchIds`. The word on the screens, in the activity log (`entity: 'batch'`), in addresses (`?batch=`) and in what the student app reads (`batch`) stays "batch".

### 5.2 `programs`

| Field | Type | Req. | Default | Limits |
|---|---|---|---|---|
| `outcomes` | [{ `code` String, `kind` `po`·`pso`, `name` String, `statement` String }] | yes | `[]` | ≤ 15 `po` and ≤ 5 `pso`; `name` ≤ 80; `statement` ≤ 500, may be empty for a migrated code (shown "No statement yet") |

`outcomes` takes the place of `outcomeTitles`, which nothing reads any more and which stays in the database until the next release, for the one before (§13). Invariants: codes are `PO1…POn` then `PSO1…PSOm` in order, without a gap, given by position; only the last of a kind is removed; a code is never renumbered. 15 + 5 = 20 columns keeps the map within the large modal (`sm:max-w-6xl`, 72 rem = 1,152 px, `components/form-dialog.tsx`): a 160 px CO column plus 20 × 48 px = 1,120 px (UX-24: a modal never scrolls sideways). The caps are this milestone's assumption (§19 Q18). Indexes unchanged.

`OUTCOME_CODE` (`lib/schemas/outcomes.ts`): `/^PO([1-9]|1[0-5])$|^PSO[1-5]$/`. `NBA_ENGINEERING_POS`: the 11 POs of §10.4.

### 5.3 `courses` and `attainments`

- `courses.coMap.outcome`: String matching `OUTCOME_CODE` (was the enum, `lib/models/course.ts:22`). Unchanged: ≤ 225 cells (`CATALOG_LIMITS.coMap`), level 1–3.
- `attainments.cells.outcome`, `attainments.outcomes.code`: String matching `OUTCOME_CODE`. A record keeps the codes its course's map links to, no others. Added:

| Field | Type | Req. | Default | Notes |
|---|---|---|---|---|
| `cos[].indirect` | Number 0–3 or null | no | null | the mean of the class's survey, 2 dp; how many answered stands in `survey` |
| `outcomes[].indirect` | Number 0–3 or null | no | null | mapping-weighted, 2 dp |
| `survey` | { `responses` Number, `enrolled` Number, `closedAt` Date } or null | no | null | the class's survey once it is over |
| `config.directPct` | Number 0–100 | yes | 80 | the settings used, as `config` already snapshots (`lib/models/attainment.ts`); one of the release before reads as 80, with no answers |
| `config.internalPct` | Number 0–100 | yes | — | how much of a CO's direct value its tests and assignments are, the exam being the rest; in place of `cieWeight` and `seeWeight`, which stay beside it in the records of the releases before (§13) |

`outcomes[].value` keeps its meaning: the direct value.

### 5.4 `surveys` (new, T11)

| Field | Type | Req. | Default | Limits |
|---|---|---|---|---|
| `offeringId` | ObjectId | yes | — | one per class |
| `cos` | [{ `coId` ObjectId, `code` String, `statement` String }] | yes | — | the course's COs when opened, ≤ 15 (`CATALOG_LIMITS.cos`) |
| `closesAt` | Date | yes | — | the end of a day 1 to 60 days after it was opened or its day was last changed (`SURVEY_LIMITS.days`), in India; the moment itself when someone closes it before |
| `openedBy` | ObjectId | yes | — | |
| `closedBy` | ObjectId | no | null | null where its day closed it |

Index `{ workspaceId, offeringId }` unique (a class's survey: Outcomes tab, Overview card, attainment job). It is open while now < `closesAt`; that one date says all, so nothing has to run for it to close. Opening again after closing is refused (one survey per class, per run).

### 5.5 `surveyResponses` (new, T11)

`surveyId` ObjectId req; `offeringId` ObjectId req; `studentId` ObjectId req; `ratings` [{ `coId` ObjectId, `rating` 0·1·2·3 }] req, one per CO of the survey; `answeredAt` Date req. Index `{ workspaceId, surveyId, studentId }` unique (one answer each; reading a survey's answers uses its prefix). Never shown one by one to staff (§11). Moves with a student to another account (M19 §8.11).

### 5.6 `exportFiles` (new)

| Field | Type | Req. | Default | Limits |
|---|---|---|---|---|
| `kind` | `EXPORT_KINDS` (§8.7) | yes | — | |
| `apaar` | Boolean | yes | — | the national ids are in it |
| `params` | { `programId`, `intakeId`, `termId`, `offeringId` } ObjectId or null each | yes | — | what the kind needs |
| `format` | `csv` · `xlsx` | yes | — | `examExchange` is `csv` only |
| `requestedBy` | ObjectId | yes | — | |
| `requestedAt` | Date | yes | now | |
| `status` | `making` · `ready` · `failed` | yes | `making` | |
| `rows` | Number | no | null | ≤ `EXPORT_LIMITS.rows` = 100,000 (§12) |
| `key`, `fileName` | String | no | null | key `<workspaceId>/export/<exportId>/<userId>/<exportId>.<csv|xlsx>`, so that a second try writes the same object |
| `failure` | String ≤ 300 | no | null | words for the person |
| `madeAt` | Date | no | null | |

Indexes: `{ workspaceId, requestedBy, requestedAt: -1 }` (the modal's recent files); `{ workspaceId, requestedAt: 1 }` (the daily clearing, a workspace at a time). `/api/files` finds the record by its id, which is in the key.

### 5.7 Marking policies, and the `settings` groups

`markingPolicies` (T6, `lib/schemas/marking.ts`, `lib/models/marking-policy.ts`) takes the place of the settings `evaluation` and `grading`:

```ts
Part   = { key: /^[a-z][a-zA-Z0-9]{0,23}$/, name: string 1–40, max: 0.5–100 in 0.5 steps,
           source: 'assessments' | 'entered' | 'attendance' | 'reviews',
           best: 1–10 | null,                        // only with 'assessments': how many of a student's best count
           bands: { minPct: 1–100, marks: 0–max }[] }  // only with 'attendance', 1–6: the % falls, the marks never rise
Kind   = { parts: Part[] (1–8), externalMax: 0–100, paperMax: 1–500 | null,
           pass: { internal, exam, together: 1–100 % | null } }                  // Σ max + externalMax = 100
Rules  = { theory: Kind, practice: Kind, project: Kind, rounding: 'up' | 'nearest' | 'none',
           grades: { scale: { grade, minPct, points }[] (2–12), absentGrade, absentPoints, showSgpa } }
Policy = { name: string 1–60 (unique), fromYear: year | null, programIds, courseIds, rules: Rules, version, updatedBy }
```

Rules: a key is unique in the whole policy; it is made from the name when a part is added and never changes, as tests and typed marks are kept under it. A name stands once in its kind; at most one `attendance` part a kind; `reviews` only in `project`. A kind without an exam (`externalMax` 0) has no paper, and asks for a least in all alone. Where a least is asked for, the scale's last grade earns 0 points, being the grade of whoever does not pass. No two policies are for the same classes. A new university starts from 40 + 60, 50 + 50 and 50 + 50 with 35 % in each exam, `nearest`, and the UGC's grades (`FIRST_RULES`, §19 Q2); no policy is made for it, so its first class with credits waits until someone has looked.

`attainment` gains `directPct` (80; 0–100 in steps of 5) and `surveyDays` (14; 1–60), and `internalPct` (50; 0–100 in steps of 5) takes the place of `cieWeight` and `seeWeight`, two boxes that had to add to 1. Its other fields are unchanged.

`attendanceRule` (new, module `structure`, shown only with `live` on): `minPct` (1–100, or null for none; default null). `attendanceMinPct` leaves the policy.

### 5.8 Other changes

- `memberships` (M19): `intakeId` (was `batchId`; `scope.batchIds` keeps institute runs, M23 §19 Q7); `apaarId` String of exactly 12 digits, optional; index `{ workspaceId, apaarId }` unique among the set ones (no two students with one id). It moves with a student to another account (M19 §8.11).
- `offerings.policy` (T6): `{ policyId, name, version, rules }`, the copy a class with credits is marked by, taken when it is made. Null for a course without credits, and for a class from before its university had a policy: it has no internal marks until it gets one.  `intakeId` replaces `batchId` in the unique index on runs, which M23 makes partial (M23 §5) and which counts only classes that name an intake, so the release before can still make its own.
- `internalMarks.parts`: [{ `component` theory·practice·project, `key` String ≤ 24, `marks`, `max`, `count` }], every part of every kind the class has credits in (was theory's four alone; a row without `component` is one of those).
- `rubricMarks.component`: theory · practice · project (was practice · project, `lib/models/rubric-mark.ts:10`); `criteria` keyed by part key. Collection name stays. `gradeSheets.rows[].below`: the least marks someone did not reach (`component`, `on` internal·exam·together, `least`), which is why the grade is the last one.
- `endSemMarks` (T9): `source` `csv` · `api` · `typed`; `syncRunId` null where typed on the page; `whole` (boolean, true): every exam of the class has its mark, false while one of two is still to come.
- `assessments.countsToward`: String ≤ 24 or null (was the enum, `lib/models/assessment.ts:150`); must be the key of an `assessments` part of a component the class has.
- `offerings.elective` (boolean, false; T4): the course is of a basket its students choose from (`scope: 'choice'`). It has one class for the batch, whose students are added by hand.
- `offerings` indexes (T5): `{ workspaceId, termId, title, _id }` (a term's classes by course code) and the text index `{ workspaceId, title: 'text' }` (their search) in place of `termId_1_status_1` and `title_text`, which looked through every workspace's classes. `memberships` gains `{ workspaceId, candidate, _id: -1 }` (People, newest first, and how many they are).
- `enrollments.source` gains `section` (T4): put there by their batch and section, which also take them out again. Whoever came in any other way was added by a person, and stays.
- `syncRuns`: `intakeId`; index `{ workspaceId, intakeId, termId, startedAt: -1 }`. New kinds (T4): `classes_make` and `classes_remove`, a term's (`intakeId: null`), and `classes_seat`, kept only when some student could not change classes with their section. T8: `policy_give`, a term's classes given a marking policy (`policyId`).
- `curriculumentries`: `semester` 1–12 or null, the semester a batch takes the course in. Index `{ workspaceId, programId, semester }` (T5), for what the set-up list counts. (`stream` and `courseType` went with M19.)
- `terms`: a term's state follows from its days (`termStatus`), and its academic year from its first (`academicYearOf`). `status` is gone (T7). Index `{ workspaceId, startsOn: -1 }` in place of the one by state.

## 6. Permissions and modules

| What | Module | Permission | Scope (M19 `can(viewer, p, where)`) |
|---|---|---|---|
| Structure page, setup steps, programmes, batches, curriculum | `structure` | `structure.manage` | Unscoped: all. Department-scoped: their departments' programmes, batches and curriculum, one by one or several at once; no departments, schools or terms. School-scoped: the same for the departments of their schools, and those departments themselves, which they change one by one and add none of. A programme outside the scope is not found (404), and is in none of the windows' lists. The checklist is for the unscoped |
| Courses step | `structure` | `structure.manage`; to make a course the catalogue does not have, also `courses.create` | as above, by the programme's department. Who does not run every course coordinates those they make, as in the catalogue |
| Classes page: list | `structure` | `courses.view` or `courses.manage` | by the class's department; `courses.view` alone (a Dean) reads and changes nothing |
| Classes: make, staff, open, close, take away, one by one or a term's at once | `structure` | `courses.manage` | by the class's department: of a term, the classes that are theirs. How the last run went: their own runs |
| Who could not change classes with their section | `structure` | `members.manage` | whoever changed the section |
| Marking policies: see | `evaluation` | `evaluation.view` or `evaluation.manage` | the whole university's, whatever the scope |
| Marking policies: add, change, take away; give one to a term's classes | `evaluation`; to give one also `structure` | `evaluation.manage` | unscoped only |
| Exams: see batches, marks, sheets | `evaluation` | `evaluation.view` or `evaluation.manage` | by the department of the batch's programme; none for someone limited to single classes |
| Exams: lock, unlock, exam file, bring back, work out, publish, unpublish | `evaluation` | `evaluation.manage` | by department |
| Marks tab | `evaluation` | record-based (`teach`, `assist` read, `oversee`, `learn` own) | `oversee` as M19 defines it: `courses.view` or `courses.manage` in scope |
| Programme outcomes: edit | `outcomes` | `outcomes.manage` | by the programme's department |
| Programme outcomes: see | `outcomes` | `outcomes.manage`, `reports.view` or `structure.manage` | by department |
| Course map edit | `outcomes` | record-based: the course's coordinator or `courses.manage` (`lib/auth/access.ts:168-173`) | |
| Survey: open, another day, close | `outcomes` | record-based `teach` or `manage` | |
| Survey: how many answered, and the averages once it is over | `outcomes` | also `assist` and `oversee` | |
| Survey: answer | `outcomes` | record-based `learn` | own |
| Reports › Attainment | `outcomes` | `reports.view` or `outcomes.manage`; the menu shows Reports to either | by department |
| Attainment settings | `outcomes` | `workspace.settings`, as every section of Settings | unscoped |
| Attendance rule | `structure` (with `live`) | `workspace.settings` | unscoped |
| APAAR id: see in full, edit | `structure` | `members.manage`; the student, own, read-only | |
| APAAR id: masked | `structure` | `members.view` | |
| The people file | `structure` for its columns | `members.manage` | unscoped; changes nobody the viewer could not change by hand, themselves included |
| Slips of a batch or a section | `structure` | `members.reset` | unscoped |
| Exports | kind's module | the kind's read permission (§8.7) | the same scope as the screen |

Presets (01 §7.3): Owner and Admin do everything above. **Dean** (`courses.view`, `reports.view`, `evaluation.view`, `engagement.view`, school scope): sees classes, exams, marks, grade sheets and attainment of the school's departments; exports those; changes nothing. **Head of department** (`courses.manage`, `reports.view`, `evaluation.view`, `engagement.view`, department scope): also creates and staffs classes of the department, and may do in each what its teacher may, its marks included. Neither holds `outcomes.manage` or `structure.manage`, so neither edits outcomes or structure; that is 01 §7.3 as written (§19 Q9). Teacher and Assistant reach marks, map and survey only through their classes. Support sees the masked APAAR id.

With a module off, its menu items, tabs, sections, fields, permissions and jobs do not appear (02 §10); its data is kept.

## 7. Screens

Patterns and controls cite `docs/04-UX.md`. Every list: 10 rows a page (04-UX §4), search and filters in one row, a status label at most (UX-16), six columns at most (UX-23), and an empty state with its one action (UX-28). Every modal: about eight fields at most, no scrolling at 1366×768 (UX-05), one main button named by what it does (UX-25), focus rules (UX-08); after saving the person stays and sees the value (UX-26). A window that adds several records holds their rows in a box of its own that scrolls (04-UX §6). Each is described as built. Rendering follows 02 §6: a region is **live** (`await connection()`) or **pre-loadable** (`<Preload>`, `'use cache: private'; cacheLife('screen')`).

| # | Route · pattern | Who | Shows | Actions | Region |
|---|---|---|---|---|---|
| S1 | `/structure`, `/structure/programmes`, `/structure/terms` · one page "Academic structure" in three tabs, each with its own address (UX-10) | `structure.manage`; Terms and the schools: unscoped | The set-up checklist (S1a) while a step is left; the tabs Departments, Programmes, Terms from the first department, school or term on; on a phone the departments under the checklist open on a press | the tab's own **Add** button once the checklist is gone | pre-loadable (counts and lists, no records); Terms live |
| S1a | Set-up checklist · `Checklist` inside the page's card | `structure.manage`, unscoped | the steps of §4 J1, eight where marks are kept and seven elsewhere; done with the first department, programme, batch, term and course of a programme, a student who has a batch, a marking policy, and a class; one that is done says what it brought and what it still lacks ("40 courses · 1 programme without any", "600 students · no teachers yet"); on a laptop the school built as the steps are | each step opens its window (UX-04) by its address, `?new=departments`; people, the marking policy and classes on their own pages | pre-loadable |
| S2 | Departments tab · list | as S1 | name with its code, school, programmes, status; filter **School** (dropdown, where there are schools) | **Add departments** (rows: Name, Short code, School); **Add schools**, or **Change the schools** → side panel with each one's **Edit** (Name, Short code, Status) and **Add schools**; row → side panel (UX-12) with **See its programmes** and **Edit** (Name, Short code, School, Status) | pre-loadable |
| S3 | Programmes tab · list | as S1 | name with its code, department, semesters, batches, courses, status; search; filters **Department**, **Status** | **Add programmes** (rows: Name, Short code, Department, Semesters), **Add batches** (every programme by year); row → S5 | pre-loadable |
| S4 | Terms tab · list | `structure.manage`; changed unscoped only | name with its code, academic year, days and how far it is, classes, status (To come · Running · Over) | **Add terms** (rows: Name, First day, Last day); row → side panel with **See its classes** and **Edit** (Name, Short code, both days); the academic year and the status follow from the days (§10.5) | live: how far a term is depends on today |
| S5 | `/structure/programmes/[id]` · page (people work in it for minutes, UX-12) with tabs Courses, Batches, Baskets, Outcomes | `structure.manage` in scope; the Outcomes tab also `outcomes.manage`, `reports.view`, who see it alone, without tabs; for whoever has no Structure in their menu the page is a part of Reports | name; code, department, how many semesters | **Edit** (Name, Short code, Department, How long it takes, Status); each tab's own button, but no courses and batches for one that is archived or whose length nobody has said | pre-loadable |
| S5a | Courses tab · chart and list | as S5 | credits by semester, a column a semester that opens its courses; "3 courses have no semester" with **Show them**; course with its code, semester, credits in all and by kind, basket; filters **Semester**, **Basket** | **Add courses** (rows, §4 J1); row → side panel with **Edit** (Semester, Basket), **Open in the catalogue** and **Remove from the programme** (Undo, UX-27). Baskets tab: name, kind, courses, credits, what a student needs; **New basket**; row → side panel with **Edit** and, when it is empty, **Remove this basket** (Undo) | pre-loadable |
| S5b | Outcomes tab · list | `outcomes` on | POs then PSOs: code, name, statement (one line, whole in the panel), how many of the programme's courses support it; above the list, what courses link to and this programme does not have | **Add outcome** (modal, 3 fields, J4); row → side panel (`?outcome=PO3`) with **Edit** (modal: Name, Statement) and, on the last of a kind, **Remove PO12** (confirm, UX-27); **Export** (the outcomes, the map) | pre-loadable |
| S5c | Batches tab · list | as S5 | name, the semester it is in now, sections, students, status (Studying · Finished) | **Add batches** (this programme's years); row → side panel with **See its students** (`members.view`) and **Edit** (Year it starts, Sections as a list, Status; the name follows) | pre-loadable |
| S6 | `/classes` · list (replaces `/admin/offerings`) | `courses.view` / `courses.manage` in scope, `structure` on | the term's days and how far it is; **Term** (dropdown, the one that is now, or between two the one to come); three numbers with their next step, the first one done the page's main button (§4 J1), and a batch whose semester has no courses, or that no marking policy counts for, by its name ("BTECE 2026–30 has no courses", with **Add a policy** for the other); while a run is on how far it is, and when some of it could not be done, its line with **See which**; class with its code, batch and section, teachers, students, status (No teacher · Not open yet · No students · No course plan · Ready · Closed); search; filters **Department**, **Batch**, **Status** | **Make the classes** (by year and batch, the semester of each); **Add the teachers** (full screen, a batch at a time); **Open**, **Close them**; ⋮ **Close** all, **Take away** those not open yet (confirm); **New class** for one course of one batch (Batch first, the only one chosen; then Course, how projects are tracked, Sections, who takes it, who teaches it; a course that students choose starts as one class for the whole batch); row → side panel: **Go to the class**, **Add a teacher** / **Change teachers**, **Open to students**, **Close**, **Delete** (confirm, only with nothing in it). Someone who only sees them (a Dean) has the numbers, the list and the panel without a button | live |
| S7 | `/exams` · list | `evaluation.view` in scope | **Term** (dropdown); the term's four numbers; batches with their students, marks locked, exam marks back, grade sheets published and what is next; on a phone the batch and what is next | row → S8; **Marking policies** → S9 | live |
| S8 | `/exams/[intakeId]?term=` · page | as S7 | the four steps (J3), one open (`?step=`, else the first not done). Lock: classes with their teachers, how many students have all their marks, and status (3 not complete · No students · Ready to lock · Locked). Send: what the file holds and what the exam section adds, and when it was sent last. Marks: classes with how many exam marks are here, and the lines a refused file named, which open on a press on a phone. Grade sheets: students with SGPA, credits, status (Ready · Not complete, with why · Published), filter **Show** | **Lock the 6 complete classes** (confirm), **Download the file**, **Upload the file** (modal), **Type marks** (`?type=<class>`, a grid, UX-01 exception), **Work out the grade sheets**, **Publish 118** (confirm), **Unpublish…** (modal), **Export** (internal marks, marks by part, attendance, grade sheets). A class → side panel `?class=<id>` with **Lock**, **Lock anyway…**, **Unlock…**, **Type exam marks** and **See its marks**; a student → side panel `?student=<id>` (UX-14) with their sheet and **Print**; buttons hidden without `evaluation.manage` (UX-03) | live |
| S9 | `/settings/marking-policy` · list; among the settings for whoever has `workspace.settings`, else a page of its own reached from Exams | `evaluation.view` or `evaluation.manage`, whatever the scope | J2 step 1; the set-up line of S19 while a step is left | **New policy**, or **Set up the marking policy** before the first; row → side panel `?policy=<id>`: **Edit** → S10; ⋮ **Start a new one from it**, **Delete…** (confirm); for each term **Give it to 10** (confirm), and while that runs how far it is, with **See which** kept their own rules (`evaluation.manage`, unscoped) | live |
| S10 | `?policy=<id>&new=edit`, or `?new=policy` (`&from=<id>`, a copy of that one; `&year=2025`, for the batches that began then) · full-screen editor over S9 (UX-06) | `evaluation.manage`, unscoped | J2 step 2. Controls: text boxes with the number keypad and their unit for marks and percentages; dropdowns for where marks come from, which tests count and the year; tick boxes for programmes, a search box for courses; radio buttons for rounding. On a phone each part is a card (UX-23) | **Save marking policy** · **Cancel**; errors beside their field, in the section that opens by itself (UX-19) | live |
| S11 | Settings section **Outcomes** · section + modal | `workspace.settings`; `outcomes` on | what a student must reach, from what share of the class each level counts, the two shares, the level to reach, how long a survey is open | **Edit** → modal of 8 fields (UX-05): what a student must reach (%), level 3, 2 and 1 from (%), how much the tests count (%; the exam is the rest), how much the marks count (%; the survey is the rest), the level to reach (radio 1 · 2 · 3), the days a survey is open | pre-loadable |
| S12 | Settings section **Attendance rule** · section + modal | `workspace.settings`; `structure` and `live` on | "Minimum attendance: none" or "75 %" | **Edit** → modal: **Minimum attendance (%) (optional)**, text box with %, empty means none (1 field) | pre-loadable |
| S13 | `/courses/[offeringId]/marks` · course tab (replaces `/marks/[component]`) | record-based | three numbers (Complete, Average, Dropping); what counts, folded on a phone; read-only table: student, each part's marks from 1280 px on and each kind's total, internal %, trend; with more than six parts what counts is folded everywhere, the table has each kind's total alone, and a student's own kinds start closed on a phone; search; filter **Show** (dropdown: All · Dropping · Not complete); the lock line | **Enter marks** (`?enter=<component>`: a grid of the parts a teacher types, UX-01 exception; **Save marks** · **Cancel**; not there once the marks are locked); **Work it out again**; a student → side panel `?student=<id>` with every part and what stands behind it; **Export** (internal marks, marks by part, attendance) | live |
| S14 | `/courses/[offeringId]/outcomes` · course tab, in the three parts of J5 (`?view=programme`, `?view=outcomes`) once attainment is worked out | record-based; `outcomes` on; a student sees the course outcomes and the map alone | three numbers; each CO with its level as a bar that marks the level to reach, "Reached" or "Below" beside it, and from 1280 px on the students who reach it and what the class says; "Worth knowing"; "How this is worked out", folded; the survey's card. Programme: each outcome in the same way. Course outcomes: the COs, how each programme outcome is covered, the map read-only (`CoPoMatrix`) | **Work it out again** (once a minute at most); a CO → side panel `?co=<id>` with what it supports; an outcome → `?outcome=PO3` with the COs that support it; **Open survey** (modal, date picker; once the class is open to its students), **Change the day** (modal), **Close survey** (confirm); **Edit map** (large modal: a grid of boxes 1–3, number keypad), **Add outcome** (modal); **Export** (attainment by course outcome) | live |
| S15 | `/courses/[offeringId]` student Overview · card | `learn` | while the survey is open: what it asks and until when, or "Thank you" with the day | **Answer the survey** → modal with `SurveySteps` (radio per step, UX-15; one outcome per step keeps every step within one screen on 360×800, UX-21) | live |
| S16 | `/reports/attainment` · Reports tab | `reports.view` or `outcomes.manage` in scope | filters **Programme**, **Batch**, **Term** (dropdowns); three numbers (outcomes reached, courses worked out, courses with a survey); in two tabs the outcomes, each with its level as in S14, and the courses with what each supports by its map, ten a page; "Direct only" where no survey counts. Every value of every course is in the file, not on the screen | an outcome → side panel `?outcome=PO3` with the courses that support it, the weakest first and those without a level last, and **See it in the programme** (S5b); a course → `?course=<id>` with **See its outcomes** (S14), for whoever may open its classes; **Export** (programme, by course, by course outcome) | live; own Suspense |
| S17 | Export · modal (S5b, S8, S13, S14, S16) | §8.7 per kind; the button is there only where one of the screen's kinds may be asked for | the newest file on top, with **Download** once it is made; **What** (radio, a line each), **Term** (dropdown, where not fixed), **Format** (radio Excel · CSV); "Earlier files", folded | **Make the file**; the window stays open and follows the file | live (file states) |
| S18 | `/people` · M19's list | `members.view`; `members.manage` to add and change | name, roll number or e-mail, roles, batch or department, status; on a phone short cards; filters **Batch**, **Section** once a batch is chosen, and **Role**; "60 students of BTCSE 2026–30 A cannot sign in yet: they have no PIN."; the set-up line of S19 while a step is left; "Classes that did not change", with why (from a notice, `?seats=`); side panel: "APAAR id •••• •••• 9012" | **Add people** (students of a section, or teachers and staff, in rows), **Import from a file** (`FileDrop`, a sample to download, what each column holds under "More options"), **Print 60 slips** (confirm); in the panel **Edit details** with Batch, Section and **APAAR id (optional)**: text box, number keypad, `autocomplete="off"` | as M19 |
| S19 | `/home` · one line | `structure.manage` unscoped, a step left | "Set up your university · 3 of 7 steps done" | **Start** / **Continue setup** | live, as Home |

Empty states: S2 the checklist alone, or once it is done "No departments yet. Programmes and teachers belong to one." · S3 "No programmes yet. Add the first ones: what students are admitted to, like a B.Tech. in one branch." · S4 "No terms yet. Add this year's terms, with their first and last days." · S5a "No courses yet. Add what each semester teaches: a term's classes are made from it." · S5b "No outcomes yet. What a student can do at the end of this programme." **Start from the 11 NBA engineering outcomes** · S5c "No batches yet. A batch is everyone who starts in the same year." · S6 "276 classes to make" **Make the classes**, or "No classes to make yet" with what they still wait for and the way there ("BTCSE 2026–30 (semester 2) has no courses in that semester yet." **Add courses**), and **Choose other semesters** · S18 "No students in BTCSE 2026–30 A yet. Add them with Add people, or from a file." · S7 "No batch has a class with credits that is open to its students this term." · S8 "This batch has no class with credits that is open to its students in Odd semester 2026." · S14 "How far the class reaches each outcome shows here by itself, once the results of a test are published." · S16 "This batch has no course with credits yet.", or "This programme has no outcomes yet." with the way to it.

Errors: an unknown or out-of-scope record is `notFound()` (02 §6.4); a missing permission on a page redirects to `/home`; in an action it is FORBIDDEN, "You do not have access to this action."

## 8. Server

Every function below starts with the session and the permission (02 §9.1), runs inside the viewer's workspace (02 §7.3), calls `requireModule` for its module (02 §10) and checks the record. Every action is `action({ input, can }, run)` and so expires the actor's `screens` tag (02 §6.2). "Structure tag" is `structure:<workspaceId>`; "catalog tag" `catalog:<workspaceId>`; "settings tag" `settings:<workspaceId>:<key>` (02 §6.3).

### 8.1 Setup and structure — `lib/data/structure.ts`, `app/(app)/structure/actions.ts`

| Name | Input (Zod, `lib/schemas/structure.ts`) | Output · errors | Audit · tags · jobs |
|---|---|---|---|
| `getSetupDone()` (DAL) | — | which of the steps are done, for the pages that only say how far it is (Home, People) and to know whether the checklist is shown; null for someone with a scope | — |
| `getSetupState()` (DAL) | — | what there is of each thing the checklist asks for: schools, departments, programmes, those in no department and those without courses, batches, terms, courses, courses without a semester, students, students in no batch, whether anybody was added to teach, classes; and the first day of the latest term; null for someone with a scope | — |
| `listDepartments`, `listDepartmentsForSelect`, `listSchools`, `listPrograms`, `getProgram`, `listCurriculum(programId, page, { semester?, basket? })`, `listIntakes(programId, page)`, `listTerms(page)` (DAL) | page, filters | 10 a page; the viewer's departments in the query (`scopeDepartments`) | — |
| `listProgramPlans()` (DAL) | — | the programmes in use with what is planned of each: its batches by year, the semester its next courses are likely for (one a batch is in that has none, else the first without any), the baskets its students choose from; for the windows that add to them | — |
| `termChoices(asked?, ahead?)` (DAL, `lib/data/terms.ts`) | a term's id | the terms a filter offers, newest first, the one asked for or the one that is now (`termNow`; `ahead`: between two, the one to come, as Classes shows); one place for every page with a **Term** filter | — |
| `addSchools`, `addDepartments`, `addPrograms`, `addTerms`, `addCourses` | rows of boxes, posted as `<box>_<row>` with `rows`, their number (`readRows`, `lib/schemas/common.ts`); `addCourses` also the programme, other programmes that teach them, and the group students choose from | `{ message }`, as "4 departments added, 2 here already." · VALIDATION with every wrong box by its name, nothing saved · CONFLICT when someone else added one of them at the same moment · FORBIDDEN for schools, departments and terms with a scope | `structure.added`: what, and the codes added (for courses also the programmes, the basket and what is new in the catalogue); structure and catalog tags |
| `addIntakes` | how many sections, a number by programme and year: `sections_<programme>_<year>` | the same | the same |
| `saveSchool`, `saveDepartment`, `saveProgram`, `saveIntake`, `saveTerm` | one that is here; a batch without its name and a term without its academic year and state, which are worked out | NOT_FOUND for one that is gone · CONFLICT on a code that is taken, on moving a programme that has classes, on a length that leaves a course in none of its semesters, on taking away a section that has students or classes not closed | `school.updated`, `department.updated`, `programme.updated`, `batch.updated`, `term.updated`, before and after; structure tag, for a programme also catalog |
| `saveProgrammeCourse` | one of its courses, by its id: semester and basket | NOT_FOUND for one no longer in it · VALIDATION on a semester or a basket the programme does not have | `programme.curriculum_changed`, before and after; catalog tag |
| `removeProgrammeCourse`, `addProgrammeCourse` | one of its courses; the second puts back where it was one taken out by mistake (**Undo**) | the same | the same |
| `saveBasket`, `removeBasket` | one basket, by its id: name, title, kind, least credits; a renamed one takes its courses along | CONFLICT on a name that is taken, on removing one that lists courses · at most 12 a programme | the same |

Each `add` action reads its rows with the schema, looks up what they name in one query per kind, refuses with every wrong box at once, then writes in one transaction with one audit entry. A row that is here just as it says is only counted; a code that something else has is wrong, as adding never changes what is here. At most 200 rows a save, 1,000 courses and 12 baskets a programme. A changed code or length of a programme renames its batches in the same transaction, and with them the titles of their classes that are not closed; a finished batch keeps the years it ran.

### 8.2 Classes — `lib/data/{offerings,classes}.ts`, `app/(app)/classes/actions.ts`, `worker/jobs/classes.ts`

| Name | Input (Zod, `lib/schemas/structure.ts`) | Output · errors | Audit · tags · jobs |
|---|---|---|---|
| `listClassTerms(asked?)`, `getTermStanding(termId)`, `listOfferings(termId, page, filters)`, `getOfferingFacts(id)` (DAL) | a term; words, department, batch, status | the terms and the one shown; how many of its classes there are, have a teacher, are open, closed, not open yet and ready to open; 10 a page, each with how it stands; one class for its panel · `courses.manage`, else `courses.view`, in scope | — |
| `getTermPlan(termId)` (DAL) | — | what making the term's classes would make: each active batch with the semester it is in then (null when it has not started or is over), for each semester its courses, the classes it has yet to get for them and how many of those are of courses its students choose, its students and how many are in no section; the semesters it gets no class for, as no marking policy counts for it (`unmarkedOf`, `lib/data/classes.ts`); and how many courses nobody has said the semester of. What a batch has in another term of the same days counts as there. Null once the term is over | — |
| `getClassRun(termId)` (DAL) | — | the last run that made or took away the term's classes (one that gave them a policy is `getPolicyClasses`', §8.3): how many it goes through, how many are done, the first 100 that could not be and why; `stopped` when nothing was heard of it for two hours | — |
| `getTeacherGrid(termId, intakeId?)` (DAL) | — | a batch's classes of the term, course by section, with who teaches them; the term's batches, each with how many classes nobody teaches yet; who teaches in the batch's department. Without a batch the first that waits; null once every class that is not closed has a teacher | — |
| `getSeatRun(id)` (DAL) | — | the students who could not change classes with the section the viewer gave them | — |
| `makeTermClasses` | `{ termId, 'batches[]': '<batch>:<semester>' }`, 1,000 batches at most, each once | "Making 336 classes. You can leave this page: it goes on by itself." · CONFLICT when there is nothing to make, when a run of the term is going, when the batches changed meanwhile | `SyncRun` `classes_make`; job `termClasses` |
| `removeTermClasses` | `{ termId }` | the classes nobody opened · CONFLICT when there is none, or a run is going | `SyncRun` `classes_remove`; job `termClasses` |
| `setTermStatus` | `{ termId, status: active or completed }`, read and changed in one transaction, so that of two people who press at once one opens a class | "3 classes opened. 1 class without a teacher was not." · CONFLICT when there is none to open or close | `classes.opened` or `classes.closed` on the term, with how many; one `plan.requested` a teacher of a class without a plan |
| `setTeachers` | `{ termId, teacher_<class>: person }`, for the classes that have nobody | "12 classes have their teacher. 264 classes of Even semester 2027 still have none." · VALIDATION at the box of someone who no longer teaches here, with their name and the batches they were chosen for · CONFLICT when a class got a teacher that moment; one that had one before stays as it is | one `offering.faculty_changed` a class |
| `createOfferings` | one course and term, a batch, its sections or all of it; teachers; `projectMode` for a course with project credits; `elective`: nobody is added with the section | as before, in one transaction | `offering.created`: the title and how many students |
| `updateOfferingFaculty`, `setOfferingStatus`, `deleteOffering` | as before | as before | as before |

Two jobs do what takes long (03 §4.5):

- **`termClasses`** does what its run says to one class after the other: makes it, takes it away, or gives it a marking policy (§8.3). What is done is not done again, so a run that stopped goes on where it was, and a class made twice is refused by the unique index on course, term, batch and section. One run a term at a time, whichever of the three it is (`startClassRun`, `lib/data/offerings.ts`). A class gets its section's students (the whole batch's where it has no sections, nobody's where students choose the course), the course's modules and its own copy of the marking policy. What refuses one class (1,000 students at most; in one to take away lessons, tests, projects, marks, a plan, or a student someone added) is kept on the run, and the next is still tried. No class is made for an archived course, or for a programme in no department. Projects are kept in the Tracker: a class whose projects are on GitHub is made by hand, where that is asked, and is then there already. At the end whoever asked is told (`classes.done`), and whoever got a section of these batches meanwhile is seated.
- **`seatStudents`**, 500 students a job, queued when people written on the page, a people file, a person's details, another last day or lifting a suspension changes who belongs where. In every term that is not over it takes them out of the classes their section put them in and no longer does, and puts them into those it does now, by `toLeave` and `toJoin` (§10.8). A class that is locked, or that has attendance, an answer, a mark or a project of theirs, or that they completed, keeps them: whoever changed the section is told who and where (`classes.done`), and they take no second class of that course. A class that is locked or full takes nobody new, and is named the same way; a closed one is left as it is.

### 8.3 Marking policy and internal marks

| Name | File | Input | Output · errors | Audit · tags · jobs |
|---|---|---|---|---|
| `getMarkingPolicies()` | `lib/data/marking-policies.ts` | — | name, `fromYear` and the last year it counts for (`lastYearOf`, `lib/domain/marking.ts`: a later policy for all the programmes and courses it names takes over), those programmes and courses, rules, version, who changed it last and when; `evaluation.view` or `evaluation.manage`, whatever the scope | — |
| `getPolicyChoices()` | same | — | what the editor offers: the years that batches began in up to the one after the latest policy's own, the programmes, the courses with credits (5,000 at most), and where marks can come from with the modules there are. Null for whoever may not change a policy | — |
| `saveMarkingPolicy` | `app/(app)/settings/marking-policy/actions.ts` | `SaveMarkingPolicy`: a box a fact, numbered by its row (`theoryName_0`, `theoryMax_0`, …), which `readRules` turns into `Rules`; grades and attendance steps go in the order of their percentage, wherever each was typed | VALIDATION at the box that is wrong, among them a source whose module is off, unless that part had it already; CONFLICT when somebody changed the policy since it was opened, be it whom it is for (`updatedAt`); `evaluation.manage`, unscoped | `policy.added` or `policy.changed`, in the transaction. `version` goes up with the rules alone |
| `deleteMarkingPolicy` | same | `{ policyId }` | NOT_FOUND; its classes keep their copy | `policy.removed` |
| `getPolicyClasses(policyId)` | `lib/data/marking-policies.ts` | — | for each term that is not over, or ended less than a year ago: how many classes the policy counts for, how many of them are marked by other rules and can be given it, how many keep other rules as they are locked; and how the last run that gave it stands. Null for whoever may not give it | — |
| `giveMarkingPolicy` | `app/(app)/settings/marking-policy/actions.ts` | `{ policyId, termId }` | "Giving it to 24 classes. You can leave this page: it goes on by itself." · NOT_FOUND for a policy that is gone; CONFLICT when no class waits for it, or a run of the term is going; `evaluation.manage`, unscoped | `SyncRun` `policy_give`; job `termClasses`: for each class that takes it `offering.policy_given` with the whole policy before and after, then `queueInternalMarks` and `queueAttainment` |
| `saveEnteredMarks` (was `SaveRubricMarks`) | `app/(app)/courses/[offeringId]/marks/actions.ts` | `{ offeringId, component, 'part[]' ≤ 8, 'student[]' ≤ 100 }`, one page of the grid, and for each of its boxes `mark[]`, `was[]` (what it was opened with) and `of[]` (what the part was out of then) (03 §3.8) | VALIDATION at the box, "Lab work is out of 10." · "Changed to 7 meanwhile. Type 7 to go on, or reload the page.", and for a page that shows other parts or students than the class has now; LOCKED | `marks.rubric_saved`; `queueInternalMarks` |
| `getMarksSheet`, `getMyMarks`, `getCeReport` | `lib/data/marks.ts` | as today | parts from the class's copy (no `PART_LABEL`, `CRITERION_LABEL`, `lib/format.ts:200-219`); the sheet also says who locked the marks and when, and which policy the class is marked by | — |
| `getStudentMarks(offeringId, studentId)` | same | — | one student's marks as `getMyMarks` gives them to the student, for whoever teaches or oversees the class; null for someone who is not in it | — |
| `recomputeInternalMarks` | `lib/data/internal-marks.ts` | `offeringId` | as today on the new domain; nothing where the class has no policy | job `internalMarks` `ce-<offeringId>` |
| Locks, exam file import, grade sheets, publish | `lib/data/locks.ts`, `lib/data/grade-sheets.ts`, `app/(app)/exams/actions.ts` (moved from `app/(app)/admin/exams/actions.ts`) | today's inputs with `intakeId`; the run that locks a batch takes every class that is ready, however many | today's errors, and CONFLICT for an unlock, a file or a publishing while the batch's grade sheets are being worked out; `evaluation.manage` in scope | today's entries (`marks.locked`, `marks.unlocked` with reason, `endsem.imported`, `gradesheet.published`, `gradesheet.unpublished` with reason), and `endsem.changed` for each student whose exam marks a file replaces |
| `getExamsTerm(termId?, page)`, `getExamIntake(intakeId, { termId, status, page })`, `getIntakeSheet(intakeId, studentId, termId)` (DAL) | `lib/data/exams.ts` | — | a term's batches with how many classes are locked, whether each was sent since, how many exam marks are here of how many, how many of its grade sheets are published (whoever is in no class with credits gets none), and the same for the whole term; one batch with its classes, each with who has marks missing and why, its runs and a page of its sheets; one sheet · `evaluation.view` in scope | — |
| `getExamGrid(offeringId, page)` (DAL) | same | — | the exams of a locked class and, ten a page, its students with their marks in them and who may not sit them; null for a class that is not locked or has no exam · `evaluation.manage` in scope | — |
| `saveExamMarks` | `app/(app)/exams/actions.ts` | as `saveEnteredMarks`, its parts the exams the class has: a mark up to what the paper is out of, AB, or nothing | VALIDATION at the box, as there; CONFLICT for a page that shows other students or exams than the class has now, for a class that is not locked, for a student whose grade sheet is published, and while the batch’s grade sheets are being worked out | `endsem.changed` for each student whose marks change, in the transaction; their sheets that are not published are incomplete until they are worked out again; `queueAttainment` |
| `countsToward` check | `app/(app)/courses/[offeringId]/assessments/actions.ts` | the field becomes a key | VALIDATION "Choose one of this class's parts." | `assessment.counts_toward` |

**What keeps a class's own policy** (`inTheWay`, `lib/domain/evaluation.ts`; `givePolicy`, `lib/data/classes.ts`). A test counts toward a part, and a typed mark or a review's is kept, under the part's key; an exam mark says what it is out of. So a class takes another policy only where each part that has tests or marks is still there, with the same key, in the same kind and from the same source; where each typed mark or review's is out of the same number as before, as 40 of 50 is another mark than 40 of 40 (a test counts by its share, whatever its part gives); and where each exam already marked is out of the same number. A part of the same policy may be called something else by now, unless another part has its old name, as when two names were exchanged; a part of another policy must have the same name. Attendance is worked out from the classes each time, so it never stands in the way.

Project reviews read their criteria from the class's `reviews` parts instead of `RUBRICS.project` (`lib/data/projects.ts:6,10,51,379,393,406`; `app/(app)/courses/[offeringId]/projects/actions.ts:9,13,344-355`).

### 8.4 Outcomes and attainment

| Name | File | Input | Output · errors | Audit · tags · jobs |
|---|---|---|---|---|
| `getProgramOutcomes(programId)` | `lib/data/structure.ts` | — | the outcomes, each with the courses of the programme that link to it and whether it can go; the codes its courses link to and it does not have, with those courses; `canEdit`. `outcomes.manage`, `structure.manage` or `reports.view`, each in its departments | — |
| `addOutcome` | `app/(app)/structure/actions.ts` | `{ programId, kind, name, statement }` | the next code of its kind; CONFLICT "A programme has at most 15 POs." | `programme.outcomes_changed` (before, after) |
| `startOutcomes` | same | `{ programId }` | the 11 of §10.4 for a programme that has no PO; CONFLICT where it has some | same |
| `editOutcome` | same | `{ programId, code, name, statement }`; both are needed | NOT_FOUND | same |
| `removeOutcome` | same | `{ programId, code }` | CONFLICT "Only the last PO or PSO can be removed." | same |
| `addPrograms` (§8.1) | same | a row says how it starts: `engineering` (the 11) or `none` | asked only with the module on | as there |
| `getOutcomeColumns(offeringId)`, `getCatalogCourse(id)` | `lib/data/courses.ts` (`columnsOf`) | — | the map's columns: the outcomes of the programmes that list the course and of the class's own, whose words come first; the 11 for a course of no programme; and what the map links to and none of them has, without words | — |
| `saveCoMap` | `app/(app)/catalog/actions.ts` | cells `coId:code:level`, 1–3 (`OUTCOME_CELL`) | as before | `course.map_changed`; course tag; `queueAttainment` |
| `recomputeAttainment` | `lib/data/attainment.ts` | `offeringId` | adds the survey aggregate (§10.3) | job `attainment` `att-<workspaceId>-<offeringId>` |
| `getOfferingAttainment` | `lib/data/attainment-views.ts` | `offeringId` | the class's record: each course outcome, and of the programme outcomes those of the class's own programme, in its words; what its map links to beside them is a warning; whether the class has an exam at all. `teach`, `manage`, `assist`, `oversee`; null for a student | — |
| `getProgramAttainment` | same | filters | `{ target, directPct, outcomes: { code, name, statement, direct, indirect, overall, directOnly }[], courses, warnings }` via `computeProgramAttainment`, each course with what its map links to and a class of it, and whether the reader may open one (`opensClasses`); `reports.view` or `outcomes.manage` in scope; ≤ 200 classes else "too many" | — |

A class's record depends on its course's map alone, so nothing is worked out again when a programme's outcomes change: the report reads them when it opens. Two people who change them at once: the second waits for the first, and gets the next code.

The AI's suggestions for the map (`suggestCoMap`) are asked for with the names and statements of the same columns, but for those that say nothing, which the answer names. The plan's e-mail (`worker/jobs/mail.ts`) lists the programme's outcomes by name.

### 8.5 Survey — `lib/data/surveys.ts`, `app/(app)/courses/[offeringId]/outcomes/actions.ts`, `lib/domain/surveys.ts`

| Name | Input | Output · errors | Audit · jobs · notices |
|---|---|---|---|
| `getClassSurvey(offeringId)` (DAL) | — | `teach`, `manage`, `assist`, `oversee`: `{ canRun, draft, survey: { open, closesAt, answered, students } or null }`, `draft` being a class its students do not see yet; null for a student. The means come with the attainment record | — |
| `getMySurvey(offeringId)` (DAL) | — | `learn`, while it is open: `{ closesAt, answeredAt, cos }`; else null | — |
| `openSurvey` | `{ offeringId, closesOn }` | whoever teaches or runs the class, not an assistant; CONFLICT "This class has no course outcomes yet.", "The survey was already opened.", "Open the class to its students first.", "Only credit courses have attainment."; VALIDATION "Choose a day 1 to 60 days ahead." | `survey.opened`; `notify` its students `survey.opened`; the job `attainment` once more after `closesAt` (`queueAttainmentAfter`) |
| `changeSurveyDay` | `{ offeringId, closesOn }` | the same people, while it is open; CONFLICT "This survey is closed." | `survey.day_changed`; the job again |
| `closeSurvey` | `{ offeringId }` | the same | `survey.closed`; `queueAttainment` |
| `answerSurvey` | `{ offeringId, rating_<coId> }`, one 0–3 for each CO | `learn` only; VALIDATION "Choose one." at each that is missing; CLOSED "This survey closed on 30 Dec 2026."; CONFLICT "You have already answered." (duplicate key) | none (an answer is not a mark); no recompute until it closes |

The job has no name of its own: after the day the survey closes on, the class's attainment is worked out once more. Where the day was changed, or someone closed it before, that finds what is there and changes nothing.

### 8.6 People in rows, the people file, slips and the APAAR id (M19's actions, `app/(app)/people/actions.ts`)

- `importMembers` `{ file }`, at most 5,000 rows, `members.manage` over the whole workspace. `parseMembersCsv` (`lib/domain/csv.ts`) reads the rows; `matchPeople` (`lib/domain/people-file.ts`, pure) says who each one is, by e-mail or by roll number, and what changes; the wrong rows of both come back together (`csvRejected`). One transaction: `makeMembers` for who is new, the changed details, one audit `member.details` for each person changed with what was there before, and one `member.import` { added, changed, already }. Someone a test's link had let in becomes a member. A batch on the row of someone who is no student is refused, as whoever has one sits in its classes. Invitations go only to who has an e-mail, and a list that is refused uses up nothing of the day's. Where everyone without an e-mail is of one batch the answer opens it (`next`), where their slips are printed. 2,400 rows take 0.3 s on the laptop, so it stays in the request.
- `addStudents` `{ intakeId, section?, rows }` (a batch that studies now) and `addStaff` `{ roleId, departmentId, rows }` (a department, or `none` said), 200 rows at most, `members.manage` over the whole workspace: people written on the page, by the same rules as the file and in one transaction, with what is wrong said at its box. Adding renames, moves and renumbers nobody and gives nobody here another role: someone who is here with other details, another role or a name that shares no word with the one written is named; what was missing of them is filled in. One audit `member.add` a person. A Dean's or a Head of department's role is given in **Edit roles**, where its part is chosen. `countSections` `{ intakeId }` says how many students each section has.
- `printSlips` `{ intakeId, section? }`, `members.reset` over the whole workspace: the next 200 by roll number who have an ID and no PIN (`waitingForSlips`, `lib/data/student-ids.ts`), each with a first PIN, and the sheet (M19 J10). Refused when nobody waits, and when someone else printed them a moment before. Audit `member.pins` with the IDs on the sheet, never a PIN.
- `changeMemberDetails` (M19) accepts `apaarId?` (§10.6). The batch says the programme, and without a batch the programme stays; a section is one of that batch. A number that is someone else's is refused beside its field, by name. Only what differs is written, with one `member.details`, before and after, the APAAR id masked in both.
- `changeMemberRoles` with another last day seats a student again: their classes follow whether they are here. `removeMember` drops what someone had by their section without its source, so that coming back seats them again (§10.8).

### 8.7 Exports — `lib/data/exports.ts`, `app/(app)/exports/actions.ts`, `worker/jobs/exports.ts`

`EXPORTS` (`lib/schemas/exports.ts`) and who may ask (scope as the screen). A file **of a class** is of one class, or of a batch's classes with credits in one term, drafts left out; it holds the students who are in them now, by roll number. A file **of a batch** has the programme of the batch, and every term where none is chosen.

| Kind | Rows | Of | Module · permission |
|---|---|---|---|
| `outcomes` | programme, kind, code, name, statement | programme | `outcomes` · `outcomes.manage`, `reports.view`, `structure.manage` |
| `coMap` | programme, course code, course, course outcome, what it says, programme outcome, level | programme | as above |
| `attainmentProgramme` | programme, batch, term, outcome, its name, direct, indirect, overall, direct only | batch | `outcomes` · `outcomes.manage`, `reports.view` |
| `attainmentCourses` | programme, batch, term, course, classes, outcome, direct, indirect, overall, direct only | batch | as above |
| `attainmentCos` | class, course outcome, what it says, students assessed, reached the target, %, level of the tests, level of the exam, direct, survey answers, indirect | class | as above, or `teach`/`assist` on the class |
| `internalMarks` | roll no., name, APAAR*, course, term, section, kind of teaching, internal marks, out of, internal %, complete, locked | class | `evaluation` · `evaluation.manage`, `evaluation.view`, or `teach`/`assist` on the class |
| `markParts` | roll no., name, course, term, section, kind of teaching, part, marks, out of | class | as above |
| `attendance` | roll no., name, APAAR*, course, term, section, classes held, attended, %, below the minimum | class | `structure` · `evaluation.view`, `reports.view`, `courses.view`, or `teach`/`assist` on the class |
| `gradeSheets` | roll no., name, APAAR*, programme, batch, term, course, credits, marks %, grade, grade point, SGPA, published on; published sheets alone | batch and term | `evaluation` · `evaluation.manage`, `evaluation.view` |
| `examExchange` | `EXAM_CSV_COLUMNS` (`lib/schemas/exams.ts`) | batch and term | `evaluation` · `evaluation.manage`; CSV only |

\* Only when whoever asks holds `members.manage` unscoped.

| Name | Input | Output · errors | Audit · jobs |
|---|---|---|---|
| `requestExport` (action) | `{ kind, format, programId?, intakeId?, termId?, offeringId? }` | `{ exportId }` · FORBIDDEN, also for what is not there; RATE_LIMITED (`export`, 20 an hour per person) | `export.requested` (kind, format, the ids, whether the national ids are in it; no data); job `makeExport` `export-<exportId>`, 3 tries 10 s apart |
| `listMyExports({ kind?, intakeId?, termId? })` (DAL) | — | the last 5; one still in the making after ten minutes counts as failed, so it can be asked for again | — |
| `offeredExports(kinds, of)` (DAL) | a screen's kinds; its programme, batch or class | those of them the viewer may ask for there, by the same rule as `requestExport`; the window offers no others, and without any there is no button | — |
| job `makeExport` | `{ workspaceId, exportId }` | builds the file in a temp dir from the records as they are; `uploadFromFile`; `ready`. What keeps it from being made is said in the window and told: "Too many rows: one file holds up to 1,00,000. Choose one term, or one class.", "There is nothing to put in this file yet.", "No grade sheet of this batch is published yet. Publish them first." and the like | notice `export.finished` to whoever asked, for a file and for a failure; for `examExchange`, in the transaction that makes it ready: `SyncRun` `exam_push_csv`, `lastPushedAt`, audit `ce.exported` |
| `clearExports`, in the daily `uploadSweep` | — | a file goes 7 days after it was asked for, its object first, then its record | — |
| `/api/files/[...key]` purpose `export` | — | 302 to a presigned GET, as an attachment, when the viewer asked for it, it is `ready`, and they still hold the kind's right (and `members.manage` where the national ids are in it); else 404 | — |

The right is checked when a file is asked for and at each download. The job does not check it: it runs seconds after the first, and nothing it makes is seen without the second.

Modules of the jobs (02 §11): `makeExport` runs where any of `structure`, `evaluation` and `outcomes` is on; the clearing is under `core`, so files are deleted even after a module is turned off. Upload purpose `export` (03 §4.4): nobody uploads; CSV or XLSX; 50 MB.

Removed: `/api/exports/internal-marks` and its row in 03 §4.3. New notification kinds (03 §4.6): `survey.opened` (a class's learners; `/courses/<id>`), `export.finished` (whoever asked; the screen they asked on).

## 9. Integrations

No new vendor. Three installed libraries, read in `node_modules/`:

- `write-excel-file` 4.1.1 (`node_modules/write-excel-file/package.json:3`): `writeXlsxFile(sheets: Sheet[], options?)` returns `{ toBuffer, toStream, toFile }` (`node/index.d.ts`, multiple-sheet overload; `node/ReturnType.d.ts`). One sheet per file with `stickyRowsCount: 1` and `columns: [{ width }]`, as `worker/jobs/test-files.ts:590-608`. Cells are strings or numbers, never formulas. Used only in the worker, so it is not behind an adapter (it calls no outside system).
- `papaparse`: `Papa.unparse` with `escapeFormulae: true` for CSV out, as `lib/domain/csv.ts`; `Papa.parse` with an explicit `delimiter` for the files people bring. The library's auto-detection is not used.
- `read-excel-file`: an Excel file someone brings is read in their own browser and sent as CSV (`components/file-drop.tsx`), so the server reads one format.
- Storage: `uploadFromFile`, `presignDownload`, `deleteObjects` in `lib/integrations/storage.ts:58,74,103` (unchanged).

## 10. Rules and calculations

Pure functions in `lib/domain/`, each with the vectors below in its `*.test.ts`. Rounding with `roundHalfUp` (`lib/domain/round.ts`); nothing is rounded before the end of a calculation unless said.

### 10.1 Marking policy — `lib/domain/{marking,evaluation,grades}.ts`

- `policyFor(policies, { startYear, programId, courseId })`: of those that cover the class, one that names its course before one that names its programme before one for all, and then the one that begins last; null: none covers it. `sameClasses(a, b)`: two that nobody could choose between, which is refused.
- `MarkingRules` (Zod, `lib/schemas/marking.ts`): §5.7's rules, each mistake at its own box. `KeptRules` is the same without them, as a class made before M24 may have a part of 0 marks.
- `partMarks(max, results, best)`: the mean of the percentages × max, of the student's `best` ones where the part says so.
- `attendancePoints(pct, bands)`: the first band (highest `minPct` first) that `pct` reaches, else 0; a part without a class held stays open.
- `computeInternalMarks({ credits, rules, counted: { part, counted, maxMarks }[], attendance: { attended, held }, entered: Record<component, Record<key, number>>, reviewed: Record<key, number> })` → `{ parts, attendancePct, components, complete, internalPct }`; `internalPct = roundHalfUp(100 × total ÷ max, 2)` when complete.
- `coursePercentage(credits, marks, rounding)`: credit-weighted mean; `up` = `ceilTo(x, 0)`, `nearest` = `roundHalfUp(x, 0)`, `none` = `roundHalfUp(x, 2)`.
- `internalMaxima`, `externalMaxima` and `paperMaxima` (`lib/domain/grades.ts`): what the parts add up to, what the exam counts for, and what its paper is out of. A mark on another paper is brought to what it counts: 71 of 100 is 42.6 of 60.
- `gradeSheetRow(course)`: the course on a sheet. Below a least mark the grade is the scale's last, with the reason (`below`). The internal and the exam's marks are compared at two decimals, as they are shown, and both together after the rounding. A kind without an exam waits for no mark of one, and neither does a course whose least internal marks someone did not reach (`barred`).

Vectors:

| # | Input | Expected |
|---|---|---|
| E1 | Default policy, credits 3-0-0; results toward `internal`: 8/10 and 30/50 | internal = 40 × (0.8 + 0.6) ÷ 2 = 28; internal % = 70; with external 45/60 the theory mark is 73; course % 73 (nearest); grade A, 8 points (default scale) |
| E2 | Converted old default, 3-0-0; midTerm1 24/30; midTerm2 18/30; assignment 8/10 and 10/10; attendance 34 of 40 | 15 × 0.8 = 12; 15 × 0.6 = 9; 5 × 0.9 = 4.5; 85 % → 4; total 29.5 of 40; internal % 73.75. The old `computeInternalMarks` gives the same |
| E3 | Converted old default, attendance 30 of 40 (75 %) and 29 of 40 (72.5 %) | 2 marks; 0 marks |
| E4 | Credits 3-0-0, theory mark 74.2 | up 75; nearest 74; none 74.2 |
| E5 | Credits 3-1-0, theory 72.5, practical 81 | (3 × 72.5 + 81) ÷ 4 = 74.625 → up 75, nearest 75, none 74.63 |
| E6 | Default policy 0-1-0; `lab` not entered | practice null; complete false; internal % null |
| E7 | Theory parts 35 + external 60 | issue on `theory.externalMax`: "The theory parts and the exam add up to 95; they must add up to 100." |
| E8 | Attendance part max 5 with a band giving 6 | issue: "At most 5, the marks of this part." |
| E10 | A rule book of 40 + 60, 35 % in the exam and 40 % in all, marks not rounded | 32 + 5 + 20: 57 % and still U, as 20 of 60 is under 21; 39.5 % fails and 69.5 % stays a B+ |
| E11 | One with attendance in theory and laboratory (96 → 5 … 75 → 1), 40 % in the exam, `nearest` | 36 classes of 48 give a mark, 35 none, and the course fails by it at 39 % |
| E12 | One whose laboratories have no exam and pass at 50 % | 49.5 of 100 is F though D starts at 40; the sheet is whole without an exam mark |
| E13 | One of 50 + 50 with the best two of three tests, papers of 100, and 40 % internal to sit the exam | 18, 21, 20 of 25 count 20.5; 19.5 of 50 internal: the last grade, and no exam mark is asked for |
| E14 | One whose percentages always go up | 39.33 passes as 40; 34.5 % in the exam does not go up to 35 |

### 10.2 Attendance — `lib/domain/attendance.ts`

`shortOfAttendance(attended, held, minPct)` unchanged (`:42-44`, the minimum itself is enough); with `minPct` null it is false. Vectors: (29, 40, 75) → true; (30, 40, 75) → false; (0, 0, 75) → false; (10, 40, null) → false.

### 10.3 Attainment — `lib/domain/attainment.ts`

- `coIndirect(ratings[])`: mean, 2 dp; null without answers. `surveyMeans(answers[])` (`lib/domain/surveys.ts`): that for each CO, and nothing from fewer than 5 answers (`SURVEY_LIMITS.leastAnswers`). A survey counts once it is over; one with fewer answers leaves the marks alone, with a warning that says why.
- A CO's direct value: `(internalPct × the level of the tests + (100 − internalPct) × the level of the exam) ÷ 100`, rounded once to 2 dp; the level of the tests alone while there are no exam marks. The two weights before it gave the same for every share in steps of 5 and every two levels (336 of 336).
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

### 10.5 Setting up — `lib/domain/setup.ts`, and what rows fill in — `lib/domain/rows.ts`

- `intakeName(programme, startYear, semesters)`: years = ⌈semesters ÷ 2⌉. (BTCSE, 2026, 8) → "BTCSE 2026–30"; (MBA, 2025, 3) → "MBA 2025–27"; (BTCSE, 2099, 8) → "BTCSE 2099–03".
- `sectionNames(count)`: 3 → A, B, C; 20 → A to T; 1 → none, as the whole batch needs no name.
- `academicYearOf(day)`: the year turns in June (§19 Q10). 2026-07-15 → "2026-27"; 2027-01-05 → "2026-27"; 2026-06-01 → "2026-27"; 2026-05-31 → "2025-26"; 2099-07-01 → "2099-00".
- `semesterAt(startYear, first day of the term)`: June to November begins an odd semester, December to May an even one. A batch of 2026: 2026-07-15 → 1; 2027-01-05 → 2; 2027-06-01 → 3; a batch of 2027 on 2026-07-15 → below 1, not started.
- `startYears(day, semesters)`: the years whose students are here. 30 Dec 2026, 8 semesters → 2026 (1st year), 2025, 2024, 2023; 5 Jan 2027, 4 semesters → 2027 (to come), 2026, 2025.
- `termName(first day, after)`: 2026-07-15 → "Odd semester 2026"; 2026-12-30 → "Even semester 2027"; the one after 2026-07-15 → "Even semester 2027".
- `termCode(name, first day, taken)`: "Odd semester 2026" → 2026-ODD; "Monsoon" → MONSOON; a name in another script → its month, 2026-07; one another term has gets a number, 2026-ODD-2.
- `termStatus(term, now)`: last day inclusive, in India. (2026-07-15, 2026-12-10, on 2026-12-16) → closed; on 2026-12-10 → current; (2027-01-05, 2027-05-20, on 2026-12-16) → upcoming.
- `termNow(terms, now, ahead)`: the one running, the latest to start when two overlap; between two, the one that ended last, or with `ahead` the one to come; before the first, the first to come.
- `setupDone(state)`: which of the steps are done; people once a student has a batch. `addedWords`: "1,200 batches added, 3 here already."
- `linesOf(text)`: a list as a spreadsheet copies it, a record a line and its values between tabs; a missing value and an empty line keep their place, but for lines at the end; a cell with line breaks in it is one value, and a comma in a name is left alone.
- `readLine(line, boxes)`: what a pasted line puts into a row's boxes: an option by its name or a part of it, a day as one is written, and a name that is none of them as it stands, for its row to say so. An empty cell empties its box, but for one that follows the row above or another box.
- `valuesOf(rows, boxes)`, `filledIn(row, above, typed, boxes)`, `repeatsOf(rows, shown, boxes)`: what every row shows (what was typed, what it took over from the row above when it was begun, what follows from another box); a row with something new in it, which lets go of its number when it is emptied; and the boxes that hold what a row above holds.
- `readDate(text)`: `YYYY-MM-DD`, `DD-MM-YYYY`, `DD/MM/YYYY`. Vectors: "15-07-2026", "2026-07-15" → 2026-07-15; "5/1/2027" → 2027-01-05; "31-02-2026", "15-07-26" → none.
- `lettersOf(name, most)`: "Computer Science and Engineering" → CSE; "B.Tech. Computer Science and Engineering" → BTCSE; "MBA Finance" → MBAF; "Mathematics" → MAT; a name in another script → none.
- `nextInLine(code)`: 26CSE009 → 26CSE010; 2026-A-07 → 2026-A-08; "RAVI" → none.

### 10.6 APAAR — `ApaarId` in `lib/schemas/workspace.ts`, `maskApaar` in `lib/domain/student-id.ts`

`ApaarId`: strips spaces and hyphens; exactly 12 digits, else error "An APAAR id has 12 digits." In a file, a number the spreadsheet has shortened ("1.23457E+11") is refused as that: its digits are gone. No check digit is applied: none is published (§19 Q8). `maskApaar(id)` → "•••• •••• " + last 4. Vectors: "1234 5678 9012" and "1234-5678-9012" → "123456789012"; "12345678901" → error; "ABCD12345678" → error; mask "123456789012" → "•••• •••• 9012".

### 10.7 Export rows — `lib/domain/exports.ts`

Row builders per kind, pure, numbers as numbers (marks 2 dp, percentages 2 dp), booleans as "yes"/"no", empty for unknown. Vectors: attendance row (held 40, attended 29, minimum 75) → 72.5, "yes"; attended 30 → "no"; no minimum, or no class held → empty. Marks 31.005 → 31.01. `exportName(kind, labels, format)`: ("internalMarks", ["BTCSE 2026–30", "2026-ODD"], "xlsx") → "Internal marks - BTCSE 2026-30 - 2026-ODD.xlsx" (dash for the en dash, `sanitizeFileName`).

### 10.8 A term's classes — `lib/domain/classes.ts`

- `classTitle(course, term, batch, section)`: (CSE2101 "Data Structures", 2026-ODD, "BTCSE 2026–30", A) → "CSE2101 · Data Structures · 2026-ODD · BTCSE 2026–30 A"; without a section the batch's name ends it.
- `classesToMake(sections, courses, there)`: a class for each section and course; one for the whole batch where it has no sections or its students choose the course; never one that is there. Sections A and B with DS and OS → 4; no sections, DS → 1, whole batch; A and B with an elective → 1, whole batch; A, B and C where B has DS → A and C; A and B where DS has one class for the whole batch → none.
- `toJoin(place, classes, seats)`: the classes of someone's batch and section, and those of the whole batch, but not an elective, nor one they were dropped from, nor a second class of a course they take that term. Section A of 2026, with DS A, DS B, OS for the whole batch and an elective → DS A and OS; in no section → OS; already in 2025's DS → OS alone; a course with a class for A and one for the whole batch → A's. Someone who was removed from the university and is here again joins their section's classes again: what they had by their section lost its source with them, and counts for nothing here, while a class a person dropped them from stays dropped.
- `toLeave(place, classes, seats)`: the classes their section put them in and no longer does. From A to B → DS A; to the batch of 2025, or to none → DS A and OS; one a person put them in → never.

## 11. Security, privacy and abuse

- **Scope at the data.** Every list and export filters by `scopeFilter(viewer, permission)` inside the query (03 §5.2); a record outside scope is `notFound()`. A Head of department's export of another department's batch is FORBIDDEN, and its download 404s.
- **Marks are sacred.** The policy, its copies and every mark are changed only by people; every change is audited (§8); locked classes are refused (LOCKED); the migration proves equality before it writes (§13). No AI touches policy, marks, survey values or attainment (03 §5.11).
- **Survey answers.** Staff see how many answered while it is open, and the per-CO means only once it is over and only from 5 answers: a smaller class would expose a person's answer, and so would means that change with each new answer. An answer stays in when its student leaves the class, as the difference would tell it. Never one person's ratings, nor who answered. The student is told so on the first step. Answers are stored with the student's id only to allow one answer each; exports carry counts and means only. One answer per survey (unique index).
- **APAAR id.** A national id: shown in full only to `members.manage` and to the student; masked for `members.view`; in exports only for unscoped `members.manage`; masked in the audit log; never sent to AI; never in logs (03 §5.6). It is personal data under the DPDP Rules, whose duties begin 13 May 2027 (`payments-tax-and-law-india.md` §6); M26 (LCH-04) covers notice, export and erasure; erasing a membership erases the id.
- **Exports.** Hold personal data: requester-only download (`/api/files` rechecks the permission each time); presigned GET 600 s (03 §5.4); deleted after 7 days; each request audited (`export.requested`). Formula injection: CSV through `escapeFormulae`; Excel cells are values only. A CSV begins with the mark that says it is UTF-8, so that a spreadsheet shows a name in Odia as it is; the exam section's does not, as it is read by another program. Rate limit `export` 20 an hour per person (new row in 03 §5.3).
- **Rows of boxes.** Staff-only, 200 rows a save at most, every box checked before anything is written; codes in capitals; names trimmed and limited as in their own windows. What a dropdown offered is looked up again within the viewer's part.
- **Abuse.** A teacher cannot open a survey for a class they do not teach (record check); a student cannot answer for another (id from the session); a scoped person cannot widen scope by editing an id in a form (scope in the query).

## 12. Performance and cost

- **Query budgets.** Structure lists: one `find` (10) and one `countDocuments`, each on a `workspaceId`-led index. Programme page: one `findOne` plus the tab's list. Setup state: the structure's counts, cached under its tag, and five small live reads (the latest term, students, students in no batch, whether anybody teaches, classes); on Home and People only two that stop at the first record found, a student with a batch and a class. Classes (measured on the laptop with 500 batches and 40,000 students): the plan of a term and its teachers go to the browser with the page, 62 ms and 79 kB; the plan counts the batches' students only while something is left to make. Survey card for a student: one `findOne` on `surveys {workspaceId, offeringId}` and one `exists` on `surveyResponses {workspaceId, surveyId, studentId}`. Attainment job: one aggregation over a class's answers (≤ `MAX_ENROLLMENTS`, 1,000).
- **In the worker.** Exports, the exam file, survey closing, attainment and internal marks. A request never builds a file.
- **Excel memory.** `write-excel-file` builds the workbook in memory. Measured on the laptop at the cap, 100,000 rows of 14 columns, the records themselves not read: Excel 588 MB at its peak, 1.9 s, a file of 5 MB; CSV 378 MB, 0.3 s, 14 MB. Under 1 GB, so the cap stays. A batch of 600 students with 7 courses has at most 12,600 rows of internal marks in a term.
- **Load.** The student course Overview gains two indexed reads. T13 reruns `tests/load/pages.js` at 300 requests a second, p95 under 800 ms (02 §15.2).
- **Cost.** No new service. Survey answers: about 200 bytes each; 30,000 students × 6 classes = 180,000 a term ≈ 36 MB. Exports: say 100 files a day × 5 MB kept 7 days = 3.5 GB × $0.015 a GB-month (02 §15.1) ≈ $0.05 a month. Both are rounding errors against the database line of $189 a month at 100,000 learners (`video-live-and-hosting-cost.md` §6). Cost per learner stays $0.020 at 100,000.

## 13. Moving what exists

Every deploy runs `scripts/sync-indexes.ts` before the new release is switched on (`infra/deploy.sh`), while the release before still serves. That script first calls `scripts/migrate-m24.ts`; a failure there stops the deploy, with the site as it was. Each part writes the new names beside the old ones and removes the old names of the part before, so the release before can come back. No dump is taken: the live data is a demonstration (the owner, 29 Dec 2026).

1. **Part 1** went with the deploy of 31 Dec 2026 (`dcd9164`): batches became intakes under the same ids, each named after its programme and its years; roll numbers and employee ids were put in capitals; an enrolment says whether it came with the student's section; the minimum attendance in effect became the workspace's own (`attendanceRule`).
2. **Part 2** went with the deploy of the same day (`5bc22f0`), without a warning. The old names of Part 1 went (`batchId`, `terms.status`, the collection `batches`). In each workspace that kept marks, or had saved one of the two settings, `evaluation` and `grading` became one policy, "Marking rules", for every batch, programme and course, without least marks; every class with credits got its own copy (`policy`), as "Earlier marking rules", version 0, where it differed. Before anything was written, each of these classes was marked twice from the same tests, live classes, typed marks and exam marks, by that release's arithmetic and by this one's; one difference would have stopped the deploy.
3. **Part 3, the old names of Part 2 go** (T10, `dropOldNames`): `offerings.evaluation` and the two settings. A class without a `policy`, made by the release before Part 2 in its last moments, keeps the old name, and the log says how many: whoever runs the exam section gives it a policy.
4. **Part 3, outcomes** (T10, `moveOutcomes`). `outcomeTitles` → `outcomes`, for each programme that has none yet: every old code that has a title or that a course links to (one the programme lists, or one taught to its batches), and those between them, so that codes stay without a gap; name = the title, or the code where there is none; the statement is empty. A title of more than 80 characters becomes the statement, under the code. No code changes, so no link of a course does, and a programme that used PO12 keeps it (§3 Out). No attainment is touched: a record of the release before reads as the marks alone, with the same values.
5. **Part 3, one share in place of two weights** (T13, `moveShares`). `internalPct` = 100 × `cieWeight`, written beside the two old names in the settings of a workspace that had saved them and in every attainment record's `config`. No level is worked out again. The release before still finds its own two names in both; it finds none in what this one has written meanwhile, which on a demonstration's data is accepted.
6. **Each deploy after it** does the same for a programme the release before made in the last moments. What a programme has made of its outcomes since stays.

No redirects from `/admin/*`: those pages served only the staff of workspaces made since M19.

## 14. Tasks

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| **Part 1** | **Set up a university and a term** (UNI-01, UNI-05, UNI-06, UNI-10) | | | |
| T0 | The documents | `docs/01-PRODUCT.md`, this file | what the owner approved is written down | M24(docs) |
| T1 | The intake model `Batch` → `Intake`, and what exists moved | `lib/models/batch.ts` → `intake.ts`; every `batchId` that means the intake (models, schemas, jobs, DAL, actions, worker, tests); `scripts/migrate-m24.ts`, called by `scripts/sync-indexes.ts` | `batchId` is left only where it means a run (`scope.batchIds`, `can(…, { batchId })`, `givenTo.batchIds`); an old-shape workspace moves over, twice without harm | M24(rename) |
| T2 | Structure, several records at once | `lib/domain/setup.ts` (+ test), `lib/schemas/structure.ts`, `lib/data/structure.ts`, `app/(app)/structure/actions.ts`, `lib/models/{curriculum-entry,term}.ts` | §10.5; each save is all or nothing, names everything that is wrong and is audited; two-department tests pass. Built with pasted lines; T5 put rows of boxes in their place (D39) | M24(setup) |
| T3 | People: the file, APAAR, slips by section, the minimum attendance | `lib/domain/{csv,people-file,student-id,attendance}.ts`, `app/(app)/people/actions.ts`, `lib/data/{people,members,student-ids,classroom,users}.ts`, `lib/schemas/{workspace,settings}.ts` | §10.2 and §10.6; the file updates who is here; duplicates refused; the audit masked; flags follow the setting | M24(people) |
| T4 | The term's classes, their teachers, opening, closing and taking away, and who comes later | `lib/domain/{classes,setup}.ts` (+ tests), `lib/data/{classes,offerings}.ts`, `worker/jobs/classes.ts`, `app/(app)/classes/actions.ts` (moved from `app/(app)/admin/offerings/`), `app/(app)/people/actions.ts`, `lib/queue.ts`, `lib/schemas/{jobs,structure,store}.ts`, `scripts/migrate-m24.ts` | §10.8; a job stopped halfway and run again seats nobody twice; a late student, a change of section, a class that keeps its student | M24(classes) |
| T5 | Mock-ups for the owner, then S1 to S6, S12, S18, S19 | `app/(app)/structure/**`, `app/(app)/classes/**`, `app/(app)/people/**`, Settings, Home, `components/{rows-input,file-drop,class-run,setup-line}.tsx`; the actions and schemas of T2 to T4 from lines to rows; `app/(app)/admin/{page.tsx,departments,programs,terms,offerings}` deleted | built as drawn (approved 30 Dec 2026, D39); UX check passes; journeys J1 and J8 | M24(ui-setup) |
| **Part 2** | **Marks by its own rules** (UNI-02, UNI-09) | | | |
| T6 | Marking policies and their arithmetic | `lib/models/marking-policy.ts`, `lib/domain/{marking,evaluation,grades}.ts` (+ tests), `lib/schemas/marking.ts`, `lib/data/marking-policies.ts`, `app/(app)/settings/marking-policy/actions.ts` | §10.1 with the five rule books as vectors; two policies in one term | M24(marks), with the first half of T8: the arithmetic and what is marked by it are one change |
| T7 | What exists moves over | `scripts/migrate-m24.ts` and its test, `lib/domain/old-marking.ts` (+ test), `lib/schemas/old-marking.ts` (gone again with T10) | every mark and grade equal; one that differs stops it, with nothing written | M24(migrate) |
| T8 | Marks, locks, the exam section and grade sheets on the policy; a Dean and a Head of department see their part; a policy given to classes that are there | `lib/data/{internal-marks,marks,locks,exams,grade-sheets,projects,classes,marking-policies}.ts`, `worker/jobs/classes.ts`, marks, assessments, projects and exams actions, `lib/format.ts` | integration tests of §15; `PART_LABEL`, `CRITERION_LABEL`, `RUBRICS` gone | M24(marks) |
| T9 | Mock-ups for the owner, then S7 to S10 and S13 | the policy editor, the Marks tab, `app/(app)/exams/**`; `app/(app)/admin/exams` deleted | built as drawn; UX check passes; journeys J2, J3 and J6 | M24(ui-marks) |
| **Part 3** | **Outcomes, the survey, files** (UNI-03, UNI-04, UNI-07) | | | |
| T10 | Outcomes of each programme, and attainment | `lib/schemas/outcomes.ts`, `lib/domain/{outcomes,attainment}.ts`, `lib/data/{structure,courses,attainment,attainment-views}.ts`, catalogue actions, `worker/jobs/mail.ts` | A1 to A7; `OUTCOME_CODES` and `DEFAULT_OUTCOME_TITLES` gone | M24(outcomes) |
| T11 | The survey at the end of a course | `lib/data/surveys.ts`, outcomes actions, the closing job | open, answer, close by hand and by date, attainment | M24(survey) |
| T12 | Files | `lib/domain/exports.ts`, `lib/data/exports.ts`, `app/(app)/exports/actions.ts`, `worker/jobs/exports.ts`, `app/api/files/[...key]/route.ts`; `app/api/exports/internal-marks/` deleted | every kind makes CSV and Excel; memory measured (§12); the sweep deletes | M24(exports) |
| T13 | Mock-ups for the owner, then S5b, S11, S14 to S17; the whole journey and the load | outcomes, survey, attainment and export screens; `tests/e2e/university.spec.ts`; `tests/load` | built as drawn; §15 green; a college of 2,400 students made by the real job; the load bar met on the laptop | M24(ui-outcomes), M24(e2e) |

**T1.** The rename is one commit with no other change of behaviour, following M23 §19 Q7 (`Intake`, collection `intakes`, `intakeId`). The screen word stays "Batch" in a University workspace (01 §6.4).

**T6, T8.** The student app reads `/api/mobile/v1/courses/<id>/marks`. Its fields stay (`components`, `parts[].label`, `max`, `marks`, `assessments`, `attendance`, `internalPct`, `complete`, `trend`, `points`); `parts[].key` becomes free text; `parts` holds theory's, and `rubrics` those of practical and project (§19 Q21). The change is recorded for the app's team in `PROGRESS.md`.

**T7.** The comparison is the guard of law 7: where one mark or grade would change nothing is moved, the deploy stops, and the log names the class.

**T10.** The 11 statements of §10.4 were compared word for word with a college's copy of NBA's list; NBA's own site refuses our requests, so they are shown to each university as a start it can edit. The mobile outcomes route keeps its shape; `outcome` is any code.

**T11.** The delayed closing job follows 03 §4.5: its id contains `closesAt`, so a changed date is a new job and the old one finds nothing to do.

**T12.** The rule for `test-file` in `app/api/files/[...key]/route.ts` is the model for `export`. The exam page's step "Send them" makes its file this way from now on, plainly; the window of the other files is drawn and built in T13.

**Every part.** The registries of 03 (§3.6, §4.4 to §4.8, §5.3, §6.4) and 02 §11 change in the commit that changes the code. Each new function of `lib/data` gets a case in the isolation suite. Each screen uses the side panel, `FormDialog`, `DataTable`, `Checklist` and `Section` that exist (law 4).

## 15. Tests

**Unit (Vitest):** §10's vectors E1–E14, attendance, A1–A7, `nextCode`, `removable`, setup functions, APAAR, export rows and file names; `lib/schemas/marking.test.ts`: what a new university starts from is right, E7 and E8 fail with their messages at their box; `lib/schemas/settings.test.ts`: `directPct` steps of 5; `lib/schemas/outcomes.test.ts`: `OUTCOME_CODE` accepts PO1, PO15, PSO5 and refuses PO0, PO16, PSO6.

**Integration (`tests/integration/`), each with the access cases of 03 §7.3:**

- `structure-setup.test.ts`: each step's rows are added, and saved twice add nothing twice; a wrong box saves nothing, and every one is named; the names, codes and semesters that are worked out; one course and one basket changed at a time; a department-scoped `structure.manage` holder reads and changes their own programmes, finds none of another department's (404; a wrong box in a row) and gets FORBIDDEN on schools, departments and terms; a school-scoped one keeps its departments; one audit entry a save, `structure.added`.
- `classes.test.ts`: what a term would get, by semester; one class a section, one for the whole batch, an elective without students; a class made by hand meanwhile, two workers at once, a run stopped halfway, a class too full, one run a term at a time, a queue that refuses; a Head of department makes, staffs and opens only their department's, a Dean reads; a term of the same days, a term that is over; a late student, a change of section, a class that keeps its student, one dropped, one added by hand, one suspended and back, one removed and back; the teachers chosen for several classes, with someone who no longer teaches; opening, closing and taking away. From Part 2 (T6): refused while no policy covers a batch, allowed without `evaluation`.
- `marking-policies.test.ts`: saved by `evaluation.manage` over the whole university alone, audited in one transaction, refused at the box that is wrong; a new class copies the one for its batch, programme or course, two of them in one term; no class while none counts for its batch.
- `internal-marks.test.ts`, `exams.test.ts`: a typed mark above its part's marks fails at its box; locked → LOCKED; `countsToward` must be a part of the class; a paper of 100, a class without an exam, whoever is below the least internal marks, marks a second file replaces, a class without a policy.
- `outcomes.test.ts`: add up to 15 POs and 5 PSOs, remove only the last; course map columns are the union of codes; attainment ignores missing codes with a warning; a Dean and a Head of department read those of their part and change none; Reports holds the tabs somebody may open; AI suggestion and plan e-mail read programme outcomes.
- `attainment.test.ts`: the worked example from real attempts and exam marks; a course without an exam; a class shows the outcomes of its own programme and names its map's links to others; a record of the release before reads with the same values; in the report, what each course supports.
- `survey.test.ts`: only whoever teaches or runs the class opens; only its students answer, once; CLOSED after the date; nothing said while it is open, nor from fewer than 5 answers, and why; a changed day; the job after it; the means through the map to the programme.
- `exports.test.ts`: each kind with each format, the same cells in both; the right checked at the request and again by `/api/files`; a Dean's export of another school's batch is FORBIDDEN; the APAAR column only for unscoped `members.manage`; too many rows fails with the message; one that never came can be asked for again; each screen offers what the viewer may ask for and no more; the clearing deletes objects and records after 7 days. The exam file's `SyncRun`, `lastPushedAt` and `ce.exported` are in `exams.test.ts`.
- `people-file.test.ts`: people written in rows and in a file, students with and without an e-mail and teachers; rows change nobody who is here and name them, a file puts them right; nothing is saved while a row is wrong, and all are named; nobody is changed whom the person adding could not change by hand; a batch is a student's alone; a section's slips open the workspace and are printed once; the APAAR id typed with spaces, refused when it is someone else's, in full for an Admin and the student, masked for Support and in the audit; People by batch and section.
- `migrate-m24.test.ts`: §13, on a database the release before wrote, by the script a deploy runs; run twice.
- **Two workspaces:** for every new DAL function and the export route, a member of workspace A gets nothing of workspace B with the same codes (02 §7.7).

**End to end (`tests/e2e/`, Playwright):** `university.spec.ts`: J1 by hand, one next thing at a time, up to open classes with their teachers, and a slip that lets a student in; J2 a policy changed and given to a term's classes; J4 a programme that starts from NBA's list, one PSO added, renamed, linked to by a course and taken away. `marks.spec.ts`: a teacher's marks grid. `exams.spec.ts`: J3 lock, exam file, bring back, publish, sheet in the side panel, and J6 there. `catalog.spec.ts`: the map's boxes and keys. `outcomes.spec.ts`: J5 open a survey, five students answer, one of them with the keyboard, close it, and the hand-worked averages show in the class, in its programme's part and in the report; J6 a Head of department reads and cannot change; J7 the Dean downloads the report as Excel. J8 is in `people-file.test.ts`. `tests/e2e/ux.spec.ts` lists S1–S19's routes for the automated UX checks (04-UX §5.3).

**Load (k6):** `tests/load/pages.js` at 300 requests a second for 10 minutes, the students being those of a college of 2,400 with a survey open in every class (`scripts/seed-load.ts --college`, 03 §7.5): p95 < 800 ms, errors < 0.5 %.

## 16. Acceptance criteria

- **AC-M24-01** In a new University workspace, the J1 checklist takes a college from nothing to open classes with their students and teachers with no file, no paste and no page but the ones it opens; for the small college counted in §4 J1, in 31 typed boxes and 2 dropdowns (e2e J1).
- **AC-M24-02** Saving the same rows twice adds nothing twice and changes nothing; one wrong box saves nothing, and every wrong box is marked, with what to do under its row.
- **AC-M24-03** `git grep -nE "OUTCOME_CODES|DEFAULT_OUTCOME_TITLES|COURSE_TYPES|PART_LABEL|CRITERION_LABEL|Examination Policy"` finds nothing in `lib`, `app`, `components`, `worker`, `scripts`.
- **AC-M24-04** A new programme with `outcomes` on has PO1–PO11 with the §10.4 statements; one with "No outcomes" has none; a sixteenth PO and a sixth PSO are refused.
- **AC-M24-05** Vectors E1–E14 and A1–A7 pass (`npm run check`).
- **AC-M24-06** The move of a workspace in the old shape leaves every internal mark, internal %, exam mark, grade sheet and attainment value as it was, and internal marks and grades worked out anew come out the same (T7's test, and its rehearsal on a whole database); a doctored difference stops it, with nothing written.
- **AC-M24-07** A changed marking policy affects new classes only, until someone gives it to a term's classes; each class that takes it is in the activity log with both policies, and one that has tests, marks or exam marks the policy has no place for keeps its own and is named with the reason, as one that is locked keeps its own and is counted.
- **AC-M24-08** Locked marks cannot be entered or recomputed; unlocking needs a reason of 10 characters or more and writes `marks.unlocked`.
- **AC-M24-09** Reports › Attainment shows Direct, Indirect and Overall per outcome; Overall = 80 % × Direct + 20 % × Indirect by default and follows the setting; without answers it shows "Direct only".
- **AC-M24-10** A student answers a survey once; a second try is refused; staff never see one person's ratings, and means appear only from 5 answers.
- **AC-M24-11** With no minimum set, no "Below … attendance" flag appears; with 75 %, a student at 72.5 % is flagged and one at 75 % is not.
- **AC-M24-12** The APAAR id is stored as 12 digits, masked for Support, in full for an Admin and the student, masked in the audit log.
- **AC-M24-13** Every export kind downloads as CSV and as Excel (the exam file as CSV), made in the worker; `/api/exports/internal-marks` no longer exists; a file is deleted after 7 days.
- **AC-M24-14** A Dean sees only their school's batches, classes, marks and attainment, with no Edit, Lock or Publish button; a Head of department creates classes only in their department; both get 404 for others (integration).
- **AC-M24-15** Every M24 screen passes `tests/e2e/ux.spec.ts` at 1366×768 and 360×800: no standing field outside search and filters except the marks grid and the policy editor; no modal scrolls but a list in its own box (04-UX §6); the main button is on the first screen; nothing is chosen by a pill (UX-01, UX-05, UX-16, UX-21, UX-22, UX-30).
- **AC-M24-16** Every new DAL function has a two-workspace isolation case, and the suite passes.
- **AC-M24-17** `tests/load/pages.js` passes at 300 requests a second with p95 under 800 ms.
- **AC-M24-18** A student imported with a roll number and no e-mail signs in at the university's address with that roll number and the printed PIN; someone not imported is refused after the code.

## 17. Validation checklist

- [ ] As superadmin, create a University workspace with `evaluation` and `outcomes` on; as its owner, finish the eight steps of the checklist, typing some rows and pasting others from a spreadsheet; add a section's students on the page and 20 more from a file; make this term's classes, give them their teachers and open them.
- [ ] Add two departments with the same short code, and a term whose last day is before its first; read what is said under each row; confirm nothing was saved.
- [ ] On a 360×800 phone, add a section's students, find one by batch and section, and open Classes.
- [ ] Open the marking policy; change Theory to 30 internal and 70 exam; see the error until it adds to 100; save; create a new class and see 30/70 there and the old split in an older class; give the policy to the term's classes and see it there too.
- [ ] As a teacher, create a quiz counting toward Internal assessment, publish results, enter lab marks in the grid, and see the internal % on the Marks tab.
- [ ] Lock a class, try to enter marks (refused), unlock with a reason, find both in the activity log.
- [ ] Make the exam-section file, add external marks to it, bring it back, type those of one class on the page instead, work out and publish grade sheets; open one in the side panel and print it.
- [ ] Add PSO1 and PSO2 to a programme; on the Outcomes tab of a class of it, link a CO to each; remove PSO2; check what the programme's list says of the course that links to it.
- [ ] Open a survey; answer it as five students, one of them on a phone (one outcome per screen); as the teacher see "5 of N students answered" and no averages; close it, and see "Students say" beside the marks; see Direct, Indirect and Overall in Reports.
- [ ] Set the minimum attendance to 75 % and check the flags on People; clear it and check they go.
- [ ] Enter an APAAR id with spaces; see it masked as Support; export internal marks as Admin and see the column.
- [ ] Export attainment as Excel and attendance as CSV; open both in a spreadsheet; check no cell starts a formula.
- [ ] Sign in as a Dean and a Head of department of different departments; check what each sees and cannot change.
- [ ] **UX (04-UX):** on every M24 screen at 1366×768 and on a 360×800 phone: details are read-only with Edit (UX-01, UX-02); new and edit are modals that do not scroll (UX-04, UX-05); rows open side panels (UX-12); percentages have % beside a box, dates use a date picker, 2–4 choices are radio buttons, long lists are searchable dropdowns (UX-15); no pill is a control (UX-16); the main button is visible without scrolling (UX-21); after saving you stay where you were and see the value (UX-26).
- [ ] Nothing on any screen names the old customer.

## 18. Risks

| Risk | Mitigation |
|---|---|
| The migration changes a mark | Every class marked by the old arithmetic and by the new before anything is written (T7); one difference stops the deploy (§13) |
| The Batch → Intake rename breaks a query or an index | One commit of names only (T1); integration suite; `npm run db:indexes` in the release steps |
| The NBA wording in §10.4 differs from NBA's own file | Compared word for word with a college's copy (§14, T10), as NBA's own site refuses our requests; outcomes are editable per programme |
| The 80/20 rule describes the pre-2025 format | It is a setting; §19 Q5 |
| Excel export runs the worker out of memory | Row cap, measured in T12 (§12): one file at the cap takes 0.6 GB. Four at once, as many as the queue runs, would take 2.3 GB of the server's 4 |
| A scope mistake shows another department's marks | Scope in every query; two-department integration cases; isolation suite |
| Survey means reveal a person in a small class | Means hidden below 5 answers |
| "Batch" means two things on a University screen with M23's `batches` module on | §19 Q1 |
| The marks a new university starts from are used without a look | It has no policy until someone saves one, and no class with credits before that (with `evaluation` on) |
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
| Q13 | The rows and the people file pass through a Server Action (2 MB at most) | Yes: text is small and read once; files to storage stay presigned |
| Q14 | UNI-08, SWAYAM credits | Waits for a customer (Could) |
| Q15 | The grade scale: 36 boxes in one modal (M20 §7.11) | Moves into the policy's editor (T9) |
| Q16 | The live-class presence share stays at 75 % | Yes |
| Q17 | Does a people file of 5,000 rows run in a request? | Yes, without PINs, which are made with the slips of a section |
| Q18 | At most 15 POs and 5 PSOs a programme | Yes |
| Q19 | Courses are part of the set-up (UNI-01) | Yes, with their semesters |
| Q20 | Survey means from 5 answers; files kept 7 days; at most 100,000 rows a file | Yes; T12 replaces the last with the measured figure |
| Q21 | Does the student app read `rubrics` or fixed part keys from the marks route? | @dev, open: the app's code is not in this repository. The fields stay for one release (T8) |
| Q22 | The roll number as the ID a student signs in with | Yes |
| Q23 | A student without an e-mail who was removed and is added again: offer their old record by the roll number? | Open, for the owner. Until then they start anew: a college may give a number again, so it is never taken by itself |
| Q24 | What a term's SGPA counts. The rule books differ: every course, with 0 points for one that is failed or missed (two books); those alone that the student sat (two); no SGPA until every course is passed (one) | Every course, as until now and as the UGC's formula has it, until a university asks for another |
| Q25 | May a policy name single courses, and may an exam's paper be marked out of another number than it counts for? | Yes, both: the rule books need them |

Open, and not in the way: Q23, and what a university that sells nothing here pays (Q-P5, `PROGRESS.md` §3).
