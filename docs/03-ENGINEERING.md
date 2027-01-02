# 03 · Engineering

How this codebase is built: the stack, the laws, the patterns to copy, the shared contracts, security, the UI, testing and operations. `AGENTS.md` states the eight laws and this file gives their detail. `01-PRODUCT.md` says what to build, `02-ARCHITECTURE.md` how the parts fit, `04-UX.md` how every screen behaves.

The code is the truth. When this file and the code disagree, fix this file in the same commit and say so in `PROGRESS.md`. A line that starts **From M19:** describes a change that `milestones/M19-workspaces.md` makes; until it lands, the rule above it holds.

## 1. Stack

### 1.1 Runtime and infrastructure

| Part | Version | Notes |
|---|---|---|
| Node.js | 24 (`engines: >=22.13`) | iron-session 9 needs 22.13 or later. The project is ESM. |
| MongoDB | 8.0 | A replica set, for transactions. Locally a one-node set, `rs0`. On the server MongoDB Atlas, raised a plan at a time (02 §15.4). |
| MongoDB Database Tools | 100.16.1 | On the server, for the database's copies (`mongodump`, `mongorestore`), with `mongod` 8.0.40 for their weekly restore check only; from MongoDB's downloads (`infra/bootstrap.sh`). |
| Redis | 8.6 | `--appendonly yes --maxmemory-policy noeviction`: queues must never be evicted. |
| Object storage | Any S3 API: Cloudflare R2 in production, `rustfs/rustfs:1.0.1` locally | A private bucket. Only presigned URLs reach a browser. |
| Mail (local) | `axllent/mailpit:v1.31` | SMTP on 1025, web on 8025. |
| Live engine | `livekit/livekit-server:v1.13`, self-hosted | LiveKit Cloud works with the same code (an env change). Egress records rooms (§8.5). |
| Code runner | Our own service in `runner/` (M20d): go-judge 1.14.2 in Cloudflare containers | Deployed from the laptop with `wrangler`; its image's versions are pinned in `runner/image/Dockerfile`. Only our server calls it, with a key. |

### 1.2 Packages

Install exact versions (`npm install --save-exact`). Before you use an API you have not used here, read its types or README in `node_modules/<pkg>/`; for Next.js, `node_modules/next/dist/docs/`. The installed docs beat memory.

| Package | Version | Purpose | May be imported in | What to know |
|---|---|---|---|---|
| `next` | 16.4.6 | Framework | `app/`, `components/`, server modules | Cache Components on (§1.3). `proxy.ts`, not middleware. `PageProps`, `LayoutProps`, `RouteContext` are global types from `next typegen`. Never the experimental `forbidden()` or `unauthorized()`. A security patch of the 16.4 line is its own task. |
| `react`, `react-dom` | 19.3.0 | UI | `app/`, `components/` | `useOptimistic` only in `SortableList` (§2.1). |
| `mongoose` | 9.13.7 | Models, queries, transactions | `lib/models`, `lib/data`, `lib/db.ts`, actions, route handlers, `worker/`, `scripts/` | Pre hooks get no `next()`. `findOneAndUpdate` takes `returnDocument: 'after'`. `QueryFilter` replaced `FilterQuery`. Update pipelines need `{ updatePipeline: true }`. Exports and imports: §3.1. |
| `zod` | 4.6.7 | Validation | anywhere | `z.email()`, `z.url()` are top level. `z.flattenError(err)`. `z.stringbool()` for yes/no fields. |
| `iron-session` | 9.0.1 | Sealed cookies and tokens | `lib/auth/`, `lib/mobile/` | ESM only. Sealed data is JSON: store numbers, not `Date`s. |
| `@node-rs/argon2` | 2.2.2 | Password hashing | `lib/auth/password.ts` | Native; already in Next's built-in server-external list. |
| `bullmq`, `ioredis` | 6.9.6, 6.0.0 | Queues and schedulers; Redis | `lib/queue.ts`, `worker/`; ioredis also `cache-handler.mjs` | `import { Redis } from 'ioredis'`. Every `Worker` and `QueueEvents` gets its own connection with `maxRetriesPerRequest: null`. `upsertJobScheduler(id, { pattern, tz }, template)`. Job ids: §4.5. |
| `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` | 3.1149.0 | Object storage | `lib/integrations/storage.ts`, `scripts/s3-setup.ts` | `forcePathStyle` for RustFS (`S3_FORCE_PATH_STYLE`). `presignMany` signs one link with it and repeats the signature itself for a video's other pieces: the library takes eight times as long for 600. The links for a video's parts are signed by a client with `requestChecksumCalculation: 'WHEN_REQUIRED'` (M22b): there is no body when a link is signed, and the library would put the checksum of an empty one into it. |
| `nodemailer` | 10.6.11 | SMTP | `lib/integrations/mail.ts` | Read the v10 README before changing it. |
| `openai` | 7.27.0 | AI suggestions | `lib/integrations/ai.ts` | `client.responses.parse({ model, instructions, input, max_output_tokens, text: { format: zodTextFormat(Schema, name) } })` gives `output_parsed`, null when the answer does not fit; `zodTextFormat` from `openai/helpers/zod`. |
| `octokit` | 5.0.5 | GitHub App, OAuth, webhooks | `lib/integrations/github.ts` | `new App({ appId, privateKey, oauth, webhooks })`. |
| `livekit-server-sdk` | 2.19.1 | Room tokens, room service, egress, webhooks | `lib/integrations/live.ts` | `await token.toJwt()`. A webhook's `createdAt` is Unix seconds. |
| `livekit-client`, `@livekit/components-react`, `@livekit/components-styles` | 2.22.4, 2.9.24, 1.2.0 | The live room in the browser | `components/live-room.tsx`, `components/whiteboard.tsx` | |
| `@livekit/track-processors` | 0.8.1 | Background blur | `components/live-room.tsx`, imported when blur is first chosen | `postinstall` copies MediaPipe's wasm to `public/mediapipe/wasm` (git-ignored); the model sits in `public/mediapipe/`. Nothing is fetched from another site. |
| `@excalidraw/excalidraw` | 0.18.1 | Whiteboard | `components/whiteboard.tsx`, through `next/dynamic` | Fonts in `public/excalidraw/`. Its text-to-diagram converter pulls packages with known faults: `overrides` in `package.json` moves `lodash-es` and `nanoid` past them (M26). `katex` stays, at four faults of low severity: it draws formulas in a diagram, in the browser alone, from the drawer's own text. |
| `@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/pm`, `@tiptap/html` | 3.35.3 | Rich text: the editor and its server render | `components/rich-text-editor-tiptap.tsx`; `lib/domain/rich-text.ts` (StarterKit, `@tiptap/html/server`) | `useEditor({ immediatelyRender: false })`. StarterKit already has Link and Underline. Toolbar state through `useEditorState`. `@tiptap/html/server` throws on unknown nodes. |
| `happy-dom` | 21.0.4 | Peer of `@tiptap/html` | — | 21.x since `@tiptap/html` 3.35 takes it. Moves with it. |
| `papaparse` | 5.7.2 | CSV parse and unparse | `lib/domain/csv.ts`, `lib/domain/exports.ts`; in the browser, once an Excel file is chosen, `components/file-drop.tsx` and `components/people-sheet.tsx` | |
| `qrcode` | 1.5.4 | QR codes | `components/assessment-builder.tsx` (server), `worker/jobs/test-files.ts` | `await QRCode.toString(text, { type: 'svg', margin: 1 })`. Never in a browser bundle. |
| `read-excel-file` | 9.3.20 | Reads an Excel file in the browser: the spreadsheet of students (M20 T16), and any list given as a file (M24) | `components/people-sheet.tsx`, `components/file-drop.tsx` | `readSheet` from `read-excel-file/web-worker`, imported when a file is first chosen; that build reads in place and starts no worker, so the content policy allows it. The file itself is never sent: `FileDrop` sends its first sheet as CSV. |
| `pdfkit`, `write-excel-file` | 0.21.0, 4.1.1 | Scorecards, certificates and reports; the Excel export of results; tax invoices and credit notes (M21); the files a university takes out (M24) | `worker/jobs/test-files.ts`, `worker/jobs/store.ts`, `worker/jobs/exports.ts`; what both draw with is in `worker/pdf.ts` | The built-in fonts print Windows-1252 only, and pdfkit sets a text in one font: whatever a person or a school typed is printed by `write`, `facts`, `table` or `grid` of `worker/pdf.ts`, which change font where the script changes (`scriptRuns`, `lib/domain/test-files.ts`). Nine Indian scripts come from Noto Sans, regular and bold, as files in `worker/fonts/` (2 MB) under the SIL Open Font License, whose text is beside them; any other letter prints "?". 0.17.2 stopped on common Telugu, Malayalam and Gurmukhi words: its letter shaper (`fontkit` 2) was repaired in the 3 that 0.21 brings. `import writeXlsxFile from 'write-excel-file/node'`; dates are written as IST text. |
| `ffmpeg-static` | 5.3.0 | A lesson's frame and its video in pieces, in every quality (M22) | `worker/jobs/media.ts` | Spawned as a process, never linked; its install script is approved in `allowScripts`. The arguments are `packageArgs` (`lib/domain/video.ts`). Keep `-pix_fmt yuv420p -profile:v main`: phones cannot play some sources without them. |
| `hls.js` | 1.7.5 | Plays a lesson's video in pieces, in the quality the connection carries (M22) | `components/video-player.tsx`, as `import('hls.js/light')` at the first Play | The light build has no types of its own: `hls-light.d.ts` gives it the package's. It needs `maxMaxBufferLength`, or it reads ten minutes ahead of the viewer, and a `shouldRetry` of ours, since by itself it gives up at once when the connection drops. |
| `@uiw/react-codemirror`, `@codemirror/lang-cpp`, `@codemirror/lang-java`, `@codemirror/lang-javascript`, `@codemirror/lang-python`, `@codemirror/lang-sql` | 4.25.12, 6.0.3, 6.0.2, 6.2.5, 6.2.1, 6.10.0 | Code editor; the last three colour the languages M20d added (SQL in SQLite's dialect) | `components/code-editor.tsx` | |
| `@dnd-kit/core`, `@dnd-kit/sortable` | 6.3.1, 10.0.0 | Reordering, with a keyboard sensor | `components/sortable-list.tsx` | Give `DndContext` an `id` from `useId()`. |
| `recharts`, `react-is` | 3.10.1, 19.3.0 | Charts | `components/ui/chart.tsx`, `components/bar-chart.tsx` | Client only: a Server Component that imports `BarChart` ships Recharts with its page. `Cell` is deprecated: colour a bar with `shape`. Never run `shadcn add chart`. |
| `radix-ui`, `class-variance-authority` | 1.6.7, 0.7.1 | Primitives and variants under shadcn | `components/ui/` | The unified package: `import { Dialog as SheetPrimitive } from 'radix-ui'`. It also holds `Select`, not vendored yet (§6.3), and `Toast`, used by `components/toaster.tsx`. |
| `clsx`, `tailwind-merge`, `tw-animate-css` | 2.1.1, 3.7.0, 1.4.0 | `cn()`; enter and exit animations | `lib/cn.ts`; `app/globals.css` (CSS only) | |
| `@phosphor-icons/react` | 2.1.10 | Icons on controls | `app/`, `components/` | Server Components import from `@phosphor-icons/react/ssr`. Use the `…Icon` names. `weight="duotone"`; size with `size-*`. |
| `server-only` | 0.0.1 | Keeps server modules out of the browser | server modules (§2.5) | Empty in Vitest and under `tsx --conditions=react-server`. |

Development packages: `typescript` ^5 (5.9.3 installed, `strict`), `eslint` ^9 and `eslint-config-next` 16.4.6, `tailwindcss` and `@tailwindcss/turbopack` ^4 (4.3.3; no PostCSS config), `@types/node` 24.19.2 (Vitest 5 rejects 20), `@types/react` and `@types/react-dom` ^19, `vitest` 5.0.4, `mongodb-memory-server` 11.3.0, `tsx` 4.23.15, `@playwright/test` 1.64.0, `@next/playwright` 16.4.6 (kept at Next's version), `prettier` 3.9.10 with `prettier-plugin-tailwindcss` 0.8.1, and `@types/nodemailer` 8.0.2, `@types/papaparse` 5.5.2, `@types/qrcode` 1.5.6, `@types/pdfkit` 0.17.6. `wrangler` 4.177.0 and `@cloudflare/workers-types` 5.20261217.1 build, test and deploy the edge service (`edge/`, M20c): Cloudflare publishes no other way to bundle and run a Worker with Durable Objects. Its `createTestHarness` runs the service on Cloudflare's own runtime (`workerd`, whose install script is approved in `allowScripts`) from Vitest 5; `@cloudflare/vitest-pool-workers` is not used, as it needs Vitest 4.

### 1.3 `next.config.ts`

| Setting | Value | Why |
|---|---|---|
| `cacheComponents` | `true` | Static shells; reads of request data sit under `<Suspense>` (§6.5). |
| `partialPrefetching` | `true` | A browser can load a pre-loadable region before the click (§6.5). |
| `cacheLife` | `screen` `{ stale: 60 }`; `facts` `{ stale: 300, revalidate: 300, expire: 3600 }`; `public` `{ stale: 300, revalidate: 60, expire: 3600 }` (M21) | `screen`: how long a browser may show a pre-loadable region again. `facts`: server-cached shared reads (§3.5). `public`: the reads behind the pages that sell, the same for everyone; a tag expires one at once, and what no tag tells of shows within a minute. |
| `cacheHandlers.default` | `cache-handler.mjs` | Entries live in each web process's memory. Tag expiry reaches every process through the Redis channel `lms:cache:expired` and keys `lms:cache:tag:*` (2 hours). The standalone build carries the file. It writes to Next's own list of expired tags (`next/dist/server/lib/incremental-cache/tags-manifest.external.js`, as Next's built-in handler does), which finished pages are checked against; look at it again when Next is upgraded (`tests/integration/cache-handler.test.ts`). |
| `output` | `'standalone'` | `node .next/standalone/server.js`. |
| `typescript.ignoreBuildErrors` | `true` | `next build` does not check types: `npm run typecheck` does, before every push (`npm run check`) and in GitHub's `verify` job at every push. The check needs 3 GB; the main server builds beside the running site with 3.8 GB in all, and a deploy may take 30 minutes. A push without the check can deploy a type error, so it is never skipped. |
| `serverExternalPackages` | `bullmq`, `ioredis` | bullmq loads ioredis with a dynamic require. `mongoose`, `mongodb`, `@node-rs/argon2` and `@aws-sdk/client-s3` are already in Next's built-in list. |
| `experimental` | `serverActions.bodySizeLimit: '2mb'`; `optimizePackageImports: ['@phosphor-icons/react']`; `instantInsights.validationLevel: 'manual-warning'`; `exposeTestingApiInProductionBuild` when `EXPOSE_TESTING_API=1` | CSV imports (files never pass through actions); per-icon imports; Next's dev check would flag every page that reads the session; the testing API only in `npm run build:e2e`, for `instant()` (§7.4), never deployed. |
| `turbopack.rules['*.css']` | `@tailwindcss/turbopack` | Tailwind v4 without PostCSS. |
| `headers()` | security headers on `/:path*` | §5.7. |

### 1.4 Deliberately not used

If one is needed, raise an `@dev` question in `PROGRESS.md` with the concrete problem it solves.

| Not used | Use instead | Why |
|---|---|---|
| Other UI kits (MUI, Chakra, Mantine, Ant, daisyUI); other chart libraries | shadcn/ui (§6.3); shadcn `chart` (Recharts), `Progress`, server-drawn columns | One design system, its source in the repository, one look |
| Toast libraries | Radix `Toast` from the installed `radix-ui`, in `components/toaster.tsx` | The pinned shadcn's toast is `sonner`, which also pulls `next-themes` |
| Form libraries; client data libraries (TanStack Query, SWR, Redux, Zustand); tRPC, GraphQL, axios | Native forms, Server Actions and Zod; Server Components and `refresh()`; `fetch` inside adapters | Data and validation live on the server; no internal API |
| Prisma, TypeORM; Auth.js, Better Auth, Passport | Mongoose; iron-session and argon2 | |
| moment, date-fns, dayjs, luxon; lodash, ramda | `Intl` in `lib/format.ts` and `lib/domain/time.ts`; plain TypeScript | Built in |
| pino, winston | `lib/log.ts` (JSON lines) | Nothing to bundle |
| socket.io, ws | The live engine's data channels; `sendBeacon` | No socket server of our own |
| Monaco | CodeMirror 6 | Bundle size on slow connections |
| Per-minute video APIs (Mux, Cloudflare Stream); video.js | Self-hosted LiveKit; our own pieces in the bucket and `hls.js` (`02-ARCHITECTURE.md` §12.2) | Per-viewer billing; the player's look is our own |
| i18n frameworks | — | The interface is English for now (`01-PRODUCT.md` §10.2) |

### 1.5 Adding or upgrading a dependency

1. Confirm the platform and the installed packages cannot do it in reasonable code.
2. `npm install --save-exact <pkg>@<version>`; approve an install script in `package.json` `allowScripts`.
3. In the same commit, add its row to §1.2. If it is server-only and fails to bundle, add it to `serverExternalPackages` with a comment naming the reason.
4. An upgrade is its own task and its own commit.

## 2. Laws

Enforced in review. A change that breaks one is rejected even if it works.

### 2.1 Least code

Prefer, in this order: not writing it (is it in scope, is it already done?); the platform (`<form>`, `<details>`, `<dialog>`, native inputs, `Intl`, `crypto.randomUUID()`, Server Components, Server Actions); an installed package (§1.2); your own code where `02-ARCHITECTURE.md` §4 places it.

- A page that only shows data is a Server Component with no client JavaScript of its own.
- Filters, sorting and paging are a GET `<form>` and `searchParams`, not client state.
- Drag and drop only to reorder, through `SortableList`, whose rows also move from their menu. No optimistic UI, except that `SortableList` shows a dropped order at once (`useOptimistic`) and returns to the saved order if the save fails.
- No configuration nobody asked for; a constant lives next to its only use. No generic repository, CRUD factory, table builder or form builder.
- Delete code a change made unused, in the same commit. **The deletion test:** for every function, component, type and file you added, ask "what breaks if I delete this?" If nothing a requirement needs, delete it.

### 2.2 Reuse

- **Rule of two:** extract a function or component only when it has two real call sites in the same commit.
- **Primitives** are shadcn files in `components/ui/` (§6.3). **App components** live in `components/` only when listed in §6.4; a new one needs two call sites and its row in the same commit. A component that must be `'use client'` gets its own file even with one call site, and is still listed.
- A component used by one page is a function in that page's file. Two routes of one area may share a file beside them: `app/(app)/catalog/course-fields.tsx`, `app/(app)/courses/[offeringId]/live/session-dialog.tsx`, `app/(app)/courses/[offeringId]/projects/project-dialog.tsx`. `app/(app)/courses/[offeringId]/projects/[projectId]/project-forms.tsx` has one importer: fold it into its page when you next touch it.
- A pure calculation used twice goes to `lib/domain/`; a write used by an action and a job goes to `lib/data/`.
- No wrapper that only forwards. No barrel files (`worker/index.ts` is the worker's entry, not a barrel).
- Two or three duplicated lines are cheaper than a wrong abstraction. Extract fewer than about five lines only when they encode a rule, into `lib/domain/`.

### 2.3 Scalability

| # | Law | Checked by |
|---|---|---|
| S1 | Every list query has `.limit()` (at most 100) and pages by `page`/`pageSize` or a cursor. `pageSize` is 10 (`lib/schemas/common.ts`); `04-UX.md` §4 asks for 25 | Review; an integration test asserts the page size |
| S2 | Every filter and sort is covered by an index declared in the model with `schema.index()` | Review; `explain()` in a performance pass |
| S3 | No unbounded array in a document: every embedded array has a maximum enforced by its Zod schema or `$slice` | Review |
| S4 | No N+1: load related records with one `$in` query and join in memory with a `Map` | Review |
| S5 | Read only what you render: a projection on every `find`/`findOne`; `.lean()` for reads | Review |
| S6 | No file bytes through Next.js: presigned PUT up; `/api/files/<key>` redirects to a presigned GET down | Review |
| S7 | Work that touches more than one class's students, sends more than one email, calls a slow outside API or takes more than about 1 s runs in the worker | Review |
| S8 | The web process keeps no state between requests, only module-level clients (DB, Redis, S3). The `use cache` store is not app state: it holds copies of listed reads, any process may lose it, and its expiry is shared | Review |
| S9 | Counters are single atomic writes (`$inc`, `$max`, `$addToSet`, upserts), never read-modify-write | Review |
| S10 | Rate-limit anything a user can trigger in a loop (§5.3) | Integration test |
| S11 | An aggregation that runs on every page view starts with an index-backed `$match` and returns at most one document per row shown | Review |

Unique indexes start with `workspaceId`, or with a reference to a record whose id is unique on the platform (`offeringId`), or are listed in `GLOBAL_UNIQUE` (`lib/models/tenant.ts`); `lib/models/tenant.test.ts` checks every model. The tenant plugin refuses `estimatedDocumentCount` inside a workspace (use `countDocuments`), and a `$lookup` matches `workspaceId` itself (`let` and `$expr`, as in `lib/data/offerings.ts`).

### 2.4 TypeScript

- `strict: true` stays on. No `any`, no non-null `!`, no `@ts-ignore`, no `@ts-expect-error`. An `eslint-disable-next-line <rule>` gives its reason after ` -- ` on the same line.
- `as` only for `as const` and the `globalThis as typeof globalThis & { … }` singleton (`lib/db.ts`, `lib/queue.ts`). One other cast exists, on an `Object.fromEntries` in `components/live-room.tsx`; add no more. Otherwise use Zod, a type guard or `satisfies`.
- Outside input is `unknown` until a Zod schema parses it: form data, JSON bodies, query params, webhooks, job payloads, CSV rows, AI output, env vars. `Foo.parse(JSON.parse(x))`, never `JSON.parse(x) as Foo`.
- Types come from the source of truth: `z.infer<typeof Schema>`, `InferSchemaType<typeof schema>`. A DAL function returns plain objects with string ids, typed by an exported `type` beside it.
- Discriminated unions over optional-field soup (`{ view: 'student', … } | { view: 'teacher', … }`).

### 2.5 Naming and files

| Thing | Convention | Example |
|---|---|---|
| Files | kebab-case | `cache-tags.ts` |
| Components | PascalCase; one main component per shared file | `ActionForm` in `components/action-form.tsx` |
| Models | Singular PascalCase; Mongoose's plural collection | `Offering` → `offerings` |
| DAL functions; actions; domain functions | verb + noun for the result; imperative verb + noun; what they compute | `listMyOfferings`; `saveTerm`; `roundHalfUp` |
| Jobs | camelCase in a named queue | `compute/internalMarks` |
| Settings keys; audit actions | camelCase; `entity.verb` | `codeRunner`; `marks.locked` |
| Env vars | SCREAMING_SNAKE, grouped by prefix | `S3_BUCKET`, `LIVEKIT_API_KEY` |

From M19: permissions are `area.verb` (`members.manage`), listed in `lib/schemas/permissions.ts` (`01-PRODUCT.md` §7.2).

**Where code goes:** `02-ARCHITECTURE.md` §4. Two kinds of file step outside its import table on purpose: route handlers in `app/api/**` read models and call adapters directly, as entry points for outside callers; `lib/domain/csv.ts` and `lib/domain/exports.ts` import papaparse and `lib/domain/rich-text.ts` imports Tiptap and `server-only`, and all stay pure. Server modules start with `import 'server-only'`: all of `lib/auth`, `lib/integrations` (but `payments-browser.ts`, the browser's half of the payment gateway: it opens the gateway's window and holds no secret; `components/pay-button.tsx` is its one importer, the one place the UI imports an adapter, M21 §9.2), `lib/mobile` and `lib/data` (but `papers.ts` and `questions.ts`), and `lib/env.ts`, `lib/db.ts`, `lib/queue.ts`, `lib/action.ts`, `lib/audit.ts`, `lib/rate-limit.ts`, `lib/cache-tags.ts`. Models, schemas and domain files do not.

### 2.6 Error handling

- Never `catch` without rethrowing, converting to `AppError` or returning a typed failure. Never `catch {}`.
- Messages on screen are plain English for the person reading them; vendor and stack detail go to `log.error` with an `errorId`.
- Jobs throw on failure so BullMQ retries; they never swallow.
- Route handlers answer precise statuses (§4.3), never internal error text.
- A missing or unreachable record is `notFound()`, never 403, which would reveal that it exists. No session: `redirect('/login')`. A page the viewer may not see: `redirect('/home')`.

### 2.7 Comments and documentation

- Comment why, never what. No commented-out code, no `TODO`/`FIXME`, no changelogs in comments.
- A rule that comes from a requirement or decision gets a short comment where it is enforced, naming its id from `01-PRODUCT.md` §12 or the milestone. Comments from the first build still name its milestones and requirement ids; keep them true when you change the code beside them, and never cite a section of a document that no longer exists.
- A change to a model, schema, contract (§4), env var or rule changes this file and `02-ARCHITECTURE.md` in the same commit.

### 2.8 Anti-patterns (rejected on sight)

| Anti-pattern | Instead |
|---|---|
| `useEffect` + `fetch` to load page data | Server Component + DAL |
| An `/api/...` route called by our own UI | A Server Action or Server Component (one exception: §4.3) |
| Reading the session, `cookies()` or `params` above `<Suspense>` or at the top of a layout; a `loading.tsx` under `(app)` | A child with its stage, under the layout's one boundary (§6.5) |
| `doc.save()` in a loop | `bulkWrite` / `updateMany` |
| Storing HTML from the editor | Store Tiptap JSON; render with `@tiptap/html/server` |
| Hiding a button as authorization | Role and record checks in the action (§5.2); permissions from M19 |
| A vendor SDK outside `lib/integrations/` | An adapter function (§3.12) |

### 2.9 UX

`04-UX.md` binds every screen; a screen that breaks one of its rules is not merged (its §5). In short:
- **Read first, edit on purpose:** every detail shows as text; editing starts with an Edit button (UX-01 to UX-03).
- **New and edit in a modal** of at most about eight fields that fits 1366×768 without scrolling; long work in a full-screen editor (UX-04 to UX-09).
- **No page or tab** for what a modal, side panel or section can hold; Settings is one page; quick looks such as notifications open in place (UX-10 to UX-14).
- **The control follows the data** by `04-UX.md` §3; pills and chips are never controls (UX-15 to UX-20).
- **Little scrolling:** the main information and button on the first screen; a page at most two screens tall on load (UX-21 to UX-24).
- Every milestone gives each screen its pattern and each field its control, citing these ids; an exception needs the owner's approval in `PROGRESS.md` (UX-34). Primitives for each pattern and control: §6.3.

### 2.10 Self-review before every commit

- [ ] Every line traces to a requirement of this milestone; the deletion test (§2.1) is done.
- [ ] No new shared component or function without two call sites.
- [ ] Every query: projection, limit or paging, an index in the model.
- [ ] Every action: Zod input, role list, record check, audit where §5.5 requires it, `refresh()`.
- [ ] Every page: each async region has its stage (§6.5); params validated; no client JavaScript it does not need.
- [ ] Each screen has its `04-UX.md` pattern and each field its control; words are plain (§6.6).
- [ ] No `any`, `!`, unlisted `as`, `ts-ignore`, `TODO`, or swallowed error.
- [ ] Docs changed with any contract, model, env or rule change.
- [ ] `npm run check` and the relevant integration tests pass, with their output in `PROGRESS.md` (§7.7).

## 3. Patterns to copy

Each entry names a real file and function. Open it and copy its shape; do not "improve" it from memory.

### 3.1 Model — `lib/models/user.ts`, `User`

- `export type UserDoc = InferSchemaType<typeof userSchema>` and `export const User: Model<UserDoc> = mongoose.models.User ?? mongoose.model('User', userSchema)`. Annotate the export; a cast gives a union whose methods are not callable.
- Import `mongoose` by default for `models` and `connection` (under plain Node ESM, as `tsx` runs, they are not named exports); `Schema`, `Types`, `isValidObjectId` are fine as named imports.
- Indexes in the model with `schema.index(...)`; an optional unique field gets a partial unique index (`rollNo`, `employeeId`, `github.id`). **A partial filter is a range, never `$type`**: `{ $gt: '' }` for a string, `{ $gt: NO_ID }` (`lib/models/tenant.ts`) for an id, `{ $gt: 0 }` for a positive number. MongoDB's planner cannot match `{ field: value }` to a `$type` filter, so such an index is never used and the lookup scans (found in M19b: every sign-in read every account). A changed index gets a new name, and its old name goes on the retired list in `scripts/sync-indexes.ts`, which drops nothing else. A pre hook is an `async function` with no `next`. No business logic, statics, methods or virtuals.
- Every tenant-owned model declares `workspaceId: workspaceKey` first and applies `tenantScoped(schema)` (`lib/models/tenant.ts`), which adds the workspace to every query, aggregation and write and throws `NoWorkspace` when none is in scope. Platform-wide: `User`, `Workspace`, `Otp`, `Device`, `AuditLog` (which names its workspace, or none for an account's own events).

### 3.2 Environment and connections — `lib/env.ts` `env`; `lib/db.ts` `db`, `isDuplicateKey`; `lib/queue.ts` `redis`

- `env()` parses `process.env` on first call. Never call `env()`, `db()` or make a client at module top level: `next build` runs without secrets.
- `db()` keeps one connection promise on `globalThis` (`maxPoolSize: 20`; a failed first connection is not kept). Only a test's connection builds the indexes of the models it loads (`autoIndex`). Everywhere else `npm run db:indexes` makes them: a dev server may be on the live database, where a new unique index would refuse what the release that is live still writes. `isDuplicateKey(error)` turns a duplicate key into CONFLICT (`saveTerm`). Producers in the web process share `redis()`.

### 3.3 Schema — `lib/schemas/common.ts`, `lib/schemas/auth.ts`

Imports `zod` only. Messages are written for the person on screen. Form strings use `z.coerce.*` or `z.stringbool()`. Shared primitives: §4.2.

### 3.4 Session and record access — `lib/auth/session.ts`, `lib/auth/access.ts`

- `getViewer()` is React `cache()` around `readViewer`, which runs inside `'use cache: private'` with `cacheLife({ stale: 300 })`; no server stores it. With no cookie it accepts the student app's bearer token (`lib/mobile/session.ts`). `loadViewer(uid, sv, ws?)` returns the viewer, in the workspace `ws` names (else the one used last), only while the account is active and on the same `sessionVersion`.
- The viewer (M19): `{ id, name, email, workspace, membership, permissions }`. `workspace` and `membership` are the active membership's (until T7's switcher, the one used last) and null without one or when the workspace is suspended; `membership` holds `candidate`, `scope`, the role names and the presets among them; `permissions` is the union of its roles' (`permissionsOf`), limited to the workspace's modules.
- `requireViewer(can)`, where `can` is a `Permission`, `'member'` or `'account'`: no viewer → `redirect('/login')`; no workspace for a member gate → `redirect('/signup?step=workspace')` (sign-up's last step); no permission → `redirect('/home')`.
- `offeringAccess(viewer, offeringId)` answers `teach`, `manage`, `assist`, `oversee` or `learn`, or calls `notFound()` (rules: §5.2). M20: `contentAccess` answers `build` for someone holding `courses.build` over the course with no closer tie, and is asked only where building happens (lessons and modules, their files, the lesson pages, the question bank, the course's header); `requireBuilder` lets them in there. Every other read keeps `offeringAccess`, so a builder finds nothing of the course's people, marks or live classes. `leads(access)` (teach or manage) covers set-up and marks (`requireTeach`); `instructs(access)` adds assistants for lessons, live classes, assessments, grading, projects and the bank (`requireInstructor`). Also `assessmentAccess`, `roomAccess`, `bankAccess`, `requireCourseEditor`.
- Scope: `can(viewer, permission, where?)`, `canAtRun(viewer, permission, run)`, `scopeFilter(viewer, permission)` (runs), `scopeDepartments`, `overseer(viewer)` (a per-run test for lists) and `departmentScope` (reports). M23: `requireWhole(viewer, doing)` refuses a scoped membership what belongs to the whole workspace; `peopleInScope(viewer, userIds)` and `peopleReach(viewer)` say whom it reaches; `requireKeeper(viewer, offeringId)` lets in whoever leads a run or holds `batches.manage` over it, for its name, dates and students, and nothing else of it.

### 3.5 DAL read — `lib/data/notifications.ts` `listMyNotifications`; `lib/data/classroom.ts` `getClassroom`; `lib/data/settings.ts` `getSettings`

- An exported function starts with `requireViewer()` and, for a class's data, `offeringAccess()`, then reads with a projection, a sort, `skip`/`limit` by `pageSize` and `countDocuments` for the total. A learner's data is filtered by `studentId: viewer.id` inside the query. It returns plain objects with string ids.
- A shared read may be cached on the server: an unexported inner function that takes ids, begins `'use cache'`, sets `cacheLife('facts')` (or `'minutes'`) and `cacheTag(...)` (`readClassroomFacts`; `readStored` behind `getSettings`). The exported wrapper checks access first, on every request. Never cache an access check, anything one viewer may see by role or enrolment, or a record (§6.5).
- Tags live in `lib/cache-tags.ts`; actions expire them with `updateTag`, the worker and route handlers with `expireTags`.
- From M19: a cached reader takes the workspace id first and runs inside `withWorkspace` (`lib/tenancy.ts`); its tags carry the workspace id (`02-ARCHITECTURE.md` §6.3).

### 3.6 Server Action — `lib/action.ts` `action`; `app/(app)/settings/actions.ts` `saveSettings`; `app/(app)/structure/actions.ts` `saveTerm`

- `action({ input, can }, run)` (02 §9.2) parses `FormData` or a plain object with Zod (either may carry `$ws`, the workspace the page was opened in, which is then checked against the viewer's: M19 J6; an editor that saves by itself sends it with an object, M25), refuses without a viewer (UNAUTHENTICATED), without a workspace for a member gate or without the permission (FORBIDDEN), refuses a form whose page belongs to another workspace (`$ws`, sent by `ActionForm`; CONFLICT), runs `run` inside `withWorkspace(viewer.workspace.id)` (an `'account'` action without one), expires `cacheTags.screens(viewer.id)` after it, however it ends (not for the mobile API), and turns errors into `ActionResult` (§4.1). The gate is coarse; the record check inside `run` is mandatory.
- `publicAction(input, run)` only before sign-in: `app/(auth)/actions.ts`, `app/(auth)/t/[token]/actions.ts`, `app/(room)/m/[token]/actions.ts`.
- Repeated fields are named `name[]` and arrive as arrays. Expected failures throw `AppError`; `redirect()` and `notFound()` pass through (`unstable_rethrow`), so an access helper ends a tampered id in a 404.
- After a write, `refresh()` unless you redirect, and `updateTag(tag)` when a cached shared read changed. A `FormDialog` action never redirects; a create returns `{ next }` (§4.1).
- From M19 T7: it refuses a form from another workspace (CONFLICT); from T9 the console's actions use `platformAction(input, run)`.

### 3.7 Page — `app/(app)/courses/page.tsx`, `app/(app)/courses/[offeringId]/marks/page.tsx`, `app/(app)/reports/ce/page.tsx`

- Pre-loadable: `CoursesPage` renders `<Preload><Courses /></Preload>`; `Courses` begins `'use cache: private'; cacheLife('screen')`. Live: `MarksPage` renders `Marks`, which begins `await connection()`. Slow: `CeReportPage` keeps `<Suspense fallback={<PageSkeleton />}>` round `CeReport`. Which to use: §6.5.
- `params` and `searchParams` are Promises typed by `PageProps<'/route'>`. Parse them with Zod; `.catch()` gives a friendly fallback, so a bad `page` never becomes a 500.

### 3.8 Client form — `components/action-form.tsx` `ActionForm`, `Field`; `components/form-dialog.tsx` `FormDialog`; `components/rows-input.tsx` `RowsInput`; all three used by `app/(app)/structure/page.tsx` with its `lists.tsx`

- `Field` wraps a primitive control in its `<label>`, with the label text first and the hint and errors below. A box that may stay empty says "(optional)" by itself (`globals.css`); only a label over the formatted-text editor writes it.
- What is wrong with a box is said under it until the box has another value, also when the server said it: leaving the box is no change. A control that changes its value itself says so with `useFormWords().righted(name)`, as the search box of `Choice` does. The first wrong box on the page, whatever the order of the answer, comes to the middle of what scrolls, with its words in view; where nothing wrong has a box, the refusal itself does. Of two lists in one form whose boxes have the same names, the one not in use is disabled and passed over.
- The form submits through `startTransition` in `onSubmit`, not `<form action>`, which clears every field after an error. The button stays disabled until hydration and the form is `method="post"`, so a password never lands in a URL. While it runs, the fields sit in a disabled `<fieldset>` and the button spins.
- `replaceOnSuccess` swaps the form for its success state; a `FormDialog` closes instead, and what was done is said by the `Toaster`. Otherwise success is an inline `Alert`. `submitVariant="destructive"` for what cannot be undone; `confirm` asks first through `ConfirmSubmit`, whose own button is the filled one whatever the button that asked looks like; `fullWidth` on sign-in forms. An action that answers `{ message }` says what it did in place of `successMessage` ("3 people added."); a form and a row's menu without words of their own say it in a toast. A save whose answer never comes (the connection, a deploy) leaves the form as it was filled in and says to press again. What was refused is said in a toast too where the page that comes back with the answer has the form no more, as when someone else has just done the same. `undo` says it in a toast with the way back, in place of a confirm. `stickyFooter` keeps a long form's buttons at the foot of the screen (a grid of marks, a hand-in being marked).
- A `FormDialog` without an `action` has no form, and its one button, **Done**, closes it: a list to read, a link to copy, or a window that cannot do its work yet and says why (**New class** for a programme without courses).
- Several records of one kind are filled in as rows (`RowsInput`, D39): each box is posted as `<box>_<row>` below the number `rows`, and `readRows` (`lib/schemas/common.ts`) reads them, leaves empty rows out, and says what is wrong under the box's own name, where the window shows it. The action checks every row before it saves any, names every wrong box at once, and never changes a record that is here: one that says the same counts as here, one that says something else is refused at its box. At most 200 rows at a time.
- Marks typed in a grid are the work of several people at once. `MarksForm` posts each box with what it was opened with and what its part was out of then (`marksGrid`, `lib/schemas/marks.ts`), and the action holds them, inside its transaction, against the marks there are by now (`savedGrid`, `lib/domain/evaluation.ts`). A box nobody typed in never writes over a newer mark. One that was typed in and that somebody else has changed since is refused and says what is there, and nothing of the page is saved until it has been read.
- One hand-in's marks follow the same rule by the question (M27, WRT-05): `gradeSubmission` gets each one with what it was opened with (`scoreStamp`) and asks `markToKeep` (`lib/domain/grading.ts`) whose stands. Where both have changed it, nothing is saved, and `MarkedMeanwhile` shows the marks there are by now beside the ones that were typed until the marker has chosen. The write itself holds only while the hand-in is as it was read (`updatedAt`); otherwise it is read again.
- What a component sends to an action without a form goes through `bodyOf`, which marks it with the page's workspace as `ActionForm` does.

### 3.9 Job — `lib/queue.ts` `queueInternalMarks`, `queueRecompute`; `requestRecompute` in `app/(app)/courses/[offeringId]/marks/actions.ts`; `worker/jobs/mail.ts` `run`, `startMailWorker`; `worker/index.ts`

- The action checks access and its rate limit, calls the producer, then `refresh()`. The consumer parses the payload with its schema first. Rules and ids: §4.5.
- Run the worker and every script with `tsx --conditions=react-server`, so `import 'server-only'` resolves to an empty module. `worker/` imports `lib/` through `@/` and never `next/*` or a module that does (`lib/auth/session.ts`, `lib/auth/access.ts`, `lib/action.ts`); `lib/outside-next.test.ts` follows the imports of the worker and every script and fails when one does. So what the worker shares with the pages stays in a file without the session (`lib/data/members.ts` beside `lib/data/people.ts`).
- A job added inside a workspace carries it (`lib/queue.ts` stamps `workspaceId` on every job); each processor runs inside it (`inJobWorkspace`). A scheduler's run carries none and adds one job per active workspace (`forEachWorkspace`; `02-ARCHITECTURE.md` §11).

### 3.10 Pure domain function — `lib/domain/round.ts` `roundHalfUp`, tested in `lib/domain/round.test.ts`

No I/O, no `Date.now()`, no `Math.random()`, no `process.env`: time and chance are arguments. Its vectors are an `it.each` table in the test beside it; a milestone that defines a calculation gives them. Round only where a rule says, with `roundHalfUp(x, decimals)`, or `ceilTo(x, decimals)` where it rounds up.

### 3.11 Route handler — `app/api/beacon/route.ts` `POST`; `app/api/health/route.ts` `GET`

Only for callers outside our UI; rules and the list: §4.3.

### 3.12 Integration adapter — `lib/integrations/storage.ts` `presignUpload`, `presignDownload`

- Exports functions in domain terms, never the vendor client. Turns vendor errors into `AppError('INTEGRATION', <safe message>)` ("Object storage is unavailable. Try again in a minute.") and logs the detail.
- An optional vendor exposes a check (`aiConfigured`, `githubConfigured`, `recordingEnabled`) and fails with a plain sentence when it is not set up. If a vendor quirk forces a change anywhere else, the adapter is wrong: stop and report it.

### 3.13 Audit and transaction — `lib/audit.ts` `writeAudit`; `saveSettings`; `unlockOffering` in `app/(app)/exams/actions.ts`

- `writeAudit({ actorId, action, entity, entityId, offeringId?, reason?, before?, after? }, session)`; what is audited: §5.5.
- `mongoose.connection.transaction(async (session) => { … })` with `{ session }` on every write, only when two or more writes must commit together (locks, publishes, imports that replace a set). Collections must exist first (`npm run db:indexes`). Keep it short; never call an outside system inside one.
- From M19: `writeAudit` stamps a superadmin's entry from the scope.

## 4. Contracts

### 4.1 Error contract — `lib/errors.ts`, `lib/action.ts`

```ts
type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: ErrorCode; message: string; fieldErrors?: Partial<Record<string, string[]>> };
// new AppError(code, message, fieldErrors?, retryAfterSec?)
```

| Code | Meaning | Example message | HTTP (route handlers, mobile API) |
|---|---|---|---|
| `VALIDATION` | Input failed Zod or a rule about the input | "Please correct the highlighted fields." | 400 |
| `UNAUTHENTICATED` | No valid session | "Please sign in again." | 401 |
| `FORBIDDEN` | Role not allowed | "You do not have access to this action." | 403 |
| `NOT_FOUND` | Record missing (actions only; pages use `notFound()`), or the action's module is off (M20) | "User not found."; "This is not available in this workspace." | 404 |
| `CONFLICT` | Uniqueness, a reference, or a state that forbids it | "This account is disabled. Enable it first." | 409 (the mobile API sends code `CLOSED`) |
| `LOCKED` | The class's marks are locked | "Marks for this course are locked." | 423 |
| `CLOSED` | Outside an allowed time window | "This assessment closed at 5:00 PM." | 409 |
| `RATE_LIMITED` | Too many attempts | "Too many attempts. Try again in 10 minutes." | 429 with `Retry-After` |
| `INTEGRATION` | An outside system failed | "Object storage is unavailable. Try again in a minute." | 502 |
| `INTERNAL` | Unexpected; logged with an `errorId` | "Something went wrong. Reference: <errorId>" | 500 |

- A Zod failure returns the first form-level message (else "Please correct the highlighted fields.") and each field's messages under its name. A rejected CSV returns `csvRejected(rows)`: VALIDATION, "Nothing was saved. Fix the rows below in your file, save it, and choose it here again.", the rows under `file`.
- **Where to go next:** a create the person should open next returns `{ next: '/path' }` as its `data`; `FormDialog` shows success, closes, then navigates. Edits return nothing and call `refresh()`. Only sign-in, password reset and sign-out redirect, and the superadmin leaving a workspace: the page an action was sent from is drawn again with its answer, for who the viewer is by then, and would find nothing there.

### 4.2 Shared input primitives

| Name | File | Definition |
|---|---|---|
| `objectId` | `common.ts` | 24 hex characters ("Invalid id") |
| `page`, `pageSize` | `common.ts` | `page`: a coerced integer 1–10,000, default 1. `pageSize = 10`; never more than 100 a page |
| `richText`, `RichTextDoc` | `common.ts` | The editor's hidden JSON, ≤ 100 KB; only StarterKit's nodes and marks, else "Unsupported content."; a document without text becomes `null`. DAL reads parse stored documents with `RichTextDoc` |
| `istDate`, `istTime`, `istDateTime` | `common.ts` | `YYYY-MM-DD` (a real date), `HH:mm`, `YYYY-MM-DDTHH:mm`, read as IST: the action converts with `istDateToDate` or `parseIstLocal` (`lib/domain/time.ts`) |
| `marks` | `common.ts` | A coerced number 0–1000; the action rounds with `roundHalfUp(x, 2)` |
| `ids[]` | — | `z.array(objectId).max(n)` with the `name[]` convention |
| `Email`, `Password`, `NextPath` | `auth.ts` | Trimmed lower-case email; 10–128 characters; a path on this site (one leading `/`, no `//`, no backslash, no spaces, ≤ 500) |
| `BRAND` | `common.ts` | `BRAND.product`, `BRAND.legal` name the product and its publisher. Roles are the workspace's (`lib/schemas/permissions.ts`, M19) |

From M19: workspace roles and permissions (`lib/schemas/permissions.ts`) replace the fixed roles.

### 4.3 Route handlers

For callers outside our UI, and for what of our own cannot be an action (its row says why). Each answers with a status, never `ActionResult`: read the raw body once, verify a signature before parsing, validate with Zod, answer fast and enqueue the rest, never return internal error text.

| Route | Method | Caller | Auth | Answers | Effect |
|---|---|---|---|---|---|
| `/api/health` | GET | Load balancer, uptime monitor | none | `200 { ok, mongo, redis, mongoMs, redisMs }`; `503` naming the failing part | Pings MongoDB and Redis with a 2 s timeout; nothing else |
| `/api/health/platform?key=` | GET | The monitor outside (M26 P4) | `HEALTH_KEY`, compared in constant time | `200 { ok: true, problems: [] }`; `503 { ok: false, problems }`, one line each; `404` without the key, or where none is set | What is wrong (`platformProblems`, `lib/domain/health.ts`): a queue without a worker or standing still, failed jobs, errors, an order or a complaint that waits, a full disk. It names no person and no workspace. The same lines are on `/platform/health` |
| `/api/beacon` | POST | `sendBeacon` | session | `204`, `400`, `401`, `403` (it says where it comes from, and that is not this very host: M25), `404`, `429` | `Beacon` (`lib/schemas/content.ts`): `{ kind: 'video', lessonId, ranges ≤ 50 }` or `{ kind: 'live', sessionId, focusedSec ≤ 120 }`; updates progress, focus and daily engagement counters |
| `/api/uploads` (M22b) | POST | The browser that sends a lesson's video | session | `200`: `{ key, left }` after `start` and `finish`, `{ urls }` after `links`, `{}` after `drop`; `400`, `401`, `403`, `404`, `409`, `429`, `502`, each with `{ message }` | One step of an upload in parts (`UploadStep`; `lib/data/uploads.ts`); each asks again whether the person builds the course. Not an action: an upload may run for hours, a page opened before a deploy can no longer call one, and each action makes the browser forget the pages it holds |
| `/api/files/[...key]` | GET | Links, `<video>`, `<img>` | session | `302` to a presigned GET with `Cache-Control: private, max-age=300`; `404` | Re-checks §4.4's download rule on every request. A lesson's video is served to no one, its frame alone (M22) |
| `/api/covers/[listingId]` (M21) | GET | `<img>` on the pages that sell | none | `302` to a presigned GET with `Cache-Control: public, max-age=300`; `404` | The cover of a page on sale, of a workspace that is active and sells; of no other (`coverFor`) |
| `/explore/go/[listingId]` (M21) | GET | A card of the marketplace | none | `302` to the page on its workspace's address with `?m=<sealed note>`, through `/hop` there for someone signed in on the main site; `302` to `/explore` for a page not on sale | The address comes from the listing's own workspace, never from the request (`marketLink`). `proxy.ts` keeps the note in the address's cookie `aak_market` and drops `m` |
| `/robots.txt`, `/sitemap.xml` (M25) | GET | A search engine | none | `200`, by the host asked: on the main site the marketplace and the legal pages; on an address that sells, its page and its pages on sale. Everything refused, and an empty list, on any other host and while selling is not open | Reads the host and the store's gate (`getStoreState`); an address's list is `getSitemap`. Nothing in either names a person |
| `/api/video/[lessonId]/[playlist]` (M22) | GET | A video's player: `hls.js`, a phone's own, the student app's | session; the app's sealed ticket; none for a free preview | `200` a list of the video's qualities or of one's pieces, `private, no-store`; `400`, `403`, `404`, `429` | Counts the device for a learner. Access is asked again at every list (`getPlayback`); the pieces are links to storage that end one after another |
| `/api/video/playing` (M22) | POST | The same player, every 30 s | the playback's id | `200 { playback: 'ok' \| 'stopped' }`; `400` | One trip to the Redis beside the server: hears from the device, and tells it when another took its place |
| `/api/video/[lessonId]/picture` (M22) | GET | The free preview's player, before Play | none | `302` to a presigned GET with `Cache-Control: public, max-age=300`; `404` | The frame of a free preview of a page on sale, once its video is ready; of no other lesson (`previewFor`) |
| `/api/webhooks/live` | POST | Live engine | engine signature | `200`; `401` bad signature | Presence, room ends (queues the attendance finalize), recordings; removes a removed student who comes back |
| `/api/webhooks/payments` (M21) | POST | The payment gateway | `X-Razorpay-Signature` over the raw body | `200` for every signed event, acted on or not; `401` bad signature; `404` when the gateway is not set up; `500` when a write fails, so the gateway sends it again | `order.paid` marks the order paid (`markPaid`: once, whatever else also confirms it) and queues `compute/storeFulfil`; `payment.failed` is noted on the order; `refund.processed` and `refund.failed` settle the refund the order holds. Answers within the gateway's 5 seconds: nothing is given in the request |
| `/api/webhooks/mail` (M26) | POST | Amazon SNS, for Amazon SES | Its signature over the message's fields, by a certificate fetched from Amazon alone, and our own topic (`MAIL_TOPIC_ARN`) | `200`; `401` when it is not theirs or not our topic; `404` without a topic; `500` when a write fails, so it is sent again | An address that bounced for good is marked on its memberships; one that called an e-mail spam gets no more reminders (`lib/data/bounces.ts`) |
| `/api/webhooks/github` | POST | GitHub App | `X-Hub-Signature-256` | `200`; `401` bad signature; `404` when GitHub is not set up | A push to a linked repository queues `sync/githubProject` |
| `/api/auth/github/callback` | GET | GitHub OAuth | session and sealed `state` (or a sealed app `state` alone) | `302` to `/profile?github=<result>` | Links the GitHub account after checking `sessionVersion` |
| `/api/mobile/v1/*` (64 routes) | as listed | The student app | bearer token (sign-in and passwords excepted) | JSON; errors `{ code, message, fieldErrors? }` with §4.1's statuses | The same DAL functions and writes as the page each mirrors (`lib/mobile/route.ts`) |

From M19: the mobile token carries its workspace, and each callback finds its workspace as `milestones/M19-workspaces.md` §9 lists.

### 4.4 Upload purposes and limits — `lib/schemas/uploads.ts`, `createUpload` in `app/(app)/actions.ts`, `lib/data/uploads.ts`

The server builds the key, `<workspaceId>/<purpose>/<contextId>/<userId>/<uuid>.<ext>`, with the extension from the content type, never the file name; `createUpload` answers `{ key, url }` (a presigned PUT). A lesson's video goes in parts through `/api/uploads` instead (M22b §4).

| Purpose | Who may upload | Types | Max | Who may download (`/api/files`) |
|---|---|---|---|---|
| `lesson-video` | `requireBuilder` on the class | MP4, MOV, WebM | 10 GB, in parts (M22b) | No one: it plays in pieces (`/api/video`). Its frame: staff of the class; its learners once the lesson is published |
| `lesson-doc` | `requireBuilder` | PDF | 50 MB | The same (a lesson's file or its notes) |
| `lesson-thumb` | `requireBuilder` | JPEG, PNG, WebP | 2 MB, cropped to 1280 × 720 | The same |
| `offering-cover` | `requireTeach` | JPEG, PNG, WebP | 2 MB, 1600 × 640 | Whoever reaches the class |
| `workspace-logo` (M20) | `workspace.settings`, the workspace as context | JPEG, PNG, WebP | 1 MB, cut to 512 × 512 | Anyone signed in to the workspace, through `/api/files`; anyone, through `/api/address/logo` at the workspace's address (a link of ten minutes) |
| `site-picture` (M25) | `site.manage` where the workspace has the module `site`, the workspace as context | JPEG, PNG, WebP | 2 MB, cut to 1600 × 900 | Whoever has `site.manage` there, through `/api/files` (the editor shows a draft's pictures); anyone, through `/api/address/picture/<uuid>` at the workspace's address or own domain, for a picture the published landing page uses and no other (a link of ten minutes) |
| `syllabus` | `requireCourseEditor` | PDF | 20 MB | Any staff role; a learner of a class of that course |
| `submission` | The taker, own attempt in progress | PDF, JPEG, PNG, HEIC | 25 MB each, ≤ 10 an answer | The taker; the assessment's staff |
| `proctor-snapshot` | The taker: own running attempt on a camera test, < 240 an attempt | JPEG | 300 KB | The assessment's staff only, never the person in it |
| `test-file` | Nobody: the `makeTestFile` job | PDF, XLSX | 200 MB | Current key only: the staff; a scorecard or certificate also its person |
| `export` (M24) | Nobody: the `makeExport` job | CSV, XLSX | 50 MB | Whoever asked for it alone, while they may still see what is in it. It goes after 7 days |
| `payout-file` (M21) | Nobody: the `storePayouts` job | CSV | 20 MB | The superadmin alone, and only a file some payout names: it lists account numbers in full. Its key's workspace is the platform's own id (`PLATFORM_FILES`, 24 zeros) |
| `certificate` (M21) | Nobody: the `courseCertificate` job | PDF | 5 MB | The key the enrolment itself names (`enrollments.certificate.fileKey`), while the enrolment is active: its learner, in whatever workspace they are signed in, and the course's staff in theirs |
| `invoice` (M21) | Nobody: the `storeInvoice` job | PDF | 5 MB | The key the document itself names (`invoices.fileKey`): whoever paid, in whatever workspace they are signed in, and the superadmin. Not the workspace that sold: the invoice is between the buyer and the platform |
| `live-recording` | Nobody: LiveKit Egress | MP4 | 20 GB | A saved recording: whoever reaches the class; a meeting's hosts and members |

"Staff of a class" are admins, its teachers and assistants, and whoever oversees its department. An action that consumes an upload accepts the key only if its purpose, context and user (`parseKey`) are its own, and a lesson's video only by the record of its upload, which says that the store has all of it and what type and size it is (`takeVideo`); `/api/files` refuses a key of another workspace. A display name passes through `sanitizeFileName` (`lib/domain/uploads.ts`: no separators or control characters, ≤ 120).

### 4.5 Jobs — `lib/queue.ts`, `lib/schemas/jobs.ts`, `worker/`

Queues, their jobs and the schedulers: `02-ARCHITECTURE.md` §11. Concurrency per process: `mail` 10 and at most `MAIL_PER_SECOND` jobs a second (M26; the mail service's own limit for the account), `compute` 4, `sync` 2 with at most one job a second, `media` 1. Every queue tries a job 5 times with exponential backoff from 30 s (`sync` from 60 s) and keeps 1,000 finished (`sync` 2,000) and 5,000 failed jobs. Schedulers are registered on every worker start with `upsertJobScheduler(<job name>, { pattern, tz: 'Asia/Kolkata' }, { name, data })`: BullMQ 6 names a scheduler after its job.

- Every payload has a Zod schema in `lib/schemas/jobs.ts`; the consumer parses first. An invalid payload fails the job with the Zod error, shown under Settings, **Background work that failed**; it is never retried into success.
- Every job is idempotent with a deterministic id: `-` separators, never `:`, never a bare integer (BullMQ 6 rejects both). A duplicate id is ignored, and the returned job echoes your payload while the stored one keeps the first: never rely on the returned payload. A minute bucket, `Math.floor(now / 60000)`, folds repeats inside one minute.
- **Work it out again** (`queueRecompute`): a waiting job does nothing; a finished or failed one is removed and added again; a running one gets a follow-up `<id>-<ms>`; a 5 s delay gathers a burst.
- Mail fans out one `mail/send` per recipient in chunks of 500; push goes in jobs of up to 500 people, sent 100 tokens at a time. A fan-out that may run again (an announcement, a test given: `queueTestGiven`) looks for each reader's notice first, so nobody is told twice.
- On `SIGINT`/`SIGTERM` the worker closes its workers, disconnects MongoDB and exits.

| Job | Id |
|---|---|
| `mail/send` | `mail-<ref>`: `mail-reset-<userId>-<minute>`, `mail-invite-<userId>-<minute>`, `mail-otp-<otpId>-<ms>`, `mail-test-invite-<linkId>-<base64url email>-<day>`, `mail-plan-<offeringId>-<version>-<studentId>`, `mail-meeting-…` per recipient |
| `mail/fanout` | `<kind>-<id>[-<version>]`, such as `invitation-<firstUserId>-<minute>`; M20's `announce-<announcementId>`, whose e-mails are `mail-ann-<announcementId>-<studentId>`; M20b's `test-given-<assessmentId>-<time>`, whose e-mails are `mail-test-given-<assessmentId>-<userId>`, `test-chance-<chanceId>`, which sends no e-mail, and `test-tomorrow-<assessmentId>`, whose e-mails are `mail-test-tomorrow-<assessmentId>-<userId>` |
| `mail/push`, `mail/pushSend` | none; then `push-<pushJobId>-<n>` |
| `media/packageLesson`, `media/deletePackage` (M22) | `pack-<file uuid>-<ladder>`, one however many lessons hold the file, behind new uploads (priority 10) when the hourly `compute/packageSweep` adds it; one that ended makes way when a lesson waits for its file again; `unpack-<file uuid>-<ms>`, 12 hours after a lesson stopped playing the file or the ladder |
| `compute/expireTags` (M22) | none: the cache marks a worker away from the site cannot reach |
| `compute/releaseFiles` (M23) | `release-<file uuid>-<ms>`, ten minutes after a lesson let its files go |
| `compute/runInvite` (M23) | `invite-<inviteId>`; removed as soon as it ends, as it carries the people of a list |
| `compute/finalizeLiveSession`, `compute/gradeCode` | `live-final-<sessionId>`, `code-<submissionId>` |
| `compute/testStats`, `internalMarks`, `attainment`, `courseCompletion` (M20), `remark`, `seriesSummary` (M20b), `packPaper` (M20c); `sync/githubProject` | `stats-<assessmentId>`, `ce-<offeringId>`, `att-<offeringId>`, `completion-<offeringId>`, `remark-<assessmentId>`, `series-<seriesId>`, `pack-<assessmentId>`; `gh-<projectId>` (work it out again). A test that draws from a bank is also packed ten minutes before it opens: `pack-<assessmentId>-<opensAt ms>`. A teacher's minutes, message or end (M20c) is packed without the five seconds' wait. A class's attainment is worked out once more when its survey closes by its day (M24): `att-<offeringId>-survey-<closesAt ms>` |
| `compute/decideLate` (M27) | `late-<assessmentId>-<when it was pressed, in ms>`; run again, it finds those already decided no longer waiting |
| `compute/storeFulfil`, `compute/storeSweep`, `compute/storeInvoice` (M21) | `fulfil-<workspaceId>-<orderId>`; `storeSweep-<workspaceId>-<quarter hour>`, one a workspace a run; `refund-<workspaceId>-<orderId>` (`compute/storeRefund`); `payouts-<day>` (`compute/storePayouts`, the platform's own job, one try), whose e-mails are `mail-payout-<payoutId>`, and a bank change's `mail-bank-<workspaceId>-<ms>-<userId>`; `invoice-<workspaceId>-<orderId>` and `credit-<workspaceId>-<orderId>`, whose e-mails are `mail-receipt-<orderId>` and `mail-refund-<orderId>`; an order one person paid for another gets `mail-gift-<orderId>` to the learner when it is fulfilled. A failed invoice job is tried again when it is asked for again; `cert-<workspaceId>-<enrollmentId>` (`compute/courseCertificate`, asked for once, when the course is finished), whose e-mail is `mail-cert-<enrollmentId>` |
| `compute/refundWorkspace` (M21) | `refundWorkspace-<workspaceId>-<run>-<ms>`; each run asks for the next while fifty orders were found |
| `compute/reminderCheck`, `compute/reminderDigest` (M23) | `reminderCheck-<workspaceId>-<five minutes>`, `reminderDigest-<workspaceId>-<IST day>`, one a workspace a run where something is due; their `mail/fanout` jobs are `live-soon-<sessionId>-<ms>`, `test-open-<assessmentId>-<ms>` and `run-day-<offeringId>-<IST day>[-<after>]`, whose e-mails are `mail-day-<offeringId>-<IST day>-<userId>` |
| `compute/accessNotice` (M21) | `accessNotice-<workspaceId>-<IST day>`, one a workspace a morning; the scheduler's own run names no workspace |
| `compute/moveRecords` | `move-<membershipId>-<ms>`; added inside the transaction that records the move, and run 3 s later |
| `compute/engagementSnapshot` | `eng-<offeringId>-<IST day>` |
| `compute/makeTestFile` | `file-<fileId>-<requestedAt ms>`; 3 tries, 10 s apart |
| `compute/makeExport` (M24) | `export-<exportId>`; 3 tries, 10 s apart |
| `compute/draftQuestions` | `draft-<userId>-<ms>`; one try, since a retry would save the drafts twice |
| `compute/lockOffering`, `compute/gradeSheets` | `lock-<runId>-<offeringId>`, `gs-<runId>` |
| `compute/termClasses`, `compute/seatStudents` (M24) | `classes-<runId>`, the run (`SyncRun`) of the person who asked; none: it works from what is true when it runs, 500 students a job |
| `compute/liveControl` | none, each control its own job; 3 tries, 2 s apart |
| `compute/takenOut` (M20c) | none: each is of its own moment. One a test, or one for every 500 people. Only where the edge service is set up |
| `compute/ingestSittings` (M20c) | its scheduler's own, every 5 s (`{ every: INGEST_MS }`); one try, kept in neither set: the next run does what this one did not. Only where the edge service is set up |

Every job added inside a workspace carries `workspaceId` (stamped by `lib/queue.ts`). Ids are built from record ids, which are unique on the platform, joined with `-`: BullMQ 6 rejects `:`. A sweep's per-workspace job is `<name>-<workspaceId>-<run>`. M20: a job of a module the workspace does not have is skipped (`runInWorkspace`, `worker/gate.ts`: logged as `job.skipped`, completed, never retried), and a sweep visits only the workspaces that store one of its modules (02 §10).

### 4.6 Notification kinds — `lib/models/notification.ts`, `notify` in `lib/data/notify.ts`

`notify(userIds, { kind, title, href, lessonId? })` drops repeats, cuts a title longer than 160 characters, inserts in chunks of 1,000, sets `expiresAt` 90 days ahead, 7 for a reminder (`live.soon`, `test.open`) (a TTL index) and queues one `mail/push` per 500 recipients. Results and grade sheets are in-app notices only. The bell opens the newest eight in a panel (UX-13): `listRecentNotifications`, read once per request in the shell's live `Bell` region with the number unread, which is counted on its own only for someone with eight or more. `/notifications` searches the older ones. A kind's name and picture are a row of `NOTICE` (`components/notification-list.tsx`), and the modules it comes from a row of `NOTICE_MODULES` (`lib/models/notification.ts`); a new kind needs both. Where a workspace has no courses, its notices whose every module needs courses (`aboutCourses`, `lib/domain/modules.ts`) are left out of the bell, the page and the count (M20b Q8). `video.ready` goes to whoever uploaded a draft lesson's video once it is ready to stream (`worker/jobs/media.ts`), and the notice itself can publish that lesson.

| Kind | To | When | `href` |
|---|---|---|---|
| `plan.requested` | The class's teachers | A class goes active without a published plan; (M24) a term's classes are opened together: once a teacher, for all of theirs | `/courses/<id>/plan`; `/courses` |
| `plan.published` | Its learners (also emailed) | The plan is published | `/courses/<id>` |
| `assessment.published`, `assessment.dueSoon`, `results.published` | Its learners; those who have not handed in (closes within 24 hours); those who handed in | Published; due soon; results out | the assessment |
| `bank.drafted` | The teacher who asked | AI drafts were saved, could not be used, or could not be made | the bank, or the test's builder |
| `live.scheduled`, `live.changed`, `live.cancelled`, `live.started` | The class's learners | A live class is scheduled, changed, cancelled or started | `/courses/<id>/live/<sessionId>` |
| `task.assigned` | The assignee | A project task is assigned | the project |
| `gradeSheet.published` | Learners in the term | Grade sheets are published | `/results` |
| `meeting.invited`, `meeting.changed`, `meeting.cancelled`, `meeting.started` | People invited, not the host who acted | A meeting is scheduled or they are added; changed; cancelled; started | `/meetings/<id>` |
| `announcement.posted` (M20) | The course's active students | A teacher posts an announcement | `/courses/<id>?announcement=<announcementId>` |
| `course.enrolled` (M20) | An account that already existed, added by a teacher; (M21 STO-22) whoever a course was bought for by someone else, "Meera gave you Physics Basics", also e-mailed where they have an e-mail. A test or a series bought for someone else tells them the same way as `test.given` | Added to a course by e-mail; an order one person paid for another is fulfilled | `/courses/<id>`; the test's or the series's page |
| `notice.posted` (M20) | The workspace's students, or those of its chosen groups (each once) | A notice of the workspace is posted | `/home?notice=<announcementId>` |
| `question.asked`, `question.answered` (M20) | The course's teachers and assistants; who asked | A question under a lesson; its answer | the lesson, `?question=<questionId>` |
| `test.given` (M20b T4; also e-mailed), `test.corrected` (T5), `test.tomorrow` (T8; also e-mailed) | Those a published standalone test is given to: everyone, its groups, or people named, each once; those a second chance names and the members of its groups, each once for that chance, by the notice alone (T6); everyone who can take a standalone test that opens the next day in India (those it is given to, those a link let in, those a published series that holds it is given to), each once, told to sign in today; those whose total a correction changed, once results are out | Published, or who takes it changed; six in the evening of the day before; marked again | the test |
| `test.late` (M27) | The student whose late answers were decided on; where the test's own rule counted them, only once results are out | Counted, or left out | the test |
| `certificate.issued` (M21; also e-mailed) | The learner who finished a course, where the workspace sells | The certificate's file is stored, once | `/courses/<offeringId>` |
| `live.soon` (M23) | The run's active students | Within 15 minutes of a live class's start; again when it moved | `/courses/<id>/live/<sessionId>` |
| `classes.done` (M24) | Whoever asked for a term's classes, or gave them a marking policy; whoever changed a section that some student's classes could not follow | The classes are made, taken away or have the policy, or that stopped halfway; those students were found | the term's classes; the policy; `/people?seats=<runId>` |
| `survey.opened` (M24) | The class's active students | Its teacher opens the survey at the end of the course | `/courses/<id>` |
| `export.finished` (M24) | Whoever asked for a file | It is ready, or could not be made | The screen they asked on, with its window open |
| `test.open` (M23) | Everyone who can take the test | It opened, and it had been published before; again when its opening moved | the test |
| `access.ending` (M21) | The learner whose paid access to a course, a test or a series closes within a week | The morning's `accessNotice` job, once for each end | `/courses/<offeringId>`, the test's page or `/tests/series/<seriesId>` |

### 4.7 Settings registry — `lib/schemas/settings.ts`, `lib/data/settings.ts`

The platform's own settings for selling (M21) are a registry of the same shape, `PLATFORM_SETTINGS` in `lib/schemas/store.ts`, read by `getPlatformSetting(key)` (`lib/data/platform-settings.ts`, tag `platform:<key>`) and written only by the superadmin; the seller, the grievance officer, the tax and the policies have no defaults, and `getStoreState()` keeps the store closed while one is empty.

Every key has a Zod schema with defaults; `getSettings(key)` returns `Schema.parse(stored ?? {})` from a cached read tagged `settings:<workspaceId>:<key>` (`cacheTags.settings`); one document per workspace and key (`{ workspaceId, key }`). A key is a section of `/settings` (`04-UX.md` UX-11): its values as text, and Edit, a modal with a labelled field per value, its help and the recommended value, never raw JSON. What each section shows and which control changes it is the typed table `FORMS` in `app/(app)/settings/forms.tsx`; a new key needs its row there. Marking policies are records of their own, below the table. `saveSettings` (`app/(app)/settings/actions.ts`) parses with the key's schema, saves and audits `settings.updated` in one transaction, then expires the tag; a key of a module the workspace does not have is refused as not found (`settingsOn`). Secrets are never settings. The page reads only the section it shows (`getSettingsPage`), and `renameWorkspace` changes the workspace's name (audited `workspace.renamed`). The sections' names and help are in plain words in the registry.

| Key | Fields (default; range) |
|---|---|
| `lessons` | `completePct` (90): a lesson counts as done at this share watched |
| `video` (M22) | `devicesAtOnce` (2; 1–5): how many devices play one learner's videos at once; `hd` (no): videos are made in 720p too |
| `attendance` | `liveThresholdPct` (75): the share of a live class that counts as present |
| `attendanceRule` (M24) | `minPct` (none; 1–100, or empty for none): a student of a credit class below this share of its live classes is shown as short of attendance. It counts for every class at once and changes no mark. Shown where `structure` and `live` are on |
| `codeRunner` | `languages` (keys of the runner's six: `c`, `cpp`, `java`, `javascript`, `python`, `sql`; all six until a workspace unticks some, at least one; a list stored before M20d as `{ key, label, runnerId }` is read by its keys), `runCooldownSec` (3; 1–60) |
| `proctoring` | `snapshotRetentionDays` (90; 7–365) |
| `ceTrend` | `window` (6; 3–12), `minPoints` (3; at most `window`), `slopeThreshold` (2; 0.5–20 in steps of 0.5) |
| `projects` | `lastMinuteHours` (48; 1–168), `hugeCommitLines` (1000; 100–100,000), `messageStopWords` (up to 50) |
| `attainment` | `targetPct` (60), level thresholds 70 / 60 / 50, `internalPct` (50, steps of 5: how much of a course outcome's level its tests and assignments are, the rest being the exam), `directPct` (80, steps of 5: how much of a programme outcome's value the marks are, the rest being the students' survey), `surveyDays` (14, 1–60: how long a new survey is open), `defaultTargetLevel` (2) |
| `engagement` | `windowDays` (28), weights 30 / 20 / 25 / 15 / 10 (attendance, video, timeliness, practice, activity), `highBand` (70), `mediumBand` (40), `trendDelta` (10) |

**Marking policies** (M24; `lib/schemas/marking.ts`, the collection `markingPolicies`, at most 50 a workspace) say how a university marks and whom each of them is for: the batches that began in `fromYear` or later (empty: every batch), of the programmes and courses it names (none: all). `policyFor` (`lib/domain/marking.ts`) gives a class the one that names its course, else its programme, else one for all, and of those the one that begins last. Its `rules`:

| Rules | Fields |
|---|---|
| each of `theory`, `practice`, `project` | `parts` (1–8): `key` (made from the name once, unique in the policy; tests and typed marks are kept under it), `name`, `max`, `source` (`assessments`: tests that count toward it; `entered`: typed; `attendance`; `reviews`: a project's), `best` (how many of a student's best results count), `bands` (the steps of attendance). `externalMax`: what the exam counts for, 0 where there is none; with the parts it makes 100. `paperMax`: what its paper is marked out of, where that is another number. `pass`: the least per cent in the `internal` marks, the `exam` and both `together`, or none |
| `rounding` | the course's percentage `up`, to the `nearest` whole number, or kept at two decimals (`none`) |
| `grades` | `scale` (2–12 grades, the last from 0 %), `absentGrade`, `absentPoints`, `showSgpa` |

`FIRST_RULES` is what a new university starts from. A class with credits keeps its own copy (`offerings.policy`), and every mark of it is worked out by that copy alone, never by the policy as it is today. A class without one has no internal marks and says so; where `evaluation` is on, no class with credits is made while no policy counts for it.

### 4.8 CSV formats — `lib/domain/csv.ts`

UTF-8, a header row, commas; parsed with papaparse, a BOM stripped; empty rows are left out, above the header too; a column is known by the letters and digits of its name, so "Roll No." is `rollno`, and of two with one name the first is read. At most 5,000 data rows unless the table says otherwise. **All or nothing:** if any row fails, nothing is saved and every row error comes back (`{ row, message }`, the row by the number a spreadsheet shows beside it: the header is row 1, and empty rows count). The parsers are pure. Every import offers a sample from `public/samples/` (people at `example.com`), and `lib/domain/csv.test.ts` parses each sample with its parser. `students.xlsx` is the one Excel template (M20): the browser reads it (`readPeopleSheet`, `lib/domain/people-list.ts`), good rows can be added while the others are put right, and no file is sent. Every other list is given to `FileDrop` (M24), as `.xlsx` or `.csv` up to 2 MB: an Excel file is read in the browser and its first sheet sent as CSV, so the parsers below know only CSV.

| File | Where | Columns | Rules |
|---|---|---|---|
| People | **Import from a file** on `/people` (M19 T8) | `email,name,role` (`name` and `role` optional) | `role` is a role of the workspace by its name, whatever its case; Student when empty; never Owner, Dean or Head of department (the last two need their part of the workspace, which Edit roles asks). An Individual workspace takes 500 rows. People already here keep their name and role; everyone new with an e-mail is told. Nothing is saved until every row is right, and one try names every wrong one. A column that means nothing here is named in the answer. Audit `member.import` |
| People of a university (M24) | the same, where `structure` is on | the above and `rollno,programme,batch,section,apaar` for students, `employeeid,department` for teachers; only an e-mail or a roll number is needed | A batch is written by its year, with the programme, or by its name. Someone here already is known by e-mail or by roll number, and the row puts their details right; an empty cell leaves what is there. A student without an e-mail signs in with the roll number: the file makes no PIN, slips are printed by batch and section. Each number is one person's here. `matchPeople` (`lib/domain/people-file.ts`) decides, pure. Audit `member.import`, and `member.details` for each person changed, before and after, the APAAR id masked |
| Enrolment changes | **Upload a list** on a class's People tab | "Roll number" or `rollno`, and `action` (`add`, `drop`) | A run holds at most 1,000 or 50,000 enrolments, dropped ones included, and takes nobody by file after its last day (M23 §8.2, §10.1) |
| Question bank | **Import from a file** on a bank | `type,question,options,answer,marks,negative,difficulty,topic,bloom,cos` | ≤ 500 rows. `type`: one answer, several answers, true or false, number, written answer (or `mcq`, `msq`, `true_false`, `numeric`, `text`). Options 2–8 split by `\|`; `answer` an option number (several `1\|3`), `true`/`false`, or a number with an optional margin (`3.14 ± 0.01`); `cos` are the course's outcome codes (a personal bank has none) |
| End-semester marks | `/exams/<intakeId>` | `rollno,coursecode,termcode,theoryexternal,practiceexternal,projectexternal` (other columns ignored) | ≤ 10,000 rows. A value is 0 to what the class's paper is marked out of, with ≤ 2 decimals, or `AB`; blank exactly where the class has no such exam (M24), and allowed for a student below its least internal marks, who sits none. Each row matches one active enrolment of the batch, course and term, once, in a class that has a marking policy. One transaction; audit `endsem.imported`, and `endsem.changed` for each student whose marks it replaces |
| Internal marks export | **Make the file** on `/exams/<intakeId>`, made by the worker (M24) | `rollno,name,coursecode,termcode,theoryinternal,practiceinternal,projectinternal,theoryexternal,practiceexternal,projectexternal` | The batch's locked credit classes of the term that have an exam, sorted by course and roll number; marks at 2 dp; external columns left empty to be filled and brought back; ≤ 10,000 rows. Audit `ce.exported` |
| Course progress export (M20) | `/api/exports/course-progress` | `name,email,status,joined_on,steps_done,steps_total,progress_pct,completed_on,last_active`, with `rollno` after `email` where the workspace has the academic structure | Every student of the run, dropped ones included, sorted by name; a run of more than 1,000 students in the order they joined, sent a thousand rows at a time (M23). Dates are IST `YYYY-MM-DD`, blank when there is none; `progress_pct` counts published steps only, at 2 dp (`courseProgress`, `lib/domain/completion.ts`). Built by `buildCourseProgressCsv` |

A meeting invitation is an RFC 5545 `.ics` built by `lib/domain/ics.ts`, one attendee per file so no address reaches another person; `lib/domain/ics.test.ts` holds its vector.

## 5. Security

### 5.1 What we protect, and from whom

| Asset | Threat | Main control |
|---|---|---|
| Marks, attendance, grade sheets | A learner changing records; a teacher editing outside their class; silent edits after export | Role and record checks in every action; locks; the audit log (§5.5) |
| Answer keys, hidden test cases | Takers reading them from the page, the network or the bundle | Learner DTOs strip them, proved by a test (§5.9) |
| Personal data and submissions | Other learners, the public, vendors | Scoped queries; a private bucket; short presigned URLs; the AI data policy (§5.11) |
| Accounts | Password guessing, session theft | argon2id; rate limits; an httpOnly sealed cookie; session versions |
| Secrets | Leaking into the bundle or logs | Server env only, no `NEXT_PUBLIC_`; the bundle scan (§5.6) |
| Online tests | Cheating | Server-side timing and grading; proctoring when a test turns it on (§5.10) |

From M19: one workspace's data must never reach another; the tenant plugin fails closed, and isolation tests cover every DAL function (`isolation.test.ts`) and every handler under `app/api` (`isolation-routes.test.ts`, M26): a new one without a case, or a written reason, fails them.

### 5.2 Data scoping rules

Two checks, always both: the permission (`action({ can })`, `requireViewer(can)`) and the record (`lib/auth/access.ts`). A class's access, from `offeringAccess`:

| Access | Who | Allows |
|---|---|---|
| `manage` | `courses.manage` within the viewer's scope: an admin everywhere, a head of department in their department | Everything in the class (`requireTeach`) |
| `oversee` | `courses.view` within the viewer's scope: a dean in their school's departments | Read |
| `teach` | Listed in the class's `facultyIds` | Everything in the class (`requireTeach`) |
| `assist` | Listed in `assistantIds` | Day-to-day work (`requireInstructor`), not set-up or marks |
| `learn` | An active enrolment in a class that is not a draft | Their own records only |

| Data | Learner | Teacher, assistant | Head of department, dean | Admin |
|---|---|---|---|---|
| Classes | Enrolled, not a draft | Their own | Their scope's | All |
| Lessons, assessments | Published lessons; assessments not in draft | All of the class | All (the dean reads; the head of department changes) | All |
| Submissions, attendance, internal marks, progress | Own | The class's | The class's (the dean reads; the head of department changes) | All |
| Engagement | Never shown | The class's | The class's | All |
| End-semester marks, grade sheets | Own, once published | — | Their scope's batches, read only (`evaluation.view`); with `evaluation.manage`, also changed | All |
| Standalone tests | Those a link let them into; own attempts | Their own (manage) | — | Their own (manage) |
| Proctoring records | Own warning count and messages, never own snapshots | Tests they manage | Read | All |
| Meetings | Its hosts and members only, whatever the role, admins included | | | |
| Users | Self | Students of their classes (name, roll number, email) | Users of their departments | All (`members.view`) |
| Catalogue courses | Through a class | Read all; edit where they coordinate or teach a run | Read | All |

- Filter **inside the query**, never by filtering results in JavaScript. Never accept a `studentId` from a learner: use `viewer.id`. Never trust a hidden field for ownership: re-check the `offeringId` a form sends.
- An assessment's access comes from the assessment (`assessmentAccess`: `manage`, `help`, `oversee`, `take`; for a taker of a standalone test also `given`, false for someone no longer among those it is given to, and `chanceOnly`, true for someone in it only because a second chance names them, who has that chance's time and not the test's own). A test series has its own (`seriesAccess`: `manage` for whoever made it while they may make tests, and for `tests.manage`; `take` for those a published one is given to; `requireSeries` for its actions); a page under a class 404s for another class's assessment. A `candidate` reaches only their granted tests and their own results.
- A catalogue course is edited by its coordinator, the teachers of its runs and whoever runs every course (`requireCourseEditor`); anyone else gets FORBIDDEN and sees no Edit button. Its coordinator is chosen by whoever runs every course.

From M19: every tenant-owned record carries `workspaceId`; a query outside `withWorkspace` or the request's scope throws `NoWorkspace`, and only allow-listed functions run in `acrossWorkspaces`. Inside a course, access still comes from the course; a scoped membership limits a permission to its schools, departments or batches (`02-ARCHITECTURE.md` §9).

### 5.3 Rate limits — `lib/rate-limit.ts`

`limit(name, subject, max, windowMs)` counts in Redis (`rl:<name>:<subject>:<window>`), throws RATE_LIMITED with `retryAfterSec`, and returns `refund()` for a success that should not count. `clientIp()` takes the first `X-Forwarded-For` entry. **The rule:** the origin proxy accepts connections only from Cloudflare and sets the client address from `CF-Connecting-IP`, replacing any `X-Forwarded-For` a client sent. **Today's deployment does not meet it:** Cloudflare appends to `X-Forwarded-For`, so a client can choose its own first entry and slip past every per-address limit. M26 puts the rule in place (`milestones/M26-launch.md` §11).

| Names | Subject | Limit | Guards |
|---|---|---|---|
| `login`, `login-ip` | email; IP | 5 and 30 per 15 min; a success refunds `login` | Sign-in on the web, on test links and in the app |
| `reset`, `reset-ip` | email; IP | 3 and 20 per hour | Forgot password, web and app |
| `guest-link`, `guest-email`; `guest-access`, `guest-verify-ip` | IP and link, email; IP and link, IP | 300 and 5 per 15 min; 60 **wrong** per 15 min each (and 5 tries a code) | Guest registration and codes; access codes and code checks. A class shares one network, so a right answer gives its slot back |
| `meeting-passcode`, `meeting-passcode-ip` | link; IP | 10 and 30 per 15 min; a right passcode refunds | Joining a meeting by link |
| `order`, `order-ip` (M21) | user; IP | 10 per hour; 30 per hour | Placing an order at a checkout: card testing on cheap pages, and guessing coupons |
| `coupon-ip` (M21) | IP | 20 per 15 min | Asking the price with a coupon, signed in or not |
| `refund` (M21) | user | 5 per day | A learner asking for their money back |
| `reviews-ip` (M21) | IP | 120 per 15 min | Reading further pages of a page's reviews, signed in or not |
| `review`, `review-report` (M21) | user | 10 per hour each | Writing or changing a review; reporting one |
| `bank-change` (M21) | workspace | 3 per day | Changing the bank account payouts go to |
| `join`, `join-ip` (M20) | user; IP and link | 30 per hour; 300 per 15 min | Joining a course by its link (a class joins from one network) |
| `announce` (M20) | course | 10 per day | Announcements |
| `notice` (M20) | workspace | 10 per day | Notices to everyone or to groups |
| `lesson-question` (M20) | user and course | 10 per day | Questions under a lesson |
| `meeting-resend` | meeting and person | 3 per hour | Sending an invitation again |
| `test-invite` | user | 20 per day, ≤ 500 addresses each | Test invitations |
| `domain-check` | workspace | 1 per minute | "Check now" on a workspace's own domain (M25) |
| `site-request` | workspace | 1 per day | Asking for the own-domain add-on (M25) |
| `site-save` | person | 60 per minute | The landing page's editor saving its draft as it is changed (M25) |
| `test-correct` (M20b) | test | 20 per day | Putting a question right, and taking that back |
| `series` (M20b) | workspace | 50 per day | New test series |
| `upload`; `snapshot` | user | 60 per hour; 4 per minute (and 240 an attempt) | `createUpload`, and a video that begins (`startVideo`, M22b); camera snapshots, not counted in `upload` |
| `upload-step` (M22b) | user | 600 per hour | The steps of a video's upload (`/api/uploads`): 10 GB takes about 30 |
| `upload-day` | workspace | 50 GB a day (`WORKSPACE_DAY_BYTES`), of the sizes asked for | `createUpload` (M26) and `startVideo` (M22b); never a test's answers or photos |
| `autosave`, `proctor`, `monitor-message` | user | 60, 30 and 30 per minute | Saving answers; proctoring beats; live monitor messages |
| `code-run-wait`, `code-run` | user | 1 per `runCooldownSec`; 200 per hour (and each question's run limit) | Running code |
| `test-file` | user | 10 per hour | Files made from results |
| `export` (M24) | user | 20 per hour | Files a university takes out |
| `ai`; `ai-marks` | user | 30 per hour; 120 per hour | Drafting questions, suggesting tags and the outcome map, explaining engagement; suggesting marks |
| `beacon` | user | 120 per 10 min | `/api/beacon` |
| `video-start`, `video-playlist` (M22) | user, or IP signed out | 60 and 300 per 10 min; ten times that for an IP, which many share on mobile data | Opening a video; its lists |
| `internal-marks`, `attainment`, `engagement`; `github-sync` | class; project | 1 per minute | "Work it out again"; a project's sync |

Staff sending a password link (`sendResetLink`, admin and support) is not limited: a person asks, not a script.

### 5.4 Uploads and downloads

- The bucket is private: no public ACL or policy. Its CORS rule allows `GET`, `PUT`, `HEAD` from a page of any origin (`scripts/s3-setup.ts`, since M25): a file is sent and a video's pieces are read from the main site, a workspace's address or its own domain, which is any name, and what lets a request in is never the page it comes from but the signature made for that one request. A presigned PUT lives 300 s, bound to the content type and size; the link for a video's part 6 hours, bound to that part and its size (M22b); a presigned GET 600 s; `/api/files` re-checks access on every request and a browser may reuse its redirect for 300 s.
- Pictures are JPEG, PNG or WebP, never SVG, which can carry script; the browser re-encodes them as JPEG and the server still accepts only picture types.
- Downloads send `Content-Disposition: inline; filename="<ASCII>"; filename*=UTF-8''<encoded name>`. User files are never served from the app's own origin.
- M20b: `/api/files` and `/api/beacon` answer 404 for what belongs to a module the workspace does not have, as its page does: a syllabus, a cover and a lesson's files need `courses`; an answer's file, a camera snapshot and a results file need their assessment's module (`assessmentModule`: `assessments` for a course's, `tests` for a test on its own); a recording needs `live`; a lesson's beacon `courses` and a class's `live`. The public check of a certificate, `/v/<code>`, asks no module (M20b Q7).
- Only the worker writes `test-file/…`, `export/…`, `invoice/…`, `payout-file/…` and `certificate/…` objects. A certificate code is 10 characters from 32 (50 bits); `/v/<code>` shows only what the certificate prints, and at a workspace's address or own domain only that workspace's certificates (M25).

### 5.5 Audit log — `lib/audit.ts`

Every change to a mark, attendance record, scheme, lock or sync is audited, in the same transaction when the change spans documents. Never put answer text, file contents, passwords, tokens or secrets in an entry.

| Area | Actions | Before and after |
|---|---|---|
| Accounts | `user.sessions_revoked`, `user.password_changed`, `user.email_changed`, `user.github_linked`, `user.github_unlinked` | The GitHub login; the e-mail before and after; never the password |
| People and roles (M19 T8) | `member.add`, `member.import` (one per file, with counts), `member.roles`, `member.details`, `member.status`, `member.remove`, `member.ids` (one per list, with the count), `member.pin`, `member.pins` (one per sheet of slips, with the IDs on it), `member.move_asked`, `member.moved` (the records and clashes of each collection), `role.save`, `role.delete`, `workspace.owner`, `workspace.joining`; M20: `group.saved`, `group.deleted`, `group.people`, `notice.posted`, `workspace.renamed`, `workspace.brand`, `workspace.address`, and `workspace.deleted` on the account; M20b: `workspace.modules` by the Owner, who turns `courses` and `tests` on or off (`setUses`), and `uses` on `workspace.create`; T9, by the platform's support: `workspace.create`, `workspace.kind`, `workspace.modules`, `workspace.suspend`, `workspace.restore`, `workspace.enter`, `workspace.leave`, `workspace.transfer_asked`, `workspace.transfer_cancelled` | Roles with their scope and last day, details, status; who took over from someone suspended or removed, and how much; a role's name and permissions |
| Settings | `settings.updated` (entity `<key>_settings`) | The changed fields |
| Catalogue; M20's courses made from a title | `course.created`, `course.updated`, `course.published` (M20), `course.coordinator_changed`, `course.content_changed`, `course.cos_changed`, `course.map_changed`, `programme.outcomes_changed`, `programme.curriculum_changed` | The changed part; a deleted outcome records what it took with it |
| Academic structure (M24) | `structure.added` (one a save, on the workspace, however many rows it had); `school.updated`, `department.updated`, `programme.updated`, `batch.updated`, `term.updated` | What was added and how many were here already, by code or name; of an edit the record before and after |
| Classes | `offering.created`, `offering.dates_changed` (a batch's name and days, M23), `offering.faculty_changed`, `offering.assistants_changed`, `offering.join_link_changed` (M20), `offering.deleted`, `enrollment.changed`, `classes.opened` and `classes.closed` (a term's together, on the term, M24), `run.invited` (a list of students sent to the worker: how many, and from a file or another batch, M23), `plan.published`, `lesson.deleted`, `content.copied` (from which batch, and the counts, M23), `announcement.posted`, `announcement.deleted`, `announcement.restored`, `question.hidden`, `question.shown` (M20) | Ids, counts, version, title |
| Live | `attendance.marked`, `live.deleted`, `live.removed`, `live.allowed_back`, `live.recording_started`, `live.recording_stopped` | Status and source; the recording's key |
| Assessments | `assessment.published`, `assessment.results_published`, `assessment.counts_toward`, `assessment.time_added`, `assessment.extra_time`, `submission.graded`, `submission.code_rerun`, `submission.ended`, `submission.penalty_waived`, `submission.penalty_restored`, `submission.late_counted` and `submission.late_left` (M27: the total before and after, how many answers, the reason of a change; `byRule` where the test's own rule decided, which has no account, so the line names whoever made the test); M20b: `test.given`, `test.helpers`, `assessment.corrected`, `assessment.correction_taken_back`, `submission.corrected` (one for each attempt whose marks a correction changed, by whoever made it), `assessment.chance`, `assessment.chance_taken_back`; M20c, of a test at the edge: `assessment.message`, `assessment.ended`; `series.saved` (its name and line, or its count of tests), `series.given`, `series.published`, `series.deleted` | Status, minutes (for everyone of a test at the edge, no person's id), per-question marks, totals; a message's words; for a test ended, its closing time and its end of late hand-ins, before, and when it ended; for a test given, whether to everyone and the counts of groups and of people named, before and after; the count of helpers; for a correction, the question, what was done, its reason and the key by ids and numbers, never a question's or an answer's words; for a corrected attempt, the changed questions' marks and the total, before and after; for a second chance, the counts of people and of groups, its two times and its reason; for a series, its name, line and status, the count of its tests, and who it is given to as for a test |
| Surveys (M24) | `survey.opened`, `survey.day_changed`, `survey.closed`, on the class; an answer is in no log | The moment it closes |
| Marks | `marks.rubric_saved`, `marks.locked`, `marks.unlocked` (reason required), `endsem.imported`, `endsem.changed` (M24: one for each student whose exam marks a second file replaced, or someone typed or changed on the page), `ce.exported`, `gradesheet.published`, `gradesheet.unpublished` (reason required); M24: `policy.added`, `policy.changed`, `policy.removed` (on the marking policy), `offering.policy_given` (on each class that took another) | Criteria, `lockedAt`, term, batch, counts; the replaced marks before and after; of a policy what changed, before and after; of a class both of its policies whole |
| Projects; operations | `project.review_marked`, `project.repo_linked`; `job.retried` | Criteria per member, the repository; the queue and job retried |
| Files taken out (M24) | `export.requested`, on the file | Its kind, its format, what it is of, and whether the national ids are in it |
| Selling (M21) | `listing.saved`, `listing.published`, `listing.unpublished`, `listing.batch_changed` (which batch the course's page sells, M23), `lesson.preview`, `listing.removed`, `listing.restored`, `lesson.hidden`, `lesson.shown` (the superadmin's, after a report, T20c), `workspace.hand_limit` (the superadmin sets how many students by hand are free, T20b), `store.terms_accepted` (the workspace accepts a version of the teacher terms), `coupon.created`, `coupon.ended`, `coupon.restarted`, `order.created`, `order.paid`, `order.fulfilled`, `order.refund_requested`, `order.refunded_by_platform`, `order.refunded_by_workspace`, `order.refund_declined`, `order.refund_resent`, `order.refunded` (the gateway sent it), `earning.adjusted`, `payout_account.changed`, `payout.prepared`, `payout.paid`, `payout.failed`, `review.hidden`, `review.published`, `review.restored` (the superadmin's, as support) (each written in the transaction of the change) | Price, access, summary and address before and after; the version accepted; a coupon's code, percentage and limits; an order's number, amount and where the sale came from; what was paid and how, and what was expected when the two differ; of a bank account its last four digits, its IFSC and the last four characters of the PAN; of a payout its run, its amounts and the bank's reference; of a review how it stood before and after, and the reason. Never a bank account number, a PAN, a phone or a password. The platform's own settings keep their changes in their documents (`platformSettings.history`) |
| Own domain (M25) | `site.requested`, `site.addon_paid` (the superadmin, with the day before and after, and a note where one was written), `site.domain_added`, `site.domain_removed`, `site.domain_connected` and `site.domain_disconnected` (written by the domain's look, under whoever added the domain), `site.published`, `site.unpublished` (the landing page) | The host; a request's note; the day paid until, before and after |

From M19: a superadmin's entry into a workspace, with its reason, and every change made inside are written to that workspace's log with the superadmin as actor (`01-PRODUCT.md` §7.5).

### 5.6 Secrets and environment

- Secrets live only in server environment variables (§8.2), never in settings. There are no `NEXT_PUBLIC_` variables; `lib/env.ts` is server-only, and a client component receives only what a Server Component passes it.
- `lib/log.ts` writes JSON lines and redacts nothing: never give it a secret, password, cookie, token or answer. Log ids, not content.
- `npm run check:bundle` scans `.next/static` after a build. It fails on the names `SESSION_PASSWORD`, `S3_SECRET`, `PRIVATE_KEY`, `OPENAI_API_KEY`, `EDGE_TICKET_KEY`, `EDGE_PAPER_KEY`, `PAYMENTS_KEY_SECRET`, `PAYMENTS_WEBHOOK_SECRET`, `PAYOUT_DETAILS_PASSWORD`, and, when set, on the values of `SESSION_PASSWORD`, `SMTP_PASSWORD`, `MONGODB_URI`, `REDIS_URL`, `S3_SECRET_ACCESS_KEY`, `LIVEKIT_API_SECRET`, `EDGE_TICKET_KEY`, `EDGE_PAPER_KEY`, `CLOUDFLARE_API_TOKEN`, `PAYMENTS_KEY_SECRET`, `PAYMENTS_WEBHOOK_SECRET`, `PAYOUT_DETAILS_PASSWORD`.
- `.env*` files are git-ignored except `.env.example`, and so are `*.pem` files and Firebase admin keys. `SESSION_PASSWORD` seals sessions and tokens and keys the code and meeting-link HMACs: rotating it signs everyone out and voids every emailed link.

### 5.7 HTTP headers — `next.config.ts`

On every path but one: `Content-Security-Policy: frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'`; on `/site/preview`, the draft that the landing page's editor shows in a frame (M25), `frame-ancestors 'self'` with the rest unchanged, by a later rule for that path, which wins for its header · `X-Content-Type-Options: nosniff` · `Referrer-Policy: strict-origin-when-cross-origin` · `Permissions-Policy: camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=()` · `Strict-Transport-Security: max-age=31536000; includeSubDomains`. The CSP leaves scripts alone on purpose: a nonce policy would force every page to render dynamically. The payment gateway's window opens and takes a payment under these headers, `payment=()` included (M21 §9.3, tried on 27 Dec 2026 in a desktop browser).

### 5.8 Authentication

- **Passwords:** argon2id (`@node-rs/argon2` defaults), 10–128 characters, not the email, no composition rules. Sign-in always fails with "Email or password is incorrect." (invited and disabled accounts too). The forgot-password page says whether the email is registered; the app's route always answers 204.
- **Session:** cookie `lms_session`, an iron-session seal of `{ uid, sv }`, httpOnly, `sameSite=lax`, secure in production, 12 hours. Every request reloads the user: active and the same `sessionVersion`. Sign out everywhere, a password change and disabling raise the version. A browser may show again, without asking, a pre-loadable region it loaded in the last minute, never a record (§6.5); its next request is checked, and signing out or any action clears what it holds.
- **Tokens:** reset (30 min), invitation (7 days) and GitHub link (10 min) are sealed `{ uid, sv, purpose }` with a TTL; setting a password raises `sessionVersion`, so each works once. M21 seals two notes that name no person and open no session: where the marketplace brought a browser (`lib/auth/arrival.ts`: an hour in a card's link, then up to 90 days in the address's own cookie `aak_market`, httpOnly, on https a `__Host-` cookie so that no other site under a workspace's own domain can replace it), and the payment page's link (`lib/auth/pay-link.ts`: one order of one workspace, 30 minutes).
- **Guests on test links:** a 6-digit code (`randomInt`), 10 minutes, 5 tries counted before the check, kept only as an HMAC bound to the email and the link. It makes or finds a `candidate` account (no password); an email of any other account never signs in by code. A link's token is 18 random bytes; its access code is compared in constant time.
- **Meetings by link:** a personal link is an HMAC under `SESSION_PASSWORD`, so it cannot be made up or moved, and stops when the person is taken off. Joining needs the meeting's 6-digit passcode, compared in constant time and rate-limited; a right one gives that browser a sealed `lms_meeting` cookie (12 hours; on https a `__Host-` cookie, as a meeting's link may lead to a workspace's own domain). Joining by link never makes anyone a host.
- **`proxy.ts`** sends a request without the cookie to `/login?next=<path>`, and `next` counts only as a `NextPath`, so it is never an open redirect. It lets through `/t/`, `/j/` (a course's join link, M20), `/v/`, `/m/`, `/explore` (the marketplace and its cards' links, the main site's alone, M21), `/excalidraw/`, `/mediapipe/`, `/api/` and static files. It is not a security boundary.
- **Student app:** only student accounts sign in. The bearer token seals `{ purpose: 'mobile', uid, sv, ws, jti, exp }` (12 hours; `ws` is the one workspace it works in, another needs another token from `POST me/workspace`) and is checked like the cookie; signing one device out stores `mobile-revoked:<jti>` in Redis until it expires.
- **Cross-site:** Server Actions are POST-only and Next checks `Origin`; `/api/beacon` relies on the `sameSite=lax` cookie; webhooks on signatures; a browser never sends the app's bearer header on its own.
- From M19: the cookie becomes `{ uid, sv, ws, entry? }`, sign-up needs an emailed code, and the app's token carries `ws` (`02-ARCHITECTURE.md` §8).
- From M19 T7b: students sign in on their workspace's address with an e-mailed code or an ID and a PIN, never a password; that session holds the host it was made for, lives 30 days (3 hours on a shared computer) and carries no permission, and staff are looked for by `viewer.staffId` (`02-ARCHITECTURE.md` §8.5).

### 5.9 Assessment secrecy

- A question reaches a taker only through `toStudentItem()` (`lib/data/questions.ts`), which omits the answer, accepted blanks, outcome tags and thinking levels, the explanation in either language, the rubric until results are published, and every hidden test case. A second language (M23) names its texts by the ids of the first and stands in their order (`SecondText`). Matching sides carry different ids and are shuffled; ordering steps never start in order. The shuffle and its seed are known to the browser, so a list whose stored order is an answer is shuffled from the order of its ids (`inIdOrder`), and those ids are random, not MongoDB's, which count up (`storedItem`); the taker's own answers are called `saved`.
- M20b (TST-04): a correction never changes a question a student was shown. It stands beside the question on the test (`assessments.corrections`), every writer of a score applies it through `settle` (`lib/data/attempts.ts`), and each score it decides remembers what it had (`scores.<id>.was`), so taking it back gives exactly that again.
- An attempt's questions are its own paper: a later edit to the bank or the assessment changes no attempt. Since M20b the questions are kept once, in `papers`, and the attempt names them (`submissions.paperId` and `paper`); `paperOf` and `withPapers` (`lib/data/papers.ts`) give them back in full. A paper also says which options stay last when a test shuffles them (`pin`, from `staying` in `lib/domain/questions.ts`, M27), so every place that works an attempt's order out gets the same one. A paper holds answer keys and hidden test cases: it is read on the server only, from the database or from the copy in server memory (`papersInMemory`), and reaches a taker only through `toStudentItem()`. A closed section refuses saves (CLOSED).
- M20c: a paper packed for the edge holds what `toStudentItem()` gives and only the fields `PackedItem` names (`packContents`, `lib/data/papers.ts`); the test's own questions are locked until the start, and bank questions reach a device only once drawn. `tests/integration/pack.test.ts` opens a pack of every kind of question and looks for each secret. Keep it passing. The order of an attempt's questions leaves our server locked with the pack's key (`giveTicket`, `lib/data/sittings.ts`).
- M20c: a sheet from the edge is trusted for its times and its answers, not for what they answer. `attemptOf` (`worker/jobs/ingest-sittings.ts`) checks each against its question as a save is checked (`storedAnswer`, `lib/data/attempts.ts`), and both paths end in `handedInWith`. `tests/integration/sittings.test.ts` holds the two to the same attempt, field for field.
- Grading runs on the server against stored keys; no score reaches the browser before results are published. `deadlineAt` is set when the attempt starts; a save more than 5 s late (`SAVE_GRACE_MS`) is refused and the attempt handed in; the countdown follows the server's clock.
- Hidden code tests run only in the worker after hand-in; `runCode` runs and answers with the visible ones only.
- `tests/integration/assessments.test.ts` serializes a learner's DTO of an assessment with answers and hidden cases and asserts neither appears. Keep it passing.

### 5.10 Proctoring privacy

- Before a proctored attempt the lobby lists exactly what is watched, with the limit and the penalty, and **Start** opens a window that says it again with the clock, where the taker ticks that they read it; `startAttempt` refuses a new attempt without the tick.
- No audio, screen recording, continuous video, face recognition or automated verdict of cheating. Warnings are facts with times for a teacher to judge; a grader can waive the penalty (audited). Blocking copy, paste, right-click and developer keys is a deterrent the server cannot enforce, so every try is recorded.
- Snapshots are readable by the test's staff only, never by the person in them, and are deleted `snapshotRetentionDays` after results, or after the hand-in where that came later; where results never go out, a year after the hand-in.
- M27 (HON-06): a test's other files have an end too (`KEPT_DAYS`, `lib/domain/uploads.ts`). Its locked papers go 30 days after the last window closed; the files in answers and the sealed sheets a year after the hand-in or the results, whichever came later. `pastFiles` (`lib/data/past-files.ts`) finds them each night by listing the test's own folders, so a file no record names goes as well, and a file an attempt within its time names stays. The attempt keeps the names of its files and the day they went (`filesDeletedAt`). `scripts/past-files.ts` lists what would go on any day and deletes nothing: run it before a time in `KEPT_DAYS` changes.

### 5.11 AI data policy — `lib/integrations/ai.ts`

- **Sent:** question text; a topic a teacher types, with the class or exam and the language they chose; outcome statements and thinking levels; a programme's outcomes, by name and statement; numeric engagement figures with labels; and, for a mark suggestion, the question, its model answer, its criteria and the answer's text, never who wrote it.
- **Never sent:** names, roll numbers, emails, file contents, the marks of identifiable people.
- AI output is a suggestion: a mark suggestion fills the grading form and counts only when the grader saves; drafts wait in the bank or the test as AI drafts, and a test holding one cannot be published until a teacher accepts it.
- The key is server-only (`OPENAI_API_KEY`); without it the helpers say "AI suggestions are not set up." and send nothing. Live captions are the host's own speech, recognised by the host's browser, which sends it to the browser's maker; the host turns them on, the menu says so, and nothing is stored.

### 5.12 Personal data

- Collect only what a feature needs; a field belongs to a module (`01-PRODUCT.md` §9). Test fixtures never hold real people's data, and development never writes to a hosted database (§8.1).
- India's DPDP Rules 2025: the main duties (notice, consent, security safeguards, children's data, people's rights) start **13 May 2027**; a breach goes to the Board within 72 hours, beside CERT-In's 6-hour rule; logs are kept a year; minors need verifiable parental consent and no tracking, behavioural monitoring or targeted ads (`research/2026-12-notes/payments-tax-and-law-india.md` §6). None of this is built yet.

## 6. UI

### 6.1 Principles

`04-UX.md` binds every screen (§2.9); this section says how the code meets it. Beside its rules:
1. **Icons support words.** Each page has its mark (`PageIcon`, `public/icons/`) in its header, sidebar item and cards; Phosphor icons are for controls, with the duotone layer hidden on a solid fill. An icon-only button has an `aria-label` or `sr-only` text.
2. **Cards are flat.** A card is `surface` (`rounded-2xl bg-card ring-1 ring-border`); no one-sided borders or accent stripes. Saffron (`brand`) fills what is done, current or live; saffron text is `brand-ink`. Dialogs and menus keep `shadow-elevated`.
3. **Four states:** loading (§6.5), empty (`EmptyState`, UX-28), error (`app/(app)/error.tsx`), not found (`app/not-found.tsx`).
4. **No silent waits** (UX-29): a submit spins and locks its fields; a confirm stays open with a spinner until its action settles; a pending link shows `LinkSpinner`; a list's search box spins while the list loads.
5. **Not used:** carousels, infinite scroll, `/new` or `/[id]/edit` pages (UX-04).

### 6.2 Design tokens — `app/globals.css` is the truth

- **Colours:** cream, barely off white: page `background` `#fff9f4`, `card` `#fffdfb`, tint `muted` `#fbf2ea`; ink `foreground` and `primary` `#1e1e1e` (text and the main button); `muted-foreground` `#606060`; hairline `border` `#f2e6db`, field edge `input` `#e0d0c2`; saffron `brand` `#ff812e` as a fill, peach `brand-soft` `#ffefe2` under it, `brand-ink` `#b34a0d` for saffron text (a saffron fill carries ink text: white on saffron fails contrast); `success` `#047a47`, `warning` `#a85a00`, `destructive` `#c8102e`, each as text on a 10 % tint of itself; `gold` `#a16207` and `teal` `#0f766e` for charts and covers.
- **Shape:** `--radius` `0.75rem`; `rounded-2xl` (20 px) is the card corner.

- **Type:** Plus Jakarta Sans for text and titles (`.font-display` for titles: semibold, tracked −0.04em, the new look of 17 Dec 2026), Geist Mono for codes and clocks, Eczar only for the wordmark (`font-wordmark`), all through `next/font/google` in `app/layout.tsx`. Stat numbers are `tabular-nums`.
- **Utilities:** `surface`, `surface-interactive`, `icon-chip`, `cover-dots`, `eyebrow`; `.prose-lms` for rendered rich text; a `lit` variant for server-drawn chart columns. Motion sits behind `motion-safe:` (`tw-animate-css`, `success-pop`, `success-draw`, `reaction`); backgrounds never animate.
- **Light only:** the `dark` variant is bound to a `data-theme="dark"` that nothing sets; the live room and the video player keep their own dark surfaces as fixed colours.
- **Rules:** token utilities (`bg-card`, `text-muted-foreground`), never a hex colour in a component. Status to badge tone through `statusTone()` (`lib/format.ts`). Emails copy the tokens as inline hex in `lib/domain/email-templates.ts`: change a token, change it there.
- **Brand:** `BRAND.product` names the product in every text, `BRAND.legal` the publisher in copyright lines and email footers. `BrandMark` shows `public/brand/mark.png`; emails use `logo-email.png`, PDFs `logo-print.png`.

### 6.3 Primitives — `components/ui/`

Vendored from shadcn/ui **`shadcn@4.21.4`** (`components.json`: style `new-york`; aliases `@/components/ui`, `@/lib/cn`, `@/hooks`). Today: `alert`, `alert-dialog`, `avatar`, `badge`, `button`, `chart`, `checkbox`, `dialog`, `dropdown-menu`, `empty`, `input`, `native-select`, `pagination`, `popover`, `progress`, `radio-group`, `separator`, `sheet`, `sidebar`, `skeleton`, `switch`, `table`, `tabs`, `textarea`, `tooltip`, and `hooks/use-mobile.ts`.

- A missing primitive is added in the commit that first uses it, copied from the same tag (`shadcn view <name>`) with imports rewritten to our aliases and Phosphor in place of lucide, then `npm run format`. Never `shadcn add`, which changes packages.
- Never restyle per page: extend with `className` at the call site. Edit a vendored file only for a lint or type fix, a sanctioned restyle, or to pass on a property its Radix primitive has, marked `Local change from shadcn 4.21.4`.
- The `sidebar` starts folded to its icons on a tablet, 768 to 1023 px wide (`useIsTablet` in `hooks/use-mobile.ts`); unfolded there, it stays so until the next page load, and the cookie keeps only a computer's choice (M20, approved in the mock-ups).
- Radix's `Checkbox`, `RadioGroup`, `Switch` and `Select` render a hidden native input inside a form, so they post with `FormData` like native controls.

**Patterns** (`04-UX.md` §2):

| Pattern | Rules | Built with | Today |
|---|---|---|---|
| A page; tabs for the large parts of one place | UX-10 | A route's `page.tsx`; `TabNav` on `ui/tabs` | Built |
| A section of label and value pairs with one Edit | UX-01 to UX-03 | `Section` and `Fact`; Edit opens a `FormDialog`; `Section fold`, or `Fold` in a card, starts closed on a phone (UX-22) | Built; no screen holds a standing form (18 Dec 2026) |
| A modal for new and edit; a small confirm | UX-04 to UX-09, UX-27 | `FormDialog` on `ui/dialog`, a full-width sheet from the bottom on a phone; `steps` and `DialogStep` for one in two or three steps (UX-05); `ConfirmSubmit` on `ui/alert-dialog` | Built |
| A side panel for a row's details | UX-12, UX-14 | `SidePanel` on `ui/sheet` with `side="right"`; the page renders it while its parameter (`?member=`) is in the address | Built in M19 T8 for People and Roles |
| A full-screen editor | UX-06 | A route of its own: the builder (`…/assessments/[aid]/edit`, `/tests/[aid]/edit`); the attempt in `(attempt)` | Built |
| Settings | UX-11 | One page: a section list and one `Section` with Edit | Built in M20 T17 |
| Notifications from the bell; menus; hints | UX-13 | A popover; `RowMenu` on `ui/dropdown-menu`; `ui/tooltip` | `ui/popover` and `NotificationsPanel` (M20 T18) |
| A toast after an action, with Undo | UX-26, UX-27 | `undo` on `ActionForm` and on a `RowMenu` action, shown by `Toaster` on Radix `Toast` | Built in M20 T15 |
| A banner for a page-wide problem | `04-UX.md` §2 | `ui/alert` | Built |

**Controls** (`04-UX.md` §3, UX-15):

| Data | Built with | Today |
|---|---|---|
| A line of text, an e-mail, a phone number, a colour | `ui/input` with the right `type`, `autoComplete` and `inputMode` (`spellCheck={false}` on e-mail); a colour is its code in a text box with a `type="color"` picker beside it, each named by `aria-label` inside the one field label | Built |
| A password | `PasswordInput` | Built |
| A few sentences; formatted text | `ui/textarea`, which grows with its text (`field-sizing-content`); `RichTextEditor` only for lessons, questions and announcements | Built |
| A whole number, money, a percentage | `NumberInput`: the number keypad, never `type="number"`; the unit, ₹ or % in the box; its own check says what is wrong as it is typed | Built (UX sweep, 18 Dec 2026); no `type="number"` is left |
| A date, a time, a date and time | Native `type="date"`, `"time"`, `"datetime-local"` through `ui/input`, read as IST (§4.2); a known date as three boxes | Built |
| On or off at once | `ui/switch`, never in a form with Save | Built (the live room) |
| Yes or no in a form; several of a few | `ui/checkbox`; several through `Several` | Built |
| One of 2 to 4 (5 or 6 with a line each) | `Choice`, which draws `ui/radio-group` for so few | Built |
| One of 5 to 15 | `Choice`, which draws `ui/native-select` (posts with the form; Radix `Select` is not used); a filter above a list is `FilterChoice`, a dropdown whatever the number | Built |
| One of more than 15; several of many | `Choice` and `Several` search their options (at most 8 matches shown, in a portal, so a modal never scrolls for them), with what is chosen listed below and Remove; people through `PeoplePicker` and `MeetingPeople` | Built without a new dependency (shadcn's `combobox` needs `@base-ui/react`, its `command` needs `cmdk`) |
| A list of e-mail addresses | `PeopleInput`: a box with Add, Enter adds, a paste is split, each in the list below with Remove; `PeopleSheet` for many from a spreadsheet | Built |
| Several records of one kind | `RowsInput`: a row a record, a box a fact, each box the control its fact asks for; a new row by itself, Enter to the next one, a list copied from anywhere pasted in (D39) | Built (M24) |
| A file | A list: `FileDrop`, a drop area with Browse that reads Excel as well as CSV. A lesson, a hand-in, a syllabus: `FileUpload` and `LessonDrop`, with the progress | Built (M24) |
| An order | `SortableList` | Built |
| Keywords | `ui/input`, comma-separated | Built |

**Pills and chips are never controls (UX-16).** `ChipInput` and the groups drawn as pills were replaced in the UX sweep of 18 Dec 2026 by text boxes, `Choice` and `Several`; none is left.

### 6.4 App components — `components/` (closed list)

A file is here only if two or more routes use it, or it is a required client boundary (§2.2); one component per pattern (UX-33). Adding one needs two call sites and its row in the same commit. `…/` is `/courses/[offeringId]/`; Overview is that page itself; "in X" means inside another component.

| Files (kind) | Exports | What they are | Used by |
|---|---|---|---|
| `action-form`, `confirm-submit` (client) | `ActionForm`, `Field`, `FieldErrors`, `useFormWords`, `Words`, `isControl`, `messageOf`, `nextOf`; `ConfirmSubmit`, `returnFocus` | A form that runs a Server Action (§3.8), and what other parts read of its answer; its "are you sure" step, and where the cursor goes when a window or a question closes and what opened it is gone (UX-08) | Every form |
| `rows-input` (client) | `RowsInput`, `RowBox`, `RowsElsewhere` | M24 (D39): several records of one kind written in rows, a box a fact (§3.8): each box's own control, what it starts with (the row above, the next in line, the letters of the name, what another box says), and what is wrong said under its row. A list copied from anywhere fills the rows; its arithmetic is `lib/domain/rows.ts`. Where a window has two lists, both stay as they are written, and it says what becomes of the one not in use. For a handful of rows that are here already and are changed (`initial`, `short`), all of them are in view and nothing is said of copying | `/structure` (schools, departments), its programmes, terms and a programme's courses; `/people` (a section's students; teachers and staff); in `MarkingPolicyEditor` |
| `file-drop` (client) | `FileDrop` | M24: the box that takes a list as a file, chosen or dropped; an Excel file is read in the browser and sent as CSV. One that was refused, or put right on the computer since it was chosen, is let go and chosen again | `/people`, `…/people`, `/exams/[intakeId]`; in `QuestionBank` |
| `class-run` (server) | `RunLine`, `RunRows`, `runSays` | M24: how the run stands that makes a term's classes, takes them away or gives them a marking policy, in one line that follows it, and in a few words for whoever hears the page; what could not be done, and why | `/classes`; `/people` (classes that did not change with a section); `/settings/marking-policy` (a policy given to a term's classes) |
| `setup-line` (server) | `SetupLine` | M24: how far a university is set up, with the way back to its checklist, until the last step is done | `/home`, `/people`, `/settings/marking-policy` |
| `marking-policy-editor` (client) | `MarkingPolicyEditor`; `SplitBar`, `SplitKey`, `GradeBar` | M24 (UX-06): the full-screen editor of a marking policy, which adds up what is typed while it is typed; and what a policy looks like: how 100 marks are shared out between its parts and the exam, and the percentages among the grades | `/settings/marking-policy` |
| `form-dialog` (client) | `FormDialog`, `DialogStep`, `KeepForm`, `DiscardQuestion`, `useFocusBack` | The modal for new and edit; opens from `?new=`; in two or three steps when its fields do not fit one; where the cursor goes back to when a side panel its address opened closes (UX-08). M18b: it follows its address without a request, closes as the page shows what its action changed (not sooner: Next would drop that page and ask again), asks for nothing more, and says the result through `toaster`. M24: Back asks, as Esc does, before it throws away what was typed. A Back that leaves the page altogether does not; nor does a window its page has only while the address names it, unless `KeepForm` is around it. A full-screen editor names its steps: they are listed beside the form, each a press away, with what stands in them; `free`, for something that is there already, saves from any of them. `stays`: it is open after its action too, and shows itself what came of it (a file being made) | Many pages and components |
| `new-link` (client) | `NewLink` | M18b (SPD-02): the button of a New modal its own page holds from the start: a link to `?new=…` that puts the address in the browser's history itself, so nothing is asked of the server | `/tests`, `/tests/series`, `…/assessments`, `…/records`, `…/projects`, `/batches`, `/classes`, `/structure` and its pages, `/earnings`; in `Checklist`, `Selling` |
| `window-fields` (client) | `WindowFields` | M18b: when a new assessment opens and closes, worked out in the browser as the modal opens | in `NewAssessmentDialog` (`/tests`, `…/assessments`, `…/records`) |
| `console-window` (client) | `ConsoleWindow`, `WindowForm` | The superadmin's window for one record, in two halves: what it is and what can be done on the left, its facts on the right; a change opens inside it and goes back to it (UX-07, UX-12's exception). Moved from the workspaces page when M21 gave it three more pages | `/platform/workspaces`, `/platform/orders`, `/platform/payouts`, `/platform/complaints` |
| `side-panel` (client) | `SidePanel` | M19 T8: a row's details from the right, closing back to the list. Closed only as the page sent it: a row pressed before the list is back opens. Printed, it is alone on the paper | `/people`, `/people/roles`, Overview (announcements), `…/people` and `…/marks` (a student), `/classes`, `/structure` (schools) and its terms, `/exams/[intakeId]` (a class, a grade sheet), `/settings/marking-policy`, `/structure/programmes/[id]`, `…/outcomes` and `/reports/attainment` (an outcome, a course) |
| `question-bank`, `question-dialog`, `ai-draft-dialog` (server); `suggest-outcomes` (client) | `QuestionBank`; `QuestionDialog`, `TYPE_ICON`; `AiDraftDialog`; `SuggestOutcomes` | A question bank; its question editor, with a second language beside the first (M23: `second-language`); "Create with AI"; the AI outcome and level suggestion | `…/bank`, `/tests/bank`; both dialogs also in `AssessmentBuilder`; the suggestion in `QuestionDialog` |
| `app-nav`, `nav-progress` (client) | `AppNav`, `AppBreadcrumb`, `AppAccount`, `AppSwitcher`, `WorkspaceTab`; `NavProgress` | Sidebar, breadcrumb, account menu, workspace switcher with "Create a workspace", the banner of a tab left in another workspace; the bar after 150 ms of navigation. M24: `also`, a page an item is the way to for whoever has none of their own for it: a programme under Reports, for a Dean and a Head of department | `(app)` layout |
| `auth-screen` (server) | `AuthScreen`, `AuthHeading`, `AuthSkeleton`, `AUTH_ART`, `AUTH_INPUT` | The split screen of signing in and up: the school beside the form; at a workspace's address (M19 T7b) that workspace's building and name, and "Powered by", which a workspace with the own-domain add-on does not show (M25, SIT-06) | `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/sign-in` |
| `lockup` (server) | `Lockup`, `PoweredBy` | M19 T7b: whose page this is, our mark and name or a workspace's building and name; the foot of every page at an address, unless the workspace has the own-domain add-on (M25, SIT-06) | `(app)` layout, `AuthScreen`, `/people/sheet` |
| `charts` (server) | `Sparkline`, `AreaChart`, `ColumnChart`, `StackedColumns` (M21: columns in up to three parts with their legend), `ProgressRing`, `DayCalendar`, `HeatLegend`, `Streak`, `StatTile` | The new look's charts (M19 T9), drawn as SVG on the server; colours are the `chart-*` and `heat-*` tokens | `/platform`, `/home` |
| `welcome` (server) | `Welcome` | The peach welcome beside the workspace's building; `plain` leaves the building out on a phone | `/platform`, `/home`; M21: `/explore`, a workspace's public page, `/legal/contact` |
| `listing-card`, `public-foot` (server) | `ListingCard`, `ListingCover`, `ListingRating`, `SALE_WORDS`; `PublicFoot` | M21: one thing on sale as a card (a row on a phone), its cover, its rating; the foot of every public page, which names the seller and links the five legal pages | Card: `/explore`, a workspace's public page; cover and words also the page that sells, the checkout and `/pay/[ref]`. Foot: the two public layouts |
| `site-page` (server) | `SitePage` | M25 (SIT-04): a workspace's landing page in one of three looks (Simple, Bold, Academy), from a `SiteConfig` and what the caller read for it; it holds no data of its own, and sets the workspace's two colours on itself | A workspace's public page (`/school/[workspace]`, what is published); the editor's frame (`/site/preview`, the draft) |
| `site-editor` (client) | `SiteEditor` | M25 (UX-06): the full-screen editor of a landing page: its parts, one open at a time, each change saved as a draft a moment after it is made, and the draft beside them as the page it would be | `/site` (a required client boundary: the draft lives in the browser between saves) |
| `review` (server), `report-review` (client) | `Review`, `Stars`; `ReportReview` | M21: one review as it is shown (who, the stars, the day, the words); the small modal that reports one | The page that sells and its panel of every review; the Selling tab |
| `selling` (server) | `Selling` | M21 (STO-01, STO-15): the screen that sells one thing, as whoever sells it keeps it: the page's facts with **Edit**, a course's free previews, how its card looks, the link, the reviews; its words fit a course, a test or a series | The course's Selling tab; `/tests/[aid]/selling`; `/tests/series/[seriesId]/selling` |
| `rate-course` (server) | `RateCourse` | M21: the small modal in which a learner rates what an order gave them, five labelled radio buttons and a few words | The purchase's panel on `/purchases`; the course's Overview |
| `pay-button` (client) | `PayButton` | M21: the one button that opens the payment gateway's window, and the one importer of `lib/integrations/payments-browser.ts` (§2.5); it hands what the window gives back to `confirmPayment` and returns to the workspace's address | `/pay/[ref]` (a required client boundary) |
| `school-art` (server), `school-board` (client) | `SchoolArt`, `WorkspaceTile`, `USES`; `SchoolNaming`, `NamedSchool`, `WorkspaceNameInput`, `UsesChoice` (M20b: what a workspace is for, at sign-up, in the switcher's Create a workspace and in Settings) | The school artwork (`public/art`, made by `scripts/art/school.py`) and a workspace's mark: its logo, else its building; the name field whose text appears on the school's board | `AuthScreen`, `Lockup`, `/signup`, `/learning`, `AppSwitcher`, classroom layout |
| `assessment-attempt` (server), `assessment-runner` (client) | `AssessmentAttempt`; `AssessmentRunner`, `Runner`, `Line` | An attempt's page; its answers, timer, autosave and proctoring. `Runner` is the screen alone, and takes the `Line` its answers are saved through: our server's in `AssessmentRunner`, the edge's on `/take` (M20c) | `…/assessments/[aid]/attempt`, `/tests/[aid]/attempt`, `/take` |
| `second-language` (client, M23) | `TwoLanguages`, `LanguagePair`, `LanguageSwitch`, `Beside` | A question's boxes in its second language: adding or taking it away, the two languages, each second box beside its first; drawn only once a second language is added | in `QuestionDialog` (`…/bank`, `/tests/bank`, a test's builder) |
| `read-in` (client, M23) | `useReadIn`, `LanguageChoice`, `ReadIn`, `InLanguage` | The language questions are read in, of those a test has: the choice, kept on the device, and a text shown in it | in `Runner` (three routes) and `AssessmentOverview` (`…/assessments/[aid]`, `/tests/[aid]`) |
| `device-store` (client, M23) | `deviceStorage`, `writeStore`, `useStored`, `useStoredUnder`, `keysUnder`, `useOnline`; `OWED`, `OWED_TO_US` | What a device keeps for whoever takes a test: answers not yet sent, the reading preferences, the language; whether it has a connection | `/take`; in `Runner`, `read-in`, `edge-sitting`, `owed-answers` |
| `owed-answers` (client, M27) | `OwedAnswers` | Sends the answers a test's page could not send before it was closed, when a page opens and when the connection returns. It draws nothing, and loads the rest (`edge-sitting`) only where a device holds some | in `Toaster`, `AuthScreen` |
| `forget-tests` (client) | `ForgetTests`, `KEPT_TESTS` | M20c: a sign-in screen clears the tests this browser was made ready for, so the next student at a shared computer finds no ticket of the one before | in `AuthScreen` (six routes), `edge-sitting` |
| `edge-sitting` (client) | `EdgeLobby`, `OwedHere`; `prepare`, `kept`, `forget`, `sittingUrl`, `readReply`, `owedAt`, `sendOwed` | M20c: a test at the edge on the student's device: the locked paper and the ticket kept ready; Start, Continue or "Handed in" by what the service says | in `AssessmentOverview`; `/take` |
| `assessment-builder` (server) | `AssessmentBuilder` | The builder, a full-screen editor | `…/assessments/[aid]/edit`, `/tests/[aid]/edit` |
| `assessment-lists`, `new-assessment-dialog` (server) | `StudentList`, `AssessmentMenu`, `ModeChip`, `Due`, `STATE_LABEL`; `NewAssessmentDialog`, `CountsTowardField`, `MODE_ICON` | Assessment rows, labels and row menu; the new assessment modal | `…/assessments`, `…/records`, `/tests`; in the builder, overview and hand-ins |
| `assessment-overview` (server), `test-lobby` (client) | `AssessmentOverview`; `DeviceCheck`, `Countdown`, `ThisDevice`, `reachesServer`, `useServerSeconds`, `openCamera` | An assessment's overview and lobby; server clock, countdown, camera check | `…/assessments/[aid]`, `/tests/[aid]`; the lobby parts also in `AssessmentRunner`, `EdgeLobby` |
| `auto-refresh` (client) | `AutoRefresh` | Refreshes the page while something runs | `/exams/[intakeId]`, `…/live/[sessionId]`, the three room pages, `/settings` (a domain on its way, M25); in `LiveMonitor`, `TestFileButton`, `RunLine` |
| `bar-chart` (client), `trend-chart` (server) | `BarChart`; `TrendChart` | Recharts bars; a marks trend | Bars: `…/live`, `…/people/[studentId]`, in `CourseOutcomes`. Trend: `…/marks`, `…/people/[studentId]` |
| `bloom-chip`, `engagement-mark` (server) | `BloomChip`; `EngagementMark` | A thinking-level label; an engagement band | Bloom: Overview, `…/outcomes`, builder, `CourseOutcomes`, `QuestionBank`. Band: `…/people`, `…/people/[studentId]` |
| `brand-mark` (server) | `BrandMark` | The product mark | `(app)` and `(auth)` layouts, `not-found` |
| `checklist` (server) | `Checklist`, `ChecklistStep` | A set-up checklist; on a phone only the step to do now is explained. M24: a step may open a window of its own page, wait for another step, and say what it brought | `/catalog/[id]`, Overview, `/structure` |
| `choice` (client) | `Choice`, `Several`, `FilterChoice`, `Option`; `Dropdown` and `Combobox`, the bare controls for a box of a table (M24) | The control that follows how many options there are (UX-15): radios, a dropdown, or a search; several as tick boxes or a search; a filter's dropdown. M20b: radios that each carry an icon stand as one joined list; `Several` keeps what was ticked on another page of a list that comes a page at a time, and lists it | Most forms and filter rows |
| `course-outcomes`, `co-po-matrix` (server); `co-po-editor` (client) | `CourseOutcomes`; `CoPoMatrix`, `MatrixFrame`; `CoPoEditor` | A course's outcomes; their map to the programme's, to read and to fill in: a box for each link, where the arrow keys go from one to the next (M24) | `/catalog/[id]`, `…/outcomes` |
| `outcome-values` (server) | `OutcomeValues`; `ReachTiles`, `LevelBox`, `LevelBar`, `LevelNote`, `Reached`, `OutcomeCode`, `levelText` | M24: how far each outcome is reached: its level from 0 to 3 as a bar with a mark at the one to reach, by the marks, by the survey and both together; how many of all are reached; and the head of an outcome's side panel. An outcome's code as a small tile, those of one programme alone in another colour | `…/outcomes`, `/reports/attainment`, `/structure/programmes/[id]` |
| `survey-steps` (client) | `SurveySteps` | M24 (UNI-04): a class's survey, one outcome a step; a press on an answer goes on by itself, a key does not, and nothing is chosen beforehand | `/courses/[offeringId]` (a student's Overview) |
| `export-window` (server) | `Export`, `MyFile` | M24 (UNI-07): the button Export and its window: which file, of which term, as Excel or CSV; it stays open while the file is made and has the person's last five in it. One such file by itself, where a page made it with a button of its own | `/structure/programmes/[id]`, `/reports/attainment`, `/exams/[intakeId]`, `…/marks`, `…/outcomes` |
| `course-syllabus` (server), `list-editor` (client) | `CourseSyllabus`; `ListEditor` | A course's syllabus; editing a list of lines | `/catalog/[id]`, `…/syllabus` |
| `code-editor` (client) | `CodeEditor` | CodeMirror (`value`, `language`, `label`, `onChange`) | in `AssessmentRunner` |
| `copy-button` (client) | `CopyButton` | Copies a value | `/meetings/[meetingId]`, `/people`, `/settings` (a domain's record, M25), builder, `AppSwitcher` |
| `course-cover`, `offering-card` (server) | `CourseCover`, `coverTone`; `OfferingCard` | A class's cover tile; a class card | Cover: classroom layout, in `OfferingCard`. Card: `/courses`, `/home` |
| `data-table` (server) | `DataTable`, `EmptyState`, `PageNav` | Large lists with an empty state and pager; with `cards`, a card per row on a phone; `current` tints the row open in the side panel; `note`, a second line under a column's name ("of 20"); `key`, where two columns have the same name | Nearly every list |
| `date-tile`, `lesson-thumb`, `progress-ring` (server) | `DateTile`; `LessonThumb`; `ProgressRing` | A date tile; a lesson's picture; a progress ring | Date: Overview, `…/live`, `…/plan`. The others: Overview, `…/content`, `…/content/[lessonId]` |
| `file-upload` (client) | `FileUpload`; `sendFile`, `toJpeg`, `videoDuration` | An upload with its progress and Retry: a presigned one, and a lesson's video by `send-video`; the parts `PictureDrop` and `lesson-uploads` use | `…/content`, `…/content/[lessonId]`; in `AssessmentRunner`, `CourseSyllabus` |
| `filter-form` (client) | `FilterForm` | GET search box and filters | List pages; in `HandInsView`, `QuestionBank` |
| `grade-sheet` (server), `print-button` (client) | `GradeSheetCard`, `GradeSheetCourses`; `PrintButton` | A grade sheet, printed under the university's name, and its courses alone for the exam section's side panel; prints the page | `/results`, `/exams/[intakeId]`; printing also `…/outcomes`, `/reports/attainment`, `/people/sheet` |
| `grading-view`, `hand-ins` (server); `suggest-marks`, `marked-meanwhile` (client) | `GradingPage`; `HandInsView`; `SuggestMarks`; `MarkedMeanwhile` | Grading one hand-in; the hand-ins to grade; the AI mark suggestion, which fills the form and counts only when the grader saves. **`suggest-marks` is new to this list**. M27: what each question was opened with, and the choice where somebody else has marked it since (§3.8) | `…/assessments/[aid]/grade` and `…/grade/[submissionId]`, the same under `/tests/[aid]`; the suggestion and the choice in `GradingPage` |
| `intent-link`, `link-spinner` (client); `preload`, `page-skeleton` (server) | `IntentLink`; `LinkSpinner`; `Preload`; `PageSkeleton` | A link that pre-loads on intent; a pending link's spinner; a pre-loadable region; the skeleton (§6.5) | Link: in `AppNav`, `DataTable`, `OfferingCard`, `TabNav`. Spinner: `/home`, Overview, `…/content`, `…/content/[lessonId]`, `…/live`, and in `AppNav`, `OfferingCard`, `TabNav`. Preload: the 11 regions. Skeleton: `(app)` layout, the slow pages |
| `lesson-uploads` (client) | `LessonUploads`, `LessonDrop`, `StoppedUploads`; `addLessons`, `purposeOf`, `NOT_A_LESSON`, `LESSON_FILES` | M20 T15: files that become lessons, sent one after another while the person moves about the app; their panel; the drop on the whole page. M22b: a video that stopped on its way, named on Lessons until the file is chosen again or removed | Classroom layout, `…/content`; in `NewCourseDialog` |
| `live-monitor` (server) | `LiveMonitor` | Live monitor of a running test: who is writing, or for one at the edge (M20c) how many | `…/assessments/[aid]/monitor`, `/tests/[aid]/monitor` |
| `live-room`, `whiteboard`, `video-player` (client); `room-notice`, `recording-list` (server) | `LiveRoom`; `Whiteboard`; `VideoPlayer`; `RoomNotice`; `RecordingList` | The live room; its Excalidraw board (dynamic); a lesson's video in pieces (`hls.js`) with quality, watermark and device notice, or a recording's one file, and `VideoNotice`, the words over its picture; a room-state notice; saved recordings | Room and notice: the class room, `/m/[token]`, `/meetings/[meetingId]/room`. Recordings: `…/live/[sessionId]`, `/meetings/[meetingId]`. Player: `…/content/[lessonId]`, a course page's free preview, in `RecordingList` |
| `marks-form` (client) | `MarksForm`, `MarkBox`, `CardLabel` | M24: marks typed in a grid, a student a row, a part a box (UX-01's exception); on a phone, with more than two boxes, a card for each student, three boxes side by side under what each is. Each is held against what somebody else has saved since the page was opened (§3.8); whatever leads away from the page asks before what is typed is lost (UX-08) | `…/marks`, `…/projects/[projectId]/reviews/[reviewId]`, `/exams/[intakeId]` |
| `more-rows` (client), `more-options` (server) | `MoreRows`; `MoreOptions` | Rows of a list being written, a few to start and one more at a time; what few people need in a modal, one line until opened (UX-05) | Rows: `QuestionDialog`, builder. Options: `…/content`, `/people`, a programme's courses, `QuestionBank`, `QuestionDialog`, builder |
| `number-input` (client) | `NumberInput` | A number typed with the number keypad and its unit in the box, checked as it is typed; where one is allowed, a word in its place (AB for absent, M24) | Settings, projects, catalogue, a programme and its batches; in `RowsInput`, builder, `QuestionDialog`, `AiDraftDialog`, `GradingPage`, `LiveMonitor`, `MarksForm` |
| `meeting-dialog` (server), `meeting-people` (client) | `MeetingDialog`; `MeetingPeople` | Schedules or edits a meeting; its people field | `/meetings`, `/meetings/[meetingId]` |
| `page-header`, `page-icon`, `section` (server) | `PageHeader`; `PageIcon`, `pageIcons`, `PageIconName`; `Section`, `Fold`, `Fact`, `FactRow` | Title, mark, description, actions; the page marks; a titled section, a part of a card that starts closed on a phone (M24), a label-value pair in a strip, and a label-value line of a side panel | Most pages |
| `notifications-panel` (client), `notification-list` (server and client) | `NotificationsPanel`; `NotificationList`, `NOTICE` | M20 T18: the bell's panel; the notices in it and on their page, with what each kind is called | `(app)` layout; `/notifications` |
| `password-input` (client) | `PasswordInput` | Password with Show | `/profile`, `/login`, `/reset-password`, `/t/[token]` |
| `new-course-dialog` (client) | `NewCourseDialog` | M20 T14: the New course modal, one field and, if wanted, the files of its first lessons (T15) | `/courses`, `/home` |
| `people-input` (client) | `PeopleInput`, `PersonRow` | M20 T16: several people by e-mail or ID, listed under the box with Remove (04-UX §3) | `…/people`, `/people`; `PersonRow` in `people-picker` |
| `people-sheet` (client), `invite-to-test` (client) | `PeopleSheet`, `SheetFile`, `WayTabs`; `InviteToTest` | People from a spreadsheet with one column, from a template, and the ways to add people as tabs over a modal; inviting people to a test by e-mail, each sent its link | Sheet: `…/people`; in `InviteToTest`. Invite: builder (`…/assessments/[aid]/edit`, `/tests/[aid]/edit`) |
| `add-students` (client) | `AddStudents` | The Add students window: by e-mail, from a spreadsheet, everyone of another batch (M23), the join link. More than 50 people go to the worker as one list | `…/people`, `/batches` |
| `latest-invite` (server) | `LatestInvite`, `InviteRows` | M23: how the last list of students added to a batch stands, and its rows that could not be added | `…/people`, `/batches` |
| `run-fields` (client) | `RunFields` | M23: a batch's course, name, first and last day, in **New batch** and **Edit batch** | `/batches`, `/courses/[offeringId]` |
| `people-picker` (client) | `PeoplePicker` | Finds and picks people, listed under the search; where one is asked for, another replaces them; M20b: `scope="students"` finds the workspace's students for whoever makes or runs tests | `/classes`, `/catalog/[id]`, `…/people`, `/people`, a test's Who takes it, Helpers and second chance |
| `who-takes-dialog` (server, M20b) | `WhoTakesDialog` | Who takes a test on its own or a test series: everyone, batches (M23), groups and people, or (a test) only those with a link, as one joined list that says how many the present answer reaches; the batches, groups and people show while the second answer is chosen | a test's Who takes it, a series' page |
| `correction-preview` (client, M20b) | `CorrectionPreview` | Put it right's second step: asks what the correction would change when the step opens (a required client boundary inside the builder's modal) | a test's questions, a course's and a standalone one |
| `picture-drop` (client) | `PictureDrop` | M20 T14: a picture changed where it is shown, by a camera button or a drop (04-UX) | Classroom layout (the cover); Settings (the logo, T17) |
| `rich-text-editor`, `rich-text-editor-tiptap` (client); `rich-text-view` (server) | `RichTextEditor`; `TiptapEditor`; `RichTextView` | Loads the editor on demand; the editor; renders stored rich text | Editor: `…/content`, `…/content/[lessonId]`, `…/plan`, project pages, builder, runner, `QuestionDialog`. View: `…/content/[lessonId]`, `…/plan`, attempt, builder, overview, `GradingPage` |
| `row-menu` (client) | `RowMenu`, `RowMenuItem` | A row's ⋮ menu, with the likeliest action as a button before it where there is one | Classroom layout, Overview, `/classes`, `…/content`, `…/content/[lessonId]`, `…/live`, `…/people`, `…/plan`; in builder, `AssessmentLists`, `CourseOutcomes`, `CourseSyllabus`, `LiveMonitor`, `QuestionBank` |
| `send-video` (client) | `sendVideo`, `dropVideo`, `keysOnTheWay` | M22b: a lesson's video on its way to storage in parts, by `/api/uploads`; it waits for a connection and goes on | in `file-upload`, `lesson-uploads` |
| `sortable-list` (client) | `SortableList` | Reorder by drag, keyboard or menu | `…/content`, builder, `CourseSyllabus` |
| `tab-nav` (client) | `TabNav` | The tabs of one place | Classroom, reports and earnings layouts; `/people`, `/tests`, `/structure`, a programme, a catalogue course |
| `toaster` (client) | `Toaster`; `useUndo`, `useSaid`, `bodyOf`, `Undo` | M20 T15: what was done, with Undo, at the foot of the screen for 8 seconds. M18b: what a modal saved, said there for 4 seconds, or longer where there is more to read (UX-26). M24: at the top while a window is open, whose buttons stand at the foot | `(app)` and `(platform)` layouts; in `ActionForm`, `RowMenu`, `FormDialog` |
| `test-results` (server), `test-file-button` (server) | `TestResultsView`; `TestFileButton` | A test's results; asks for and downloads a results file | `…/assessments/[aid]/results`, `/tests/[aid]/results`; the button also in `AssessmentOverview` |

Not components (primitives, markup and the `surface` utilities): stat tiles, Home's cards and rows, badges, empty states, the task board.

### 6.5 Page patterns

**Speed rules (M18; reasons and measurements in `02-ARCHITECTURE.md` §6).**
- One boundary: `<Suspense fallback={<PageSkeleton />}>` round `{children}` in `app/(app)/layout.tsx`; no `loading.tsx` anywhere. A page under `(app)` adds no boundary except the slow pages below. A click holds the current screen with the link's spinner and, after 150 ms, `NavProgress`; the skeleton shows on a full load only. The shell's own parts (account, bell, nav, breadcrumb, date) read the session each in its own `<Suspense>`; a layout never awaits it at the top.
- Every async component a page or layout renders begins with one of two stages. **Live:** `await connection()`; no browser keeps it. **Pre-loadable:** the page wraps it in `<Preload>` and it begins `'use cache: private'; cacheLife('screen')`; an `IntentLink` loads it before the click and the browser may show it again for 60 s. A page's `generateMetadata` begins the same way where it reads a record that is not kept: `await connection()` first. Reading the request's host alone does not do it, and the server then writes "encountered the unstable value `new Date()` while prerendering" in its log at every open of the page (seen on 1 Jan 2027 on the two pages of M25 that say whose sign-in a shared link is).
- A region is pre-loadable only if it shows no record and changes only through Server Actions or other people. Records: marks, grades, attendance, attempts, grading, results, progress, live classes and rooms, exams, the audit log, reports. A page that shows one beside other things is live: Home, My courses, a course's Overview, Lessons, Assessments, Tests, People, Outcomes, a university's terms, whose state follows from today's date, a term's classes, which follow the worker as it makes them, and Settings, which shows the activity log and the exam section's files. `action()` expires `cacheTags.screens(viewer.id)` after every action's work, so the person acting sees the result at once, in the menu too; data changed without an action (video progress by beacon) stays live.
- Pre-loadable today (11 regions): `/structure` with its programmes and a programme; `/catalog` and a catalogue course; the classroom header (`ClassroomHeader` in `app/(app)/courses/[offeringId]/layout.tsx`); the Course plan, Projects and Syllabus tabs; `/notifications`; `/profile`.
- Slow pages keep `<Suspense fallback={<PageSkeleton />}>` in the page: the three reports, the audit log, Integrations, and a learner's page under People (it can call the AI). `(auth)`, `(room)` and `(attempt)` have no shared boundary; each page keeps its own.

**Page kinds.**
- **List:** validates `searchParams` with Zod, calls one DAL list function, renders `PageHeader` (mark, title, one line of help, the main button in `actions`, optional `stats`) and a `DataTable` or a card grid, ten rows a page today (§2.3, S1).
- **Detail:** validates `params`, calls a DAL `get…` (which 404s without access), renders `Section` cards of label and value pairs, each with its Edit button opening a `FormDialog` (UX-01, UX-02). A modal in a course opens from the URL (`?new=<name>`), so a row menu's "Edit" is a link (UX-14).
- **Classroom:** `app/(app)/courses/[offeringId]/layout.tsx` renders the course header and `TabNav` (pre-loadable); each tab is its own page, and the tabs follow the viewer's access and the kind of course.
- **Role-aware:** one route serves several roles; the DAL returns a discriminated object (`{ view: 'student', … } | { view: 'teacher', … }`). No parallel routes per role.

From M19: a tab, menu item or field of a module that is off does not appear (`01-PRODUCT.md` §6.3).

### 6.6 Words and formatting

- Plain words for teachers and learners, in sentence case, one meaning each (UX-32); buttons named by what they do (UX-25); empty lists say what will appear and offer the one action that starts it (UX-28). Course outcomes, thinking levels and credit splits appear only where their module is on (`01-PRODUCT.md` §9). Planned: the words of the workspace's kind (`01-PRODUCT.md` §6.4).
- `lib/format.ts`: `formatDateTime()` gives `12 Oct 2026, 10:30 AM` in IST; relative time only in due labels (`formatDue()`); marks as `36 / 50` (`formatMarks`); percentages with at most 2 decimals and no trailing zeros (`formatPct`); sizes in decimal units (`formatBytes`); rupees from paise (`formatRupees`), and dollars only for what the platform itself pays (`formatDollars`); labels for statuses and kinds (`statusTone`, the `*_LABEL` maps); a role's name is the workspace's own.
- Errors come from `AppError` messages (§4.1), never a stack trace or vendor text. The interface is English.

### 6.7 Accessibility and responsiveness

- `04-UX.md` sets the bar: WCAG 2.2 AA (UX-31), targets of 44 px and never under 24 px, 16 px input text on a phone (UX-30), one scrolling area with wide tables scrolling in their own frame (UX-24), from 360 px wide (its §4).
- In code: `Field` gives each control its visible label (UX-17) with errors as text below it; Radix menus and dialogs handle focus and `Esc`; `aria-live="polite"` carries the attempt timer's minutes and autosave state, `role="alert"` form errors; every sortable row also moves from its menu.
- Slow connections: pages are server-rendered HTML; uploads show progress and can be retried; a lesson's video loads nothing before Play, then streams from storage in the quality the connection can carry (M22); a recording reads its length first (`preload="metadata"`).

## 7. Testing

An agent's report is a claim; a test run or a person's walkthrough is the verification.

### 7.1 Layers

| Layer | Tool | Where | Proves | Runs |
|---|---|---|---|---|
| Unit | Vitest, project `unit` | `lib/**/*.test.ts`, beside the code | Pure functions and their vectors, CSV rows, schema edges | Every push |
| Integration | Vitest, project `integration`, a MongoDB replica set and Redis | `tests/integration/**/*.test.ts` | Scoping, actions end to end (validation, auth, writes, audit), jobs, transactions | Every push |
| Edge | Vitest, project `edge`, Cloudflare's local runtime | `tests/edge/**/*.test.ts` | The edge service: sittings, rooms, alarms, what reaches the bucket and the queue | Every push |
| Runner | Vitest, project `runner`, Cloudflare's local runtime, a stand-in for the sandbox | `tests/runner/**/*.test.ts` | The code runner (M20d): the door, one compilation a program, seats, `busy`, a fault, recycling, the desk | Every push |
| End to end | Playwright, Chromium | `tests/e2e/*.spec.ts` | Journeys in a real browser against a production build | Every push and pull request |
| Load | k6 | `tests/load/*.js` | Capacity (§7.5) | Before each release |
| Manual | A person with the milestone's checklist | `docs/milestones/` | A real inbox, a webcam, a second device, usability, the words | Each milestone |

### 7.2 Commands

`npm run check` (lint, `typecheck` = `next typegen`, then `tsc --noEmit` for the app, for `edge/` and for `runner/`, unit tests) after every task · `npm run test:integration` · `npm run test:edge` and `npm run test:runner` (nothing of Cloudflare's is reached, no settings needed) · `npm run test:e2e` · `npm run build`, and `build:e2e`, which adds Next's testing API for `instant()` and is never deployed · `npm run check:bundle` (§5.6) · `start:e2e`, `worker:e2e`, `db:indexes:e2e`, `db:seed:e2e`, `s3:setup:e2e`, all reading `.env.e2e` alone (`start:e2e` first deletes the `.env` that `next build` copies into the build, so a laptop's own keys, its AI key among them, never reach the tests) · `db:seed:load`, which refuses any database that is not local and named `*_load` · `npm run format`.

### 7.3 Integration tests

- `vitest.config.ts` aliases `@` and `server-only`; `tests/setup.ts` runs first; files run one at a time, since each empties the tests' Redis database; the suite may run in parts at the same time (`vitest run --project integration --shard=1/4`), each with a Redis database of its own in `TEST_REDIS_URL`; hooks may take 120 s. With `TEST_MONGODB_URI` the setup uses a fresh `lms_test_<pid>` database on that replica set, else a `mongodb-memory-server` replica set; it sets every required env var to test values and flushes Redis database 1.
- `tests/next-request.ts` stands in for one browser (cookies, IP, or the app's bearer token) and mocks `next/headers`, `connection()` and `next/cache`; `switchBrowser(cookies, ip)` changes browser. `tests/factories.ts` is the one shared helper file: `makeUser`, `makeCourse`, `makeProgram`, `makeOffering`, `makeAssessment`, `enroll`, `signInAs` (a real sealed session), `viewerOf`, `form`.
- Adapters are mocked with `vi.mock('@/lib/integrations/<name>', …)`; nothing calls a real vendor. A 404 from an access helper is a rejection whose digest is `NEXT_HTTP_ERROR_FALLBACK;404`.
- **Required in every milestone:** for each new DAL read, a viewer with access gets the data and one without gets a 404 or nothing. For each new action: bad input gives VALIDATION, the wrong role FORBIDDEN, another class's id a 404, and success writes what the milestone says, with the audit entry §5.5 requires. From M19: each also proves another workspace's data never appears.

### 7.4 End to end

- `playwright.config.ts` loads `.env.e2e`, uses `http://localhost:3100`, one worker, one retry on CI, where the `github` reporter also names each failure on the run's page (readable without signing in), fake camera and microphone flags, and a fresh `X-Forwarded-For` per run so rate limits do not carry over. Its web servers: `tests/e2e/fake-runner.ts` on port 2358 (a stand-in code runner), `tests/e2e/fake-edge.ts` on port 2360 (M20c: the real edge service on Cloudflare's local runtime, with a stand-in for its queue; a test that `sitsAtEdge` is taken there some seconds after it is published), `tests/e2e/fake-gateway.ts` on port 2362 (a stand-in payment gateway: it keeps orders, payments and refunds in memory and signs what it hands back; `PAYMENTS_API` points the app at it, M21 T21), `npm run start:e2e`, and `npm run worker:e2e`, awaited until it prints `worker started` (so `LOG_LEVEL` must be at least `info`).
- Before a run: the compose services (§8.3), LiveKit (§8.4), `build:e2e`, `db:indexes:e2e`, `s3:setup:e2e`, `db:seed:e2e` (fixed fixtures with passwords from `E2E_PASSWORD`, safe to repeat). Mail is read from Mailpit's API on port 8025. `npx playwright install chromium` once; `PW_CHROMIUM_PATH` points at another Chromium.
- Next keeps the last page mounted but hidden: find fields with `page.getByLabel(label).filter({ visible: true })`, use `exact: true` when one label prefixes another, and wait for the new page's URL or heading before filling. `tests/e2e/navigation.spec.ts` uses `instant()` from `@next/playwright` to prove a pre-loadable page was in the browser before the click and that a click shows no skeleton.
- **The UX check** (`tests/e2e/ux.spec.ts`, added by M20; `04-UX.md` §5) opens every listed page at 1366×768 and 360×800 and fails when a page opens with an enabled field outside its search and filter boxes (UX-01), a modal it opens needs to scroll (UX-05, UX-24), a page is taller than two screens on load (UX-22), the main button is not on the first screen (UX-21), a target is under 24×24 px at phone size (UX-30), a label says "(optional)" twice or of a box that has to be filled in (UX-20), a question has not one main button (UX-25), the line under an open tab is cut off, or focus does not return to the opener and `Esc` does not close a modal (UX-08). In a workspace made for tests alone it also fails on the word "course" (AC-M20b-01).
- Each milestone lists its journeys; together they are the release suite.

### 7.5 Load tests

k6 against a production build, one web process per core, and a database of the target's size. `npm run db:seed:load -- --sessions 3000` (`scripts/seed-load.ts`) adds 30,000 students in 300 classes with the rows that grow with them and writes session cookies to `tests/load/.sessions.json` (git-ignored, good for 12 hours). `tests/load/pages.js` sends `RATE` requests a second (300 by default) for `DURATION` (10 min) over a student's commonest pages; `tests/load/beacon.js` plays watching students saving what they watched every 30 s; `tests/load/video.js` (M22) plays students starting videos of an hour, 300 lists a second, while 3,000 players say that they still play; `BASE_URLS` lists the web processes. All three fail unless p95 < 800 ms and errors < 0.5 %. 

**What is on sale** (M21 §12.6, T21). `npm run db:seed:load -- --store` puts ten courses on sale in each of the 200 teachers' workspaces, each with eight lessons and three reviews, opens the store and writes their addresses to `tests/load/.store.json` (git-ignored). `tests/load/store.js` then opens the marketplace, its search, teachers' own pages and the pages that sell, signed out, at 300 requests a second for ten minutes; the same marks hold. The server needs any three `PAYMENTS_*` values, or the store is closed and the check fails; nothing in the run reaches the gateway.

**One batch of 20,000** (M23 §15.4). `npm run db:seed:load -- --batch 20000` makes a course with one batch of that size, 40 lessons and three tests, and writes `tests/load/.batch.json` (git-ignored, good for 12 hours). `tests/load/big-batch.js` sends the students' pages at `RATE` (300), half of them for that batch's students, and beside them at `STAFF_RATE` (20) the pages of those who run it; the same marks hold for each kind by itself.

**A college of 2,400** (M24 T13). `npm run db:seed:load -- --college --sessions 2400` adds one University that keeps marks and outcomes: 48 sections, whose 336 classes of a term the worker's own job makes, each with a survey open that half its students have answered, and with its marks and attainment worked out. The cookies are those of its students alone, and `pages.js` then opens their Marks and Outcomes beside the rest; the same marks hold.

**A test at the edge** (EXM-07, M20c T8). `npm run db:seed:load -- --exam 5000` makes a test of 200 questions for the first 5,000 load students, packs it for the edge and writes `tests/load/.exam.json` (git-ignored, good for 12 hours); it opens three minutes later (`--opens`). `tests/load/exam-start.js` plays each student's phone: a ticket and the locked paper beforehand, **Start** within one second for all, `SAVES` answers (60) one every `EVERY` seconds (6), and the hand-in, with connections cut at random; two in a hundred give their last five answers without one and come back once their time is over (M27). It fails unless every start is answered within 2 s, saves have p95 < 500 ms and every check holds. `tests/load/exam-check.ts` then compares each student's answers, the late ones too, and their marks with the database. The steps, with our server stopped for five minutes in the middle, are at the top of the script. It runs against a copy of the service with a queue and a bucket of its own, made from `edge/wrangler.jsonc` with other names; never against the ones a real test uses. TST-08's bar for tests our own server takes (5,000 starts in a minute) was passed on 21 Dec 2026 with this script's earlier form (commit `a2aca72`).

### 7.6 CI and release gates

`.github/workflows/ci.yml` runs on every push and pull request, on Node 24 after `npm ci`: **verify** (lint, typecheck, unit tests, `test:edge`, `test:runner`, `npm run build` with no env, `check:bundle`); **integration** (a Redis service and `mongodb-memory-server`, its `mongod` cached; service containers cannot start a replica set); **e2e** (Redis, Mailpit and RustFS services, a MongoDB replica set, LiveKit on the host network, Playwright's Chromium; it writes its own `.env.e2e`, builds with `build:e2e`, sets up indexes, bucket and fixtures, and keeps traces of failures).

A release goes out only when each box is ticked and recorded in `PROGRESS.md`:
- [ ] Every milestone in it is Done, its validation checklist signed by a person.
- [ ] CI green on the release commit, e2e included; `check:bundle` clean; no open question that blocks the release.
- [ ] `npm run db:indexes` ran against the target without errors.
- [ ] A backup taken, and a restore drilled within the last 30 days (§8.6).
- [ ] The load tests pass at the target's scale (§7.5).
- [ ] Release notes list the requirement ids delivered and the known gaps.

### 7.7 Reporting verification in `PROGRESS.md`

Every task ends with an entry under **Created · Not done · Assumptions · Open questions · Verification**. Under Verification paste each command and the summary line it printed, such as `npm run check → eslint: 0 problems · tsc: 0 errors · Tests 41 passed (41)`. List the manual steps you did and those you did not, with why. Never write "tested" without the output.

## 8. Operations

### 8.1 Environments

| Environment | Purpose | Data |
|---|---|---|
| Local | Development | A local MongoDB with seeded data |
| Test server | Follows `main` for demos and checks | Its own hosted database; never write to it from a development machine |
| Production | Customers | Real; changed only through the release gates (§7.6) |

Everything runs on any Linux host with Docker, or on managed equivalents (MongoDB Atlas, managed Redis, R2, LiveKit Cloud). Shape and sizing: `02-ARCHITECTURE.md` §15.

### 8.2 Environment variables

One schema, `lib/env.ts`, for the web process, the worker and scripts. A new variable changes `lib/env.ts`, `.env.example` (every variable with a safe placeholder), `tests/setup.ts` and this table in one commit.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `NODE_ENV` | no | `development` | `production` makes cookies secure; `test` alone turns `autoIndex` on |
| `APP_URL` | yes | | Absolute: links in emails, OAuth redirects, invitation ids; on https the cookies of one host are `__Host-` ones |
| `SITE_DOMAIN` | no | `APP_URL`'s host | M19 T7b: every workspace's address is `<slug>.<SITE_DOMAIN>`; it needs a wildcard DNS record and certificate where the site is reached by others |
| `MONGODB_URI`, `REDIS_URL` | yes | | A replica set; Redis holds the queues and, unless the next names another, all that Redis holds |
| `REDIS_FAST_URL` | no | `REDIS_URL` | M18b: a Redis beside the server for what a click waits for: rate limits, cache-tag expiry and its broadcast, spent hop links, the app's sign-outs (`nearRedis()`, `lib/queue.ts`). Every web process and the worker must reach the same one |
| `SESSION_PASSWORD` | yes | | At least 32 characters (§5.6) |
| `S3_ENDPOINT` | yes | | Cloudflare R2's address, or RustFS's locally. R2 is reached by the S3 protocol, hence the names; Amazon's S3 is not used |
| `S3_REGION` | no | `auto` | `auto` for R2; `us-east-1` for RustFS |
| `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | yes | | A private bucket; a key that reads and writes only it |
| `S3_FORCE_PATH_STYLE` | no | `false` | `true` for RustFS |
| `WORKER_QUEUES` | no | `mail,media,sync,compute` | M22: the queues a worker serves and whose schedulers it registers. The main server: `mail,sync,compute`; the live server's worker: `media` |
| `SMTP_HOST`, `SMTP_PORT`, `MAIL_FROM` | yes | | The sending domain needs SPF and DKIM; Mailpit locally |
| `MAIL_PER_SECOND`; `MAIL_TOPIC_ARN` (M26) | no | 14; none | How many mail jobs a second; the topic bounces come on (`infra/README.md`, "Mail") |
| `SMTP_SECURE`; `SMTP_USER`, `SMTP_PASSWORD` | no | `false`; none | Mailpit needs no login |
| `LIVEKIT_URL`, `LIVEKIT_API_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | yes | | The browser's URL (passed as a prop) and the room service URL; the secret has at least 32 characters; both match the engine's keys and webhook key |
| `LIVEKIT_EGRESS` | no | `off` | `on` only where Egress runs; otherwise recording stays hidden |
| `CODE_RUNNER_URL`, `CODE_RUNNER_TOKEN` | no | none | Our code runner's address and the key it lets our server in by (`infra/README.md`, "The code runner"). Without both, running a coding question says the runner is not set up |
| `PAYOUT_DETAILS_PASSWORD` | no | none | Seals the bank account numbers and PANs payouts go to (M21): 32 characters or more, of its own. It is not `SESSION_PASSWORD`, which may be rotated; this one may never change once an account is saved, or the accounts no longer open. Without it a bank account cannot be saved |
| `PAYMENTS_KEY_ID`, `PAYMENTS_KEY_SECRET`, `PAYMENTS_WEBHOOK_SECRET` | no | none | The payment gateway's key, its secret and the secret its webhooks are signed with (M21). Without all three the store stays closed (`storeMissing` names "payment gateway"); nothing else needs them |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | no | none; `gpt-5.4-mini` | Without the key AI help is off; any model with structured outputs works |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET` | no | | All six, or GitHub is "not set up"; the key may use `\n` escapes |
| `EXPO_ACCESS_TOKEN` | no | | Push notices to the student app |
| `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_API_TOKEN` | no | | M19b: clearing the CDN; both, or nothing is cleared |
| `EDGE_URL`, `EDGE_TICKET_KEY`, `EDGE_PAPER_KEY`, `EDGE_QUEUE_ID`, `CLOUDFLARE_ACCOUNT_ID` | no | | M20c: the edge service, with `CLOUDFLARE_API_TOKEN` (Queues: Edit). All six, or every test is taken through the origin. `EDGE_TICKET_KEY` is the service's own secret too; `EDGE_PAPER_KEY` (M27) is ours alone, and the server does not start with the first and without the second. Each has at least 32 characters, and may be the new key and the old with a space between while it is changed; each environment has its own service and queue (`infra/README.md`) |
| `EDGE_QUEUE_API` | no | Cloudflare's | Only the browser tests set it, to stand in for the queue |
| `PAYMENTS_API` | no | the gateway's | Only the browser tests set it, to `tests/e2e/fake-gateway.ts`, which stands in for the payment gateway (M21 T21) |
| `LOG_LEVEL` | no | `info` | `debug`, `info`, `warn`, `error` |

Scripts also read `SEED_PASSWORD` (commented in `.env.example`) and `E2E_PASSWORD`; tests read `TEST_MONGODB_URI` and `TEST_REDIS_URL`.

### 8.3 Local development

Needs Node.js 24 and Docker with Compose. `compose.yaml` runs `mongo:8.0` (replica set `rs0`, made by its healthcheck), `redis:8.6` (AOF, `noeviction`), `rustfs/rustfs:1.0.1` (S3 on 9000, console on 9001) and `axllent/mailpit:v1.31`; LiveKit sits behind the `live` profile (§8.4).

1. `npm ci` (its `postinstall` copies MediaPipe's wasm), then `docker compose up -d` and wait for `mongo` to be healthy (`docker compose ps`).
2. `cp .env.example .env.local` and fill it in; connect to MongoDB with `?replicaSet=rs0&directConnection=true`.
3. `npm run s3:setup` (the bucket and its CORS rule), then `npm run db:indexes`, and again whenever a pull changes an index. Only on a local database: it also moves what an older release wrote, which on the live one is the deploy's work.
4. `npm run admin:create -- --email <you> --name "<name>"` prints a one-time invitation link. Or `npm run db:seed` for development data, with every account active when `SEED_PASSWORD` is set; the seed refuses production and any hosted database unless given `--allow-remote`.
5. `npm run dev`, and `npm run worker:dev` in another terminal. Mail at http://localhost:8025, the storage console at http://localhost:9001.

Without Docker on macOS, `brew install minio` stands in for RustFS: `MINIO_ROOT_USER` and `MINIO_ROOT_PASSWORD` set to the S3 keys of `.env.e2e`, then `minio server <a folder outside the repo> --address 127.0.0.1:9000`. Its Homebrew formula is deprecated. MinIO answers every origin itself and refuses a bucket's own CORS rule, so `s3:setup:e2e` makes the bucket and then stops with `NotImplemented`, which is harmless there.

`next dev` loads `.env` then `.env.local`; the worker and scripts load the same files with `--env-file-if-exists`, so `.env.local` wins. A missing variable fails loudly through `env()`.

### 8.4 Live engine and code runner locally

- **LiveKit:** `livekit.yaml` holds development keys and sends webhooks to `http://localhost:3000/api/webhooks/live` (dev) and `:3100` (e2e). On Linux, `docker compose --profile live up -d livekit` (host network, so webhooks reach `localhost`); on macOS, `brew install livekit` and `livekit-server --config livekit.yaml`. Set `LIVEKIT_URL=ws://localhost:7880` and `LIVEKIT_API_URL=http://localhost:7880`, and run the worker: it finalizes attendance after a class.
- **The code runner** (M20d) is not run locally: point `CODE_RUNNER_URL` and `CODE_RUNNER_TOKEN` at a deployed one, or leave them out. The suites use stand-ins (`tests/e2e/fake-runner.ts`, `tests/runner/sandbox.ts`).

### 8.5 Build and deploy

- `npm run build` needs no environment and writes `.next/standalone` with `server.js` and `cache-handler.mjs`. Copy `.next/static` to `.next/standalone/.next/static` and `public` to `.next/standalone/public` (as `npm run start:local` does), then `node .next/standalone/server.js`; `next start` does not serve a standalone build. The worker runs from source, `npm run worker` (`tsx --conditions=react-server worker/index.ts`), with `node_modules` and its `ffmpeg-static` binary.
- There is no Dockerfile in the repository. The test server's deploy script lives on that server, not here.
- **Deploy:** take a backup (§8.6); run `npm run db:indexes` against the target (`scripts/sync-indexes.ts` first moves what an older release wrote, as `scripts/migrate-m24.ts` says, then creates collections and indexes, and drops only the indexes it lists as retired, before creating the rest: an index whose fields or options changed keeps its old copy otherwise, which can refuse good writes); roll out the worker, then the web processes one at a time behind `/api/health`; smoke-test (health, sign in, open a course); record the release in `PROGRESS.md`. The origin proxy must set the client address as §5.3 says.
- **LiveKit in production:** Linux machines with host networking and a public IP; open UDP 50000–60000, TCP 7881 and TCP 443 for TURN over TLS, since many campus and mobile networks block UDP. Several nodes share one Redis (`redis:` in `livekit.yaml`); a room lives on one node. Production keys and `webhook.api_key`; the webhook URL is `https://<APP_URL host>/api/webhooks/live`. Egress records a room and uploads the MP4 straight to the bucket; it shares the engine's Redis, needs 2–4 CPUs and about 1 GB per running recording, and belongs on its own machine; set `LIVEKIT_EGRESS=on` where it runs.

### 8.6 Backups and restore

- MongoDB: a nightly `mongodump --oplog` (or the managed service's continuous backup) kept 30 days, and a weekly copy off-site kept 6 months.
- Object storage: R2 has neither versioning nor object lock, so deletions of files are deferred and backups are copied to a separate bucket; M26 designs both (`milestones/M26-launch.md` §8.5). `scripts/s3-setup.ts` sets only CORS.
- Redis: AOF on. Lost queues are recoverable: schedulers register again on worker start and syncs run again.
- **Restore drill** every 30 days into a scratch environment; record the date and how long it took in `PROGRESS.md`.

### 8.7 Monitoring and alerting

| Signal | Source | Alert when |
|---|---|---|
| Uptime | An outside monitor on `/api/health`, `/api/health/platform` and `live.` every minute (`infra/README.md`, "The alerts") | 2 failures in a row |
| Errors | `lib/failures.ts`: faults of ours, from `lib/action.ts`, `lib/mobile/route.ts` and `instrumentation.ts`; the JSON logs, `level: "error"`, say which | 10 in 5 minutes. Not a share of all requests: on a quiet day one would ring the phone |
| Latency | Load balancer metrics | p95 above 1.5 s over 10 min |
| Failed jobs | Settings, **Background work that failed** (the workspace's own jobs out of tries, with Retry), and `/platform/health` (every queue's); the worker logs `job failed` | More than 20 in an hour, or a sync failing 3 times |
| Live engine; database | LiveKit's metrics; MongoDB's metrics | Its documented thresholds; replication lag above 10 s or disk above 80 % |

From M19: failed jobs move to the superadmin console (`platformRetryJob`).

### 8.8 Support

| Request | Who | How |
|---|---|---|
| Cannot sign in | Support or admin | **People** → the person → **Send password reset link**; never set a password by hand |
| Cannot see a course | Support, then admin | Check the enrolment on the class's People tab |
| Wrong attendance; wrong mark | Teacher | Mark attendance by hand on the class; regrade the hand-in (both audited). Locked marks need an admin to unlock with a reason |
| End-semester import errors | Whoever keeps the marks | `/exams/<intakeId>`, step "Exam marks back": read which lines are wrong, put them right in the file, upload it again |
| GitHub commits missing; a failed job | Admin | Settings: retry the project's sync under **GitHub**, or the job under **Background work that failed** (audited `job.retried`); check the App installation |
| A live class failing | Admin | Check LiveKit; reschedule; mark attendance by hand |
