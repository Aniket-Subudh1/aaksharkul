# M25 · Own address and site builder

| | |
|---|---|
| Depends on | **M18** (speed rules, 02 §6). **M19**: workspaces and their `slug` (M19 §5.1, §10.1), the session `{ uid, sv, ws, entry? }` (M19 §8.2), `lib/tenancy.ts` (M19 §8.1), the switch route `(auth)/switch` and `/not-a-member` (M19 §7.2), the superadmin console (M19 §7.7). **M20**: the module registry `lib/schemas/modules.ts`, the one-page Settings (04-UX UX-11), `tests/e2e/ux.spec.ts` (04-UX §5). **M21**: the public course page and workspace page under `app/(public)/`, the listing fields and review actions, the own-link marker on checkout links (D13), the platform settings screen, the legal pages. Nothing from M22–M24. M26 runs the load and isolation proofs on the real servers |
| Requirements | SIT-01, SIT-02, SIT-03, SIT-04 (Must); SIT-05 (Should, built) |
| Decisions | D14 (the add-on, the site builder, React, R2); D12 (the platform sells, so checkout stays on the main site); D13 (a sale from the workspace's own address is an own-link sale); D5 (only the superadmin turns a module on); D1 (records stay live) |
| Modules | `site` (01 §6.3): its registry entry gains its permission, settings section and jobs |
| Permissions | `site.manage` (new, module `site`): "Change the workspace's address and site" |
| Collections | new `sitedomains` (platform-wide), `sites` (tenant-owned) · changed `workspaces` (+`previousSlug`, `previousSlugUntil`, `siteRequestedAt`, `sitePaidUntil`) |
| Routes | new `app/(auth)/hop/route.ts`, `app/(auth)/hop/issue/route.ts`, `app/(auth)/hop/finish/route.ts`, `app/(site-editor)/site/page.tsx`, `app/robots.ts`, `app/sitemap.ts` · changed `proxy.ts`, `app/page.tsx`, `/login`, the Settings page, `(auth)/switch`, `/not-a-member`, the console's workspace page, M21's course and workspace pages (metadata), `/api/beacon` (origin check) · removed none |
| Packages | `wrangler` 4.174.0 in `edge/package.json` only (deploys the Worker; npm registry read 16 Dec 2026, engines Node ≥ 22.19). Nothing added to the app's `package.json` |
| Env vars | added `SITE_DOMAIN`, `S3_SITES_BUCKET`, `SITES_ASSET_URL` (required once the `site` module is used), `CF_API_TOKEN`, `CF_ZONE_ID` (optional: without them own domains say "not set up") · removed none |
| Components | `site-editor` (`SiteEditor`, a required client boundary, one call site; 03 §2.2, §6.4) |

## 1. Goal

A workspace that pays for the **Own address** add-on gets a web address of its own: first a **sub-address** under the platform's site domain (`acme.<SITE_DOMAIN>`), then, if it wants, **its own domain** (`learn.acme.com`) with a certificate issued for it automatically. Whoever opens that address meets that workspace: its landing page, its course pages, and, once signed in, the app with that workspace already chosen. A learner signs in once; the sign-in is carried to each address by a one-time, host-bound hop from the main site.

The workspace builds its landing page in a **site editor**: it picks one of three templates, its colours, the sections it wants and the courses to show, sees the page beside the fields as it types, and presses **Publish site**. The page is rendered with React in the worker and published as static HTML to R2, served at the edge by a small Cloudflare Worker, so no byte of it passes through Next.js and a visit costs a fraction of a paisa. Prices on the page are republished within a minute of any change, and **Buy** always goes to the live checkout on the main site. Search engines can read every public page: title, description, canonical address, share picture, `robots.txt` and a sitemap.

At the end: the `site` module works end to end for sub-addresses and own domains; the superadmin turns it on after payment; the hop, sign-out on every address and the host-bound session are tested; three templates publish to R2; the cost per workspace is measured against §12.

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| D14 (owner, 16 Dec 2026) | "they can have subaddress after paying some amount they will be provide it under there domain and later on we will provide a webbuilder where they can create there own landing page which will have few templates as well they can customize logo and name and everything it will be in react and can be hosted on r2 for cheap" | Paid add-on; sub-address and own domain; a template builder; React; R2 |
| D12, D13 | The platform is the seller; 5 % when the learner came through the workspace's own link, 20 % from the marketplace | Checkout stays on the main site, where the seller's name and terms are; a sale started on the workspace's address carries M21's own-link marker |
| D5 | Only the superadmin turns modules on | The add-on is the `site` module, turned on by the superadmin after payment |
| R6, 01 §9 | Fewer forms; creating asks for the name only | A site publishes with **zero** typed entries (defaults); an address is one field |
| `creator-and-coaching-market.md` §2 | TagMango: custom domain ₹24,999 a year; Exly: white-label ₹20,000 a year | The price ceiling customers know today; our cost is far below it (§12) |
| `multi-tenant-architecture-and-roles.md` §4 | The Platforms starter uses `proxy.ts` sub-domain detection with wildcard DNS; proxy should read only the cookie, no database; a cookie spans sub-domains with `Domain` but cannot span custom domains (from memory) | The proxy only compares host strings; the host → workspace lookup is a cached DAL read; sign-in crosses hosts by a hop, not a shared cookie |
| `multi-tenant-architecture-and-roles.md` §7 | Keep a tenant-to-deployment map | `sitedomains` and the slug are the host-to-workspace map; a dedicated deployment later can key off the same table |
| `video-live-and-hosting-cost.md` §1 | R2: $0.015/GB-month ($0.0185 from 1 Jan 2027 for new pay-as-you-go accounts), Class A $4.50/M, Class B $0.36/M, no egress; free 10 GB, 1 M A, 10 M B | §12 cost arithmetic |
| `video-live-and-hosting-cost.md` §4 | Workers Paid $5 a month with 10 M requests and 30 M CPU-ms, then $0.30/M and $0.02/M CPU-ms; static-asset requests free | Re-read on 16 Dec 2026 on Cloudflare's page: unchanged |
| `video-live-and-hosting-cost.md` §4 | CDN terms ask for paid services to serve "video and other large files"; R2 not named | Site pages and pictures are small (≤ 2 MB each) |
| Research report, "M25 and M26" | "The own domain needs a sign-in design the notes do not cover"; site pages are static, from a CDN | §8.3 designs the hop |
| 02 §15.1, §12.4, ADR-34 | Cloudflare already in front; sites are static pages from React templates on R2; "customers' own code on our domain" rejected | This milestone builds ADR-34 |
| 04-UX (binding) | UX-01 read first; UX-04 new/edit in a modal; UX-06 the site editor is a sanctioned full-screen editor; UX-11 Settings is one page; UX-15/16 controls, never pills; UX-21 no scrolling for the main action; UX-25 one main button | §4, §7, AC-M25-20, checklist step 14 |

**Vendor facts checked on 16 Dec 2026** (public docs; nothing about this project was sent anywhere):

| Fact | Source |
|---|---|
| Cloudflare for SaaS: 100 custom hostnames included on Free, Pro and Business; **$0.10 per extra hostname** (the page does not say per month); at most 50,000; wildcard custom hostnames and apex proxying are Enterprise only; custom origin on all plans | developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/plans/ |
| Create a custom hostname: `POST /zones/{zone_id}/custom_hostnames` with `hostname` and `ssl: { method: 'http', type: 'dv' }`; token permission "SSL and Certificates Write"; ready when `status` and `ssl.status` are both `active`; `verification_errors` lists problems | …/api/resources/custom_hostnames/methods/create/, …/start/getting-started/ |
| The customer adds `CNAME <host> → <our CNAME target>`; "By default, using an A record to point to the target is not a supported setup" (apex needs apex proxying) | …/start/getting-started/ |
| To the fallback origin Cloudflare sends `Host` and SNI equal to the custom hostname; a Worker on route `*/*` sees every custom hostname | …/reference/connection-details/, …/advanced-settings/worker-as-origin/ |
| Universal SSL covers the apex and first-level sub-domains of a full-setup zone | developers.cloudflare.com/ssl/edge-certificates/universal-ssl/limitations/ |
| R2 public access: a custom domain must be a zone in the same account; r2.dev "is intended for non-production traffic" and is rate-limited | developers.cloudflare.com/r2/buckets/public-buckets/ |
| Worker R2 binding: `get(key, { onlyIf })` returns `null` for a missing key and an object without `body` when the precondition fails; `writeHttpMetadata(headers)`, `httpEtag` | developers.cloudflare.com/r2/api/workers/workers-api-reference/ |
| Worker routes: a path without a trailing `*` matches that path only, and the query string counts | developers.cloudflare.com/workers/configuration/routing/routes/ |
| Caddy on-demand TLS: `ask` receives `?domain=`; a 2xx allows the certificate; instances sharing one storage share certificates | caddyserver.com/docs/caddyfile/options, …/automatic-https |
| Let's Encrypt (page updated 5 Aug 2026): 300 new orders per account per 3 h; 50 certificates per registered domain per 7 days; 5 per exact set per 7 days; 5 authorization failures per identifier per hour | letsencrypt.org/docs/rate-limits/ |
| **Unverified:** which certificate the origin must present for SaaS custom-hostname traffic in "Full (strict)" (docs say SNI is the custom hostname; a community answer says a certificate for the fallback origin is enough) | T1 settles it before anything else |

**Facts from the code:**

- `proxy.ts:5-9` redirects any request without the `lms_session` cookie to `/login?next=…`; `proxy.ts:19` excludes `login`, `t/`, `v/`, `m/`, `api/` and static files. It never reads the host.
- `lib/auth/session.ts:13` `SessionData = { uid, sv }` (M19 adds `ws`, `entry`); `:24` cookie `lms_session`; `:30-31` twelve hours, `sameSite: 'lax'`, `httpOnly`, no `domain`, so the cookie is **host-only**; `:42-51` `signIn` and `signOut` touch only the current host's cookie; `:74-94` every request reloads the account and compares `sessionVersion`.
- `lib/auth/tokens.ts:13-25` seals `{ uid, sv, purpose }` with `SESSION_PASSWORD` and a TTL; `:43-51` `readToken` returns null for a bad or expired seal. Its schema is closed (`:16-20`), so the hop gets its own sealed shape, as `lib/mobile/session.ts:21-27` does.
- `lib/mobile/session.ts:29,95` keeps a Redis deny list (`mobile-revoked:<jti>`): the pattern for revoking one browser's session.
- `lib/schemas/auth.ts:11-14` `NextPath` accepts only a same-site path: reused for every `next` in the hop.
- `app/(auth)/actions.ts:17-20` `logout` is a Server Action posted from the account menu (`components/app-nav.tsx:214`).
- `next.config.ts:4-16` security headers on every path (`frame-ancestors 'none'`, `form-action 'self'`, HSTS `includeSubDomains`); `:40` `serverActions` sets no `allowedOrigins`.
- Next's Server Action check (`node_modules/next/dist/server/app-render/action-handler.js:345-365, 436-447`) compares the `Origin` host with `x-forwarded-host`, else `host`, and aborts on a mismatch unless the origin is in `allowedOrigins`; a request with no `Origin` passes with a warning. So actions work on every address with **no** `allowedOrigins` entry, as long as the edge forwards the public host. The docs say the same (`node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/serverActions.md`).
- `app/api/beacon/route.ts:146-165` takes a cookie session on a `POST` with no origin check: on an own domain, a script on the customer's sibling sub-domain is same-site and could post to it. §11 adds the check.
- `app/page.tsx:3-5` redirects `/` to `/home`.
- `lib/env.ts:6` `APP_URL` is the only address the app knows; links in mail and the bucket's CORS use it (`scripts/s3-setup.ts:34-48`).
- `react-dom` 19.3.0 maps `react-dom/server` and `react-dom/static` to a file that throws "react-dom/server is not supported in React Server Components" under the `react-server` condition (`node_modules/react-dom/package.json` exports; `server.react-server.js`). Next aliases it to an error in the server layer (`node_modules/next/dist/build/create-compiler-aliases.js:379`) and allows `server.browser` in client bundles (`:307`). The worker runs with `--conditions=react-server` (`package.json` "worker"). **Measured here, 16 Dec 2026:** importing `react-dom/server` inside `tsx --conditions=react-server` throws; a child process `node --import tsx render.tsx` without the condition rendered a template with `renderToStaticMarkup` in 63–87 ms and escaped `<script>` in the name.
- `node_modules/ffmpeg-static` is FFmpeg 6.0 with the `libwebp` encoder: pictures can be re-encoded to WebP without a new package.
- `lib/queue.ts:174-184` `queueRecompute` gathers a burst of changes into one job: reused for republishing.

## 3. Scope

**In**

- **SIT-01** A sub-address `<slug>.<SITE_DOMAIN>` for a workspace with the `site` module on; the slug can be changed once the add-on is on; the old one redirects for 90 days.
- **SIT-02** One own domain per workspace (a sub-domain such as `learn.acme.com`), proved by a TXT record, routed by a CNAME, its certificate issued and renewed automatically; refused unless the workspace has the add-on and the proof passes; checked again every night.
- **SIT-03** A workspace's address opens that workspace (landing page, course pages, the app with the workspace fixed by the host); one sign-in on the main site reaches every address by a hop; signing out on any address ends that browser's session on every address.
- **SIT-04** A full-screen site editor: three templates; name and logo (from the workspace), two colours, up to seven sections in any order, up to 24 courses; live preview; **Publish site** renders static pages to R2; prices republished within a minute of a change; Buy goes to the live checkout.
- **SIT-05** Titles, descriptions, canonical address, share previews, `robots.txt` and `sitemap.xml` for every workspace address.
- The paid add-on at launch: the Owner asks, the superadmin turns the module on after payment with a paid-until date.

**Out**

| Out | Why |
|---|---|
| A customer's own HTML, CSS or scripts; analytics or chat widgets | §8.4: a script on a shared site domain can plant cookies for every workspace, phish global passwords and track children (01 §10.2, `payments-tax-and-law-india.md` §6) |
| An apex domain (`acme.com`) as the own domain | Cloudflare for SaaS supports only CNAME targets below Enterprise ("apex proxying", plans page); the customer forwards the apex to `www` at the registrar |
| More than one own domain per workspace; wildcard own domains | Enterprise-only wildcard; one address is what was asked |
| Several pages per site (About, Contact as their own pages) | One landing page with sections answers D14 ("their own landing page"); §19 Q7 |
| Automatic payment for the add-on (subscriptions, e-mandates) | Subscriptions are not at launch (01 §8, §10.2); §19 Q2 |
| Links in e-mails pointing at the workspace's address | Not in SIT-03; §19 Q8 |
| A branded mobile app | Not asked for (01 §10.2) |
| Paid DRM, M22–M24 features | Their own milestones |

## 4. Journeys

`aaksharkul.com` (main site) and `aaksharkul.in` (`SITE_DOMAIN`) are examples only until §19 Q3 is answered. Words in quotes are the exact screen text. "Typed" counts what a person types; picking and pressing are not counted. Every New or Edit is a modal (UX-04); every detail is read-only until Edit (UX-01).

### J1 · The Owner asks for the add-on (typed: 0, or 1 optional)

1. Settings → section **Workspace** (M20) shows a read-only line: "Own address · Not included" and a link button "Get your own address".
2. Modal "Get your own address": "A web address of your own, a landing page for your courses, and your own domain if you have one." Price line from the platform settings, for example "Rs 2,999 a year + 18% GST (Rs 3,538.82 in all)" (§19 Q1), or, while the owner has not set a price, "Ask us for the price." One field: "Anything we should know (optional)", a text area. Main button "Send request".
3. Success in the modal: "Request sent. We will write to you at owner@example.com within two working days." The line now reads "Own address · Requested on 16 Dec 2026".
4. The superadmin gets an e-mail and sees the workspace under the console filter "Asked for own address".

### J2 · The superadmin turns it on after payment (typed: 1)

1. Payment is collected outside the app at first (§19 Q2); the platform's accounts issue the GST invoice.
2. Console → the workspace → section **Own address**: "Requested on 16 Dec 2026 · Paid until: not paid". Edit opens modal "Own address add-on": "Paid until" (date picker, typed 1) and "Note (optional)". Main button "Save changes".
3. The modules modal (M20, UX-11) turns on **Own address**. The workspace's Owner is e-mailed: "Your own address is ready. Open Settings to choose it."

### J3 · The Owner chooses the sub-address (typed: 1)

1. Settings → section **Own address and site** (shown only with the module on): "Your address · asha-s-physics-classes-k3x9.<SITE_DOMAIN>" with **Edit**; "Your domain · None" with **Add domain**; "Site · Not published" with **Open site editor**.
2. Edit opens modal "Choose your address": a text box with the fixed part shown after it, "**.aaksharkul.in**" (the `SITE_DOMAIN` value), hint "3 to 40 letters, digits or hyphens.", note "Your old address will send visitors here for 90 days." Main button "Save address".
3. Errors beside the field: "This address is taken. Try another one.", "This word is kept for the platform. Try another one.", "Use 3 to 40 letters, digits or hyphens, not starting or ending with a hyphen."
4. Success: the section shows the new address with "Copy" and "Open".

### J4 · The Owner connects their own domain (typed: 1, plus two records at their DNS provider)

1. **Add domain** opens modal "Add your domain": text box "Domain", example "learn.yourschool.com", hint "Use a name under your domain, like learn. or www. The main name alone (yourschool.com) cannot be used." Main button "Add domain".
2. The section now shows, read-only, with a **Copy** button on each value:
   - "Step 1 · Prove it is yours — add a TXT record. Name: `_aaksharkul.learn.yourschool.com` · Value: `aaksharkul-verify=7f3c…`"
   - "Step 2 · Point it to us — add a CNAME record. Name: `learn.yourschool.com` · Target: `customers.aaksharkul.in`"
   - Status: "Waiting for your records. Changes can take up to an hour to show." and a button "Check now".
3. After the records are found: "Getting a secure certificate. This usually takes a few minutes; we will e-mail you." Then "Connected · https://learn.yourschool.com" with "Open". The Owner is e-mailed both times.
4. If not found after 72 hours: "We could not find your records. Check them and press Check now." with the reason in plain words ("The TXT record is missing.", "The CNAME points to old.host.com, not customers.aaksharkul.in.", "This is the main name of the domain. Use a name like www.yourschool.com.").
5. **Remove domain** asks: "Remove learn.yourschool.com? Visitors to it will no longer reach your site. You can add it again later, but the records will be checked again." Button "Remove domain" (UX-27: it cannot be undone at once).

### J5 · The Owner builds and publishes the site (typed: 0 minimum)

1. **Open site editor** opens the full-screen editor (UX-06). Left: "Template", "Colours", then the sections in page order; right: the preview with "Computer" and "Phone" (two radio buttons). Top right: main button "Publish site".
2. Defaults fill everything: template **Simple**; colours saffron `#FF812E` and ink `#1E1E1E`; sections **Welcome** (headline = the workspace's name, line "Courses by <name>") and **Courses** (every listed course, newest first, up to 24) on; **About**, **Teachers**, **Reviews**, **Questions**, **Contact** off. The name and logo come from the workspace (Settings), shown read-only with "Change in Settings".
3. Each change shows in the preview at once and is saved as a draft ("Saved" beside the title).
4. "Publish site" → "Publishing…" → "Published just now · Open site". A failure says "We could not publish your site. Try again in a minute." and keeps the draft.
5. Later edits show "Changes not published" until published again. "Take site offline" (in the top bar's menu) asks "Take your site offline? Your address will show your course list instead." Button "Take site offline".

### J6 · A new learner arrives at the site and buys (typed: as in M21's checkout)

1. `https://acme.aaksharkul.in` shows the landing page from R2. A course card: cover, title, "Rs 499", rating, button "View course".
2. "View course" opens M21's course page on the same address, live price and button "Buy for Rs 499".
3. "Buy" goes to the main site's checkout with M21's own-link marker for this workspace (D13: 5 %). The checkout makes or finds the account (M21).
4. After payment: "Start learning" goes to `https://acme.aaksharkul.in/courses/<id>`; the hop signs the learner in there without asking again (J7 steps 2–4).

### J7 · A member already signed in on the main site opens the workspace's address (typed: 0)

1. They open `https://learn.acme.com/home`. No cookie on this host.
2. The proxy sends them to `/hop?next=/home` on the same host, which notes a one-time state and sends them to the main site.
3. The main site sees their session and their membership in that workspace, and sends them back with a one-time token.
4. `learn.acme.com` checks the token, sets its own cookie and opens `/home`, with Acme's workspace in scope. About three redirects, no screen.
5. Not signed in on the main site: the main sign-in page says "Sign in to continue to **Acme Academy**" with Acme's logo; after sign-in, step 3 follows.
6. Not a member: the main site shows (M19's `/not-a-member`, extended) "You have no courses at Acme Academy yet." with button "See its courses" back to its site.

### J8 · Sign out on a workspace's address (typed: 0)

1. Account menu → "Sign out" on `learn.acme.com`.
2. This browser's session ends on **every** address (main site, sub-address, own domain); other devices and the student app stay signed in. The page shows the site's home.

### J9 · The address changes or stops working

1. After J3 with a new slug, `old.aaksharkul.in/any/path` answers a permanent redirect to the same path on the new address for 90 days; nobody else can take the old slug in that time.
2. An own domain whose records disappear: the nightly check fails; the Owner is e-mailed "learn.acme.com no longer points to your site. Check its records."; after three failed nights the domain is disconnected and shows step 2's records again.

## 5. Data model

### 5.1 `sitedomains` (platform-wide; new, `lib/models/site-domain.ts`)

Platform-wide (02 §7.2 gains this row) because the host is looked up before any workspace is in scope and must be unique on the whole platform. Read only through `lib/data/sites.ts`, which filters by host or by the viewer's workspace id explicitly.

| Field | Type | Required | Default | Limits and meaning |
|---|---|---|---|---|
| `workspaceId` | ObjectId → workspaces | yes | — | one own domain per workspace |
| `host` | String | yes | — | lower-case ASCII (IDN as punycode), ≤ 253, normalised by `normalizeHost` (§10.1) |
| `token` | String | yes | 32 random hex | the TXT value is `aaksharkul-verify=<token>`; public once published, so stored plain |
| `status` | String | yes | `'waiting'` | `waiting` (records not seen) · `issuing` (records seen, certificate being issued) · `active` · `failed` (gave up after 72 h) |
| `edgeId` | String | no | — | the custom hostname id at the edge (36 characters); set from `issuing` on |
| `reason` | String | no | — | plain sentence for the Owner, ≤ 200 |
| `failures` | Number | yes | 0 | consecutive failed nightly checks while `active`, 0–3 |
| `checkedAt` | Date | no | — | last check |
| `activeAt` | Date | no | — | first time it served |
| `createdBy` | ObjectId → users | yes | — | |
| `createdAt`, `updatedAt` | Date | yes | timestamps | |

Indexes: `{ host: 1 }` unique (every request on an own domain, through the cached read; claims); `{ workspaceId: 1 }` unique (the settings section; one per workspace); `{ status: 1, checkedAt: 1 }` (the nightly sweep and the waiting re-checks).

Invariants: `host` is never under `SITE_DOMAIN`, never the main host, never an apex the check found an SOA for; `edgeId` exists when `status` is `issuing` or `active`; a `waiting` claim older than 24 h may be taken over by another workspace that proves the TXT record (§8.2 `addDomain`).

### 5.2 `sites` (tenant-owned, `tenantScoped`; new, `lib/models/site.ts`)

One per workspace, made on first open of the editor.

| Field | Type | Required | Default | Limits |
|---|---|---|---|---|
| `draft` | `SiteConfig` | yes | `defaultSiteConfig(workspace, courses)` (§10.6) | edited by the editor |
| `published` | `SiteConfig` \| null | yes | null | copied from `draft` on Publish; what every republish renders |
| `on` | Boolean | yes | false | true from the first Publish until "Take site offline" |
| `publishedAt` | Date | no | — | last successful publish |
| `publishedHash` | String | no | — | SHA-256 of the last HTML set; a republish that changes nothing writes nothing |
| `publishError` | String | no | — | plain sentence, ≤ 200 |
| `assets` | [{ `src`: String, `key`: String }] | yes | [] | ≤ 64: a private file key → its public WebP key |

`SiteConfig` (Zod `SiteConfig` in `lib/schemas/sites.ts`, every array bounded, 03 §2.3 S3):

| Field | Type | Limits |
|---|---|---|
| `template` | `'simple' \| 'bold' \| 'academy'` | |
| `colours` | `{ main: hex, second: hex }` | `#RRGGBB` |
| `order` | SectionKey[] | the seven keys `welcome`, `courses`, `about`, `teachers`, `reviews`, `questions`, `contact`, each once |
| `sections.welcome` | `{ on, headline ≤ 80, line ≤ 200, button ≤ 30, picture? }` | `picture` is a private file key of purpose `site-picture` |
| `sections.courses` | `{ on, heading ≤ 60, courseIds ≤ 24 }` | published, listed courses of this workspace (checked on save and at publish) |
| `sections.about` | `{ on, heading ≤ 60, text ≤ 2,000 (plain, paragraphs by blank line), picture? }` | |
| `sections.teachers` | `{ on, heading ≤ 60, people ≤ 12 × { name ≤ 80, line ≤ 120, photo? } }` | typed by the workspace, so it chooses what is public |
| `sections.reviews` | `{ on, heading ≤ 60 }` | the newest 6 reviews of 4 or 5 stars of the shown courses, as M21 shows them |
| `sections.questions` | `{ on, heading ≤ 60, items ≤ 12 × { question ≤ 150, answer ≤ 1,000 } }` | |
| `sections.contact` | `{ on, email?, phone?, whatsapp?, address ≤ 300? }` | phones as M21 validates them (+91 and 10 digits) |
| `seo` | `{ title ≤ 60?, description ≤ 160?, picture? }` | empty means the defaults of §10.6 |

Indexes: `{ workspaceId: 1 }` unique (the plugin keeps it per workspace; the editor and every job read by it); `{ on: 1, workspaceId: 1 }` (the nightly republish of published sites). Size: at most about 40 KB a document.

### 5.3 `workspaces` (changed, M19 §5.1)

| Field | Type | Required | Meaning |
|---|---|---|---|
| `previousSlug` | String | no | the slug before the last change, held 90 days |
| `previousSlugUntil` | Date | no | when it is released |
| `siteRequestedAt` | Date | no | J1 |
| `sitePaidUntil` | Date | no | J2; drives the reminder e-mails |

Index added: `{ previousSlug: 1 }` unique, partial on `{ previousSlug: { $exists: true } }` (old-address redirects; a held slug cannot be taken). The slug check (`checkSlug`, §10.2) refuses a value equal to any other workspace's `slug` or held `previousSlug`.

### 5.4 Storage

- **Private bucket** (`S3_BUCKET`, unchanged): uploads of purpose `site-picture` (new, 03 §4.4 row: JPEG, PNG or WebP, 2 MB, never SVG, browser-cropped to 1600 × 900), key `<workspaceId>/site-picture/<siteId>/<userId>/<uuid>.<ext>`.
- **Public sites bucket** (`S3_SITES_BUCKET`, new): read by anyone through its R2 custom domain `SITES_ASSET_URL` and by the Worker's binding; written only by the worker. Keys:
  - `w/<workspaceId>/<sha256>.webp`: pictures, re-encoded, `Cache-Control: public, max-age=31536000, immutable`;
  - `h/<host>/index.html`: the landing page of each active address, `Cache-Control: public, max-age=60`.
  Nothing private is ever written there.

## 6. Permissions and modules

| Key | Gates |
|---|---|
| module `site` | the settings section "Own address and site", the editor, `requireModule('site')` in every function of `lib/data/sites.ts` except `readHostSite`; the jobs skip a workspace without it (02 §5.6); **resolution of the workspace's addresses**: with the module off, its sub-address and domain answer "This address is not in use" and its pages are unpublished |
| `site.manage` | choosing the address, adding or removing the domain, "Check now", the editor, publishing, taking offline |
| `workspace.settings` | J1 "Get your own address" (asking is a settings matter; the module is still off) |
| superadmin | `sitePaidUntil`, the module itself (D5), the console filter |

Presets (01 §7.3): **Owner** and **Admin** hold `site.manage` (Admin has all but `store.payouts`). Teacher, Assistant, Student, Support, Dean and Head of department do not; a custom role may tick it ("Own address" group, shown only with the module on). The permission and its words go into `lib/schemas/permissions.ts` and 01 §7.2 in T2 (§19 Q10).

## 7. Screens

Patterns from 04-UX §2; controls from 04-UX §3. Every screen: one main button (UX-25), main information and button on the first screen at 1366×768 and 360×800 (UX-21).

### 7.1 Settings → section "Workspace" (M20's page) · line "Own address"

- Pattern: a read-only line in an existing section (UX-01). Who: `workspace.settings`. Live region (it shows the request date, set by an action; pre-loadable would also be allowed, but the section around it is M20's decision).
- Values: "Not included" + link button "Get your own address" · "Requested on <date>" · "Included until <date>".
- Modal **Get your own address** (medium): price text (read-only); "Anything we should know (optional)": text area, ≤ 500. Main button "Send request". Rate: one request a day per workspace.

### 7.2 Settings → section "Own address and site" (with the module on)

- Pattern: a section of the one Settings page (UX-11), label and value pairs, each with its button. Who sees: `site.manage` sees buttons; anyone with `workspace.settings` sees values only (UX-03). Region: **live** (`await connection()`), because the domain's status is changed by the worker, not by an action of the viewer.
- Rows: "Your address" (value with Copy and Open) · Edit · "Your domain" (value, status sentence, and when waiting the two records as label and value with Copy) · Add domain / Check now / Remove domain · "Site" ("Published <time> · Open site", "Not published", "Offline") · Open site editor · "Included until" (read-only).
- Modal **Choose your address** (small): text box with the fixed suffix shown after it (`.<SITE_DOMAIN>`), `autocapitalize="off"`, `spellcheck="false"`, label "Address", hint as J3. Main button "Save address". Opens at `?edit=address` (UX-14).
- Modal **Add your domain** (small): text box "Domain", `inputmode="url"`, example placeholder "learn.yourschool.com" (UX-17: the label stays above it). Main button "Add domain". Opens at `?edit=domain`.
- Confirm **Remove learn.yourschool.com?** (small): words in J4 step 5; button "Remove domain"; nothing preselected.
- "Check now": a plain button (not a form field); disabled for 60 s after use with the words "Checking… we will update this in a minute."
- Empty state: "No domain yet. Add one if you own a domain; your address above works without it."
- Errors: beside the field (UX-19); vendor failures: "We could not reach our certificate service. Try again in a few minutes."

### 7.3 Site editor `app/(site-editor)/site/page.tsx`

- Pattern: **full-screen editor** (UX-06; 04-UX names "a workspace's site"). Its own layout in the `(site-editor)` group: no app sidebar, one `<Suspense>` per page as `(attempt)` and `(room)` do (02 §6.1). Who: `site.manage` and the module; anyone else gets `notFound()`. Region: **live**.
- Top bar: "← Settings" link · title "Site" with the state ("Saved", "Saving…", "Changes not published", "Published 5 minutes ago") · menu "More" with "Open site" and "Take site offline" · main button **Publish site**.
- Left pane (360 px on a laptop; the whole screen on a phone, with a "Preview" button that opens the preview full-screen): a list of parts. Choosing one shows its fields below the list; one part open at a time, so the pane fits without scrolling at 1366×768 (UX-21).
- Right pane: the preview, an `<iframe sandbox="allow-same-origin" srcDoc=…>` rendered **in the browser** from the same template the worker uses (§8.4); "Computer" / "Phone" as two radio buttons set its width (1280 / 375 px, scaled to fit).
- Saving: each change is saved to `draft` by `saveSiteDraft` 800 ms after typing stops; failure shows "Not saved. Check your connection." beside the title.

| Part | Fields and controls |
|---|---|
| Template | Three **radio cards** with a picture of each: "Simple", "Bold", "Academy" (UX-15) |
| Name and logo | Read-only: the workspace's name and logo, link "Change in Settings" |
| Colours | "Main colour", "Second colour": each a colour box with its `#RRGGBB` code in a text box beside it. No contrast warning is needed: the text colour on each is chosen by §10.5 |
| Welcome | "Show this section" checkbox; "Headline" text box (80); "Short line" text area (200); "Button text" text box (30); "Picture (optional)" drop area |
| Courses | "Show this section"; "Heading" text box; "Courses": search box with checkboxes over the workspace's listed courses; chosen ones listed below, each with Remove, Move up, Move down (≤ 24) |
| About | "Show this section"; "Heading"; "Text" text area that grows (2,000); "Picture (optional)" drop area |
| Teachers | "Show this section"; "Heading"; the people as read-only rows (photo, name, line) with Edit and Remove (Undo for 5 s, UX-27); "Add a person" opens a small modal: "Name" text box, "One line about them" text box, "Photo (optional)" drop area; ≤ 12 |
| Reviews | "Show this section"; "Heading"; read-only: "Shows the newest four- and five-star reviews of the courses above." |
| Questions | "Show this section"; "Heading"; rows with Edit and Remove; "Add a question" modal: "Question" text box (150), "Answer" text area (1,000); ≤ 12 |
| Contact | "Show this section"; "E-mail (optional)" e-mail box; "Phone (optional)" and "WhatsApp number (optional)" phone boxes with "+91" before; "Address (optional)" text area (300) |
| Search and sharing | "Page title (optional)" text box with a count of 60; "Description (optional)" text area with a count of 160; "Share picture (optional)" drop area; read-only preview of how a link looks when shared |
| Order | Each section row in the list has Move up / Move down (UX-15: no dragging needed) |

- Publish errors stay in the top bar; the draft is never lost.

### 7.4 Main sign-in during a hop (`/login`, changed)

- When `next` is a `/hop/issue` path for a known active address: heading "Sign in to continue to <Workspace name>", the workspace's logo above it, the rest unchanged. Unknown hosts get the plain page. Signing in is a UX-01 exception.

### 7.5 `/not-a-member` (M19, extended)

- With `?host=<host>`: "You have no courses at <Workspace name> yet." Main button "See its courses" to `https://<host>/`.

### 7.6 The published landing page (static, R2)

- Pattern: a public page with no script. Header: logo, name, link "Sign in" (to `/home` on the same address). Sections in the chosen order. Footer, always: "Courses are sold by Devsomeware Private Limited through Aaksharkul." with links "Terms", "Refunds", "Privacy", "Grievance officer" to M21's legal pages on the main site (01 §8: the seller's name and terms must be shown), and "© <year> <Workspace name>".
- Course card: cover, title, "Rs 499" (or "Free"), "★ 4.6 (23)" when it has five or more reviews, button "View course" to `/c/<course slug>` on the same address (M21's route).
- Contact: `mailto:`, `tel:` and `https://wa.me/91<number>` links.
- Works from 360 px; no scrolling sideways; text 16 px; contrast by §10.5.

### 7.7 "This address is not in use" (app, any unknown or switched-off host)

- `app/page.tsx` and every route on an unknown host: heading "This address is not in use", line "If you were given this link, ask whoever sent it for the right one.", link "Go to Aaksharkul" (the main site). Status 404. A suspended workspace shows the same words (01 §6.1: its public pages are hidden).

### 7.8 Console → workspace → section "Own address" (M19's console, extended)

- Section, read-only: "Requested on", "Paid until", "Sub-address", "Domain and its status", "Site published". Edit opens modal **Own address add-on**: "Paid until" date picker; "Note (optional)" text area. Main button "Save changes". The module itself stays in M20's modules modal.
- Console list filter (a dropdown, UX-16): "Asked for own address" · "Add-on ends within 30 days".

### 7.9 Settings for the platform (M21's screen, one more row)

- Section "Own address add-on": "Price a year, before GST (rupees)": text box with the decimal keypad and ₹ before it. Empty means "Ask us for the price".

## 8. Server

### 8.1 Where the public host comes from

`publicHost(headers)` in `lib/auth/session.ts`: the first value of `x-forwarded-host`, else `host`, through `normalizeHost` (§10.1). This is the same order Next uses for the Server Action check (`action-handler.js:345-365`), so the workspace in scope and the CSRF check always read the same host. The edge in front of the web processes **overwrites** `X-Forwarded-Host` with the public host and accepts traffic only from Cloudflare (T1); 03 §8.5's topology line gains "overwrites `X-Forwarded-Host`".

`classifyHost(host, mainHost, siteDomain)` (§10.1) gives `main`, `sub` (with its slug) or `own`.

### 8.2 DAL — `lib/data/sites.ts`

Every exported function but `readHostSite` begins with `requireViewer({ can: 'site.manage' })` (or `workspace.settings` where said) and `requireModule('site')`, runs in the viewer's workspace, and has a two-workspace leak test (§15).

| Function | Input (Zod) | Output | Errors | Notes |
|---|---|---|---|---|
| `readHostSite(host)` (inner, cached) | normalised host | `{ workspaceId } \| { redirectTo: host } \| null` | — | `'use cache'`, `cacheLife('facts')`, `cacheTag(cacheTags.siteHost(host))`. `sub`: `Workspace.findOne({ $or: [{ slug }, { previousSlug: slug, previousSlugUntil: { $gt: now } }] }, { slug: 1 })` inside `acrossWorkspaces` (02 §7.4 gains "host resolution, reading only workspace ids"); `own`: `SiteDomain.findOne({ host, status: 'active' }, { workspaceId: 1 })`. Never caches status or modules: those are read live (02 §6.3) |
| `hostWorkspace()` | — | `{ id, slug, name, logo, status, modules } \| null` | `notFound()` for an unknown host, a suspended workspace or the module off | Request-time: `readHostSite(publicHost())` then M19's live workspace read. Used by `readViewer`, `app/page.tsx`, M21's public pages, `robots.ts`, `sitemap.ts` |
| `primaryAddress(workspaceId)` (inner, cached) | id | `{ url, host }` | — | the active own domain, else the sub-address when the module is on, else `${APP_URL}` with `?w=<slug>`; tag `site-urls:<workspaceId>` |
| `getSiteSettings()` | — | `{ subHost, domain: { host, status, reason, records } \| null, site: { on, publishedAt, changed }, paidUntil }` | — | Settings section, live |
| `getSiteEditor()` | — | `{ draft, published, courses: ListedCourse[] ≤ 100, reviews ≤ 6, workspace: { name, logoUrl }, assetBase }` | — | creates the `sites` document with defaults on first open (upsert) |

Server Actions (in `app/(app)/settings/site-actions.ts` and `app/(site-editor)/site/actions.ts`), all through `action({ input, can }, run)`:

| Action | Input | Does | Errors | Audit | Tags expired | Jobs |
|---|---|---|---|---|---|---|
| `requestSiteAddon` (`can: 'workspace.settings'`) | `{ note ≤ 500? }` | sets `siteRequestedAt`; mails the superadmin | `RATE_LIMITED` (`site-request`, workspace, 1 a day) | `site.requested` | — | `mail/send` `mail-site-request-<wsId>-<day>` |
| `changeSubAddress` | `{ slug }` | `checkSlug` (§10.2); in one transaction: `previousSlug` ← old, `previousSlugUntil` ← now + 90 days, `slug` ← new | `VALIDATION` with J3's words; `CONFLICT` "This address is taken. Try another one." on a duplicate key | `site.address_changed` (before, after) | `siteHost(old)`, `siteHost(new)`, `site-urls:<ws>` | `compute/publishSite` (re-publishes to the new host, deletes the old host's page) |
| `addDomain` | `{ host }` | `checkOwnDomain` (§10.3); with `domainsConfigured()` false → `CONFLICT` "Own domains are not set up yet."; insert, or take over a `waiting` claim older than 24 h of another workspace (new token) | `VALIDATION`; `CONFLICT` "This domain is already connected to another workspace."; `CONFLICT` "Your workspace already has a domain. Remove it first." | `site.domain_added` | — | `sync/checkDomain` `dom-<domainId>-<minute>` |
| `checkDomainNow` | `{}` | enqueues a check | `RATE_LIMITED` (`domain-check`, workspace, 1 a minute) | — | — | `sync/checkDomain` |
| `removeDomain` | `{}` | deletes the record; `removeCustomHostname(edgeId)` after commit (failure logged and retried by the job) | `NOT_FOUND` | `site.domain_removed` | `siteHost(host)`, `site-urls:<ws>` | `compute/unpublishSite` for that host; `sync/removeEdgeHostname` `edge-del-<edgeId>` |
| `saveSiteDraft` | `SiteConfig` (partial: one part) | validates; course ids must be this workspace's listed courses; picture keys must be this workspace's `site-picture` keys made by the viewer | `VALIDATION` | — (a draft is not public) | — | — |
| `publishSite` | `{}` | copies `draft` to `published`, `on` ← true | `CONFLICT` "Add at least one course or one more section before publishing." when every section is off | `site.published` | — | `compute/publishSite` |
| `takeSiteOffline` | `{}` | `on` ← false | — | `site.unpublished` | — | `compute/unpublishSite` (all hosts) |
| `saveSiteAddon` (superadmin, console) | `{ workspaceId, paidUntil, note? }` | sets `sitePaidUntil` | `VALIDATION` | `site.addon_paid` (in that workspace's log) | — | — |

M19's switch route (`(auth)/switch`) also accepts a held `previousSlug` in `?w=` while `previousSlugUntil` has not passed, so links made before an address change keep working. M19 and M20 call `expireSiteHosts(workspaceId)` (T4) when a workspace is suspended, restored, or its `site` module changes, and M20's module change enqueues `unpublishSite` when `site` goes off. M21's listing, price, publish/unpublish and review actions call `queueSitePublish(workspaceId)` (T7), a no-op unless the site is on.

### 8.3 Session, hop and sign-out

**Session** (`lib/auth/session.ts`, extends M19 §8.2): `SessionData = { uid, sv, ws?, entry?, sid, h, at }`.

- `sid`: this browser's session id, `crypto.randomUUID()` at sign-in, copied to every address by the hop.
- `h`: the host the cookie was issued for. `readViewer` refuses a session whose `h` is not `publicHost()`, so a sealed cookie replayed against another address by a script is worthless.
- `at`: sign-in time in ms. A session on any address ends 12 h after `at` (`hostSessionTtl`, §10.7).
- Cookie name: `__Host-lms_session` when `APP_URL` is `https:`, else `lms_session` (local http). The prefix makes browsers refuse the cookie unless it is `Secure`, `Path=/` and has no `Domain`, so a customer's other sub-domain (`www.acme.com` beside `learn.acme.com`) cannot plant a session cookie on our address. `proxy.ts`, the k6 scripts (`tests/load/pages.js:46`, `beacon.js:38`) and the tests read `SESSION_COOKIE`.
- On a `sub` or `own` host `readViewer` uses the **host's** workspace (`hostWorkspace()`), not `ws`; requires an active membership there; sets `superadmin: false` and ignores `entry` (the superadmin works on the main site only).
- `readViewer` checks `sid` against Redis: `EXISTS sid-out:<sid>` (one round trip, the mobile token's pattern).

**Hop routes** (route handlers; `lib/auth/hop.ts` holds the seal and checks):

1. `GET /hop?next=<path>` on a workspace host (`app/(auth)/hop/route.ts`). Main host → 404. Sets cookie `__Host-lms_hop` = 16 random bytes (base64url), `HttpOnly`, `Secure`, `SameSite=Lax`, 10 minutes; redirects 303 to `${APP_URL}/hop/issue?host=<host>&state=<state>&next=<next>`. `next` must pass `NextPath` (`lib/schemas/auth.ts:11`), else `/home`.
2. `GET /hop/issue` on the main host only (`app/(auth)/hop/issue/route.ts`).
   - No session → `/login?next=/hop/issue?…` (a `NextPath`, so the login action returns to it, `app/(auth)/actions.ts:12-15`).
   - `host` must resolve through `readHostSite` to an active workspace with the module on: the redirect target is built from the **stored** host, never from the request's string (no open redirect).
   - The viewer must hold an active membership in that workspace; else redirect to `/not-a-member?host=<host>` (J7 step 6). A superadmin account is refused the same way.
   - Rate limit `hop` per account, 60 an hour.
   - Seal `HopToken = { purpose: 'hop', uid, sv, sid, at, host, state, next, jti }` with `sealData(…, { password: SESSION_PASSWORD, ttl: 60 })` (`iron-session` 9.0.1, `node_modules/iron-session/dist/index.d.ts:192-200`); redirect 303 to `https://<host>/hop/finish?token=<seal>` (scheme and port from `APP_URL`, so `http://acme.localhost:3000` works locally).
3. `GET /hop/finish?token=` on a workspace host (`app/(auth)/hop/finish/route.ts`). In order, any failure → 303 to `/` with no cookie set and a `log.warn('hop refused', { reason })`:
   - unseal with `ttl: 60` and parse `HopToken`;
   - `token.host === publicHost()`;
   - `token.state` equals the `__Host-lms_hop` cookie (login CSRF: a token minted for another browser's state is useless here);
   - `SET hop-used:<jti> 1 NX EX 120` succeeds (one use);
   - `loadViewer(uid, sv)` is active, `sid-out:<sid>` absent, membership active in the host's workspace;
   - save the session `{ uid, sv, ws: host's workspace, sid, h: host, at }` with `ttl = hostSessionTtl(at, now)`; delete `__Host-lms_hop`; 303 to `next`.
   The token is in a URL only for one redirect: `Referrer-Policy: strict-origin-when-cross-origin` (`next.config.ts:10`) sends no path to another site, and a replay fails on `hop-used`.

**Sign-out** (`logout`, `app/(auth)/actions.ts:17-20`, changed): `SET sid-out:<sid> 1 EX <seconds left of the 12 h>`; destroy the cookie; redirect to `/login` on the main host, to `/` on a workspace host. Every other address's cookie of this browser fails its next request. "Sign out everywhere" (profile) still raises `sessionVersion` and is offered on the main site only.

**Proxy** (`proxy.ts`, changed; still no database, 02 §5.1):

- Compute `publicHost` and `classifyHost`. Main host: today's behaviour plus M19's.
- Workspace host:
  - `/login`, `/signup`, `/forgot-password`, `/reset-password` → 307 to `${APP_URL}<path>` (passwords are typed on the main site only, §19 Q6); `/login?next=x` becomes `/hop?next=x` on the same host;
  - `/platform`, `/learning`, `/profile`, `/switch`, M21's marketplace and checkout paths → 307 to the same path on `APP_URL`;
  - no session cookie on an app path → 307 to `/hop?next=<path>`;
  - `/`, M21's public paths, `/hop`, `/robots.txt`, `/sitemap.xml` → through.
- The matcher stays a constant (Next requires static matchers; `proxy.md` "Good to know").

**Other route handlers:** `/api/beacon` (`app/api/beacon/route.ts:146`) answers 403 when an `Origin` header is present and its host is not `publicHost()`.

### 8.4 Rendering and publishing

**Templates** — `lib/sites/templates/{simple,bold,academy}.tsx`, plus `lib/sites/page.tsx` (the shared `<html>`, `<head>` and footer). Pure function components of `SitePageProps` (§10.6 builds them): no hooks, no I/O, no `next/*`, CSS as a string in a `<style>` element (about 150 lines each), system fonts, colours as CSS custom properties. New layer row for 02 §4.2: "Site templates · `lib/sites/` · may import `react`, `lib/schemas`, `lib/domain` · must not: I/O, `next/*`, `components/`". Imported by the editor (browser) and the render script (worker child).

**Preview** — `SiteEditor` (client) imports `renderToStaticMarkup` from `react-dom/server` (the browser build, allowed in client bundles: `create-compiler-aliases.js:307`) and sets the iframe's `srcDoc` on every change. No server call. T9 step 1 verifies the build accepts the import in a `'use client'` file (Next refuses it only in Server Components).

**Render script** — `worker/render-site.tsx`: reads `SitePageProps` JSON on stdin, writes `<!doctype html>` + `renderToStaticMarkup(<Page …/>)` on stdout. The worker spawns it as `process.execPath --import tsx worker/render-site.tsx` **without** `--conditions=react-server` (the condition makes `react-dom/server` throw, measured). Time budget 5 s; a non-zero exit fails the job.

**Jobs** (payload schemas in `lib/schemas/jobs.ts`; each carries `workspaceId`; the wrapper skips a workspace without the module):

| Job | Queue | Id | Does |
|---|---|---|---|
| `publishSite` | `compute` | `site-<wsId>` via `queueRecompute` (5 s gather, `lib/queue.ts:174-184`) | Reads `published`; returns if `on` is false. Reads the shown courses' live listing (title, slug, price in paise, cover key, rating, count) through M21's DAL internals inside `withWorkspace`, the reviews, the workspace's name and logo. Pictures: for each private key not in `assets`, download, `ffmpeg -i in -vf scale='min(1600,iw)':-2 -map_metadata -1 -c:v libwebp -quality 80 out.webp` (strips location data), hash, upload `w/<ws>/<sha256>.webp`, record in `assets`. Builds props, renders, and for each active host PUTs `h/<host>/index.html` unless `publishedHash` is unchanged. Deletes public pictures no longer used. Sets `publishedAt`, clears `publishError`. On the last failed try sets `publishError` and notifies the editors |
| `unpublishSite` | `compute` | `site-off-<wsId>-<minute>` | Deletes `h/<host>/index.html` for the hosts given (all hosts when none) |
| `checkDomain` | `sync` | `dom-<domainId>-<minute>` | §8.5 |
| `removeEdgeHostname` | `sync` | `edge-del-<edgeId>` | `removeCustomHostname(edgeId)`; five tries |
| `siteNightly` (scheduler `20 4 * * *` IST) | `sync` | `site-nightly-<wsId>-<day>` per workspace with the module on | re-checks an active domain (§10.4); republishes a published site (ratings and "Free" prices drift); e-mails the Owner 14 days and 1 day before `sitePaidUntil` and lists lapsed add-ons for the superadmin |

### 8.5 Checking a domain (`checkDomain`)

1. `waiting`: through `lib/integrations/dns.ts`: `hasSoa(host)` true → reason "This is the main name of the domain. Use a name like www.yourschool.com." and stay `waiting`; otherwise `txtValues('_aaksharkul.' + host)` must contain `aaksharkul-verify=<token>`; `cnameTarget(host)` must be `customers.<SITE_DOMAIN>`. Both found → `addCustomHostname(host)` → `edgeId`, `issuing`, mail the Owner. Not found → reason, and a follow-up check in 10 minutes for the first hour, then hourly; 72 h after `createdAt` → `failed`.
2. `issuing`: `customHostnameStatus(edgeId)`: `active` → `active`, `activeAt`, expire `siteHost(host)` and `site-urls:<ws>` with `expireTags`, enqueue `publishSite`, mail the Owner; still issuing → check again in 2 minutes, up to 24 h; `failed` → `failed` with the plain reason.
3. `active` (nightly): records and edge status; `nextDomainState` (§10.4) decides; disconnect after three failed nights: `removeCustomHostname`, `waiting`, expire tags, `unpublishSite` for the host, mail.

## 9. Integrations

### 9.1 `lib/integrations/domains.ts` — custom hostnames (Cloudflare for SaaS)

```ts
export function domainsConfigured(): boolean;            // CF_API_TOKEN and CF_ZONE_ID present
export async function addCustomHostname(host: string): Promise<{ edgeId: string }>;
export async function customHostnameStatus(edgeId: string): Promise<{ state: 'issuing' | 'active' | 'failed'; reason: string | null }>;
export async function removeCustomHostname(edgeId: string): Promise<void>;
```

- `fetch` to `https://api.cloudflare.com/client/v4/zones/${CF_ZONE_ID}/custom_hostnames` (`POST` with `{ hostname, ssl: { method: 'http', type: 'dv' } }`), `…/custom_hostnames/<id>` (`GET`, `DELETE`), `Authorization: Bearer ${CF_API_TOKEN}` (permission "SSL and Certificates Write"). No SDK (03 §2.1).
- Mapping: `status` and `ssl.status` both `active` → `active`; `ssl.status` in `initializing`, `pending_validation`, `pending_issuance`, `pending_deployment` → `issuing`; any `*_timed_out`, `blocked`, `pending_blocked`, `moved`, `deleted` → `failed`, with `verification_errors[0]` kept in the log and a plain reason on screen. The field lists were read on the API reference on 16 Dec 2026; T1 step 3 checks them against a real zone.
- Errors become `AppError('INTEGRATION', 'We could not reach our certificate service. Try again in a few minutes.')` (03 §3.12).
- **The Caddy alternative** implements the same interface: `addCustomHostname` and `removeCustomHostname` do nothing; `customHostnameStatus` answers `active` once the CNAME check passes; Caddy's `on_demand_tls { ask https://<APP_URL host>/api/sites/tls-ask }` would get a 2xx only for an `active` or `issuing` record. That route is built only if the owner chooses Caddy (§19 Q4).

### 9.2 `lib/integrations/dns.ts`

`txtValues(name)`, `cnameTarget(name)`, `hasSoa(name)` over `node:dns/promises` (`resolveTxt`, `resolveCname`, `resolveSoa`), each with a 5 s timeout; `ENOTFOUND`/`ENODATA` give empty answers, anything else throws `AppError('INTEGRATION', …)`. An adapter so tests mock it (03 §7.3); no package.

### 9.3 `lib/integrations/storage.ts` (extended)

`putSiteObject(key, body: Buffer, contentType, cacheControl)` and `deleteSiteObjects(keys)` against `S3_SITES_BUCKET` with the same client (`storage.ts:14-25`); the access key needs write on both buckets. Same error wording as today.

### 9.4 The edge: `edge/sites-worker.ts` and `edge/wrangler.jsonc`

Outside the app's layers: imports nothing from `lib/`; the app never imports it. Bindings: R2 bucket `SITES` (= `S3_SITES_BUCKET`). Route: `*/*` on the site zone, which carries both the sub-addresses and the custom hostnames (Cloudflare's "Workers as your fallback origin" page recommends this pattern for SaaS traffic).

```ts
export default {
  async fetch(request: Request, env: { SITES: R2Bucket }): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/' && (request.method === 'GET' || request.method === 'HEAD')) {
      const page = await env.SITES.get(`h/${url.hostname}/index.html`, { onlyIf: request.headers });
      if (page) return siteResponse(page, request.method);   // 200, or 304 when `body` is absent
    }
    return fetch(request);                                      // everything else: the app, unchanged
  },
};
```

`siteResponse` sets `Content-Type: text/html; charset=utf-8`, `ETag: page.httpEtag`, `Cache-Control: public, max-age=60`, and the headers of §11 (a CSP with no script). A page missing from R2 falls through to the app, which shows M21's workspace page or "This address is not in use". The Worker holds no tenancy logic. Deployed with `npx wrangler deploy` from `edge/` (wrangler 4.174.0 pinned in `edge/package.json`). Unit-tested under Vitest with a fake `SITES.get` (no Cloudflare test pool needed).

## 10. Rules and calculations

Pure functions in `lib/domain/sites.ts` with `lib/domain/sites.test.ts` (`it.each` tables).

### 10.1 `normalizeHost(raw)` and `classifyHost(host, mainHost, siteDomain)`

`normalizeHost`: trim; lower-case; drop a trailing dot and any `:port`; IDN to punycode with `new URL('http://' + raw).hostname`; null if empty, an IP literal, `localhost` alone, a label over 63 or a name over 253 characters.

| `raw` | Result |
|---|---|
| `"Learn.Acme.COM."` | `learn.acme.com` |
| `"acme.aaksharkul.in:3000"` | `acme.aaksharkul.in` |
| `"शिक्षा.भारत"` | `xn--…` punycode form (as `new URL` gives it) |
| `"192.168.1.4"` | null |
| `"a..b.com"` | null |

`classifyHost` with `mainHost = aaksharkul.com`, `siteDomain = aaksharkul.in`:

| Host | Result |
|---|---|
| `aaksharkul.com` | main |
| `acme.aaksharkul.in` | sub, slug `acme` |
| `a.b.aaksharkul.in` | none ("This address is not in use") |
| `aaksharkul.in` | none, and the proxy redirects it to `APP_URL` |
| `learn.acme.com` | own |

### 10.2 `checkSlug(slug)` (extends M19 §10.1)

Rules of M19's slug (3–40, `[a-z0-9-]`, no hyphen at an end) plus: no `--` at positions 3–4 (reserved for punycode, RFC 5891), and M25's reserved words added to M19's list: `customers origin edge sites site live media files video turn stun livekit smtp imap pop ftp ns1 ns2 mx dev test staging beta demo sandbox secure checkout pay payments billing account accounts sso id hop marketplace`.

| Input | Result |
|---|---|
| `acme-classes` | ok |
| `ac` | "Use 3 to 40 letters, digits or hyphens, not starting or ending with a hyphen." |
| `-acme` | same message |
| `xn--acme` | "Use 3 to 40 letters, digits or hyphens…" |
| `checkout` | "This word is kept for the platform. Try another one." |
| `Acme` | ok after lower-casing to `acme` |

Taken and held slugs are refused by the action (§8.2), not here.

### 10.3 `checkOwnDomain(host, mainHost, siteDomain)`

| Input | Result |
|---|---|
| `learn.acme.com` | ok |
| `www.acme.co.in` | ok |
| `acme.com` | ok here; the SOA check in the job refuses an apex (the list of public suffixes is not shipped) |
| `x.aaksharkul.in` | "This address belongs to Aaksharkul. Use your own domain." |
| `aaksharkul.com` | same |
| `localhost` | "Enter a domain like learn.yourschool.com." |
| `learn_acme.com` | same (underscore is not allowed in a host name) |

### 10.4 `nextDomainState({ status, failures }, checkPassed)`

| Before | Check | After |
|---|---|---|
| `active`, 0 | passed | `active`, 0 |
| `active`, 0 | failed | `active`, 1 (mail the Owner) |
| `active`, 2 | failed | `waiting`, 0 (disconnect) |
| `active`, 2 | passed | `active`, 0 |

### 10.5 `textOn(background)` — readable text colour

Relative luminance by WCAG 2.x (`L = 0.2126 R + 0.7152 G + 0.0722 B`, each channel `c ≤ 0.04045 ? c/12.92 : ((c + 0.055)/1.055)^2.4`); contrast `(L1 + 0.05)/(L2 + 0.05)`; returns ink `#1E1E1E` or white `#FFFFFF`, whichever contrasts more. Worked by hand:

| Background | L | Contrast with white | Contrast with ink (L 0.0130) | Result |
|---|---|---|---|---|
| `#FF812E` | 0.3716 | 1.05 / 0.4216 = 2.49 | 0.4216 / 0.0630 = 6.70 | ink |
| `#1E1E1E` | 0.0130 | 1.05 / 0.0630 = 16.67 | 1.00 | white |
| `#0F766E` | 0.1418 | 1.05 / 0.1918 = 5.47 | 0.1918 / 0.0630 = 3.05 | white |
| `#FFFFFF` | 1.0000 | 1.00 | 1.05 / 0.0630 = 16.67 | ink |

(The 03 §6.2 note "white on saffron fails contrast" agrees with row 1.)

### 10.6 `defaultSiteConfig` and `sitePageProps`

`defaultSiteConfig(workspace, listedCourses)`: as J5 step 2; `courseIds` = the newest 24 listed. `sitePageProps(published, data, address)` builds what the template gets: absolute picture URLs on `SITES_ASSET_URL`; course links `/c/<slug>`; price text by M21's formatter; rating only with five or more reviews; `title` = `seo.title` or the workspace's name; `description` = `seo.description` or the Welcome line cut to 160 at a word; `canonical` = the primary address; `ogImage` = the share picture, else the Welcome picture, else the logo. Vectors: a workspace with no courses and defaults gives Welcome on and Courses off; a course of price 49900 paise shows "Rs 499"; a 210-character Welcome line gives a 160-character description ending at a space.

### 10.7 `hostSessionTtl(atMs, nowMs)` and `addonTotal(pricePaise)`

`hostSessionTtl = max(0, 43,200 − floor((now − at)/1000))` seconds: `at = now` → 43,200; 11 h 59 min later → 60; 13 h later → 0 (the hop refuses).

`addonTotal(p) = p + roundHalfUp(p × 0.18)` in paise (GST at 18 % on the platform's own service): 299,900 → 53,982 GST → **353,882** (Rs 3,538.82); 199,900 → 35,982 → 235,882; 50 → 9 → 59; 1 → 0.18 rounds to 0 → 1.

## 11. Security, privacy and abuse

| Threat | Answer |
|---|---|
| A workspace's own domain (it controls the DNS) captures hop tokens by pointing the name at its own server | Tokens are issued only to **members** of that workspace, are host-bound, live 60 s, work once and need the browser's state cookie. A captured session is confined to that workspace by tenancy and by `h`; `/profile`, `/learning`, the switcher, `/platform` and every `acrossWorkspaces` page are main-site only; superadmin powers never exist on a workspace address |
| Open redirect through `/hop/issue?host=` or `next` | The host must be an active address in our tables and the redirect is built from the stored value; `next` passes `NextPath` |
| Login CSRF (planting the attacker's session in a victim's browser) | The `state` cookie set on the victim's own address must match the token |
| Token replay or leak through logs and Referer | `hop-used:<jti>` with `NX`; 60 s TTL; the finish route redirects at once; the referrer policy strips the path |
| Cookie tossing from the customer's other sub-domains | `__Host-` cookie names; `h` checked on every request |
| CSRF from a same-site sibling (`www.acme.com` → `learn.acme.com`) | Server Actions compare `Origin` with the host (Next); `/api/beacon` now does the same; webhooks keep their signatures; `serverActions.allowedOrigins` stays empty, never a wildcard |
| Customer code on our domain | None allowed (Out). Template fields are text, escaped by React (measured: `<script>` became `&lt;script&gt;`); links are only `mailto:`, `tel:`, `wa.me` and our own paths, built by us |
| Malicious pictures; location data in photos | JPEG, PNG or WebP only, never SVG (03 §5.4); 2 MB; re-encoded by FFmpeg with metadata removed |
| Our public bucket used as free hosting | Only the worker writes it; only pictures referenced by a published site; unused ones deleted on the next publish |
| Phishing or a brand impersonated on a sub-address | The add-on is paid and turned on by a person (D5); reserved words; the superadmin suspends the workspace, which takes every address offline at once (`hostWorkspace` is live, `unpublishSite` follows) |
| Subdomain takeover after a customer leaves | Our TXT token per claim; nightly re-check; disconnect after three failed nights; an unproven claim blocks others for 24 h at most |
| Certificate quota abuse | A hostname is created at the edge only after our TXT proof; one domain per workspace; `domain-check` rate limit |
| Framing, script on static pages | Static page headers: `Content-Security-Policy: default-src 'none'; img-src <SITES_ASSET_URL> data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security: max-age=31536000` |
| Personal data on public pages | Only what the workspace typed into the editor and M21's public review names. Teacher entries are typed, not pulled from memberships. No tracking script on any site (children, `payments-tax-and-law-india.md` §6) |
| A suspended workspace's pages | Hidden at once for app-rendered pages; the static page is deleted by `unpublishSite` within a minute |

Rate limits (03 §5.3 gains): `hop` (account, 60 an hour), `domain-check` (workspace, 1 a minute), `site-request` (workspace, 1 a day). Audit (03 §5.5 gains an "Address and site" row): `site.requested`, `site.address_changed`, `site.domain_added`, `site.domain_removed`, `site.domain_connected`, `site.domain_disconnected` (worker, actor `system`), `site.published`, `site.unpublished`, `site.addon_paid`. Secrets: `CF_API_TOKEN` server-only, scoped to the site zone; `npm run check:bundle` gains its name and value.

## 12. Performance and cost

**Request budget.** A request on a workspace address adds: one cached `readHostSite` (memory hit after the first request per process, 02 §6.3); one Redis `EXISTS` for `sid` (about 0.2–0.5 ms on the local network; the mobile token already pays it). No new query on the main site except the `sid` check. The landing page costs the web processes nothing. Load target unchanged: 300 requests a second, p95 < 800 ms (02 §15.2), now with a share of requests carrying workspace hosts (§15).

**Worker work.** Publishing renders once per change (63–87 ms measured for a small template; the child process adds Node's start-up), converts only new pictures, writes 1–2 small objects per host. DNS checks and edge calls run only in jobs (03 §2.3 S7).

**Cost per workspace per month** (prices in §2; ₹90 = $1 as in `video-live-and-hosting-cost.md`; free tiers ignored, so these are upper bounds):

| Line | Arithmetic | Sub-address only | With own domain |
|---|---|---|---|
| Custom hostname | ($0.10 beyond the first 100; billing period not stated on the plans page) | $0 | $0.10 |
| Worker requests, landing page | 10,000 views × $0.30 / 1,000,000 | $0.0030 | $0.0030 |
| Worker requests, app traffic on the address | 500 learners × 120 requests (02 §15.3) × $0.30 / 1,000,000 | $0.0180 | $0.0180 |
| R2 reads, page | 10,000 × $0.36 / 1,000,000 | $0.0036 | $0.0036 |
| R2 reads, pictures (worst case, none cached by the CDN) | 10,000 × 6 × $0.36 / 1,000,000 | $0.0216 | $0.0216 |
| R2 storage | 5 MB × $0.0185 / 1,000 MB | $0.0001 | $0.0001 |
| R2 writes | 30 publishes × 8 objects × $4.50 / 1,000,000 | $0.0011 | $0.0011 |
| **Total** | | **$0.048 (Rs 4.3)** | **$0.148 (Rs 13.3)** |

A year is under Rs 160 even with an own domain. Fixed for the platform: Workers Paid $5 a month, shared by every workspace (at 100 add-ons, $0.05 each). Certificates cost nothing on either path.

**The Caddy path, for comparison:** certificates free (Let's Encrypt) but every hostname's certificate is our state: shared storage across web nodes, the limits of §2 (50 certificates per registered domain a week rules out one certificate per sub-address, so sub-addresses need a wildcard by DNS challenge, which needs a DNS provider module in a custom Caddy build; unverified), our servers' IP published to every customer, and no CDN or firewall in front of customer domains. An edge server of its own to hide the web servers would be about $24 a month (DigitalOcean 2 vCPU, `video-live-and-hosting-cost.md` §4).

**Recommendation: Cloudflare for SaaS, one Worker, a public R2 bucket.** The platform is already behind Cloudflare (02 §15.1); certificates and renewals hold no state on our servers (law 5); site pages never reach our servers (law 5, D14 "hosted on R2 for cheap"); customer domains get the same CDN and firewall as the main site; the cost is about $0.10 per own domain beyond the first 100. The adapter keeps Caddy possible.

## 13. Migration and rollout

- **Existing data:** no workspace has the `site` module, so nothing changes for anyone until the superadmin turns it on. A workspace whose slug is one of the newly reserved words keeps it but cannot save it as an address until it chooses another (a one-off script, `scripts/check-reserved-slugs.ts`, lists them; T2).
- **The cookie name** changes to `__Host-lms_session` in production: everyone is signed out once at that deploy. Release it outside class hours and say so on the sign-in page for a day. The student app is unaffected (bearer token).
- **Order of release:** T1 (edge, on a staging zone) → code with the module off everywhere → the owner's own test workspace with a sub-address → an own domain on a domain the owner controls → the first customer.
- **Switching back:** turn the module off for a workspace (its addresses answer "This address is not in use", `unpublishSite` deletes its pages). Platform-wide: remove the Worker routes and the wildcard record; the main site never depended on them. The cookie name stays.

## 14. Tasks

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T1 | Verify and set up the edge | `docs/03-ENGINEERING.md` §8 (a new "Sites edge" part), `edge/wrangler.jsonc` | §2's unverified row settled; a staging custom hostname reaches a test origin with the public host in `X-Forwarded-Host`; prices re-read | `M25(edge): settle custom hostnames, origin TLS and the site zone` |
| T2 | Models, schemas, permission, module entry | `lib/models/site-domain.ts`, `lib/models/site.ts`, `lib/models/workspace.ts`, `lib/schemas/sites.ts`, `lib/schemas/permissions.ts`, `lib/schemas/modules.ts`, `lib/schemas/uploads.ts`, `lib/schemas/jobs.ts`, `scripts/check-reserved-slugs.ts`, 01 §7.2, 02 §7.2, 03 §4.4 | `npm run db:indexes` creates the indexes; schemas typecheck | `M25(models): addresses, sites and the add-on fields` |
| T3 | Pure rules | `lib/domain/sites.ts`, `lib/domain/sites.test.ts`, `lib/domain/workspace.ts` (reserved words) | every vector of §10 passes | `M25(domain): hosts, slugs, domains, contrast and add-on price` |
| T4 | Host resolution and the session | `lib/auth/session.ts`, `lib/data/sites.ts` (`readHostSite`, `hostWorkspace`, `primaryAddress`, `expireSiteHosts`), `lib/cache-tags.ts`, `app/page.tsx`, M21's public pages (metadata, host-aware resolution), 02 §6.3, §7.4, §8 | a request on a sub-address resolves its workspace; a cookie for one host fails on another; superadmin powers absent on workspace hosts | `M25(tenancy): name the workspace by its address` |
| T5 | Proxy, hop and sign-out | `proxy.ts`, `lib/auth/hop.ts`, `app/(auth)/hop/**`, `app/(auth)/actions.ts`, `app/(auth)/login/page.tsx`, M19's `/not-a-member` and `(auth)/switch`, `app/api/beacon/route.ts`, `tests/load/*.js` | the hop and sign-out tests of §15 pass | `M25(auth): sign in once and carry it to every address` |
| T6 | Adapters | `lib/integrations/domains.ts`, `lib/integrations/dns.ts`, `lib/integrations/storage.ts`, `lib/env.ts`, `.env.example`, `tests/setup.ts`, `scripts/s3-setup.ts`, 02 §14, 03 §8.2 | adapters unit-tested with `fetch` and `node:dns` mocked | `M25(integrations): custom hostnames, DNS checks and the public bucket` |
| T7 | Jobs | `worker/jobs/sites.ts`, `worker/render-site.tsx`, `worker/index.ts`, `lib/queue.ts`, M21's listing and review actions (`queueSitePublish`), M19/M20's suspend and module actions (`expireSiteHosts`, `unpublishSite`) | integration tests of the jobs pass | `M25(worker): check domains and publish sites` |
| T8 | Settings section, console and actions | `app/(app)/settings/site-actions.ts` and M20's settings page, `app/(platform)/platform/**` (section and filter), M21's platform settings | J1–J4 work in the browser | `M25(settings): own address, domain and the add-on` |
| T9 | Templates and editor | `lib/sites/page.tsx`, `lib/sites/templates/*.tsx`, `components/site-editor.tsx`, `app/(site-editor)/**`, 03 §6.4 | J5 works; three templates pass the visual check at 375 and 1280 px | `M25(editor): three templates, a live preview and Publish site` |
| T10 | Search engines | `app/robots.ts`, `app/sitemap.ts`, M21's `generateMetadata` | §15's SEO checks pass | `M25(seo): robots, sitemap, canonical and share previews` |
| T11 | Worker | `edge/sites-worker.ts`, `edge/sites-worker.test.ts`, `edge/package.json`, `edge/wrangler.jsonc`, 02 §3, 03 §1.2 | unit tests pass; deployed to staging | `M25(edge): serve published pages from R2` |
| T12 | Tests and docs | `tests/integration/sites.test.ts`, `tests/integration/isolation.test.ts`, `tests/e2e/sites.spec.ts`, `tests/e2e/ux.spec.ts`, `playwright.config.ts`, `docs/PROGRESS.md` | §15 green; PROGRESS entry with outputs | `M25(tests): addresses, hop, publishing and their screens` |

**T1.** First, before any code: (1) on Cloudflare's current docs and a staging zone, confirm the SaaS prices, the `*/*` route on SaaS traffic, and **which certificate the origin must present** for a custom hostname in "Full (strict)". If an Origin CA certificate for the fallback origin is enough, use it; if not, front the origin with Cloudflare Tunnel as the fallback origin (the reference architecture describes it; Host handling to be checked) and keep the public host in `X-Forwarded-Host`. (2) Make the site zone (`SITE_DOMAIN`, §19 Q3), the proxied wildcard `*` and `customers` records, the fallback origin, the R2 custom domain for `SITES_ASSET_URL`, and a token limited to that zone. (3) Create, read and delete one custom hostname by API and record the real field values. (4) Configure the origin proxy to overwrite `X-Forwarded-Host` and refuse non-Cloudflare traffic. Record everything in 03 §8. If any of it fails, stop and report (law 8).

**T4.** `readHostSite` is the only new server-side cached read; its row goes into 02 §6.3: `cacheLife('facts')`, tags `site-host:<host>`, expired by `changeSubAddress`, `removeDomain`, the domain job (`expireTags`), and `expireSiteHosts` (suspend, restore, module change). `primaryAddress`: `site-urls:<workspaceId>`, same writers.

**T5.** Keep `proxy.ts` free of the database; unit-test it with `unstable_doesMiddlewareMatch` and by calling `proxy()` (`proxy.md`, "Unit testing").

**T9.** Step 1: confirm `next build` accepts `react-dom/server` in `components/site-editor.tsx` (`'use client'`) and measure the chunk; if refused, render the preview through a `publishSite`-like `previewSite` job and show its HTML, and say so in PROGRESS. Templates use semantic HTML (one `h1`, `alt` from the course title or "<name> logo").

**T10.** On a workspace host: `robots.ts` allows `/` and M21's public paths, disallows app paths, names `https://<host>/sitemap.xml`; `sitemap.ts` lists the home page and up to 1,000 listed course pages (M21's index; paged if M21 lists more). Every public page on a workspace address has `<link rel="canonical">` to the primary address. Main-site course pages of a workspace with an address: canonical per §19 Q5.

## 15. Tests

**Unit** (`lib/domain/sites.test.ts`, `edge/sites-worker.test.ts`, adapters): every vector of §10; the Worker serves a stored page, answers 304 when `If-None-Match` matches, passes `/`-with-no-page and `/home` to `fetch`, never serves `POST /`; `domains.ts` maps each listed status; `dns.ts` turns `ENODATA` into an empty answer.

**Integration** (`tests/integration/sites.test.ts`, MongoDB and Redis, adapters mocked):

- Two workspaces A and B, both with the module: every function of `lib/data/sites.ts` called as A's Owner returns nothing of B (isolation suite, 02 §7.7); `readHostSite` for B's host never returns A.
- `changeSubAddress`: taken slug → CONFLICT; reserved → VALIDATION; success sets `previousSlug`, audit row, both tags expired; the old host resolves to `{ redirectTo }` until day 90 and to null on day 91.
- `addDomain`: under `SITE_DOMAIN` → VALIDATION; taken active → CONFLICT; another workspace's `waiting` claim older than 24 h is taken over with a new token; without `CF_*` → "Own domains are not set up yet."
- `checkDomain`: TXT missing → reason, still `waiting`; both records → `addCustomHostname` called once, `issuing`; edge active → `active`, tags expired, `publishSite` enqueued; SOA at the host → the apex reason; three failed nights → `waiting`, edge removal enqueued.
- Hop: a valid hop sets a cookie with `h` = the host and `ws` = its workspace; the same token again → refused (`hop-used`); wrong host → refused; state cookie missing or different → refused; non-member → `/not-a-member`; superadmin → refused; `host=evil.example` → 404, no redirect; `next=//evil.example` → `/home`; expired (61 s) → refused.
- Session: a main-site cookie sent to a workspace host → no viewer; sign-out on a workspace host → the main-site cookie of the same `sid` fails, another `sid` (another device) still works; `entry` ignored on a workspace host.
- `/api/beacon` with `Origin: https://www.acme.com` on host `learn.acme.com` → 403.
- `publishSite`: with storage mocked, renders through the child process, PUTs `h/<host>/index.html` for each active host, skips when the hash is unchanged, deletes an unused picture; a price change through M21's action enqueues `site-<wsId>`; with `on` false it writes nothing.
- Every action: bad input → VALIDATION; a Teacher → FORBIDDEN; module off → not found; audit rows as §11.

**End to end** (`tests/e2e/sites.spec.ts`; Chromium resolves `*.localhost` to the loopback; an own domain is simulated with `--host-resolver-rules="MAP learn.example.test 127.0.0.1"` added to `playwright.config.ts`, and a seeded active `sitedomains` row, since real DNS cannot be used):

1. J3 then open `http://acme.localhost:3100/` → the workspace page (no published site locally: the Worker is not in the e2e stack, so this proves the app's fallback).
2. J5: publish with defaults; the job writes the page to the local bucket; fetch `h/acme.localhost/index.html` from RustFS and check the title and a course card.
3. J7: signed in on `localhost:3100`, open `http://acme.localhost:3100/home` → lands signed in, the menu shows Acme; open `http://learn.example.test:3100/home` → same.
4. J8: sign out on `acme.localhost` → `localhost:3100/home` asks to sign in.
5. A Server Action posted from `learn.example.test` to `acme.localhost` is rejected (Next's check).
6. `tests/e2e/ux.spec.ts` gains Settings with the section open, the three modals, and the editor at 1366×768 and 360×800.

**Load** (`tests/load/pages.js`): a variant sending `Host: acme.localhost` for half the requests (seeded workspace with an address): 300 requests a second for 10 minutes, p95 < 800 ms, errors < 0.5 %.

## 16. Acceptance criteria

- **AC-M25-01** `npm run check` passes, including every vector of §10 (`lib/domain/sites.test.ts`).
- **AC-M25-02** `npm run test:integration -- sites` passes, and the isolation suite covers every function of `lib/data/sites.ts`.
- **AC-M25-03** With the module off, `http://<slug>.localhost:3100/` shows "This address is not in use" (404); with it on, the workspace's page.
- **AC-M25-04** Changing the address makes the old one answer 308 to the same path on the new one (`curl -sI` shows `Location`), for 90 days in the test clock.
- **AC-M25-05** `Choose your address` refuses `checkout`, `ac`, `-acme` and a taken slug with the words of J3.
- **AC-M25-06** `addDomain` refuses `x.<SITE_DOMAIN>` and a domain active elsewhere; a seeded TXT and CNAME (mocked DNS) take the record to `issuing` and, with the edge mocked active, to `active`.
- **AC-M25-07** On staging (T1), a real sub-domain of a domain the owner controls shows a valid certificate in a browser within 15 minutes of adding the two records.
- **AC-M25-08** The e2e J7 test passes: one sign-in on the main site opens the app on a sub-address and on an own domain without a second sign-in.
- **AC-M25-09** A replayed, expired, wrong-host or wrong-state hop token sets no cookie (integration test names).
- **AC-M25-10** `/hop/issue?host=evil.example` answers 404 and `next=//evil.example` ends at `/home`.
- **AC-M25-11** Signing out on a workspace address ends the same browser's session on the main site and the other address, and not another device's.
- **AC-M25-12** A cookie copied from one address to another by `curl` gives no viewer.
- **AC-M25-13** A Server Action from another origin is rejected, and `/api/beacon` answers 403 to a foreign `Origin`.
- **AC-M25-14** Publishing with defaults (zero typed entries) writes `h/<host>/index.html` for each active address; its HTML contains no `<script>` and its response carries the CSP of §11 (Worker unit test and staging `curl -sI`).
- **AC-M25-15** A price change through M21's listing action is on the published page within 60 seconds on staging; checkout charges the new price.
- **AC-M25-16** Turning the site offline, removing the domain, turning the module off and suspending the workspace each remove the published page(s) within 60 seconds.
- **AC-M25-17** Every public page on a workspace address has a title, a description, a canonical link to the primary address and `og:title`, `og:description`, `og:image`; `robots.txt` and `sitemap.xml` answer on it (`curl`).
- **AC-M25-18** The k6 variant with workspace hosts passes 300 requests a second at p95 < 800 ms.
- **AC-M25-19** `npm run check:bundle` fails if `CF_API_TOKEN`'s value appears in `.next/static`.
- **AC-M25-20** **UX rules on M25's screens:** `tests/e2e/ux.spec.ts` passes for the Settings section, the modals "Get your own address", "Choose your address", "Add your domain", "Own address add-on", and the site editor, at 1366×768 and 360×800: no standing field outside the editor (UX-01), no modal that scrolls (UX-05), the main button on the first screen (UX-21), Esc and focus return (UX-08), targets ≥ 24×24 on the phone (UX-30); no pill or chip is a control anywhere in them (UX-16).

## 17. Validation checklist

1. [ ] As an Owner without the add-on, Settings shows "Own address · Not included"; "Get your own address" sends a request; the superadmin receives it and sees the workspace under "Asked for own address".
2. [ ] As the superadmin, set "Paid until" and turn on Own address; the Owner gets the e-mail.
3. [ ] Choose an address with one typed entry; open it; the old address forwards to it.
4. [ ] Try `checkout`, `ab` and another workspace's slug: each is refused in plain words beside the field.
5. [ ] On staging, add a real sub-domain you control; follow the two records shown; see "Getting a secure certificate…" then "Connected"; open it and check the padlock.
6. [ ] Open the site editor, change nothing, press **Publish site**; open the address on a phone and a laptop; read every word on the page; check the footer names the seller and links the terms.
7. [ ] Pick each template, change both colours to a dark and a light one; text stays readable; the preview matches the published page.
8. [ ] Change a course's price; within a minute the site shows it; "View course" then "Buy" shows the same price at checkout on the main site.
9. [ ] In a fresh browser, open the workspace's `/home`: you are sent to the main sign-in that names the workspace; after signing in you are back on the workspace's address, inside it.
10. [ ] Signed in on the main site, open the own domain's `/home`: no second sign-in. As an account that is not a member, see "You have no courses at … yet".
11. [ ] Sign out on the own domain; the main site and the sub-address ask you to sign in; your phone's app is still signed in.
12. [ ] Take the site offline, then remove the domain, then (as superadmin) suspend the workspace: each time the address stops showing the page within a minute, with the words of §7.7.
13. [ ] Share the address in a chat app: the preview shows the title, description and picture. Open `/robots.txt` and `/sitemap.xml` on the address.
14. [ ] **UX check** (04-UX): on Settings, every value is read-only until Edit; each Edit or Add opens a modal that fits a 1366×768 screen and a 360×800 phone without scrolling; address is a text box with the fixed part shown, colours are colour boxes with their codes, templates are radio cards with pictures, pictures are drop areas; no pill or chip chooses anything; each screen and modal has one main button named by what it does; the certificate wait is said in plain words.
15. [ ] Read `docs/PROGRESS.md`'s M25 entry: commands and outputs are there, and T1's findings are recorded in 03 §8.

## 18. Risks

| Risk | Mitigation |
|---|---|
| The origin certificate for custom hostnames does not work in "Full (strict)" | T1 settles it first; Cloudflare Tunnel as the fallback origin is the named alternative; nothing else is built on the edge until it passes |
| Dependence on Cloudflare for every own domain | The adapter (§9.1) and the Caddy path (§12) keep a way out; the main site does not depend on the site zone |
| A malicious workspace with an own domain harvests members' sessions | Members only, host-bound, main-site-only sensitive pages, superadmin off on workspace hosts (§11); the superadmin can suspend it at once |
| Learners confused by the main site's address during sign-in | The sign-in page names the workspace and shows its logo (§7.4); §19 Q6 |
| DNS caches delay the check and customers think it failed | Plain words ("up to an hour"), automatic re-checks for 72 h, "Check now" |
| A static page shows an old price | Republish within ~5 s of the change (gathered), nightly republish, and checkout always uses the live price |
| The render child process fails in production (tsx not resolvable) | Its integration test runs the real child; the job fails loudly and keeps the old page; `publishError` tells the editors |
| Signing everyone out at the cookie rename | Release outside class hours, with a notice (§13) |
| Duplicate content between the marketplace and the workspace's address | Canonical to one address (§19 Q5) |
| Per-hostname billing turns out per day or higher | T1 re-reads the plans page; §12 is recomputed before the price is set |

## 19. Open questions

| # | Question | For | Recommendation | Blocks until answered |
|---|---|---|---|---|
| Q1 | The add-on's price, and whether one price covers both the sub-address and the own domain | @owner | One price for both, shown before GST: **Rs 2,999 a year + 18 % GST (Rs 3,538.82)**. Competitors charge ₹20,000–24,999 a year (`creator-and-coaching-market.md` §2); our cost is under Rs 160 a year (§12) | Only the price line of J1 (it says "Ask us for the price" meanwhile) |
| Q2 | How a workspace pays for it at first | @owner | The superadmin turns the module on after payment by bank transfer or a payment link, the platform's accounts issue the GST invoice (18 %, the platform's own service; the buyer's GSTIN on a B2B invoice); automatic yearly billing through the payment adapter later | Nothing in the build |
| Q3 | Which domain holds the sub-addresses | @owner | A **second domain the platform owns**, not the main one (for example the `.in` beside a `.com`): a bad site on a sub-address then cannot hurt the main domain's reputation or cookies; the main domain itself is still open (the knockout covered only "aksharkul") | T1 and the `SITE_DOMAIN` value |
| Q4 | Cloudflare for SaaS or Caddy on our servers | @owner | Cloudflare for SaaS (§12) | T1, T6, T11 |
| Q5 | The canonical address of a course of a workspace that has an address: its own address or the main site's marketplace page | @owner | Its own address (the customer paid for it; one canonical avoids splitting search results) | T10's main-site part |
| Q6 | Where a learner types their password for a workspace with its own domain | @owner | On the main site only, with the workspace's name and logo shown: one place for passwords, so a customer's domain is never trained as a place to type them | Nothing (the build follows the recommendation; changing it later moves `/login` handling in the proxy) |
| Q7 | One landing page or several pages per site | @owner | One page with sections at launch | Nothing |
| Q8 | Should e-mails about a workspace's courses link to its own address | @owner | Yes, later, through `primaryAddress()` in the mail jobs | Nothing in M25 |
| Q9 | What happens when the add-on lapses | @owner | E-mails 14 days and 1 day before; the superadmin turns the module off; the slug and domain are kept (not served) until the superadmin removes them | Nothing |
| Q10 | Documents owned by others: 01 §7.2 (`site.manage`), 02 §3 (`edge/`, `lib/sites/`), §4.2 (layer row), §6.3 (`readHostSite`), §7.2 (`sitedomains`), §7.4 (host resolution), 03 §1.2 (`wrangler`), §4.4 (`site-picture`), §5.3, §5.5, §8.2 | @dev | Changed in the tasks that need them (T2, T4, T6, T11), as the contracts rule requires | Each task's commit |
| Q11 | From M21: the own-link marker for checkout links built on a workspace's address (and how M21's attribution rule treats a learner who first came from the marketplace); a reusable, host-aware course page and workspace page; the after-payment "Start learning" link built with `primaryAddress()`; `queueSitePublish` calls in listing and review actions; the platform settings screen; `robots.ts`/`sitemap.ts` if M21 adds them first | @dev | M21 exposes `checkoutUrl(courseId, { via: workspaceId })` and the page components; M25 adds the calls | T4, T7, T8, T10 |
| Q12 | Should the site domain go on the Public Suffix List, so each sub-address is its own site to browsers | @dev | Not now: `__Host-` cookies and no customer script already cover it; revisit if customer code is ever allowed (its listing rules were not checked) | Nothing |
