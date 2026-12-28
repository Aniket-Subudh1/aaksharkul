# M20b · Tests on their own

| | |
|---|---|
| Depends on | M19 (every workspace's address, sign-in by code or ID and PIN, `viewer.staffId`, the 28 permissions), M20 (`courses` as a module of its own, groups, notices, the brand, `SidePanel`, seeing a test as a student) |
| Requirements | TST-01 … TST-08 (01 §12.2b) |
| Decisions | D20 (the teacher picks courses and tests, only courses, or only tests), D24 (what is not planned), D1 (records stay live), D3 (proved by load tests) |
| Cases | `05-CASES.md` §5 (T1 to T14), P11, S12 |
| Modules | `tests` (01 §6.3) is reshaped: a test belongs to the workspace, not to one person. `courses` can be off from here on |
| Permissions | `tests.manage` and `bank.manage` (added in M19 T8) take effect |
| Collections | New: `papers`, `testseries`, `seriesresults`. Changed: `assessments` (`givenTo`, `helperIds`, `corrections`, `chances`; up to 200 questions), `submissions` (the paper becomes references; `chanceId`), `testgrants` (`seriesId`, `linkId` optional, `by`), `questionBank` (`shared`), `notifications` (three kinds) |
| Routes | New: `/tests/series`, `/tests/series/[seriesId]`. Changed: `/tests`, `/tests/[aid]` and everything under it, `/tests/bank`, `/home`, `/settings`, `/signup` step 3, the modal "Create a workspace", `/t/[token]`, the attempt pages. Removed: — |
| Packages | — |
| Env vars | — |
| Components | — (the choice of who takes a test is inline in its one page; `PeoplePicker` and `SidePanel` are reused) |

## 1. Goal

Some customers will never teach a course here. They run tests: a coaching centre with mock tests every Sunday, a school with its term papers, a company hiring. After M20b they choose **Only tests** when they make their workspace, and nothing about courses appears anywhere, for them or for their students. A teacher who never sets a test outside a course chooses **Only courses**, the other way round.

A test stops being one teacher's private thing. It is given by name to everyone, to groups or to chosen students, not only passed round as a link. Colleagues with the right permission run it when its author is away, helpers watch and mark it, and one question bank is shared. When an answer key turns out to be wrong, the teacher puts it right and every answer is marked again, with each change in the activity log. A paper holds 200 questions. A student who was ill gets a second chance on their own date. A **test series** is a thing of its own: tests on a timetable with one summary of results. And 5,000 students can press **Start** in the same minute.

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| R11 | "they can only use the platform to conduct tests only not any lms feature" | TST-01 |
| R12 | "find all the possible cases , scenario" | `05-CASES.md` §5; each row has its place here |
| D20 | "Teacher picks when creating"; then "look it could be only course aswell" | One choice with three answers, courses and tests chosen at first; changed later in Settings |
| `creator-and-coaching-market.md` §4 | Institutes ask for test series without caps; Learnyst caps mock tests at 50 to 200 by plan; unlimited tests sell for under Rs 1,000 a year | No limit on tests or series by plan |
| [NEET's pattern](https://www.aakash.ac.in/neet-exam-pattern) | 180 questions, all compulsory, 200 minutes | 200 questions a test (TST-05) |
| `product-and-usability-evidence.md` §1 | A quiz or a test with a simple score is core; most advanced features are unused | One page for a test, with what is needed on it; corrections and second chances are in its ⋮ menu |
| 03 §5.9 | "An attempt's questions are its own paper: a later edit … changes no attempt" | A correction is a record of its own, applied when marking; it never rewrites what a student was shown |
| AGENTS.md law 7 | Every change to a mark is written to the audit log; locked marks do not change | One audit row for every attempt whose marks change; refused while marks are locked |

Facts from the code (17 Dec 2026; read again on 19 Dec 2026, after M20, and corrected):

- A standalone test has `offeringId: null` and belongs to `ownerIds` (`lib/models/assessment.ts:147-149`); only its owners manage it and only a `TestGrant` lets anyone take it (`assessmentAccess`, `lib/auth/access.ts:305-328`, which answers `manage`, `oversee` or `take`). `listTests` shows a teacher only their own (`lib/data/assessments.ts:315-372`). `tests.manage` and `bank.manage` are permissions (`lib/schemas/permissions.ts:23-24`) that nothing checks yet.
- A grant needs the link it came through (`lib/models/test-grant.ts:9`).
- Once anyone has started, every change to a question is refused (`questionsFixed`, `app/(app)/courses/[offeringId]/assessments/actions.ts:79`, asked in 7 places).
- An attempt holds a full copy of its paper, answers included (`lib/models/submission.ts:84-88`, `:154`). Eight files of the application read it, in about forty places, besides the seed and four test files. At 3 KB a question, 200 questions are 600 KB in every attempt and 3 GB for 5,000 students.
- `ASSESSMENT_LIMITS.items` is 100 (`lib/schemas/assessment.ts:92`). A question's text may be 100 KB, and a MongoDB document at most 16 MB.
- The order of an attempt's questions and options comes from its id, so the same attempt always gives the same paper (`buildPaper(source, seed)`, `lib/data/papers.ts:136`).
- Starting an attempt that draws from the bank raises `usedCount` on every drawn question inside the transaction (`attempt/actions.ts:134-135`): when thousands start together they all write the same few hundred documents.
- A bank question belongs to a course or to one person, "exactly one of `courseId` and `ownerId`" (`lib/models/bank-item.ts:5-11`).
- Extra minutes for a person and minutes for everyone exist (TP-07); another date for one person does not.
- `testStats` works out ranks, percentiles and the analysis again from the attempts whenever it is asked (`worker/jobs/compute.ts:512`), so after a correction it only has to be asked.
- The attempt's total is `totalOf` (`lib/data/attempts.ts:59`), over the pure `attemptTotal` (`lib/domain/grading.ts:123`). `lib/domain/attempts.ts` and `grading.ts` exist; `corrections.ts` and `series.ts` do not.
- The job worker must never reach `next/*` (`lib/outside-next.test.ts`), and it imports `lib/data/attempts.ts`. What that file uses of `lib/data/papers.ts` therefore cannot import `next/cache`.
- Two readers ask the database for fields of each question that an attempt will no longer hold (`type`, `coIds`, `answer`): `testStats` (`worker/jobs/compute.ts:548-575`) and `lib/data/attainment.ts:44-111`.
- `lib/models/person-fields.test.ts` allows a model one unique index on the field that names a person; `scripts/sync-indexes.ts` lists every model, and the index names it retires, by hand. `components/notification-list.tsx` must name every kind of notification, or it does not compile.
- There is no `app/(app)/tests/[aid]/actions.ts`: the actions of a test, in a course or on its own, are in `app/(app)/courses/[offeringId]/assessments/actions.ts`.

## 3. Scope

### In

| Id | What is built |
|---|---|
| TST-01 | **What will you do here?** when a workspace is made, with three answers; **Change** in Settings; a Home for a workspace with only tests, for the teacher and for the student |
| TST-02 | **Who takes it**: everyone, groups, chosen people, or whoever has the link; batches in M23 |
| TST-03 | `tests.manage`; helpers on a test; the workspace's question bank beside one's own |
| TST-04 | **Put an answer right**: another answer, full marks for everyone, or the question left out |
| TST-05 | 200 questions; a paper stored once instead of in every attempt |
| TST-06 | **Give a second chance**, to people or a group, with dates of its own |
| TST-07 | Test series: made, given, taken, and summed up |
| TST-08 | 5,000 starts in a minute, measured; the day before, students are told to sign in early |

### Out

| Out | Why |
|---|---|
| Selling a test or a series | M21 (STO-15) |
| Giving a test or a series to a batch, ranks across 50,000 | M23 (INS-05); `givenTo.batchIds` is in the model from here |
| A question in two languages | M23 (INS-07) |
| Practising one's mistakes; a report for parents; paper tests read by machine | Not chosen, or nobody asked (01 §10.2) |
| Other questions for a second chance | The same test. One that draws from the bank gives other questions by itself |
| Copying a series with its dates moved | M23 Q8 |
| A leaderboard across a series | 01 §10.2. A student sees their own place |

## 4. Journeys

### J1 · What a workspace is for (typed: the name, as before)

1. Step 3 of signing up, and **Create a workspace**: under **Workspace name** three radio cards, **What will you do here?**: "Courses and tests" (chosen), "Lessons, live classes, quizzes and tests. You can sell them." · "Only courses", "Lessons, live classes and the quizzes inside them. No separate tests." · "Only tests", "Tests and test series, nothing about courses. You can sell them too." Under them: "You can change this later in Settings."
2. With "Only tests" the Owner lands on a Home that says **Make your first test** with **New test**. The menu: Home, Tests, Meetings, Students, Settings, Activity log.
   With "Only courses" Home is M20's, and Tests, the shared question bank and test series are in no menu; quizzes and assignments inside a course are there as before.
3. Later, Settings → **Workspace** → **What you do here: Only tests** · **Change** (the Owner), the same three radio cards. Adding something: at once, "Courses are in the menu now." Taking courses away: "Courses go out of sight. Nothing is deleted, and they come back when you change this again." Refused while students can open a course: "34 students are in 2 courses. Take them out first." Taking tests away: the same, refused while a test is open: "Unit Test 3 is open until 1:00 PM. Try again after it closes." (from M21 also while someone's paid access to a test or a series runs).

### J2 · Giving a test (typed: 0 to 1)

1. On a test's page, section **Who takes it** · **Edit** → modal: radio buttons **Everyone in Asha's Physics Classes** · **Groups and people I choose** · **Only people with a link**. The second shows the groups as checkboxes and a search box with checkboxes for people, or **Paste a list** (e-mails or IDs, one per line). Links stay a section of their own, and may be used beside any of the three.
2. "48 students can take it." **Save changes**.
3. Publishing tells them, in the app and by e-mail: "Unit Test 3 is on Sunday 10 Jan, 10:00 AM to 1:00 PM." At six in the evening of the day before: "Tomorrow at 10:00 AM: Unit Test 3. Sign in once today on the phone or computer you will use, so you do not wait for a code tomorrow."
4. Someone put in a group later has its tests from that moment; someone taken out loses those they have not started, and keeps the results of those they took.

### J3 · Running a colleague's test

1. On **Tests**, someone with `tests.manage` sees every test, with **Whose** (dropdown: Everyone's, Mine) and the maker's name on each row. They change, watch, mark and publish any of them.
2. Section **Helpers** · **Edit**: people picked from those who work here, at most 50. A helper finds the test under **Tests**, watches it live, gives minutes, and marks. They cannot change questions, see who made the links, or publish results.

### J4 · Putting an answer right (typed: 1, the reason)

1. Results are out; a student points out that question 14 is wrong. On the test's questions, question 14's ⋮ → **Put it right**.
2. Modal, the question shown as text, three radio buttons:
   - **The right answer is another, or more than one is right**: the answer fields of that kind of question, filled with today's key. For a single choice, several options can be ticked: "Any of these is right."
   - **Give everyone the marks**: also to those who left it.
   - **Leave the question out**: "The test is then out of 176 marks instead of 180."
   Then **Why? (your students see this)**.
3. **See what changes** → "312 answers are marked again: 148 students gain marks, 9 lose some." **Mark everyone again**.
4. A minute later: "Marked again at 4:10 PM. 157 totals changed." Each student whose total changed gets a notice: "Unit Test 3: your marks changed from 142 to 146. Question 14 was put right." On everyone's result the question has a line "Put right on 12 Jan: more than one answer was right."
5. The same menu then offers **Take this back**, which marks everyone again as before.
6. In a course whose marks are locked: "This course's marks are locked. Unlock them first; a reason is asked."

### J5 · A second chance (typed: 0 to 1)

On the test's page ⋮ → **Give a second chance**: **Who** (groups or people), **Opens** and **Closes**, **Reason (optional)**. "Riya can take it once more, from 12 Jan 4:00 PM to 7:00 PM." If results are out: "The results of this test are out, so its answers may be known." Riya gets a notice; the test stands on her Home. Her attempt counts by the test's own rule, best or last. Results that go out by themselves wait until the last second chance has closed.

### J6 · A test series (typed: the name)

1. **Tests** → tab **Series** → **New series**: **Name** ("NEET 2027 mock tests"). It opens on its page.
2. **Add tests**: search with checkboxes over the workspace's tests. They stand in the order of their dates. **Who takes it**, as J2, gives every test of it.
3. **Publish series**. Students see it on **Tests** and on Home: the timetable, the next test, and after each result their own standing: "Overall 71.5 % · Place 312 of 2,130 · 9 of 10 taken · Best 84 %."
4. The teacher's **Results** tab on the series: the students in order of place, searchable, a row opening a side panel with that student's tests.

### J7 · A student where there are only tests (typed: 0)

Home: the next test, large, with its day and time, the minutes it takes and **Open**; "Open now" when one is; then the tests to come, the series they are in, and the last results. The menu: Home, Tests, and Meetings when there is one. Nothing says "course" anywhere.

### J8 · The question bank of the workspace

**Tests** → **Question bank**: a switch of two radio buttons, **Mine** and **Shared**. Anyone who makes tests can look at and use the shared one; changing it needs `bank.manage`. **Copy to the shared bank** on chosen questions of one's own. A section that draws from a bank says which: "Mine" or "Shared".

## 5. Data model

Every collection is tenant-owned through `tenantScoped` (M19 §5.5).

### 5.1 `assessments` (changed, `lib/models/assessment.ts`)

| Field | Type | Default | Limits and meaning |
|---|---|---|---|
| `givenTo` | `{ everyone: Boolean, groupIds: [ObjectId] ≤ 20, batchIds: [ObjectId] ≤ 20 }` | all empty | a standalone test only. Everyone means every active member with the Student role. `batchIds`: M23 §8.5. Chosen people are `testgrants` |
| `helperIds` | [ObjectId] ≤ 50 | `[]` | TST-03 |
| `corrections` | [{ `_id`, `itemId`, `kind`: `answer` \| `full` \| `leave_out`, `answer`, `blanks`, `pairs`, `accept`: [ObjectId], `reason` ≤ 300, `by`, `at` }] ≤ 50 | `[]` | `itemId` is the test's question, or the bank's for a drawn one; one for each question. For `answer`, the new key in the same fields a question has; `accept`, the options of a single choice that are right besides `answer.optionId` |
| `chances` | [{ `_id`, `userIds` ≤ 200, `groupIds` ≤ 10, `opensAt`, `closesAt`, `reason` ≤ 300, `by`, `at` }] ≤ 50 | `[]` | TST-06 |
| `sections.draw.from` | `'own' \| 'shared'` | `'own'` | `own` is the course's bank, or the owners' for a standalone test |
| `reminderSentAt` | Date | null | the notice of the day before (TST-08) |

`ASSESSMENT_LIMITS.items` becomes 200, with `ASSESSMENT_LIMITS.bytes` = 12,000,000: adding a question that would take the document past it is refused, "This test has become too long to keep. Shorten a question, or split the test." (measured with `calculateObjectSize` of the `bson` that Mongoose already uses). `maxMarks` leaves out what a correction left out.

Indexes added: `{ workspaceId: 1, 'givenTo.everyone': 1, closesAt: -1 }` (partial on `true` until M23, which found that a student's list then read no index); `{ workspaceId: 1, 'givenTo.groupIds': 1, closesAt: -1 }`; `{ workspaceId: 1, helperIds: 1, closesAt: -1 }`; `{ workspaceId: 1, offeringId: 1, closesAt: -1 }` (every standalone test, for `tests.manage`).

### 5.2 `papers` (new, `lib/models/paper.ts`)

What was asked, kept once. A document is never changed.

| Field | Type | Meaning |
|---|---|---|
| `assessmentId` | ObjectId | |
| `bankItemId` | ObjectId, optional | set when this is one drawn question |
| `hash` | String | SHA-256 of the questions as stored |
| `items` | [a question as `itemDefinition`, with its `_id` and `sectionId`] | the test's own questions together, or the one drawn |

Index `{ assessmentId: 1, bankItemId: 1, hash: 1 }` unique: two students starting at once make one document. A test whose questions change before anyone starts simply gets another.

**`submissions.paper`** becomes the list of what this attempt was given, in its order. As built (T3), smaller than first written, because four option ids alone are 74 bytes and 200 such entries would not fit in 30 KB: the attempt's own `paperId` names the paper of the test's own questions, and an entry is `{ _id, order }` for one of them, or `{ _id, paperId, sectionId, maxMarks, negativeMarks, order }` for a drawn one (`_id` is then the bank question's). `order` is this attempt's order of the options as their places in the stored question, one digit each ("2031"), left out when it is the stored order (`orderOf`, `inOrder`, `lib/domain/papers.ts`). About 45 bytes a question. `paperOf(attempts)` (`lib/data/papers.ts`) gives back exactly what `attempt.paper` was before, the full questions with the options in this attempt's order, and `withPapers(attempts)` the attempts with them, so a reader that holds the attempt changes one line. The two that ask the database for a question's fields (`testStats`, `lib/data/attainment.ts`) read the `papers` documents of their batch and join them in code. `submissions.chanceId` (optional) names the second chance an attempt was started under.

### 5.3 `testgrants` (changed)

A grant is for a test or for a series: exactly one of `assessmentId` and `seriesId`, each with its own unique partial index with `userId`. `linkId` becomes optional; `by` (ObjectId) is who gave it, for a person chosen by name. One row for each thing and person, so a series bought by 50,000 people is never one large document.

### 5.4 `questionBank` (changed)

`shared: Boolean` (default false). Exactly one of `courseId`, `ownerId` and `shared: true`. Index `{ workspaceId: 1, shared: 1, createdAt: -1 }` partial on `true`.

### 5.5 `testseries` (new, `lib/models/test-series.ts`)

| Field | Type | Required | Limits |
|---|---|---|---|
| `title` | String | yes | 3–120 |
| `line` | String | no | ≤ 200; one line for the students |
| `coverKey` | String | no | as a course's cover |
| `testIds` | [ObjectId → assessments] | yes | ≤ 200, standalone tests of this workspace; shown by their dates |
| `givenTo` | as §5.1 | yes | chosen people, and those who buy it (M21), are `testgrants` with `seriesId` (§5.3) |
| `status` | String | yes | `draft` · `published` |
| `createdBy` | ObjectId | yes | |
| `figures` | `{ took, none, averagePct, bestPct, computedAt }` | no | written only by `seriesSummary` (`seriesFigures`, §10.4); null until a test of it has its results out |

Indexes `{ workspaceId: 1, status: 1, _id: -1 }`; `{ workspaceId: 1, testIds: 1 }` (may this person take this test through a series?); `{ workspaceId: 1, 'givenTo.groupIds': 1 }`. A test can be in several series.

### 5.6 `seriesresults` (new, `lib/models/series-result.ts`)

One student's standing in one series, written only by the `seriesSummary` job.

| Field | Type | Meaning |
|---|---|---|
| `seriesId`, `studentId` | ObjectId | unique together |
| `released`, `taken` | Number | tests with results out; of those, how many the student took |
| `scored`, `maxMarks`, `overallPct` | Number | §10.4 |
| `averagePct`, `bestPct`, `averagePercentile` | Number, optional | over the tests taken |
| `recent` | [Number] ≤ 5 | percentages of the last tests taken, oldest first |
| `rank`, `of` | Number | §10.4 |
| `computedAt` | Date | |

Indexes `{ seriesId: 1, studentId: 1 }` unique; `{ seriesId: 1, rank: 1, _id: 1 }`.

### 5.7 `notifications` (changed)

Three kinds: `test.given` (given, or given a second chance), `test.tomorrow`, `test.corrected`.

## 6. Permissions and modules

| Who | What they may do with a standalone test |
|---|---|
| its maker (`ownerIds`), and anyone with `tests.manage` | everything: `manage` |
| a helper (`helperIds`) | `help`: watch, add minutes, mark, read results before they are out. Not change, correct, give, publish or make links |
| someone it was given to: everyone, a group, by name, through a link, through a published series, or who has an attempt at it | `take` |

As built (T4): `assessmentAccess` also answers `given`, which is false for someone whose only way in is an attempt they made. They see what they did, and `startAttempt` refuses another: "You are no longer in this test. Ask your teacher." Everyone means every member with the Student role; someone a link let in, and staff, are not among them (`reachedBy`). A helper also waives or restores a warning's penalty, which is marking; ending someone's attempt and writing to the takers stay with whoever manages.

`assessmentAccess` (`lib/auth/access.ts`) answers `manage`, `help`, `oversee` or `take`. `requireMark` passes `manage` and `help`; `requireManage` stays for the rest. Tests inside a course keep their rules: its teachers and assistants. Staff are looked for by `viewer.staffId` (M19 §6.5), so on the workspace's address only `take` is ever answered.

`courses` or `tests` can be off (01 §6.3). `effectiveModules` (M20 §10.1) already takes away what needs `courses`; nothing needs `tests`. What is new is who turns them: the Owner (D20), through `setUses`.

## 7. Screens

Patterns and controls from 04-UX. All are live regions: tests, attempts and results are records (02 §6.2).

| Screen | Pattern | What is on it |
|---|---|---|
| `/signup` step 3, **Create a workspace** | as built, with two radio cards | J1. The cards have a picture each, from the same artwork: the school with its lesson board, and the school with desks set for an exam |
| `/home`, teacher, only tests | page | **New test** (main). Running now (with **Watch**), to mark (a count, **Mark**), coming next, results to publish. Empty: "Make your first test. It takes a name and a time." |
| `/home`, student, only tests | page | J7 |
| `/tests` | page, tabs **Tests** and **Series** | rows: title, when, who takes it ("Everyone", "2 groups", "By link"), handed in, status label; dropdowns **Whose** (`tests.manage`) and **State**; a row opens the test |
| `/tests/[aid]` | page of sections, each read-only with **Edit** (UX-01, UX-02) | **When** · **Who takes it** · **Helpers** · **Links** · **Results**; ⋮: **See it as a student**, **Give a second chance**, **Delete** |
| the questions of a test | the full-screen builder (UX-06) | once anyone has started, each question is text with ⋮ **Put it right**; corrected ones carry a label "Put right" |
| **Put it right** | modal, two steps (UX-05) | J4 |
| **Give a second chance** | modal, small | J5; those given stand in **Who takes it** with **Take back** while unused |
| `/tests/series/[seriesId]` | page, tabs **Tests** and **Results** | J6. A student sees the timetable and their own line |
| `/tests/bank` | page | J8: **Mine** and **Shared** as two radio buttons above the filters |
| `/settings` → **Workspace** | section | **What you do here** · **Change** (Owner) |

A result page shows, for a corrected question, the line of J4 step 4 and the answer as corrected, when the test shows answers at all.

## 8. Server

### 8.1 Reads

| Function | File | Access | Notes |
|---|---|---|---|
| `assessmentAccess` (changed) | `lib/auth/access.ts` | — | one read of the test; then, only for someone who does not manage it, their grant, their groups (on the membership the viewer already carries), a published series holding it, and an attempt of theirs, together |
| `listTests(view, filter, page)` (changed) | `lib/data/assessments.ts` | `'member'` | view `own`: with `tests.manage` every standalone test, `mine` narrows; a helper's are there too. View `take`: one query with `$or` over grants, everyone, groups, series and attempts |
| `whoTakes(assessmentId)` | `lib/data/test-people.ts` (new) | `manage`, `help` | counts for the page; the list of people, ten a page |
| `getTestHome()` | `lib/data/test-home.ts` (new) | `'member'` | Home of a workspace with only tests, for either side |
| `paperOf(attempts)` | `lib/data/papers.ts` | callers check | reads `papers` by id, with no `next/*` in the file, since the job worker uses it. For a page or an action the test's own questions come from a cached read beside the student's reads in `lib/data/assessments.ts` (`cacheLife('facts')`, tag `paper:<id>`): the document never changes, and 5,000 students share it. It holds answers, so it stays in server memory and is never given to a page (03 §5.9) |
| `correctionEffect(assessmentId, correction)` | `lib/data/corrections.ts` (new) | `manage` | J4 step 3: marks that one question again for every attempt without writing. Reads only that answer and that score; up to 20,000 attempts in the request, above that it answers the number of attempts alone |
| `listSeries(view, page)`, `getSeries(id, page)`, `seriesResults(id, { q, page })`, `studentSeriesResult(id, studentId, page)`, `testsToAdd(id)` | `lib/data/series.ts` (new) | `seriesAccess`: whoever made it (with `tests.create`) and `tests.manage` manage; those a published one is given to take | a student gets the timetable without drafts, with their own marks and line only; the results table, the series' figures and another student's tests are for whoever manages |
| `whoTakesSeries(id, page)` | `lib/data/test-people.ts` | manage | as `whoTakes`, without links, helpers or chances |

### 8.2 Actions

Each is `action({ input, can: 'member' }, …)` with the record check named, unless it says otherwise. Errors are in the words of §4.

| Action | File | Check | Does | Audit |
|---|---|---|---|---|
| `createWorkspace` (changed) | `app/(auth)/signup/actions.ts` | `'account'` | gains `uses: 'both' \| 'courses' \| 'tests'`; with `courses` the kind's modules without `tests`, with `tests` without `courses` | `workspace.create` |
| `setUses` | `app/(app)/settings/actions.ts` | Owner | `{ uses: 'both' \| 'courses' \| 'tests' }`: adds or takes away `courses` and `tests`; taking `courses` away is refused while an active enrolment in a course that is not finished exists; taking `tests` away while a standalone test is open (from M21 also while paid access to a test or a series runs) | `workspace.modules` |
| `giveTest` | `app/(app)/tests/actions.ts` | `manage` | writes `givenTo` and the grants by name in one transaction; an unused grant that is no longer listed goes; after publishing, tells only those it is new for | `test.given` (counts before and after) |
| `setHelpers` | same | `manage` | people with a role other than Student | `test.helpers` |
| `correctItem`, `takeBackCorrection` | `app/(app)/tests/[aid]/actions.ts`, also used by a course's assessment | `manage`; a course's: `requireTeach`, and marks not locked | writes or removes the correction and `maxMarks` in one write, then `remark` | `assessment.corrected`, `assessment.correction_taken_back` (the question, before and after, the reason) |
| `giveChance`, `takeBackChance` | same | `manage`; a course's: marks not locked | §5.1; taking back is refused once used | `assessment.chance`, `assessment.chance_taken_back` (the counts of people and groups, the times, the reason) |
| `copyToShared` | `app/(app)/tests/bank/actions.ts` | `bank.manage` | copies of chosen questions of one's own | — |
| `saveSeries`, `addToSeries`, `takeFromSeries`, `giveSeries`, `publishSeries`, `deleteSeries` | `app/(app)/tests/series/actions.ts` | `tests.create` to make one; `requireSeries` for the rest: one's own, or any with `tests.manage` | a new series is its name; tests added are standalone tests the person runs; who takes it as `giveTest`, without links; a series with no test is not published; a published series may gain and lose tests; deleting one leaves its tests and removes its grants | `series.saved`, `series.given`, `series.published`, `series.deleted` |

`questionsFixed` stays: after someone has started, a question's words, options and marks never change. A correction is the only way, and it changes the marking, not the question.

### 8.3 Jobs

| Job | Queue · id | Does |
|---|---|---|
| `remark` | `compute` · `remark-<assessmentId>` through `queueRecompute` | every attempt handed in, 500 at a time: the corrected question is marked again (§10.1), the total follows (`totalOf`), and the attempt is written only if its marks differ, filtered on the marks it read, so a teacher marking at the same moment is never overwritten and the next run settles it. One audit row for each changed attempt (`submission.corrected`: the question, its marks before and after, the total before and after), written in the same transaction. Then `testStats`, and for a course its internal marks and attainment; then the notices, when results are out. Run again, it changes nothing |
| `handInAttempts` (changed) | — | marks with the corrections, so an attempt still running when a key is put right needs nothing more |
| `seriesSummary` | `compute` · `series-<seriesId>` through `queueRecompute` | asked for at the end of `testStats` for every series that holds the test, and when the series or who takes it changes; §10.4; rows in batches of 1,000; rows of people it is no longer given to are deleted |
| `assessmentSweep` (changed) | hourly | at six in the evening IST the notices for the tests of the next day (`reminderSentAt` makes it once; since M23 the e-mail goes only to who keeps reminder e-mails on, and carries the link that stops them); results that go out by themselves wait for the last chance (§10.2) |
| `testStats` (changed) | — | also counts how often each bank question was drawn and writes `usedCount`, which starting an attempt no longer does |

### 8.4 Starting and handing in, five thousand at once (TST-08)

- **Starting** writes one small document (measured in T3: 9 KB at 200 questions instead of 658 KB) and reads the paper from memory: `ownPaperId` answers which paper holds the test's questions, by the moment the test last changed, and `papersInMemory` gives it. The transaction that also wrote to the bank is gone: nothing is written by two students at once; a course's quiz still writes its engagement count with the attempt. The bank's "Used" count is added up by `testStats` from what it counted last time (`testStats.drawn`), so a second run adds nothing.
- **Saving an answer** checks it against the question from a light copy of the paper in memory (ids, kinds and keys, no words), and so does marking a hand-in from the student's own Submit: neither reads the paper from the database.
- **Handing in at the last second:** the answers are already saved, so the page waits between 0 and 20 seconds, by the attempt's id, before it sends the hand-in; the hand-in counts as made at the deadline however late it arrives (`handInAttempts`, today). Whoever closed the page is handed in by the sweep, as today.
- **Codes:** a student signed in on any day of the last 30 needs none. The notice of the day before asks them to sign in early; on the day, codes go before every other e-mail (M19 LRN-08); in a hall, IDs and PINs need no e-mail.

**From M20c** an objective test is started, saved and handed in on Cloudflare, and none of this section's work reaches the database while the test runs (`M20c-sittings.md`, D28). What is written here then stands for a test with a coding question, and for every test until M20c is built. T1 to T3 are what M20c depends on.

## 9. Integrations

None, because nothing outside changes.

## 10. Rules and calculations

Pure functions in `lib/domain/`, with these tables as their tests.

### 10.1 Marking with a correction — `lib/domain/corrections.ts`

`withCorrection(item, correction)` answers the question to mark by: for `answer`, the same question with the new key; `autoGrade` gains `accept` for a single choice (right when the option given is the key or one of `accept`). `markWith(item, correction, given, before)`: `full` → `maxMarks`, whatever was given, also nothing, also for a question a person marks; `leave_out` → 0, and the question's marks leave the test's maximum (`maxWithout(items, leftOut)`); `answer`, or no correction → `autoGrade`, or `before` for a question a person or the code runner marks, `before` being what the question had without a correction. `correctionKinds(type, drawn)` says what is offered: `answer` only for a question with a key; `leave_out` not for a drawn question, since only some students had it and their maximum would differ.

A single choice worth 4, −1 when wrong, key A:

| Correction | Given | Before | After |
|---|---|---|---|
| the answer is B | A | 4 | −1 |
| the answer is B | B | −1 | 4 |
| the answer is B | nothing | 0 | 0 |
| A or B is right | A | 4 | 4 |
| A or B is right | B | −1 | 4 |
| A or B is right | C | −1 | −1 |
| full marks | C | −1 | 4 |
| full marks | nothing | 0 | 4 |
| left out | A | 4 | 0 |

A number worth 2, key 9.8 ± 0.1, put right to 9.81 ± 0.05: given 9.9 → 2 becomes 0; given 9.85 → 2 stays 2; given 9.7 → 2 becomes 0. A written answer worth 5 that a teacher gave 3: full marks → 5.

Totals, three questions of 4 marks:

| Marks before | Total | Correction on question 2 | Total after |
|---|---|---|---|
| 4, −1, 0 | 3 of 12 | full marks | 8 of 12 |
| 4, −1, 0 | 3 of 12 | left out | 4 of 8 |
| −1, −1, 0 | 0 of 12 (never below 0) | full marks | 3 of 12 |
| 4, 4, 4 with one warning's penalty of 2 | 10 of 12 | left out | 6 of 8 |

### 10.2 Windows with a second chance — `lib/domain/attempts.ts`

`windowsFor(test, person)`: the test's own window and the chances that name the person or one of their groups. `standing(windows, now, attempts, attemptsAllowed)`: an open window with an attempt left (`open`, with the attempt's number); else an open one whose attempts are used (`used`); else the next to open (`upcoming`); else `closed`. Attempts allowed: the test's in its own window, and one in each chance; an attempt belongs to the window it was started in (`chanceId`). Someone the test is not given to, whom a chance names, has the chances and not the test's own window (`windowsFor(test, person, chanceOnly)`). `startCheck(standing, inProgress)` is what pressing **Start** would do: `resume`, `start`, `no_attempts_left`, `not_open` or `closed`.

The test runs on 10 Jan, 10:00 to 13:00, one attempt; Riya has a chance on 12 Jan, 16:00 to 19:00:

| Now | Riya, has not taken it | Riya, took it on the 10th | Anyone else |
|---|---|---|---|
| 10 Jan 11:00 | open until 13:00 | used | open until 13:00 |
| 11 Jan 09:00 | opens 12 Jan 16:00 | opens 12 Jan 16:00 | closed |
| 12 Jan 17:00 | open until 19:00 | open until 19:00, attempt 2 | closed |
| 13 Jan 09:00 | closed | closed | closed |

`lastClose(test)`: the latest of `lateUntil` or `closesAt` and every chance's `closesAt`, with the longest extra time: here 12 Jan 19:00.

### 10.3 Spreading the hand-ins — `lib/domain/attempts.ts`

`handInDelay(attemptId)`: the last four hex digits of the id, modulo 20,001, in milliseconds. `…0000` → 0; `…4e20` (20,000) → 20,000; `…4e21` → 0; `…ffff` (65,535) → 5,532.

### 10.4 A student's place in a series — `lib/domain/series.ts`

`seriesStandings(tests, students)`, over the tests of the series whose results are out (modes `written_test`, `coding_test` and `lab_test`; quizzes and assignments are practice). For each student it is given to: `scored` = the counted totals added up, a test not taken counting 0; `maxMarks` = the maximum marks of the released tests; `overallPct` = `roundHalfUp(100 × scored ÷ maxMarks, 2)`; `averagePct` and `bestPct` over the tests taken; `averagePercentile`, the mean of `testStats`' percentiles; `recent`, the last five taken; `rank`, by `overallPct` among those who took at least one, equal ones sharing a place and the next place skipping (`rankAll`, `lib/domain/results.ts:7`); `of`, how many those are.

A test not taken counts 0 because everyone is measured over the same tests: leaving out a hard one must not raise a place. The student still sees their average over the tests they took.

Released: T1 (100 marks), T2 (50), T3 (50); 200 together.

| Student | T1 | T2 | T3 | scored | overallPct | taken | averagePct | bestPct | place |
|---|---|---|---|---|---|---|---|---|---|
| A | 80 | 40 | 25 | 145 | 72.5 | 3 | 70 | 80 | 1 of 4 |
| D | 70 | 45 | 30 | 145 | 72.5 | 3 | 73.33 | 90 | 1 of 4 |
| B | 90 | — | 45 | 135 | 67.5 | 2 | 90 | 90 | 3 of 4 |
| E | 0 | — | — | 0 | 0 | 1 | 0 | 0 | 4 of 4 |
| C | — | — | — | 0 | 0 | 0 | — | — | — |

(A: 80, 80 and 50 %; D: 70, 90 and 60 %. E took one test and got nothing: a total is never below 0.) One released test of 3 marks, scored 1 → 33.33. Nothing released: no rows, and the tab says "Results appear here once a test's results are out."

The series' figures (`seriesFigures`) for whoever runs it, from the same rows: A, D, B and E took at least one test, C none, so 4 and 1; the average overall of those four is (72.5 + 72.5 + 67.5 + 0) / 4 = 53.125 → 53.13; the best is 72.5. Nobody took one: no average and no best.

## 11. Security, privacy and abuse

- **Answers stay on the server.** `papers` holds keys and hidden test cases; `toStudentItem()` stays the only way to a student, and its test (03 §5.9) runs against `paperOf`.
- **Marks** (law 7): a correction needs the right to manage the test, gives a reason, is refused while marks are locked, changes no question, and leaves one audit row for each attempt it changed. The AI takes no part.
- **Nobody is given a test by a page.** `giveTest` takes groups and people of this workspace only, checked in the query; a person's own groups come from their membership, never from the request.
- **A helper** sees names and answers of that test only. Removing them ends it at the next click.
- **A shared bank** holds the answers of tests to come: reading it needs `tests.create` or `bank.manage`, and on the address nobody reads it.
- **A second chance** after results are out may be taken with the answers known. The window says so; the choice is the teacher's and is in the activity log.
- **Certificates:** one earned before a correction and no longer earned after it is not deleted; its check page `/v/<code>` says "The marks behind this certificate were corrected on 12 Jan; it is no longer valid." One newly earned can be made.
- **Limits** (03 §5.3 gains): `test-correct` (test, 20 a day), `series` (workspace, 50 new a day).

## 12. Performance and cost

| Path | Work |
|---|---|
| Opening a test | 1 read of the test; for a student at most 3 more, together, each on an index of §5 |
| Starting | 1 read of the test, 1 of their attempts, the paper from memory, 1 insert. No write that two students share |
| Saving an answer | as today: 1 read, 1 `$set` |
| A correction for 5,000 attempts | 10 pages of 500; only changed ones are written, each with its audit row; about a minute in the worker |
| A series of 50 tests for 2,000 students | 100,000 counted totals read once for each release |

**Storage.** At 3 KB a question, a 200-question test taken by 5,000 students: 600 KB of paper once and, as measured in T3, 9 KB an attempt before any answer: 45 MB, where it was 3.3 GB.

**The bar (TST-08)**, `tests/load/exam-start.js`, on the local stack and then on the real servers (M26): 5,000 students, already signed in, open the test and start within 60 seconds (83 a second), save an answer every 20 seconds for ten minutes (250 a second), and hand in. Starts p95 under 1.5 s, saves p95 under 800 ms, errors under 0.1 %, and every answer sent is there afterwards.

The saves of this bar are database writes: 250 a second is past Atlas Free (100 operations a second) and near Flex's ceiling (500), so it is run on the local stack, and M20c's proof (EXM-07) replaces it for objective tests.

**Cost.** Nothing new runs. The notice of the day before is one e-mail a student: $0.50 for 5,000.

## 13. Migration and rollout

- No customer has data yet. The development and test databases are seeded again; the seed gains a workspace with only tests ("Sunday Mock Tests"), two groups, a series of three, and a corrected question. There is no code that reads the old `paper`.
- `npm run db:indexes` creates the new indexes.
- Order: T1 to T8 on the server, T9 the mock-ups, then the screens. M21 sells what this makes, so it comes after.
- Back out: revert. The new fields are additive except `submissions.paper`, so attempts made in between would have to go with it.

## 14. Tasks

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T1 | Models and schemas | `lib/models/{assessment,paper,submission,test-grant,bank-item,test-series,series-result,notification,person-fields}.ts`, `lib/schemas/{assessment,tests,series,bank,jobs}.ts`, `scripts/sync-indexes.ts`, the three kinds' rows in `components/notification-list.tsx` | `npm run db:indexes` makes every index of §5; the guard tests on tenant models and on `PERSON_FIELDS` pass | `M20b(models): who takes a test, corrections, second chances and series` |
| T2 | Pure rules | `lib/domain/{corrections,attempts,grading,series}.ts` with tests | every table of §10 | `M20b(domain): marking with a correction, windows, a place in a series` |
| T3 | A paper stored once | `lib/domain/papers.ts`, `lib/data/papers.ts`, `startAttempt`, every reader of `attempt.paper` (the two joins rewritten), `lib/cache-tags.ts`, `tests/factories.ts` | the suites pass unchanged; an attempt at 200 questions is under 30 KB | `M20b(papers): keep what was asked once, not in every attempt` |
| T4 | Who takes it, and who runs it | `lib/auth/access.ts`, `lib/data/{assessments,test-people,bank}.ts`, `app/(app)/tests/actions.ts`, `app/(app)/tests/bank/actions.ts` | §15's cases | `M20b(access): a test belongs to the workspace and is given by name` |
| T5 | Corrections | `lib/data/corrections.ts`, `app/(app)/tests/[aid]/actions.ts`, `lib/data/attempts.ts`, `worker/jobs/compute.ts` | §15's cases; running the job twice changes nothing | `M20b(corrections): put an answer right and mark everyone again` |
| T6 | Second chances | the same actions, `startAttempt`, the sweep | §10.2 through the actions | `M20b(chances): a second chance with dates of its own` |
| T7 | Series | `lib/data/series.ts`, `app/(app)/tests/series/actions.ts`, `worker/jobs/compute.ts` | rows equal §10.4 for a seeded series | `M20b(series): tests on a timetable with one summary` |
| T8 | Only tests, only courses | `createWorkspace`, `setUses`, `lib/data/test-home.ts`, the sweep's notice | a workspace without `courses` answers 404 for every page of one and runs none of its jobs; one without `tests` the same for tests and series | `M20b(only-tests): a workspace that only runs tests` |
| T9 | **Mock-ups for the owner** | none | his answer is in `PROGRESS.md`: the choice at creation, both Homes, a test's page with Who takes it, Put it right, a series for the teacher and the student | — |
| T10 | Screens | `/signup`, `components/app-nav.tsx`, `/home`, `/tests/**`, `/tests/series/**`, `/settings`, result pages | J1 to J8 | `M20b(screens)`, one for each journey |
| T11 | Proof | `tests/e2e/tests-only.spec.ts`, `tests/e2e/ux.spec.ts`, `tests/load/exam-start.js`, `scripts/seed-load.ts` | §12's bar, recorded with its numbers | `M20b(load): five thousand students start in a minute` |

**T1 as built** (19 Dec 2026): the models, their indexes and the constants they need. Three things of its row come with the task that first uses them, so that no commit holds a half of anything: `ASSESSMENT_LIMITS.items` becomes 200, with `bytes` and its refusal, in T3, where a paper stored once makes 200 questions affordable; the payloads of `remark` and `seriesSummary` in `lib/schemas/jobs.ts` come with their jobs in T5 and T7; the inputs of the new actions (`lib/schemas/{tests,series,bank}.ts`) come with those actions in T4 to T7. `papers` is named as its collection, since Mongoose leaves "paper" without a plural. `submissions.attemptNo` may reach 60: the test's ten and one for each second chance.

**T11 as built** (21 Dec 2026): `scripts/seed-load.ts --exam <n>` makes a test of 200 questions given to a group of the first n load students and seals each one's student-app token into `tests/load/.exam.json` (git-ignored); the token's life, `MOBILE_SESSION_SEC`, moved to `lib/domain/session-age.ts` so the seed and `lib/mobile/session.ts` share it. `tests/load/exam-start.js` drives the student app's API (`/api/mobile/v1`), which runs the same actions as the browser, spread over several web processes (`BASE_URLS`); it checks that every answer is stored afterwards with the query in its header. The browser suite: `tests/e2e/tests-only.spec.ts` (J1, J4, J6, J7; AC-M20b-02b, 03, 04, 09) and two roles of `tests/e2e/ux.spec.ts`, the teacher and a student of Sunday Mock Tests, whose walk also fails on the word "course" on any page or modal (AC-M20b-01). For AC-M20b-04 the seed makes faculty2 a teacher in Sunday Mock Tests and Anil Admin its Admin; its Evening batch has student04, so student02 stays in one school for M19 J12. Where there are no courses, Teacher and Assistant have lines about tests, a role's panel leaves out what it could do in courses, and Selling's first permission reads "Set prices, coupons and the pages that sell" everywhere. The suite found that the search for a test's helpers asked for a host of meetings, which a workspace with only tests does not have: it now asks for someone who may make tests, and finds anyone with a role other than Student, as `setHelpers` takes.

**T10 as built** (20 Dec 2026), after the owner's yes to the mock-ups: one commit for each journey. A standalone test keeps the builder's tabs, **Questions**, **Settings** and **Who takes it**, rather than §7's page of sections: **When** and **Results** are on Settings as built, and **Who takes it** holds who takes it, the second chances, the helpers, the links and extra time. **Who takes it** is one modal for a test and a series (`components/who-takes-dialog.tsx`): everyone, chosen groups and people, or only a link, as one joined list with an icon for each, saying how many students the present answer reaches today. The picker finds the workspace's students for whoever makes or runs tests (`scope="students"`) and sends accounts, so `giveTest`, `setHelpers` and `giveChance` take `userIds[]`. **Put it right** works out what would change when its second step opens (`components/correction-preview.tsx`). A student given a test in any way has Tests in the menu (`takesAnyTest`). The teacher's Home adds to mark, results to publish and a chart of the last averages to `getTestHome`; the student's Home has the month's tests as a calendar from Monday, today ringed, from laptop width to tablet (`testsOpening`, `istMonth`): the next test, those to come, and those handed in; a day with two shows the one that matters more, and a test missed is not marked. A series' page shows, to whoever runs it, the whole series' figures after its latest released test, worked out by the series job (`seriesFigures`) and kept on the series (`figures`); a student sees their standing and the timetable with their marks, and under **My results** each released test with their marks, place and percentile (`studentSeriesResult` with no student is the viewer's own). **Add tests** and **Copy to the shared bank** come ten a page with a search of their own (`tq`, `tpage`; `cq`, `cpage`), shown once there is more than a page; what was ticked on another page stays chosen and is listed. Where a workspace has no courses, its notices about courses, the courses on **My learning** and in the People panel are hidden (`aboutCourses`), and come back with courses (Q8); "Results published" and "Due soon" belong to quizzes and tests (`NOTICE_MODULES`, Q9). The words of T8's list no longer speak of courses, and a test's certificate shows a Course row only when there is a course.

**T8 as built** (20 Dec 2026): what a workspace is for is two pure rules, `withUses(stored, uses)` and `usesOf(stored)` (`lib/domain/modules.ts`): the stored list keeps what needs courses, so it comes back with them, and is written in the registry's order. `createWorkspaceFor` takes `uses` as its fifth argument and `createWorkspace` passes the form's answer (courses and tests when none is sent). `setUses` (`app/(app)/settings/actions.ts`) is the Owner's alone and is refused by `inTheWayOf` (`lib/data/workspaces.ts`) in its own words: "2 students are in 1 course. Take them out first." while an active enrolment stands in a course that is not finished, and "Unit Test 3 is open until 1:00 PM. Try again after it closes." while a standalone test is open. `getTestHome` (`lib/data/test-home.ts`) is put together from the lists of Tests and Series: for whoever runs tests the ones open (the first to close first), those to come and the latest five, with how many they run; for a student the ones open, those to come, the last results and their series. `listTests` takes `soonest` for it, and the clauses that say which tests someone may take are worked out once a request. The notice of the day before: from six in the evening in India (`tomorrowFromEvening`, `lib/domain/time.ts`) the hourly sweep claims each published standalone test that opens the next day (`reminderSentAt`, without touching the test's date of change) and asks the mail worker (`testTomorrow`), which tells everyone who can take it once, by e-mail and by notice: those it is given to, those a link let in, and those a published series that holds it is given to. The three test notices share `tellOnce`. Reading every page and job that says "course" (the list is in `PROGRESS.md`) found four things on the server, put right here: a course quiz's class link asked for `tests` and now asks for its own module (`assessmentModule`), in the page and in its actions; Home answered "not found" to whoever holds `workspace.settings` where there are no courses; `/api/files` and `/api/beacon` asked no module. What is left is words and lists on screens, for T10, and Q7 to Q9. The seed has "Sunday Mock Tests": a workspace with only tests, two groups, three mock tests in a published series, one question put right.

**T7 as built** (20 Dec 2026): a series has six actions where the table first named three, because J6 has four steps that write: `saveSeries` (the name and the line), `addToSeries` and `takeFromSeries` (its tests), `giveSeries` (who takes it, with the grants by name through `nameGrants`, which `giveTest` now shares), `publishSeries`, `deleteSeries`. Only standalone tests that the person adding runs go in (their own, or any with `tests.manage`), because a series lets its students into its tests. `seriesSummary` (`worker/jobs/series-summary.ts`) writes a row for everyone a published series is given to, from the tests whose results are out and whose mode is a test's (`SERIES_MODES`), by `seriesStandings`; a draft, a deleted series and one with nothing released have no rows. It is asked for by `testStats` for each published series that holds the test (so also after results go out, after a correction and after an account is moved), and by the actions that change a published series. Who a series is given to is read by `takersOf` (`lib/data/members.ts`), which the notice of a test given uses too. `seriesResults` lists those with a place first, in order of place, then those who took none; two who share a place come in no promised order. The timetable and a student's tests come fifty a page. `coverKey` is in the model and nothing writes it yet: J6 has no step for a cover. Publishing a series, and adding a test to a published one, tell nobody: §5.7 names no such notice.

**T6 as built** (20 Dec 2026): `giveChance` takes groups, people by the picker's membership ids and a pasted list of e-mails and IDs (`studentsNamed`, `lib/data/test-people.ts`, which `giveTest` uses too), two times and an optional reason; it is refused when it would close in the past, when it names nobody, at 200 people, and at the fiftieth chance, which the write itself checks. It is for a course's test as well, while the course's marks are not locked. `takeBackChance` is refused once an attempt carries the chance's id. `startAttempt` and the student's page stand on `windowsOf` (`lib/data/attempts.ts`) and `standing`; `canStart` is gone, and `startCheck` gives the page its word. An attempt under a chance gets the next attempt number, the chance's id, a deadline from the chance's end, and is late by that end. Someone named in a chance who was never given the test sees it and takes it in the chance's time only (`assessmentAccess` answers `chanceOnly`). Those named are told by the mail worker (`testChance`): the notice `test.given` with the chance's time, once for each chance, and no e-mail. The hourly sweep holds results that go out by themselves until `lastClose`. The mover (`worker/jobs/move-records.ts`) carries a person's name in a chance to their new account (`idsInRows`). `whoTakes` lists the chances with whether each is used; a course's test has no such list until its screen is built (T10).

**T5 as built** (20 Dec 2026): a correction is applied wherever a score is written, by one function, `settle(plain, item, correction, given)` in `lib/data/attempts.ts`: at hand-in, by the code-grading job, and by `remark`; a grader's form leaves a corrected question's score as it is. A score a correction decides keeps what it had in `was` (marks and who gave them; `marks` null for a question not marked yet), which is `before` in §10.1 and what taking the correction back restores: a teacher's 3 of 5 comes back, and a written answer nobody marked waits for marking again. `remark` (`worker/jobs/remark.ts`) writes an attempt only when a mark of it differs, guarded by the attempt's `updatedAt`, and reads and tries it again (three times) when a grader's save came between; it takes `actorId`, `itemId` and `undone` for the audit rows and the notice. Once results are out it always asks for `testStats`, and for a course its internal marks and attainment, since the maximum may have changed where no mark did; the result figures, the item analysis and attainment leave a left-out question out. The notice groups students by their two totals: "Unit Test 3: your marks changed from 1 to 6. Question 1 was put right." A correction needs someone to have taken the test (else the question itself is changed), a key made of the question's own options, blanks and pairs, and may not leave out a test's last counted question. `correctionEffect` takes the same input as `correctItem`, parsed, and counts students who gain and lose. The check page of a certificate gets `correctedAt`; its words are T10's.

**T4 as built** (20 Dec 2026): `giveTest` takes who it is for as one of three (everyone, chosen, link), groups and people by the picker's membership ids, and a pasted list of e-mails and IDs; at most 500 people by name. It removes the grant of anyone no longer named, whether or not they used it: what they did stays theirs to see through `given`, which is what J2 step 4 asks, where the first text kept a used grant and so a second attempt. Those a test is given to are told by the mail worker (`fanout` of kind `testGiven`, queued when a test is published and after each change to who takes it once published): the notice in the app marks them as told, so only those it is new for hear of it. The shared bank is `bankAccess(viewer, undefined, true)`; a form names it with `shared=true`, the bank page with `?bank=shared`; AI drafts can go into it. `listTests` joins the state's filter and who the test is for with `$and`, as both name an "or".

**T3 as built** (20 Dec 2026): measured on this laptop with MongoDB in memory, 200 single-choice questions of about 3.3 KB with shuffled options, 30 students one after another. Before: an attempt 657,775 bytes, `startAttempt` 38 ms at the median and 42 ms at the ninetieth of a hundred. After: an attempt 9,006 bytes, one `papers` document for all thirty, `startAttempt` 23 ms and 24 ms. In that test nothing is kept in memory (the test runner has no cache), so every start read the paper from the database; on a server it is read once. `ASSESSMENT_LIMITS.items` is 200 with `bytes` and `fits` (`lib/data/questions.ts`) from this task.

**T3** first measures: the size of an attempt and the time of `startAttempt` before and after, on 200 questions, into `PROGRESS.md`. **T5**: `remark` must never run beside itself for one test (`queueRecompute` follows a running one with another). **T8** goes through every page and job that says "course" and asks whether it needs `courses`; the list goes into `PROGRESS.md`.

## 15. Tests

**Unit:** the tables of §10; `paperOf` gives the same paper as `buildPaper` did for the same id, shuffled options included; a question past 12 MB is refused.

**Integration** (`tests/integration/tests-own.test.ts`, two workspaces):

| Subject | Cases |
|---|---|
| Access | everyone, a group, by name, by link, through a series: each alone lets in; none of them does not; taken out of a group before starting: no; after handing in: their result, nothing else; a candidate is not "everyone"; a group of B on a test of A is refused |
| Managing | `tests.manage` runs a colleague's; without it 404; a helper marks and adds minutes, and gets FORBIDDEN for changing, correcting, giving, publishing and links; on the address the maker may only take |
| Corrections | each row of §10.1 through the action and the job; one audit row for each changed attempt and none for the others; a teacher who marks another question at the same moment loses nothing; twice the same job: no change; locked marks refuse; taken back: the marks are as before; ranks follow; only those whose total changed get a notice, and none before results are out |
| Papers | 50 students starting together make one `papers` document; a hidden test case or an answer appears in nothing a student receives |
| Second chances | §10.2 through `startAttempt`; a person not named is refused; results that go out by themselves wait |
| Series | §10.4's rows; a student reads only their own; a test added later is taken by those the series is given to |
| Only tests, only courses | every page and action of the seven modules that need `courses` answers 404 without it; every test, series and shared-bank page and action 404s without `tests`, while a course's quizzes still work; `setUses` refuses while a student is in a course or a test is open; back on, all is there |
| Isolation | a case for every new DAL function (M19 T10's guard) |

**End to end:** J1 to J7 on two hosts (the teacher on the main site, the student on the address), with J4's notice read by the student.

**Load:** §12.

## 16. Acceptance criteria

| Id | Criterion | Checked by |
|---|---|---|
| AC-M20b-01 | In a workspace made with "Only tests", the word "course" appears on no page, e-mail or setting, for staff or student | e2e over every page of the menu |
| AC-M20b-02 | Turning courses or tests off hides them and loses nothing; it is refused while a student can open a course or a test is open | integration |
| AC-M20b-02b | In a workspace made with "Only courses", Tests is in no menu and a course's quizzes work | e2e |
| AC-M20b-03 | A test given to a group is taken by its members without a link, by someone who joins the group later, and by nobody else | integration, e2e |
| AC-M20b-04 | A colleague with `tests.manage` runs a test whose maker is away; a helper marks it and cannot change it | integration, e2e |
| AC-M20b-05 | After a correction every total equals §10.1 worked by hand, ranks follow, and the activity log has one line for each changed attempt | integration; a person compares five |
| AC-M20b-06 | No correction changes what a student was shown | integration |
| AC-M20b-07 | A test holds 200 questions and an attempt at it is under 30 KB | unit, integration |
| AC-M20b-08 | A second chance opens only for those named, only in its time | integration |
| AC-M20b-09 | A series shows its timetable and, after each release, a place that equals §10.4 | integration, e2e |
| AC-M20b-10 | The bar of §12 holds on the local stack | k6, numbers in `PROGRESS.md` |
| AC-M20b-11 | Every screen of §7 passes the automated UX check at both sizes; one main button each; no pill chooses anything | CI; a person |

## 17. Validation checklist

- [ ] Make a workspace with **Only tests**. Walk every page of its menu: nothing speaks of courses.
- [ ] Make two groups, a test of ten questions with one wrong key, and give it to one group. Publish it. Sign in as a student of each group on the address: one sees it, the other does not.
- [ ] Take it as three students. Publish the results. Put the wrong question right: read what will change, confirm, and check the three totals by hand.
- [ ] Read the activity log: the correction with its reason, and one line for each changed total. Read a student's notice and result.
- [ ] Take the correction back: the totals are as they were.
- [ ] Give one student a second chance for today; take it as them; as another student the test is closed.
- [ ] Add a colleague as a helper: they can mark and watch, and find no way to change or publish.
- [ ] Give another colleague `tests.manage`: they can.
- [ ] Make a series of three tests, give it, take two as a student: compare the place and the percentages with §10.4.
- [ ] Import 200 questions into one test and take it on a phone.
- [ ] Turn courses on in Settings, make one, put a student in it, and try to turn courses off: refused. Take the student out: allowed.
- [ ] Make a workspace with **Only courses**: no Tests in the menu; a quiz inside a course still works. Change it to courses and tests: Tests appears.
- [ ] Read the numbers of the load test in `PROGRESS.md`.

## 18. Risks

| Risk | Mitigation |
|---|---|
| A correction marks wrongly and nobody notices | The table of §10.1; the count of who gains and loses before confirming; an audit row for each; taking it back |
| A reader of `attempt.paper` is missed in T3 and shows nothing, or shows answers | The type of `paper` changes, so the typecheck finds every reader; the secrecy test runs against `paperOf` |
| A page for "only tests" still speaks of courses | AC-M20b-01 reads every page in a browser |
| 5,000 starts hold on a Mac and not on the server | M26 runs the same script there (LCH-02) |
| Two ways to run tests, in a course and on their own, drift apart | One model, one builder, one attempt flow (ADR-14); only who may take it differs |
| A teacher gives a test to everyone by mistake | The window shows the number; before it opens, **Who takes it** can be changed, and the notice of a change goes only to those it is new for |

## 19. Open questions

| # | Question | For | Recommendation | Blocks |
|---|---|---|---|---|
| Q1 | When a question is left out, does everyone's percentage go over the smaller maximum? | @owner | Settled 19 Dec 2026: yes, "out of 176". Full marks for everyone stays a choice of its own in the same window | — |
| Q2 | "Give everyone the marks": also to a student who left the question? | @owner | Settled 19 Dec 2026: yes, everyone | — |
| Q3 | Should students always see that a question was put right? | @owner | Settled 19 Dec 2026: yes, always, with the reason | — |
| Q4 | May a helper publish results? | @owner | Settled 19 Dec 2026: no. The maker, or someone with `tests.manage` | — |
| Q5 | Is 5,000 in a minute the right number to promise? | @owner | Settled 22 Dec 2026: yes for launch; an institute that needs more is measured for (M26) | — |
| Q6 | M19 Q9 asked whether staff may run one another's tests | @owner | Settled 17 Dec 2026 by TST-03: `tests.manage`, helpers and the shared bank | — |
| Q7 | Does a certificate still check at `/v/<code>` after its workspace turned tests (or courses) off? | @owner | Yes: it was issued to the student, and whoever checks it is outside the workspace. As built it checks | — |
| Q8 | Where a workspace has no courses, are old notices about courses, the courses on **My learning**, the courses a person "takes" in the People panel and course lines in the Activity log shown? (T8's list in `PROGRESS.md`) | @owner | Hide the first three while courses are off; keep the Activity log whole, as it is the record | T10 |
| Q9 | The notices "Results published" and "Due soon" are used by a course's quiz and by a test on its own, and are listed under quizzes; in a workspace with only tests the filter on Notifications leaves them out | @dev | List them under both modules | T10 |
| Q10 | A test's lobby (M04b, TP-04): Start sits under the device check and the rules, off the first screen on a phone, and for a coding test on a laptop too; the tick box "I have read the rules and will take it on my own" stands open beside it (UX-21, UX-01). Found by T11's walk, the first with such a test open, alone or in a course. Show the test, its rules and Start first, and the device check under them? | @owner | Settled 22 Dec 2026: yes. The test and Start come first on every screen, its rules under them, then the device check; Start opens a window with the clock, the rules that can cost time or marks, and the tick box, so nothing stands open on the page | — |
