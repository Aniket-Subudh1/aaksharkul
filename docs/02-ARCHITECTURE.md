# 02 · Architecture

How Aaksharkul is built: its parts, where code goes, how a request flows, how workspaces are kept apart, how people are let in, and what it costs to run. The product it serves is in `01-PRODUCT.md`; the rules every line of code follows are in `03-ENGINEERING.md`.

A section marked with a milestone (for example "M19") describes a design that milestone builds. Until it is built, the code still works the old way; the milestone file says what changes.

## 1. System overview

```
              Learners, teachers, admins (browser on a phone or a computer) · the student app
                     │ HTTPS                       │ presigned PUT/GET, HLS          │ WebRTC
                     ▼                             ▼                                 ▼
        ┌────────────────────────┐        ┌──────────────────────┐        ┌──────────────────────┐
        │ Cloudflare: DNS, TLS,  │        │ Cloudflare R2        │◄───────│ LiveKit (self-hosted) │
        │ CDN, firewall          │        │ files, video (HLS),  │ egress │ live classes,         │
        └──────────┬─────────────┘        │ backups, site images │ (M23b) │ meetings              │
                   ▼                      └──────────▲───────────┘        └──────────┬────────────┘
        ┌────────────────────────┐   presign         │                               │ webhooks
        │ web: Next.js 16.4      │───────────────────┘                               │
        │ N processes, stateless │◄──────────────────────────────────────────────────┘
        │ pages, Server Actions, │◄──── webhooks: GitHub, payment gateway (M21)
        │ route handlers, proxy  │
        └───┬──────────┬─────────┘
            │          │ enqueue                         ┌───────────────────────────────┐
            │          └──────────► Redis (BullMQ) ◄─────│ worker: N processes            │
            │                       cache-tag expiry     │ mail, compute, sync, media     │
            ▼                                            └───┬──────────┬────────┬───────┘
   MongoDB on Atlas    ◄─────────────────────────────────────┘          │        │
   (shared collections, every tenant record carries workspaceId)        │        └─► SMTP relay, Expo push
                                                                        └─► GitHub, OpenAI (suggestions only)
   web ──► code runner (our own, on Cloudflare)               web ──► payment gateway, behind one adapter (M21)
```

One web application and one worker, from one repository, on flat-priced servers in India with Cloudflare in front. Files and video never pass through the web processes. Whatever is heavy or the same for everyone is served by Cloudflare's CDN (§6.5), and from M20c a test in progress is held by one small service at Cloudflare's edge (§12.5). From M20d learners' code is run there too, by a second small service that sleeps when nobody runs code (§12.6). Live media runs on LiveKit; long or wide work runs in the worker.

## 2. Processes and services

| Process | What runs there | Scales by | State |
|---|---|---|---|
| **web** | Next.js 16.4 standalone server (`node .next/standalone/server.js`): pages, Server Actions, route handlers, `proxy.ts` | One process per core, more servers behind the load balancer | None. The session is a sealed cookie; server-side cache entries live in each process's memory and expire together (§6.3) |
| **worker** | `worker/index.ts` under `tsx`: BullMQ processors and schedulers | Processes × per-queue concurrency | None |
| MongoDB 8.0 on Atlas | All application data | Managed, three copies; raised a plan at a time (§15.4, D26); later, sharding on `{ workspaceId, _id }` (§7.8) | Durable |
| Redis 8.6 | BullMQ queues, rate-limit counters, cache-tag expiry (§6.3), video playback sessions (M22) | A primary with a replica; `noeviction`, because queues are not a cache | Durable enough for queues |
| Cloudflare R2 (any S3-compatible store; RustFS locally) | Uploaded files, video, recordings, certificates and invoices, copies of the database (M19b, M26), packed test papers and sealed answer sheets (M20c), the pictures of a workspace's site (M25) | Provider-managed; **no egress charge** | Durable |
| Cloudflare CDN | Scripts, styles, fonts, the live room's background-blur engine and pages that are the same for everyone (M19b, §6.5) | Provider-managed; **traffic is not charged** | A cache: everything in it can be made again |
| Edge service (M20c) | `edge/`: one Cloudflare Worker, a Durable Object for each sitting and each test, one queue (§12.5) | Provider-managed, paid per use | A sitting's answers until they are marked, and 30 days after |
| LiveKit, self-hosted | Live classes and meetings in the browser, a paid extra (D27); egress to recordings and, from M23b, to HLS broadcasts | More nodes; a room lives on one node | Ephemeral |
| Code runner of our own (M20d) | `runner/`: one Cloudflare Worker and containers holding a sandbox and the tools of six languages, asleep when idle (§12.6). Compiles and runs learners' code (`lab` module) | Provider-managed, paid per second of use | None |
| SMTP relay | Outbound e-mail | Provider | — |
| Payment gateway (M21) | Checkout, payment confirmation, refunds | Provider | — |

Nothing else: no microservices, no separate API server, no search cluster. Two things of ours run outside the two processes: the edge service, which holds a test while it is taken and nothing more (ADR-40), and from M20d the code runner, which runs a learner's program and keeps nothing (ADR-42). LiveKit and the payment gateway are systems we integrate with through adapters (§14), not services we write; so is Judge0 until M20d replaces it.

## 3. Repository layout

Paths are exact. A milestone that adds a folder adds it here in the same commit.

```
.
├── AGENTS.md · CLAUDE.md · README.md
├── app/
│   ├── layout.tsx · globals.css · page.tsx · not-found.tsx
│   ├── (auth)/                  signed-out pages: login, forgot-password, reset-password,
│   │                            t/[token] (a test's share link), v/[code] (certificate check);
│   │                            signup and the first workspace, sign-in (a workspace's address)
│   │                            and hop/… (from the main site to an address) (M19)
│   ├── (app)/                   the signed-in shell: one <Suspense> round the page (§6.1)
│   │   ├── home · courses/[offeringId]/… (a course: content, assessments, live, people, …)
│   │   ├── catalog · meetings · notifications · profile · reports · results · tests
│   │   ├── people · settings    who is here and what they may do; the workspace's own settings (M19, M20)
│   │   ├── structure/… · classes   a university's departments, programmes and terms; a term's classes (M24)
│   │   ├── exams/…              the exam section's work: from the marks teachers gave to grade sheets (M24)
│   │   ├── admin/…              the activity log
│   │   └── actions.ts · error.tsx · layout.tsx
│   ├── (attempt)/               a quiz or test being taken, full screen; take/ is the page of one taken at the edge
│   ├── (room)/                  a live class or meeting, full screen; m/[token] for a meeting guest
│   ├── (site-editor)/site/      M25: the editor of a workspace's landing page, full screen; preview/ is its frame
│   ├── (platform)/platform/…    the superadmin console (M19)
│   ├── (public)/…               M21: (site)/ the marketplace and the legal pages; school/[workspace]/ a workspace's
│   │                            own page and its pages that sell, which proxy.ts shows for its address's / and c/…
│   └── api/                     external callers only: health, beacon, files/[...key],
│                                webhooks/{live,github}, auth/github, exports, mobile/v1/…
├── components/                  app components in the inventory (03 §6)
│   └── ui/                      vendored shadcn/ui primitives, added on first use
├── hooks/use-mobile.ts          the sidebar's viewport hook (shadcn)
├── lib/
│   ├── env.ts · db.ts · log.ts · errors.ts · action.ts · audit.ts · queue.ts
│   ├── rate-limit.ts · format.ts · cn.ts · cache-tags.ts
│   ├── tenancy.ts               the workspace in scope (M19, §7.3)
│   ├── auth/                    session · access · password · tokens · otp · sign-in · meeting links
│   ├── schemas/                 Zod only: shared by browser, web and worker; permissions.ts (M19), modules.ts (M20)
│   ├── models/                  one Mongoose model per collection; tenant.ts, the tenant plugin (M19)
│   ├── domain/                  pure functions, each with its *.test.ts beside it
│   ├── data/                    the data access layer (DAL): reads, access checks, shared writes
│   ├── integrations/            one file per external system (§14)
│   └── mobile/                  the student app's token, route builder and shapes
├── worker/
│   ├── index.ts                 starts the processors and registers the schedulers
│   ├── pdf.ts                   what every PDF the worker draws is made of (M21)
│   └── jobs/                    one file per queue: mail, compute, sync, media; test-files, store (M21), classes and exports (M24) beside compute
├── edge/                        a test while it is taken, on Cloudflare: index (the Worker) · sitting · room · wrangler.jsonc,
│                                with a tsconfig of its own (M20c)
├── scripts/                     seed · seed-load · create-admin · create-superadmin · sync-indexes · migrate-m24 · new-question-ids · past-files · s3-setup
│                                · check-bundle · clear-edge · db-copy · db-copy-check (M19b)
├── infra/                       the server as scripts: bootstrap, deploy, Caddy, the services (M19b, infra/README.md)
├── tests/
│   ├── setup.ts · server-only.ts · factories.ts · next-request.ts
│   ├── integration/             DAL, actions and jobs against MongoDB (isolation.test.ts from M19)
│   ├── edge/                    the edge service on Cloudflare's local runtime
│   ├── e2e/                     Playwright journeys
│   └── load/                    k6 scripts
├── proxy.ts                     optimistic sign-in redirect; workspace links and addresses (M19)
├── cache-handler.mjs            server cache entries in memory, tag expiry through Redis (§6.3)
├── compose.yaml                 local MongoDB, Redis, RustFS, Mailpit, LiveKit
└── next.config.ts · vitest.config.ts · playwright.config.ts · eslint.config.mjs · tsconfig.json
```

## 4. Where code goes

### 4.1 By what you are writing

| You are writing… | It goes in… |
|---|---|
| A Zod schema used by a form and its action | `lib/schemas/<area>.ts` |
| A calculation that produces a mark, a percentage, a grade, an attendance status, an attainment level, an engagement score, a completion or an amount of money | `lib/domain/<area>.ts` with `<area>.test.ts` and its hand-worked vectors |
| A read for a page | `lib/data/<area>.ts`, exported; it calls `requireViewer()` and the access check first |
| A write used by only one action | inside that action in `app/**/actions.ts` |
| A write used by an action **and** a job, or by actions of two routes | `lib/data/<area>.ts`, exported |
| A Server Action | `actions.ts` in the closest route segment containing all its callers; one that a shared component calls lives with the route that owns the record |
| Talking to an external system | `lib/integrations/<system>.ts` |
| Background work | `worker/jobs/<queue>.ts`, enqueued through `lib/queue.ts` |
| UI used by one route | inline in that route's `page.tsx` (a local component in the same file is fine) |
| UI used by two or more routes | `components/`, only if it is in the inventory (03 §6) |

### 4.2 What may import what

| Layer | Path | May import | Must not |
|---|---|---|---|
| Schemas | `lib/schemas/` | `zod` | anything else |
| Domain | `lib/domain/` | `lib/schemas` types | I/O, `Date.now()`, `Math.random()`, `process.env` |
| Tenancy | `lib/tenancy.ts` | `node:async_hooks` | anything else |
| Models | `lib/models/` | `mongoose`, `lib/schemas`, `lib/tenancy` | business logic |
| Integrations | `lib/integrations/<name>.ts` | its vendor SDK, `lib/env`, `lib/log` | models, DAL |
| DAL | `lib/data/` | models, domain, integrations, auth, tenancy | redirects other than `notFound()` and `redirect('/login')` |
| Actions | `app/**/actions.ts` | `lib/action`, DAL, models, domain, queue | rendering |
| Routes and UI | `app/**`, `components/**` | DAL, actions, components | models, integrations (but `lib/integrations/payments-browser.ts`, from `components/pay-button.tsx` alone: M21), vendor SDKs |
| Worker | `worker/` | models, domain, integrations, DAL internals, tenancy, `lib/queue`, `lib/auth/tokens`, `lib/auth/address`, `lib/auth/meeting-link` | `app/`, `components/`, `next/*` |
| Edge (M20c) | `edge/` | `lib/schemas`, `lib/domain`, Cloudflare's Workers runtime | everything else of ours; Node-only modules; an answer key |
| Runner (M20d) | `runner/` | `lib/schemas`, `lib/domain`, Cloudflare's Workers runtime | everything else of ours; Node-only modules; an expected output |

## 5. Request flows

### 5.1 A page

1. `proxy.ts`: tells the main site from a workspace's address by the host (§8.5). Without a session cookie on an app path, redirect to `/login?next=…` on the same host. With `?w=<slug>` on an app path of the main site, redirect to the workspace switch (§8.4). It reads only the URL, the host and the cookie's presence, never the database; it is not a security boundary.
2. `app/(app)/layout.tsx` renders the shell. Its one `<Suspense>` round `{children}` is the page's boundary (§6.1).
3. The page awaits `params` and `searchParams`, validates them with Zod and calls DAL functions.
4. Each DAL function calls `requireViewer()` (memoized for the request with React `cache()`), which reads the cookie and then, live, the account, the membership in the active workspace, the workspace and the membership's roles (§8.3). The workspace in scope for every query of the request is that viewer's active workspace (§7.3): on an address, the address's own.
5. The DAL function checks the permission (§9.2) and the record (§9.3), queries with `.lean()` and returns a plain object with string ids.

### 5.2 A change (Server Action)

1. A form posts to an action made with `action({ input, can }, run)` (`lib/action.ts`).
2. The wrapper reads the viewer; checks that the page was rendered for the session's workspace (§8.4); checks the permission; expires the actor's `screens` tag (§6.2); parses the input with Zod; runs `run` inside the viewer's workspace scope (§7.3); turns an `AppError` into an `ActionResult`; logs anything else with an `errorId`.
3. `run` checks the record, writes, writes the audit entry where required (03 §5), enqueues jobs, and expires the tags of any cached read it changed (§6.3).
4. `ActionForm` shows the message, the field errors or the success state.

### 5.3 A file upload

1. The browser calls the `createUpload` action with `{ purpose, fileName, contentType, size, context }`.
2. The action authorizes the purpose for that context, checks the type and size, builds the key `<workspaceId>/<purpose>/<contextId>/<userId>/<uuid>.<ext>` (the workspace prefix from M19) and returns a presigned PUT valid five minutes.
3. The browser PUTs the file straight to R2, then submits its form with the key.
4. The consuming action checks that the key's workspace, purpose, context and user match before storing it.
   A lesson's video, up to 10 GB, goes in parts of 16 MiB instead (M22b): `POST /api/uploads` begins it or goes on with it, gives a link for each part, and joins them once the store itself says that all are there. Its record (`uploads`) says whose it is, and a lesson takes it only by that record.
5. A download goes through `GET /api/files/<key>`: authorize (the key's workspace must be the viewer's; batches of a course share their lessons' files, so a lesson's file opens for whoever may open any lesson that holds it, M23) and answer a 302 to a presigned GET valid ten minutes. File bytes never pass through Next.js. Video playback changes in M22 (§12.2).

### 5.4 The beacon

`navigator.sendBeacon('/api/beacon', json)` from the video player (watched ranges) and the live room (focus time). The handler verifies the session, validates with Zod, applies the rule that stops a learner inflating their own progress, and updates lesson progress and the daily engagement counters with single upserts inside the viewer's workspace. It returns 204 and never blocks a page.

### 5.5 A webhook

`/api/webhooks/<system>` reads the raw body, verifies the signature through the adapter, finds the workspace from the signed reference it was given (a room name, an order id), and inside `withWorkspace` applies a small idempotent write or enqueues a job. It answers 200 quickly; anything over about 200 ms goes to the worker.

### 5.6 A background job

The producer adds `{ workspaceId, … }` with a deterministic `jobId` that contains the workspace id, so a duplicate is a no-op. The worker's wrapper parses the payload with its Zod schema, skips the job if its module is off in that workspace (§10), and runs the processor inside `withWorkspace(workspaceId)` (§11).

### 5.7 The student app

The app calls `/api/mobile/v1/*` with `Authorization: Bearer <token>`. Each route is built with the helpers in `lib/mobile/route.ts`: unseal the token (`lib/mobile/session.ts`), check the Redis deny list, load the viewer exactly as the web does, parse the JSON body with Zod, call the same DAL function or action the web page uses, and answer JSON or `{ code, message, fieldErrors? }`. No logic lives in a mobile route that the web does not also run. From M19 the token carries the workspace like the cookie does (WSP-13), a student signs in with a code or an ID and PIN as on the workspace's address, and the viewer is a learner's there too (§8.5).

### 5.8 A public page (M21)

Course pages, a workspace's page and the marketplace are read without signing in. They show only published listings of active workspaces, read through the DAL functions allowed to cross workspaces (§7.4), and they are cached on the server and safe for the CDN: they hold no personal data. A workspace's pages and its checkout are on its own address; the marketplace is on the main site.

## 6. Rendering and caching

`next.config.ts` sets `cacheComponents: true` and `partialPrefetching: true`. These rules come from M18 (D1, D3) and bind every new screen (01 §9 rule 9).

### 6.1 One boundary, no skeleton on a click

Any read of `cookies()`, `headers()`, `params`, `searchParams`, `connection()` or `prefetch()` must sit under a `<Suspense>` boundary or the build fails. **That boundary is the one in `app/(app)/layout.tsx`, round `{children}`; a page adds none of its own.** React keeps a fallback it has shown for 300 ms (`FALLBACK_THROTTLE_MS`), so a page with its own boundary cannot finish a click in under about 340 ms however fast the server is. The layout's boundary is already showing its content when a click happens, so the click holds the current screen until the next one is ready: 40–89 ms on every journey measured with the database local, against about 346 ms with a skeleton. `PageSkeleton` is seen on a full page load only. A wait is signalled by the link's spinner (`LinkSpinner`) and, past 150 ms, by a bar at the top (`NavProgress`).

- There is no `loading.tsx` under `(app)`: a segment's `loading.tsx` is a boundary that shows on every click into it.
- **A New modal asks the server nothing to open or close** (M18b). Its page renders it from the start, closed, and its button is a `NewLink`, which puts `?new=…` in the browser's history itself; `FormDialog` follows the address. After a save it closes as the page shows what the action's answer brought, and the result is said at the foot of the screen, or at its top while another window is open (`toaster`): no pause, and a create loads one page. Nothing changes the address or asks for another page before that moment, because Next then drops what the action brought back and reads the page again. Nor is the page asked for once more after it (M24): `refresh()` at an address changed in the browser alone is, to Next 16.4, a page that moved, so it asks twice, and a window opened meanwhile may not come. A modal a row opens (its Edit, a panel) shows that row's own values, so the page renders it only while the address names it, at the cost of one request. A window whose choices depend on one made in it asks for just that (M24): the classes and teachers of another batch (`?for=<batch>`, `app/(app)/classes/for-batch.tsx`), how many students each section of a batch has (`countSections`).
- The exceptions keep `<Suspense fallback={<PageSkeleton />}>` in the page because they can take longer than a skeleton lasts: the reports, the audit log, Integrations, and a student's engagement page (which can call the AI).
- `(attempt)`, `(room)`, `(site-editor)`, `(auth)`, `(platform)` and `(public)` have no such layout boundary and keep one boundary per page.
- **A build reads no database.** A page kept for everyone (the policies under `/legal`) reads its records through `'use cache'` functions only after awaiting a route parameter, and its route's sample parameter names nothing; a read with no parameter to wait for waits for the request (`connection()`). CI builds with no database at all.
- **A static shell is one for every host.** Nothing about a workspace may be written into it: a title inside the app carries no product name, and the name and picture at the top of the menu are a hole filled for each request (§8.5).
- Layouts never `await` the session at the top level. Next's development checks would report every page as a navigation that blocks, so `experimental.instantInsights.validationLevel` is `'manual-warning'`.

### 6.2 Live regions and pre-loadable regions

Every async component that a page or layout renders begins with exactly one of two stages:

- **Live:** `await connection()`. It runs only for a real request and no browser keeps it. **Records are always live** (D1): marks, grades, attendance, attempts, grading, results, progress, live classes and rooms, exams, the audit log, reports, orders and earnings (M21). So is every page that shows any of them beside other things.
- **Pre-loadable:** the page wraps the region in `<Preload>` (`await prefetch()` from `next/cache`) and the component begins with `'use cache: private'; cacheLife('screen')`. The route's shared shell stays static, a link that asks loads the region ahead of the click (`IntentLink` turns prefetch on at hover, focus or touch), and the browser may show it again for the `screen` lifetime (60 s, `next.config.ts`). Nothing is stored on any server under this name.

A region may be pre-loadable only if what it shows changes through Server Actions or through other people, and it shows no record. `refresh()` does not replace a region the browser holds, so `action()` expires `cacheTags.screens(viewer.id)` after every action's work: expiring any tag from a Server Action makes the browser drop everything it holds, so the person acting sees the result at once on every page. Nothing kept on a server carries that tag, and the cache handler does not pass it on. Another person's change shows within the `screen` lifetime or on the next load. A region whose data changes without an action (video progress, sent by beacon) stays live.

The session read (`readViewer` in `lib/auth/session.ts`) is `'use cache: private'` with `cacheLife({ stale: 300 })`, following the bundled guide `authentication-with-cache-components.md`. In production Next stores a private result on no server: every request, action and route handler reads the cookie and the account again, so a suspended workspace, a removed membership, a changed role or a raised session version is refused at once (§8.3). Within one request Next reads it once, so it carries the tag `screens` (M24): the page that comes back with an action's answer reads the viewer again, and the menu beside it shows a renamed workspace or a module switched off at once.

### 6.3 Server-side cached reads

A `'use cache'` entry lives in the memory of the web process that made it. Expiring a tag reaches every web process at once through Redis: `cache-handler.mjs` publishes each `updateTag` on a channel every process listens to, and writes it as a key that lives two hours, which a process reads when it reconnects. The worker and route handlers, which cannot call `updateTag`, call `expireTags` (`lib/cache-tags.ts`). Redis holds only those small keys; nothing reads Redis on a request. The finished pages Next keeps itself (a route with `s-maxage`, such as the policies under `/legal`) are checked against Next's own list of expired tags, so the handler records what it hears in that list and keeps none of its own: a changed page is new at the next request, in every process.

Rules for a cached read:

- It is a non-exported inner function. An exported wrapper does the access check first, for every request.
- **It takes the workspace id as its first argument and runs its queries inside `withWorkspace(workspaceId, …)`** (§7.3). It never relies on the request's scope: a cached function may be filled again in the background, outside the request that asked for it.
- It takes ids, never the viewer, and returns plain values.
- Its tags carry the workspace id unless they name a record whose id is already unique on the platform (an offering, a course, a lesson).
- It never holds a record (§6.2) or anything a viewer may see only because of who they are.

| Read (in `lib/data/`) | `cacheLife` | Tags | Expired by |
|---|---|---|---|
| A workspace's settings group (`getSettings`) | `'minutes'` | `settings:<workspaceId>:<key>` | the settings action |
| One of the platform's settings for selling (`getPlatformSetting`, M21), and so the store's gate (`getStoreState`) | `'minutes'` | `platform:<key>` | `savePlatformSetting`, `savePolicy` |
| Programme and curriculum lists for forms | `'minutes'` | `catalog:<workspaceId>` | the catalogue, programme and course-list actions |
| Structure counts, the lists of departments and batches, and what is planned of each programme (`readProgramPlans`, M24) | `'facts'` | `structure:<workspaceId>`, with batches, counts and plans also `catalog:<workspaceId>` | the structure's actions. Terms are read each time: which one is now changes with the day (`lib/data/terms.ts`, M24) |
| A run's modules and lessons (`readLessonTree`) | `'facts'` | `content:<offeringId>` | every lesson and module action; `expireTags` in the media worker when a video is ready or fails |
| The marketplace, one page of it for each search, order and page number (`getMarketplace`, M21) | `'public'` | `store:market` | publishing, unpublishing, a change to a page on sale, `setWorkspaceListings` |
| The workspace at an address and one page of what it sells (`getWorkspaceStore`, M21) | `'public'` | `store:ws:<workspaceId>` | the same; a workspace's new name or logo shows within the profile's minute, with no tag |
| What a search engine may list of an address: its pages on sale, the newest thousand (`getSitemap`, M25) | `'public'` | `store:ws:<workspaceId>` | the same |
| The landing page an address shows, and the chosen pages on sale with their newest good reviews (`getPublishedSite`, `getSiteCards`, M25) | `'public'` | `store:ws:<workspaceId>` | **Publish site** and **Take site offline**; and what expires the workspace's own page: a change of what it sells, of its modules, its suspension |
| The workspace a name of somebody else's is the connected domain of, and whether it is served there (`ownHost`, M25) | `'facts'` | `site-host:<host>` | the domain's look when it connects or disconnects the domain; removing the domain; a change of the workspace's address, or of its modules by the superadmin (`expireOwnHost`). A change of kind keeps the add-on, so it changes nothing here |
| The page that sells one thing: its facts, a course's outline, its teachers and ten reviews (`getCoursePage`, M21) | `'public'` | `listing:<listingId>`, `store:ws:<workspaceId>`, `content:<offeringId>` | the selling actions, a rename or a new cover of the course, `setLessonPreview`, the lesson and module actions |
| A course page's header facts (`readClassroomFacts`) | `'facts'` | `classroom:<offeringId>`, `content:<offeringId>`, `course:<courseId>`, `structure:<workspaceId>` | enrolment changes; content as above; course edits; edits to a term, a batch or its programme |
| The questions a test asked, kept once in `papers` (`paperText` in `lib/data/assessments.ts`, M20b) | `'facts'` | `paper:<paperId>` | nothing: a paper never changes. It holds answer keys, so it is read only by server code that marks or strips it, never given to a page (03 §5.9). It is not a record: the attempts, answers and marks beside it are read live |
| Which paper holds a test's own questions now (`ownPaperIdIn`, M20b) | `'facts'` | none | nothing: the moment the test last changed is part of the key |
| Public listings and the marketplace (M21) | set in M21 | set in M21 | listing, price, review and workspace-status changes |

The `'facts'` lifetime refreshes an entry in the background after five minutes and drops it after an hour, so a missed expiry cannot outlive that. Workspace status, modules, memberships and roles are access checks and are never cached (§8.3).

### 6.4 Errors

An unknown record, or one the viewer may not see, is `notFound()`: existence is never revealed. No session is `redirect('/login')`. A missing permission on a page is `redirect('/home')`; in an action it is `FORBIDDEN`. The experimental `forbidden()` and `unauthorized()` are not used.

### 6.5 What the CDN may hold (M19b, D29)

Since D32 (27 Dec 2026) the app's pages go straight to the server and nothing of the app is behind the CDN; what follows is what the app sends, and what a CDN in front of it may keep.

Cloudflare's CDN does not charge for traffic, so whatever it serves costs nothing and never loads a server. One cache rule makes every response eligible and lets the origin's `Cache-Control` decide; a response without one is not kept (Edge TTL "bypass cache if not" present). Next sends `s-maxage` for a static page and `private, no-cache, no-store` for anything rendered for a request (the bundled `cdn-caching.md`), and Cloudflare never caches a response that sets a cookie.

| Served from the CDN | How it gets there | Cleared |
|---|---|---|
| Scripts, styles, fonts, page icons and artwork (`/_next/static`) | Named by their content; one host for every address (`NEXT_PUBLIC_ASSET_URL`) | Never: a new build has new names |
| The live room's background-blur engine and the whiteboard's fonts (`public/`) | `Cache-Control` and `Cache-Tag: deploy` from `next.config.ts` | By the deploy (`npm run edge:clear`) |
| Pages that are the same for everyone: the store, a course's page, a workspace's page (M21); a workspace's site (M25) | Rendered with no read of a cookie or a header, from reads that are kept (§6.3). M21's two, a workspace's own page and a page that sells, are put together for each visit, and `proxy.ts` sends them `s-maxage=60` when the visitor is signed out: having Next keep the finished page cost about five times as much once there were more of them than its memory holds (M21 T21, `docs/PROGRESS.md`) | By the deploy; by tag when their data changes (M21) |
| A test's paper, locked (M20c) | Packed once into R2, named by its contents | Never: a changed paper has a new name |
| The page a test at the edge is taken on, `/take` (M20c) | One static page for everyone; the test is named after the `#`. `Cache-Tag: deploy` from `next.config.ts` | By the deploy |
| A school's tab icon (M20c) | `/api/address/icon` sends on to it, with `max-age` of a day | After a day |

Rules:

- **A page put together for each visit sends its tags by who reads** (M25): for a reader of links that runs no script Next waits for them and puts them in the head; a browser gets them after the page. So the same address has two answers, and a CDN in front must keep them apart, or keep neither: it may hold these pages only once its key tells such a reader from a browser.
- **Never a record, and nothing about one person** (D1, §6.2): marks, attendance, attempts, orders, a name, a session. Such a page reads a cookie, so Next marks it private, and no rule of ours may override the origin's header. A browser test walks every signed-in route and fails on one that may be cached (EDG-04).
- A static page writes nothing of a workspace or a person into itself (§6.1). What it needs from the request it reads in the browser or in its action.
- **A route's frame loaded ahead of a click is the one piece of page data Next marks cacheable** (`s-maxage`, on routes without an id in their path). It must stay the same for everyone: `tests/e2e/edge.spec.ts` walks every page as two different people and fails if a frame differs, or if anything else is not private. Frames of routes with an id come with no `Cache-Control`, and the edge keeps nothing without one. Every frame carries `Cache-Tag: deploy` (`next.config.ts`), as `/take` does: it names its build's scripts, so a deploy clears it.
- Video pieces and files do not pass here: they come from R2's own address by presigned links (D33), which from Indian lines is nearer than our domain at Cloudflare.
- Next cannot clear a CDN. `lib/integrations/cdn.ts` does, and only it.
- The cache key keeps the query string: Next tells a page from its data by `_rsc`.
- What is shared inside a signed-in page (a course's outline, a lesson's text) stays in the server's memory (§6.3), not on the CDN: the page around it is one person's.

## 7. Tenancy

Built in M19 (WSP-07, WSP-08). Research: `research/2026-12-notes/multi-tenant-architecture-and-roles.md` §1–§2, §7.

### 7.1 The model

**Shared collections, one tenant key, one enforcement point.** Every tenant-owned document carries `workspaceId`. One Mongoose plugin adds and enforces it; developers write queries as if there were one workspace ("limit developer awareness of multi-tenant concepts", AWS SaaS Lens). This is the case MongoDB's own guidance gives for "an indefinitely growing number of tenants"; one database per workspace would pass the roughly 10,000-collection mark at about 263 workspaces (38 collections each).

### 7.2 Platform-wide and tenant-owned collections

| Platform-wide (no `workspaceId` filter) | Why |
|---|---|
| `users` (accounts) | One account per e-mail across the platform (WSP-08). An account with no e-mail (a student with an ID and a PIN) is reached only through the membership of the workspace that made it |
| `workspaces` | The tenants themselves |
| `otps` | Codes sent before anyone is signed in; each is bound to what it was asked for (a link, a workspace, a browser, the account whose e-mail changes) |
| `devices` | The student app's push tokens belong to the person |
| `auditlogs` | An entry names the workspace it happened in, or none for the account's own events (a password set, a GitHub account linked); the activity log reads only its workspace's entries (`lib/data/audit.ts`) |
| `invoices`, `documentCounters` (M21) | The platform is the seller (D12): an invoice and a credit note are its documents, numbered in one series a kind and financial year across the platform. An invoice names the order's workspace; it is read only for its buyer and by the console |
| `complaints` (M21) | A complaint or a report is made to the platform, by anyone, signed in or not, and worked by the superadmin; it names a workspace when the order or the page tells it |
| `platformSettings` (M21) | The seller's details, the tax, the rules, the fees, the policies and, since M25, the price of the own-domain add-on are the platform's own; `settings` belongs to a workspace |

Everything else is tenant-owned, including `memberships` and `roles` (M19), settings, and M21's `listings`, `orders`, `coupons`, `earnings`, `payouts`, `payoutAccounts` and `reviews`, M22's `videoPackages`, M22b's `uploads`, M23's `runinvites` and M25's `sitedomains` and `sites`; the marketplace reads published listings across workspaces through the allow-listed DAL (§7.4).

A platform-wide collection is read only through DAL functions that filter by the account or by public status. The superadmin console reads them freely.

### 7.3 The workspace in scope

`lib/tenancy.ts` holds the scope in an `AsyncLocalStorage`: `{ workspaceId, userId?, entryId? }`, where `entryId` marks a superadmin's visit (§9.5). The store, the request's resolver and the tests' fallback are kept once per process (on `globalThis`): Next bundles the module once per layer (pages, route handlers, cached functions), while the models that read it are registered once.

| Where code runs | Where its workspace comes from |
|---|---|
| A Server Action | `action()` runs `run` inside the viewer's workspace |
| A page or a route handler with a viewer | the viewer's active workspace, resolved once per request through `getViewer()` |
| A cached read | `withWorkspace(workspaceId, fn)`, from its argument (§6.3) |
| A worker job | `withWorkspace(payload.workspaceId, fn)`, in the job wrapper (§11) |
| A webhook | the workspace named by its signed reference, then `withWorkspace` (§5.5) |
| A script | `withWorkspace(id, fn)` (`scripts/seed.ts` writes its demo workspace this way) |
| A test | the workspace `tests/setup.ts` makes and sets as the fallback (`setFallbackWorkspace`, used nowhere else) |

On a workspace's address the active workspace is the address's. On the main site it is the one the session names (`ws`, §8.4), set at sign-in to the workspace they used last among those where they are more than a student.

With no workspace in scope, a query on a tenant-owned collection **throws**. Nothing falls back to "all workspaces".

### 7.4 The one escape

`acrossWorkspaces(fn)` runs `fn` with tenant filtering off. It is allowed only in:

- the superadmin console (`app/(platform)/**` and its DAL), where every entry into a workspace is written to that workspace's audit log;
- "My learning" (`lib/data/learning.ts`), the notification list (`lib/data/notifications.ts`), the workspace switcher (`lib/data/workspaces.ts`) and a learner's purchases (`lib/data/purchases.ts`, M21), which read the signed-in person's own memberships, enrolments, notices and orders in every workspace, always filtered by their account id;
- the marketplace and public pages (M21), which read only published listings of active workspaces;
- the session, which finds the signed-in person's own memberships to know their workspace (`lib/auth/session.ts`), and accepting an invitation, which writes the name the person chose on their own memberships, as changing their e-mail writes that (`lib/auth/sign-in.ts`);
- the platform's daily summary (`lib/data/activity.ts`), which adds up every workspace's day, and the superadmin console's reads (`lib/data/platform.ts`; of selling, `lib/data/platform-store.ts`, M21);
- the mail service's webhook, which marks an address that came back, or was called spam, wherever it is a member (`lib/data/bounces.ts`, M26);
- moving a student to another e-mail, which counts the account's memberships, and no more, to know whether the account itself may change (`lib/auth/move.ts`);
- the job that brings in tests taken at the edge (`worker/jobs/ingest-sittings.ts`, M20c): one queue holds every workspace's hand-ins, so it asks whether any test awaits some, and writes each in the workspace it names;
- the payment gateway's webhook, which finds an order's workspace by the gateway's own id for it (`findOrderByGateway` in `lib/data/orders.ts`, M21), the store's sweep, which reads the ids of the workspaces that have an order waiting, and no more (`worker/jobs/store.ts`), the reminders' check, which reads the ids of the classes and tests that are due and of their workspaces (`worker/jobs/reminders.ts`, M23), and a run of payouts, which reads the ids of the workspaces with a line due, then, for the bank's file, the run's payouts (`lib/data/payouts.ts`);
- a request on a workspace's own domain, and our server's question before it fetches a certificate for one, which find the workspace by the host alone (`ownHost` and `domainKnown` in `lib/auth/host.ts`, M25): a domain's record is its workspace's own, and a connected host is one workspace's on the whole platform;
- a webhook that must find a record's workspace by an id the vendor gave, and a public link that must find its workspace by its token (a test's share link `t/[token]`, a course's join link `j/[token]` (M20, `lib/data/join.ts`), a meeting guest's link `m/[token]`, a certificate check `v/[code]`), each reading only that workspace id.

Tokens and codes that are looked up before the workspace is known stay unique on the whole platform: they are random, and their unique index does not lead with `workspaceId`. So are an order's number and the gateway's id for it (M21: a person types the number, and the webhook knows only the gateway's id) and a course certificate's code. `GLOBAL_UNIQUE` in `lib/models/tenant.ts` lists them all.

The other sweeps need no escape: they read the platform-wide list of active workspaces (§11).

`lib/tenancy.test.ts` lists the files that call `acrossWorkspaces` and fails when a new one appears without being added there and here.

### 7.5 The plugin

`lib/models/tenant.ts` exports `tenantScoped`, applied in each tenant-owned model file. It:

1. checks that the schema declares `workspaceId: workspaceKey` (required, immutable), which each model writes first so its type knows the field;
2. leaves the indexes to each model: a unique index starts with `workspaceId`, or with a reference to a record whose id is unique on the platform, or is listed in `GLOBAL_UNIQUE`; workspace-wide lists lead with `workspaceId` (`lib/models/tenant.test.ts` checks every model);
3. adds `{ workspaceId }` to the filter of every query operation the installed Mongoose 9.11 fires query middleware for: `countDocuments`, `deleteMany`, `deleteOne`, `distinct`, `find`, `findOne`, `findOneAndDelete`, `findOneAndReplace`, `findOneAndUpdate`, `replaceOne`, `updateMany`, `updateOne` (`findById` and `exists` go through `findOne`);
4. prepends `{ $match: { workspaceId } }` to every `aggregate`; where the first stage searches by words (`$text`), which MongoDB takes in the first stage alone, the workspace goes into that stage;
5. stamps `workspaceId` on `insertMany` documents and on every insert in `bulkWrite`, and adds it to every filter in `bulkWrite`;
6. stamps it on a new document at `validate`, and refuses to save or delete (`doc.deleteOne()`) a document whose `workspaceId` differs from the scope;
7. refuses `estimatedDocumentCount` inside a workspace, because it takes no filter.

Fixed by hand, because the hooks cannot see them: the `estimatedDocumentCount` calls on tenant-owned collections (they became `countDocuments`), and every `$lookup` stage (`lib/data/{learning,offerings,people}.ts`), which matches `workspaceId` itself. `withWorkspace` awaits its work inside the scope, so a query returned unexecuted still runs there; the scope survives `connection.transaction` callbacks because they run in the same async context. Tested by `tests/integration/tenancy.test.ts`.

### 7.6 What leaves a request carries the workspace

- **Storage keys** begin with the workspace id; the file route refuses a key of another workspace.
- **Cache keys and tags**: §6.3.
- **Queue payloads** carry `workspaceId`: `lib/queue.ts` stamps it on every job added inside a workspace.
- **The six nightly and hourly sweeps** enqueue one job per active workspace with the module on (§11).
- **Rate-limit keys** name the account and, where the limit protects other customers, the workspace (M26).
- **External references** (LiveKit room names, payment orders, GitHub installations) name the workspace or are mapped to it.

### 7.7 Proof

`tests/integration/isolation.test.ts` (M19 T10) makes two workspaces with the same codes, names and e-mails, calls every DAL function as a member of one, and fails if a single record of the other appears; it also checks that a query with no workspace in scope throws. A test fails when a DAL function has no isolation case. M26 runs the suite against the real servers (LCH-01). `tests/integration/isolation-routes.test.ts` (M26 P5) asks the same of every handler under `app/api`, as a student of both workspaces who is signed in at one and names their own records of the other.

### 7.8 Later, not built

- **A large customer's own database.** Azure and MongoDB both describe a mostly shared deployment with dedicated databases for a few tenants, which needs a workspace-to-deployment map. When a university needs it, `db()` takes the workspace's deployment; until then every workspace is in the shared database (01 §10.2).
- **Sharding** on `{ workspaceId: 1, _id: 1 }`, unhashed, so zones can route by workspace (MongoDB zone-sharding manual).

## 8. Identity and session

Built in M19 (WSP-01–WSP-04, WSP-13).

### 8.1 Account, membership, role

| Collection | Holds | Scope |
|---|---|---|
| `users` (account) | name, e-mail (unique on the platform; none for a student who signs in with an ID), password hash (people who teach), session version, status, optional phone (M21 asks for it at checkout; M22 watermarks with it), platform roles (a list; `superadmin` is the only one), GitHub link, last sign-in | platform-wide |
| `memberships` | account × workspace: role ids, scope (schools, departments or batches), status, an optional last day, the ID and the hash of the PIN of a student who signs in with them, and the workspace's details about the person: roll number, employee id, programme, batch and section, department, APAAR id (M24) (each only when its module is on), groups (M20); a candidate's membership marks them as let in by a test link | tenant-owned; one per account and workspace |
| `groups` (M20) | a named list of the workspace's students, to write to and give tests to; it gives no permission and no access to a course; its people carry it in `memberships.groupIds` (at most 20 each) | tenant-owned; at most 200 a workspace, names unique whatever their case |
| `roles` | name, one line saying who it is for, permissions, whether it is a preset | tenant-owned |
| `workspaces` | name, slug, kind, modules, status, who may join, owner, created by; M20: the brand (logo, colour, e-mail and WhatsApp for questions) and the address before the last change, which leads to the new one for 90 days and is nobody else's meanwhile | platform-wide |
| `activityDays` (M19 T9) | how many people learned in a workspace on a day; today's row also its members and kind. Written by the worker from the engagement rows, so a year's chart reads 365 rows | per workspace |
| `platformDays` (M19 T9) | the same, added up for the platform, by day | platform-wide |

### 8.2 Signing in and signing up

On the **main site**, for people who teach and run things, with a password. Students sign in on their workspace's address (§8.5).

- **Sign-up** (WSP-01): name, e-mail and password; a six-digit code is e-mailed (`lib/auth/otp.ts`: HMAC-checked, ten minutes, five tries); the account becomes active when the code is typed. Then one field, the workspace's name (WSP-02).
- **Sign-in:** e-mail and password, argon2id through `@node-rs/argon2`, rate-limited per e-mail address and per IP (`lib/auth/sign-in.ts`: 5 a quarter-hour per e-mail, 30 per IP). On a browser not seen before, an Owner, an Admin, the superadmin and anyone with `store.payouts` also type an e-mailed code (WSP-19): the browser then keeps a sealed cookie naming the account and its session version, so a changed password asks again.
- **Invitations and resets** carry no token collection: a token is `sealData({ uid, sv, purpose }, { ttl })` (reset 30 minutes, invitation 7 days), accepted only while the account's `sessionVersion` equals `sv`; setting a password raises `sessionVersion`, so each token works once.

### 8.3 The session and the viewer

- **Cookie** `lms_session` (`__Host-lms_session` on https, so no other host can set it), sealed with iron-session v9, `httpOnly`, `sameSite=lax`, host-only. On the main site it lives twelve hours and holds `{ uid, sv, ws }`: the account, its session version, and the active workspace. A superadmin inside a workspace also carries the entry's id (§9.5). On a workspace's address it also holds the host it was made for and lives 30 days (§8.5).
- **Every request** reads, live and in parallel, the account, the membership in `ws`, the workspace, and the membership's roles. The session is valid only if the account is active with the same `sessionVersion`, the workspace is active, and the membership is active and its last day has not passed (a superadmin's entry stands in for the membership). Raising `sessionVersion` signs the person out everywhere, on every address.
- **The viewer** is `{ id, name, email, learner, staffId, platformRoles, workspace: { id, slug, name, kind, modules } | null, membership: { id, candidate, scope, roleNames, presets } | null, permissions, entryId? }`, and `can(viewer, permission, where?)` answers from it (§9.2). `learner` and `staffId` are §8.5's.
- **With no workspace yet** (a new account) the person sees only the step that creates one, "My learning" and their profile. Someone who is only a student sees "My learning" on the main site, which takes them to their school.

### 8.4 Choosing the workspace on the main site

- **The switcher** in the menu lists the person's workspaces, except those where they are only a student or a candidate (01 §7.6). Choosing one sets `ws`.
- **A link names its workspace** with `?w=<slug>` (WSP-03). `proxy.ts` sends such a request to the switch route, which checks the membership, sets `ws` and redirects to the same path without `w`. A link to a workspace the person does not belong to shows "You are not a member of this workspace"; one to a workspace where they are only a student goes on to its address.
- **A tab that is out of date.** The workspace is in the session, so a second tab can be left showing the workspace the person has just left. Two guards: (1) the switch announces itself on a `BroadcastChannel`, and every other open tab of a different workspace shows a banner offering to go to the new workspace or switch back; (2) `ActionForm` sends the workspace its page was rendered for, and `action()` refuses a form from another workspace with "This page belongs to another workspace. Reload it to continue." An action on a record is safe either way: the record is not found in the other workspace.
- **An address** names its workspace itself, so nothing of this section applies there.

Why the session and not a path prefix such as `/w/<slug>/…`: §17, ADR-28.

### 8.5 The students' door

Built in M19 T7b (LRN-01–LRN-08; 01 §6.5). Every workspace has an address of its own, `<slug>.<SITE_DOMAIN>`; `SITE_DOMAIN` is the main site's host unless the environment names another domain. The account is the same one; what is separate is the session.

- **Which host.** `publicHost(headers)` is the first `x-forwarded-host`, else `host`, the order Next uses to check a Server Action's origin, so the workspace and that check always read the same host. `classifyHost` (pure, `lib/domain/hosts.ts`) answers the main site, an address with its slug, or nothing ("This address is not in use"). The proxy in front must overwrite `X-Forwarded-Host` (03 §8.5). The workspace is then one indexed read by slug, in place of the read by id.
- **The session** holds `h`, the host it was made for, and is refused on any other. It lives 30 days from the last change made in it, renewed at most once a day by an action. On a shared computer it ends with the browser, after three hours without an action, and when a test is handed in.
- **A learner's session has no power.** `viewer.learner` is true, `viewer.permissions` is empty, and `viewer.staffId`, the id every query and check looks for among teachers, assistants, owners, hosts and coordinators, is one that belongs to nobody. So a teacher who signs in at their own address is refused what a student is refused, by the same code. A test fails when a file compares those lists with `viewer.id`. The student app's token gives the same viewer.
- **Signing in** (`/login` there, shown by `(auth)/sign-in`): an e-mail and a six-digit code, or an ID and a PIN (`memberships.loginId`, `pinHash`). The page answers "We sent a code" to every address, known or not; only a right code says more. A name is asked once, with the code, from someone new. An account with a password is let in the same way, because the session it gets has no power.
- **Who may join:** `workspaces.joining`, `anyone` or `added`. With `anyone`, someone new becomes a member with the Student role; with `added`, "You have not been added to … yet." Two pages let someone new in under either setting, as a student with nothing yet: a course's open join link (M20) and a page on sale, `/c/<slug>` or its checkout (M21, `opensSalePage`): buying is how one joins.
- **From the main site** (LRN-06) a student is carried over by a hop, with no second code: the address sets a random state in a cookie and sends them to the main site, which checks their session and membership and answers with a sealed token, bound to the workspace and to the state, which only the host that began the hop holds, good for 60 seconds and one use. Someone who is not a member is carried over only to a page on sale, and becomes a student there as the address lets them in (M21, J3); someone paused or taken out there is not. The way back ("Open your teaching desk") is a plain link: the main site asks for its own password.
- **Links.** `workspaceUrl(place, path)` builds every link a student gets: on the workspace's own domain while one is connected (`workspaces.domain`), else on its address. A link that must stay on the host of the request itself is `hereUrl`. Links for staff stay on the main site with `?w=`.
- **What shows** is the workspace: its name and building (its logo from M20) at the top of the menu, in the browser tab and its icon, and on the sign-in page; "Powered by Aaksharkul" at the foot, unless the workspace has the own-domain add-on (M25, SIT-06). No switcher, no "Create a workspace", no other workspace.
- **Own domains** (M25, SIT-03) are a second way to the same thing. `classifyHost` answers "own" for a name of somebody else's, and `requestHost` turns it into the address of the workspace whose connected domain it is (`ownHost`), so every page, the session, the sign-in and the hop work there unchanged, each bound to that host. `proxy.ts` treats such a name as an address and still reads no database. The address's public pages, its sign-in and the start of a hop lead to the domain; someone already signed in at the address stays there until they sign in again. With the add-on off the domain is served no longer and leads to the address, and no link of the workspace names it: `workspaces.domain` is set only while a domain is connected and the add-on is on, and is written with the domain's record or the workspace's modules in one transaction. Our server fetches a certificate for a domain only from the moment its record at the domain's provider was seen right (`/api/address/known`, which answers the server on its own machine and nobody who asks by a name). The looks that connect a domain run one at a time, and each writes only where the domain still stands as the look read it (M25 §8.5).

## 9. Authorization

Built in M19 (WSP-05, WSP-06). Research: `multi-tenant-architecture-and-roles.md` §3, `product-and-usability-evidence.md` §7.

### 9.1 Two checks, always both

1. **Permission:** what the person's roles allow in this workspace.
2. **Record:** whether this course, assessment, submission or file is theirs to see or change (`lib/auth/access.ts`). People are looked for among a record's teachers, helpers, owners and hosts by `viewer.staffId`, never `viewer.id` (§8.5).

Every Server Action, route handler and DAL function makes both. Hiding a button is not authorization.

### 9.2 Permissions and roles

- Permissions are fixed in code, in `lib/schemas/permissions.ts`, grouped by module, each with the words shown on screen (01 §7.2).
- A role is a named set of permissions belonging to a workspace. Each workspace starts with the presets of its kind (01 §7.3); presets cannot be changed. A custom role is a copy of a preset with a checklist; at most 20 per workspace.
- **Grants only add.** A person's permissions are the union of their roles' permissions, limited to the modules the workspace has on (§10). There are no deny rules.
- **Nobody gives more than they hold** (WSP-14). A role is given, changed or taken away, and a person suspended, removed or given a new PIN, only by someone whose own roles include every permission involved, over at least the same scope. Permissions are compared before the filter by module, so turning a module on later never gives anyone more than was meant. Nobody changes their own roles. `store.payouts` is therefore the Owner's alone to give.
- Checks: `can(viewer, 'courses.manage')` in code; `action({ input, can: 'courses.manage' }, run)` for actions; `requireViewer('members.view')` for pages and DAL reads. The gate is required and is a permission, `'member'` (any member of the active workspace, candidates included; the record check decides) or `'account'` (signed in, with or without a workspace). A missing permission is FORBIDDEN for an action and a redirect to `/home` for a page; a member refused by the record check gets 404. The superadmin console uses `platformAction` and `requirePlatform()` (M19 T9).

### 9.3 Inside a course: record-based

What someone may do inside one course comes from the course, not from a role (01 §7.2): its teachers (`facultyIds`) teach it, its assistants (`assistantIds`) help in it, its enrolled students learn in it. `offeringAccess(viewer, offeringId)` answers `teach`, `manage`, `assist`, `oversee` or `learn`, or calls `notFound()`: `manage` is `courses.manage` within the viewer's scope and may do what the course's teacher may (`leads`); `oversee` is `courses.view` within the scope and reads only. Student-owned records (submissions, progress, attempts) are always filtered by the student's id when access is `learn`. Answer keys and hidden test cases never reach the browser.

### 9.4 Scope

A membership may name schools or departments (University) or batches (Institute); naming none is the whole workspace. A permission held through a scoped membership applies only to records inside its scope: `can(viewer, 'courses.manage', { departmentId })`, or for a course run `canAtRun(viewer, permission, run)`; lists use `scopeFilter(viewer, permission)` (a filter on runs: those of the scope's departments and those it names) and `scopeDepartments`. A batch in a scope is a run of a course, never a university's intake (M23). A record that belongs to no department, such as a catalogue course, is reached only by an unscoped membership, and so is what belongs to the whole workspace: making a course or a batch, adding people, groups (`requireWhole`). Of the people, a scoped membership reaches the active students, teachers and assistants of its batches and the members of its departments (`peopleInScope`). A Dean is a membership with the Dean preset scoped to a school; a head of department is the Head of department preset scoped to a department (01 §7.4).

### 9.5 The superadmin

A platform role on the owner's account, outside every workspace (D6); platform roles are a list, so others can be added (WSP-18). At `/platform` the superadmin lists, creates, suspends and restores workspaces and sets their kind and modules (WSP-09). Suspending says what happens to the students who paid (M21, STO-17): they keep what they have, and then the workspace's address stays open to them alone (`openWorkspaceAt`, `lib/auth/host.ts`: nobody new joins, nothing is sold, staff cannot work), or they are refunded and the address closes. To act inside a workspace they **enter** it with a reason (WSP-10): an entry record is written to that workspace's audit log, the session carries the entry for at most an hour, a banner shows on every page, and every audit row written meanwhile names the superadmin as the actor. The superadmin acts as themselves with the Owner's permissions; they never sign in as another person, so nothing they do appears to come from someone else.

## 10. Modules

Built in M20 (SMP-01). Research: `multi-tenant-architecture-and-roles.md` §5.

- A module is a group of features a workspace has or does not have (01 §6.3). The workspace stores its module keys; a kind is only the starting set (01 §6.2).
- `lib/schemas/modules.ts` is the registry: `MODULE_PARTS` gives each module its menu items, course tabs, settings groups and worker jobs (names from `JOB_NAMES`, `lib/schemas/jobs.ts`, from which the queues' name types come); each permission names its module in `lib/schemas/permissions.ts`. The rules are pure, in `lib/domain/modules.ts` (`effectiveModules`, `moduleOn`, `hrefOn`, `tabOn`, `settingsOn`, `jobRuns`, `permissionOn`); the gates read the viewer, in `lib/auth/modules.ts` (`requireModule`, `requireAnyModule`, `hasModule`). Live classes are in no kind's starting set (D27).
- `requireModule(key)` guards the DAL: a function of a module that is off behaves as if the record did not exist. The same key filters the menu (`components/app-nav.tsx`), the course tabs, form fields, settings, the permissions offered when writing a role, and the worker's jobs.
- **Where the gates are** (M20 T4):
  - The shared access checks of `lib/auth/access.ts` ask first: a course run needs `courses` (`offeringAccess`), a live room `live` (`roomAccess`), a course's quiz or assignment `assessments` and a test on its own `tests` (`assessmentAccess`), a course's question bank `assessments` (`bankAccess`). Every function and page that reaches a record through them follows.
  - The data functions of a course tab or a module's own pages call `requireModule` after the viewer check (a signed-out visitor still goes to sign-in). A list Home reads (live classes today, things to grade, engagement, the plans to publish) answers empty instead, so Home never fails for a module the workspace lacks.
  - Each page of a module calls `requireModule` first in its async part; pages that only render a shared component (an assessment, a test, an attempt, a bank) leave it to the record's own check.
  - An action names its modules: `action({ input, can, module })`. When any of them is off it answers `NOT_FOUND`, "This is not available in this workspace.", before its permission and its input are read. An action that asks AI names `ai` too.
  - A form shows a module's fields only where the module is on (M20 §6.5), told by the data function that feeds it (`getBuilder().has`, `getBank().has`). An action refuses one that is posted anyway at its field (`requireOption`, `VALIDATION`), and keeps what a record already holds in it.
  - A permission of a module that is off is never held (`permissionOn`), so functions guarded only by such a permission need no further gate.
  - What is reached without a viewer reads the workspace's modules itself (`modulesOf`, `lib/data/workspaces.ts`): a test's share link needs `tests`, a meeting's personal link `live`.
  - Jobs: `runInWorkspace` (`worker/gate.ts`) runs a job in its workspace only when `jobRuns` says so; otherwise it logs `job.skipped` and completes without running or retrying. Jobs `core` lists (mail, moving records, deleting snapshots on time) run whatever the modules and cost no read. A sweep visits only the workspaces that store one of the job's modules (`forEachWorkspace(job, …)`, `lib/queue.ts`).
- **Only the superadmin changes modules** (D5), with one exception: the Owner turns `courses` and `tests` on or off (D20). `assessments`, `batches`, `structure`, `evaluation`, `outcomes`, `projects` and `engagement` have no effect while `courses` is off (01 §6.3). Turning a module off hides it and keeps its data; turning it on again shows the data as it was. `courses` is not turned off while students have access to a course, nor `tests` while a test is open or a student's paid access to a test or a series runs.
- Entitlements (modules), permissions (roles) and release flags are three different things and are never mixed.

## 11. Background jobs

| Queue | Jobs | Concurrency per process | Producers |
|---|---|---|---|
| `mail` | `send`, `fanout`, `push`, `pushSend` | 10 | sign-in and sign-up codes, invitations, notices, announcements (M20), receipts (M21) |
| `compute` | `finalizeLiveSession`, `liveSweep`, `liveControl`, `assessmentSweep`, `proctorRetention`, `gradeCode`, `testStats`, `moveRecords`, `makeTestFile`, `draftQuestions`, `internalMarks`, `internalMarksNightly`, `lockOffering`, `gradeSheets`, `attainment`, `engagementSnapshot`, `engagementNightly`, `activityDay` (a sweep, every 30 minutes), `platformDay` (at :10 and :40), `remark`, `seriesSummary` (M20b), `packageSweep`, `expireTags` (M22), `uploadSweep` (M22b), `releaseFiles`, `runInvite`, `reminderCheck`, `reminderDigest` (M23), `packPaper`, `takenOut`, `ingestSittings` (M20c), `storeFulfil`, `storeSweep`, `storeInvoice`, `storeRefund`, `storePayouts` (M21; the platform's own, in no workspace), `courseCertificate` (M21; only where the workspace has `store`), `termClasses`, `seatStudents`, `makeExport` (M24) | 4 | actions, schedulers, webhooks |
| `sync` | `githubProject`, `githubNightly`; `checkDomain`, `siteNightly` (M25) | 2, and at most one new job a second | actions, scheduler |
| `media` | `packageLesson`, `deletePackage` (M22) | 1, CPU-bound; a machine other than the site's serves it (`WORKER_QUEUES`), and more machines serve it faster | lesson upload, `packageSweep` |

Schedulers, registered by `worker/index.ts` with `upsertJobScheduler` in `Asia/Kolkata`, by a worker that serves their queue:

| Scheduler | Pattern | What it does (from M19, once per active workspace with the module on) | Module |
|---|---|---|---|
| `liveSweep` | `5 * * * *` | ends live sessions still open 30 minutes after their end and finalizes ended ones | `live` |
| `assessmentSweep` | `0 * * * *` | 24-hour reminders, submits expired attempts, publishes results whose rule says so | `assessments` |
| `proctorRetention` | `30 3 * * *` | deletes a test's files once their time is over: camera pictures, locked papers, answer files and sealed sheets (`pastFiles`, 03 §5.10) | `core`, so they are still deleted on time after Proctoring is turned off |
| `internalMarksNightly` | `0 2 * * *` | recomputes internal marks as a safety net | `evaluation` |
| `engagementNightly` | `30 2 * * *` | snapshots engagement for every active run | `engagement` |
| `githubNightly` | `30 1 * * *` | syncs every active GitHub project | `projects` |
| `siteNightly` (M25) | `20 4 * * *` | looks again at every connected own domain; tells an Owner 14 days and 1 day before the add-on's last paid day | `site` |
| `packageSweep` (M22) | `20 * * * *` | queues the videos that wait with no job to make them, and those to make again after 720p is turned on, behind new uploads | `courses` |
| `uploadSweep` (M22b) | `0 4 * * *` | videos that were sent and that no lesson took: what is not whole after a week goes with its record; a whole one goes after two days, by `releaseFiles`, which asks the lessons too. Also the files taken out more than 7 days ago, with their records (M24) | `core`: storage is paid for whatever the modules, so `releaseFiles` and `deletePackage` run too |
| `storeSweep` (M21) | `*/15 * * * *` | the orders a payment's confirmation never reached: asks the gateway about one that waits (at a quarter hour, 1, 6, 24 and 48 hours, and once more before giving it up at 72), and gives one that was paid and not given; a sale given over an hour ago that still has no invoice is queued for one, and a refund the gateway has not confirmed in an hour is asked about, or sent again if it never was. Its own run reads only the ids of the workspaces that have such an order, and queues a job for each | `core`: a learner who paid is given what they bought whatever the workspace sells by then |
| `reminderCheck` (M23) | `*/5 * * * *` | the notices of classes that start within 15 minutes and of tests that opened. Its own run reads only the ids of what is due, and queues a job for each workspace that has some | `live`, `assessments`, `tests` |
| `reminderDigest` (M23) | `0 7 * * *` | one e-mail for each run with a class or a test that day; found as the check's | `live`, `assessments`, `tests` |
| `ingestSittings` (M20c) | every 5 s, only where the edge service is set up | brings in the tests handed in at the edge; one run for all workspaces, which asks Cloudflare's queue only while a packed test has opened and is not settled | `core` |

Rules:

- Every payload has a Zod schema in `lib/schemas/jobs.ts`; the processor parses it first. A job added inside a workspace also carries `workspaceId`, stamped by `lib/queue.ts`, and each worker runs it there (`inJobWorkspace`).
- Every job is idempotent and has a deterministic `jobId`, built from record ids (unique on the platform) and joined with `-`, which BullMQ allows where `:` it refuses.
- From M20 the worker skips a job whose module is off in its workspace.
- A scheduler's own run carries no workspace: it reads the platform-wide list of active workspaces and adds one job per workspace, `<name>-<workspaceId>-<run>` (`forEachWorkspace`); the work runs in that job.
- Each `Queue`, `Worker` and `QueueEvents` has its own Redis connection, with `maxRetriesPerRequest: null`.
- Retries: exponential backoff, five attempts; failures stay in the failed set, shown to the superadmin (01 §7.5).
- The worker closes its workers, then the database connection, on `SIGTERM`.
- **Codes go first** (LRN-08). A sign-in or sign-up code and a password link are added to `mail` with no priority, everything else with priority 10: BullMQ runs a job without a priority before any that has one, so a code never waits behind a notice to 10,000 students.
- **Fairness between workspaces** (M26, LCH-06): the open-source BullMQ limiter is global and per-group queues are in the paid Pro package (research §6), so fairness comes from per-workspace counters checked when a job is added.

## 12. Files, video and live

### 12.1 Files

Presigned PUT and GET as in §5.3; keys begin with the workspace id; type and size limits per purpose (03 §4.4, §5.4). A lesson's file is deleted ten minutes after a lesson let it go, and only if no other lesson holds it (`releaseFiles`, M23). Every video file has a record from its first part on (`uploads`, M22b), so one that no lesson took is found and goes as well (`uploadSweep`). What a workspace's videos take is added up from their records (M22b, VID-14); its other files will be counted as each is stored, because R2 offers no cheap count per prefix (M26, LCH-07). From M19b the store on the server is R2, read by presigned links from its own address (D33).

### 12.2 Recorded video

- **Today:** the media worker (`worker/jobs/media.ts`) makes a poster frame and the pieces of every quality per upload (M22 T4); the player (`components/video-player.tsx`) plays them through `hls.js`, loaded at the first Play, and says every 30 s that it still plays; progress is saved after the first 30 s, then every 2 minutes, on pause, on leaving and at the end. A class recording is still one MP4 file, in the same player.
- **M22 (VID-01–08):** each video is packaged as adaptive streaming (HLS) at 240p, 360p and 480p, with 720p when the workspace turns it on (D30), on R2; playlists come from our server and pieces from R2's own address, both only by links that expire (D33); a moving watermark shows the learner's name and phone; a workspace limits how many devices play at once; no downloadable file of a paid video is exposed; a film made for bright screens (HDR, as an iPhone's) gets the colours of any other (M22b); originals stay in ordinary storage for as long as a lesson holds them (D36); between saves of progress a video that plays touches only the server's own Redis (VID-11). Research: an hour of lecture costs a learner about Rs 2 at 480p and Rs 0.8 at 240p on mobile data, and R2 delivery costs about $0.0013 per learner a month against $0.36 on Stream or Mux (`video-live-and-hosting-cost.md` §1, §6).

### 12.3 Live classes

- **A paid extra (D27).** `live` is off until the superadmin turns it on; its servers are paid from its price and are not in the base cost of §15.
- **Interactive classes and meetings** run on self-hosted LiveKit (SFU). Attendance comes from who was present, through signed webhooks (`finalizeLiveSession`). Recordings are RoomComposite egress to MP4 on R2.
- **Large one-to-many classes (M23b, INS-04; not built)** are broadcast: LiveKit egress writes HLS to R2 and viewers watch it like a recorded video, while the teacher and anyone brought on to speak stay in the room. LiveKit's published benchmark is about 3,000 subscribers on 16 cores; HLS from R2 costs reads only (`video-live-and-hosting-cost.md` §3). The egress reserves 2 to 6 cores a class; a small relay that copies the teacher's stream into HLS without encoding it again may replace it, decided by a trial, M23b's first task.

### 12.4 Sites (M25)

A workspace's address is free and finds it by host (§8.5, D18). With the paid add-on it also has its own domain, which comes straight to our server as its address does: the server fetches a certificate for it once the app says the domain is connected (D40). Its public site is a page of the app, put together for each visit from React templates and from what the workspace published, through reads that are kept (§6.3); its pictures are in R2, reached as a cover is. Nothing of a site is a file of its own, and no service stands in front of an own domain.

### 12.5 A test being taken (M20c)

An objective test is started, answered and handed in on Cloudflare (D28). Publishing packs the paper, without keys, into R2 (`packPaper`); the student's page downloads it, locked, and gets a signed ticket from the origin, which checks who they are as today; both are kept on the device. The test runs on `/take`, a page Cloudflare keeps, so from then on the origin is not needed. At the start the device connects to a Durable Object of its own, which gives the paper's key and the questions this student draws from a bank, keeps the clock, stores each save and answers "saved" only then. A hand-in, by the student or by the object's alarm at the deadline, seals the sheet into R2 and puts a notice on a queue. The job worker (`ingestSittings`) pulls a hundred notices at a time, marks the sheets with the pure functions of `lib/domain` against the paper each one names, and writes the attempts as our own server would have left them, under the ids their tickets gave them, so a notice that comes twice is written once. What a teacher does meanwhile (minutes, a message, the end) is written to the test at the origin and told to the test's room, a Durable Object in 64 parts, which tells each sitting; someone who loses the test is named to it by the job `takenOut`. A test's results wait until every sheet its room counts is here (`assessments.pack.settledAt`), and a sheet the queue lost is fetched from the bucket. What a device could not send before the end is sent when it has a connection again, from the test's page or any other page of ours, for seven days (M27, EXM-09): the object keeps it beside the sealed sheet and delivers the sheet once more, the worker writes it beside the attempt (`lateAnswers`), and whoever manages the test, or the test's own rule, decides whether it counts. Neither the web processes nor the database take part while the test runs; answer keys never leave the origin. A test with a coding question or a file to hand in, a proctored test, and a course's quiz without a time limit keep the origin's path (`sitsAtEdge`, `lib/domain/pack.ts`).

### 12.6 A learner's code (M20d)

From M20d a learner's program is compiled and run by a service of ours on Cloudflare (D31), not by Judge0. The origin sends one request a program: the language, the source, the limits and the inputs of the question's tests, never an expected output. A Worker gives it to a bench: a Durable Object with a container of its own, which is a small virtual machine holding an open-source sandbox and the tools of six languages (C, C++, Java, JavaScript, Python and SQL), with no network. The program is compiled once and run on every input, as many at once as the bench has free seats; the reply gives each run's status, output, time and memory, and `lib/domain/code.ts` compares and marks at the origin as before. A bench sleeps a minute after its last run and costs nothing asleep; one desk object opens more benches when they refuse work and closes them when it is quiet. A fault of the sandbox is thrown, never stored as a result. The service stores nothing and is told no person's or workspace's id.

## 13. Money

Built in M21. The platform is the seller (D12); the rule is in 01 §8.

- The learner pays Aaksharkul through one gateway, behind `lib/integrations/payments.ts`. The platform issues the GST invoice.
- Each sale writes an order and ledger lines; the ledger is append-only: an amount is never changed, a refund is a new line. Amounts are integer paise. Every calculation is a pure function in `lib/domain/` with hand-worked vectors (01 §8 gives the Rs 499 example).
- A paid order enrols the learner once, however many times or however late the gateway confirms (STO-05).
- Earnings become payable after the refund window and are paid to the workspace on a schedule; the superadmin produces the bank file. The workspace pays its own teachers.
- Automatic splitting replaces the manual payout behind the same adapter once the platform's turnover passes Rs 40 lakh: RBI's Payment Aggregator Directions (15 Sep 2025) allow paying a third party on a merchant's instruction only above that, and Razorpay switched Route off below it from 1 Jan 2026 (`payments-tax-and-law-india.md` §2).
- Every change to an order, an earning or a payout is written to the audit log.

## 14. Integrations

Only the adapter imports the vendor's SDK or calls its URL (AGENTS.md law 8). If a vendor quirk forces a change anywhere else, the adapter's interface is wrong: stop and report it.

| System | Adapter | Implementation | Since |
|---|---|---|---|
| Object storage | `storage.ts` | `@aws-sdk/client-s3` and the presigner; R2 in production, RustFS locally | first build |
| E-mail | `mail.ts` | `nodemailer` over SMTP | first build |
| Push to the student app | `push.ts` | Expo's push service over `fetch`; the platform holds no Firebase credential | first build |
| Live classes | `live.ts` | `livekit-server-sdk` against self-hosted LiveKit; egress to MP4, and to HLS from M23b | first build |
| Code runner | `code-runner.ts` | Our service in `runner/` over `fetch`, one request a program (until M20d: Judge0) | first build; M20d |
| GitHub | `github.ts` | `octokit`: an App installation and OAuth for linking an account | first build |
| AI | `ai.ts` | `openai`, structured output; suggestions only, a person always confirms | first build |
| Payments | `payments.ts`, `payments-browser.ts` | Razorpay over plain `fetch`, Standard Checkout (M21 §9): an order, the options for its window, the check of what the window hands back, payments, refunds and webhooks. The browser's half loads the gateway's script and opens the window | M21 |
| The CDN | `cdn.ts` | Cloudflare's cache API over `fetch`: clearing the edge | M19b |
| The edge service | `edge.ts` | Our service in `edge/` and Cloudflare's queue API over `fetch`: tickets, rooms, pulling hand-ins. A sheet itself is read through `storage.ts` | M20c |

## 15. Hosting, capacity and cost

Research: `video-live-and-hosting-cost.md` §4–§7. Prices are list prices of December 2026; "(unverified)" marks from the note still apply.

### 15.1 Shape

Decided on 17 Dec 2026 (D25 to D29): the bill falls by serving less from our servers, not by renting cheaper ones.

- **Cloudflare in front:** DNS, TLS, the firewall, the CDN for everything heavy or the same for everyone (§6.5), R2, and the edge service (§12.5). CDN traffic is not charged.
- **The web and worker processes** on a mainstream host in Mumbai. Since 21 Dec 2026 two of Google's `e2-medium` servers, 2 vCPU and 4 GB each, at $29.38 a month (a third-party listing, read 30 Dec 2026): one for the web, the worker and Redis, one for live classes and for preparing videos. Google charges for traffic too, $0.085 to $0.12 a GB by volume. A second web server and a load balancer come before the first paying customer (M26); `infra/` (M19b) makes a server from scripts. DigitalOcean's Bangalore data centre is the alternative of the same kind (Basic 4 vCPU / 8 GiB at $48 with 5,000 GiB of transfer).
- **Web:** one Node process per core. Measured in M18: about 165 signed-in pages a second per process (about 6 ms of CPU a page), and 300 requests a second at a 36 ms p95 on a laptop against a local database. Since M19 a page costs about 10 ms; M19b cuts it (EDG-07).
- **Database:** MongoDB Atlas, raised a plan at a time (§15.4).
- **Redis** on the servers, for the queues.
- **R2 for every file:** storage $0.015 per GB-month, reads $0.36 per million, no egress charge. Cloudflare's R2 dashboard announces $0.0185 for new pay-as-you-go subscriptions from 1 Jan 2027, and for existing ones from 15 Mar 2027 (seen 17 Dec 2026), as the research note expected: the storage line of §15.3's plan is then about 23 % higher.
- **Live classes** on LiveKit servers of their own, paid from the price of the extra (D27).

The web application stays on long-running servers. Workers on Cloudflare cost about the same per page ($0.42 per million pages against $0.21–1.23, note §4), the adapter that runs Next.js there marks `proxy.ts` experimental and Cache Components not fully supported, and a Worker opens a new MongoDB connection for every request (ADR-38).

### 15.2 Capacity

The design scales by adding processes and servers, proved by load tests rather than by hosting spend ahead of need (D3). The load bar for every milestone that changes a hot path: **300 requests a second with a p95 under 800 ms** on the load database (30,000 students, spread over many workspaces from M19), measured with `tests/load` (k6). M26 measures it on the real servers (LCH-02).

At a million monthly learners the research's model expects about 120 dynamic requests per learner a month: 46 a second on average and about 460 at peak, which six $48 web nodes cover at the measured rate.

### 15.3 Cost per learner

The research's model, per month (assumptions in the note §6: 6 hours of 480p video, 0.8 live viewer-hours, 120 requests, 4 e-mails, 1 SMS and 1 WhatsApp utility message per learner):

| Line | 1,000 learners | 100,000 | 1,000,000 |
|---|---|---|---|
| Web | $48 | $96 | $288 |
| Worker | in web | $84 | $504 |
| Database | $30 | $189 | $756 |
| Cache and queue | in web | $48 | $96 |
| Storage | $5 | $278 | $1,665 |
| Video delivery | $0 | $134 | $1,339 |
| Live | $42 | $672 | $3,750 |
| Notifications | $4 | $390 | $3,900 |
| Misc. (assumed) | $5 | $100 | $500 |
| **Total** | **$134** | **$1,991** | **$12,798** |
| **Per learner** | **$0.13** | **$0.020** | **$0.013** |

The same video and live workload on managed services (Cloudflare Stream, LiveKit Cloud) would cost about $413,200 a month at a million learners, about 32 times the whole self-run bill. Four choices decide the bill: video on zero-egress storage; large live classes as HLS from R2; e-mail and in-app notices by default (one marketing WhatsApp per learner, $9,590 a month at a million, would cost more than everything else); flat-priced servers with static pages on the CDN. The platform sends no SMS or WhatsApp of its own (01 §10.2); the model's notification line is therefore an upper bound.

**The plan of 17 Dec 2026**, for the same workload with live classes left out (D27) and e-mail only. Estimates, to be replaced by the bills as they come:

| Line | Today | 1,000 learners | 100,000 | 1,000,000 |
|---|---|---|---|---|
| Web and worker servers | $29 | $24–53 | $100–150 | $450–680 |
| Atlas (§15.4) | $0 | $8–30 | $170–450 | $900–1,850 |
| Edge service: tests and lesson progress | $0 | $5 | $20–40 | $155–355 |
| R2 | $0 | $2–4 | $93–188 | $555–1,125 |
| Video delivery | $0 | $0 | about $35 | about $90 |
| E-mail and other | — | $2–4 | $60–105 | $500–840 |
| **Total** | **about $29** | **$40–95** | **$480–970** | **$2,650–4,950** |
| The research's model, same lines | | about $92 | about $980 | about $5,670 |

- The fixed cost is one small server. It does not fall further while courses, video and the store need a server that is always on; what falls is the cost of each learner and of each test sitting (about Rs 0.0075 with 60 saves, measured in M20c T0, M20c §12).
- Atlas is the line where convenience costs money, and only on its large plans: about $850 to $1,800 a month more than a database of our own at a million learners. §15.4 says when that is looked at.
- The lines no CDN touches are the database's size, stored video and e-mail.
- **Cloudflare charges by the started unit** (R2's pricing page, read 29 Dec 2026): a started million of operations, a started GB. R2's ordinary storage includes 10 GB, 1 million writes and 10 million reads a month, which is about 555 hours of new video and 16,600 hours watched. Its Infrequent Access class and Cache Reserve include nothing: six operations in the first cost $9.92 in December 2026. Nothing here calls for either (D36; Cache Reserve is a switch in Cloudflare's dashboard, to be kept off), and before any paid feature is switched on its smallest charge is read, not its price a million.
- Learners' code (M20d) adds no line while nobody codes, because the runner sleeps. A program is about Rs 0.005 and a coding test for 5,000 about $7 (estimates, M20d §12); the $5 plan it needs is the one in the edge service's line.

**Universities with 4 lakh active students** (worked out on 30 Dec 2026, when the owner asked; an estimate). At the research's 120 pages a student a month: 48 million pages, about 185 a second in the busiest hour, about 3,150 database operations a second (17 a page), 11 GB of records and 1.4 TB of page traffic. That is two or three web servers with four cores each and one for background work, with no change to the application. At the prices of that day and Rs 92.5 a dollar it is about Rs 1.5 to 2.9 lakh a month for 3 to 4 lakh, 45 to 75 paise a student, live classes apart. The middle case for 4 lakh:

| Line | Rs a month |
|---|---|
| Database | 60,100 |
| Files stored | 55,000 |
| Videos watched | 47,600 |
| Web and worker servers | 25,400 |
| E-mail | 14,800 |
| Page traffic | 13,000 |
| Online tests | 9,700 |
| Monitoring and copies | 6,900 |

- The pages come from the server (D32), so on a host that charges for traffic they are a line of their own. A student-hour of a live class costs about Rs 1.7 on Google and about Rs 0.8 on a host whose price includes traffic: the live-class server moves before live classes grow.
- If every student came every day, the servers and the database would be about three times this.
- Not measured: the live server has never been under load (M26, LCH-02). On a laptop, four web processes answered 320 pages a second for ten minutes with none failed, 95 in 100 within 112 ms (29 Dec 2026).

### 15.4 The database ladder

MongoDB stays on Atlas (D26). A plan is left when a limit is near, not before.

| Step | When | Plan | A month |
|---|---|---|---|
| 1 | Now | Free: 0.5 GB, 100 operations a second; our own copy to R2 every six hours (EDG-06) | $0 |
| 2 | Before the first real customer | Flex: 5 GB, 500 operations a second, one snapshot a day | $8–30, capped |
| 3 | Before the store takes money or a university locks marks; or Flex at 70 % of either limit | M10, then M20, with restore to any minute | $57–146, plus backup and traffic |
| 4 | When M30 is needed, about 100,000 learners (estimate) | Decided then: stay, or a database of our own. First, closed terms move to R2 | $350 and up (US prices) |

On 29 Dec 2026 the live database was on step 1, with 0.1 MB of data. Prices are MongoDB's of 18 Dec 2026, with the rises of January 2027 in them, for the United States; India's were not found. An hour costs $0.48 for M30 and $0.93 for M40 on Google, $0.58 and $1.13 on Amazon. Dedicated plans charge $0.09–0.16 for each GB sent to a server outside the same cloud. A page pulls 3 to 14 KB from the database; compressing it saves about a quarter and costs 15 to 35 % more processor time a page (measured in M19b T1), so it is off, and the lever is fewer and leaner reads.

Atlas counts operations. A page made 16 to 36 of them, 23 on average (measured in M19b T0); after T1's cuts 10 to 29, 17 on average. Seven are shared by every page (the account, the workspace, the membership and its roles; the menu's three). At the research's peak of 460 pages a second for a million learners, Free's 100 a second is about 13,000 learners and Flex's 500 about 64,000 at 17 a page; at 12 a page, Flex is about 90,000. Any burst past the limit waits.

What keeps us low on the ladder: a test never touches the database while it is taken (M20c), and a lesson's progress is written every two minutes, not every half (M22); few database trips a page (EDG-10); lean indexes (they are 40 % of what Atlas counts in the load data, which is 29 KB a learner); and one rule: **MongoDB holds what is searched and summed; R2 holds what is only read back whole** (files, video, a sealed answer sheet, a closed term). Nothing Atlas-only is used, so leaving is a changed address and a copy.

## 16. Conventions

- **Time:** stored as UTC `Date`; shown in `Asia/Kolkata` through `lib/format.ts`. A day for engagement counters is the IST date `YYYY-MM-DD`. Domain functions never call `Date.now()`; callers pass `now`.
- **Numbers:** marks are JavaScript numbers, rounded only where the domain function says, with `roundHalfUp`, or `ceilTo` where a rule rounds up (`lib/domain/round.ts`); never `toFixed` for anything stored or compared. **Money is integer paise** (M21).
- **Ids:** `ObjectId` in the database; 24-hex strings everywhere else (objects returned by the DAL, URLs, forms, job payloads).
- **Words:** the code keeps one name for a thing (`Offering`, `faculty`); the screen shows the word for the workspace's kind (01 §6.4, M20).
- **Text:** English. Messages shown to people come from `AppError` messages written for a learner or teacher, never from a raw exception or a vendor's reply.
- **Product name:** `BRAND` in `lib/schemas/common.ts` (Aaksharkul, published by Devsomeware Private Limited). No customer's name or logo appears in the product.
- **Packages:** ESM (`"type": "module"`); versions pinned (03 §1).

## 17. Decision log

Numbers are kept from the first build so that older references stay true. A decision marked with a milestone is decided and built there.

| # | Decision | Why | Rejected |
|---|---|---|---|
| ADR-01 | One Next.js app and one worker, one repository | Fewest moving parts that still keep long work out of requests | Microservices; a separate REST API |
| ADR-02 | MongoDB replica set through Mongoose 9 | Kept when the product was reshaped (D8); shared collections with a tenant key suit many small tenants and a few large ones (§7) | PostgreSQL with row-level security: about 1,150 call sites rewritten for the same per-request tenant context (research §2) |
| ADR-03 | iron-session sealed cookie and argon2id; no auth framework | Small and stable; no session store | Auth.js, Better Auth |
| ADR-04 | Server Actions for every change from the UI; route handlers only for external callers | No hand-written fetch layer; typed end to end | Internal REST or tRPC |
| ADR-05 | Server Components read through the DAL | No internal API for our own UI | Client-side data libraries |
| ADR-06 | Zod 4 schemas in `lib/schemas`, shared by form, action and worker | One validation source | Duplicated validators |
| ADR-07 | S3-compatible storage with presigned URLs | Keeps bytes off the web; vendor-neutral | Files in MongoDB |
| ADR-08 | BullMQ on Redis for jobs and schedules | Retries, idempotent job ids, cron with time zones | Cron in the web process; queues polled from MongoDB |
| ADR-09 | One adapter per external system (§14) | Vendors can be swapped without touching features | Vendor calls inside features |
| ADR-10 | Tailwind CSS 4 with shadcn/ui primitives vendored at a pinned version; Recharts for the few charts | One look, little code, accessible primitives | Hand-made look-alikes; a second UI kit |
| ADR-11 | Tiptap 3 for rich text, stored as JSON, rendered on the server | The server render escapes text, drops `javascript:` links and rejects unknown nodes | Storing HTML or Markdown |
| ADR-12 | CodeMirror 6 for code | Far lighter than Monaco on a weak connection | Monaco |
| ADR-13 | Every mark, attainment, engagement, completion and money calculation is a pure function with hand-worked vectors | Auditable and testable | Logic in actions or aggregation pipelines |
| ADR-14 | One Assessment model for every gradable activity | One builder, one attempt flow, one grading flow | One model per kind |
| ADR-15 | `'use cache'` only for listed reference data | Avoids staleness on records | Caching records. Its limit on server-side caching stands; superseded in part by ADR-23 and ADR-24 |
| ADR-16 | The engagement score is deterministic; AI only explains and suggests | Explainable; AI never touches records | AI-generated scores |
| ADR-17 | English interface; IST display; UTC storage | India first (01 §10.2) | An i18n framework now |
| ADR-18 | Live classes on self-hosted LiveKit | No per-minute fees; only a browser needed; two-way audio; signed webhooks give attendance; scales by nodes; the same code runs on LiveKit Cloud by configuration | Per-minute streaming APIs that need RTMP software and are one-way |
| ADR-19 | Recorded video as MP4 on R2 with a 480p copy | No egress charge; native playback | **Superseded by ADR-30 (M22)** |
| ADR-20 | A catalogue built from one university's own course data | **Withdrawn (M19):** made for one customer (D4) | — |
| ADR-21 | **A university has several marking policies, and each class keeps a copy of its own** (M24) | Two or three rule books run side by side, as their rules change with the year a batch begins; a copy keeps a class's marks as they are when its policy changes | One settings form for the whole workspace (until M24); reading today's policy when marks are worked out; a scheme builder per combination of components |
| ADR-22 | A parser for one university's courseware pages | **Withdrawn (M19):** made for one customer (D4) | — |
| ADR-23 | **Pages are fast by being in the browser before the click** (M18): the session read and pre-loadable regions have a browser-only lifetime, stay out of the shared shell and load on intent; records stay live | Measured with the database 44 ms away: a click on a pre-loaded page completes in 39–52 ms where it took 348–480 ms; nothing stored on a server can drift between processes | Caching per-person data on the server; per-session prefetched shells; turning prefetch off |
| ADR-24 | **Server cache entries in each process's memory, tag expiry shared through Redis** (M18) | Processes cannot drift, because each hears every expiry; a hit costs no network | Entries in Redis; reading tag state on every request; caching per-person data |
| ADR-25 | **Shared collections with `workspaceId`, enforced by one Mongoose plugin that fails closed, with one allow-listed escape** (M19) | MongoDB's guidance for a growing number of tenants; AWS's "limit developer awareness"; ~1,150 call sites keep working; a missing scope is an error, never a leak | A database per workspace (degrades past about 10,000 collections, about 263 workspaces); filters written by hand at every call site; PostgreSQL RLS (ADR-02) |
| ADR-26 | **One global account; memberships; roles as named permission sets** with presets per kind, custom roles copied from a preset, additive, at most 20; course access stays record-based (M19) | GitHub, Notion and Linear model it in their own database; Figma found external engines did not fit; Moodle's overridable capabilities are the complexity to avoid | Zanzibar-style engines (OpenFGA: another service and datastore); deny rules; one account per workspace |
| ADR-27 | **Modules are entitlements stored on the workspace**; kinds are starting sets; only the superadmin changes them (M20) | One key gates data, menu, fields, settings and jobs; data survives a module being turned off | Plans hard-coded per kind; feature flags mixed with permissions |
| ADR-28 | **On the main site the active workspace lives in the session and links carry `?w=<slug>`** (M19). Amended 17 Dec 2026 by ADR-35: students come through their workspace's address, which names it by host | People who teach in several workspaces switch from the menu (D14). Every route and link keeps its path; the static shared shell stays one per route (§6.2). The research's worry about a session-held workspace (two tabs, Slack's lesson) is met by the tab guards in §8.4 and by "My learning" reading across workspaces | A path prefix `/w/<slug>/…` (every route and link changes, and the cross-workspace pages still need an escape); one account per workspace |
| ADR-29 | **The platform is the seller; an append-only ledger in paise; manual payouts behind the payment adapter** (M21) | D12, D13: automatic splitting is closed below Rs 40 lakh of turnover; the ledger makes every rupee traceable | Pooling learners' money for teachers (unlicensed aggregation); auto-split from day one |
| ADR-30 | **Video as an HLS ladder (240p–480p, 720p by choice) on R2, reached by expiring links to R2's own address** (M22, D33) | Adapts to weak connections (W9) and makes casual downloading harder (D15), at R2's read price | Managed video services (about 270 times the delivery cost at scale); one MP4 per quality; pieces cached behind our own domain (from an Airtel line through Marseille, 164 ms against 7 ms) |
| ADR-31 | **Large live classes broadcast as HLS from R2 through LiveKit egress** (M23b; not built). Amended 17 Dec 2026: live is a paid extra (D27), and a relay that copies the stream may replace the egress | SFU capacity is about 3,000 subscribers on 16 cores; HLS from R2 costs reads only | Everyone on the SFU; a paid streaming service |
| ADR-32 | **Free deterrents before DRM** (D15, M22) | DRM costs about $100 a month and still cannot stop screen recording; expiring links, streaming segments, a watermark and a device limit are free and trace leaks | DRM at launch |
| ADR-33 | **E-mail and in-app notices by default; WhatsApp only through a workspace's own account** | E-mail is almost free; a marketing WhatsApp per learner would cost more than all infrastructure (§15.3) | Platform-paid SMS or WhatsApp |
| ADR-34 | **Workspace sites as static pages rendered from React templates and published to R2** (D14, M25) | Cheap to serve; no per-site server. **Replaced by ADR-43** (D40, 31 Dec 2026) | A server-rendered page per site; customers' own code on our domain |
| ADR-35 | **Two doors, one account: students sign in on their workspace's free address, with a session of its own that has no staff power** (M19 T7b) | R11, D18. A student comes for a teacher, not for a workspace. Wildcard names cost nothing: Cloudflare proxies them and its free certificate covers the first level. A long session is safe because it can do only what a student can. Kajabi, Teachable (since March 2021) and Shopify (since May 2025) sign people in on the customer's own address (`05-CASES.md` §10) | One student area on our site for every school (shows our name and other teachers); a cookie shared by all sub-domains (one stolen cookie opens every school, and it cannot reach own domains); one account per workspace (a student of two teachers would be two people) |
| ADR-36 | **Students have no password: a code by e-mail, or an ID and a PIN from the workspace** (D19, M19 T7b) | Nothing to forget or reset, and nothing for a customer's own domain to collect. A code costs $0.10 per 1,000. An ID works in an exam hall, for a child, and for two children with one parent's e-mail | Passwords for students; codes by SMS (Rs 0.15–0.25 each plus registration with the operators); links that sign in by one click (opened by mail scanners, and forwarded) |
| ADR-37 | **A separate sender record per workspace at the mail service** (M26, LCH-09) | Amazon SES reviews a sender at 5 % bounces and may pause it at 10 %; one teacher's bad list would stop everyone's sign-in codes. SES tenants cost $0.005 a month each | One sender for all; an e-mail account per customer |
| ADR-38 | **Cheap by design on mainstream platforms; the web application stays on a server** (D25, 17 Dec 2026) | The bill falls by serving less from our servers. Next.js on Cloudflare Workers was looked at again: its adapter marks `proxy.ts` experimental and Cache Components not fully supported, and a Worker opens a new MongoDB connection for every request | Bargain hosts; the app on Workers; any serverless rewrite; PostgreSQL for the sake of a connection pooler |
| ADR-39 | **MongoDB on Atlas, raised a plan at a time** (D26, §15.4) | No database to nurse. Free and Flex cost $0–30 a month. With tests and progress kept off the database Flex holds about the first 64,000 learners at today's 17 operations a page, and about 90,000 at 12 (estimates, §15.4). Nothing in the code is Atlas-only | A replica set of our own now; another managed MongoDB |
| ADR-40 | **A test is taken at Cloudflare's edge: the paper on the device, a Durable Object for each sitting, hand-ins through a queue the worker pulls** (D28, M20c) | Starts and saves are the one load that arrives all at once. Held at the edge they cost about Rs 0.0075 a sitting of 60 saves and need no database plan sized for the worst minute, and the server and the database can be down during a test | Every save a database write (M20b's 250 a second does not pass below Atlas M30); a larger database for exam hours; a collector of our own on a server |
| ADR-41 | **Everything heavy or the same for everyone on the CDN; records never** (D29, M19b, §6.5) | Cloudflare does not charge CDN traffic; Next's own headers decide what may be cached, so nothing personal can be | Static files from the web processes; caching signed-in pages; a rule that overrides the origin's header |
| ADR-42 | **Learners' code runs in a service of ours on Cloudflare: an open-source sandbox in containers that sleep when idle and open with the load** (D31, M20d, §12.6) | Paid by the second of use: nothing in an idle month and about Rs 0.005 a program (estimate), where a Judge0 server costs $24 to $48 a month idle and has four seats on the day of a test. A virtual machine round every bench, no network, and no key of ours inside. A program is compiled once, not once a test | Judge0 on a server of ours; Judge0 as a service; the sandbox on the web server; one cloud function a program; code run in the browser (M20d §2.1) |
| ADR-43 | **A workspace's own domain comes straight to our server, and its site is a page of the app** (D40, M25, §12.4) | Since D32 nothing of the app is behind Cloudflare, so an own domain behind it would be the one slow way in. The server already fetches a certificate for an address after asking the app, and a public page put together from kept reads costs about what a file would (M21 T21: 300 requests a second, 95 % within 12 ms). No new service, and no cost for each domain | Cloudflare for SaaS with a Worker and static pages in R2 (ADR-34, as planned in December); a server of our own in front as a shield |
