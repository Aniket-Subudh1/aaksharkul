# Progress

The state of the build: milestones, open questions, assumptions, the owner's approvals, and a log entry for every task. The first build's log (October to December 2026) is in git: `git show e70b4ed:docs/PROGRESS.md`.

## 1. How to write an entry

Every task adds one entry to §6, newest last:

```
### <date> · <milestone>/<task> · <who>

**Created** — every file created or changed (new ones marked), and the documents updated.
**Not done** — what the task asked for and is not built, and why.
**Assumptions** — what no document settled; also added to §4.
**Open questions** — raised by this task; also added to §3.
**Verification** — the exact commands run and their results; what a person still has to check.
```

Write it to help the person who walks the checklist, not to look complete.

## 2. Status

| Milestone | Status | Notes |
|---|---|---|
| M18 Performance | Done | Seven commits on local `main`, not pushed (`ce78d77` … `35cf838`). Carried over: §5 |
| M19 Workspaces and roles | In progress | T0 to T4 committed |
| M20 Simple course and modules | Not started | |
| M21 Store and marketplace | Not started | Before the first paid sale: Q-P1 to Q-P4 |
| M22 Video delivery and protection | Not started | |
| M23 Institutes | Not started | |
| M24 University pack | Not started | |
| M25 Own address and site builder | Not started | |
| M26 Hardening and launch | Not started | |

## 3. Open questions

`@owner`: the owner decides. `@dev`: the developer settles and records. Product-wide questions are `Q-P`. Each milestone file's §19 holds its own questions with a recommendation and what each blocks; those of M19 and the ones that block M20 and M21 are copied here. Count on 16 Dec 2026: M20 14, M21 28, M22 12, M23 12, M24 21, M25 12, M26 14.

| Id | Question | For | Recommendation | Blocks |
|---|---|---|---|---|
| Q-P1 | A chartered accountant confirms before the first paid sale: GST registration and invoicing as seller, the place of supply, the tax deducted on payouts to workspaces, learners abroad, and whether the Rs 40 lakh rule applies the same at every gateway (`research/2026-12-notes/payments-tax-and-law-india.md` §9) | @owner | Book the review during M21 | the first paid sale |
| Q-P2 | The seller's details for the public pages: legal name and address, GSTIN, a grievance officer (01 §8) | @owner | Supply them before M21's legal pages go live | M21 STO-13 |
| Q-P3 | The platform's selling numbers: refund window, payout schedule, how long an arrival by a workspace's own link counts as own-link | @owner | 7 days; weekly after the refund window; 7 days | M21 |
| Q-P4 | The platform's own domain name, for links, e-mail and sub-addresses | @owner | Decide before M21 (public pages) and M25 (sub-addresses) | M21, M25 |
| Q-P5 | How a workspace that sells nothing pays (an institute or university using the platform for teaching only); the research report finds no price for it yet | @owner | Decide before M23; until then, no charge | M23, M24 pricing |
| Q-P6 | Does a university or institute that sells through the platform lose a GST exemption it would have as the seller? (research report, left open) | @owner | Ask the accountant with Q-P1 | selling by universities |
| Q-P7 | Open to teachers after M22 (video protected), before M23–M26? | @owner | Yes, after M26's "before the first paid sale" gate | launch |
| Q-P8 | The price of a sub-address and of an own domain | @owner | Decide before M25 | M25 |
| Q-P9 | Ask a learner's age (and a parent's consent under 18) from the first paid sale, rather than in M26? The research report advises it; the DPDP duties start 13 May 2027 | @owner | Yes: build M26's age step before the first paid sale | M21 launch |
| Q-P10 | Behind Cloudflare a client can forge the address the rate limits key on: `lib/rate-limit.ts` takes the first `X-Forwarded-For` entry, which Cloudflare appends to. Fix before production traffic goes through Cloudflare? | @dev | Yes: the origin proxy sets the address from `CF-Connecting-IP` and accepts only Cloudflare (M26) | production behind Cloudflare |
| M19 Q1 | The switcher at the top of the menu and the superadmin's banner change the shell. Approve a mock-up first? | @owner | Yes | M19 T7, T9 (their screens) |
| M19 Q2 | Kind chosen at sign-up? | @owner | No: Individual; the superadmin sets the others | — |
| M19 Q3 | When may the test server's database and storage bucket be wiped and reseeded? | @owner | At the first deploy of M19, in a quiet hour | deploying M19 |
| M19 Q4 | Who updates the student app for the workspace in its token? | @owner | The app's maintainer, after M19 T7 | the app's release |
| M19 Q5 | Daily invitation limits: 100 for Individual, 10,000 for Institute and University? | @owner | Yes | M19 T8 |
| M19 Q6 | One scope per membership, or one per role? | @owner | One per membership | — |
| M19 Q7 | Changes made by the superadmin inside a workspace shown as "Platform support"? | @owner | Yes; the account in the activity log | M19 T9 |
| M19 Q8 | Rename the GitHub repository and the local folder, which carry the old customer's name? | @owner | Yes, when convenient; point the test server's deploy at the new name | — |
| M20 Q1 | A solo teacher's menu: the plan names five items, the Individual modules give eight. Which stay? | @owner | Keep Tests and Meetings; move the Activity log into Settings | M20 menu |
| M20 Q7 / M21 Q23 | Lift the cap of 1,000 enrolments per run for courses that are sold? | @owner, @dev | Yes, in M21 | selling beyond 1,000 learners a run |
| M21 Q1–Q11 | The accountant's and counsel's confirmations (invoice format, rounding, place of supply, numbering, learners abroad, zero-amount orders, tax on payouts, the age gate, reverse charge, GST on the gateway fee, marketplace rules) | @owner | Book the review during M21 (with Q-P1) | the first paid sale; Q7 blocks every payout |
| M21 Q12–Q18 | Own-link window, coupons at 5 %, hold after a bank change, the company bank's bulk format, refund window, payout day, price ceiling | @owner | 7 days; yes; 72 h; to supply; 7 days; Monday; Rs 50,000 | M21 |
| M21 Q24 | The store's policy editor as a full-screen editor, an addition to UX-06's list (UX-34) | @owner | Yes | M21 policy pages |

## 4. Assumptions

| Id | Assumption | Made in | Settled by |
|---|---|---|---|
| A-P1 | The `ai` module groups the AI helpers (question drafts, outcome and level suggestions); the owner's decisions name no such group | 01 §6.3 | the owner, when reviewing 01 |
| A-P2 | The phone number is asked at checkout and used for the watermark; it is optional for anyone who never buys | 01 §7.1, D15 | M21, M22 |
| A-P3 | A workspace has at most 20 custom roles, as GitHub caps them | 01 §7.3 | M19 Q5 review |
| A-P4 | The interface stays in English; content may be in any language | 01 §10.2 | — |
| A-P5 | Times are shown in India's time zone until a customer outside India needs another | 02 §16 | the first such customer |
| M19-A1 | A workspace's slug is made from its name without transliteration; names in other scripts get `w-` and four characters | M19 §10.1 | — |
| M19-A2 | Up to 5 new workspaces per account per day; no total cap | M19 §11 | — |
| M19-A3 | Notifications from every workspace show in one list, each opening in its workspace, like My learning (01 §7.6) | M19 §7.6 | — |
| M19-A4 | A role's name is unique per workspace by a case-insensitive collation, not a stored `nameKey` | M19 T3 | — |
| M19-A5 | A long name's address is cut at a hyphen only in its second half | M19 T3 | — |
| M19-A6 | The activity log stays one platform-wide collection: each entry carries its workspace (none for an account's own sign-in events) and every read filters by it | M19 T4 | — |
| M19-A7 | A job's workspace is stamped by the queue when it is added, not declared in each job's payload schema | M19 T4 | — |
| M19-A8 | Until the switcher (T7), a request runs in the workspace the viewer used last | M19 T4 | T7 |

## 5. Carried over from the first build

From M18's last entry (`git show e70b4ed:docs/PROGRESS.md`):

- The Live tab still downloads the chart library (316 KB before compression), and the Lessons and Syllabus tabs the drag-and-drop library (48 KB), for a student.
- k6 scenarios for autosave and code runs, and signing in under load, are not written.
- The load figures come from one laptop with every service on it; the sizing has to be measured on the real servers (M26, LCH-02).
- The index `{ status: 1, _id: -1 }` on users exists only where `npm run db:indexes` has run (M19 moves it to memberships).
- Seven browser tests cannot pass on a machine without mail, storage, LiveKit and an AI key; CI has them.
- `tests/integration/meetings.test.ts`, "starts from 15 minutes before…", fails when run between about 22:50 and 23:50 IST: the hour-long meeting it schedules ten minutes ahead ends after midnight (found in M19 T2).

## 6. Log

### 2026-12-16 · M19/T1 · Claude Code

**Created** — `lib/data/workspace.ts` renamed `lib/data/classroom.ts`; `getWorkspace` → `getClassroom`; `cacheTags.workspace` → `cacheTags.classroom`; every caller, test and the identifier in the architecture document (35 files). Commit `e70b4ed`.
**Not done** — nothing.
**Assumptions** — none.
**Open questions** — none.
**Verification** — `npm run check`: 45 files, 692 tests, the two existing lint warnings. `npm run test:integration`: 33 files, 417 passed.

### 2026-12-16 · M19/T0 · Claude Code

**Created** — the product's documents, replacing the first build's (decision D16):
- new: `docs/00-START-HERE.md`, `docs/01-PRODUCT.md`, `docs/02-ARCHITECTURE.md` (rewritten), `docs/03-ENGINEERING.md`, `docs/04-UX.md`, `docs/milestones/M19-workspaces.md` to `M26-launch.md`, `docs/research/2026-12-notes/` (six notes) and `docs/research/2026-12-product-and-architecture.md`, this file;
- `AGENTS.md` (the product, nine laws, `@owner`), `README.md`;
- deleted: `docs/01-PROJECT-CONTEXT.md`, `docs/03-TECH-STACK.md`, `docs/04-CODING-LAWS.md` to `docs/11-OPERATIONS.md`, `docs/prompts/`, `docs/milestones/M00` to `M18`, the old log (all kept in git at `e70b4ed`);
- code comments: citations of the old documents' sections removed.
Milestone files written: M19 784 lines, M20 886, M21 984, M22 869, M23 844, M24 697, M25 738, M26 592. The research report has 450 lines. `03-ENGINEERING.md` has 861 lines and `04-UX.md` 34 rules. Code comments citing old sections were cleaned in 228 files by script plus 39 by hand; configuration comments in `.prettierignore`, `ci.yml`, `.env.example`, `playwright.config.ts` and `livekit.yaml`. Five files were reformatted by prettier, layout only.
**Not done** — no product code: M19 T2 to T10 follow. The milestone drafts were cross-checked for names, section numbers, permissions, job-id format and page size, not read line by line against each other; each file's §19 lists what its writer could not verify.
**Assumptions** — A-P1 to A-P5, M19-A1 to A3.
**Open questions** — Q-P1 to Q-P10; M19 Q1 to Q8; those of M20 and M21 copied in §3; the rest in each milestone's §19.
**Verification** — `npm run check`: lint 0 errors (the 2 existing warnings), typecheck clean, 45 files and 692 tests passed. `npm run test:integration` (Redis on 6379): 33 files, 417 passed. `npm run build`: exit 0. `npm run check:bundle`: 364 files scanned, clean. No citation of a deleted document is left (`grep` over `docs`, code and configuration; the three left name Next's own docs and the student app's documents).

### 2026-12-16 · M19/T2 · Claude Code

**Created** — removed what was built for the first customer (WSP-12):
- deleted: the courseware importer (`lib/integrations/courseware.ts`, `lib/domain/courseware.ts`, their tests, `lib/data/imports.ts`, `app/(app)/admin/imports/**`, the courseware jobs in `worker/jobs/sync.ts`, `lib/queue.ts`, `lib/schemas/jobs.ts`, 12 fixture pages, `tests/integration/courseware-import.test.ts`); the course-list CSV import (`parseCourseListCsv`, its schemas, `tests/integration/course-list.test.ts`, `public/samples/course-list.csv`, `tests/e2e/fixtures/course-list.csv`); `scripts/migrate-catalog-v2.ts` and `scripts/seed-student-demo.ts`; `COURSEWARE_URL`;
- fields only the importers filled, with their screen parts: `Course.type`, `source`, `issues`, `reviewNeeded`, `contentEditedAt`, `cos.suggestedBloom` and two indexes; `CurriculumEntry.stream`, `courseType`; `SyncRun` kind `courseware`, `mode`, `listedAt`; on screens "Import courses", the Type filter, column, field and card label, "Need review" and "Needs review", the review box and `markReviewed`, "Replace with courseware content" and `reimportCourse`, "Listed as", the verb suggestion; the Imports menu item;
- `lib/domain/catalog.ts` keeps only what the remaining code uses; `STALE_RUN_MS` moved to `lib/data/exams.ts`;
- renamed in 123 files by script and 20 lines by hand: course codes to `DEMO…`, e-mail domains to `example.test`, `example.local` and `example.org`, the package, compose project, buckets and the CI sender to Aaksharkul; the approver's name dropped from 70 comments; "Examination Policy" to "marking policy" on five screens and in comments (its values unchanged until M24);
- `scripts/seed.ts` writes its courses out and adds, with `--e2e`, the course `tests/e2e/catalog.spec.ts` used to upload; that spec now starts at the catalogue;
- `tests/integration/workspace.test.ts` renamed `classroom.test.ts` (own commit, `de41cfd`);
- docs: M19 (header, §5.6, §9, §T2: `happy-dom` stays), M24 T5, 02 §3, §11, §14, 03 §5.5.

**Not done** — nothing of T2. The local development database `lms_local` and the test server's data still hold the old courses (M19 Q3).
**Assumptions** — `happy-dom` stays: `@tiptap/html`'s server renderer imports it (`node_modules/@tiptap/html/dist/server/index.js:3`), against M19's first plan to remove it.
**Open questions** — none new.
**Verification** —
- `git grep -il "cutm\|courseware\|examination policy\|swagat"` over code, tests, scripts, configuration and `.github`: nothing.
- `npm run check`: lint 0 errors (3 warnings, 2 existing, 1 fixed before the commit), typecheck clean, 43 files and 606 tests passed (fewer, because the importer's own tests went with it).
- `npm run test:integration`: 404 of 406 on the first run. `exams.test.ts` expected the grade-sheet rows in an order that came from the old course codes; the expectation now follows the new codes, and the file passes (9 of 9). `meetings.test.ts` ("starts from 15 minutes before…") failed with "Please correct the highlighted fields": run at 23:21 IST, it schedules an hour-long meeting ten minutes ahead, which ends after midnight, and the form refuses a meeting that ends before it starts on the clock. T2 did not change that file. Rerun with the process clock moved one hour forward (a `Date` proxy loaded with `NODE_OPTIONS=--import`): 22 of 22 passed; unshifted at 23:32, the same test failed again. The test therefore fails whenever it runs between about 22:50 and 23:50 IST; recorded in §5.
- `npm run build:e2e`: exit 0. Browser suite on a recreated `lms_e2e` (`npm run db:indexes:e2e`, `npm run db:seed:e2e`): 23 passed, 7 failed. The 7 are the same tests that failed before T2 on this machine for lack of mail, storage, LiveKit and an AI key (`auth.spec.ts:90`, `bank.spec.ts:8`, `content.spec.ts:34` and `:121`, `live.spec.ts:32`, `results.spec.ts:42`, `tests.spec.ts:50`). The rewritten `catalog.spec.ts` passes.
- `npm run build`: exit 0. `npm run check:bundle`: 362 files scanned, clean. `npm run check` again before committing: lint 0 errors (the 2 existing warnings), 606 tests passed.

### 2026-12-16 · M19/T3 · Claude Code

**Created** (all new unless marked)
- `lib/schemas/modules.ts`: the three kinds, the 15 module keys with their names and lines (01 §6.3) and each kind's starting set.
- `lib/schemas/permissions.ts`: the 22 permissions of 01 §7.2 with module and words; `isPermission`; the 8 presets of 01 §7.3 with kinds, permissions and scope.
- `lib/schemas/workspace.ts`: statuses, limits (names, addresses, 5 roles a member, 20 custom roles, 20 scope ids), the address pattern and the reserved words.
- `lib/domain/workspace.ts` (`slugFromName`) and `lib/domain/permissions.ts` (`permissionsOf`, `presetsOf`, `inScope`, `visibleInSwitcher`), each with its test and the vectors of M19 §10.
- `lib/models/workspace.ts`, `membership.ts`, `role.ts`, per M19 §5.1–§5.3; `scripts/sync-indexes.ts` (changed) creates their indexes.
- `tests/integration/workspaces.test.ts`: addresses unique, reserved and well formed; modules keep `core`; one membership per account and workspace; roll numbers unique per workspace only; at most five roles; role names unique per workspace whatever the case; one document per preset; only known permissions.
- `docs/milestones/M19-workspaces.md` (changed): §5.3, §6.1, T3's row, T4's step 2.

**Not done** — nothing uses the new models yet: T4 scopes queries, T5 moves roles onto memberships, T6 onward build the screens.
**Assumptions**
- M19-A4: a role's name is unique per workspace through a case-insensitive collation on its index, instead of the stored `nameKey` M19 first described: one field fewer and nothing to keep in step.
- M19-A5: an address of a long name is cut at a hyphen only in its second half, so a short first word does not leave an address too short to use.
- Memberships and roles carry a plain `workspaceId` field until T4's plugin takes it over.
**Open questions** — none.
**Verification**
- `npm run check`: lint 0 errors (the 2 existing warnings), typecheck clean, 45 files and 624 tests passed (18 new).
- `npx vitest run --project integration tests/integration/workspaces.test.ts`: 7 of 7 passed.
- `npm run test:integration` at 23:37 IST: 412 of 413 passed; the one failure is the meetings test that fails between about 22:50 and 23:50 IST (§5).

### 2026-12-17 · M19/T4 · Claude Code

**Created**
- `lib/tenancy.ts` (new): the workspace in scope for the current call (`withWorkspace`, `acrossWorkspaces`, `currentScope`, `workspaceInScope`, `scopeOrNull`, `jobWorkspace`, `inJobWorkspace`); a request finds its workspace through a resolver the session registers; tests set a fallback.
- `lib/models/tenant.ts` (new): the `tenantScoped` plugin. Every query, count, distinct, update, delete and replace gets the workspace added to its filter; `aggregate` gets a first `$match`; new documents, `insertMany` and `bulkWrite` are stamped; a document of another workspace cannot be saved or deleted; with no workspace in scope the call fails with `NoWorkspace`; `estimatedDocumentCount` is refused in a workspace. `workspaceKey` (required, cannot change) and `GLOBAL_UNIQUE`.
- The 36 tenant models carry `workspaceId` and the plugin; their unique and sort indexes lead with `workspaceId` (course code, department, programme, school and term names, project repository, settings). `Setting` keys by `{ workspaceId, key }` instead of `_id`.
- The activity log (`lib/models/audit-log.ts`, `lib/audit.ts`, `lib/data/audit.ts`) records the workspace in scope and reads only it.
- Requests: `lib/auth/session.ts` resolves the viewer's workspace (`requestScope`, `inViewerWorkspace`); `lib/action.ts`, `lib/mobile/route.ts`, the beacon, files and marks-export routes run inside it. The files route refuses a key of another workspace.
- Storage keys start with the workspace (`lib/domain/uploads.ts`, its callers in `app/(app)/actions.ts`, `app/(room)/actions.ts`, `worker/jobs/test-files.ts`).
- Cache tags and cached readers take the workspace (`lib/cache-tags.ts`; structure, catalogue, settings, lesson tree and classroom readers).
- The two `$lookup` stages (`lib/data/classroom.ts`, `lib/data/offerings.ts`) match on the workspace; tenant counts that used `estimatedDocumentCount` now count in the workspace.
- Queues (`lib/queue.ts`): every job added in a workspace carries it; workers run each job in its workspace (`worker/jobs/*`); the nightly and scheduled sweeps run once per active workspace.
- Public entries find their workspace first, then run in it: test links (and the candidate's membership), meeting links (web and mobile), the certificate check, the LiveKit and GitHub webhooks.
- `scripts/seed.ts` creates the "Demo University" workspace, its preset roles and a membership for every seeded account; `scripts/create-admin.ts` makes the admin a member of the only workspace, or of `--workspace <address>` (`README.md`).
- Tests: `lib/tenancy.test.ts` (scope behaviour; `acrossWorkspaces` and the fallback used only in their allowed files), `lib/models/tenant.test.ts` (every model scoped or listed as platform-wide; the unique-index rule), `tests/integration/tenancy.test.ts` (eight plugin cases over two workspaces); `tests/setup.ts` and `tests/factories.ts` create the test workspace; existing tests follow the new keys, settings and audit fields.
- Docs: 02 §7.2–§7.6 and §11, 03 (models, indexes, jobs, storage keys, settings), M19 §5.4, §8.7 and §T4.

**Not done**
- Account lists and counts (`lib/data/users.ts`, the admin count in `lib/data/classroom.ts`) still read every account on the platform: T5 moves people's roles onto memberships and these lists with them.
- `scripts/seed-load.ts` writes with the driver, without a workspace; it is rewritten with the isolation suite in T10.
- The sweeps do not yet skip a workspace whose module is off (M20).

**Assumptions** — M19-A6 to M19-A8 (§4).
**Open questions** — none new.
**Verification**
- `npm run check`: lint 0 errors (the 2 existing warnings), typecheck clean, 47 files and 632 tests passed.
- `npm run test:integration` at 00:04 IST: 33 files, 421 of 421 passed. An earlier run had one failure in `attainment.test.ts` ("Work it out again…") that did not repeat in two reruns of the file or the full run.
- `npm run build`: exit 0. `npm run check:bundle`: 362 files scanned, clean.
- Browser suite on a recreated `lms_e2e` (`npm run build:e2e`, `npm run db:indexes:e2e`, `npm run db:seed:e2e`: 1 workspace, 25 memberships, 8 roles, no course without a workspace): 21 passed, 9 failed. Seven are the known failures of §5. The other two, `auth.spec.ts:139` and `:171`, signed in as an admin made by `scripts/create-admin.ts` with no membership; after the script was fixed, `tests/e2e/auth.spec.ts` passed except the known `:90`.

