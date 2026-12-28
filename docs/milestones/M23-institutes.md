# M23 · Institutes

| | |
|---|---|
| Depends on | M19 (workspaces, memberships with `scope.batchIds`, `action({ input, can })`, `can(viewer, permission, { batchId })`, the tenant plugin, per-workspace jobs and storage keys), M20 (the module registry, runs without the university chain, "Add students" by e-mail, the join link per run, quiz steps, `tests/e2e/ux.spec.ts`), M20b (test series with their results, `givenTo.batchIds`, second chances), M21 (course listing, checkout, enrolment on payment, `enrollments.source`, the limit of students by hand), M22 (the HLS player, expiring links, watermark and device limit) |
| Requirements | INS-01, INS-02, INS-03, INS-05, INS-06, INS-07 (Should) (01-PRODUCT §12.5) |
| Decisions | D34 (large live classes later; the free limit stays; one batch on sale at a time), D1, D3, D4, D5, D6, D10, D11, D12, D13, D15 (01-PRODUCT §3) |
| Modules | `batches` built (off · on · on for Individual · Institute · University, 01 §6.3); `tests` changed (a test or a series given to a batch, test reminders); `assessments` (two languages) |
| Permissions | none added; `batches.manage` (01 §7.2) gets its first use; batch scope applied to `batches.manage`, `courses.manage`, `courses.view`, `members.view`, `members.reset`, `reports.view` |
| Collections | new: `runinvites` · changed: `offerings` (dates), `lessons` (indexes), `enrollments` (index), `livesessions` and `assessments` ("already reminded" marks), questions (`second`), `testseries` and standalone `assessments` (`givenTo.batchIds` is used), `memberships` (`reminderEmails`), `notifications` (kinds); `listings` (M21) is written, not changed |
| Routes | new: `app/(app)/batches/page.tsx`, `app/(auth)/r/[token]/` · changed: the run's Overview, Content, People and Selling pages, the test and question screens, `app/api/files/[...key]/route.ts` |
| Packages | — |
| Env vars | — |
| Components | — |

> **Settled on 28 Dec 2026, before the work started** (`01-PRODUCT.md` D34; the plan the owner approved that day). This file was written on 16 Dec, before M20 to M22 were built. Where a section below disagrees, this list wins until the task that builds the section corrects it in its own commit; file and line numbers below are of 16 Dec.
>
> - **Large live classes (INS-04) are a step of their own,** `M23b-broadcast.md`, begun when a school wants to pay for live classes. Its sections were moved there word for word, under the same numbers, so a number missing here is there.
> - **How many a run holds (§10.1):** 50,000, or 1,000 while the workspace has internal marks, outcomes, projects, engagement, live classes **or the academic structure** on, because those read a whole class at once. Turning one of them on is refused while a run is larger.
> - **One shared write enrols (§8.2).** Six places wrote enrolments by themselves, one of them after a payment. From T3 every one goes through `enrol`, which checks the room and the end date. A buyer whose payment lands after a batch filled or ended is refunded by itself, as for a full course before.
> - **After the end date** nobody joins by link, file or sale. A teacher may still add one person by hand.
> - **The free limit stays (D34):** 100 students added by hand, for every kind, raised for one workspace by the superadmin. It is checked before a file is sent to the worker.
> - **Sharing files (§8.3, §8.4) comes before copying.** Five actions deleted a lesson's file at once, and `/api/files` let in only the run named in the file's key. Both change first. M22 already prepares one video for every lesson that holds it.
> - **Adding by file (§8.4a) is the People page's spreadsheet tab,** not a second form: it reads the file in the browser as now, sends up to 10,000 rows in groups of 500, and shows progress and the rows that failed.
> - **Places (§10.5):** `rankAll` compared everyone with everyone, billions of comparisons for 50,000 students. It sorts once; its results and its cases stay.
> - **A person limited to batches (§6):** `scope.batchIds` holds run ids. Until now nothing set it, it was compared with a university's yearly intake, and People ignored it.
> - **A test or a series given to batches:** "who may take this" is written in several places (`lib/auth/access.ts`, `lib/data/{assessments,series,members,test-people}.ts`, two actions). All learn batches in one commit.
> - **Renaming a course** renames only the runs still called like the course.
> - **Reminders (§8.7, §10.6) come from one check every five minutes,** which claims what it announces, not from a delayed job per class and test. The 7 AM e-mail leaves out a test already announced by M20b's e-mail of the evening before; the stop link silences both.
> - **Not built:** the batch's **Results** tab of §7.2 (no requirement asks for it, and a series has its results since M20b); `scripts/migrate-run-index.ts` (the run's unique index is partial since M20).

## 1. Goal

A coaching or training institute runs the same course for many groups at once: a morning and an evening batch, a Hindi and an English batch, this year's and next year's. After M23 an Institute workspace creates a **batch** of a course with a name and dates, fills it with the lessons of an earlier batch in one step (the video files are shared, never copied), adds a few thousand students from a CSV file or a join link, and lets a person look after only the batches they are given.


A test or a **test series** (M20b) is given to a batch in one step, and its results, with each student's place, hold for a batch of 50,000. A question can be asked in two languages, and the student switches between them. Learners are reminded of live classes and tests in the app, on the student app and by one morning e-mail on days that have something. Live classes for thousands of viewers are M23b. WhatsApp waits for the owner (§19 Q4).

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| R2, D6 | "a university admin make a workspace and then he can add any email into it as per there required role" | Bulk invites land as memberships with the Student role (M19) plus enrolments in the batch |
| R3, R6, D10 | Fewer forms; one box, then a checklist | "New batch" asks a name and two dates, all filled in; copying content is one modal |
| R5 | Access given per request | A membership scoped to batches (M19 `scope.batchIds`) acts only on those batches (§6) |
| R1, D3 | Lakhs of users, cheaply, proved by load tests | Runs up to 50,000 students; every roster read pages; fan-outs move to the worker; a k6 test on a 20,000-student batch (§15) |
| D1 | Records live | Attendance, viewer counts, results and series standings are read live (`await connection()`) |
| D12, D13 | Platform is the seller; 5 % own link, 20 % marketplace | A batch is sold through M21's checkout as its course; an institute's own gateway is §19 Q1 |
| `creator-and-coaching-market.md` §4 | Institutes need batches with dates, live batches, test series without caps; Learnyst caps mock tests at 50/100/200 by plan; Testbook sets the bar at 1,50,000+ mocks | No plan limit on tests or series; a workspace may have any number (M20b) |
| same §5 | PW full-year JEE batches Rs 4,500–5,200; Hindi-medium Rs 1,999 against about Rs 4,800 | Hindi and English batches differ in price, so each language is its own course (price lives on the course, M21); batches of one course differ by dates and teachers |
| same §4 | TagMango includes WhatsApp automation; Exly sells WhatsApp pay-per-use | WhatsApp is wanted by institutes; it is the workspace's own cost (01 §10.2) |
| same §5 | WhatsApp in India: marketing Rs 0.8631, utility Rs 0.115 per message (3P); one marketing message per learner costs more than all infrastructure; SES $0.10 per 1,000 e-mails | E-mail and in-app by default, at most one reminder e-mail per learner per batch per day; WhatsApp only through the workspace's account |
| `payments-tax-and-law-india.md` §8 | Option (c): the teacher's or institute's own gateway, platform bills a fee; no section 52 TCS; suits institutes | §19 Q1 for the owner |
| `product-and-usability-evidence.md` §2 | Cohort courses 53.4 % completion against 41.9 % self-paced (vendor, observational); first two weeks critical; paying learners finish | Batches with dates are the cohort form; reminders cover the first weeks' classes and tests |
| same §2, §6 | Nudges: effects an order of magnitude smaller at scale (Kizilcec 2020); nudge engines out (01 §10.2) | Reminders are factual (time and link), never motivational messages or streaks |
| Research report "Release 2" | P1: decide how institutes pay before building; batches; HLS above a few hundred viewers with stage; test series without caps; WhatsApp utility reminders billed to the workspace | §19 Q1, Q4 |
| Meta template docs (fetched) | "Template messages are the only type of message that can be sent to WhatsApp users outside of a customer service window"; categories authentication, marketing, utility; templates must be `APPROVED` | A reminder by WhatsApp needs an approved utility template per workspace (§19 Q4) |

Facts from the code:

- A run is `Offering`. Today it requires `termId`, `batchId`, `programId`, `departmentId` (`lib/models/offering.ts:34-41`); M20 makes them optional. Its modules are embedded (`:5-10`, `:53`); its unique index is `{ courseId, termId, batchId, section }` (`:66`).
- `lib/models/batch.ts:3-14` is the **university intake** (programme, start year, sections), used by `createOfferings` (`app/(app)/admin/offerings/actions.ts:62-185`: batch, term, programme, department and curriculum entry at `:64-89`, students found by `User.batchId` at `:115-131`, modules copied from the catalogue course at `:152`). An institute's batch is **not** this model; it is a run. The code never calls a run a "batch" (§19 Q7).
- Lessons hold file keys (`lib/models/lesson.ts:18-32`: `fileKey`, `lowKey`, `frameKey`, `thumbKey`, `attachments[].key`); indexes only `{ offeringId, moduleId, order }` and `{ offeringId, published }` (`:39-40`). A run holds at most 300 lessons (`lib/data/content.ts:18`) and 40 modules (`app/(app)/courses/[offeringId]/content/actions.ts:40`).
- Every lesson file action deletes the old objects at once: `replaceLessonFile` (`content/actions.ts:296-328`), `setLessonThumb` and `clearLessonThumb` (`:330-347`), `removeLessonNote` (`:366-375`), `deleteLesson` (`:393-428`). A key is accepted only under `<purpose>/<this offering>/<this viewer>/` (`:58-76`).
- `/api/files` authorizes a lesson file by the run named in its key (`app/api/files/[...key]/route.ts:74-95`): a copy in another run would be refused.
- The media job writes its result to one lesson by id and file (`worker/jobs/media.ts:47-57`, failure `:95-102`).
- A run holds at most 1,000 enrolments (`MAX_ENROLLMENTS`, `lib/schemas/structure.ts:415`), and several readers load the whole roster on that promise: `listRoster` (`lib/data/classroom.ts:697-709`), `getClassProgress` (`:971-1015`), `getAttendanceSheet` (`lib/data/live.ts:577-591`), `getRecordsGrid` (`lib/data/assessments.ts:1668-1702`).
- Fan-outs run in the request: `tellStudents` (`app/(app)/courses/[offeringId]/live/actions.ts:67-74`), the published-assessment notice (`app/(app)/courses/[offeringId]/assessments/actions.ts:755-762`), results (`lib/data/results.ts:196-202`).
- `finalizeLiveSession` derives attendance for the whole roster in one transaction (`worker/jobs/compute.ts:112-176`; `distinct` at `:130`, one `bulkWrite` at `:169`).
- Notices: `notify()` inserts in-app rows in chunks of 1,000 and queues push in jobs of 500 (`lib/data/notify.ts:10-28`); 16 kinds (`lib/models/notification.ts:4-22`). E-mail fan-out pages users 500 at a time with per-recipient job ids (`worker/jobs/mail.ts:98-110`). The 24-hour due reminder runs in the hourly sweep (`worker/jobs/compute.ts:242-279`).
- Tests: a course assessment belongs to a run (`lib/models/assessment.ts:146`); a run holds at most 200 (`ASSESSMENT_LIMITS.perOffering`, `lib/schemas/assessment.ts:91`); `testStats` writes `rank` and `percentile` on each counted attempt (`worker/jobs/compute.ts:516-541`). Standalone tests reach outsiders through `TestLink` and `TestGrant` (`lib/models/test-link.ts:6-25`, `lib/models/test-grant.ts:4-13`).
- CSV: `readCsv(text, maxRows)` takes a row limit (`lib/domain/csv.ts:17-47`, default 5,000 at `:13`); files post inside the action up to 2 MB (`lib/schemas/structure.ts:99-102`, `next.config.ts` `bodySizeLimit: '2mb'`); imports are all or nothing (`app/(app)/admin/users/actions.ts:117-213`).
- M19 (`docs/milestones/M19-workspaces.md` §5.2, §10.2, §11): memberships copy `name` and `email` and have a text index for search; `scope` is `{ schoolIds, departmentIds, batchIds }`, at most 20 ids each; `inScope(scope, where)` matches a batch in `batchIds`; `invite-ws` allows an Institute 10,000 invitations a day.

## 3. Scope

**In**

| Id | What M23 builds |
|---|---|
| INS-01 | A batch is a run with a name, start and end dates, its own teachers and students; the batches list; dates that close joining and move a batch to "Past"; batch-scoped memberships; runs up to 50,000 students (§10.1) |
| INS-02 | "Copy lessons from another batch" of the same course: modules, lessons and quiz steps; files shared by key and deleted only when no lesson holds them |
| INS-03 | Invite students into a batch from a list of e-mails or a CSV file of up to 10,000 rows, processed in the worker with a result per row; the batch's join link with the batch's rules; "Add students from another batch" |
| INS-05 | A test or a test series given to a batch; places across a batch of 50,000 |
| INS-06 | Reminders: in the app and the student app 15 minutes before a live class and when a test opens; one morning e-mail per batch on days with a class or a test; a one-click stop for reminder e-mails. WhatsApp not built (§19 Q4) |
| INS-07 | A question, its options and its explanation in a second language; a switch for the student (Should) |

**Out**

| Not built | Why |
|---|---|
| Large live classes by broadcast (INS-04) | M23b (D34) |
| WhatsApp sending | Should item; waits for §19 Q4 (per-workspace credentials, Meta onboarding, phone consent). The platform never pays for it (01 §10.2) |
| Payment into an institute's own gateway | §19 Q1; D12 makes the platform the seller |
| Part-payment, EMI, fee reminders, bundles, subscriptions | 01 §8 "Not at launch"; 01 §10.2 |
| Access that ends after a batch ends ("validity") | §19 Q2; learners keep their records (§10.1) |
| Copying tests with a batch's lessons | Not in INS-02; §19 Q8 |
| Leaderboards across a series shown to learners | 01 §10.2 (badges and leaderboards out); a learner sees their own rank only |
| Parents' view, offline downloads, Hindi interface | 01 §10.2 |

## 4. Journeys

Words on screen are exact. "Field" counts what a person types or picks. Every New and Edit is a modal (UX-04); every detail is read-only until **Edit** (UX-01, UX-02).

### J1 · An institute admin creates a batch (3 fields, all filled in)

1. Menu **Batches** opens the batches page: title "Batches", help line "Each batch is one group taking a course, with its own dates, teachers and students.", main button **New batch** (UX-25).
2. **New batch** opens a medium modal "New batch":
   - **Course** — searchable dropdown of the workspace's courses (UX-15; preselected when opened from a course).
   - **Batch name** — text box, filled with "<course title> · Batch <n>", n = the course's batch count + 1.
   - **Starts on** — date picker, filled with today. **Ends on (optional)** — date picker on the same line (UX-18).
   - Main button **Create batch**; **Cancel**.
3. Error beside its field (UX-19): "End the batch on or after the day it starts." · "A batch of this course already has this name." · "Choose a course."
4. The new batch opens (UX-26: a place to work in), on its Overview with M20's checklist.

### J2 · A teacher fills a new batch from last year's (2 fields)

1. In the batch, tab **Content** (Institute words, 01 §6.4) shows the empty state "No lessons yet. Add the first lesson, or copy them from another batch of this course." with **Add lesson** and **Copy from another batch**.
2. **Copy from another batch** opens "Copy lessons": **From batch** (dropdown of the course's other batches the person can see, newest first, each "name · starts 5 Jan 2026 · 84 lessons"); checkbox **Publish the copied lessons now** (unticked). Main button **Copy lessons**.
3. Done in under a second: message "84 lessons in 12 modules copied from JEE 2026 · Morning. They share the same videos and files." The modules appear after any the batch already had.
4. Refused: "This would make 312 lessons. A batch holds 300. Remove some first." · "This would make 44 modules. A batch holds 40."

### J3 · An admin invites 4,212 students (1 field)

The window and the line are §7.2's since T11 (**Add students**, its spreadsheet tab); the counts and reasons are as below.

1. Batch tab **People** shows read-only sections: **Students** (list), **Join link**, **Latest invite**. Main button **Invite students**.
2. "Invite students" modal: **E-mail addresses (optional)** — text area, one per line, up to 100; **or a CSV file** — drop area with Browse, "Columns: email, name (optional). Up to 10,000 rows." and **Download a sample**. Main button **Invite students**.
3. A file with a broken row is refused as a whole, rows listed beside the drop area: "Nothing was sent. Fix the rows below and upload the file again." · "Row 12: This is not an e-mail address." · "Row 40: julia@example.com already appears in row 7." · "The file has more than 10,000 rows. Split it into smaller files."
4. A good file: the modal closes and **Latest invite** reads "Inviting 4,212 people…" with a bar, refreshing every 5 seconds while it runs.
5. Finished: "4,190 added · 18 were already in this batch · 4 not added. Show the 4 rows" (side panel, UX-12: row, e-mail, reason: "This account is closed.", "The batch is full."). New accounts get the invitation e-mail; existing members get "You were added to <batch> at <workspace>" in the app and by e-mail.

### J4 · A learner joins by the batch's link (0–3 fields)

1. **Join link** section: the link, **Copy link**, a switch **Link is on** (takes effect at once, UX-15), **Make a new link** (confirm: "Make a new link? The old link stops working at once." button **Make new link**; UX-27).
2. The learner opens the link, signs in or signs up (M19), sees "Join JEE 2027 · Evening at Sharma Classes?" and **Join batch**. After the end date: "This batch has ended. Ask your institute for the current batch." Full: "This batch is full." Sold batch: the link section is replaced by "This batch is sold. Share its course page instead." (M21 sells it).

### J5 · A support person scoped to two batches

1. The admin opens the person from **People** (M19 side panel) → **Edit roles** → role **Support**, **Limit to batches**: search with checkboxes; chosen batches listed below with **Remove** (UX §3, at most 20). **Save changes**.
2. The support person sees in **People** only the members of those batches, and can **Send password reset link** to them. Someone whose role has the Batches page (§6.2: the Front desk) sees only their two batches there. Anything else is not found.

### J8 · A series for a batch (typed: 0)

1. On a test's or a series' **Who takes it** (M20b J2) the answer "Batches, groups and people I choose" gains **Batches**, as checkboxes, each with its dates and its students. "2,130 students can take it."
2. Whoever joins the batch later has its tests from then on; whoever leaves it loses those not yet started.
3. The batch's **Tests** tab lists the tests by date, its own and those given to it, and links to the series with its **Results**.

### J10 · Two languages (typed: the second text)

In the question's modal, **Add a second language** opens the same text fields once more under a heading (**Hindi**, or any of the 22 languages of the Eighth Schedule), one level down (UX-05). Every box then stands beside its first one (under it on a phone): the question, the options, the steps, the pairs, the sentence with blanks, the explanation. A test with any such question shows the student a switch of radio buttons above the question, each language by its own name ("English", "हिन्दी"), changed at any time without touching an answer. What was chosen is kept on the device, so a reload, the next test and the results open in it. A question without a second text shows its first. The results page and the marked answers have the same switch.

### J9 · Reminders

1. 10 to 15 minutes before a class: in-app and push "Starts at 6:00 PM: <class> (<batch>)".
2. When a test opens: "Open now, until 11 Jan 2027, 1:00 PM: <test> (<batch>)".
3. At 7:00 AM IST on a day with a class or a test opening or closing in a batch: one e-mail "Today in JEE 2027 · Evening" listing them with times and links, and **Stop reminder e-mails from Sharma Classes**.
4. The stop link opens a page with no sign-in that asks once: "Stop reminder e-mails from Sharma Classes?" with **Stop these e-mails**; then "Reminder e-mails from Sharma Classes are off" with **Turn them back on**. In-app reminders continue. The mailbox's own Unsubscribe stops them without the page.

## 5. Data model

All collections below are tenant-owned (M19 plugin `tenantScoped`): `workspaceId` is added, required and immutable, and leads every list and unique index. Field names are exact.

### 5.1 `offerings` (changed, `lib/models/offering.ts`)

| Field | Type | Default | Limits and meaning |
|---|---|---|---|
| `title` | String | — | For a batch, the batch's name as typed ("JEE 2027 · Evening"), 2–160 characters (as long as a course's, which a first run carries), unique among the runs of one course, capitals aside (checked in `createRun` and `updateRun`, not by index, because University runs share titles across terms) |
| `startsOn` | Date | null | The IST day the batch starts, stored as that day's midnight IST (`istDateToDate`); set by **New batch** and, where `batches` is on, by **New course** (today). A university's classes have none: their term has dates |
| `endsOn` | Date | null | The IST day it ends (inclusive), ≥ `startsOn`; null means it does not end |
| `remindedOn` | String | null | The last IST day (`YYYY-MM-DD`) its morning e-mail was asked for (§8.7), so it goes once a day |

Indexes added: `{ courseId: 1, startsOn: -1, _id: -1 }` (a course's batches, newest first; the copy dropdown); `{ workspaceId: 1, startsOn: -1, _id: -1 }` (the batches page). The unique index counts only runs that name a term since M20, so a course may have any number of batches; "one open run per course" without `batches` is kept by M20's create path, which makes only one.

Invariants: `endsOn ≥ startsOn`; a run whose `endsOn` is before today (IST) takes no new enrolments (§10.1).

### 5.2 `lessons` (changed, `lib/models/lesson.ts`)

No new field. A file is found by its key across runs: M22's `{ workspaceId, fileKey }`, and new, partial likewise on a value being there, `{ workspaceId, thumbKey }` and `{ workspaceId, 'attachments.key' }`. They serve the file route (§8.4) and the release check (§10.2).

### 5.3 `enrollments` (changed, `lib/models/enrollment.ts`)

`source` is M21's field (`invite` · `link` · `checkout` · `copy` · `single` · `csv`). Index `{ offeringId: 1, status: 1 }` becomes `{ workspaceId: 1, offeringId: 1, status: 1, _id: -1 }` (the roster newest first, paged, §8.2) and, on those who finished, `{ workspaceId, offeringId, status, completedAt }`. They begin with the workspace because every query names it: a count is then read from the index alone. For the same reason `engagementdailies` has `{ workspaceId, offeringId, day, studentId }` in place of `{ offeringId, day }`. The old ones are on the retired list of `scripts/sync-indexes.ts`. Invariant: one row per run and student.

### 5.4 `runinvites` (new, `lib/models/run-invite.ts`)

One file of students being added to one run (`RUN_INVITE`, `lib/schemas/runs.ts`).

| Field | Type | Default | Limits and meaning |
|---|---|---|---|
| `offeringId` | ObjectId → offerings | — | |
| `rows` | Number | — | 1–10,000 people to add |
| `chunks` | Number | — | groups of 500 rows |
| `done` | [Number] | `[]` | the chunks handled, by number, so one run again is counted once |
| `added`, `already`, `invited`, `failed` | Number | 0 | `invited` counts new accounts among `added` |
| `failures` | [{ row, person, reason }] | `[]` | the first 200; all are counted in `failed` |
| `finishedAt` | Date | null | set with the last chunk |
| `by` | ObjectId → users | — | |
| `expiresAt` | Date | — | made + 90 days; TTL: the document and its failure lines go |

Indexes: `{ offeringId: 1, _id: -1 }` (the People page's latest); `{ expiresAt: 1 }` TTL. The rows travel in the job, never in this document (03 §2.3 S3).

### 5.8 Questions in two languages (changed: `itemDefinition`, `lib/models/assessment.ts`)

`second`, optional: `{ first, language, prompt, options: [{ optionId, text }], explanation, template, pairs: [{ pairId, left, right }] }`. `first` names the language of the question's own text and `language` that of this one, from `LANGUAGES` (`lib/schemas/languages.ts`: English and the 22 of the Eighth Schedule), so the switch can name both. Every text has the limits of its first. The key, the marks and the marking are the question's own: an answer names options by id, so the language it was read in changes nothing. A blank's accepted answers stay one list, in both languages. The bank, a test and a drawn paper (M20b §5.2) share the definition, so all keep both texts.

### 5.9 `memberships` (changed, `lib/models/membership.ts`)

`reminderEmails` (Boolean, `true`): the reminder e-mails of §10.6. The stop link sets it `false`; a membership from before M23 has no value, which reads as on.

### 5.10 Other changes

- `livesessions.soonNotifiedAt` and `assessments.openNotifiedAt` (Date, null): when the students were told; cleared when the start or the opening moves. Indexes `{ status: 1, scheduledStart: 1 }` and `{ status: 1, opensAt: 1 }`: the check of §8.7 reads every workspace.
- `notifications.kind` gains `live.soon`, `test.open` and `students.added`.
- `assessments` gain the index `{ workspaceId: 1, 'givenTo.batchIds': 1, closesAt: -1 }`, `testseries` `{ workspaceId: 1, 'givenTo.batchIds': 1 }`; at most 20 batches each (`ASSESSMENT_LIMITS.givenBatches`). The index on `givenTo.everyone` is no longer partial (`…_all`): a student's list asks for everyone, their groups, their batches and their chances in one "or", and MongoDB reads no index for it when one part has only a partial one. In a workspace of 10,000 separate tests it read all of them for each student's page; now it reads those that are theirs.
- `lib/schemas/structure.ts`: `MAX_ENROLLMENTS` (1,000) and `MAX_RUN_STUDENTS` (50,000), §10.1.

## 6. Permissions and modules

### 6.1 Module gates

| Key | Gates |
|---|---|
| `batches` | The **Batches** menu item and page; more than one run per course; the batch dates; "Copy from another batch"; "Add students from another batch"; the batch scope picker on a membership; the word "Batch" (01 §6.4) |
| `live` | Reminders of live classes, in the app and in the morning e-mail |
| `assessments`, `tests` | Reminders of a course's tests, and of tests on their own; `tests` also gives a test or a series to a batch |
| `core` | Bulk invites, the join link, the stop link of a reminder e-mail |

The jobs of §8.7 are listed under `live`, `assessments` and `tests`: they run where one of the three is on, and leave out what belongs to one that is off.

Without `batches`, a course keeps its one open run (M20); invites and reminders still work on that run. `requireModule('batches')` guards every function marked "batches" in §8.

### 6.2 Permissions

| Action | Needs |
|---|---|
| See the batches page | `courses.view`, `courses.manage` or `batches.manage`; or teaching any run (sees those) |
| Create a batch | `batches.manage`, **unscoped** (a new batch is outside every scope): `requireWhole` |
| Edit a batch's name and dates | `requireKeeper` (`keeps`, to ask without refusing): `batches.manage` within scope, or leading the run (its teacher, or `courses.manage` within scope) |
| Create a course, add people to the workspace, change its groups | M19's and M20's permissions, **unscoped** (`requireWhole`) |
| Change a batch's teachers | `courses.manage` within scope (M19 §6.4) |
| Copy lessons into a batch | teaching or assisting the target run, or `courses.manage` within scope; and reading the source run's lessons as staff (teach, run, assist or oversee) |
| Invite, join link, add students from another batch | `batches.manage` within scope, or teaching the run; the source run must be reachable |
| Give a test or a series to a batch | whoever manages the test or the series (its maker, `tests.manage`), for a batch they teach or assist in, or that `tests.manage`, `batches.manage`, `courses.manage` or `courses.view` reaches in their scope. A batch it was given to already may stay, whoever gave it; results as M20b §6 |
| Choose which batch the course page sells | `store.manage`, unscoped, by someone who leads the batch (M21's `sellableFor`) |
| See a person in **People**, their panel | `members.view`, for the people in reach (below) |
| Send a reset link, give a new PIN | `members.reset`, for someone in reach whose roles give nothing (a student), or no more than one's own (M19 `covers`) |
| Suspend, remove, change roles or details | `members.manage` and M19's `covers`, for someone in reach. A student belongs to the whole workspace, so someone limited to batches does none of it |

"Within scope" is M19's `can(viewer, permission, { batchId: offeringId })`, which passes when the membership's `scope.batchIds` is empty or holds the run (`inScope`, M19 §10.2). Lists use `scopeFilter(viewer, permission)`, which M23 extends: a batch scope becomes `{ _id: { $in: batchIds } }` on runs. `batchIds` never means a university's intake (`offerings.batchId`).

**The people in reach** of a limited membership (`peopleReach`, `peopleInScope`, `lib/auth/access.ts`): the active students, the teachers and the assistants of its batches, and the members of its departments. **People** lists them, the newest account first, from the batches' enrolments; a search looks through the 2,000 closest matches. Their panel names only the courses of those batches. The meeting picker finds them too. The workspace's groups are not shown: they hold people of all of it.

**Edit roles** (`changeMemberRoles`) takes `batchIds[]`, at most 20. An Admin cannot be limited. While `batches` is off the form does not ask, and a limit already there stays.

### 6.3 Presets in an Institute

| Preset | Unscoped | Scoped to batches B |
|---|---|---|
| Owner, Admin | everything here | — (cannot be scoped, M19) |
| Teacher (`courses.create`, `meetings.host`, `tests.create`) | creates courses; teaches the runs they are listed on | cannot create a course; teaches the runs they are listed on (record-based, unaffected); keeps meetings and own standalone tests |
| Assistant | helps in runs they are listed on | same |
| Support (`members.view`, `members.reset`) | sees everyone; sends reset links | sees and resets only students and staff of B |
| Student | learns where enrolled | — |
| Custom "Batch coordinator" (`batches.manage`, `members.view`) | every batch | edits, invites and fills B only |

## 7. Screens

Pattern and control for each, by 04-UX §2–§3. Lists are 10 rows a page (04-UX §4). "Live" and "pre-loadable" follow 02 §6.2.

### 7.1 Batches — `app/(app)/batches/page.tsx` (page, UX-10)

As built in T11 from the mock-ups the owner approved on 29 Dec 2026.

- **Menu:** **Batches**, after My courses, where `batches` is on and `structure` is off, for whoever teaches or holds `batches.manage`, `courses.view` or `courses.manage`.
- **Who:** §6.2; a scoped viewer sees their batches only.
- **Shows:** header (mark, "Batches", help line, **New batch**); a filter row: **Search** (batch or course name), **Course** (dropdown; with search above 15 courses), **Status** (Any, Starting soon, Running, Ended). Table: Batch with its course under it, Dates with how far the batch is ("4 months left"), Students, Teachers, Status label. Phone: each row a card. The batches on now or still to start come first and the ended ones last, in each the latest to start first (§8.1).
- **Row → side panel** (UX-12, own address `?batch=<id>`, UX-14): dates, students, teachers, whether new students can join, the last list, whether the course page sells it, the join link while it lets anyone in; buttons **Open batch** (main) and **Edit batch**. Someone who keeps a batch without opening it (the front desk) has **Add students** there instead, with what came of their list and the rows that failed.
- **Modals:** "New batch" (J1: Course, by its count radios, a dropdown or a search; Batch name; Starts on and Ends on on one line; **Create batch**); "Edit batch" (Batch name, Starts on, Ends on; **Save changes**).
- **Empty:** "No batches yet. A batch is one group taking a course, with its own dates." **New batch**; without a course, "Make a course first: it comes with its first batch." and **New course**.
- **Stage:** read live, like every list (M18): it counts students.

### 7.2 A batch — the run's pages under `app/(app)/courses/[offeringId]/` (page with tabs, existing)

- **Header:** for whoever works in it, the batch's name with the course's title among the facts below; a student sees the course's title, as before.
- **Overview tab, card "Batch"** (read-only, UX-01; `batch-card.tsx`): the dates and how far it is; Teachers, with **Change** for whoever holds `courses.manage` over it (`updateOfferingFaculty`); Joining ("Open" · "Closed: the batch has ended" · "Closed: it is full"), with **Add students**; with `store` on, Selling ("Sold on the course page" · "Another batch is sold" with **Sell this batch**, §8.1 · "Not on sale"); the join link while it lets anyone in; **Edit batch** (modal of §7.1).
- **Lessons tab:** **Copy from another batch** beside the ways to add a lesson, and as the main button of a card while the batch has no lesson; modal "Copy lessons" (J2): **From batch**, checkbox **Publish the copied lessons now**; main **Copy lessons**. The message names the quizzes whose answers were put right after the other batch took them.
- **People tab:** the list of M20 and T3. **Add students** is the window the owner approved on 18 Dec 2026 (by e-mail, from a spreadsheet, the join link), with one more way: **Another batch**. It replaces the separate sections and buttons this file first described. More than 50 people go to the worker as one list; one line above the students then says how far it is, and afterwards what came of it, with **Show the N rows** (side panel). A sold batch's join link reads "This batch is sold. Share its course page instead." with that page's link.
- **Selling tab:** a row **Batch** names the one the page sells, "another batch of this course" beside it when it is not this one.
- **Assessments tab** (Institute word "Tests"): for learners the list is their schedule: what is open or still to come, the first to open at the top, then what has closed, the latest first. Everyone else keeps the latest to close first. A test or a series given to the batch stands in it with a link to its own page; a test's list elsewhere (Tests, the student app) has the learner's order too.

**The course's public page** (M21), in place of **Buy**: "No batch is open for joining right now." once the batch it sells has ended, "Every seat is taken." when it is full (`CoursePage.joining`, as of the last minute; the checkout asks again).

**Someone limited to batches** has no **Import** or **Add people** in People, no Groups tab and no **New course**; Home speaks of "your batches", and leads whoever keeps them to **Add students**.

**Edit roles** has **Limit to batches** (tick boxes with each batch's course; a search above 12) for anyone but an Admin, where the workspace has batches.

### 7.4 Stop reminder e-mails — `app/(auth)/r/[token]/page.tsx` (page, no sign-in)

Opening it changes nothing, as mail filters open every link of an e-mail. While they are on: "Stop reminder e-mails from <workspace>?" and **Stop these e-mails**. While they are off: "Reminder e-mails from <workspace> are off", the line "You still see your reminders in the app." and **Turn them back on** (then "Reminder e-mails are on again." above the button that stops them). A link that is not ours, or of a membership that is gone: "This link no longer works", "Change reminder e-mails from your profile." and **Open your profile**. Live.

### 7.5 Profile (M19) — one checkbox per workspace

A read-only section "Reminder e-mails" listing the workspaces the person learns or takes a test in, each On or Off; **Edit** opens a modal with a checkbox for each, "<workspace> can e-mail me reminders", **Save changes**. At a workspace's address it holds that one alone (02 §8.5). Not there for someone with no such workspace, or without an e-mail (an ID and a PIN).

### 7.6 Words by kind

| Code | Individual | Institute | University |
|---|---|---|---|
| a run | not shown | Batch | Class |
| "New batch", "Batches" menu | absent (`batches` off) | shown | shown as "New class", "Classes" (M24 decides; §19 Q7) |

## 8. Server

Inputs are Zod schemas in `lib/schemas/runs.ts` (batches, copy, invites). Every action uses `action({ input, can }, run)` (M19), runs inside the viewer's workspace, expires the actor's `screens` tag, and checks the record inside `run`. Every DAL function begins with `requireViewer()` and the record check. Job payloads carry `workspaceId`; job ids contain it.

### 8.1 Batches — `lib/data/runs.ts`, `app/(app)/batches/actions.ts`

| Function | Input | Output · errors | Access · audit · tags · jobs |
|---|---|---|---|
| `listRuns` (DAL) | `{ q?, courseId?, phase?: 'soon'\|'running'\|'ended', page }` | `{ rows: RunRow[], total }`; 10 a page; the batches on now or still to start, then the ended ones, in each the latest to start first and a run without a first day last | `requireModule('batches')`; `scopeFilter` of `courses.view`, `courses.manage` and `batches.manage`, and the runs taught or assisted in; not found for someone none of them reaches (a student), except whoever may create courses. Words are looked for in the batch's name and in its course's |
| `getRunFacts` (DAL) | `offeringId` | a `RunRow` with `joining` (`open`, `ended`, `full`), `limit`, `joinOpen`, `sale` (`here`, `elsewhere`, `none`; null for whoever may not choose), `opens` (the viewer opens its lessons and people) and `staffs` (chooses its teachers) | the rule of the list |
| `listFillSources` (DAL) | `offeringId` | the batches whose students may be added to this one (§8.4a): those the viewer keeps too and someone learns in, its own course's first, at most 200 | `requireKeeper`; module `batches` |
| `listRunCourses` (DAL) | — | `{ id, title, runs }[]`, for the filter and **New batch** (`runs` + 1 numbers the next) | the rule of the list; every course not archived for whoever sees every batch; at most 500 |
| `createRun` | `{ courseId, title, startsOn, endsOn? }` | `{ next, offeringId }`: the batch, or `/batches?batch=<id>` for someone who cannot open a course (the front desk) · VALIDATION beside its field (dates, name taken, "Choose a course.") | `can: 'batches.manage'`, unscoped; not beside `structure`; M20's run defaults (`newRun`); its teacher is whoever makes it if they may teach, else none; audit `offering.created` |
| `updateOfferingFaculty` (M01b, `app/(app)/admin/offerings/actions.ts`) | `{ offeringId, faculty[], otherFaculty }` | — · VALIDATION "Choose 1 to 5 teachers." | `courses.manage` over the run; module `courses` since T11, so an institute's batch too; audit `offering.faculty_changed` |
| `updateRun` | `{ offeringId, title, startsOn, endsOn? }` | — · VALIDATION (dates, name taken); dates move either way, and live classes or tests already set outside them are kept | `requireKeeper`; not beside `structure`; audit `offering.dates_changed` before and after, nothing when nothing changed; `updateTag(cacheTags.classroom(id))` |

**Renaming a course** (`renameCourse`, M20) takes along the runs still called like it; a batch with a name of its own keeps it.

**Which batch a course page sells.** A course has one page (M21), and `listings.offeringId` names the run a purchase enrols into. `sellBatch({ offeringId })` (`app/(app)/courses/[offeringId]/selling/actions.ts`) moves it: `store.manage`, unscoped, by someone who leads the batch; the page exists; the batch still takes students (`assertRoom`), and students can open it if the page is on sale. It audits `listing.batch_changed` before and after and expires M21's public tags. The page then shows the new batch's outline, free previews and cover, or no cover: a picture belongs to one batch, which may delete it. The page's title is the course's, never a batch's. An order placed before is given the batch it was placed for (`orders.offeringId`).

The **Selling** tab is the same from every batch: its price, its previews and whether it can go on sale are those of the batch it sells, which `SellingTab.sells` names. When that batch ends or fills, checkout refuses with M21's messages, and the course page says so (§7.2). A buyer choosing among several open batches is §19 Q11; someone in one batch who buys the next, Q14.

### 8.2 Large runs — `lib/data/enrolment.ts` (new), `lib/data/classroom.ts`, `lib/data/completion.ts`, `lib/data/assessments.ts`, `worker/jobs/mail.ts`

`lib/data/enrolment.ts` is the one way into a run. It reads no session, so the worker uses it too.

| Function | What |
|---|---|
| `roomFor(offeringId, { known, strangers, now, late, session })` | whether the run takes these people: `open`, `ended` or `full` (§10.1), how many places are left, its limit, and what a run is called here. Someone with a row there already, a dropped one included, holds their place and takes no new one. `late`: a teacher adding by hand, after the last day too |
| `assertRoom(offeringId, …)` | the same, refusing a whole list before anything is written: "This batch has ended." · "A batch holds at most 50,000 students, dropped ones included." |
| `enrol(offeringId, studentIds, update, session, { now, late })` | the one write: enrols them, or takes them back, when the run takes them all; otherwise writes nothing and says why. Near the limit, and for a list, it writes the run too, so of two transactions after the last place the second starts again and finds it taken |
| `assertRunsFit(workspace, modules)` | §10.1, before the superadmin changes a workspace's modules or its kind |

| Way in | Full | Ended |
|---|---|---|
| `addStudents`, `setEnrollmentStatus` (by hand) | refused | allowed |
| `changeEnrollments` (a file) | refused | refused |
| `joinCourse`, `getJoinLanding` (the link) | refused | refused: "This batch has ended. Ask your teacher for the one running now." |
| `refusalFor` (the checkout, before paying) | refused | refused |
| `fulfilOrder` (a payment that landed) | not given, `problem: 'full'`, refunded by itself | not given, `problem: 'ended'`, refunded by itself |
| `createOfferings` (a university's classes) | at most 1,000 | has no last day |

The free limit (D34), the lock, the refund before a sold place is taken away and the audit entry stay with each caller.

| Reader | In a run of more than 1,000 students |
|---|---|
| `listRoster` | the database pages it, the latest to join first, and counts it from indexes alone. A search looks people up as People does (whole words of a name, a whole e-mail, an ID), at most the 2,000 who match best, and the best first (T14). A run of up to 1,000 is read as before |
| `readProgressRows`, `/api/exports/course-progress` | read and sent a thousand students at a time, in the order they joined; up to 1,000 it is by name, as before |
| `recomputeCompletion` | a thousand learners at a time |
| `withHandIns`, `learnedThisWeek` | counted by the database |
| Class progress, records, marks, attainment, projects, engagement, live | never met: their modules hold a run at 1,000 |

"Assessment published" and "Results are out" leave the request: `mail/fanout` jobs `assessmentPublished` and `resultsPublished`, which page the run's active students, or those who took the test, 500 at a time and tell each once. A live class and a published course plan still tell their class at once: their modules hold it at 1,000.

### 8.3 Copying lessons — `app/(app)/courses/[offeringId]/content/actions.ts`, `lib/data/content.ts`

`copyLessons` — `can: 'member'`, modules `courses` and `batches`; input `{ offeringId, fromOfferingId, publish }`.

1. `requireInstructor(viewer, offeringId)`; `offeringAccess(viewer, fromOfferingId)` anything but `learn`; both of one course and not the same run (VALIDATION on `fromOfferingId`: "Choose another batch of this course.").
2. Everything else is one transaction on both runs, so two copies at once come one after the other. It reads the source's modules and its lessons, without those the platform hid after a report (M21, STO-21), which a copy would bring back. Refused beside the dropdown: "That batch has no lessons yet.", and past the limits "This would make 312 lessons. A batch holds 300. Remove some first.", "This would make 44 modules. A batch holds 40.", "This would make 201 assessments. A batch holds 200."
3. The modules go after the target's last, under new ids. A new batch's own "Module 1", the only one and with nothing in it, gives way to them.
4. The lessons get new ids and their new modules, keep their order, and hold every file **by the same key**, a video's package with it (`stream`; found by `fileKey`, M22 §5.1). `published` is `publish`. A free preview is not copied: it is chosen again for the batch that is sold.
5. A quiz step gets a draft of its own with the quiz's questions and settings and nothing of who took it, open as long as a new one, and stays a draft whatever `publish` says: a published quiz step cannot be unpublished (M20). Marking put right after the quiz was taken (M20b) is not copied, as the questions are; its titles come back in `corrected`, to be checked before they are published.
6. Audit `content.copied` `{ from, modules, lessons, quizzes, published }`; `updateTag(cacheTags.content(offeringId))`; `refresh()`.

Output `{ modules, lessons, quizzes, corrected }`; `lessons` counts the quizzes too. It stays in the request (03 §2.3 S7): one insert of at most 300 small documents, and one more for each quiz.

`listCopySources(offeringId)` (`lib/data/content.ts`): the course's other batches whose lessons the viewer reads and that have any, `{ id, title, startsOn, lessons }`, the latest to start first, at most 100.

**Files are shared, not copied.** The five actions that deleted a lesson's files at once (`replaceLessonFile`, `setLessonThumb`, `clearLessonThumb`, `removeLessonNote`, `deleteLesson`) call `queueRelease(keys)` (`lib/queue.ts`): `compute/releaseFiles` ten minutes later, which deletes only what no lesson holds then (§10.2). Why delayed: a copy that read a lesson before its deletion committed may commit its own reference afterwards; ten minutes is far longer than any copy.

### 8.4a Adding many, and joining — `app/(app)/courses/[offeringId]/people/actions.ts`, `lib/data/run-invites.ts`

| Function | Input | Does | Access · audit · jobs |
|---|---|---|---|
| `addStudentList` | `{ offeringId, people }`, a line for each row of the sheet: an e-mail address or an ID (`AddStudentList`, `lib/schemas/runs.ts`) | up to 10,000 people, each once at their first row, an empty row counted and passed over. A row that is no address refuses the whole list: "Row 3: “ravi@gmail” is not a full e-mail address." Then, before anyone is written to: the marks are not locked; no list of this run is still being added (CONFLICT); `assertRoom` ("This batch has ended.", "A batch holds at most 50,000 students, dropped ones included."); `assertHandRoom` (D34); the day's `invite-ws` limit, for those new to the workspace. Writes the `runinvites` document and queues one `runInvite`. Answers `{ people }` | `requireKeeper`; audit `run.invited` `{ inviteId, rows, source }` |
| `addStudentsFromRun` | `{ offeringId, fromOfferingId }` | the same for everyone who learns in another batch now, up to 10,000, `source: 'copy'`; they stay there too | `requireKeeper` of both; module `batches`; the same audit |
| `batchesToAddFrom` | `{ offeringId }` | `listFillSources` (§8.1), asked for when that way of adding is opened | `can: 'member'`; module `batches`; `requireKeeper` |
| `getJoinLink` (DAL, M20) | `offeringId` | T11: `sold`, the page that sells this batch for money, where its link leads instead of joining anyone; else null | `requireKeeper` |
| `getLatestInvite` (DAL) | `offeringId` | the latest list: `running`, `stopped` (nothing moved for half an hour) or `finished`, how many people it names and how many were looked at, the counts, the first 200 rows that failed; null before the first | `requireKeeper` |
| Join link, adding by hand, the university's file, dropping and taking back (M20, changed) | as M20 | the rules of §10.1 (T3); a sold run leads to its page (M21) | `requireKeeper`: beside whoever leads the run, `batches.manage` over it |

The sheet is read in the browser, as before (`readPeopleSheet`), and only its people are sent: 10,000 addresses are about 250 KB, under the 2 MB a Server Action takes. Accepting 10,000 took 0.16 s on the development laptop and adding them 2.9 s, in a run that held 30,000.

### 8.4 The file route — `app/api/files/[...key]/route.ts`

A lesson's file is authorized by the lessons that hold it, in the viewer's workspace, not by the run its key names (`lessonWith`): for whoever teaches, assists in, runs or oversees any of their runs; for a student of a run that is not a draft, where such a lesson is published and, but for its picture, the access they paid for still runs. Every lesson that holds a file names it alike, so the name comes from any of them. Each look is on an index: a frame is found by its video's key (`videoKeysOf`), and a PDF first as a lesson's file, then as a note, because MongoDB uses neither index when asked for both at once. The key's workspace must be the viewer's (M19). The 302 and `Cache-Control` are unchanged.

### 8.5 A test or a series for batches — `lib/auth/access.ts`, `lib/data/{members,test-people,assessments,series}.ts`

**Whom a batch means:** whoever has an active enrolment in the run while what they paid for is open (`openOn`, `lib/domain/membership.ts`), and is an active member here. So whoever joins later has its tests from then on, and whoever leaves, or whose time is over, loses those not begun; what they began or handed in stays theirs to see. One rule in three shapes:

| Asked for | By |
|---|---|
| one person, on a test's or a series' page, at a start | `reachedBy` (inside `assessmentAccess` and `seriesAccess`); the enrolments are read once a request (`enrolments`, `learnsIn`) and only when the test names a batch |
| one person's lists: Tests, Series, Home, the menu, the student app | `givenToViewer`: the clauses of an "or" |
| many people, in the worker | `takersOf` (everyone it is given to, 500 at a time: notices, the evening e-mail, a series' standings) and `takersAmong` (of these people, who may take it: the rooms at the edge) |

A test holds these for its own line and for every published series that holds it. Second chances stay for groups and people.

| Function | Input | Does | Access · audit |
|---|---|---|---|
| `giveTest`, `giveSeries` (M20b, changed) | `batchIds[]`, at most 20, beside the groups and the people | `whomToGive` checks all of them, once for both actions. Refused: "Choose only a batch you look after." Where `batches` is off the form does not ask, and the batches it has stay until it is given to everyone or to nobody. Answers `{ everyone, groups, batches, people }` | §6.2; `test.given` and `series.given` count `batches` too |
| `whoTakes`, `whoTakesSeries` (M20b, changed) | — | also `batches: { id, name }[]`; `students` counts each student once, over groups, batches and names, in the database | as M20b |
| `runsToGive` (`lib/data/test-people.ts`) | `{ assessmentId }` or `{ seriesId }` | the batches the form offers, each with its dates and its students: first every batch it is given to already, ended ones and a colleague's too, as saving replaces the list; then those on now or still to come that the viewer may give it to, the latest to start first, at most 200. None where `batches` is off | whoever may change who takes it |
| `countTakers` (`lib/data/members.ts`) | a test on its own | how many can take it now, by itself or through a published series, each student once: the "Can take it" of its hand-ins | inside `listSubmissions` |
| `listTests`, `listSeries` (M20b, changed) | — | `batches`, how many, on the rows of whoever runs them | as M20b |
| `listOfferingAssessments` (changed; J8) | — | a run's list holds its own assessments and the separate tests given to it, by date, `own` telling the second, whose page is under `/tests`. Staff see no colleague's draft among them, and a test they neither run nor help with has no `counts` and no link. `series`: the published series given to the run that the viewer may open. Records never mix in; with `tests` off, or for a student whose time is over, the run's own alone | as M20 |

A refund (M21) now tells the edge rooms, as leaving a batch does: whoever was refunded may hold a ticket that starts the test.

### 8.6 Questions in two languages — `lib/schemas/assessment.ts`, `lib/data/{questions,papers,results,assessments}.ts`

- **Saved with the question** (`saveItem`, `saveBankItem`; `ItemInput`): `firstLanguage`, `secondLanguage`, `secondPrompt`, `secondExplanation` and, by its kind, `secondOption[]`, `secondTemplate`, or `secondLeft[]` and `secondRight[]`, each row beside the first text's. While `secondLanguage` is blank the question has one language, and saving it so takes the second text away. Refused: the same language twice; a row written in one language alone ("Row 3: write it in both languages."); a sentence with more or fewer blanks than the first. The blanks are the same ones in the same order, as they share their accepted answers.
- **What a student gets** (`toStudentItem`, `SecondText`): `second: { first, language, prompt, template, texts } | null`. `texts` holds the options, the steps and both sides of the pairs by the ids the first text's have, in the order of those ids, which says nothing. So the order of an attempt, the shuffles and the answers know nothing of languages. The same field reaches the preview, the student app and, with the words as ready HTML, a device from a pack or a draw (`PackedItem`). A paper packed before M23 has none and is read as before; the edge service passes it on without looking.
- **Results** (`getAssessmentPage`, the student app): each question's `second` also has `given`, `correct` and `explanation` in that language, by the same rules as the first. Without an explanation of its own it has the first one's.
- **The teacher** (`TeacherItem`) reads the second explanation too. A copy between a test and a bank, a drawn paper and a batch's copied quiz keep both texts (`questionOf`).
- **On screen** (T12): `lib/domain/languages.ts` says which languages a test's questions have (`languagesOf`) and words a question in one of them (`wordsIn`); ids stay, so an answer means the same in both. A question's text and explanation arrive written out in both languages, and the switch shows one (`components/read-in.tsx`). A text is marked with its language and `dir="auto"`, so Urdu, Kashmiri and Sindhi read from the right.
- **In the first language alone:** the scorecard and the results file, AI suggestions of outcomes, the bank's search, an imported file of questions, a section's title and passage (§19 Q13), the criteria of a rubric, and the words True and False.

### 8.7 Jobs — `lib/queue.ts`, `lib/schemas/jobs.ts`, `worker/jobs/compute.ts`, `worker/jobs/mail.ts`

| Job | Queue | Payload | Id | Does |
|---|---|---|---|---|
| `runInvite` | compute | `{ workspaceId, inviteId, offeringId, source, rows: [{ row, person, userId? }] ≤ 10,000 }` | `invite-<inviteId>`; removed as soon as it ends, either way, as its rows name people | 500 rows at a time (`worker/jobs/run-invite.ts`). A row fails with its reason: "This account is closed.", "Teaches this batch.", "No student here has this ID.", "Is not a student here any more." The others, in one transaction with the group's number, the counts and the failures: accounts and memberships (`makeMembers`), `enrol`, the audit entry `enrollment.changed`. Then as if added by hand: an invitation by e-mail to who is new, a notice to who has an account. What refuses the group by now (ended, locked, full, past what is free) is the reason of its rows. A run of the job after a failure goes on with the groups not done; after the last try the group that still fails is written as failed and the others are added. At the end `finishedAt`, and `students.added` to whoever sent the list |
| `reminderCheck` (scheduler, `*/5 * * * *`), `reminderDigest` (scheduler, `0 7 * * *` IST) | compute | the scheduler's own run: none; then `{ workspaceId, sessionIds, assessmentIds }` | `reminderCheck-<ws>-<five minutes>`, `reminderDigest-<ws>-<day>` | `worker/jobs/reminders.ts`. The scheduler's run reads the ids of what is due in every workspace, by the indexes of §5.10, and adds one job for each active workspace that has some. **The check** claims each class (`soonNotifiedAt`) and test (`openNotifiedAt`) that is still due and asks for its notices. **The digest** puts the day's classes and tests with the runs they are for (a test on its own: the runs it, or a published series that holds it, is given to), leaves out a test told the evening before, claims each open run for the day (`remindedOn`) and asks for its e-mail |
| `liveSoon`, `testOpen` | mail (`fanout`) | `{ workspaceId, sessionId }`, `{ workspaceId, assessmentId }` | `live-soon-<sessionId>-<ms>`, `test-open-<assessmentId>-<ms>` | the notice in the app and on the phone, 500 people at a time: a run's active students; for a test on its own, everyone who can take it. "Starts at 6:00 PM: Kinematics (JEE 2027 · Evening)", "Open now, until 11 Jan 2027, 1:00 PM: Unit Test 3 (…)". Someone told since the claim is not told again |
| `runDay` | mail (`fanout`) | `{ workspaceId, offeringId, day, items: [{ when, what, title, href }], after? }` | `run-day-<offeringId>-<day>`, then with `-<after>` | "Today in <run>" to 500 of the run's active students, `send` jobs `mail-day-<offeringId>-<day>-<userId>`; the job for the next 500 is added with them and so waits behind them: the queue never holds a whole batch's e-mails |
| `releaseFiles` | compute | `{ workspaceId, keys ≤ 20 }` | `release-<ws>-<uuid>-<ms>` | §10.2: deletes what no lesson of the workspace holds; a video's packages go by M22's `media/deletePackage`, which asks the same (M22 §8) |
| `seriesSummary` (M20b, changed) | compute | as M20b | `series-<seriesId>` | reads the students of the batches it is given to; streams the counted attempts; writes 1,000 rows at a time, so 50,000 students stay inside one job's memory |
| `testStats` (M04b, changed) | compute | as M04b | `stats-<assessmentId>` | the same results for 50,000 answer sheets: it reads them 500 at a time from the highest total down, keeps of each question only who got it right and what was picked wrong (`itemAnalysis`), and writes the places 1,000 at a time |

`worker/index.ts` schedules `reminderCheck` every five minutes and `reminderDigest` at 7:00. The worker's wrapper skips a job whose modules are all off (02 §11). `notify()` keeps `live.soon` and `test.open` for 7 days (§12.3).

The marks: `updateSession` clears `soonNotifiedAt` when the start moves and `updateAssessmentSettings` clears `openNotifiedAt` when the opening does, so each is told again; publishing a test that is open already sets `openNotifiedAt`, as its students are told that it is published.

### 8.8 Error codes used

VALIDATION (input, limits, dates), FORBIDDEN (scoped person creating a batch), NOT_FOUND, CONFLICT (full batch, name taken, ended batch: "This batch has ended."), RATE_LIMITED.

## 9. Integrations

### 9.3 Storage — `lib/integrations/storage.ts`

`deleteObjects` serves the release job; nothing is added.


### 9.4 Mail — `lib/integrations/mail.ts`

`MailSend` and `sendMail` take `unsubscribe`, a reminder's own stop address, and send it as `List-Unsubscribe: <…/api/reminders/<token>>` with `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058). RFC 8058 also asks that the message's signature covers both headers; that Amazon's does is not checked yet: read it in the first real one.

### 9.5 WhatsApp

Not built (§19 Q4). When built, it is `lib/integrations/whatsapp.ts` with one function `sendTemplate(credentials, to, template, params)` over Meta's Cloud API, using the workspace's own credentials; the template must be an `APPROVED` utility template (Meta docs, §2). The send endpoint was not read on Meta's page (it moved); reading it is that task's first step.

## 10. Rules and calculations

Each rule is a pure function with its vectors in the test beside it (03 §3.10). Days are IST date strings (`istDayKey`, `lib/domain/time.ts`); `now` is passed in.

### 10.1 Batch dates and size — `lib/domain/runs.ts`

`runPhase(startsOn, endsOn | null, today)` → `'soon' | 'running' | 'ended'`: `soon` before the start day, `ended` after the end day (the end day itself is running), else `running`.

| startsOn | endsOn | today | phase |
|---|---|---|---|
| 2027-01-05 | 2027-06-30 | 2027-01-04 | soon |
| 2027-01-05 | 2027-06-30 | 2027-01-05 | running |
| 2027-01-05 | 2027-06-30 | 2027-06-30 | running |
| 2027-01-05 | 2027-06-30 | 2027-07-01 | ended |
| 2027-01-05 | none | 2030-01-01 | running |

What the dates do, and why:

- **Before the start:** learners already enrolled see the batch under "Starting soon" and may open it; what they see is what the teacher has published. A second gate on top of publishing would make "I published it, why can't they see it?" a support question, and would add a check to every content read.
- **Joining** (`joinState(phase, active, limit)` → `open | ended | full`) is open until the end day; after it, invites, the join link and checkout refuse. Teachers may still add one person by hand (a late admission) — `addStudents` refuses only `full`.
- **After the end:** the batch moves to "Past" in the learner's My learning (M19) and in the batches list; lessons, recordings, results and certificates stay readable, because they are the learner's records and the learner may have paid. No new live class may be scheduled after the end day ("This batch ends on 30 Jun 2027. Pick an earlier day."). Ending access ("validity") is §19 Q2.

| phase | active | limit | joinState |
|---|---|---|---|
| running | 4,000 | 50,000 | open |
| soon | 0 | 50,000 | open |
| ended | 10 | 50,000 | ended |
| running | 50,000 | 50,000 | full |
| running | 1,000 | 1,000 | full |

`enrolmentLimit(modules)`: 1,000 (`MAX_ENROLLMENTS`) when any of `WHOLE_CLASS_MODULES` is on, `structure`, `evaluation`, `outcomes`, `projects`, `engagement` and `live`, whose readers load a whole class; else 50,000 (`MAX_RUN_STUDENTS`). Vectors: `['core','courses','batches']` → 50,000; each of the six → 1,000. Neither the superadmin's switch of modules nor a change of kind turns one of the six on while a run of the workspace holds more than 1,000 ("Physics 2027 has 4,212 students. Engagement takes at most 1,000 in a batch.").

Why 50,000: the press figure for the largest Indian classes is 60,000–100,000 (`video-live-and-hosting-cost.md` §3, unverified), but every whole-run worker read below stays small at 50,000 (a `distinct` of 50,000 ids is about 1 MB of a 16 MB document), the finalize job pages it, and a larger batch can be split. §19 Q3.

### 10.2 Shared files — `lib/domain/uploads.ts`

`filesToDelete(released, held)` → the released keys whose upload no lesson still holds. A video's frame (`<uuid>-frame.jpg`) belongs to the video's upload, and stays or goes with it. The video's package is `media/deletePackage`'s (M22 §8).

| released | still held by some lesson | deleted |
|---|---|---|
| `…/A.mp4`, `…/A-frame.jpg`, `…/T.jpg` | `…/A.mp4` | `…/T.jpg` |
| `…/A.mp4`, `…/A-frame.jpg` | — | both |
| `…/N.pdf` (a note) | `…/N.pdf` (another batch's note) | — |
| `…/A.mp4` | `…/A-frame.jpg` only | — |

Why a delay of 10 minutes before the check: a copy reads the source's lessons, then commits; a deletion committed between the read and the commit would otherwise remove a file the copy is about to hold. A copy takes under a second; the job re-reads the lessons when it runs.

### 10.5 Places in a series

M20b §10.4, unchanged: `lib/domain/series.ts`. `rankAll` (`lib/domain/results.ts`) sorts once instead of comparing everyone with everyone.

Measured on the development laptop with its own database (T7): the standings of a series of 5 tests given to a batch of 50,000 take 2.9 s and at most 0.3 GB more memory, and all 50,000 places equal those of the plain rule (everyone above, plus one). The results of one test of 90 questions with 50,000 answer sheets take 12 s and 0.35 GB more, and never hold the worker up for more than 0.1 s; before, 30,000 sheets took 1.3 GB and held it up for 3 s.

### 10.6 Reminders — `lib/domain/reminders.ts`

`reminderWindows(now)`: a check announces the classes that start after `now` and within 15 minutes, and the tests that opened in the hour up to `now`. The check runs every five minutes and claims what it announces, so a class is told 10 to 15 minutes ahead, one scheduled less than 15 minutes ahead at the next check, and one whose start has passed never.

| class starts | checked at | told |
|---|---|---|
| 18:00 | 17:44 | no |
| 18:00 | 17:45 | yes |
| 18:00 | 17:50 | yes |
| 18:00 | 18:00 | no |

| test opens | checked at | told |
|---|---|---|
| 10:00 | 09:59 | no |
| 10:00 | 10:00 | yes |
| 10:00 | 10:59 | yes |
| 10:00 | 11:00 | no |

The two e-mails that remind (the morning's, and M20b's of the evening before a test) go only to members whose `reminderEmails` is not off. What the app shows goes to everyone.

`dayItems(day, classes, tests)`: the classes that start on the IST day, and the tests that open or close on it, each with the times that fall on the day, in their order. Vector, day 2027-01-11: a class at 2027-01-11 18:00 IST → in; at 2027-01-12 00:10 IST → out; a test 2027-01-11 10:00 to 13:00 → in once, with both times; a test 2027-01-04 to 2027-01-11 23:59 → in with its closing; a test open from 2027-01-10 to 2027-01-12 → out. A test that opens that day and was told the evening before (M20b, TST-08) → out; one told last week that closes that day → in. The caller passes only scheduled classes and published tests, and of those only what is still ahead at that moment: a class of 6:30 is not in the 7:00 e-mail, and a test that opened at 6:00 is in it only if it closes that day. A run with no item sends no e-mail.

### 10.7 The rows of a list — `lib/schemas/runs.ts`

`AddStudentList`, one line a row. Not built: `parseInviteCsv`, with its `name` column; the sheet has the one column it has had since M20, and a new student gives their name when they accept.

| Input | Result |
|---|---|
| an empty line, `Asha@Example.com`, an empty line, `jee27-014` | `[{ row: 2, person: 'asha@example.com' }, { row: 4, person: 'JEE27-014' }]` |
| `asha@example.com`, `ab1`, `ASHA@example.com` | rows 1 and 2; the third is the first again |
| `asha@example.com`, an empty line, `ravi@gmail` | refused: "Row 3: “ravi@gmail” is not a full e-mail address." |
| nothing but empty lines | refused: "Add at least one e-mail address." |
| 10,001 people | refused: "A list has at most 10,000 people. Split it in two." |

`inviteState(invite, now)` (`lib/domain/runs.ts`): `finished` once `finishedAt` is set; otherwise `running`, and `stopped` when nothing was written for more than 30 minutes (the job tries again within four).

## 11. Security, privacy and abuse

- **Scoping.** Every new collection is tenant-owned. Every function checks the run (`offeringAccess`, `roomAccess`) and, for batch staff, `can(viewer, permission, { batchId })`; lists use `scopeFilter`. A scoped person creating a batch is refused (FORBIDDEN). The file route now finds lessons by key but only inside the viewer's workspace (M19's key prefix check stays), and only allows a run the viewer reaches.
- **Rate limits** (`lib/rate-limit.ts`): `invite-ws` (M19) counts new people invited.
- **Spam through invites.** An invitation names a workspace a stranger chose; M19's `invite-ws` limit (Institute 10,000 a day) caps it, and the superadmin sees invite counts (M19 console).
- **Personal data.** A CSV's rows live only in the job payloads (removed with completed jobs, `removeOnComplete`) and in up to 200 failure lines, kept on the invite document, which is deleted 90 days after it is made (TTL `expiresAt`, §5.4). Phone numbers are never taken from a CSV: an account's phone is its owner's (M19 §5.4).
- **Stop link.** The token is `sealData({ purpose: 'reminders', workspaceId, membershipId })` with no expiry, as someone may press Unsubscribe in an old e-mail (`sealStop`, `openStop` in `lib/auth/tokens.ts`; `getReminderEmails`, `setReminderEmails` in `lib/data/reminders.ts`). It changes only that one membership's `reminderEmails`, never signs anyone in, and shows only the workspace's name. Only a `POST` to `/api/reminders/<token>`, or a button of the page, changes anything: mail filters open every link of an e-mail, so opening this one must not. Profile's setting (`listOwnReminders`, `saveOwnReminders`) writes the signed-in person's own memberships alone, only those its form showed, and at a workspace's address only that one's.
- **Secrets.** None new.

## 12. Performance and cost

### 12.1 Query budgets (each on a declared index)

| Screen or job | Reads |
|---|---|
| Batches page | 1 count + 1 page of runs (`{ status, startsOn, _id }` or `{ courseId, startsOn, _id }`) + 1 `$group` of active enrolment counts for the 25 runs (`{ workspaceId, offeringId, status, _id }`) |
| People tab, over 1,000 students | 1 page of enrolments, 1 `$in` of its memberships and 5 counts read from indexes alone; search: 1 text search (≤ 2,000) + 1 `$in` on enrolments |
| Copy lessons | 2 run reads + 1 lesson read (≤ 300) + 2 counts + 1 insert, 1 update, 1 audit, and 1 insert for each quiz (transaction) |
| Tests, Home and the menu, for a student | 1 read of their enrolments (shared by the page), 1 of their grants, 1 of their attempts, 1 of their series; then the tests, by the indexes of `givenTo` and `chances` |
| Who takes a test, for its maker | the names of its groups, batches and people, and 1 count in the database: 0.04 s for 50,000 |
| File request | 2 lesson reads on a key index (3 for a PDF) + the reach check; for a student 1 more |

Load bar unchanged (02 §15.2): 300 requests a second with p95 under 800 ms, now with a 20,000-student batch in the load database (§15.4).

### 12.3 Capacity

- **Notices:** in-app rows for reminder kinds (`live.soon`, `test.open`) expire after 7 days instead of 90 (`notify` takes the keep time from the kind): a 50,000-student batch with a daily class writes 100,000 reminder rows a day; at 7 days that is 0.7 M rows instead of 9 M.
- **E-mail:** at most one reminder e-mail per learner per batch per day with something on it: a batch with a daily class costs 30 × $0.10 ÷ 1,000 = $0.003 per learner-month (SES, note §5), against the model's $0.0004 for 4 e-mails (02 §15.3). The stop link lowers it.
- **Worker:** a 10,000-row invite is 20 jobs of 500; a 50,000-student finalize is 50 transactions of 1,000; a series of 50 tests for 50,000 learners streams 2.5 M counted attempts once per results release.

## 13. Migration and rollout

- **Existing data.** Runs made before M23 have no dates: they show "No dates" and behave as `running` with no end. University runs (M24) are unaffected; `batches` stays off for Individual. Recordings stay MP4. No document is rewritten.
- **Indexes.** `npm run db:indexes` builds the new ones over what exists, online. It runs on the server before the web starts, as in every deploy (03 §8.5).
- **Deletes.** From T5 every lesson file deletion goes through the release job; an object kept by mistake costs storage only, while an object deleted by mistake loses a lesson, so the delay errs toward keeping.
- **Order of release.** One release. T5 releases files through the worker before copying exists, so no copy can lose a file.
- **Switching back.** The superadmin turns `batches` off for a workspace: its runs stay (M20). Reminders: reverting T9 stops them; nothing else reads their marks.

## 14. Tasks

Database → backend → frontend → tests. One commit per task on `main`. Before T1, read 02 §6–§7, 03 §2–§4, 04-UX, M19 §5–§6 and §10, and the M20–M22 files for the names this file assumes (§19 Q9–Q11).

| # | Task | Main files |
|---|---|---|
| T0 | Documents: D34, INS-04 to M23b, the list above | `docs/` |
| T1 | Rules as pure functions with hand-worked cases: a batch's phase, joining, its limit, which files may go, reminder times, the day's items; `rankAll` | `lib/domain/{runs,reminders}.ts` (new), `uploads.ts`, `results.ts` |
| T2 | Data: a run's `startsOn` and `endsOn`; `runinvites`; a question's `second`; `reminderEmails`; the "already reminded" marks; the indexes | `lib/models/**`, `lib/schemas/**` |
| T3 | Large runs: `enrol`; lists read page by page; notices to a whole run sent by the worker; the limits | `lib/data/enrolment.ts` (new), `classroom.ts`, `assessments.ts`, `results.ts`, `completion.ts`, `orders.ts`, `checkout.ts`, `join.ts`, `courses/actions.ts`, `worker/jobs/**` |
| T4 | Batches: create, edit, list; a person limited to batches; **Sell this batch** | `lib/data/runs.ts`, `app/(app)/batches/actions.ts` (new), `lib/auth/access.ts`, `lib/data/people.ts`, `people/actions.ts`, `selling/actions.ts` |
| T5 | Shared files, then **Copy from another batch** | `content/actions.ts`, `lib/data/content.ts`, `app/api/files/[...key]/route.ts`, `worker/jobs/compute.ts` |
| T6 | Adding thousands: rows in groups of 500 through the worker, progress, the rows that failed; the join link after the end | `people/actions.ts`, `lib/data/invitations.ts`, `worker/jobs/**` |
| T7 | A test or a series for batches; places for 50,000 | `lib/auth/access.ts`, `lib/data/{assessments,series,members,test-people}.ts`, `tests/actions.ts`, `tests/series/actions.ts`, `worker/jobs/{compute,series-summary,taken-out}.ts` |
| T8 | Two languages, server side: the bank, the paper, the edge service, results and the student app's API | `lib/models/assessment.ts`, `lib/data/{questions,papers}.ts`, `lib/schemas/sitting.ts`, `edge/**` |
| T9 | Reminders and the stop link | `worker/**`, `lib/integrations/mail.ts`, `lib/domain/email-templates.ts`, `app/(auth)/r/[token]/` (new) |
| T10 | **Mock-ups**, approved by the owner before T11: Batches and its forms, a batch's Overview, Copy lessons, adding thousands with progress, batches in **Who takes it**, a question in two languages and the student's switch, reminder settings; phone, tablet, laptop | — |
| T11 | Batch screens | `app/(app)/batches/page.tsx` (new), the run's Overview, Content, People and Selling pages, `components/app-nav.tsx` |
| T12 | Test and language screens | `components/who-takes-dialog.tsx`, `question-dialog.tsx`, `assessment-runner.tsx`, `app/(attempt)/take/take.tsx`, results pages |
| T13 | Reminder settings in Profile, and the stop page | `app/(app)/profile/`, `app/(auth)/r/[token]/page.tsx` |
| T14 | Browser journeys and the load test | `tests/e2e/batches.spec.ts`, `tests/load/big-batch.js` (new), `scripts/seed-load.ts` |

## 15. Tests

### 15.1 Unit (Vitest, beside the code)

Every vector of §10: `runPhase`, `joinState`, `enrolmentLimit`, `familyOf` and `toDelete`, `reminderAt`, `dayItems`, `AddStudentList`, `inviteState`.

### 15.2 Integration (Vitest, MongoDB, Redis; adapters mocked)

- **Isolation (M19 rule):** every new DAL function (`listRuns`, `getRunFacts`, `getLatestInvite`, the series readers) called by a member of workspace A never returns a record of workspace B with the same course codes, e-mails and batch names; the file route refuses a key of B.
- **Batches:** create with a scoped membership → FORBIDDEN; dates out of order → VALIDATION; scoped Support lists only their batches' people and resets only them. T11: a page that holds the last batch on now and the first ended one shows each once; who keeps, opens and staffs a batch; the batches one may be filled from; teachers changed by someone limited to that batch, and refused in another; the public page open, ended and full (`batches.test.ts`, `run-invites.test.ts`, `store-public.test.ts`).
- **Copy:** 84 lessons copied with the same keys; the target's limits enforced; deleting the source lesson leaves the object (release job run with the copy present) and the copy's student downloads it through `/api/files`; deleting both copies deletes the family after the job.
- **Media:** a copy made with `transcode: 'pending'` becomes ready when the job finishes.
- **Invites:** a list of 1,200 is added in 3 groups; counts add up; an ended, locked or full batch, the free limit and the `invite-ws` limit refuse before anyone is written to; the same list again adds nobody (`already`); a job that fails half way, or runs twice at once, adds and tells nobody twice.
- **Large runs:** with 20,000 enrolments, `listRoster` reads 25 rows; `tellStudents` no longer reads the roster in the action; finalize writes 20,000 rows in 20 transactions and, interrupted after 7, resumes without counting engagement twice.
- **Tests for a batch:** given to batch B, its students may take it and those of another batch may not; leaving the batch before starting ends it; a series for two batches ranks both together, someone in both once; one by one (`assessmentAccess`) and all at once (`takersAmong`) give the same people; the batches offered, in their order and within the giver's reach; how many can take a test, each once; a learner's schedule across two pages (`batch-tests.test.ts`, `sittings.test.ts`).
- **Two languages** (`two-languages.test.ts`, `pack.test.ts`, `sittings.test.ts`): the paper carries both, the key is one, and the marks are the same whichever was read; nothing in the second text, nor its order, tells an answer; the bank, a copy and a drawn paper keep it. That a question without one shows its first is a pure rule (`lib/domain/languages.test.ts`).
- **Reminders** (`reminders.test.ts`): a class or a test is told once, and again after it moved; not one that was called off, closed, is no longer due, or of a module that is off; a suspended workspace reminds nobody, and no workspace is given another's. The morning e-mail goes once per learner per batch with items, past the first 500 too, and not to a learner whose `reminderEmails` is false. The link and the mailbox's own button turn it off without a session, and on again; opening it changes nothing. Profile lists the places a person learns or is a guest at, not where they teach, and changes nobody else's and no place the form did not show.

### 15.3 End to end (Playwright)

- `batches.spec.ts`, three journeys in the fixtures' institute: a batch made from an earlier one, joined by its link in a second browser and closed by its end date, with Profile's reminder setting (J1, J2, J4, J9); sixty addresses added by the worker, the one it could not add named, and a test given to that batch and taken by one of them (J3, J8); someone at the front desk limited to one batch, who sees it and its students alone (J5).
- `two-languages.spec.ts`: J10: a quiz written in English and Hindi, taken in Hindi with a reload and a change of language on the way, marked once and read in both.
- `ux.spec.ts` (M20): a role of its own, the owner of an institute, opens `/batches`, a batch's pages and each M23 modal at 1366×768 and 360×800.

### 15.4 Load (k6)

- `tests/load/big-batch.js`: one run of 20,000 students in the load database (`seed-load.ts --batch 20000`). Those who run it open People (by page and by name), its Overview, the batches and its tests at 20 requests a second, beside the students' pages of `pages.js` at 300, half of them this batch's: p95 under 800 ms for each kind, errors under 0.5 %. Live is not opened: a workspace with live classes holds 1,000 a batch until M23b.

## 16. Acceptance criteria

| Id | Criterion | Checked by |
|---|---|---|
| AC-M23-01 | An Institute admin creates a batch with three filled-in fields and lands in it; a scoped person cannot create one | e2e `batches` J1; integration |
| AC-M23-02 | After its end day a batch refuses invites, its join link and checkout, shows under "Past", and its learners still open its lessons and results | integration; e2e |
| AC-M23-03 | A membership scoped to two batches sees and acts on those two only, in Batches, People and resets | integration; e2e J5 |
| AC-M23-04 | Copying a batch's lessons gives the same keys; deleting a lesson in either batch never removes a file the other uses; both deleted, the files go within the release delay | integration |
| AC-M23-05 | A copied lesson's video, notes and thumbnail open for a student of the copy and not for a student of neither | integration on `/api/files` |
| AC-M23-06 | A 10,000-row CSV is checked in the action (row errors, all or nothing) and processed in the worker with correct counts and up to 200 failure lines | integration; manual J3 |
| AC-M23-07 | A run holds up to 50,000 students (1,000 with engagement, projects, evaluation or outcomes on); People, Overview and the lists read a page at a time; no action reads a whole roster (Live and the attendance sheet of a larger batch: M23b) | integration; `big-batch.js` |
| AC-M23-13 | A test and a series given to a batch are taken by its students alone, and places for a batch of 50,000 equal M20b §10.4 | integration; e2e `batches` (a test) |
| AC-M23-14 | Reminders: in-app 15 minutes before a class and when a test opens; one morning e-mail per learner per batch on days with items; the stop link works without signing in | integration; Mailpit |
| AC-M23-15 | Every M23 screen follows 04-UX: details read-only with Edit; New and Edit in modals of at most 8 fields that do not scroll at 1366×768; rows open side panels; controls as §7 (dropdowns, date pickers, checkboxes, drop area; no pill chooses anything); one main button named by its action; main content and button visible without scrolling at 1366×768 and 360×800 | `ux.spec.ts`; checklist step 8 |
| AC-M23-16 | The load bar holds with a 20,000-student batch | k6 output in `PROGRESS.md` |
| AC-M23-17 | Isolation: no M23 function returns another workspace's record | `npm run test:integration` |

## 17. Validation checklist

A person signs off each step in `PROGRESS.md`.

1. As superadmin, set a test workspace to Institute; **Batches** appears in its menu; an Individual workspace has none.
2. Create a course and two batches ("Morning", "Evening") with dates; edit Evening's end date to yesterday: it moves to Past, its join link says "This batch has ended", its learners still open lessons.
3. Upload two videos and a PDF to Morning; copy into Evening; open the same lesson in both as students; delete it in Morning; after ten minutes it still plays in Evening; delete it in Evening; after ten minutes its objects are gone from the bucket.
4. Invite a CSV of 1,000 test addresses (`example.com`) with three broken rows: see the row errors; fix, upload; watch the progress; open the failure panel; read one invitation and one "added" e-mail in Mailpit.
5. Open the join link in a private window, sign up and join; turn the link off and try again; make a new link and check the old one fails.
6. Give a Support person two batches; sign in as them; they see only those batches' people and can send a reset link only to them.
7. Give a three-test series to a batch, release results; compare the places with a hand calculation by M20b §10.4. Read one test in Hindi, then in English.
8. **UX (04-UX):** on every M23 screen at 1366×768 and on a 360×800 phone: details are text with **Edit** (UX-01, UX-02); New batch, Edit batch, Copy lessons, Invite students and Add students are modals that do not scroll (UX-04, UX-05); rows open side panels (UX-12); dates use date pickers, courses and batches use dropdowns, the copy option and reminder settings are checkboxes, the CSV is a drop area, and no pill is clickable (UX-15, UX-16); one main button per screen named by its action (UX-25); the main content and button show without scrolling (UX-21); dropping a student offers Undo (UX-27); empty states say what to do (UX-28).
9. Check Mailpit on a day with a class: one "Today in <batch>" e-mail; click the stop link signed out; no e-mail the next day; in-app reminders still arrive.
10. Read the k6 results in `PROGRESS.md`.

## 18. Risks

| Risk | Mitigation |
|---|---|
| A file deleted while another batch uses it | Reference check in the job, after a delay, on indexed keys; integration tests; deletes err toward keeping |
| Whole-roster reads left somewhere | §8.2's list from a code search of `Enrollment.distinct` and `MAX_ENROLLMENTS`; the 1,000 limit stays where module readers need it; `big-batch.js` |
| Reminder e-mail cost and spam complaints in big batches | One per batch per day; one-click stop; List-Unsubscribe headers; in-app reminders free |
| Notification rows grow with big batches | 7-day life for reminder kinds |
| A course sells the wrong batch, or one that ended | `sellBatch` accepts only an open batch of the listing's course; checkout refuses an ended or full one; join links refuse sold batches (§8.1, §8.4a) |
| Two meanings of "batch" in code | New code says "run"; §19 Q7 renames the university model in M24 |

## 19. Open questions

| # | Question | For | Recommendation | Blocks |
|---|---|---|---|---|
| Q1 | May an institute take learners' payments into its **own gateway account** (payments note §8, option c: the platform never touches the money, no section 52 TCS, the institute's GST and invoices stay its own), with the platform billing its fee to the institute? | @owner, with the accountant | Not at launch. Sold batches go through M21 as platform-seller (D12). An institute that collects its own fees enrols students by invite or link (built here) and pays nothing per sale. Revisit when a GST-registered institute asks; it needs a per-workspace payment configuration with stored secrets, invoicing of the platform's fee to the institute, and a decision on how the fee is measured without seeing the sale | Nothing in M23. A "pay the institute" checkout is a new milestone |
| Q2 | Should a learner lose access some time after a batch ends ("validity", common in coaching)? | @owner | No by default: records and results stay the learner's, and ending access needs published terms (payments note §5). If institutes ask, add "Access ends N days after the batch ends" per batch as a Could | Nothing; M23 keeps access |
| Q3 | Is 50,000 students per batch enough, and should a bulk invite file be 10,000 rows (M19's `invite-ws` gives an Institute 10,000 new invitations a day)? | @owner | Yes to both; a larger group is split into batches; the superadmin may raise `invite-ws` for one workspace | Nothing |
| Q4 | **WhatsApp reminders** through the workspace's own account (INS-06 Should): build the adapter now or wait? | @owner | Wait. It needs per-workspace credentials stored encrypted (today every secret is an environment variable, 03 §5.6), Meta onboarding per workspace (a pasted token or becoming a Meta Tech Provider for embedded sign-up), approved utility templates, and learners' phone numbers with their opt-in (accounts' phones are optional, M19 §5.4). E-mail and in-app are built | INS-06's WhatsApp half, recorded as not built |
| Q7 | Two meanings of "batch": the university intake (`lib/models/batch.ts`) and the institute's batch (a run) | @dev (M24) | Rename the university model to `Intake` in M24 (collection `intakes`, `Membership.batchId` → `intakeId`, `listBatchesForSelect` → `listIntakesForSelect`). `Membership.scope.batchIds` (M19) keeps run ids. M23's new code says "run" everywhere except the module key, the permission key and screen words | Nothing in M23 |
| Q8 | Copy a batch's **tests** with its lessons, dates moved by the gap between start dates? | @owner | Yes, as a Could after M23: it makes re-running a test series one step | Nothing |
| Q10 | Which modes count as a series' tests? | @dev | Settled in M20b §10.4: `written_test`, `coding_test`, `lab_test` | — |
| Q11 | A course with several open batches: should the course page let a buyer choose one (M21 sells one run per listing, `listings.offeringId`, and leaves "more than one run sold per course" to M23)? | @owner | Not now: `sellBatch` (§8.1) moves the course page to the next batch in one click. A choice at checkout adds a field to M21's checkout, order and refund; build it when an institute sells two batches of one course at once | Nothing in M23 |
| Q13 | A second language for a section's title and passage: a comprehension question in Hindi needs its passage in Hindi | @owner | Yes, right after M23 if teachers write such tests. Until then a passage can hold both languages, one under the other | Nothing in M23 |
| Q14 | Someone in one batch of a course opens its page while another batch is on sale: may they buy that one too? | @owner | Yes, as built: a student repeating the year buys the next batch. The other answer, refusing while any batch of theirs still runs, needs every batch to have a last day | Nothing |
| Q15 | A lesson hidden after a report (M21, STO-21) is hidden in its own batch. Copies made of it before, with the same video or PDF, stay where they are. Should hiding one hide them all? | @owner | Yes: a report about a video is about the video. Hiding and showing would then go by the file, across the workspace | Nothing; copying already leaves a hidden lesson behind |
