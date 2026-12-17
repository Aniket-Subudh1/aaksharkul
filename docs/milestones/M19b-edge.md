# M19b · The edge and the bill

| | |
|---|---|
| Depends on | M18 (the server-side cache and its tags, `cache-handler.mjs`, `lib/cache-tags.ts`; the load test `tests/load`); M19 (a workspace's address by host, `proxy.ts`, `/api/address/known`, `scripts/seed-load.ts` over 221 workspaces, the test server as rebuilt on 17 Dec 2026) |
| Requirements | EDG-01 … EDG-10 (01 §12.1b) |
| Decisions | D25 (cheap by design, on mainstream platforms), D26 (the database stays managed), D29 (heavy things on the CDN), D1 (records live), D3 (proved by load tests) |
| Modules | — |
| Permissions | — |
| Collections | None new. Indexes that no query uses are removed (T1) |
| Routes | Changed: `/login` and `/signup` on the main site (static). Nothing new, nothing removed |
| Packages | — |
| Env vars | `ASSET_URL` (optional: the one place static files are loaded from; without it, the page's own host). `CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_API_TOKEN` (optional, together: clearing the edge; without them nothing is cleared, as on a development machine). On the server only: `S3_*` point at R2; `BACKUP_MONGODB_URI` and `BACKUP_S3_*` for the copies |
| Components | — |

## 1. Goal

Today one server sends everything: every page, 16 MB of scripts and styles, a 19 MB proctoring engine, icons, artwork and every file. Nothing is on a CDN, files sit on the server's own disk, the database has no copy outside Atlas, and the server exists only as the commands typed into it on 17 Dec 2026.

After M19b the heavy and unchanging things come from Cloudflare's CDN, which does not charge for traffic; files are on R2; a page costs the server about half of what it costs now; the database has a copy outside Atlas every six hours; and the server can be rebuilt, or a second one added, from scripts in an hour. The monthly bill does not rise: every part used here is free at this size.

This milestone changes no screen. It is the ground M20c (tests at the edge), M21 (public pages) and M22 (video) stand on.

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| D25 | "reliable technically not by using some cheap cloud provider" | The server stays where it is, on a mainstream host. Savings come from serving less from it |
| D26 | "Self host will be problematic … atlas free" | Atlas stays. Its limits decide the plan (02 §15.4), so database trips and size are counted |
| D29 | "put many heavy things on cdns" | §3, EDG-02, EDG-03 |
| Next's bundled guide `cdn-caching.md` | A static page is sent with `s-maxage=31536000`; a dynamically rendered page with `private, no-cache, no-store`. "CDN-level caching alone does not support on-demand revalidation." The `_rsc` search parameter "must be included in the cache key"; the `rsc` header must reach the server | One Cloudflare rule, "may be cached; obey the origin's headers", is safe by construction. We clear the edge ourselves. Cloudflare's default cache key keeps the query string |
| Next's bundled guide `self-hosting.md` | Static files are sent `public, max-age=31536000, immutable` and "cannot be overridden"; `assetPrefix` hosts them on another domain | EDG-02 |
| Cloudflare, default cache behaviour (fetched 17 Dec 2026) | Caches by file extension; `.wasm`, `.json` and HTML are not on the list. Never caches a response with `Set-Cookie`, or `Cache-Control: private`, `no-store`, `no-cache` or `max-age=0`. Largest cached file on the Free plan: 512 MB | The cache rule is needed for the proctoring engine and for pages; a signed-in page can never be cached |
| Cloudflare, tiered cache (same day) | Smart Tiered Cache is on the Free plan; on a miss only the upper tier asks the origin | Turned on |
| Cloudflare, Universal SSL limits (same day) | The free certificate covers the domain and its first level | `*.lms.devsomeware.com` is one level too deep (Q-P4, M19 Q12): addresses on the test server stay direct, and load their static files through the main site (EDG-02) |
| Atlas, Free cluster limits (same day) | 0.5 GB, 100 operations a second, 500 connections; `mongodump --oplog` is refused; backups are a private preview | Our own copy (EDG-06); operations counted (EDG-10) |
| 02 §15.2, PROGRESS M19 Q18 | The load bar is 300 requests a second with a p95 under 800 ms; since M19 a page costs about 10 ms of server time and the bar is not met on the laptop | EDG-07 |

Facts from the code and the server (17 Dec 2026):

- `/login` on the test server answers `cache-control: private, no-cache, no-store`; it is 54 KB and loads 15 script and style files. `(auth)/layout.tsx:34,54`, `login/page.tsx:16` and `signup/page.tsx:57` call `connection()`.
- `.next/static` is 16 MB; the largest script is 1.8 MB. `public/` is 22 MB: `mediapipe/` 19 MB (two `.wasm` files of 9.4 MB), `icons/` 2.7 MB, `art/` 0.5 MB, `excalidraw/` 0.5 MB.
- `components/page-icon.tsx` imports each PNG and hands the whole import to `next/image`: a lessons page carries 60 such objects and about 10 KB of placeholder data nobody sees. That page is 180 KB: 85 KB of HTML (44 KB of it class names) and 92 KB of data for React.
- A CPU profile of the load test shows about 10 ms of server time a page, most of it rendering; no slow query.
- `readLessonTree` is cached (`lib/data/content.ts`); `getLesson` reads the lesson's own document from the database on every view (`lib/data/content.ts:175`).
- `lib/db.ts:10` connects with `maxPoolSize: 20` and no compression.
- The load database holds 30,221 learners in 532 MB of records and 347 MB of indexes: 29 KB a learner, 40 % of it indexes.
- Files use `S3_*` through `lib/integrations/storage.ts`; on the server they point at RustFS on `127.0.0.1:9000`, reached as `files.lms.devsomeware.com`.
- `lib/rate-limit.ts` takes the first `X-Forwarded-For` entry, which a client behind Cloudflare controls (Q-P10).
- The server: Caddy with the layer-4 module routes port 443 by name to LiveKit, TURN and the site; units `aaksharkul-web`, `aaksharkul-worker`, `aaksharkul-deploy.timer`, `rustfs`; settings in `/etc/aaksharkul/`. None of it is in the repository.

## 3. Scope

### In

| Id | What is built |
|---|---|
| EDG-01 | The main site behind Cloudflare with an origin certificate; for the main site's host the server answers Cloudflare only and takes the visitor's address from `CF-Connecting-IP` |
| EDG-02 | `/_next/static`, `/mediapipe`, `/excalidraw`, `/icons` and `/art` served from the CDN for every address, through `ASSET_URL` |
| EDG-03 | The main site's `/login` and `/signup` are static pages, cached at the edge; a deploy clears the edge |
| EDG-04 | A browser test that fails if any signed-in route may be cached |
| EDG-05 | Files on R2; RustFS stopped |
| EDG-06 | A copy of the database to R2 every six hours, 30 days kept; every week the newest copy is restored into a throwaway database and its counts compared |
| EDG-07 | A page's cost cut (aim: 5 ms of server time, 100 KB); the load bar measured again |
| EDG-08 | `infra/`: the server's setup, its services, Caddy's settings and the deploy as scripts; web processes restarted one at a time |
| EDG-09 | An uptime check that tells the owner; Atlas alerts at 70 % of the plan's size and speed |
| EDG-10 | Database operations a page counted and cut; a lesson's own text read through the server's cache; unused indexes removed |

### Out

| Out | Why |
|---|---|
| Addresses (`*.lms.devsomeware.com`) behind Cloudflare | Needs a paid certificate for the second level, or the platform's own domain (Q-P4), whose first level is free. M26 |
| Public pages of the store and a workspace's site at the edge | M21 and M25 build those pages; they use what EDG-03 proves |
| Video and files through the CDN with checked links | M22 (its Q9) |
| A second server and a load balancer | Before the first paying customer (M26). `infra/` makes it an hour's work |
| Nightly locked backups with a record on the console; restore to a minute | M26 (LCH-03). EDG-06 is the copy that exists until then |
| Counting each workspace's use | M26 (LCH-06, LCH-07) |

## 4. Journeys

Nobody sees a new screen. What a person can notice:

1. **A student on a slow phone** opens their school's address. Scripts and styles arrive from a Cloudflare location near them instead of from Mumbai. A proctored test's camera check starts without a 9 MB download from our server.
2. **The owner deploys.** Pages keep answering while the web processes restart one after another; the edge is cleared, so nobody holds a sign-in form of the old build.
3. **Atlas loses the data, or someone deletes a collection.** The owner runs `infra/restore.md`'s three commands and has the records of at most six hours ago in a new database.
4. **The server is lost.** A new one is rented; `infra/bootstrap.sh` and one deploy bring the site back.

## 5. Data model

No collection changes. T1 lists the indexes that no query used during the load test, the integration suite and the browser suite, read with `$indexStats` on the local load database. An index is removed only if no DAL function can use it; each removal changes its model, `03-ENGINEERING.md` §4 and `PROGRESS.md` in the same commit. Dropping an index from the Atlas database is the owner's word each time.

R2 keys added: `backups/db/<YYYY-MM-DD>T<HH>.archive.gz` and beside it `.json` (collection counts, bytes, sha256), in a bucket of their own.

## 6. Permissions and modules

None.

## 7. Screens

None change. `/login` and `/signup` on the main site look the same and become static: what they read from the request (`next`, the step of sign-up, a code's id) is read in the browser or in the action, not while rendering.

## 8. Server

### 8.1 What may be cached at the edge

One Cloudflare cache rule for the main site: every request is eligible; the origin's `Cache-Control` decides. Then:

| Response | Header the app sends | At the edge |
|---|---|---|
| `/_next/static/**` | `public, max-age=31536000, immutable` | Kept a year |
| `/mediapipe/**`, `/excalidraw/**`, `/icons/**`, `/art/**` | `public, max-age=86400, s-maxage=31536000`, set in `next.config.ts`: their names carry no hash, so a browser keeps one a day | Kept until a deploy clears the edge |
| A static page (`/login`, `/signup` on the main site) | `s-maxage=31536000` | Kept until cleared |
| Any page or data that read a cookie, a header or `connection()` | `private, no-cache, no-store` | Never |
| Any response with `Set-Cookie` | | Never |
| `/api/**` | none or `no-store` | Never |

The edge is cleared by `lib/integrations/cdn.ts`: `purgeEverything()` at the end of a deploy, because a cached form names the old build's actions. M21 adds clearing by tag for its public pages.

### 8.2 One place for static files (EDG-02)

`next.config.ts` sets `assetPrefix` from `ASSET_URL` and sends `Access-Control-Allow-Origin: *` on the static folders (fonts and `.wasm` are refused across hosts without it). The three loaders of files in `public/` (the proctoring engine, the whiteboard's fonts, the artwork) take the same base. Read `assetPrefix.md` and `headers.md` in the installed docs first: if a header cannot be added to `/_next/static`, stop and report (law 8).

### 8.3 Fewer database trips (EDG-10)

- **Counted in T0** with `tests/load/page-cost.mjs`: 16 to 36 operations a page. Eleven or twelve are the same on every page: the address's workspace (read twice), the account, its membership here and that role, every membership with its roles and workspaces, and four reads for the menu (test grants, courses taught, enrolments, unread notices). The rest are the page's own, several of them the same read made twice or four times.
- **Cut in T1**: one read of a thing in one request, and no read whose answer is already known (a student's session teaches nothing, so it never asks). Every access check stays live (D1): nothing here is kept between requests.
- **What is left, and why.** Seven reads are shared by every page and stay: the account, the workspace, the membership and its roles (the session, checked live), and the menu's test grants, enrolments and unread count. A course's tabs repeat three more (the course, the enrolment, the student's progress), because the header above them is a region of its own that a browser may load ahead of a click (`'use cache: private'`, 02 §6.2) and shares no read with the page; changing that is M18's design, not this milestone's. Home still reads a student's active courses in four places, each with other fields. The aim of 8 a page written before T0 cannot be met without folding the session's reads into one aggregation across collections, which is not worth its risk in the code that decides who may see what; the aim is now no read repeated within a page, and 12 or fewer on the commonest pages.
- `getLesson` keeps its access check and its read of the viewer's own progress, and takes the lesson's document from a cached inner read (`'use cache'`, `facts`, tag `content:<offeringId>`, workspace id first: 02 §6.3). Other reads move the same way only if T0 shows them on a hot page and they hold no record.
- **Compression is left off.** The driver's `compressors` option takes `zlib` without another package (`snappy` and `zstd` need one). Measured with `compressors=zlib` on the address: 20 to 42 % fewer bytes from the database on the heavier pages and 8 to 30 % on the lighter (a page pulls 3 to 14 KB), for 1 to 4.7 ms more processor time a page. Traffic is not charged on Free or Flex; it is looked at again at step 3 of the ladder.

### 8.4 A lighter page (EDG-07)

In order of what T0 measures as largest:

- `components/page-icon.tsx` passes `src`, `width` and `height`, not the whole import.
- The year calendar in `components/charts.tsx` draws one element a week or one picture, not one element a day.
- The menu in `app/(app)/layout.tsx` and `components/app-nav.tsx` is not sent again with every page's data.
- Repeated class strings on rows become one class in `app/globals.css` where the same string appears more than 20 times on a page.

No look changes; the browser suite's screenshots decide.

### 8.5 Copies of the database (EDG-06)

| Script | Does |
|---|---|
| `scripts/backup.ts` | `mongodump --uri $BACKUP_MONGODB_URI --archive --gzip` with a read-only database user; sha256; counts of every collection; uploads both files with the storage adapter's backup target; removes copies older than 30 days. No `--oplog`: Free and Flex refuse it, so a copy is as of the minutes it took |
| `scripts/restore-check.ts` | Downloads the newest copy, checks the sha256, restores it into a `mongod` it starts on `127.0.0.1` in a temporary folder, compares every collection's count with the copy's own list, prints the time taken, stops the `mongod`. Refuses any `--uri` that is not `127.0.0.1` |

Both run from `infra/` timers on the server. A failed run exits non-zero and the uptime service's heartbeat is missed (EDG-09). M26 adds the record on the console and the locked bucket.

### 8.6 The server as scripts (EDG-08)

`infra/bootstrap.sh` (firewall, keys-only SSH, Node, Caddy with the layer-4 module, Redis, LiveKit, the journal's cap), `infra/Caddyfile`, `infra/units/*.service` and `*.timer`, `infra/deploy.sh` (build beside the running release; swap; restart web processes one at a time, each waited for on `/api/health`; keep two releases; clear the edge), `infra/README.md` (first setup, a second server, restore). They are the files on the test server today, read from it and made repeatable; no secret is in them.

Caddy, for the main site's host only: refuse a caller that is not in Cloudflare's published ranges, and set `X-Forwarded-For` to `CF-Connecting-IP`. Addresses keep today's rule.

## 9. Integrations

| Adapter | Change |
|---|---|
| `lib/integrations/cdn.ts` (new) | `purgeEverything()`: one `POST` to Cloudflare's `purge_cache` for the zone. Does nothing when the two variables are absent. 02 §14 gains its row |
| `lib/integrations/storage.ts` | `uploadFromFile` and `downloadToFile` gain a `target` of `'app'` or `'backup'`, the second using `BACKUP_S3_*` (as M26 §8.5 writes it) |

## 10. Rules and calculations

None: no mark, attendance or money is touched.

## 11. Security, privacy and abuse

- **Nothing personal at the edge.** Only the app's own headers make a response cacheable, and Next sends `private, no-store` for anything rendered for a request. EDG-04's test walks every signed-in route of the navigation spec and fails on a response without it.
- **The origin trusts Cloudflare, not a header.** For the main site's host Caddy refuses other callers, so `CF-Connecting-IP` cannot be forged (settles Q-P10 and M19 Q13 for that host).
- **The backup user reads only.** Its password is on the server alone. The bucket of copies has its own token.
- **A static sign-in page holds no secret**: the form's action id is the build's, and the action checks everything again.

## 12. Performance and cost

| What | Before | Aim | Measured by |
|---|---|---|---|
| Requests a first visit sends our server | 23 (sign-in) to 75 (lessons); 370–750 KB | the page itself and what the edge has not seen yet | a browser's network log in T0; Caddy's log in T8 |
| Server time a page | 6–13 ms of CPU | 5 ms | `tests/load/page-cost.mjs` |
| Page weight | 84–257 KB (lessons 176) | 100 KB | `tests/load/page-cost.mjs` |
| Database operations a page | 16–36, 23 on average; after T1 10–29, 17 on average | no read repeated in a page; 12 or fewer on the commonest | `tests/load/page-cost.mjs` |
| The load bar | not met on the laptop | 300 a second, p95 under 800 ms | `tests/load/pages.js` |

**Cost.** Cloudflare Free: $0. R2 under 10 GB: $0. The copies: a few MB each. The uptime check: a free plan. Nothing here adds to the bill.

## 13. Migration and rollout

1. T0 to T7 change code and scripts; nothing on the server moves.
2. T8 (Cloudflare in front) is done at a quiet hour: the origin certificate first, then the proxy turned on, then the rule. Turning the proxy off again undoes it.
3. T9 (R2): the few files on RustFS are copied, `S3_*` changed, a file opened from a school's address, then RustFS stopped. Its data is kept a week.
4. T10 and T11 follow R2.

## 14. Tasks

One commit each. T8 to T11 need the owner's Cloudflare and Atlas accounts (§19 Q1).

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T0 | Measure | `tests/load/page-cost.mjs`; numbers into `PROGRESS.md` | requests and bytes a page view, server time and operations a page for the five heaviest pages, are written down with their commands | `M19b(measure): what a page costs today` |
| T1 | Fewer database trips | `lib/auth/{host,session}.ts`, `lib/data/{content,notifications,classroom}.ts`, `app/(app)/layout.tsx`, the pages whose reads repeat, models whose unused indexes go, `03-ENGINEERING.md` §4 | operations a page fall, each named; suites pass | `M19b(data): …`, one for each cut |
| T2 | A lighter page | `components/page-icon.tsx`, `components/charts.tsx`, `app/(app)/layout.tsx`, `components/app-nav.tsx`, `app/globals.css` | weights and server time of T0's pages, again; the browser suite passes | `M19b(page): lighter pages` |
| T3 | The load bar | `PROGRESS.md` | the bar met, or the measured limit written down with what holds it | `M19b(load): the bar measured again` |
| T4 | Clearing the edge | `lib/integrations/cdn.ts`, `lib/env.ts`, `.env.example`, `02-ARCHITECTURE.md` §14 | a unit test: one request to the right address with the token; nothing sent without the variables | `M19b(cdn): clear the edge` |
| T5 | One place for static files | `next.config.ts`, the loaders of `public/` files, `lib/env.ts` | with `ASSET_URL` set, a page at a school's address loads every script, style, font and the proctoring engine from it; without it, as today | `M19b(cdn): static files from one place` |
| T6 | Static sign-in and sign-up | `app/(auth)/layout.tsx`, `login/page.tsx`, `signup/page.tsx` | the build lists both as static; `curl` shows `s-maxage`; the auth specs pass | `M19b(auth): sign-in and sign-up as static pages` |
| T7 | The server as scripts | `infra/**`, `02-ARCHITECTURE.md` §3 | a fresh virtual machine reaches `/api/health` from the scripts alone | `M19b(ops): the server as scripts` |
| T8 | Cloudflare in front | the server; `infra/Caddyfile` | §16's edge criteria | `M19b(ops): the main site behind Cloudflare` |
| T9 | Files on R2 | the server's settings; `scripts/s3-setup.ts` run | upload and download from a school's address; RustFS stopped | `M19b(ops): files on R2` |
| T10 | Copies of the database | `scripts/backup.ts`, `scripts/restore-check.ts`, `lib/integrations/storage.ts`, `infra/units/` | two copies six hours apart; one restore check passed | `M19b(ops): a copy of the database every six hours` |
| T11 | Alerts | `infra/README.md` | the owner's phone rings when the site is stopped for the test | `M19b(ops): alerts` |
| T12 | Proof | `tests/e2e/edge.spec.ts` | EDG-04's test; a deploy during a k6 run with no failed request | `M19b(proof): nothing personal at the edge` |

## 15. Tests

- Unit: `cdn.ts` with `fetch` replaced; `lib/domain` is untouched.
- Integration: `getLesson` returns the same value before and after a lesson is edited and its tag expired; a student never gets an unpublished lesson from the cached read.
- Browser: `tests/e2e/edge.spec.ts`; the auth specs; the whole suite after T2.
- Load: `tests/load/pages.js` at 300 a second for 10 minutes; the same run through a deploy.

## 16. Acceptance criteria

| Id | Criterion |
|---|---|
| AC-M19b-01 | On the main site a script, a style, a font and `vision_wasm_internal.wasm` answer with `cf-cache-status: HIT` on the second request |
| AC-M19b-02 | `/login` and `/signup` on the main site answer `HIT`; after a deploy the first answer is `MISS` and carries the new build |
| AC-M19b-03 | Every signed-in route answers `cf-cache-status: DYNAMIC` or `BYPASS` and `cache-control` with `private` or `no-store` |
| AC-M19b-04 | A request to the server's address with the main site's name, not from Cloudflare, is refused |
| AC-M19b-05 | A page at a school's address loads no script, style, font or `.wasm` from that address |
| AC-M19b-06 | A file uploaded from a school's address is in the R2 bucket and downloads; port 9000 answers nothing |
| AC-M19b-07 | The newest copy is under six and a half hours old; the restore check's counts equal the copy's |
| AC-M19b-08 | T0's five pages: weight, server time and operations, before and after, are in `PROGRESS.md` |
| AC-M19b-09 | 300 requests a second for 10 minutes with a p95 under 800 ms, or the measured limit and its cause recorded and accepted by the owner |
| AC-M19b-10 | A deploy during the load run fails no request |
| AC-M19b-11 | A fresh machine serves `/api/health` after `infra/bootstrap.sh` and one deploy, with no step typed by hand beyond those in `infra/README.md` |

## 17. Validation checklist

A person walks these on the test server:

1. Open the main site in a private window with the network panel: scripts and styles show `cf-cache-status: HIT`.
2. Sign in as a teacher; open five pages; none shows `HIT`.
3. Open a school's address; the scripts come from the main site's host.
4. Upload a PDF to a lesson and open it as a student.
5. Ask for the list of copies; note the newest one's time.
6. Stop the web service for a minute; the alert arrives.
7. Read `PROGRESS.md`'s before-and-after table.

## 18. Risks

| Risk | Cover |
|---|---|
| A header cannot be added to `/_next/static`, so fonts fail across hosts | Found in T5 before anything is deployed; then addresses keep loading from their own host until they are behind the CDN |
| A cached sign-in form names actions of the old build | The deploy clears the edge last; the page's life at the edge is otherwise unbounded on purpose |
| Making the sign-in static moves a check into the browser | Nothing is decided in the browser: `next` is validated by the action as today |
| The laptop still cannot reach the bar | T3 records the limit and its cause; M26 measures on the real servers (LCH-02) |
| A copy without `--oplog` is not of one instant | Acceptable for the copy of last resort; restore to a minute comes with Atlas M10 (02 §15.4) |

## 19. Open questions

| Id | Question | For | Recommendation | Blocks |
|---|---|---|---|---|
| Q1 | The Cloudflare account: an R2 bucket for files and one for copies with their tokens, a token that may clear the cache, the origin certificate, the proxy turned on for the main site | @owner | Create them, or give a token that may | T8 to T11 |
| Q2 | Dropping an unused index from the Atlas database | @owner | Yes, each one named in `PROGRESS.md` first | T1's last step |
| Q3 | Who gets the alerts, and how (e-mail, a phone call) | @owner | E-mail and a push to the owner's phone from a free uptime service | T11 |
| Q4 | Is the bar to be met on the laptop, or is a recorded limit enough until M26? | @owner | A recorded limit is enough if a page meets its aims | T3 |
