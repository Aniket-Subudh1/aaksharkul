# M20 · Simple course and modules

| | |
|---|---|
| Depends on | **M19** (workspaces, memberships, roles, `viewer.can()`, `action({ input, can })` with `can` a permission, `'member'` or `'account'`, the tenant plugin and `withWorkspace`, `lib/schemas/modules.ts` with `MODULE_KEYS`, `MODULE_NAMES` and `KIND_MODULES`, `lib/schemas/permissions.ts` with each permission's module, `/people` with its People and Roles tabs, `/learning`, `/switch`, every workspace's address with its sign-in by code (M19 T7b: `hostWorkspace`, `workspaceUrl`, `viewer.staffId`, `lockup`), `addMembers`, the worker's job wrapper and the per-workspace sweeps, notifications read across workspaces). **M18** (speed rules, 02 §6). **`docs/04-UX.md`** (binding UX rules). Needs from M19, named in §19: sign-up that keeps `next` (Q9). |
| Requirements | SMP-01, SMP-02, SMP-03, SMP-04, SMP-05, SMP-06, SMP-07 (Should), SMP-08, SMP-09, SMP-10 (Should), SMP-11, SMP-12 (Should), SMP-13, SMP-14, SMP-15, from 01 §12.2. Also the screens 04-UX §6 assigns to M20, and the automated UX check of 04-UX §5. |
| Decisions | D1 (records live), D5 (optional modules, off by default), D10 (one box, then a checklist), D11 (solo teacher first), D18 (a free address), D20 (courses can be off), D24 (questions under a lesson); D3 (scale proved by load tests) |
| Cases | `05-CASES.md` P8, P19, S17, L1 to L3, L6, B3 to B5, B8, W2 |
| Modules | `courses` is split from `core` (01 §6.3): 16 keys. The registry gets every key's parts (§6.1) |
| Permissions | No key added: M19 T8 added all 28. Two take effect here: `courses.build` (§6.6) and `notices.send`. A permission of a module that is off is never granted (§6.3). Also used: `courses.create`, `courses.manage`, `courses.view`, `workspace.settings`, `members.manage`, `reports.view` |
| Collections | New: `announcements`, `groups`, `lessonquestions`. Changed: `workspaces` (`brand`, `previousSlug`, `previousSlugUntil`), `memberships` (`groupIds`), `courses` (code optional, credits default), `offerings` (term, batch, programme, department optional; `joinToken`, `joinOpen`), `lessons` (kind `quiz`, `assessmentId`), `enrollments` (`completedAt`), `notifications` (five kinds) |
| Routes | New: `/settings`, `/people/groups`, `(auth)/j/[token]`, `GET /api/address/logo`, `GET /api/exports/course-progress`. Changed: `/home`, `/courses`, every tab under `/courses/[offeringId]`, `/notifications`, `/profile`, `/meetings/[meetingId]`, `/catalog/[id]`, and every page of a module (it 404s when the module is off). Removed: `/admin/settings`, `/admin/settings/[key]`, `/admin/integrations` |
| Packages | — (the `popover` primitive is vendored from shadcn/ui 4.21.4 over `radix-ui` 1.6.7, already installed, `package.json:74`) |
| Env vars | — |
| Components | Added to 03 §6.4: `NewCourseDialog` (`/courses`, `/home`), `SidePanel` (People tab, course Overview; if M19 already added a side panel for `/people`, that one is reused), `NotificationsPanel` (client boundary of the bell). Changed: `ActionForm` and `RowMenu` (Undo), `PeoplePicker` (chosen people as a list, not chips), `OfferingCard`, `Checklist`. `ChipInput` loses its builder and settings callers (programmes keep it until M24) |

> **Changed on 17 and 18 Dec 2026.**
> - Live classes and meetings are a paid extra (D27): `live` is in no kind's starting set, and **every workspace that exists loses it too** until the superadmin turns it on in the console (the owner, 18 Dec 2026). The one-time script of §13 takes it out; nothing is deleted. Meetings, the Live tab and live cards show only where it is on.
> - The eight product questions of §19 (Q1 to Q5, Q15 to Q17) take their recommended answers (the owner, 18 Dec 2026).
> - Partial indexes are filtered by a range, never `$type` (03 §4, found in M19b: the planner never uses a `$type` filter for an equality). A changed index gets a new name, and its old one goes on the retired list of `scripts/sync-indexes.ts`, which drops nothing else.
> - `/admin/integrations` goes in T17: its three sections move into Settings (M19 Q15).
> - The code facts of §2 were checked again on 18 Dec 2026 against the code as M19 and M19b left it.

## 1. Goal

A teacher who has just signed up names a course and is inside it, with a checklist that says what is left. They add a video, a PDF, a link or a quiz as steps in modules, publish, and add students by e-mail or by a join link. They post announcements that reach every student in the app and by e-mail, see each student's progress, and download it. A learner sees what to do next, and the course counts as complete when every published step is done. From sign-up to a published course takes 7 typed entries (§4.1), against 58 before a student saw one lesson and one quiz in the first build (01 §5 W8).

What a student sees is their teacher's: the logo, the colour and the contact set in **Your brand**, on the address, in every e-mail, test, live room and certificate (SMP-11). A student asks a question under the lesson they are stuck on (SMP-12); a teacher looks at a course or a test as a student does (SMP-13), and writes to everyone or to a group (SMP-14, SMP-15).

Everything the first build made for a university stays, but only where the workspace has its module. The module registry decides, for each workspace, its menu, its course tabs, the fields of its forms, its settings, the permissions it can grant and the jobs that run for it. A solo teacher never sees course codes, credits, terms, sections, roll numbers, "Thinking level (Bloom)", course outcomes or "Counts toward"; the words on screen follow the workspace's kind (01 §6.4).

The screens M20 touches follow `docs/04-UX.md`: details are read first and edited on purpose in a modal, rows open side panels, Settings is one page, notifications open from the bell, and the right control fits each field. An automated check (`tests/e2e/ux.spec.ts`) keeps them that way. Nothing here restyles the sidebar or the header: the menu shows different items with the same look, and the bell opens a panel the owner approves first as a mock-up (T12).

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| R3 (01 §2) | "remove all the unncessary things like co po mapping … single person wont need … co po or department programs" | Academic parts belong to modules that are off for an Individual (§6.1) |
| R5 | "things should be properly grouped so that we ca give the access of particular thing a user asks for" | One registry groups menu, tabs, fields, settings, permissions and jobs by module key |
| R6 | "so many forms to fill in this lms makes it very wierd" | Create asks for a name only; the rest is defaulted and shown as a checklist |
| D1 | "Fast, records live" | Progress, completion and the roster are live regions; My courses becomes live because its cards show progress (§7.3) |
| D5 | "Optional modules, off by default" | `structure`, `evaluation`, `outcomes` and the rest are off for an Individual (01 §6.3); only the superadmin changes them |
| D10 | "One box, then a checklist" | "New course" asks for the title only; publishing checks what is required (SMP-02, SMP-03) |
| D11 | "Solo teacher and selling" | The journey in §4.1 is the design target; M21 adds the price |
| 01 §9 rule 8 | Under 10 typed entries from sign-up to a course on sale; 58 in the first build | §4.1 counts 7 here, 8 with M21's price |
| 01 §9 rules 5–6 | One level of "More options", never two; about eight fields at most | Every modal in §7 has at most eight visible fields |
| `product-and-usability-evidence.md` §1 | 58 % of faculty mainly store content; the core is content, announcements, a quiz or assignment with a simple score, a student list (EDUCAUSE 2014, 2017) | That is `core` plus `assessments`; announcements are new here (SMP-06) |
| same, §2 | Quizzes inside lectures reduced mind wandering and improved learning (Szpunar, Khan & Schacter, PNAS 2013) | A quiz can be a step between lessons (SMP-07) |
| same, §2 | Paying learners finish at about 59–60 %, free ones 5–7.7 % (correlation, not cause); the first two weeks are critical (Jordan 2015) | Completion is recorded per learner (SMP-08) for M21's certificates; no nudge engine (§3 Out) |
| same, §3 | Google Classroom needs only a class name to create a class | The New course modal has one field |
| same, §4 | Progressive disclosure beyond two levels "typically has low usability" (NN/g 2006); about 8 checkout fields are needed, 11.3 is the average (Baymard 2024); a head start lifts completion from about a fifth to about a third (Nunes & Drèze 2006); Udemy asks for 30 minutes of video and 5 lectures only at marketplace approval | The checklist starts with "Name your course" done; requirements are checked at publish, not at creation |
| same, §6 | Badges and leaderboards lowered motivation (Hanus & Fox 2015); forums are used by under 10 %; nudges barely move completion at scale (Kizilcec 2020) | None is built (01 §10.2) |
| Research report, "One box, then a checklist" | "Whether teachers will accept a one-box start without training is a hypothesis to test at M20, not a finding" | §17 asks the owner to watch two first-time teachers do §4.1 unaided |
| `multi-tenant-architecture-and-roles.md` §5 | "A plan is a set of module keys … One `requireModule()` gates the data layer, and the same key filters navigation and worker processors"; entitlements, permissions and release flags stay separate (opinion) | §6: modules on the workspace, read with the viewer; `requireModule`; the worker skips jobs of an off module |
| `video-live-and-hosting-cost.md` §5 | E-mail costs $0.10 per 1,000 (SES); the model assumes 4 e-mails per learner a month | Announcements go by e-mail and in the app, never SMS or WhatsApp (01 §10.2); cost in §12 |
| 02 §6.3, §8.3 | "Workspace status, modules, memberships and roles are access checks and are never cached"; the viewer carries `workspace.modules` | Module checks read the viewer, cost no query, and use no cache tag (§6.2) |
| D18, D20, D24; R12 | The address is free; courses can be off; "Ask a question under a lesson"; "there should be branding stuff" | SMP-11 to SMP-15; `courses` is a module of its own |
| 04-UX | UX-01 to UX-38; §6 lists screens M20 puts right; §5 the automated check | §7 names each screen's pattern and each field's control; T19 and T20 |

Facts in the code:

- The menu is a fixed list filtered by role (`components/app-nav.tsx:38-90`, `visible()` at `:106-112`); M19 changes the conditions to permissions (M19 §7.9).
- Course tabs depend on `category === 'ugc'` and credits (`app/(app)/courses/[offeringId]/layout.tsx:29-55`); the header shows code, term and "Section" (`:70-72`), "No faculty assigned" (`:90`) and a credits label (`:132-135`).
- A course needs a code, required and unique in its workspace (`lib/models/course.ts:48`, index `{ workspaceId, code }` at `:70`). A run needs a term, a batch, a programme, a department, a category, a title, teachers and credits (`lib/models/offering.ts:37-45`); its unique index is `{ courseId, termId, batchId, section }` (`:69`), not led by `workspaceId` (a course id belongs to one workspace).
- Creating a run today takes a batch, a course, a term, a department, sections and faculty, and the course must be in the programme's curriculum (`app/(app)/admin/offerings/actions.ts:62-185`).
- A lesson must sit in one of the run's modules (`lib/models/lesson.ts`, `moduleId` required); lesson kinds are video, document and link (`lib/schemas/content.ts:9`); at most 40 modules (`app/(app)/courses/[offeringId]/content/actions.ts:40`) and 300 lessons (`lib/data/content.ts:18`) a run.
- A local helper in the content actions is already called `requireModule` (`app/(app)/courses/[offeringId]/content/actions.ts:43`); it checks a course module and is renamed `requireCourseModule` (T4).
- A video lesson completes when the watched share reaches `lessons.completePct` (90 by default, `lib/schemas/settings.ts:94`; `app/api/beacon/route.ts:51`); a PDF or link completes when the learner marks it (`completeLesson`, `content/actions.ts:431`).
- Every hand-in goes through `handInAttempts` (`lib/data/attempts.ts:78`), which the worker also calls.
- An assessment needs `opensAt` and `closesAt` (`lib/models/assessment.ts`, `closesAt` read in about 35 files); a credit course refuses a question without an outcome (`app/(app)/courses/[offeringId]/assessments/actions.ts:252`, `:715`).
- A class holds at most 1,000 enrolments, dropped ones included (`MAX_ENROLLMENTS`, `lib/schemas/structure.ts:398`).
- `My courses` is pre-loadable (`app/(app)/courses/page.tsx:26-36`) but its learner cards show lesson progress (`lib/data/classroom.ts:68-70`, `:208-214`), a record (02 §6.2).
- Settings are ten groups with 60 fields on a page each (`lib/schemas/settings.ts`, `app/(app)/admin/settings/[key]/page.tsx`); labels name "Skill-course attendance", "the Examination Policy" and "CE report".
- No announcement feature exists. Fan-out of a plan e-mail in chunks of 500 with one job id per student is the pattern to copy (`worker/jobs/mail.ts:48-111`).
- The bell links to `/notifications` (`Bell`, `app/(app)/layout.tsx:135`) until T18.
- `/admin/integrations` holds three things with no other home: GitHub's state and the projects whose sync failed, the exam section's file exchanges, and the workspace's own jobs that ran out of tries, with **Retry** (M19-A13). The platform's own failed jobs are on `/platform/health`.
- The viewer carries `workspace.modules` already (`lib/auth/session.ts`), and they are read in one place: `permissionsOf` (`lib/domain/permissions.ts`). Nothing is gated by module yet.
- M19b cut a page's reads: the session at an address reads its workspace once (`activeWorkspaceAt`, `lib/auth/host.ts`), `getViewerFacts` takes a student's enrolments from `enrolledOfferingIds`, and a lesson's own document is cached (`readLesson`, `lib/data/content.ts`). The gates of §6.2 add no query.
- Our product's name is written through `BRAND` in 24 files and the mark in 4; `BRAND` (`lib/schemas/common.ts`) feeds most of them. The colour tokens a brand would change are three: `--brand`, `--brand-soft` and `--brand-ink` (`app/globals.css`).
- Share-link tokens are 18 random bytes (`app/(app)/tests/actions.ts:54`), looked up by a platform-wide unique index (`lib/models/test-link.ts`).

## 3. Scope

### In

| Id | What is built |
|---|---|
| SMP-01 | The registry in `lib/schemas/modules.ts`; `requireModule`, `hasModule`; menu, course tabs, form fields, settings, permissions offered and worker jobs follow the workspace's modules |
| SMP-02 | "New course" with one field; it creates the course and its one open run, with the creator as teacher and a first module, and opens it |
| SMP-03 | The course checklist on the Overview; **Publish course** refuses until what is required is done |
| SMP-04 | Words by kind (one pure function); academic fields, labels and columns shown only with their module |
| SMP-05 | Add students by e-mail (new addresses are invited through M19); a join link per course, on or off, renewable |
| SMP-06 | Announcements: posted by a course's teachers or assistants, shown on the course, sent in the app and by e-mail by the worker |
| SMP-07 | A quiz as a step in a course module, built in the quiz builder, taken from the lesson list |
| SMP-08 | Completion per step and per course; the course's completion date kept on the enrolment for M21's certificates |
| SMP-09 | Settings as one page with a section per group of an on module, plain labels, read-only values, Edit in a modal |
| SMP-10 | A CSV of a course's students and their progress |
| SMP-11 | **Your brand** in Settings: logo, colour, contact, and the address with 90 days of the old one leading to it; one `brandOf(workspace)` wherever a student would see our name; **Help** with the teacher's contact; deleting a workspace that is still empty |
| SMP-12 | A student asks under a lesson; its teacher or an assistant answers there |
| SMP-13 | **See it as a student** on a course and on a test; nothing is recorded |
| SMP-14 | A notice to everyone in the workspace, or to groups, on Home, in the bell and by e-mail |
| SMP-15 | Groups: named lists of a workspace's students |
| 04-UX §6 | The screens assigned to M20 put right (T19) |
| 04-UX §5 | The automated UX check `tests/e2e/ux.spec.ts` (T20) |

### Out

| Out | Why |
|---|---|
| Price, course page, checkout, coupons, certificates, earnings | M21 (STO-01 to STO-14). M20 leaves a place in the checklist and in the join flow (§4.3, §10.3) |
| Batches with dates, bulk CSV invites, a join link per batch | M23 (INS-01, INS-03) |
| Reshaping structure, internal marks and outcomes | M24 (UNI-01 to UNI-07); M20 only hides them when their module is off, and shows the marking policy in Settings with an Edit modal per kind of course (§7.11) |
| Choosing between courses and tests, only courses and only tests, and the home of a workspace with only tests | M20b (TST-01). The registry here already lets `courses` be off |
| The workspace's own domain, mail from it, taking "Powered by Aaksharkul" away | M25 (SIT-02, SIT-06) |
| A forum, replies between students, votes | 01 §10.2: under 10 % use one. A question is between a student and their teacher |
| Badges, leaderboards, forums, nudge engines, drip schedules | 01 §10.2; `product-and-usability-evidence.md` §6 |
| SMS or WhatsApp announcements | 01 §10.2; `video-live-and-hosting-cost.md` §5 |
| Taking a published course back to draft | Not asked. A lesson can be unpublished; a published quiz cannot (§10.5) |
| Text lessons | 01 §6.3 lists video, PDF and link |
| The superadmin's modules modal | M19 (WSP-09, UX-11); it uses `MODULE_NAMES` |
| A notice to a learner's phone by SMS when a course completes | Not asked; certificates are M21 |

## 4. Journeys

Typed entries count what a person types or chooses with the keyboard or a file picker; clicks are not entries.

### 4.1 A solo teacher, from sign-up to a published course

| # | Screen | What they do | Typed |
|---|---|---|---|
| 1–4 | `/signup` (M19 J1) | **Your name**, **E-mail**, **Password**, then the six-digit code | 4 |
| 5 | M19 J1 step 3 | The workspace's name | 1 |
| 6 | Home, card "Create your first course" → modal **New course** | **Course title**: "Spoken English in 30 days"; **Create course** | 1 |
| 7 | The course opens on its Overview. The checklist **Get your course ready** shows "Name your course" done | Clicks **Add lesson** on "Add and publish a lesson" | 0 |
| 8 | Lessons tab, modal **Add a video** | Drops a file in **Video file**; **Title** fills from the file name ("Lesson 1 greetings") | 1 |
| 9 | | **Add lesson**; the row shows "Draft" and "Making a phone copy…" | 0 |
| 10 | Row ⋮ → **Publish** | The row shows "Published" | 0 |
| 11 | Overview, checklist step "Publish the course" → **Publish course** | Confirm "Publish “Spoken English in 30 days”?" → **Publish course** | 0 |
| | **Total** | | **7** |

If the teacher retypes the lesson title, 8. M21 adds the price: 8, or 9. The first build needed 58 (01 §5 W8). M21's budget is therefore one typed entry before **Publish course**; a summary or cover required there would break 01 §9 rule 8 (§19 Q6).

### 4.2 Adding students

1. People tab (named **Students** for an Individual, 01 §6.4), button **Add students**.
2. Modal **Add students** (approved 18 Dec 2026), three tabs. **By e-mail**: type an address and press Enter or **Add**; it goes into the list below, with **Remove**. A paste of many is split. The list says at once who is in the course already and which address is not whole ("Not a full e-mail address. Remove it, or add it again written in full."); neither is added. An ID the workspace gave (M19 LRN-07), or a roll number, works in the same box. Button **Add 3 students**. Typed: 1.
3. **From a spreadsheet**: download the template (Excel, one column, E-mail), fill it, upload it. "50 are ready · 2 need fixing", each named by its row ("Row 14: “priya@” is not a full e-mail address."); add the 50 now, or fix the file and upload it again. Typed: 0.
4. Result in place (UX-26): "3 students added. 1 student was in this course already." Over the cap: "A course holds at most 1,000 students, dropped ones included."
5. Someone new gets a student's invitation (M19 J3): "Asha added you to Asha's Spoken English", which opens the workspace's address, where a code signs them in; no password. Someone who is already there gets the in-app notice "You were added to Spoken English in 30 days".
6. **Join link**: the link, **Copy link**, the switch **Join link on**, and **New link** (confirm "Make a new link? The current link stops working at once." → **Make new link**). While the course is a draft: "The link works once you publish the course."

### 4.3 A learner joins by link and finishes

1. Opens `https://asha.<our domain>/j/<token>`: "A course by Asha Rao"; the course title; "12 lessons · 2 quizzes · about 3 hours"; the first three lessons.
2. Signed out: the e-mail is typed here; **Join course** sends the code, asks a name from someone new (M19 J9), and joins. Signed in: **Join course**. Typed: 0 if signed in, 2 or 3 if not. A link from the teacher lets in someone new even where only added people may join: the link is how they were added.
3. Lands in the course on its Overview: **Start here** with the first step.
4. Watches a video to 90 %: the step shows "Done". Opens a PDF and clicks **Mark as done**. A quiz step opens the quiz's page; **Start**; answers; **Submit**: the step shows "Done".
5. When every published step is done, the Overview shows "You finished this course on 3 Feb 2027".
6. Other states on the link: "This link is turned off. Ask your teacher for a new one." · "This course is not open yet." · "This course is full." · already enrolled: **Open course**. A priced course (M21) shows M21's checkout instead of **Join course**.

### 4.4 Announcements

1. Overview, section **Announcements**, button **Post announcement**.
2. Modal **Post an announcement**, help "Every student of this course sees it here and gets it by e-mail." Fields **Title**, **Message** (rich text). Button **Post announcement**. Typed: 2.
3. It shows at the top of the section; students get a notice in the bell and an e-mail within a minute (worker). Row ⋮ → **Delete** removes it at once with "Announcement deleted. **Undo**" for 8 seconds; the e-mail already sent stays sent.
4. Learner: the section shows the three newest; **See all announcements** opens a side panel.

### 4.5 A quiz as a step

1. Lessons tab, **Add lesson** ▾ → **Quiz** (only with `assessments` on). Modal **Add a quiz**: **Title**; **Module** (only when the course has more than one). Button **Create quiz**. Typed: 1.
2. The quiz builder opens full screen (UX-06). The window fields are replaced by "Always open while the course is published". Questions are added as today.
3. Back on the Lessons tab, row ⋮ → **Publish** publishes the quiz and the step together. A quiz with no question: "Add at least one question first."
4. A published quiz step offers no **Unpublish** ("Students may have answered it.") and no **Delete**.

### 4.6 Downloading progress

People tab → **Download progress (CSV)**. A file `spoken-english-in-30-days-progress-2027-02-03.csv` downloads at once. Typed: 0.

### 4.7 Changing a setting

1. Menu → **Settings**. Left: **Workspace**, **Lessons**, **Live classes** (Individual defaults). Right: the chosen section's values as text.
2. **Lessons** → **Edit** → modal **Lesson completion**: **Watched share that completes a video** with "%" beside it. **Save changes**. The section shows "95 %" and "Saved." (UX-26). Typed: 1.

### 4.8 The teacher's brand (SMP-11; typed: 0 to 4)

1. Settings → **Your brand**: the logo, the colour, the contact and the address, as text and pictures, beside a small picture of how the sign-in page looks with them. Nothing set yet: the building and the platform's colour, and "Your students see your name and this building. Add your logo to make it yours."
2. **Edit** → modal **Your brand**: **Logo** (a drop area; cut to a square, 1 MB), **Colour** (a colour box with its code), **E-mail for questions**, **WhatsApp number (optional)**. Button **Save changes**. Every page, e-mail and file made from now on shows them.
3. **Address** · **Change**: **Your address**, the fixed part shown after the box ("asha**.aaksharkul.com**"). "Links to the old address will bring people here for 90 days. Your students sign in once more." Refused words as M19 §10.1's, and "This address is taken."
4. A student presses **Help** in the account menu: "Asha's Spoken English · asha@example.com · WhatsApp 98123 45678", each a link. With no contact set: the Owner's e-mail.
5. **Delete workspace**, at the foot of the **Workspace** section, for the Owner, while it has no student, course or test: "Delete Asha's Test Workspace? Nothing was made in it yet. This cannot be undone." with **Your password**. Button **Delete workspace**. Otherwise the row says "It has 3 courses and 12 students. Closing a workspace comes with export." (M26).

### 4.9 A question under a lesson (SMP-12; typed: 1 each)

1. Under a lesson a student writes in **Ask a question about this lesson** and presses **Ask**. "Asha will see this. You get a notice when it is answered."
2. Asha's bell: "Riya asked about Lesson 4". Her Overview says **2 questions wait for an answer**; pressing it opens a side panel with them, the oldest first, each with its lesson. She writes the answer, **Answer**.
3. Riya's bell: "Asha answered your question". Under the lesson the question and its answer now show to every student of the course, as "A student asked"; only the teachers and Riya see whose it is.
4. Riya can ask further under the same question. She can take back a question nobody has answered. A teacher can hide any.

### 4.10 A notice, and a group (SMP-14, SMP-15; typed: 2 and 2)

1. **People** → tab **Groups** → **New group**: **Name** ("NEET 2027 evening"), then **Add students**: search with checkboxes, or paste e-mails or IDs, one per line.
2. **Home** → section **Notices** → **Post a notice**: **To** (radio buttons: "Everyone", "Some groups", which shows the groups as checkboxes), **Title**, **Message**. Button **Post notice**.
3. Each student finds it on their Home, in the bell and by e-mail.

### 4.11 Seeing it as a student (SMP-13; typed: 0)

On a course or a test, **See it as a student** in the ⋮ menu opens it in a new tab as a student would meet it, with a line on top: "You are seeing this as a student. Nothing you do here is kept." In a course the teacher walks through lessons, published or not yet (marked "Draft: students do not see this"). In a test they get a paper, answer it and hand it in: "Your answers were not kept." with the marks the answers would have got.

### 4.12 The superadmin turns a module off (J8)

1. In M19's console the superadmin unticks **Outcomes (CO-PO)** for a University workspace.
2. On the next request of anyone there: no Outcomes tab, no "Thinking level (Bloom)" or **Course outcomes** in the question modal, no **Outcomes** settings section, no attainment report tab, no `outcomes.manage` among the permissions a role can be given; an old link to an Outcomes tab shows the not-found page; the `attainment` job is skipped. Ticking it again shows everything as it was (02 §10).

## 5. Data model

Every collection below is tenant-owned through `tenantScoped` (M19 §5.5) unless it says otherwise; "per workspace" indexes lead with `workspaceId`.

### 5.1 `announcements` (new, `lib/models/announcement.ts`)

| Field | Type | Required | Default | Limits and meaning |
|---|---|---|---|---|
| `offeringId` | ObjectId → offerings | no | null | the run it was posted to; null for a notice of the workspace (SMP-14) |
| `groupIds` | [ObjectId → groups] | yes | `[]` | a notice's groups, at most 10; empty with no `offeringId` means everyone |
| `authorId` | ObjectId → users | yes | — | a teacher or assistant of the run; for a notice, someone with `notices.send` |
| `title` | String | yes | — | trimmed, 3–120 characters |
| `body` | Mixed | yes | — | `RichTextDoc` (`lib/schemas/common.ts`), ≤ 100 KB, StarterKit nodes only |
| `deletedAt` | Date | no | null | set by Delete, cleared by Undo |
| `deletedBy` | ObjectId → users | no | null | |
| `createdAt`, `updatedAt` | Date | yes | timestamps | |

Index `{ workspaceId: 1, offeringId: 1, deletedAt: 1, createdAt: -1 }`: the course's list, or with `offeringId: null` the workspace's, newest first, without deleted ones. Invariant: posted only to a run that is not a draft; never edited (a correction is a new post). A run holds unbounded posts over time, but every read is paginated (10 a page).

### 5.2 `courses` (changed)

| Field | Change |
|---|---|
| `code` | No longer required; default `null`. Upper case, ≤ 20, as today. Asked for only with `structure` on |
| `credits` | Default `{ theory: 0, practice: 0, project: 0 }` instead of required |
| `title` | Unchanged (≤ 160); the only field "New course" asks for |

Index `{ workspaceId: 1, code: 1 }` unique becomes partial on `{ code: { $gt: '' } }`, named `workspaceId_1_code_1_set`, so courses without a code never collide; `workspaceId_1_code_1` is retired in `scripts/sync-indexes.ts`. Invariant in M20: with `structure` off, a course has exactly one run, created with it (M23 adds batches, which are further runs).

### 5.3 `offerings` (changed)

| Field | Change |
|---|---|
| `termId`, `batchId`, `programId`, `departmentId` | No longer required; default `null`. `createOfferings` (structure only) still requires them in its action |
| `category` | Unchanged; a course made by **New course** is non-credit (`'skill'` today) |
| `credits` | A new course's are zeros |
| `title` | A new course's run takes the course title, and follows a rename |
| `modules` | A new course's run starts with `[{ title: 'Module 1', order: 0 }]` |
| `joinToken` | New. String, default `null`; 24 characters (18 random bytes, base64url), as test links |
| `joinOpen` | New. Boolean, default `false`; `true` for a run made by **New course** |

Indexes: `{ joinToken: 1 }` unique, partial on `{ joinToken: { $gt: '' } }`, named `joinToken_1_set`, **not** led by `workspaceId`: the join page finds the workspace from the token, like `testlinks.token` (02 §7.4). The existing unique `{ courseId, termId, batchId, section }` (`lib/models/offering.ts:69`) becomes partial on `{ termId: { $gt: NO_ID } }` (`NO_ID`, `lib/models/tenant.ts`), named `courseId_1_termId_1_batchId_1_section_1_set`, the old name retired: it still stops two classes of a course in the same term, batch and section (structure), and lets a course without `structure` have several runs, as M23's batches need (M23 makes the same change; whichever milestone lands first writes it). With `structure` off, `createCourse` makes exactly one run, and no M20 action makes a second; that, not an index, is what keeps an Individual's course to one open run.

### 5.4 `lessons` (changed)

| Field | Change |
|---|---|
| `kind` | Enum gains `'quiz'` (`LESSON_KINDS` in `lib/schemas/content.ts:9`) |
| `assessmentId` | New. ObjectId → assessments, default `null`; required when `kind` is `quiz` |

Index `{ workspaceId: 1, assessmentId: 1 }` unique, partial on `{ assessmentId: { $gt: NO_ID } }`, named `workspaceId_1_assessmentId_1_set`: one step per quiz; it serves the hand-in's lookup of the step (§8.5) and the builder's "is this a step?" read. Invariants: a quiz step's file, URL and duration fields stay null; its assessment belongs to the same run (`offeringId`), mode `quiz`.

### 5.5 `enrollments` (changed)

| Field | Change |
|---|---|
| `completedAt` | New. Date, default `null`: the first time every published step was done (§10.4). Never cleared; never set by a person |

No new index: completion reads `{ offeringId, studentId }` (unique) and the export reads `{ offeringId, status }`.

### 5.6 `notifications` (changed)

`NOTIFICATION_KINDS` (`lib/models/notification.ts:4`) gains `announcement.posted` (to the run's active students; `href` the course with `?announcement=<id>`), `course.enrolled` (to an existing account added by a teacher; `href` the course), `notice.posted` (`href` `/home?notice=<id>`), `question.asked` (to the run's teachers and assistants) and `question.answered` (to who asked; both `href` the lesson with `?question=<id>`). T18 adds `video.ready` (choice D, approved 18 Dec 2026): to whoever uploaded a draft lesson's video, when its copy for phones is made; `href` the lesson, and `lessonId`, a new optional field, names it for the notice's **Publish lesson**. On the main site M19 adds `?w=<slug>`; on an address the path is enough.

### 5.7 `workspaces` (changed)

| Field | Type | Required | Meaning |
|---|---|---|---|
| `brand` | `{ logoKey, colour, email, whatsapp }` | no | `logoKey`: a key of purpose `workspace-logo` (new: JPEG, PNG or WebP, 1 MB, cut to 512 × 512); `colour`: `#RRGGBB`; `email`; `whatsapp`: `+91` and ten digits. Each may be missing |
| `previousSlug`, `previousSlugUntil` | String, Date | no | the address before the last change, held 90 days |

Index added: `{ previousSlug: 1 }` unique, partial on `{ previousSlug: { $gt: '' } }`, named `previousSlug_1_set`: the old address finds its workspace, and nobody else can take it meanwhile. A second change within the 90 days lets the first old address go; the modal says so.

### 5.8 `groups` (new, `lib/models/group.ts`) and `memberships.groupIds`

`groups`: `name` (2–40 characters, unique in the workspace whatever its case), `createdBy`, timestamps; at most 200 in a workspace. `memberships.groupIds`: [ObjectId], at most 20. Index `{ workspaceId: 1, groupIds: 1 }`: a group's people, a notice's readers, M20b's tests. A group is a list to write to and give tests to; it gives no permission and no access to a course.

### 5.9 `lessonquestions` (new, `lib/models/lesson-question.ts`)

| Field | Type | Required | Limits and meaning |
|---|---|---|---|
| `offeringId`, `lessonId` | ObjectId | yes | the lesson it was asked under |
| `askedBy` | ObjectId → users | yes | an active student of the run |
| `text` | String | yes | plain text, 3–1,000 characters |
| `replies` | [{ `by`, `staff`: Boolean, `text` ≤ 2,000, `at` }] | yes | at most 20; by the run's teachers and assistants, or by who asked |
| `waiting` | Boolean | yes | true when the last word is the student's |
| `hiddenAt`, `hiddenBy` | Date, ObjectId | no | taken back by who asked (only with no reply), or hidden by a teacher |

Indexes `{ workspaceId: 1, lessonId: 1, hiddenAt: 1, _id: -1 }` (under the lesson); `{ workspaceId: 1, offeringId: 1, waiting: 1, _id: 1 }` (the teacher's list). At most 500 questions a lesson: past it the form says "This lesson has many questions already. Ask your teacher directly."

### 5.10 Unchanged on purpose

`lessonprogresses` (a quiz step writes `completedAt` like a PDF does), `assessments` (a quiz step is an ordinary quiz; whether it is a step is read from `lessons`), `settings` (one document per workspace and key, M19 §5.4).

## 6. Permissions and modules

### 6.1 The registry — `lib/schemas/modules.ts`

M19 created the file with `MODULE_KEYS`, `ModuleKey`, `MODULE_NAMES` (name on screen and one line, 01 §6.3) and `KIND_MODULES` (each kind's starting set). M20 adds the key `courses`, on in every kind's starting set, with the permissions `courses.create`, `courses.build`, `courses.manage` and `courses.view`; `NEEDS_COURSES`, the seven modules that have no effect while it is off (01 §6.3); and what each module owns:

```ts
import type { JobName } from '@/lib/schemas/jobs';
import type { SettingsKey } from '@/lib/schemas/settings';

export const COURSE_TABS = ['overview', 'content', 'people', 'live', 'assessments', 'bank', 'outcomes',
  'marks', 'records', 'projects', 'syllabus', 'plan'] as const;
export type CourseTab = (typeof COURSE_TABS)[number];

export type ModuleParts = {
  menu: readonly string[];          // hrefs of items in components/app-nav.tsx
  tabs: readonly CourseTab[];       // tabs under /courses/[offeringId]
  settings: readonly SettingsKey[]; // sections of /settings
  jobs: readonly JobName[];         // a job runs when any module listing it is on
};

export const MODULE_PARTS: Record<ModuleKey, ModuleParts>;
```

Permissions are not repeated here: each permission in `lib/schemas/permissions.ts` already names its module (M19 §6.2). `JobName` is a new `JOB_NAMES` list in `lib/schemas/jobs.ts` (the 25 names of §6.4), from which `lib/queue.ts` derives its name types. Form fields are gated in code with `hasModule`; §6.5 lists every one.

| Key | `menu` | `tabs` | `settings` | `jobs` |
|---|---|---|---|---|
| `core` | `/home`, `/learning`, `/people`, `/settings`, `/admin/audit` | — | — | send, fanout, push, pushSend, moveRecords, proctorRetention (§6.4) |
| `courses` | `/courses` | overview, content, people | lessons | transcodeLesson, courseCompletion |
| `assessments` | — | assessments, bank | — | assessmentSweep, testStats, makeTestFile |
| `live` (in no kind's starting set, D27) | `/meetings` | live | attendance | finalizeLiveSession, liveSweep, liveControl |
| `tests` | `/tests` | — | — | assessmentSweep, testStats, makeTestFile |
| `store` | filled by M21 | M21 | M21 | M21 |
| `batches` | filled by M23 | M23 | M23 | M23 |
| `structure` | `/catalog`, `/admin`, `/admin/departments`, `/admin/programs`, `/admin/terms`, `/admin/offerings` | syllabus, plan | — | — |
| `evaluation` | `/admin/exams`, `/results`, `/reports` | marks, records | evaluation, ceTrend, grading | internalMarks, internalMarksNightly, lockOffering, gradeSheets |
| `outcomes` | `/reports` | outcomes | attainment | attainment |
| `lab` | — | — | codeRunner | gradeCode |
| `proctoring` | — | — | proctoring | — |
| `projects` | — | projects | projects | githubProject, githubNightly |
| `engagement` | `/reports` | — | engagement | engagementSnapshot, engagementNightly |
| `ai` | — | — | — | draftQuestions |
| `site` | filled by M25 | — | — | — |

An href or job listed under several modules is on when any of them is on (`/reports` shows when `evaluation`, `outcomes` or `engagement` is on; each of its tabs needs its own). An href listed under none (`/profile`, `/notifications`) is always shown. Syllabus and Course plan follow `structure`, because no module of 01 §6.3 names them and both come from the university's course records (§19 Q2).

### 6.2 Reading a workspace's modules

- **Where:** `viewer.workspace.modules`, read live with the rest of the viewer on every request (02 §8.3), memoised for the request by `getViewer()`. No extra query, no cache entry, no tag: modules are an access check (02 §6.3). The superadmin's change applies to the next request.
- **`courses` off** takes the seven modules that need it with it: `loadViewer` puts only the modules that have effect into `viewer.workspace.modules` (`effectiveModules`, §10.1), so nothing else has to know. The stored list keeps them, and turning `courses` on again brings them back.
- **Pure checks** (`lib/domain/modules.ts`, §10.1): `moduleOn`, `hrefOn`, `tabOn`, `settingsOn`, `jobRuns`, `permissionOn`.
- **`requireModule(key)`** (`lib/auth/modules.ts`): no viewer, or the module off → `notFound()`, as `requireTeach` does (`lib/auth/access.ts:124-127`). Called first in every page and layout of a module, in every exported DAL function of a module's area (so the mobile API, which calls the same DAL, follows), and in every action of a module. A course's assessment needs `assessments`, a standalone test needs `tests` (`requireAnyModule(['assessments', 'tests'])` where one function serves both, decided in `assessmentAccess`).
- **`hasModule(key)`**: the boolean, for a field, a column or a card, and for route handlers, which answer 404 themselves (03 §4.3).
- **Worker:** M19's job wrapper (`worker/index.ts`, M19 §8.7), after parsing, reads `Workspace.findById(payload.workspaceId, { modules: 1, status: 1 })` (platform-wide, no scope) and, when `jobRuns(name, modules)` is false, logs `job.skipped` with the reason `module off` and completes the job without running it (no retry). A sweep's fan-out adds `modules: { $in: <the job's modules> }` to M19's `Workspace.find({ status: 'active' })`.
- **A pre-loadable region** (the course header, Settings) holds the tabs or sections it rendered for at most the `screen` lifetime, 60 s (`next.config.ts`); a click on a stale tab reaches a page that 404s. Accepted: the change is rare and made by the superadmin.

### 6.3 Permissions

| Gate | What it allows here |
|---|---|
| `courses.create` | **New course**; the creator becomes the run's teacher |
| `courses.manage` | Everything a teacher may do in every course of the scope: publish, add students, join link, announcements |
| `courses.view` | Read every course, its roster and progress, and download the CSV |
| `workspace.settings` | `/settings`: every section, the brand and the address. Deleting an empty workspace is the Owner's |
| `courses.build` | The lessons, files, quiz steps and question bank of every course in scope, and nothing about its people or marks (§6.6) |
| `notices.send` | A notice to everyone or to groups. Owner and Admin have it; a custom role may |
| `members.manage` | Groups: making them and putting students in them |
| `members.manage` | Not needed to add students to one's own course: the course's teachers add students through it (record-based, 01 §7.2) |
| `'member'` + record check | Inside a course: `teach` (publish, students, join link, announcements, export), `assist` (lessons, quiz steps, announcements, export), `learn` (own progress, join) |
| `'account'` | `joinCourse`, the join page |

A permission whose module is off is never granted: `permissionOn(p, modules)` drops it where M19 builds the viewer's permission set (`lib/domain/permissions.ts`, M19 §10.2), and M19's role editor lists only permissions of on modules. No preset changes: Owner, Admin and Teacher (01 §7.3) create courses; Assistant and Student act only inside their courses.

### 6.4 Jobs

`JOB_NAMES` (25): mail `send`, `fanout`, `push`, `pushSend`; media `transcodeLesson`; sync `githubProject`, `githubNightly`; compute `moveRecords` (M19 T8), `finalizeLiveSession`, `liveSweep`, `liveControl`, `assessmentSweep`, `proctorRetention`, `gradeCode`, `testStats`, `makeTestFile`, `draftQuestions`, `internalMarks`, `internalMarksNightly`, `lockOffering`, `gradeSheets`, `attainment`, `engagementSnapshot`, `engagementNightly`, and the new `courseCompletion`.

`proctorRetention` is listed under `core`, so it runs whatever the modules: it deletes camera snapshots on schedule (03 §5.10), and turning Proctoring off must not keep personal data longer. 02 §11 lists it under `proctoring`; §19 Q11 asks for that line to change.

### 6.5 Fields, labels and columns by module (SMP-04)

| Where | Field, label or column | Shown only with |
|---|---|---|
| Course header (`courses/[offeringId]/layout.tsx`) | code, term, "Section X", "N credits · T-P-Pj" or "Non-credit" | `structure` |
| `OfferingCard` | code on the cover, term, "Section", credits label, "Course plan published" | `structure` |
| Overview | "Catalogue course ready", "Write the course plan", "Schedule the sessions", "Publish to students" (the university checklist, `page.tsx:69-145`) | `structure`; otherwise §10.3's checklist |
| Overview | What you'll learn (outcomes, `page.tsx:61`) and outcome labels in Up next | `outcomes` |
| Overview, Lessons | "attendance N %" of a non-credit course | `structure` |
| People tab | Roll number (under the name), the non-credit attendance column | `structure` |
| People tab | Live attendance | `live` |
| People tab | Engagement, Signals, band and trend filters, **Work it out again**, low-engagement tile | `engagement` |
| Question modal (`components/question-dialog.tsx:261-270`, `:291-325`) | Thinking level (Bloom), Course outcomes | `outcomes` |
| Question modal | **Suggest outcomes** | `outcomes` and `ai` |
| Builder (`components/assessment-builder.tsx`) | outcome warnings (`:155-162`), Bloom labels (`:533`), draw by outcome (`:1212-1223`) | `outcomes` |
| Builder, New assessment modal | Counts toward (`assessment-builder.tsx:364`, `new-assessment-dialog.tsx:43-74`) | `evaluation` |
| New assessment modal | types Learning record, Lab record | `evaluation` |
| New assessment modal, builder | types Coding test, Lab test, Coding competition; code questions; languages | `lab` |
| Builder | Proctoring section (`:391`, `:841-915`) | `proctoring` |
| Builder, question bank | **Create with AI**; Suggest marks in grading | `ai` |
| `saveItem`, `publishAssessment` | "Tag the question with at least one course outcome" | `outcomes` (and a credit course, as today) |
| M19's Add person and person panel | Roll number, employee id, batch and section, department, school | `structure` |
| Home | plan requests, readiness chart, "needs setting up", department tiles | `structure` |
| Home | internal marks cards | `evaluation` |
| Home | engagement cards | `engagement` |
| Home, Overview | today's live classes, next live class | `live` |

An action never trusts a missing field: a module's field posted to a workspace without the module is refused with VALIDATION ("This option is not available in this workspace.", `requireOption`). What a question already holds is kept while it is edited without the module, so it is there when the module comes back.

### 6.6 Building without seeing people (`courses.build`)

`offeringAccess` gains `build`, between `assist` and `oversee`: someone with `courses.build` over the run and no closer tie to it. `builds(access)` is true for whoever instructs and for `build`; the content actions, the lesson pages, the quiz builder and the course's question bank ask `builds` where they asked `instructs`. For `build` the course shows Overview (without progress, students or announcements), Lessons and Question bank; People, Live, marks, hand-ins and results are not found. Publishing the course stays with those who lead it; publishing a lesson is allowed.

## 7. Screens

Patterns are those of 04-UX §2, controls those of 04-UX §3. Every screen: title, one line of help, the main button at the top right (UX-33), one main button (UX-25), at most two screens tall on load (UX-22), main information and main button on the first screen at 1366×768 and 360×800 (UX-21), touch targets of 44×44 (UX-30), words of the kind (UX-32, §10.2). Every list M20 builds or changes pages at 10 rows, the code's page size (04-UX §4, `pageSize` in `lib/schemas/common.ts`). "Live" and "pre-loadable" are 02 §6.2's stages.

### 7.1 The menu — `components/app-nav.tsx` (live, as today)

Items keep their look, order and groups; **no restyle of the sidebar or the header is part of this milestone**. M19's conditions (M19 §7.9) stay; M20 adds `hrefOn(href, modules)` and labels by kind: the People item reads **Students** for an Individual and **People** otherwise (01 §6.4). "Dashboard" keeps its name: it is in the mock-ups approved on 18 Dec 2026.

| Kind (starting modules, M21 built) | A solo Owner sees |
|---|---|
| Individual (`core`, `courses`, `assessments`, `tests`, `store`) | Home, My courses, Tests, Students, Earnings (M21), Settings; My learning when enrolled somewhere; Meetings once `live` is turned on |
| Institute (adds `batches`) | the same, with People, and Batches from M23 |
| University (`core`, `courses`, `assessments`, `tests`, `structure`; `store` off) | Home, My courses, Course catalogue, Tests, Results, Departments, Programmes, Terms, Structure overview, Offerings, People, Settings; Meetings, Reports and Exams once their modules are on |

A student, on the workspace's address, sees at most Home, My courses, Tests, Meetings and Results (M19 §7.11), each by its module too (UX-36). The account menu there gains **Help** (§7.17).

The approved plan named five items for a solo teacher; Tests is on for an Individual and stays (§19 Q1, settled); the Activity log is the last section of Settings, not a menu item.

### 7.2 Home — `/home` (live, as today)

- A viewer with `courses.create` and no course: a card **Create your first course**, "Give it a name. Everything else can wait." with **New course** (opens §7.4). It is the page's main button.
- The cards of §6.5 follow their modules.
- **Notices** (§7.16): a section on a student's Home with the three newest for them, and on the Home of whoever holds `notices.send`, with **Post a notice** and the same section.
- Nothing else changes here (M19 reshaped Home by permission).

### 7.3 My courses — `/courses` (**live from M20**)

- Pattern: page. Becomes live (`await connection()`), because a learner's card shows progress, a record (D1, 02 §6.2); it was pre-loadable (`page.tsx:26-36`).
- Header: **New course** (main button) for `courses.create` when `structure` is off.
- Search box "Search courses" (placeholder "Course title"); the term and department dropdowns only with `structure` (UX-15).
- Cards (`OfferingCard`): cover, title, teachers, status label (Draft, Published, Finished), the learner's "4 of 12 steps"; structure labels per §6.5.
- Empty, teacher: "No courses yet. Create one: it takes a name." with **New course**. Empty, learner: "Courses you join appear here." Empty search: "No course matches. Try another word from its title."

### 7.4 New course — modal (`NewCourseDialog`, from `/courses` and `/home`)

| | |
|---|---|
| Pattern | Modal, small (UX-04, 04-UX §2) |
| Title, help | **New course** · "Give it a name. You can change it later and add everything else inside." |
| Field | **Course title**: text box (UX-15), required, 3–160 characters; placeholder "For example: Spoken English in 30 days" (UX-17) |
| First lessons (optional) | A drop area for videos and PDFs, several at once, with the list of what was chosen (approved with version 2 of the mock-ups). Each file becomes a draft lesson of Module 1, named after its file, in the order given. They are sent once the course is made, while the teacher goes on working: nothing is stored for a course nobody made |
| Button | **Create course** (UX-25); on success the course opens (UX-26) |
| Errors beside the field (UX-19) | "Enter a title of at least 3 characters." · "Use at most 160 characters." |
| Errors at the top | With `structure` on: "In this workspace, courses are set up from the catalogue." · no `courses.create`: "You do not have access to this action." |

### 7.5 A course — layout and header (`/courses/[offeringId]/layout.tsx`, pre-loadable, as today)

- Header (approved with version 2 of the mock-ups, 18 Dec 2026): one card. On the Overview only, the cover across the top as a banner, with its own camera button: **Add a cover photo** or **Change cover** opens the file picker, or a picture is dropped on it; it is cut to the frame, saved at once and shown from the moment it is chosen. Over its lower edge the workspace's logo (its building until it has one), which no course asks for. Then the title, the status label (Draft, Published, Finished) and one line of facts: teachers ("No teacher yet", "No faculty assigned"; left out for someone who teaches it alone), lessons, quizzes, minutes of video, students; structure facts per §6.5. ⋮: **Rename**, **Remove the cover photo**.
- While the course is a draft (no `structure`), beside the title on every tab: what is needed as a small bar ("1 of 2 · add a lesson", "Ready to publish") and **Publish course**, which can be pressed once nothing is missing.
- Tabs: `tabOn` and the viewer's access. Individual defaults, teacher: Overview, Lessons, Live, Assessments, Question bank, People (named Students). Learner: Overview, Lessons, Live, Assessments. The teacher's tab is renamed from "Content" to **Lessons**, the learner's word.
- Each tab's page calls `requireModule` of its tab (§6.1) before anything else.

### 7.6 Overview — `/courses/[offeringId]` (live, as today)

Pattern: page with sections (04-UX §2). Teacher, left column:

1. **Get your course ready** (`Checklist`), from `getCourseChecklist` (§10.3), only for a run whose workspace has `structure` off; with `structure` on, the university checklist stays as it is (M24 reshapes it).

   | Step | Done when | Detail when not done | Action (link) |
   |---|---|---|---|
   | Name your course | always (made with it) | — | **Rename** → modal **Course name**: **Course title** (text box) · **Save changes** |
   | Add a lesson (required) | a published step, or a draft that goes live with the course | "A video, PDF notes, a link or a quiz." | **Add a lesson** → Lessons tab, its modal; done: **Add more** |
   | Add students (optional) | at least one active enrolment | shown as the **Join link** card beside the checklist, not as a step | **Add students** → People tab, its modal |
   | *(M21, with `store` on: its selling steps, here)* | | | |
   | Publish the course (required) | the run is not a draft | in the header (§7.5), not in the list | **Publish course** → confirm modal |

   Confirm (UX-27, publishing cannot be undone here): "Publish “Spoken English in 30 days”?" · "3 lessons go live with it. Students you add, and anyone with the join link, can then open it. You can keep adding lessons." · **Publish course** / **Cancel**, neither preselected. Publishing the course publishes its draft lessons in the same write (approved 18 Dec 2026); a draft quiz stays one until it is published with its questions. Refused: "Add at least one lesson first." Once published the checklist gives way to the numbers: **Students** (with the last 12 weeks), **Learned this week**, **Finished the course**.
2. **Questions** (§7.8b), only when some wait: "2 questions wait for an answer" with **Answer them**.
3. **Announcements** (§7.8).
4. Class progress (as today, `ClassCard`).

Learner: **Start here** or **Resume** with the next step; "4 of 12 steps done"; "You finished this course on 3 Feb 2027" once `completedAt` is set; **Announcements**. Right column as today, by module (§6.5).

### 7.7 Lessons — `/courses/[offeringId]/content` (live, as today)

- Pattern (approved with version 2 of the mock-ups, 18 Dec 2026): page; every module is a card that opens in place to its steps, one open at a time (`?module=`, `none` for all closed), and **Add a module** under the last. A card says its number, name, "2 of 5 published" and **Publish all**, and, open, what is included. Modules are put in order from their ⋮, steps by their handle or their ⋮.
- Four buttons beside the title, not a menu: **+ Video**, **+ PDF**, **+ Link**, **+ Quiz** (only with `assessments`), each into the open module. A new course has **Module 1**, open and empty: "No lessons yet" with the same ways to begin (UX-28).
- **Files dropped anywhere** on the page, or chosen several at once, become draft lessons of the open module, named after their files, one after another in the order given. A small panel at the foot of the screen shows each file's progress, with **Retry** and **Remove**; it stays while the teacher moves about the app, and leaving the site meanwhile is asked about.
- **Add a video** (modal, medium): **Video file** drop area with Browse, name, size and progress (UX-15); **Title** text box, filled from the file name without its extension and changeable (UX-20); **Module** dropdown, shown only when the run has two or more modules (UX-15, 5–15 options; 40 at most, so a searchable dropdown is not needed); **More options** (one level, UX-05): **Description** (rich text, optional), **Thumbnail** (drop area, optional), **PDF notes** (drop area, up to 5, optional). Button **Add lesson**. **Add PDF notes** and **Add a link** are the same with **PDF file** or **Link** (text box with the URL keyboard, "The full address, starting with https://").
- **Add a quiz** (modal, small): **Title** text box; **Module** dropdown as above. Button **Create quiz**; on success the builder opens (UX-26: a place to work in).
- A quiz step's row: a quiz mark, title, "Quiz", status label (no question count: the lesson tree is a server cache that question edits do not expire); it links to the quiz's page (learner) or its builder (teacher). A draft step has **Publish** in its row. Row ⋮ for a published quiz step: **Unpublish** and **Delete** disabled with "A published quiz stays published: students may have answered it." (UX-03).
- **Unpublish** of a video, PDF or link, or of all a module holds, happens at once with "“Lesson 1 greetings” unpublished. **Undo**" (UX-27); **Delete** keeps its confirm (the file is removed for good).
- Learner: unchanged, with quiz steps in order and "Done" after a hand-in.
- The lesson page `/content/[lessonId]` (teacher: read-only sections with Edit modals, the full-screen lesson editor of UX-06) is unchanged, except that a quiz step's id redirects to its builder (teacher) or its page (learner).

### 7.8 Announcements — a section on the Overview, a side panel, a modal

- Section **Announcements**: teacher help "Post a notice. Students see it here and get it by e-mail."; learner help "Notices from your teacher." The three newest: title, "Asha Rao · 3 Feb, 10:30 AM", the first two lines of the message; **See all announcements** opens a side panel (`SidePanel`, `?announcements=1`, UX-12, UX-14) with all of them, 10 a page, newest first.
- **Post announcement** (outline button in the section; teachers and assistants): modal, medium. Fields: **Title** (text box, 3–120), **Message** (rich text: writing is an exception to UX-01). Button **Post announcement**. Errors beside fields; "Post at most 10 announcements a day in one course." at the top.
- Row ⋮ (author, teachers): **Delete** → removed with "Announcement deleted. **Undo**" (8 s).
- A notice in the bell opens the course with the panel open on that announcement (`?announcement=<id>`).
- Empty: teacher "No announcements yet. Post one to tell every student at once." · learner "No announcements yet."
- Live (inside the live Overview).

### 7.8b Questions under a lesson — on `/content/[lessonId]`, and a side panel on the Overview

- **Under the lesson** (live): heading **Questions**; for a student a text area **Ask a question about this lesson** (3–1,000) with **Ask** (writing: a UX-01 exception, like a chat box); then the questions, the newest first, ten a page, each with its replies. A student's own reads "You asked"; anyone else's "A student asked". Teachers and assistants see the name, and **Answer** or **Hide** (with **Undo**) on each. Empty: "No questions yet." and, for a student, "Stuck? Ask here: your teacher gets a notice." On a phone the section starts closed below the lesson, as the course's modules do, so the page opens within two screens (UX-22); a notice about a question (`?question=`) opens it.
- **The panel** (`SidePanel`, `?questions=1`): the waiting ones of the course, the oldest first, each with its lesson's name as a link and a text area **Your answer** with **Answer**. An answered one leaves the list.
- No question box on a lesson that is a draft, for `build`, or while seeing it as a student.

### 7.9 People — `/courses/[offeringId]/people` (live, as today)

Named **Students** for an Individual (01 §6.4). Pattern: page with sections. As approved on 18 Dec 2026:

1. **Students**, one card. One row: the search "Name or e-mail" (or roll number, with `structure`); the dropdown **All students**, In the course, Finished, Dropped; the engagement filters with `engagement`; **Download progress** (its icon alone on a phone); **Upload CSV** with `structure` (M24 reshapes it); **Add students** (main). Under it the whole course in one line: "**48** students · **31** learned this week · **12** finished · **2** dropped", with "below 75 % attendance" and "low engagement" where their modules are on. Table: **Student** (name, e-mail; roll number with `structure`), **Progress** (a bar, "8 of 12"), **Live attendance** (`live`), **Engagement** (`engagement`), **Last active** ("Today", "Yesterday", "3 days ago", the date, "Never"), **Status**. No ⋮: what is done to a student is in the side panel. On a phone each row is a card. Ten a page (`pageSize`, 03 §4.2); by roll number with `structure`, else by name.
2. A name opens a side panel (UX-12) at `?student=<enrollmentId>` (UX-14), and its row is tinted: status, joined on, finished on, last active, minutes of video watched, quizzes taken and their average, engagement; "8 of 12 steps · 4 left to finish the course"; the steps with "Done 3 Feb" or "Not yet", five and then **See all 12**. At the foot **Drop from the course** (at once, with **Undo**) or **Add again**; **Full record** opens the existing student page when `live`, `engagement` or `evaluation` is on.
3. **Add students** (modal, §4.2): tabs **By e-mail** (`PeopleInput`), **From a spreadsheet**, **Join link**. The file is read in the browser and never sent; the people go to the server 50 at a time, so a sheet of 1,000 is never one slow request. Join link: the switch takes effect at once (UX-15); **New link** asks first, in place.
4. **Teachers** or **Faculty** by kind. **Teaching assistants** modal: `PeoplePicker` with the chosen people listed below the search, each with **Remove** (04-UX §3), not chips.

Empty: "Nobody is enrolled yet. Add students by e-mail, or share the join link."

### 7.10 Join — `/j/[token]` (`(auth)`, live, its own boundary like `/t/[token]`)

- Pattern: a short public page (like a test's share link), on the workspace's address; opened on the main site it goes on there, as a test's link does (M19 J13). `proxy.ts` lets `/j/` through signed out.
- Shows (approved 18 Dec 2026): the workspace's mark and name, "A course by <teachers>", the course title (heading), "12 lessons · 2 quizzes · about 3 hours" (the length of its videos), the first three published steps with their minutes or questions and "and 11 more", "Powered by Aaksharkul". Nothing else: no student names, no counts of students, and no cover, which only someone signed in may load.
- Signed in, open: **Join course** (main). Already enrolled, or teaching it: **Open course**. Signed out: **Your e-mail** and **Join course** here, which send the code; after it the person is back here and joined in one step, in the tab that asked. A student without an e-mail: **I have an ID and a PIN**.
- Closed states (no button): "This link is turned off. Ask your teacher for a new one." · "This course is not open yet." · "This course is full." An unknown token: the not-found page.

### 7.11 Settings — `/settings` (live, since it shows the activity log and the exam section's files; `workspace.settings`)

- Pattern: one page (UX-11): a list of sections on the left (on a phone, a **Section** dropdown at the top), the chosen section on the right (`?section=<key>`, UX-14). Each section shows its values as label and value pairs and one **Edit** (UX-01, UX-02); Edit opens a modal (`?section=<key>&new=edit`) with that section's fields; **Save changes** keeps the person on the section, showing the new values and "Saved." (UX-26). Each section says "Last changed by Asha Rao on 3 Feb 2027" or "The recommended values apply."
- Sections, in this order, each only when `settingsOn` (§10.1):

| Section (key) | Fields in the Edit modal, with control | Module |
|---|---|---|
| **Workspace** | **Name**: text box, 2–80 (M19 §5.1). At the foot **Delete workspace** (§4.8 step 5) | core |
| **Your brand** | The **logo** stands at the top and is changed where it is shown: its camera, or a picture dropped on it, saved at once (the owner, 18 Dec 2026). Two Edits: **Colour and contact** (**Colour** colour box with its code, **E-mail for questions** e-mail box, **WhatsApp number (optional)** phone box) with a preview that follows what is typed, and the **Address** (text box with the fixed part after it; §4.8 step 3). Beside the values, a small picture of the sign-in page with them | core |
| **Lessons** (`lessons`) | **Watched share that completes a video**: text box, number keypad, "%" beside it, 1–100 (UX-15, never `type="number"`) | courses |
| **Live classes** (`attendance`) | **Share of a live class that counts as present**: % box | live |
| **Coding** (`codeRunner`) | **Languages**: the table editor (large modal, 04-UX §2); **Wait between runs**: number box with "seconds" | lab |
| **Proctoring** (`proctoring`) | **Keep camera snapshots for**: number box with "days" | proctoring |
| **Marking policy** (`evaluation`, 29 fields) | Read-only, by kind of course (theory, practice, project), each with its own **Edit**: three modals, theory's in two steps (UX-05); the existing fields until M24, whose full-screen editor replaces them. Changed in the UX sweep of 18 Dec 2026: no page of its own | evaluation |
| **Grades** (`grading`) | the scale table (large modal); **Grade for an absence**: text box; **Points for an absence**: number box; **Show SGPA**: checkbox | evaluation |
| **Marks trend** (`ceTrend`) | **Tests looked at**, **Fewest tests for a trend**: number boxes; **Change that counts as a trend**: decimal box | evaluation |
| **Outcomes** (`attainment`) | **Target**: % box; **Level 3**, **Level 2**, **Level 1 from**: % boxes; **Weight of internal**, **Weight of external**: decimal boxes adding to 1; **Default target level**: radio buttons 1, 2, 3 | outcomes |
| **Projects** (`projects`) | **Last-minute window**: number box "hours"; **A large commit**: number box "lines"; **Commit words to ignore**: text box, separated by commas (replaces `ChipInput`, UX-16) | projects |
| **Engagement** (`engagement`) | the five weights: number boxes with "points" (they need not add up to 100); **More options**: **Days looked at**, **High from**, **Medium from**, **Trend from**: number boxes | engagement |
| **GitHub** | Read-only, from `/admin/integrations`: set up or not, the repositories linked, **Set up GitHub** (the App's install link), the projects whose last sync failed | projects |
| **Exam section** | Read-only, from `/admin/integrations`: the latest file exchanges with the exam section, each with **Open** (`/admin/exams/…`) | evaluation |
| **Background work that failed** | Read-only list of the workspace's own jobs that ran out of tries, each with **Retry** (`retryJob`, moved from `admin/integrations/actions.ts`); "Nothing has failed." when empty | core |
| **Activity log** | The workspace's log as today's `/admin/audit` shows it, paged at 10 (§19 Q1): a section, not a menu item | core (`audit.view`) |

- Labels and help are rewritten in plain words in `lib/schemas/settings.ts`: no "Skill-course", "Examination Policy", "CE report" or "university" (UX-32).
- `/admin/settings`, `/admin/settings/[key]` and `/admin/integrations` are deleted (04-UX §6; M19 Q15), with their menu items; `/admin/audit` stays as the page the Activity log section opens in full, and as a menu item only for someone who may see the log but not Settings (a dean).

### 7.12 Notifications — the bell's panel and `/notifications`

- **Bell** (in the header; its button is unchanged): a click opens a popover (UX-13; on a phone it fills the width) built from the vendored `popover` primitive inside `NotificationsPanel`. Heading **Notifications**, **Mark all as read**, the 8 newest across workspaces (M19 reads them): mark, title, "Announcement · 3 Feb, 10:30 AM", an unread dot. A row opens its link and marks it read (`openNotification`). A `video.ready` row carries **Publish lesson** until the lesson is out, then says Published. Footer **See all**. Empty: "Nothing yet. Updates about your courses appear here." The 8 rows are read in the live `Bell` region with the count; the shell stays while someone moves between pages, so opening a list read more than a minute ago shows it at once and reads it again.
- **`/notifications`** (pre-loadable, as today): for older notices only. Search "Search notifications" (title) and a **Kind** dropdown (All kinds, then those of the workspace's modules); 10 a page; no **Mark all as read** here (it is in the panel).

### 7.13 Assessments, the builder and the question modal (changed fields only)

- **New assessment** modal (`components/new-assessment-dialog.tsx`): **Type** as radio buttons when three or four types are on (UX-15), a dropdown from five; types per §6.5. **Opens**, **Closes**: date and time pickers (native `datetime-local`, the platform control, 04-UX §3). **Counts toward**: radio buttons, with `evaluation` only.
- **Question** modal: **Marks**: number box with the decimal keypad (not `type="number"`); **Difficulty**: radio buttons Easy, Medium, Hard; Bloom and outcomes per §6.5.
- **Builder** (full-screen editor, UX-06): its two `ChipInput`s go (`assessment-builder.tsx:1229`, `:1585`): draw topics and a link's allowed e-mail domains become text boxes separated by commas (UX-16). A quiz step shows "Always open while the course is published" instead of the window fields.

### 7.14 Screens 04-UX §6 assigns to M20 (T19)

| Screen | Breaks (04-UX §6) | Becomes |
|---|---|---|
| `/admin/settings`, `/admin/settings/[key]` | UX-01, UX-04, UX-11 | `/settings` (§7.11) |
| `/notifications` | UX-13 | the bell's panel and the history page (§7.12) |
| Course layout, Overview, Lessons, People | UX-01, UX-04, UX-12 | §7.5–§7.9 |
| Course plan tab (`structure`) | UX-01, UX-04 | the plan document shows as text with **Edit plan** (full-screen, long writing); sessions in a table whose row opens a side panel with **Edit** and **Delete**; **Fill sessions** and **Add session** stay modals; **Publish plan** the one main button |
| Live tab | UX-12 | a session row opens a side panel (time, status, attendance summary, **Join**, **Edit**, **Cancel**); the session page stays for taking attendance (minutes of work, UX-12) |
| `/catalog/[id]` (`structure`) | UX-01, UX-04 | every standing field moves into its section's Edit modal; the coordinator search stays a search box in its modal |
| `/meetings/[meetingId]` | UX-01, UX-04 | every standing field moves into a modal; **Cancel the meeting** keeps its confirm (cannot be undone) |
| `/profile` | UX-01, UX-04 | the standing "Change password" form becomes a **Password** section with **Change password**, opening a modal with **Current password**, **New password**, **Repeat the new password** (password boxes with Show) |
| `ChipInput` in the builder and in settings; chips in `PeoplePicker` | UX-16 | §7.11, §7.13, §7.9 |

The check of §7.15 runs on every screen in this table at both sizes.

### 7.15 The automated UX check — `tests/e2e/ux.spec.ts` (T20)

Runs at 1366×768 and 360×800 against the e2e fixtures, on: `/home`, `/courses`, a course's Overview (teacher and learner), Lessons, People, Course plan and Live tabs, `/settings`, `/notifications`, `/profile`, `/meetings/<id>`, `/catalog/<id>`, `/j/<token>`, M19's `/people`, `/people/roles`, `/learning`, `/people/groups`, and on an address its sign-in, Home and a lesson. Each page entry names its main button and the buttons that open its modals. It fails when (04-UX §5.3):

1. a visible, enabled `input`, `textarea`, `select` or `[contenteditable]` is on the page at load outside a `form[data-ux="filters"]` (`FilterForm` marks its form) — UX-01;
2. an opened modal's content needs to scroll (`scrollHeight > clientHeight`) or scrolls sideways — UX-05, UX-24;
3. `document.documentElement.scrollHeight` exceeds twice the window's height at load — UX-22;
4. the named main button is not inside the first screen — UX-21;
5. at 360×800 a visible link, button or field is smaller than 24×24 — UX-30;
6. after a modal closes with Esc, focus is not on the button that opened it, or Esc does not close it — UX-08.

### 7.16 Notices and groups (SMP-14, SMP-15)

- **Groups** is the third tab of `/people` (`/people/groups`, `members.view`; changes need `members.manage`): rows with the name and the number of people; **New group** (modal: **Name**). A row opens a side panel: its people, ten a page, each with **Take out** (Undo); **Add students** (modal: search with checkboxes, or a text area for e-mails and IDs, one per line, up to 500); **Rename**; **Delete group** ("The 34 people stay in your workspace. Notices and tests already given to them stay too."). On the **People** tab: a **Group** dropdown filter, and the person's groups in their panel, **Edit groups** (checkboxes).
- **Post a notice** (modal, medium): **To** radio buttons "Everyone" and "Some groups", the second showing the groups as checkboxes (search above fifteen); **Title**; **Message** (rich text). Under the button: "312 students will get it." Row ⋮ → **Delete**, as an announcement.
- **See all** opens a side panel (`?notices=1`) with all of them.

### 7.17 The brand where a student would see ours (SMP-11)

`brandOf(workspace)` (§10.7) gives the name, the logo or the building, three tones of the colour, the contact and the address. Used in:

| Place | What changes |
|---|---|
| The sign-in, the top of the menu, the tab's icon, `/t/`, `/j/`, `/not-a-member` | the logo in place of the building; with a colour, the panel beside the form takes its light tone |
| The student's area | `--brand`, `--brand-soft` and `--brand-ink` are set for the page from the colour; buttons stay black, so text on them is always readable |
| Every e-mail to a student | the logo and the name at the top, "Powered by Aaksharkul" at the foot, replies to the contact (`Reply-To`) |
| Tests, the live room, a meeting's page `/m/…`, its calendar file | the name and the logo; the calendar's organizer is the workspace |
| Certificates, scorecards, result sheets (`worker/jobs/test-files.ts`) | the logo and the name at the top; the check address stays ours |
| A notice on the phone | its title starts with the workspace's name |

The main site, the console, e-mails to staff and the legal lines keep `BRAND`. A unit test lists the files that may name `BRAND.product` and fails when another appears.

**Help** in the account menu of an address: a small modal with the workspace's name, its e-mail and its WhatsApp as links. From M21 also "For a payment or a refund: <our support>".

### 7.18 Seeing it as a student (SMP-13)

- **A course:** `?as=student` on the Overview, the lessons and a lesson page, opened in a new tab from the course's ⋮. The page asks the DAL for the learner's view with no one's progress; every action is replaced by nothing. The line of §4.11 sits under the top bar (`role="status"`), with **Back**.
- **A test or a quiz:** **See it as a student** in its ⋮ opens the runner (`(attempt)`) with a paper drawn as a student's would be, through `toStudentItem()` (03 §5.9), and no attempt: answers stay in the browser; **Hand in** sends them once, `gradePreview` marks them and answers the total, and nothing is written. Proctoring is said, not run.

## 8. Server

Every action is `action({ input, can }, run)` (M19 §8.3), which expires the actor's `screens` tag (02 §6.2); "Tags" lists only the server-side tags expired besides it. Every DAL function begins with `requireViewer`, its module gate (§6.2) and its record check (`lib/auth/access.ts`).

### 8.1 Gates — `lib/auth/modules.ts` (new)

| Function | Returns | On failure |
|---|---|---|
| `requireModule(key: ModuleKey)` | `void` | `notFound()` |
| `requireAnyModule(keys: readonly ModuleKey[])` | `void` | `notFound()` |
| `hasModule(key: ModuleKey)` | `boolean` | — |

All read `getViewer()` (memoised per request); they never query.

### 8.2 Data-layer functions

| Function | File | Access | Returns | Notes |
|---|---|---|---|---|
| `getCourseChecklist(offeringId)` | `lib/data/classroom.ts` | `teach`, `assist`, `oversee`; `null` for `learn` | `{ steps, canPublish, missing }` (§10.3) | run facts (`offeringFacts`), published steps from `readLessonTree` (cached, tag `content:<offeringId>`), one live `countDocuments` of active enrolments |
| `listAnnouncements(offeringId, { page, size })` | `lib/data/announcements.ts` (new) | any access to the run (`offeringAccess`: a learner only once it is not a draft) | `{ rows: { id, title, body, author, createdAt, canDelete }[], total }` | `deletedAt: null`; 3 on the Overview, 10 a page in the panel |
| `getJoinLink(offeringId)` | `lib/data/join.ts` (new) | `teach`; `oversee` with `courses.manage` | `{ url, open, draft }` | `url` is `workspaceUrl(slug, '/j/<token>')` (M19 §8.8), or `null` before the first token |
| `getJoinLanding(token)` | `lib/data/join.ts` | none (public); `acrossWorkspaces` reads only the run's `workspaceId` by `joinToken` (02 §7.4), then `withWorkspace` | `{ state: 'open' \| 'off' \| 'draft' \| 'full', enrolled, course: { title, teachers, lessons, quizzes, coverKey }, workspaceName }` | unknown token → `notFound()` |
| `getStudentPanel(offeringId, enrollmentId)` | `lib/data/classroom.ts` | `teach`, `assist`, `oversee` | the panel of §7.9 | steps ≤ 50 with done dates |
| `listRoster(…)` | `lib/data/classroom.ts` (changed) | as today | progress in steps; columns per module | engagement and attendance only read when their module is on |
| `readProgressRows(offeringId)` | `lib/data/classroom.ts` | `teach`, `assist`, `oversee` | rows for §10.6, ≤ `MAX_ENROLLMENTS` | 4 queries (§12) |
| `listRecentNotifications()` | `lib/data/notifications.ts` | `'account'`, across workspaces filtered by the account (M19) | 8 rows | for the bell |
| `listMyNotifications(page, { q, kind })` | `lib/data/notifications.ts` (changed) | as M19 | rows, total | title search escaped with `escapeRegex` (`lib/data/courses.ts:76`) |
| `getSettingsPage(key)` | `lib/data/settings.ts` (changed) | `workspace.settings` | one section of §7.11: its values, defaults, help and last change | NOT_FOUND when `settingsOn` is false; the page reads only the section it shows |
| `getGithub()`, `listExamRuns()`, `listFailedJobs()` | `lib/data/integrations.ts` (changed) | `workspace.settings`; the modules `projects` and `evaluation` for the first two | the three sections that came from `/admin/integrations` | — |
| `addMembersByEmail(emails, roleId, actorId)` | `lib/data/members.ts` | callers check | `{ added: userIds, already: userIds, invited: userIds }` | the write behind M19's `addMembers`, moved here because a course action also calls it (02 §4.1); M19's action becomes a call to it |
| `settleCompletion(offeringId, studentId, now)` | `lib/data/completion.ts` (new) | callers check; imports nothing from `next/*` (the worker calls it) | `boolean` (completed now) | §10.4; sets `completedAt` with the filter `completedAt: null` |
| `recomputeCompletion(offeringId, now)` | `lib/data/completion.ts` | worker | number newly completed | one aggregate of `lessonprogresses` grouped by student over published step ids |
| `publishAssessmentRecord(assessment, actorId, { notify })` | `lib/data/assessments.ts` | callers check | `void` | today's checks and write of `publishAssessment` (`assessments/actions.ts:703-765`), moved so the content actions can publish a quiz step |
| `getBuilder(…)` | `lib/data/assessments.ts` (changed) | as today | gains `step: boolean` | `Lesson.exists({ assessmentId })` |
| `getBrand()` | `lib/data/brand.ts` (new) | `workspace.settings` for the section; `brandOf` itself takes a workspace already read | §4.8 | the host's workspace read (M19 §8.8) also takes `brand`, so a page makes no further query |
| `whatIsInside()` | `lib/data/workspaces.ts` | Owner | counts of students, courses and tests | for **Delete workspace** |
| `listGroups()`, `listGroupMembers(groupId, page)` | `lib/data/groups.ts` (new) | `members.view` | names and counts; people, ten a page | |
| `listNotices({ page, size })` | `lib/data/announcements.ts` | `'member'`: a student gets those for everyone and for their groups; `notices.send` gets all | as `listAnnouncements` | |
| `listLessonQuestions(lessonId, page)`, `listWaitingQuestions(offeringId, page)` | `lib/data/lesson-questions.ts` (new) | `learn` or who instructs; who instructs | for a student, `askedBy` is left out of every question but their own | |

### 8.3 Server Actions

| Action | File | `can` and record check | Input (Zod, `lib/schemas/course.ts` unless named) | Does | Errors | Audit | Tags · jobs |
|---|---|---|---|---|---|---|---|
| `createCourse` | `app/(app)/courses/actions.ts` | `courses.create` | `CreateCourse { title: string.trim().min(3).max(160) }` | refuses with `structure` on; in one transaction: the course (title, draft, zero credits) and its run (title, non-credit, the viewer as teacher, `Module 1`, draft, a join token, `joinOpen: true`); returns `{ next: '/courses/<offeringId>' }` | VALIDATION; CONFLICT "In this workspace, courses are set up from the catalogue." | `course.created` (title, offeringId) | — |
| `renameCourse` | same | `'member'` + `requireTeach` | `{ offeringId, title }` | course and run titles; refused with `structure` on (the catalogue owns titles) | VALIDATION, CONFLICT | `course.updated` | `classroom:<offeringId>`, `course:<courseId>` |
| `publishCourse` | same | `'member'` + `requireTeach` | `{ offeringId }` | `courseChecklist(…).canPublish` or refuse; run and course `draft → active` (filter `status: 'draft'`) in one transaction | VALIDATION "Publish at least one lesson first."; CONFLICT "This course is already published." | `course.published` | `classroom:<offeringId>`, `course:<courseId>` |
| `addStudents` | same | `'member'` + `requireTeach`, or `courses.manage` within scope | `AddStudents { offeringId, people: string }`: one a line, 1–50, an e-mail (`Email`, `lib/schemas/auth.ts`), an ID or a roll number; read as `{ emails, ids }` | limit `invite-ws` (M19 §11); the cap (`MAX_ENROLLMENTS`); `addMembersByEmail` with the Student preset; upsert active enrolments (a dropped one becomes active); `course.enrolled` notice to accounts that existed; returns `{ added, already }` | VALIDATION with `fieldErrors.people`: an address that is not whole, an ID nobody has, a teacher of the course; nothing is written; CONFLICT at the cap; RATE_LIMITED | `enrollment.changed` (source `list`, counts) | `classroom:<offeringId>` · M19's invitation and "added to" e-mails |
| `checkStudents` | same | same | `AddStudents` | before adding, what the course knows of them: `in`, `teaches`, or `unknown` for an ID nobody has; someone new is not in the answer | as above | — | — |
| `setJoinLink` | same | `'member'` + `requireTeach` | `{ offeringId, open: stringbool }` | makes a token if none; sets `joinOpen` | — | `offering.join_link_changed` | — |
| `newJoinLink` | same | same | `{ offeringId }` | a new token (18 random bytes, base64url); the old one stops at once | — | `offering.join_link_changed` | — |
| `joinCourse` | `app/(auth)/j/[token]/actions.ts` | `'account'`, on the workspace's address | `{ token: 24 base64url characters }` | limits `join` (account, 30 an hour) and `join-ip` (IP and link, 300 a quarter-hour: a class joins from one network); the link must be of this address's workspace; run active, `joinOpen`, under the cap; a Student membership if none (`lib/data/members.ts`), also where only added people may join; an active enrolment; then the course. M19's sign-in lets a stranger in there when `next` is an open join link | CLOSED with §7.10's words; NOT_FOUND | `enrollment.changed` (source `link`, actor the learner) | `classroom:<offeringId>` |
| `setEnrollmentStatus` | `app/(app)/courses/actions.ts` (changed) | as today | as today | as today; its row menu offers Undo (§8.6) | as today | as today | as today |
| `postAnnouncement` | `app/(app)/courses/[offeringId]/actions.ts` (new) | `'member'` + `requireInstructor` | `PostAnnouncement { offeringId, title: 3–120, body: richText }` | refuses a draft run; limit `announce` (run, 10 a day); inserts; enqueues the fan-out | VALIDATION; CONFLICT "Publish the course first."; RATE_LIMITED | `announcement.posted` | — · `mail/fanout` `announce-<ws>-<announcementId>` |
| `deleteAnnouncement`, `restoreAnnouncement` | same | its author, or `requireTeach` | `{ announcementId }` | sets or clears `deletedAt` | NOT_FOUND | `announcement.deleted`, `announcement.restored` | — |
| `createQuizStep` | `app/(app)/courses/[offeringId]/content/actions.ts` | `'member'` + `requireInstructor`; `requireModule('assessments')` | `CreateQuizStep { offeringId, moduleId, title: 3–160 }` (`lib/schemas/content.ts`) | limits 200 assessments (`ASSESSMENT_LIMITS.perOffering`) and 300 lessons; in one transaction the quiz (mode `quiz`, `stepWindow(now)`, `MODE_DEFAULTS.quiz`) and the step (draft, last in its module); returns `{ next: <builder> }` | VALIDATION; CONFLICT at a limit | — (nothing published) | `content:<offeringId>` |
| `setLessonPublished` | same (changed) | as today | as today | a quiz step: `publishAssessmentRecord(…, { notify: false })`, then the step; unpublishing a quiz step refused; unpublishing any other step enqueues `courseCompletion` | CONFLICT "A published quiz stays published." | `assessment.published` for a quiz | `content:<offeringId>` · `courseCompletion` |
| `setModulePublished`, `deleteLesson` | same (changed) | as today | as today | a quiz step is deleted only while its quiz is a draft, with the quiz; unpublishing enqueues `courseCompletion` | CONFLICT | as today | as today · `courseCompletion` |
| `completeLesson` | same (changed) | as today | as today | then `settleCompletion` | as today | — | — |
| `saveItem`, `publishAssessment`, `createAssessment`, `updateAssessmentSettings` | `assessments/actions.ts` (changed) | as today | as today | outcome rule only with `outcomes`; "Counts toward" only with `evaluation`; types per §6.5 | VALIDATION "This option is not available in this workspace." | as today | as today |
| `saveSettings` | `app/(app)/settings/actions.ts` (moved) | `workspace.settings` | as today | refuses a key whose module is off (`requireModule`) | as today | `settings.updated` | `settings:<ws>:<key>` |
| `renameWorkspace` | same | `workspace.settings` | `{ name: 2–80 }` | the workspace's name (slug unchanged) | VALIDATION | `workspace.renamed` | — |
| `saveLogo` | same | `workspace.settings` | `{ logo }`, one key (`SaveLogoInput`, `lib/schemas/workspace.ts`) | writes `brand.logoKey`; it must be this workspace's `workspace-logo` upload | VALIDATION | `workspace.brand` (before, after) | — |
| `saveBrand` | same | `workspace.settings` | `{ colour?: hex, email?, whatsapp? }` (`SaveBrandInput`) | writes the rest of `brand`; an emptied box clears its value | VALIDATION | `workspace.brand` (before, after) | — |
| `changeAddress` | same | `workspace.settings` | `{ slug }` | M19 §10.1's rules; in one write `previousSlug` ← the old one for 90 days, `slug` ← the new | VALIDATION with the words of §4.8; CONFLICT "This address is taken." | `workspace.address` (before, after) | — |
| `deleteWorkspace` | same | Owner | `{ password }` | only while `whatIsInside` counts nothing; in one transaction the workspace, its roles, memberships, settings, groups and links; then the person's next workspace or the step that names one | CONFLICT with what is inside | `workspace.deleted`, on the account | — |
| `saveGroup`, `deleteGroup`, `addToGroup`, `takeFromGroup` | `app/(app)/people/groups/actions.ts` | `members.manage` | `{ groupId?, name }`; `{ groupId }`; `{ groupId, people: string (≤ 500 lines) or memberIds }`; `{ groupId, memberId }` | students only | VALIDATION naming the line; CONFLICT at 200 groups or 20 a person | `group.saved`, `group.deleted`, `group.people` (counts) | — |
| `postNotice` | `app/(app)/home/actions.ts` | `notices.send` | `{ to: 'everyone' \| 'groups', groupIds ≤ 10, title, body }` | inserts; enqueues the fan-out; limit `notice` (workspace, 10 a day) | VALIDATION; RATE_LIMITED | `notice.posted` (to whom, how many) | — · `mail/fanout` |
| `askQuestion` | `app/(app)/courses/[offeringId]/content/actions.ts` | `'member'` + `learn` | `{ lessonId, text }` or `{ questionId, text }` for a further one | limit `lesson-question` (person and course, 10 a day); notifies the run's teachers and assistants | VALIDATION; CONFLICT at 500; RATE_LIMITED | — | — |
| `answerQuestion`, `hideQuestion`, `showQuestion` | same | `'member'` + `requireInstructor` | `{ questionId, text }`; `{ questionId }` | a reply, `waiting` ← false, a notice to who asked | VALIDATION | `question.hidden`, `question.shown` | — |
| `takeBackQuestion` | same | `'member'`, who asked | `{ questionId }` | only while it has no reply | CONFLICT | — | — |
| `gradePreview` | `app/(attempt)/…/attempt/actions.ts` | who manages the test | `{ assessmentId, answers }` | marks the answers with the domain's own functions and writes nothing | VALIDATION | — | — |

### 8.4 Route handlers

| Route | Auth | Answers | Effect |
|---|---|---|---|
| `GET /api/exports/course-progress?offeringId=<id>` (new) | session; `teach`, `assist` or `oversee` on the run | `200 text/csv` attachment, `Cache-Control: no-store`, file `<title slug>-progress-<IST date>.csv`; `400` bad id; `404` otherwise | §10.6; audit `enrollment.exported` (rows). The precedent is `/api/exports/internal-marks` (03 §4.3) |
| `GET /api/address/logo?v=<hash>` (new) | none, on an address | `302` to a presigned GET, `Cache-Control: public, max-age=300`; the building's picture with no logo | the workspace's logo where nobody is signed in: the sign-in page, e-mails, the tab's icon |
| `POST /api/beacon` (changed) | as today | as today | uses `videoDone` (§10.4); when a video completes, `settleCompletion` |
| `/api/mobile/v1/courses/[offeringId]/content` (changed shape) | as today | as today | quiz steps appear with `kind: 'quiz'` and `assessmentId`; the app opens them through `/api/mobile/v1/assessments/[assessmentId]`, which exists |

### 8.5 Jobs

| Job | Payload (`lib/schemas/jobs.ts`) | Id | Does |
|---|---|---|---|
| `mail/fanout`, kind `announcement` (new kind of `MailJob`, `lib/schemas/jobs.ts:15`) | `{ kind, workspaceId, announcementId }` | `announce-<ws>-<announcementId>` | skips a deleted one; active students in pages of 500 by `_id`; `notify(ids, { kind: 'announcement.posted', … })`; one `mail/send` each, id `mail-ann-<ws>-<announcementId>-<studentId>`, from `announcementEmail` (`lib/domain/email-templates.ts`, plain text from `plainText`, button **Open the course**). Pattern: `coursePlanPublished`, `worker/jobs/mail.ts:48-111`. A notice (no `offeringId`) takes the active students of its groups, each once, or of the whole workspace |
| `compute/courseCompletion` (new) | `{ workspaceId, offeringId }` | `completion-<ws>-<offeringId>`, "work it out again" with its 5 s delay (03 §4.5) | `recomputeCompletion` |
| `handInAttempts` (shared, `lib/data/attempts.ts:78`, changed) | — | — | for a quiz step, writes the step's `completedAt` (`$min`, the hand-in time) inside the hand-in's transaction; after commit, `settleCompletion` |
| Every job (M19's wrapper, changed) | — | — | skipped when `jobRuns` is false (§6.2) |
| The sweeps (M19, changed) | — | — | workspaces filtered by the job's modules (§6.2) |

Ids use `-`, never `:` (03 §4.5); M19 §8.7's example uses `:` (§19 Q12).

### 8.6 Undo

`ActionForm` and `RowMenu` take `undo: { message, action, fields }`. After the action succeeds they show "<what happened>. **Undo**" in a toast at the foot of the screen for 8 seconds (`components/toaster.tsx`, in the `(app)` layout): the row it was about may be gone, so it cannot say so itself. It waits while it is pointed at or focused, F8 takes the keyboard to it, it can be reached over an open side panel, and it says why when the way back is refused. **Undo** runs the reverse action, which checks access like any action. Used for: dropping a student (reverse: `setEnrollmentStatus` active), deleting an announcement or a notice (`restoreAnnouncement`), taking someone out of a group (`addToGroup`), hiding a question (`showQuestion`), unpublishing a video, PDF or link (`setLessonPublished` true) or a module's (the same steps again). Confirms stay only where nothing can undo (UX-27): deleting a lesson or a module, publishing a course, a new join link.

## 9. Integrations

None, because no vendor call changes. The one new upload purpose, `workspace-logo`, goes through `createUpload` like a cover. Announcements go through the existing `mail/send` job and `lib/integrations/mail.ts`; files through `lib/integrations/storage.ts` as today. The one outside code added is the shadcn/ui `popover` primitive over `radix-ui` 1.6.7, already installed: before vendoring it (T18), read `node_modules/radix-ui` for the `Popover` export and copy the primitive from shadcn 4.21.4 with `shadcn view popover` (03 §6.3).

## 10. Rules and calculations

All pure, with `*.test.ts` beside them holding these vectors.

### 10.1 Modules — `lib/domain/modules.ts`

`effectiveModules(stored)`: without `courses`, the stored list less the seven of `NEEDS_COURSES`; the viewer carries its answer (§6.2). `moduleOn(modules, key)`: `key === 'core' || modules.includes(key)`. `hrefOn`, `tabOn`, `settingsOn`, `jobRuns`: true when no module lists the item, or any module listing it is on. `permissionOn(p, modules)`: `moduleOn(modules, PERMISSIONS[p].module)`.

| Call | Expected |
|---|---|
| `moduleOn([], 'core')` | true |
| `moduleOn(['core'], 'live')` | false |
| `hrefOn('/tests', KIND_MODULES.individual)` | true |
| `hrefOn('/catalog', KIND_MODULES.individual)` | false |
| `hrefOn('/reports', ['core', 'outcomes'])` | true |
| `hrefOn('/reports', KIND_MODULES.individual)` | false |
| `hrefOn('/profile', [])` | true (listed by no module) |
| `tabOn('marks', KIND_MODULES.university)` | false (`evaluation` is "on request", 01 §6.3) |
| `tabOn('content', ['core'])` | false |
| `tabOn('content', ['core', 'courses'])` | true |
| `effectiveModules(['core', 'assessments', 'batches', 'live', 'tests', 'store'])` | `['core', 'live', 'tests', 'store']` |
| `effectiveModules(['core', 'courses', 'assessments', 'tests'])` | the same list |
| `jobRuns('testStats', ['core', 'tests'])` | true |
| `jobRuns('testStats', ['core'])` | false |
| `jobRuns('proctorRetention', ['core'])` | true (§6.4) |
| `jobRuns('attainment', ['core', 'evaluation'])` | false |
| `permissionOn('outcomes.manage', KIND_MODULES.individual)` | false |
| `permissionOn('courses.create', ['core'])` | false |
| `permissionOn('courses.create', ['core', 'courses'])` | true |
| `permissionOn('members.view', [])` | true |

A unit test also checks that every name in `JOB_NAMES` is listed by at least one module, every course tab by exactly one, and every settings key by exactly one.

### 10.2 Words by kind — `lib/domain/words.ts`

`wordsFor(kind)` returns the words of 01 §6.4:

| Kind | `run` | `teacher` | `teachers` | `peoplePage` | `noTeacher` |
|---|---|---|---|---|---|
| `individual` | course | teacher | Teachers | Students | No teacher yet |
| `institute` | batch | teacher | Teachers | People | No teacher yet |
| `university` | class | faculty | Faculty | People | No faculty assigned |

Used by: the menu (People item), the course header, the People tab's title and **Teaching staff**, `OfferingCard`, the oversee and assistant lines of the course layout, the checklist, and the messages of `addStudents`, `setEnrollmentStatus`, `createAssessment` ("This course already has 200 assessments.", "… is already in this course.", "This course holds at most 1,000 students, dropped ones included.").

### 10.3 The course checklist — `lib/domain/course-checklist.ts`

`courseChecklist({ published, drafts, activeStudents, status })` returns the steps of §7.6 (`name`, `lesson`, `students`, `publish`; the cover is no step since 18 Dec 2026) with `done` and `required`, `missing` (required steps not done, except `publish`), and `canPublish` (`status === 'draft'` and `missing` empty). `publishCourse` calls the same function, so the checklist and the check cannot disagree. M21 adds its steps here, under `store`.

| Input | `missing` | `canPublish` |
|---|---|---|
| `{ 0, 0, 0, 'draft' }` | `['lesson']` | false |
| `{ 0, 3, 0, 'draft' }` (drafts go live with the course) | `[]` | true |
| `{ 1, 0, 0, 'draft' }` | `[]` | true |
| `{ 3, 0, 12, 'active' }` | `[]` | false (already published; every step done) |
| `{ 0, 3, 5, 'active' }` (every lesson unpublished later) | `['lesson']` | false; the lesson step shows again |

### 10.4 Completion — `lib/domain/completion.ts`

- `videoDone(progressPct, completePct)`: `progressPct >= completePct`. A PDF or link is done when marked; a quiz step when an attempt is handed in (`submitted` or `graded`, §19 Q4).
- `courseProgress(steps: { published, done }[])`: `total` = published steps, `done` = published and done, `complete` = `total > 0 && done === total`, `pct` = `roundHalfUp(100 × done ÷ total, 2)` (`lib/domain/round.ts`), 0 when `total` is 0.
- `completionDate(current, progress, now)`: `current ?? (progress.complete ? now : null)`: the first completion is kept (§19 Q5).

| Call | Expected |
|---|---|
| `videoDone(89.99, 90)` | false |
| `videoDone(90, 90)` | true |
| `videoDone(0, 1)` | false |
| `courseProgress([])` | `{ done: 0, total: 0, complete: false, pct: 0 }` |
| `courseProgress([P✓, P✓, P✗])` | `{ 2, 3, false, 66.67 }` (200 ÷ 3 = 66.666…) |
| `courseProgress([P✓, P✓, P✓, U✗])` | `{ 3, 3, true, 100 }` (an unpublished step does not count) |
| `courseProgress([P✓, U✓, P✗])` | `{ 1, 2, false, 50 }` |
| `completionDate(null, complete, t)` | `t` |
| `completionDate(t0, not complete, t)` | `t0` |
| `completionDate(null, not complete, t)` | `null` |

(P = published, U = unpublished; ✓ done, ✗ not.)

### 10.5 A quiz step's window — `lib/domain/attempts.ts`

`stepWindow(now)`: `{ opensAt: now, closesAt: now + 3,653 days }` (ten years with three leap days). `2027-01-01T00:00Z` → closes `2037-01-01T00:00Z`. It keeps `windowState` and the about 35 files that read `closesAt` unchanged; a quiz step is shown as "Always open while the course is published" (§19 Q3). A published quiz step is never unpublished or deleted, because an assessment never returns to draft (`ASSESSMENT_STATUSES`, `lib/schemas/assessment.ts:84`).

### 10.6 The progress file — `lib/domain/csv.ts`

`buildCourseProgressCsv(rows, { rollNo })`. Header: `name,email,` (`rollno,` with `structure`) `status,joined_on,steps_done,steps_total,progress_pct,completed_on,last_active`. Dates are IST `YYYY-MM-DD`; `progress_pct` from `courseProgress`; empty cells for missing dates; a cell a spreadsheet would run as a formula is escaped as `buildInternalMarksCsv` escapes a name (`lib/domain/csv.ts:317`). At most `MAX_ENROLLMENTS` rows, sorted by name.

| Row | Line |
|---|---|
| Riya Patel, riya@example.com, active, joined `2027-01-05T18:40Z`, 3 of 4, not completed, last active `2027-02-02T04:00Z` | `Riya Patel,riya@example.com,active,2027-01-06,3,4,75,,2027-02-02` |
| Name `=SUM(A1)` | the name cell starts with the escape of `csv.test.ts:288`, never with `=` |

### 10.7 The brand — `lib/domain/brand.ts`

`brandOf(workspace, address)` → `{ name, logo: { key } | { building: kind }, tones | null, email, whatsapp, address }`. `email` is the brand's, else the Owner's.

`brandTones(hex)` → `{ brand, soft, ink }`: `brand` is the colour; `soft` is 12 % of it over white; `ink` is the colour darkened in steps of 4 % of black until it reaches 4.5:1 on the page's cream `#FFF9F4`. `textOn(hex)` (WCAG 2 contrast, black `#1E1E1E` or white) is the function M25 §10.5 describes; it is written here, with that table's vectors.

| Colour | `soft` | `ink` (steps, contrast) | `textOn` |
|---|---|---|---|
| `#FF812E` | `#FFF0E6` | `#AD581F` (8, 4.80) | `#1E1E1E` |
| `#0F766E` | `#E2EFEE` | `#0F766E` (0, 5.24) | `#FFFFFF` |
| `#FFFF00` | `#FFFFE0` | `#707000` (14, 5.02) | `#1E1E1E` |
| `#1E1E1E` | `#E4E4E4` | `#1E1E1E` (0, 15.96) | `#FFFFFF` |

## 11. Security, privacy and abuse

- **Scoping.** `announcements` and every changed collection are tenant-owned. The join token is the one new value looked up across workspaces: `getJoinLanding` and `joinCourse` join 02 §7.4's allow-list and the unit test that lists `acrossWorkspaces` callers; they read only the run's `workspaceId`, then work inside it.
- **Hidden is not refused.** Every module check is at the data layer (`requireModule`), so a URL, the mobile API or a hand-made form reaches nothing of an off module. A field of an off module posted anyway is refused (§6.5).
- **The join link.** 18 random bytes (144 bits), the strength of a test link (03 §5.8); off by a switch, replaced by **New link**; works only for a published run under the cap. The page shows only what a teacher shares by sending it: course and teacher names, the workspace's name, counts of lessons. Limits `join` and `join-ip` (§8.3).
- **Adding by e-mail.** Only the run's teachers (or `courses.manage`); 50 addresses a time; M19's `invite-ws` (an Individual 100 a day) bounds how many strangers a workspace can e-mail. An invited person who never accepts stays `invited` (M19).
- **Announcements.** Rich text through `RichTextDoc` (StarterKit only); the e-mail carries plain text, escaped by the template; 10 a day per course; only to active students of a published run.
- **Export.** Names and e-mails leave the platform: staff of the run only, audited (`enrollment.exported`), `no-store`, formulas escaped.
- **The logo** is a picture a customer chose and a stranger sees: JPEG, PNG or WebP, never SVG, made again by the browser (03 §5.4), served from storage, not from our pages. A workspace that copies a known institute's is suspended (`05-CASES.md` B10).
- **An old address** leads to the new one for 90 days and cannot be taken by anyone else in that time, so a link sent to students last month never opens a stranger's school.
- **Questions:** the asker's name goes to the teachers only; plain text, no links made of it; 10 a day. `listLessonQuestions` leaves the name out in the query, not in the page.
- **Notices:** 10 a day for a workspace; to its own students only.
- **Seeing it as a student** reads with the teacher's own rights and writes nothing; its paper never becomes an attempt. It is refused to anyone who may not already see the course or the test.
- **Deleting a workspace** is possible only while nothing of a student is in it, and needs the Owner's password.
- **Completion.** Never set by a request: the beacon's guard against inflated progress stays; a quiz step completes only through a server-side hand-in.
- **Undo** runs an ordinary action with its own checks; nothing is trusted from the toast.
- **Personal data.** Collected only when the module that needs it is on (01 §7.1): no roll number without `structure`. DPDP duties (notice, consent, children) land in M26 (LCH-04), before 13 May 2027.

## 12. Performance and cost

| Path | Added work | Budget |
|---|---|---|
| Any page | module checks read the viewer | 0 queries |
| Any page (the bell) | the 8 newest notices | 1 indexed find (new index `{ userId: 1, createdAt: -1 }` on `notifications`, not led by `workspaceId` because M19 reads them across workspaces) |
| Course Overview, teacher | the checklist | 1 `countDocuments` on `{ offeringId, status }`; the lesson tree is a server cache hit |
| A step's first completion (beacon, Mark as done, hand-in) | `settleCompletion` | 2 indexed reads (≤ 300 lesson ids; `lessonprogresses` `{ offeringId, studentId }`) and at most 1 update; once per step per learner |
| A job | the module check | 1 read of `workspaces` by `_id` |
| Any page on an address | the brand | 0 queries: it comes with the workspace already read |
| A student's Home | notices | 1 indexed find (3 rows) |
| A lesson | its questions | 1 indexed find (10 rows) and their people |
| A notice | the action: 1 count, 1 insert, 1 enqueue | the fan-out in pages of 500; 20,000 students are 40 pages and 20,000 e-mails, $2 |
| Export | 1,000 rows at most (`MAX_ENROLLMENTS`) | 4 queries, under 1 s at 1,000 students on the load database (measured in T10; if not, it moves to the worker) |
| Announcement | the action: 1 insert, 1 enqueue | the fan-out runs in the worker: 2 pages of 500, 1,000 `mail/send` jobs for 1,000 students |

**Cost.** E-mail is $0.10 per 1,000 (`video-live-and-hosting-cost.md` §5): an announcement to 1,000 students costs $0.10. At the model's 4 e-mails a learner a month, 4 × $0.0001 = $0.0004 per learner-month, inside the $0.0039 notifications line of 02 §15.3 (itself an upper bound: it counts an SMS and a WhatsApp message the platform does not send). The worst case the limit allows is 10 a day × 30 days × 1,000 students = 300,000 e-mails, $30 a month for one course (§18).

**Load.** `tests/load/pages.js` gains a course's Overview and Lessons in an Individual workspace and in one with every module on; the bar stays 300 requests a second with a p95 under 800 ms (02 §15.2).

## 13. Migration and rollout

- **Data.** M19 T2 removed the old customer's data, so no production learner data exists. New fields have defaults; existing runs keep their structure fields and get no join token until a teacher turns the link on. No completion backfill: the e2e and load fixtures are made again (`npm run db:seed:e2e`, `npm run db:seed:load`). `npm run db:indexes` creates the new indexes and replaces two with partial ones under new names, retiring the old (§5.2, §5.3): `workspaceId_1_code_1` and `courseId_1_termId_1_batchId_1_section_1`.
- **The `courses` key** goes into `modules` of every workspace that exists, and **`live` comes out of every one** (D27, the owner, 18 Dec 2026): `scripts/add-courses-module.ts`, run once before the new code, with the owner's word, and deleted in the next milestone. Without `courses` every workspace would lose its courses from the menu. Live classes, meetings and their records stay in the database; the superadmin turns `live` back on per workspace. The test seed turns `live` on for Demo University, whose live specs need it, and leaves Evening Coding Club without.
- **Screens.** `/admin/settings/**` goes; `/settings` replaces it. A course made through the catalogue in a workspace whose `structure` is later turned off still opens from My courses; the catalogue and structure pages 404; its credit tabs hide with their modules; nothing is deleted (02 §10).
- **Order.** T1–T11 (data, rules, server) first; T12, the owner's approval of the mock-ups, before any screen task; T13–T19 screens; T20–T21 checks. One release on `main`.
- **Switching back.** Revert the release's commits: the new fields and collection are additive and ignored by older code. A workspace that misses a part can have its module turned on by the superadmin at once, without a deploy.

## 14. Tasks

Database, then rules, then server, then the owner's approval of the mock-ups, then screens, then checks. Each task leaves `npm run check` and `npm run test:integration` green, updates the documents it changes in the same commit (02 §3, §10, §11; 03 §4, §5.5, §6.4), and ends with its `PROGRESS.md` entry (AGENTS.md).

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T1 | The registry and its gates | `lib/schemas/modules.ts`, `lib/schemas/jobs.ts` (`JOB_NAMES`), `lib/queue.ts`, `lib/domain/modules.ts` and test, `lib/auth/modules.ts`, `lib/domain/permissions.ts` | §10.1's vectors and the registry test pass | `M20(modules): give every module its menu, tabs, settings and jobs` |
| T2 | Collections | `lib/models/{announcement,course,offering,lesson,enrollment,notification}.ts`, `lib/schemas/{course,content}.ts` and tests | `npm run db:indexes` builds every index of §5 on an empty database; schema tests for each input of §8.3 | `M20(models): a course without the university chain, quiz steps, announcements, completion` |
| T3 | Pure rules | `lib/domain/{words,course-checklist,completion}.ts`, `lib/domain/attempts.ts`, `lib/domain/csv.ts`, `lib/domain/email-templates.ts`, with tests | §10.2–§10.6's vectors pass | `M20(domain): words by kind, the course checklist, completion and the progress file` |
| T4 | Gate the data layer, pages and jobs | the DAL files of every module (§8.1), `lib/auth/access.ts`, each module's `page.tsx` and layout, `worker/index.ts`, the sweeps, `app/(app)/courses/[offeringId]/content/actions.ts` (rename) | with each module off, its DAL functions and pages 404 and its jobs are skipped (integration) | `M20(gates): nothing of a module that is off can be read, shown or run` |
| T5 | New course, rename, publish | `app/(app)/courses/actions.ts`, `lib/data/classroom.ts` | §15's cases for `createCourse`, `renameCourse`, `publishCourse`, `getCourseChecklist` | `M20(course): a course from its title, published when its checklist allows` |
| T6 | Students by e-mail and by link | `app/(app)/courses/actions.ts`, `lib/data/{members,join}.ts`, `app/(auth)/j/[token]/actions.ts`, `proxy.ts` | §15's cases for `addStudents`, `setJoinLink`, `newJoinLink`, `joinCourse`, `getJoinLanding` | `M20(students): add students by e-mail or by a join link` |
| T7 | Completion | `lib/data/completion.ts`, `app/api/beacon/route.ts`, `content/actions.ts`, `lib/data/attempts.ts`, `worker/jobs/compute.ts`, `lib/queue.ts` | a learner's last step sets `completedAt` once, by any kind of step; unpublishing the only missing step completes them through the job | `M20(completion): a course is complete when every published step is done` |
| T8 | Quiz steps | `content/actions.ts`, `lib/data/{assessments,content}.ts`, `assessments/actions.ts`, `lib/mobile/shapes.ts` | §15's cases for `createQuizStep`, publishing and deleting a quiz step | `M20(quiz-steps): a quiz between lessons` |
| T9 | Announcements | `app/(app)/courses/[offeringId]/actions.ts`, `lib/data/announcements.ts`, `lib/schemas/jobs.ts`, `worker/jobs/mail.ts` | a post reaches every active student once, in the app and by e-mail (Mailpit), and a re-run of the job sends nothing twice | `M20(announcements): notices to a course's students, in the app and by e-mail` |
| T10 | Progress export | `app/api/exports/course-progress/route.ts`, `lib/data/classroom.ts` | the file of §10.6; 1,000 students in under 1 s on the load database | `M20(export): download a course's students and their progress` |
| T11 | Settings on the server | `app/(app)/settings/actions.ts`, `lib/data/settings.ts`, `lib/schemas/settings.ts` | `saveSettings` refuses an off module's key; `renameWorkspace` audits; labels plain | `M20(settings): settings per module, in plain words` |
| T11b | The brand and the address on the server | `lib/models/workspace.ts`, `lib/domain/brand.ts` and test, `lib/data/{brand,workspaces}.ts`, `lib/auth/host.ts` (the old address), `lib/schemas/{workspace,uploads}.ts`, `app/(app)/settings/actions.ts`, `app/api/address/logo/route.ts`, `lib/domain/email-templates.ts`, `lib/domain/ics.ts`, `worker/jobs/{mail,test-files}.ts` | §10.7's vectors; an old address leads on for 90 days and not on day 91; every e-mail to a student carries the brand | `M20(brand): a workspace's name, logo and colour wherever a student looks` |
| T11c | Groups and notices on the server | `lib/models/{group,membership,announcement}.ts`, `lib/data/{groups,announcements}.ts`, `app/(app)/people/groups/actions.ts`, `app/(app)/home/actions.ts`, `worker/jobs/mail.ts` | a notice to two groups reaches someone in both once | `M20(notices): groups, and a notice to everyone or to them` |
| T11d | Questions, building without people, and seeing it as a student, on the server | `lib/models/lesson-question.ts`, `lib/data/lesson-questions.ts`, `lib/auth/access.ts` (`build`), the content actions, `lib/data/{classroom,content,assessments}.ts` | a student never gets another's name; `build` reads no person; a preview writes nothing | `M20(questions): a question under a lesson, answered there` |
| T12 | **Mock-ups for the owner** | none in the repository | the owner has approved mock-ups of the course page with its checklist and announcements, the New course box, the Lessons tab with a quiz step, the People tab and its side panel, Settings with Your brand, the bell's panel, a question under a lesson, Groups, Notices on Home, and the line of someone seeing a page as a student; his answer is recorded in `PROGRESS.md` | — |
| T13 | Menu, words and academic fields | `components/app-nav.tsx`, `app/(app)/courses/[offeringId]/layout.tsx`, `components/{offering-card,question-dialog,new-assessment-dialog,assessment-builder}.tsx`, `app/(app)/home/page.tsx`, M19's People modals | J8 passes; an Individual sees none of §6.5's academic fields | `M20(words): menus, tabs and fields follow the workspace's modules and kind` |
| T14 | New course, My courses, Overview | `components/{new-course-dialog,side-panel,checklist}.tsx`, `app/(app)/courses/page.tsx`, `app/(app)/home/page.tsx`, `app/(app)/courses/[offeringId]/page.tsx` | J1 and J4 pass | `M20(course-page): one box to start, a checklist to finish` |
| T15 | Lessons tab and Undo | `app/(app)/courses/[offeringId]/content/page.tsx`, `content/[lessonId]/page.tsx`, `components/{action-form,row-menu}.tsx` | J5 passes; Undo of §8.6 works | `M20(lessons): quiz steps, the add-lesson modals, Undo` |
| T16 | People tab and the join page | `app/(app)/courses/[offeringId]/people/page.tsx`, `components/people-picker.tsx`, `app/(auth)/j/[token]/page.tsx` | J2, J3 and J6 pass | `M20(people): add students, the join link, progress in a side panel` |
| T17 | Settings page | `app/(app)/settings/{page,forms,rows,brand-fields}.tsx`, `app/(app)/settings/policy-section.tsx`, `components/settings-tables.tsx`, `components/app-nav.tsx`, `app/(app)/layout.tsx`; `app/(app)/admin/settings/**` and `app/(app)/admin/integrations/**` deleted | J7 passes; the GitHub, Exam section, failed-work and Activity log sections show with their modules | `M20(settings-page): settings as one page of read-only sections` |
| T18 | Notifications | `components/ui/popover.tsx`, `components/notifications-panel.tsx`, `app/(app)/layout.tsx` (`Bell`), `app/(app)/notifications/page.tsx`, `lib/data/notifications.ts`, `lib/models/notification.ts` | the bell opens the panel; the page searches and filters | `M20(notifications): quick looks from the bell` |
| T19 | Screens 04-UX §6 assigns to M20 | `app/(app)/profile/page.tsx`, `app/(app)/meetings/[meetingId]/page.tsx`, `app/(app)/catalog/[id]/page.tsx`, `app/(app)/courses/[offeringId]/{plan,live}/page.tsx`, `components/assessment-builder.tsx` | T20's check passes on each | `M20(ux): bring the older screens into line with the UX rules` |
| T19b | The brand, groups, notices and questions on screen | `app/(app)/settings/page.tsx`, `components/lockup.tsx`, `app/(auth)/sign-in`, `app/(app)/people/groups/page.tsx`, `app/(app)/home/page.tsx`, `content/[lessonId]/page.tsx`, the course's and the test's ⋮, `components/app-nav.tsx` (Help) | §4.8 to §4.11 pass; the guard on `BRAND.product` passes | `M20(brand-screens)`, `M20(notice-screens)`, `M20(question-screens)` |
| T20 | The automated UX check | `tests/e2e/ux.spec.ts`, `components/filter-form.tsx` (`data-ux="filters"`) | green in CI on every page of §7.15 at both sizes | `M20(ux-check): fail the build when a screen breaks the UX rules` |
| T21 | Journeys, isolation and load | `tests/e2e/simple-course.spec.ts`, `tests/integration/isolation.test.ts`, `tests/load/pages.js` | J1–J8 green; a leak case for every new DAL function; k6 within 02 §15.2's bar | `M20(tests): prove the journeys, the isolation and the load` |

**T1.** Extend M19's file; do not rename its exports. `lib/queue.ts` derives `MailName`, `ComputeName`, `SyncName` and `MediaName` from `JOB_NAMES`, so a new job cannot be added without a module. If M19 has not limited `viewer.can()` to on modules, add `permissionOn` there.

**T2.** The `courses` code index and the `offerings` `{ courseId, termId, batchId, section }` index become unique-partial under new names, filtered by a range (§5.2, §5.3; M23 relies on the second); their old names go on the retired list of `scripts/sync-indexes.ts`, so the next `db:indexes` drops them. `Offering`'s four structure ids lose `required`; `createOfferings` keeps checking them (`admin/offerings/actions.ts:62-185`). Add `{ userId: 1, createdAt: -1 }` to `notifications` (§12).

**T3.** `wordsFor` takes M19's `WorkspaceKind`. The e-mail template follows the others in `lib/domain/email-templates.ts` (layout, plain-text part, the button).

**T4.** Start with `lib/auth/access.ts`: `assessmentAccess` decides `assessments` or `tests` from `offeringId`. Rename the content actions' local `requireModule` (`content/actions.ts:43`) to `requireCourseModule` first, so the two never meet. Each mobile route follows its DAL function; spot-check marks, outcomes, plan, projects and syllabus routes for a 404.

**T5.** `createCourse` writes both documents in one `mongoose.connection.transaction`. The join token comes from `randomBytes(18).toString('base64url')`, as `app/(app)/tests/actions.ts:54`.

**T6.** Move the write of M19's `addMembers` into `lib/data/members.ts` and make the People action call it. `joinCourse` redirects like `openLink` in `app/(auth)/t/[token]/actions.ts`. Add `/j/` to the paths `proxy.ts` lets through signed out (03 §5.8).

**T7.** The beacon's inline rule (`route.ts:51`) becomes `videoDone`. In `handInAttempts`, read the quiz steps of the batch's assessments with one `Lesson.find`, and write their progress inside the existing transaction.

**T8.** Move `publishAssessment`'s body into `publishAssessmentRecord`; both actions call it. A quiz step's builder hides the window fields (`getBuilder().step`).

**T9.** Copy `coursePlanPublished`'s fan-out (`worker/jobs/mail.ts:48-111`). `notify` already sends the push to the app (03 §4.6).

**T10.** Copy `/api/exports/internal-marks` (headers, 404 rule, audit). Time it with 1,000 enrolled students on `lms_load`; record the time in `PROGRESS.md`.

**T11.** The new labels and help for every settings field are written in this task and shown to the owner in T12's Settings mock-up.

**T12.** Mock-ups follow the saffron and white look already chosen; they are pictures or a static page, not code in the repository. Nothing in T13–T19 starts before the approval is recorded. The sidebar and the header are not restyled: the menu only shows other items, and the bell's button keeps its look.

**T13.** Use `hasModule` for every row of §6.5; keep each field's look. In the question modal, **Marks** becomes a text box with `inputMode="decimal"` and **Difficulty** radio buttons (M19 vendored `radio-group`).

**T14.** `NewCourseDialog` wraps `FormDialog`; its `next` opens the course. `SidePanel` wraps the `sheet` primitive (480 px; full width on a phone) and opens from a search parameter (UX-14). My courses drops `'use cache: private'` and begins with `await connection()`.

**T15.** Undo lives in `ActionForm` and `RowMenu` (§8.6), shown by Radix `Toast` from the installed `radix-ui`: no library is added. The file name fills **Title** in the browser when a file is chosen.

**T16.** `PeoplePicker` shows the chosen people as a list with **Remove**; the offerings page (M24) gets the same look without other changes. `/people`'s **Add people** uses `PeopleInput` too. `read-excel-file` reads the spreadsheet in the browser.

**T17.** The marking policy is a Settings section with an Edit modal per kind of course (first built as a page `/settings/marking-policy`; made three modals in the UX sweep of 18 Dec 2026); M24 reshapes it. The settings table editors open in a large modal.

**T18.** Vendor `popover` per §9. The bell's 8 rows are read in the live `Bell` region (`app/(app)/layout.tsx:47-64`).

**T19.** For each screen of §7.14 run T20's check first, then fix what it reports and what §7.14 lists. Do not change what these screens do.

**T20.** Each page entry lists its URL, the account to sign in as, its main button's name and the buttons that open its modals. The check runs in the existing e2e job (03 §7.6).

**T21.** The journey test counts every `fill` and `setInputFiles` from the New course modal to **Publish course** and fails above 2 (the course title and the video file; the lesson title is prefilled). With M19's 5 that is §4.1's 7.

## 15. Tests

**Unit** (`npm run check`): `lib/domain/modules.test.ts` (§10.1 and the registry test), `words.test.ts` (§10.2), `course-checklist.test.ts` (§10.3), `completion.test.ts` (§10.4), `attempts.test.ts` (`stepWindow`, §10.5), `csv.test.ts` (§10.6), `brand.test.ts` (§10.7, and the list of files that may name our product), `email-templates.test.ts` (the announcement e-mail escapes `<script>` in a title), `lib/schemas/course.test.ts` (title bounds, 50 lines, a bad address names its line).

**Integration** (`npm run test:integration`), with `tests/factories.ts` gaining `makeWorkspace({ kind, modules })`:

| Subject | Cases |
|---|---|
| `requireModule`, `hasModule` | off → 404 digest; `core` always on; a superadmin's change applies to the next request |
| Each module's DAL (T4) | one function per module: off → 404; on → data |
| Worker wrapper | a `testStats` job in a workspace with `assessments` and `tests` off completes without running; `proctorRetention` runs with `proctoring` off |
| `createCourse` | VALIDATION on a 2-character title; FORBIDDEN without `courses.create`; CONFLICT with `structure` on; success writes the course, the run (teacher, `Module 1`, token, `joinOpen`) and `course.created` |
| `publishCourse` | VALIDATION with no published step; another teacher's run → 404; success sets both statuses and audits; a second call CONFLICT |
| `addStudents`, `checkStudents` | an address that is not whole, an ID nobody has or a teacher is named and nothing is written; 51 lines VALIDATION; the cap; an existing account enrolled with a `course.enrolled` notice; a new address invited through M19; a dropped student made active; `invite-ws` exhausted → RATE_LIMITED |
| `joinCourse`, `getJoinLanding` | off, draft and full give CLOSED with §7.10's words; success makes a Student membership and an enrolment and redirects to `/switch`; joining twice changes nothing |
| `settleCompletion`, `recomputeCompletion` | last video by beacon, last PDF by Mark as done, last quiz by hand-in (web and worker): `completedAt` set once; unpublishing the only missing step completes through the job; a later new step keeps `completedAt` |
| `createQuizStep` and publishing | the quiz and the step in one transaction; publishing with no question VALIDATION; unpublishing a published quiz step CONFLICT; deleting a draft quiz step removes both |
| `postAnnouncement` and the fan-out | a draft run CONFLICT; the 11th of a day RATE_LIMITED; one notice and one e-mail per active student, none to a dropped one; running the job twice sends nothing twice; a deleted post sends nothing |
| `/api/exports/course-progress` | a learner → 404; staff → the CSV of §10.6 and `enrollment.exported` |
| `saveSettings`, `getSettingsOverview` | an off module's key → 404; sections follow modules |
| The brand and the address | a logo of another workspace's upload is refused; the old address answers 308 to the same path for 90 days and is "not in use" on day 91, and nobody else can take it before; a student's e-mail carries the name, the logo and the contact, a teacher's ours |
| `deleteWorkspace` | refused with one student, one course or one test, and without the password; afterwards no document of any collection names the workspace |
| Groups and notices | a group of A cannot take a person of B; a notice to everyone, to a group, to two groups with one person in both; a student sees only those meant for them |
| Questions | a student gets no other's name in any answer of the DAL; the 11th of a day is refused; a reply by a teacher of another course → 404; taking back one with a reply is refused |
| `courses.build` | with only this permission: lessons are changed; the roster, marks, results, hand-ins and Live → 404 |
| `gradePreview`, `?as=student` | nothing is written: counts of every collection before and after are the same; a learner may not call them |
| `courses` off | the seven modules have no effect though stored; `/courses` → 404; turned on, all is back |
| Fields of off modules (§6.5) | a question with `coIds` posted with `outcomes` off → VALIDATION; with it on, unchanged behaviour |

**Isolation** (`tests/integration/isolation.test.ts`, M19 T10): two workspaces with the same course titles, e-mails and tokens' shapes; for every new or changed DAL function of §8.2, a member of A never receives a record of B. `getJoinLanding` with B's token shows only B's course and workspace names and changes nothing until `joinCourse`, which writes only in B. `listRecentNotifications` returns only the viewer's own notices from both.

**End to end** (`tests/e2e/simple-course.spec.ts`): J1 (§4.1, counting typed entries), J2 (Mailpit receives the invitation; the invited person signs in on the address with a code and sees the course), J3 (someone new joins by the link with a code, finishes a video, a PDF and a quiz step, and sees "You finished this course"), J4 (an announcement reaches the learner's bell and Mailpit; Delete and Undo), J5 (a quiz step built, published, taken), J6 (the CSV downloads with the learner's row), J7 (a setting changed in its modal), J8 (an Outcomes-off University workspace shows no Bloom, outcomes, Outcomes tab or section; turning it on brings them back), and §4.8 to §4.11: a logo and a colour set in Settings show on the address's sign-in and in Mailpit; the old address leads to the new; a question asked, answered and seen by another student without a name; a notice to a group; a test tried as a student leaves no attempt. Plus `tests/e2e/ux.spec.ts` (§7.15).

**Load** (`tests/load/pages.js`, §12): 300 requests a second for 10 minutes; p95 under 800 ms, errors under 0.5 % (03 §7.5).

## 16. Acceptance criteria

| Id | Criterion | Checked by |
|---|---|---|
| AC-M20-01 | Every module key has its parts in `MODULE_PARTS`; every job, course tab and settings key belongs to a module | `npm run check` (registry test) |
| AC-M20-02 | With a module off, its menu items, course tabs, fields, settings sections, permissions and jobs do not appear or run, and its pages and API answer 404 | integration T4; e2e J8 |
| AC-M20-03 | An Individual Owner's menu is that of §7.1 | e2e J1 |
| AC-M20-04 | **New course** asks only for a title and opens the new course with "Name your course" done | e2e J1 |
| AC-M20-05 | From sign-up to a published course takes at most 7 typed entries | e2e J1 count |
| AC-M20-06 | **Publish course** is refused with "Publish at least one lesson first." until a step is published | integration; click |
| AC-M20-07 | No course code, term, section, credits, roll number, Bloom level, course outcome or "Counts toward" shows in an Individual workspace | e2e J1, J8 |
| AC-M20-08 | The People tab is called Students, and teachers "Teachers", in an Individual workspace; "People" and "Faculty" in a University | e2e |
| AC-M20-09 | Students added by e-mail are enrolled or invited; a bad line is named and nothing is added | integration; e2e J2 |
| AC-M20-10 | A join link enrols a signed-in person into a published course; off, draft and full links refuse with their words | integration; e2e J3 |
| AC-M20-11 | An announcement reaches every active student once in the bell and once by e-mail | integration; e2e J4 (Mailpit) |
| AC-M20-12 | A quiz step sits between lessons, is published with its quiz, and is done when handed in | e2e J3, J5 |
| AC-M20-13 | A learner's enrolment gets `completedAt` when every published step is done, and keeps it | integration |
| AC-M20-14 | Settings is one page whose sections follow modules; every value is text until **Edit**; no setting has its own page | e2e J7; ux.spec |
| AC-M20-15 | The CSV holds every enrolled student with steps done, total, percentage and completion date, and the export is audited | integration; e2e J6 |
| AC-M20-16 | The bell opens a panel with the newest notices and **Mark all as read**; `/notifications` searches older ones | e2e |
| AC-M20-17 | Every new DAL function has a two-workspace isolation case that passes | `npm run test:integration` |
| AC-M20-18 | `tests/e2e/ux.spec.ts` passes on every page of §7.15 at 1366×768 and 360×800 | CI |
| AC-M20-19 | No `ChipInput` remains in the builder or settings, and no chip chooses anything on a screen M20 touches | `git grep ChipInput` shows only `admin/programs`; review |
| AC-M20-20 | Dropping a student, deleting an announcement and unpublishing a lesson offer **Undo** and need no confirm | e2e J4; click |
| AC-M20-21 | My courses is live and shows a learner's progress fresh after each step | e2e J3 |
| AC-M20-22 | The load bar holds with the new pages | k6 |
| AC-M20-24 | With a logo, a colour and a contact set, no page, e-mail, test, certificate or calendar file a student gets shows our name except at the foot | the guard on `BRAND.product`; e2e; a person |
| AC-M20-25 | A changed address leads people on for 90 days, and no one else can take the old one in that time | integration |
| AC-M20-26 | A question is answered under its lesson, and no student learns who asked another's | integration; e2e |
| AC-M20-27 | A notice reaches everyone or the chosen groups, each person once | integration |
| AC-M20-28 | Someone with only `courses.build` changes lessons and reads nothing about a person | integration |
| AC-M20-29 | Seeing a course or a test as a student writes nothing | integration |
| AC-M20-30 | A workspace with a student, a course or a test cannot be deleted; an empty one can, and leaves nothing | integration |
| AC-M20-23 | The owner's approval of the mock-ups is recorded before the first screen commit | `PROGRESS.md`; `git log` order |

## 17. Validation checklist

- [ ] The owner approved the mock-ups (T12) and nothing in the sidebar or header looks different apart from which items show.
- [ ] Sign up as a new teacher; create "Spoken English in 30 days"; add a video (title from the file name); publish it; publish the course. Count the typed entries: 7 or fewer.
- [ ] The menu shows Home, My courses, Tests, Meetings, Students, Settings, Activity log, and nothing else.
- [ ] No code, term, section, credit, roll number, Bloom level or outcome anywhere in that workspace: course header, card, People, the question modal, settings.
- [ ] Add three students by e-mail, one of them a new address; the new one gets an e-mail in your workspace's name, opens the address, signs in with a code and sees the course.
- [ ] Copy the join link; in another browser, someone new opens it, types an e-mail, the code and a name, and is in the course; turn the link off: the third browser sees "This link is turned off."
- [ ] Add a quiz step between two lessons; publish it; as the learner take it; the step shows Done.
- [ ] As the learner finish every step: "You finished this course on …" shows; the CSV shows the completion date.
- [ ] Post an announcement: it shows on the course, in the learner's bell and in the inbox; delete it and press Undo.
- [ ] Drop a student and press Undo: they are active again.
- [ ] Settings: one page, values as text, Edit opens a modal that fits a laptop screen; change the completion share and see it saved in place.
- [ ] As superadmin turn Outcomes on for a University workspace: Bloom and outcomes appear in the question modal, the Outcomes tab and section appear; turn it off: they go, and the data is there again when turned back on.
- [ ] Open the bell on a phone: the panel fills the width; **See all** opens the history.
- [ ] In Settings set a logo, a colour and a contact. On your phone open your address: the sign-in, the menu and the tab's icon are yours. Ask for a code: the e-mail is yours. Press **Help**.
- [ ] Change the address. Open the old one: you are on the new one.
- [ ] As a student ask a question under a lesson; as the teacher answer it from the Overview; as another student read it: no name.
- [ ] Make a group of two, post a notice to it: the third student does not get it.
- [ ] Open a course and a test with **See it as a student**; hand the test in: no attempt is in the results.
- [ ] Make a workspace and delete it at once. Try to delete one with a course.
- [ ] Walk every screen of §7.14 on a laptop and a phone: no field open on load, no pill used to choose, Esc closes every modal.
- [ ] Two first-time teachers, not shown how, do the first step of this list; note where they hesitate (research report, "One box, then a checklist": the one-box start is a hypothesis to test here).
- [ ] CI is green, the UX check included; `PROGRESS.md` holds each task's verification.

## 18. Risks

| Risk | Mitigation |
|---|---|
| A module's data is reachable through a function T4 missed | Gate at the DAL, not the screen; a test per module; the UX and isolation suites run every push; review lists every exported DAL function by file |
| A course sold widely passes 1,000 students (`MAX_ENROLLMENTS`) | §19 Q7: M21 decides the cap for listed courses; the export moves to the worker when the cap rises |
| Announcements used to spam, or a large course's e-mail cost | 10 a day a course; only active students of a published course; per-workspace limits in M26 (LCH-06); cost in §12 |
| An old student app hides quiz steps it does not know | The app's content list skips an unknown kind today or shows it wrongly: check it before release; the quiz is also listed under the course's assessments |
| Two publish states (quiz and step) confuse teachers | One **Publish** on the step publishes both; no unpublish for a quiz (§10.5) |
| The 60 s screen lifetime shows a tab of a module just turned off | The page behind it 404s (§6.2); the change is rare |
| The marking policy has 29 numbers until M24 | Split by kind of course into three modals, theory's in two steps; only `evaluation` workspaces see it |
| A brand colour nobody can read | Text tones are worked out to 4.5:1 (§10.7); buttons stay black |
| Our name left somewhere a student looks | One `brandOf`; a test lists the files that may name our product |
| Questions pile up and nobody answers | The count stands on the teacher's Overview until they are answered; no promise of a time is shown to students |
| Mock-up approval delays the screens | T1–T11 do not wait for it; T12 is asked for when T1 starts |
| M19 lands with different names | Extend, never rename M19's exports; §19 Q9, Q12 cover the known gaps |
| Teachers do not take to a one-box start | §17's two first-time teachers; the checklist explains every step in place |

## 19. Open questions

| # | Question | Tag | Recommended answer | Blocked until answered |
|---|---|---|---|---|
| Q1 | The approved plan gives a solo teacher five menu items (Home, My courses, Students, Earnings, Settings). 01 §6.3 turns Tests and Live classes on for an Individual, and the Owner holds `audit.view`, so §7.1 shows eight. Keep, or trim? | @owner | Settled 18 Dec 2026: keep Tests (and Meetings where `live` is on); the Activity log is the last section of Settings | — |
| Q2 | No module of 01 §6.3 names the Syllabus and Course plan tabs. Put them under `structure`? | @owner | Settled 18 Dec 2026: yes | — |
| Q3 | Should a quiz step ever close? | @owner | Settled 18 Dec 2026: never closes while the course is published | — |
| Q4 | Is a quiz step done when handed in, or only when passed? | @owner | Settled 18 Dec 2026: handed in | — |
| Q5 | When a teacher publishes a new step after a learner finished, does the learner stay complete? | @owner | Settled 18 Dec 2026: yes, `completedAt` is kept | — |
| Q6 | M21's budget before **Publish course** is one typed entry (the price); a required summary or cover breaks 01 §9 rule 8. Make them optional? | @owner | Price required for a paid listing; summary and cover optional, checked only for the marketplace | Nothing in M20; M21 |
| Q7 | A course holds 1,000 students (`lib/schemas/structure.ts:415`). Raise it for courses that are sold? | @owner | Yes, in M21, after measuring the roster and the export at 10,000 | Nothing in M20 |
| Q8 | 01 §7.2 and M19 line 80 mention a workspace logo; no field exists. Add one here? | @owner | Settled 17 Dec 2026: yes. Every workspace's address is public from M19, so its logo comes now (SMP-11), not with the site builder | — |
| Q9 | Does M19's sign-up keep `next`, so a person who signs up from a join link returns to it without being asked to create a workspace? | @dev | Yes: carry `next` through the code step and skip the workspace step when `next` is a join link | Settled 16 Dec 2026: M19 J1 and §7.1 keep `?next=` and skip the workspace step when it is present. |
| Q10 | Should a University workspace also get the one-box **New course**? | @owner | Not before M24; it sets courses up from the catalogue (§7.4) | Nothing |
| Q11 | 02 §11 lists `proctorRetention` under `proctoring`; skipping it when the module is off would keep snapshots past their deletion date. Move it to `core` (§6.4)? | @dev | Yes; update 02 §11 in T4 | Settled 16 Dec 2026: 02 §11 now lists `proctorRetention` under `core`. |
| Q12 | M19 §8.7's job ids use `:` (`internalMarks:<ws>:…`); 03 §4.5 says BullMQ 6 rejects `:` in ids. Which? | @dev | `-`, as 03 §4.5; fix M19's example | Settled 16 Dec 2026: M19 §8.7 now joins job ids with `-`. |
| Q13 | 03 §6.1 forbids toasts, uses `Sheet` only for the phone sidebar and `Dialog` only through `FormDialog`; 04-UX asks for side panels, popovers and Undo. Update 03? | @dev | Yes: 03 §6.1 and §6.4 follow 04-UX, in T14 | Settled 16 Dec 2026: 03 §6.1 and §6.3 now follow 04-UX (side panel on `ui/sheet`, toast from Radix `Toast`, modals through `FormDialog`). |
| Q14 | M19 T8 runs "the UX check of 04 §5" on `/people`, but `tests/e2e/ux.spec.ts` is added here. | @dev | M19 checks by hand; T20 adds M19's pages to the spec | Settled 16 Dec 2026: M19 T8 checks by hand; T20 adds M19's pages. |
| Q15 | Do other students see a question and its answer, without a name? | @owner | Settled 18 Dec 2026: yes, without a name | — |
| Q16 | May a student see who else is in a group or a course? | @owner | Settled 18 Dec 2026: no | — |
| Q17 | Should the colour also change the buttons? | @owner | Settled 18 Dec 2026: no | — |
