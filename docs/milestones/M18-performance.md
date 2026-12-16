# M18 · Instant navigation and scale-readiness

| | |
|---|---|
| Depends on | M00–M16 |
| Requirements | NFR-01 (scalability), 02 §11 capacity targets; delivers M11 T2 (load tests, query plans) early |
| Release | before R2 |
| Packages added | `@next/playwright` (T4, already foreseen in 03 §3) |
| Env vars added | — |
| Collections | indexes only (T1) |
| Components introduced | one intent-prefetch link (T4), in 08 §5.2 when it lands |

## Goal

Owner request, 16 Dec 2026: every click, page load and filter change "loads so much and takes so much time"; make it fast, and make it hold a very large number of users cheaply.

## What was measured (16 Dec 2026)

Production build on this Mac, real clicks in Chromium, median of 5 rounds. "44 ms database" is the local MongoDB behind a proxy that adds the round trip measured to the hosted Atlas cluster (38–48 ms). `ready` is click → the page is complete.

| Journey | 44 ms database, ready | Local database, ready |
|---|---|---|
| Home → My courses (admin) | 348 ms | 44 ms |
| My courses → open a course (admin) | 347 ms | 351 ms |
| Course → Content tab (admin) | 348 ms | 48 ms |
| Course → People tab (admin) | 480 ms | 348 ms |
| → Users (admin) | 348 ms | 46 ms |
| Users, filter by role | 220 ms | 32 ms |
| → Dashboard (admin) | 347 ms | 351 ms |
| My courses → open a course (student) | 646 ms | 56 ms |
| Course → Lessons tab (student) | 513 ms | 54 ms |

Server time for a whole page with the database local: 6–15 ms on every route measured.

What the numbers say:

1. **The database's distance, multiplied by a chain of trips, is the cost.** The same build answers in 6–15 ms when a query is 1 ms away. A page makes 4–8 trips one after another (`getWorkspace`: viewer → access, up to 3 reads → the same offering again → 6 in parallel; a student's Home: 10 calls up to 4 deep, the same `Enrollment.distinct` four times).
2. **A skeleton costs 300 ms.** React shows a `<Suspense>` fallback's content no sooner than 300 ms after the fallback appeared (`FALLBACK_THROTTLE_MS` in the bundled React). A click commits the prefetched shell in ~35 ms; if the data is not there by then the grey blocks stay until ~340 ms, however fast the server is. Over a real network the data is never there by then, so every click that shows a skeleton takes at least a third of a second. Only content that is already in the browser at the click is instant.
3. **`next dev` is the worst case**: it never prefetches and compiles a route on its first visit. Speed is judged on `npm run build && npm run start:local` or on the test server.
4. Nothing is cached across requests except three reference readers (ADR-15), and 70 of 73 pages put their whole body behind one generic skeleton.
5. The development Redis is also remote (46–52 ms per command, from `/api/health`).

## Decisions (Aniket, 16 Dec 2026, from the plan he approved)

1. **Fast, records live.** Course structure, lists, menus and counts may be remembered and are refreshed the moment they change; a screen already loaded may be reused by the same browser for up to 5 minutes. Marks, grades, attendance, tests in progress, live classes, proctoring and the audit log are always read live. The server checks the session on every request, as before.
2. **Database:** development reads a local copy; the test server stays on Atlas and its distance is measured (`/api/health` → `mongoMs`).
3. **Scale:** make the code scale by adding servers, prove the 3,000-concurrent target (02 §11) with a load test, and write a measured sizing and cost table for 100,000 concurrent. No new hosting is bought in this milestone.

## Before you start

Read 02 §5 and §6, 04 §3, §6.4 and §6.7, 09 §9, and in `node_modules/next/dist/docs/01-app/`: `02-guides/instant-navigation.md`, `optimizing-prefetching.md`, `authentication-with-cache-components.md`, `03-api-reference/04-functions/prefetch.md`, `01-directives/use-cache-private.md`.

## Tasks

| # | Task | Commit |
|---|---|---|
| T0 | This file; development on a local database; the baseline above; `mongoMs` and `redisMs` on `/api/health` | M18(baseline) |
| T1 | Fewer, parallel database trips: the offering read once and beside the viewer; one per-request list of a student's offerings; `getContent` memoised; the audit's sequential pages; `getExamBatch` without a query per offering; the beacon's reads side by side; the missing indexes, each after `explain()` | M18(data) |
| T2 | Shared reference and per-course reads cached with tags, and a cache handler that spreads a tag's invalidation to every web process through Redis; the worker invalidates too | M18(cache) |
| T3 | Frame first: a page's title, description and tabs outside `<Suspense>`, each data region in its own boundary with a skeleton of its own shape | M18(pages) |
| T4 | Ready before the click: the session read with a browser-only lifetime (`'use cache: private'`) kept out of the shared shell (`prefetch()`), regions that may be pre-loaded, links that pre-load on hover or touch; `instant()` tests. A trial on `/courses` and one course first | M18(prefetch) |
| T5 | Heavy editors and charts loaded on demand; the one timer that ignores a hidden tab | M18(bundle) |
| T6 | k6 load tests (`tests/load/`), query plans, the multi-server checklist and the sizing table in 11 | M18(load) |

## Server-side cache: each tag and who expires it (T2)

| Tag | Cached read | Expired by |
|---|---|---|
| `settings:<key>` | a settings value | `saveSettings` |
| `catalog` | programme and curriculum options; batch options; structure counts | the catalogue, programme and course-list actions |
| `structure` | department, term and batch options; structure counts; the term name in a workspace header | `saveSchool`, `saveDepartment`, `saveBatch`, `saveTerm` |
| `content:<offeringId>` | the offering's lesson tree; the lesson totals in its header | every lesson and module action in `courses/[offeringId]/content/actions.ts`; the media worker (`expireTags`) |
| `workspace:<offeringId>` | the count of students in the header | `changeEnrollments`, `addStudent`, `setEnrollmentStatus` |
| `course:<courseId>` | the course's code, title and coordinator in the headers of its offerings | `saveCourse`, `setCoordinator` |
| `screens:<userId>` | nothing on a server: it makes the acting person's browser drop the page regions it holds (02 §5.5) | every Server Action, in `lib/action.ts` |

Not expired per record, so they show after the entry's life (five minutes to an hour): a course's title after a courseware re-import, and a person's name after a user import.

## Validation checklist (human)

- [ ] On the test server, `/api/health` (asked twice) reports `mongoMs`; if it is above ~5 ms the database is not beside the app and should move.
- [ ] On a production build, clicking through Home, My courses, a course and three of its tabs never shows a whole-page grey block.
- [ ] Hovering a sidebar item or a course tab for a moment and then clicking shows the page at once.
- [ ] Changing a course's title, adding a lesson, enrolling a student and saving a setting each show at once, in the same browser and in a second one.
- [ ] A disabled user's next click is refused.
- [ ] Marks, attendance and a test in progress always show what was just saved.
- [ ] The load test's p95 at 300 requests a second is under 800 ms with under 0.5 % errors, or the measured limit is accepted in writing.
