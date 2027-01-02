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
| 6 | `05-CASES.md` | Every situation to handle, and the requirement that handles it. Read your milestone's rows |
| 7 | `milestones/Mxx-*.md` | Your milestone, and every section it cites |
| 8 | `PROGRESS.md` | What is done, what is open, what is assumed |

`research/` holds the research of 16 Dec 2026 behind the product: six notes in `research/2026-12-notes/` and the report `research/2026-12-product-and-architecture.md`. A milestone cites a note when a number or a choice comes from it.

## 2. Milestones

Built in this order (01 §11, decision D11). Each depends on the ones before it.

| # | File | What exists at the end | Status |
|---|---|---|---|
| M19 | `milestones/M19-workspaces.md` | Sign-up; workspaces; memberships, presets and custom roles; every query scoped; a free address for every workspace, where its students sign in by code or by ID and PIN; the superadmin console; the old customer gone | In progress: T0 to T10 built and live |
| M19b | `milestones/M19b-edge.md` | The main site behind Cloudflare; scripts, styles and the large files of the live room from the CDN; files on R2; a copy of the database every six hours; lighter pages; the server as scripts | In progress: live; left are T11 (the alerts), T12's deploy under load and Q8 |
| M18b | `milestones/M18b-speed.md` | The app's pages straight from the server; pop-ups without a trip; saves without a pause; a click's Redis beside the server | Done (27 Dec 2026) |
| M20 | `milestones/M20-simple-course.md` | Modules gating everything; a course from one field and a checklist; announcements; quizzes as steps; questions under a lesson; the workspace's brand; words by kind; screens brought in line with 04-UX | In progress: built and live; its load run is not done |
| M20b | `milestones/M20b-tests.md` | Tests on their own: a workspace with only tests, or only courses; a test for chosen people; a team and a shared question bank; a wrong answer put right; test series | In progress: built and live; its bar on the real servers is M26's |
| M20c | `milestones/M20c-sittings.md` | An objective test started, answered and handed in on Cloudflare, with our server and the database out of the way; 50,000 starts in one second | In progress: live since 26 Dec 2026; the run of 50,000 and the owner's walk of its §17 are open |
| M20d | `milestones/M20d-runner.md` | Learners' code compiled and run by our own service on Cloudflare, which sleeps when nobody runs code, in six languages; Judge0 gone. Independent of M20b and M20c | Done (27 Dec 2026); live that day. The owner's walk of its §17 is open |
| M21 | `milestones/M21-store.md` | Pages for courses, tests and series, and the marketplace; checkout with the platform as seller; invoices, coupons, refunds, earnings, payouts, reviews, certificates, legal pages, reports and takedown | In progress: started 27 Dec 2026 |
| M22 | `milestones/M22-video.md` | Adaptive streaming from R2, expiring links, the watermark, the device limit | In progress: started 28 Dec 2026 |
| M22b | `milestones/M22b-uploads.md` | A lesson's video in parts, up to 10 GB, that go on after a break; a record of every video file, and what no lesson uses gone by itself; what videos take and cost | In progress: live since 30 Dec 2026; the owner's walk of its §10 is open |
| M23 | `milestones/M23-institutes.md` | Batches with dates, an earlier batch's lessons in a new one, thousands of students from a file, a test or a series for a batch, two languages, reminders | In progress: started 28 Dec 2026 |
| M23b | `milestones/M23b-broadcast.md` | A live class for thousands, broadcast as video. Independent of M24 and later; begun when a school wants to pay for live classes (D34) | Not started |
| M24 | `milestones/M24-university.md` | A university set up in rows filled in on the page, a term's classes in one go, marking policies with least marks to pass, 11 POs and 80/20 attainment, the attendance rule as a setting, APAAR, exports. In three parts, each live by itself (D38) | In progress: all three parts live since 31 Dec 2026; the owner's walk of its §17 is open |
| M25 | `milestones/M25-sites.md` | For every workspace, a shared link that shows its title and picture. Then the paid add-on: the workspace's own domain, a landing page from templates, our name removed, all from our own server. In three parts, each live by itself (D40) | Built and live: part 1 since 31 Dec 2026, parts 2 and 3 since 1 Jan 2027 (`6b181bf`). Still open: a real domain connected on the live site, one certificate for every address, and the owner's walk of §17 |
| M26 | `milestones/M26-launch.md` | Isolation and load on the real servers; backups and monitoring; DPDP duties before 13 May 2027; the UX audit; published commitments. In two parts, the first (its §3.4) before M24 (D35) | In progress: part 1 started 29 Dec 2026 |
| M27 | `milestones/M27-exams.md` | Exams: nothing a student wrote is lost; a test written on one page, or read from the paper a teacher has; a bank with fixed versions and facts; one road for every test; photographed written answers and a marking desk; honest exams; practice, parents' reports, paper sheets and codes. In seven parts, each live by itself (D41) | In progress: part 1 started 2 Jan 2027, before M26's second part; its T1 to T9 built, the drawings of part 2 approved |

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
