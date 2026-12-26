# M19b · The edge and the bill

| | |
|---|---|
| Depends on | M18 (the server-side cache and its tags, `cache-handler.mjs`, `lib/cache-tags.ts`; the load test `tests/load`); M19 (a workspace's address by host, `proxy.ts`, `/api/address/known`, `scripts/seed-load.ts` over 221 workspaces, the test server as rebuilt on 17 Dec 2026) |
| Requirements | EDG-01 … EDG-10 (01 §12.1b) |
| Decisions | D25 (cheap by design, on mainstream platforms), D26 (the database stays managed), D29 (heavy things on the CDN), D1 (records live), D3 (proved by load tests) |
| Modules | — |
| Permissions | — |
| Collections | None new. Indexes that no query uses are removed (T1) |
| Routes | — |
| Packages | — |
| Env vars | `NEXT_PUBLIC_ASSET_URL` (optional, read at build time: the one host static files are loaded from; without it, the page's own host). `CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_API_TOKEN` (optional, together: clearing the edge; without them nothing is cleared, as on a development machine). On the server only: `S3_*` point at R2; `BACKUP_MONGODB_URI` and `BACKUP_S3_*` for the copies |
| Components | — |

## 1. Goal

Today one server sends everything: every page, 16 MB of scripts and styles, a 19 MB engine that blurs a camera's background in a live class, icons, artwork and every file. Nothing is on a CDN, files sit on the server's own disk, the database has no copy outside Atlas, and the server exists only as the commands typed into it on 17 Dec 2026.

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
| Cloudflare, default cache behaviour (fetched 17 Dec 2026) | Caches by file extension; `.wasm`, `.json` and HTML are not on the list. Never caches a response with `Set-Cookie`, or `Cache-Control: private`, `no-store`, `no-cache` or `max-age=0`. Largest cached file on the Free plan: 512 MB | The cache rule is needed for the background-blur engine and for pages; a signed-in page can never be cached |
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
| EDG-02 | `/_next/static` (with the icons and artwork, which the build names by their content), `/mediapipe` and `/excalidraw` served from the CDN for every address, through `NEXT_PUBLIC_ASSET_URL` |
| EDG-03 | The edge is cleared by tag; a deploy clears what keeps its name from build to build (`Cache-Tag: deploy`) |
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
| Public pages at the edge: the store, a workspace's site, and the main site's sign-in | M21 and M25 build their pages static from the start, with the tag of EDG-03. The sign-in was to come first (T6), and was moved: §14 |
| Video and files through the CDN with checked links | M22 (its Q9) |
| A second server and a load balancer | Before the first paying customer (M26). `infra/` makes it an hour's work |
| Nightly locked backups with a record on the console; restore to a minute | M26 (LCH-03). EDG-06 is the copy that exists until then |
| Counting each workspace's use | M26 (LCH-06, LCH-07) |

## 4. Journeys

Nobody sees a new screen. What a person can notice:

1. **A student on a slow phone** opens their school's address. Scripts and styles arrive from a Cloudflare location near them instead of from Mumbai. In a live class, blurring the camera's background starts without a 9 MB download from our server.
2. **The owner deploys.** Pages keep answering while the web processes restart one after another; the edge is cleared of the files that keep their name, so nobody gets a background-blur engine that does not match the new build's scripts.
3. **Atlas loses the data, or someone deletes a collection.** The owner runs `infra/restore.md`'s three commands and has the records of at most six hours ago in a new database.
4. **The server is lost.** A new one is rented; `infra/bootstrap.sh` and one deploy bring the site back.

## 5. Data model

No collection changes. T1 lists the indexes that no query used during the load test, the integration suite and the browser suite, read with `$indexStats` on the local load database. An index is removed only if no DAL function can use it; each removal changes its model, `03-ENGINEERING.md` §4 and `PROGRESS.md` in the same commit. Dropping an index from the Atlas database is the owner's word each time.

R2 keys added: `backups/db/<YYYY-MM-DD>T<HH>.archive.gz` and beside it `.json` (collection counts, bytes, sha256), in a bucket of their own.

## 6. Permissions and modules

None.

## 7. Screens

None.

## 8. Server

### 8.1 What may be cached at the edge

Since D32 (27 Dec 2026) no page of the app is behind the CDN, so none of the below is kept anywhere; the headers, the tag and the test stay, for the day a CDN is put in front again.

One Cloudflare cache rule for the main site: every request is eligible; Edge TTL **"Use cache-control header if present, bypass cache if not"**. The second half matters: Next sends no `Cache-Control` at all on the frames of routes with an id in their path (below), and Cloudflare's other choice would keep such a response for its own default time. Then:

| Response | Header the app sends | At the edge |
|---|---|---|
| `/_next/static/**` | `public, max-age=31536000, immutable` | Kept a year |
| `/mediapipe/**`, `/excalidraw/**` | `public, max-age=86400, s-maxage=31536000` and `Cache-Tag: deploy`, set in `next.config.ts`: their names carry no hash, so a browser keeps one a day | Kept until a deploy clears the tag |
| A static page (from M21) | `s-maxage` and the page's tags | Kept until cleared |
| Any page or data that read a cookie, a header or `connection()` | `private, no-cache, no-store` | Never |
| A route's frame loaded ahead of a click (a segment prefetch: `?_rsc=…` with `next-router-segment-prefetch`), route without an id | `s-maxage=31536000` and `Cache-Tag: deploy` | Kept until a deploy clears the tag: the same for everyone (02 §6.1), as `tests/e2e/edge.spec.ts` checks. It names its build's scripts, and a browser on the new build takes no frame of an older one (Next's segment cache treats it as missing), so a frame that outlived a deploy would cost the quick navigation |
| The same, route with an id (`/courses/[offeringId]/…`) | none | Never, by the rule's second half |
| Any response with `Set-Cookie` | | Never |
| `/api/**` | none or `no-store` | Never |

The edge is cleared by `lib/integrations/cdn.ts`, by tag only: Cloudflare advises against clearing everything, which would also drop the build's files that never change. `npm run edge:clear` (`scripts/clear-edge.ts`) clears `deploy` at the end of a deploy. M21 clears its public pages' own tags in the actions that change them.

### 8.2 One place for static files (EDG-02)

`next.config.ts` sets `assetPrefix` from `NEXT_PUBLIC_ASSET_URL` and sends `Access-Control-Allow-Origin: *` on `/_next/static`, `/mediapipe` and `/excalidraw` (fonts, `.wasm` and the model file are refused across hosts without it). The two loaders of files in `public/` (the live room's background blur, the whiteboard's fonts) take the same base. The page icons and the artwork are imported, so the build names them by their content and they travel with `/_next/static`. Per `assetPrefix.md`, the prefix covers `/_next/static` only; files in `public/` need the prefix written in. Per `headers.md`, Next's `Cache-Control` on its own files cannot be changed, other headers can.

Pictures: the logo and the three building tiles become 128-pixel files served as they are, like the page icons. The school artwork is shown at widths from 22rem to 57vw, so it stays resized; with a static-file host the build names it by that host, which `images.remotePatterns` must allow (Next's own approach for `assetPrefix`). A custom image loader that sends resizing to the static-file host was tried and dropped: with `loader: 'custom'` Next turns its own resizer off (404).

### 8.3 Fewer database trips (EDG-10)

- **Counted in T0** with `tests/load/page-cost.mjs`: 16 to 36 operations a page. Eleven or twelve are the same on every page: the address's workspace (read twice), the account, its membership here and that role, every membership with its roles and workspaces, and four reads for the menu (test grants, courses taught, enrolments, unread notices). The rest are the page's own, several of them the same read made twice or four times.
- **Cut in T1**: one read of a thing in one request, and no read whose answer is already known (a student's session teaches nothing, so it never asks). Every access check stays live (D1): nothing here is kept between requests.
- **What is left, and why.** Seven reads are shared by every page and stay: the account, the workspace, the membership and its roles (the session, checked live), and the menu's test grants, enrolments and unread count. A course's tabs repeat three more (the course, the enrolment, the student's progress), because the header above them is a region of its own that a browser may load ahead of a click (`'use cache: private'`, 02 §6.2) and shares no read with the page; changing that is M18's design, not this milestone's. Home still reads a student's active courses in four places, each with other fields. The aim of 8 a page written before T0 cannot be met without folding the session's reads into one aggregation across collections, which is not worth its risk in the code that decides who may see what; the aim is now no read repeated within a page, and 12 or fewer on the commonest pages.
- `getLesson` keeps its access check and its read of the viewer's own progress, and takes the lesson's document from a cached inner read (`'use cache'`, `facts`, tag `content:<offeringId>`, workspace id first: 02 §6.3). Other reads move the same way only if T0 shows them on a hot page and they hold no record.
- **Indexes no query uses** (found in T1 by logging every operation's plan on a local MongoDB while the integration and browser suites ran, 52,930 operations): 23 of 129 declared indexes were never used. Twelve of them are every partial index the models declare, all filtered by `$type`, which MongoDB's planner cannot match to an equality, so the lookups they were made for scanned instead: an account by e-mail at every sign-in (30,221 documents read in the load database, now 1), a student's ID at an ID sign-in (every membership of the workspace, now 1), a role by preset, a certificate by its code (the whole collection), a file by its key, a bank's questions. They are now filtered by a range and renamed; the old names are retired in `scripts/sync-indexes.ts`. Of the other eleven, four are expiry indexes, used by MongoDB itself, and seven back queries the suites do not reach (the console's lists, projects, polls); they are kept.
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
| `scripts/db-copy.ts` (`npm run db:copy`) | `mongodump --archive --gzip` with a read-only database user, the address given in a file only that user reads (never on the command line); refuses an address that names no database (without one mongodump copies `admin` too, which Atlas refuses below a dedicated plan); sha256; the documents of every collection as mongodump counted them; `db/<YYYY-MM-DDTHH>.archive.gz` and `.json` to the bucket of copies; removes copies older than 30 days; refuses a copy above 4.5 GB (one upload; R2's limit for one, 5 GiB, not verified). No `--oplog`: Free and Flex refuse it, so a copy is as of the minutes it took |
| `scripts/db-copy-check.ts` (`npm run db:copy-check`) | Downloads the newest copy, checks its sha256, restores it into a `mongod` it starts on `127.0.0.1` in a temporary folder (its log in a file there), counts every collection against the copy's summary, prints the time taken, stops the `mongod` and removes the folder. It takes no address, so it can name no other database. Any difference: exit 1 |

Both run from `infra/` timers on the server (`aaksharkul-copy.timer` every six hours, `aaksharkul-copy-check.timer` every Sunday), with `/etc/aaksharkul/backup.env`. `bootstrap.sh` installs MongoDB's tools and its server (8.0.40, Atlas's version) from MongoDB's own downloads; the server never runs as a service. A failed run exits non-zero and the uptime service's heartbeat is missed (EDG-09). M26 adds the record on the console and the locked bucket.

### 8.6 The server as scripts (EDG-08)

`infra/bootstrap.sh` (firewall, keys-only SSH, swap, Node, Redis, Caddy with the layer-4 module, the app's user and folders, the services; with `--live`, since 21 Dec 2026, a live server of its own instead: LiveKit behind Caddy, `infra/caddy.live.json`), `infra/caddy.json` and `infra/caddy.service.d/json.conf` (the layer-4 routes cannot be written as a Caddyfile), `infra/units/` (one web process per port, `aaksharkul-web@3100` and `@3101`; the worker; the deploy timer; LiveKit), `infra/livekit.example.yaml`, `infra/deploy.sh` (build beside the running release; restart the worker, then each web process, each waited for on `/api/health`; go back if one is unhealthy; keep two releases; clear the edge), `infra/README.md` (first setup, changing what runs, the recorder by hand). They are the files on the test server, read from it and made repeatable, with a second web process added; no secret is in them. RustFS is not in them: T9 replaces it with R2.

Caddy, in two steps, for the main site and the addresses alike (since 18 Dec 2026 the addresses are one level under the domain, and `www.` and `*.` are proxied):

1. **It knows Cloudflare** (done 25 Dec 2026). `CF-Connecting-IP` is believed only from Cloudflare's published ranges (written in `infra/caddy.json`); from anyone else the visitor is the one who connected. `X-Forwarded-For`, `-Host` and `-Proto` are written new for the app, whatever was sent: once a proxy is trusted, Caddy would pass on the host a client claims, and the app reads its workspace from it. Nobody is refused, so it is right with the main site's record proxied or not.
2. **It answers only Cloudflare** (done 26 Dec 2026), with one origin certificate for the domain and `*.`: whoever comes from elsewhere is answered 403. After the main site's record is proxied, never before: a browser that comes straight would be refused, and does not trust that certificate. One certificate also ends the wait, and Let's Encrypt's weekly limit, for each new address.
3. **Since 27 Dec 2026 it answers everyone again** (D32): the settings of step 1, with the Let's Encrypt certificates the server holds and one on demand for each new address. The records of the main site, `www.` and `*.` are "DNS only". Step 1's rule stays: a visitor's address is taken from Cloudflare's header only when the request comes from Cloudflare's ranges, so nobody can claim another address by coming straight.

## 9. Integrations

| Adapter | Change |
|---|---|
| `lib/integrations/cdn.ts` (new) | `clearEdge(tags)`: `POST` to Cloudflare's `purge_cache` for the zone, at most 100 tags a request (every plan). Does nothing when the two variables are absent; throws when Cloudflare refuses, also inside a 200. 02 §14 has its row |
| `lib/integrations/storage.ts` | `uploadFromFile` and `downloadToFile` gain a `target` of `'app'` or `'backup'`, the second using `BACKUP_S3_*` (as M26 §8.5 writes it) |

## 10. Rules and calculations

None: no mark, attendance or money is touched.

## 11. Security, privacy and abuse

- **Nothing personal at the edge.** Only the app's own headers make a response cacheable, and Next sends `private, no-store` for anything rendered for a request. EDG-04's test walks every signed-in route of the navigation spec and fails on a response without it.
- **The origin trusts Cloudflare, not a header.** For the main site's host Caddy refuses other callers, so `CF-Connecting-IP` cannot be forged (settles Q-P10 and M19 Q13 for that host).
- **The backup user reads only.** Its password is on the server alone. The bucket of copies has its own token.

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
2. T8 (Cloudflare in front), in this order, since another one takes the site down: the server knows Cloudflare (§8.6, step 1); in Cloudflare the encryption mode **Full (strict)**, **Email Address Obfuscation** off (it rewrites the page's HTML, which React then finds changed) and **Browser Cache TTL** at **Respect Existing Headers**; the main site's record proxied; the server answers only Cloudflare (step 2); static files from one host (`NEXT_PUBLIC_ASSET_URL`), a token that may clear the cache, and the cache rule. Done: the server answers only Cloudflare since 26 Dec 2026; static files come from one host and the server's token clears the cache since the same night; the cache rule is on since 27 Dec. The same day the owner took the app's pages off the proxy again (D32, measured: 0.5 s a click through Cloudflare from an Airtel line, 0.06 s straight): step 3 of §8.6. The cache rule still stands in Cloudflare and applies to nothing of the app. `live.` and `turn.` stay "DNS only". Until step 2 turning the proxy off undoes it; after it, the server's earlier settings are put back first.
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
| T5 | One place for static files | `next.config.ts`, the loaders of `public/` files, `lib/env.ts` | with `NEXT_PUBLIC_ASSET_URL` set, a page at a school's address loads every script, style, font and the background-blur engine from it; without it, as today | `M19b(cdn): static files from one place` |
| T6 | *Moved to M21.* The main site's sign-in and sign-up were to be the first static pages at the edge. Sign-up's steps read a code from the database, so only the sign-in could be static, and only by moving it out of the layout that reads the host for every address: a change to the sign-in for one request a visit, whose other 22 requests (scripts, styles, fonts) reach the CDN anyway. M21 builds its public pages static from the start and proves the pattern there | — | — | — |
| T7 | The server as scripts | `infra/**`, `02-ARCHITECTURE.md` §3 | a fresh virtual machine reaches `/api/health` from the scripts alone | `M19b(ops): the server as scripts` |
| T8 | Cloudflare in front | the server; `infra/caddy.json`, `infra/bootstrap.sh`, `infra/README.md` | §16's edge criteria | `M19b(ops): the main site behind Cloudflare` |
| T9 | Files on R2 | the server's settings; `scripts/s3-setup.ts` run | upload and download from a school's address; RustFS stopped | `M19b(ops): files on R2` |
| T10 | Copies of the database | `scripts/db-copy.ts`, `scripts/db-copy-check.ts`, `lib/integrations/storage.ts`, `infra/units/`, `infra/bootstrap.sh` | two copies six hours apart; one restore check passed | `M19b(ops): a copy of the database every six hours` |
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
| AC-M19b-02 | `vision_wasm_internal.wasm` answers `HIT` with `Cache-Tag` stripped by the edge; after `npm run edge:clear` the first answer is `MISS` |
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
| The live room's engine at the edge does not match a new build | The deploy clears `deploy` last; a browser keeps one at most a day |
| The laptop still cannot reach the bar | T3 records the limit and its cause; M26 measures on the real servers (LCH-02) |
| A copy without `--oplog` is not of one instant | Acceptable for the copy of last resort; restore to a minute comes with Atlas M10 (02 §15.4) |

## 19. Open questions

| Id | Question | For | Recommendation | Blocks |
|---|---|---|---|---|
| Q1 | The Cloudflare account: an R2 bucket for files and one for copies with their tokens, a token that may clear the cache, the origin certificate, the proxy turned on for the main site | @owner | Create them, or give a token that may | T8 to T11 |
| Q2 | Dropping an unused index from the Atlas database | @owner | Yes, each one named in `PROGRESS.md` first | T1's last step |
| Q3 | Who gets the alerts, and how (e-mail, a phone call) | @owner | E-mail and a push to the owner's phone from a free uptime service | T11 |
| Q4 | Is the bar to be met on the laptop, or is a recorded limit enough until M26? | @owner | Settled 17 Dec 2026: met on the laptop (T3) | — |
| Q6 | The test server uses Squarely's R2 keys, which reach every bucket of the account. Two of "Object Read & Write", one for each bucket? | @owner | Yes | — |
| Q7 | `*.lms.devsomeware.com` is proxied, and every school's address fails. Back to "DNS only"? | @owner | Yes, now | students at their address |
| Q8 | The database user's password was printed in the conversation (T10's entry). Change it? | @owner | Yes, now | — |
| Q5 | Apply `infra/` to the test server: two web processes behind Caddy and the deploy that restarts them one at a time. Its services restart once while it is done | @owner | Settled 21 Dec 2026: the old server is gone, and the main server that replaced it was set up with `infra/` | — |
| Q9 | The main server uses Redis of its own. Move to the Aiven Valkey of the laptop's `.env` instead? Nine other apps share its 297 MB, it keeps no AOF, a round trip takes 34 ms, and its `bull:mail` holds five old mails (M19 Q16); its database 1 is empty | @owner | Settled 21 Dec 2026: the Valkey ("its fine it just use it"), its database 1 | — |
