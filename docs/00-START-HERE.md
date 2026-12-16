# 00 · Start here

Aaksharkul is a learning platform for teachers who sell courses, coaching institutes and universities, each in its own workspace. This folder holds everything needed to build it: what was decided and why, how it is built, the rules every line follows, and one file per milestone.

## 1. Reading order

| # | Read | For |
|---|---|---|
| 1 | `../AGENTS.md` | The nine laws, layers, commits, reporting |
| 2 | `01-PRODUCT.md` | The owner's requests and decisions, customers, modules, roles, selling, scope, roadmap, requirement register |
| 3 | `02-ARCHITECTURE.md` | How it works: processes, request flows, rendering, tenancy, identity, permissions, modules, jobs, video, money, hosting and cost, decisions |
| 4 | `03-ENGINEERING.md` | Stack and versions, the laws in detail, patterns to copy, contracts, security, UI, testing, operations |
| 5 | `04-UX.md` | The UX rules every screen follows |
| 6 | `milestones/Mxx-*.md` | Your milestone, and every section it cites |
| 7 | `PROGRESS.md` | What is done, what is open, what is assumed |

`research/` holds the research of 16 Dec 2026 behind the product: six notes in `research/2026-12-notes/` and the report `research/2026-12-product-and-architecture.md`. A milestone cites a note when a number or a choice comes from it.

## 2. Milestones

Built in this order (01 §11, decision D11). Each depends on the ones before it.

| # | File | What exists at the end | Status |
|---|---|---|---|
| M19 | `milestones/M19-workspaces.md` | Sign-up; workspaces; memberships, presets and custom roles; every query scoped; the superadmin console; the old customer gone | In progress (T0 to T4) |
| M20 | `milestones/M20-simple-course.md` | Modules gating everything; a course from one field and a checklist; announcements; quizzes as steps; words by kind; screens brought in line with 04-UX | Not started |
| M21 | `milestones/M21-store.md` | Course pages and the marketplace; checkout with the platform as seller; invoices, coupons, refunds, earnings, payouts, reviews, certificates, legal pages | Not started |
| M22 | `milestones/M22-video.md` | Adaptive streaming from R2, expiring links, the watermark, the device limit | Not started |
| M23 | `milestones/M23-institutes.md` | Batches with dates, bulk invites, large live classes by broadcast, test series, reminders | Not started |
| M24 | `milestones/M24-university.md` | Structure, internal marks and outcomes as modules with a short setup; 11 POs; 80/20 attainment; the attendance rule as a setting; APAAR; exports | Not started |
| M25 | `milestones/M25-sites.md` | A paid sub-address or own domain; the site builder publishing to R2 | Not started |
| M26 | `milestones/M26-launch.md` | Isolation and load on the real servers; backups and monitoring; DPDP duties before 13 May 2027; the UX audit; published commitments | Not started |

Status words, used here and in `PROGRESS.md`: **Not started** · **In progress** (with the tasks done) · **Done** (every task committed and the validation checklist walked by a person) · **Blocked** (by the open question named).

## 3. Running a milestone

1. Read in the order of §1. Check in `PROGRESS.md` that the milestone before is Done and that no open question blocks the task you start.
2. Follow the milestone's task table in order: database, then backend, then frontend. One commit per task (`AGENTS.md`, Commits).
3. Before a task that uses a library API you have not used here, read its types in `node_modules/`. Before a task that builds a new look, show the owner a mock-up.
4. After each task run `npm run check` and `npm run test:integration` (Redis on port 6379); when pages change, `npm run build` and `npm run check:bundle`; when journeys change, the browser suite (`npm run build:e2e`, then `npm run test:e2e`).
5. Write the task's entry in `PROGRESS.md`: **Created · Not done · Assumptions · Open questions · Verification**, with the commands run and their results.
6. When every task is committed, a person walks the milestone's validation checklist (§17 of the milestone file) and marks it Done here and in `PROGRESS.md`.

## 4. Definition of done

A task is done when:

- every requirement id it names works as its acceptance criteria say;
- the code follows `AGENTS.md`, `03-ENGINEERING.md` §2 and, for screens, `04-UX.md`;
- every new DAL function has an isolation case (02 §7.7) and every calculation its vectors;
- `npm run check` and `npm run test:integration` pass, and the build and browser suite where the task touches pages;
- the documents that describe what changed are updated in the same commit;
- its `PROGRESS.md` entry is written, honest about what is not done.

A milestone is done when all its tasks are, and a person has walked its validation checklist.

## 5. Words and ids from the first build

The first build (October to December 2026, one university) left ids in code comments, tests and commits:

- requirement ids such as `CE-06`, `TP-07`, `MOB-04`;
- milestones `M00` to `M18`;
- open questions `Q-nn` and assumptions `A-nnn`.

Their text is in git at commit `e70b4ed`: `git show e70b4ed:docs/01-PROJECT-CONTEXT.md` (requirements, §7), `git show e70b4ed:docs/PROGRESS.md` (questions and assumptions), `git show e70b4ed:docs/milestones/<file>`. `01-PRODUCT.md` §13 says which module each old prefix now belongs to. The first build's documents were deleted on 16 Dec 2026 (decision D16); read them in git only for facts, and check each against the code.

## 6. Where to ask

Questions go in `PROGRESS.md`, Open questions, tagged `@owner` (the owner, Aniket, decides) or `@dev`. Continue with what is not blocked.
