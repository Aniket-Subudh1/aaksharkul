# M25 · Own domain and site builder

> **Changed on 17 Dec 2026** (01 D18). Every workspace has a free address from M19 on, so most of what this milestone needed for addresses is built there. **In M19 T7b:** finding the workspace by the host, the session of one address, the hop (§8.1, §8.3 here are now short). **In M20:** choosing the address, with 90 days of the old one leading to it, the logo, the colour and the contact. **In M21:** the public pages and the checkout on the address, and the one payment page on the main site. What is left for the paid add-on: the workspace's **own domain**, the **site builder**, taking "Powered by Aaksharkul" away, and mail from their own domain.

| | |
|---|---|
| Depends on | **M18** (speed rules, 02 §6). **M19**: every workspace's address (M19 §8.8), the session that belongs to one host (M19 §8.2), sign-in there by code (M19 §8.9), the hop (M19 §8.10), `lib/tenancy.ts` (M19 §8.1), the superadmin console (M19 §7.7). **M20**: the module registry `lib/schemas/modules.ts`, the one-page Settings (04-UX UX-11) with **Your brand**, `changeAddress` and `previousSlug`, `brandOf` and `textOn` (M20 §10.7), `tests/e2e/ux.spec.ts` (04-UX §5). **M21**: the public course page and workspace page under `app/(public)/`, the listing fields and review actions, the checkout on the address and `/pay/[ref]`, the platform settings screen, the legal pages. Nothing from M22–M24. M26 runs the load and isolation proofs on the real servers |
| Requirements | SIT-01, SIT-02, SIT-03, SIT-04, SIT-06 (Must); SIT-05 (Should, built) |
| Decisions | D40 (straight from our own server; one record at the domain's provider; three parts); D14 and D18 (the add-on, the site builder, React; the address itself is free); D32 (the app's pages go straight to the server); D12, D21 (the platform sells and is named where the learner pays); D13 (a sale on the workspace's own domain is an own-link sale); D5 (only the superadmin turns a module on); D1 (records stay live) |
| Modules | `site` (01 §6.3): its registry entry gains its permission, settings section and jobs |
| Permissions | `site.manage` (a key since M19; takes effect here): the own domain and the site |
| Collections | new `sitedomains` (platform-wide), `sites` (tenant-owned) · changed `workspaces` (+`siteRequestedAt`, `sitePaidUntil`; `mailDomain` later, with the mail) |
| Routes | Part 1: new `app/robots.ts`, `app/sitemap.ts`; M21's course page, workspace page and marketplace gain their tags. Part 2: changed `proxy.ts`, `lib/auth/host.ts` and `/api/address/known` (own domains), the Settings page, the console's workspace window, `/api/beacon` (origin check). Part 3: new `app/(site-editor)/site/page.tsx`; M21's workspace page shows a published site · removed none |
| Packages | — in the app. The server's Caddy gains its Cloudflare DNS module (`infra/bootstrap.sh`, Part 2) |
| Env vars | — in the app. On the main server, for Caddy alone: a Cloudflare token that may change the DNS records of the site domain (Part 2) |
| Components | `site-editor` (`SiteEditor`, a required client boundary, one call site; 03 §2.2, §6.4) |

> **Changed on 17 Dec 2026** (the plan "Cheap by design", `01-PRODUCT.md` D25 to D30). `02-ARCHITECTURE.md` §6.5 is the rule for what a site's pages may cache, and the edge is cleared through `lib/integrations/cdn.ts` (M19b), not by a call of this milestone's own.

> **Settled on 31 Dec 2026, before the work started** (`01-PRODUCT.md` D40; the plan the owner approved that evening). This file was written on 16 and 17 Dec, before M20b to M24 were built and before the app's pages left Cloudflare's proxy (D32). It has since been read against the code. Where a section below disagrees, this list wins until the task that builds the section corrects it in its own commit; file and line numbers below are of 16 Dec.
>
> - **Three parts, each live by itself (§14).** Shared and found (T1 to T4), for every workspace; a workspace's own domain (T5 to T11); the landing page (T12 to T15). In each the server comes first, then mock-ups for the owner where there is a new look, then the screens as drawn, then a push with the owner's yes.
> - **Straight from our own server, in place of Cloudflare for SaaS (§9.1), the Worker (§9.4) and §12's recommendation.** Since D32 nothing of the app is behind Cloudflare: a click took 0.5 s that way and takes 0.06 s direct. The server's Caddy already fetches a certificate for an address the first time it is opened, after asking `/api/address/known`; an own domain is one more name on that path. `lib/integrations/domains.ts`, `edge/sites-worker.ts`, §5.1's `edgeId` and the settings `CF_API_TOKEN` and `CF_ZONE_ID` are not built.
> - **One record at the domain's provider, in place of J4's two.** A CNAME from `learn.school.com` to `<code>.connect.<SITE_DOMAIN>`, a name made for that one request. It says both that the domain is the workspace's and which workspace it is for, and a record left behind cannot be claimed by another. No workspace's address may be `connect`: the name stands two levels under the site domain, where no address can be. Several workspaces may wait for the same domain; only a connected one is unique.
> - **Certificates.** One for every address (`*.<SITE_DOMAIN>`), proven through the DNS, in place of one for each: Let's Encrypt gives one registered domain 50 new certificates a week (its page, read 31 Dec 2026). One for each own domain, fetched only once `known` says it is connected; the worker opens the domain once, so that the first visitor does not wait.
> - **The landing page is a page of the app, in place of §5.4's public bucket, §7.6's static page, §8.4's render script and jobs, and §9.3.** It is what the workspace's address shows someone who is not signed in: the published site if there is one, else what it sells (M21), else the sign-in. Publishing copies the draft and expires the kept reads. Nothing is rendered into a file, so `publishedHash`, `assets`, the jobs `publishSite` and `unpublishSite`, the nightly republish and `worker/render-site.tsx` are not built. Course cards read what M21's page reads, so a price is never old. The editor's preview is the same templates in a frame.
> - **Pictures as covers are:** cut in the browser, kept in the private bucket, reached by a short-lived link. No second bucket (`S3_SITES_BUCKET`, `SITES_ASSET_URL`) and no FFmpeg.
> - **Mail from the workspace's own domain (§8.6, `mailDomain`, J3's line, checklist step 4) waits** for the mail service of M26 (its P9). Until then a workspace's mail carries its name, from our address, without "Powered by".
> - **Search engines are kept out until selling is open** (the store's gate), as the live site holds demonstration data. What Part 1 builds is §8.7.
> - **Already true:** the session cookie is `__Host-lms_session` since M19, so §13's sign-out of everyone does not happen; a session names its host; the hop; the brand; the public pages and the checkout on an address; the module's key and `site.manage`.
> - **The questions of §19** are settled there: Caddy on our own server (Q4), the addresses under the main domain as they are live (Q3), the others as recommended. The price (Q1) is the owner's to set in the console at any time.

## 1. Goal

A workspace that pays for the **Own domain and site** add-on gets **its own domain** (`learn.acme.com`) beside its free address, with a certificate issued for it automatically. Whoever opens that domain meets that workspace exactly as on its address: the same pages, the same sign-in by code or by ID and PIN, the same session rules (M19 T7b). "Powered by Aaksharkul" goes from both, and its e-mails can come from its own domain.

The workspace builds its landing page in a **site editor**: it picks one of three templates, its colours, the sections it wants and the courses to show, sees the page beside the fields as it types, and presses **Publish site**. The page is rendered with React in the worker and published as static HTML to R2, served at the edge by a small Cloudflare Worker, so no byte of it passes through Next.js and a visit costs a fraction of a paisa. Prices on the page are republished within a minute of any change, and **Buy** always goes to the live checkout. Search engines can read every public page: title, description, canonical address, share picture, `robots.txt` and a sitemap.

At the end: the `site` module works end to end for own domains; the superadmin turns it on after payment; signing in, the hop and the host-bound session are tested on an own domain; three templates publish to R2; the cost per workspace is measured against §12.

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| D14 (owner, 16 Dec 2026), changed by D18 | "later on we will provide a webbuilder where they can create there own landing page which will have few templates as well they can customize logo and name and everything it will be in react and can be hosted on r2 for cheap" | A template builder in React, on R2. The address itself became free on 17 Dec 2026; the own domain and the site are the paid add-on |
| D12, D13, D21 | The platform is the seller; 5 % when the learner came through the workspace itself, 20 % from the marketplace | The checkout is on the domain the learner is on; the payment window opens on our main site's `/pay/[ref]`, which names the seller (M21 §9.2) |
| D5 | Only the superadmin turns modules on | The add-on is the `site` module, turned on by the superadmin after payment |
| R6, 01 §9 | Fewer forms; creating asks for the name only | A site publishes with **zero** typed entries (defaults); an address is one field |
| `creator-and-coaching-market.md` §2 | TagMango: custom domain ₹24,999 a year; Exly: white-label ₹20,000 a year | The price ceiling customers know today; our cost is far below it (§12) |
| `multi-tenant-architecture-and-roles.md` §4 | The Platforms starter uses `proxy.ts` sub-domain detection with wildcard DNS; proxy should read only the cookie, no database; a cookie spans sub-domains with `Domain` but cannot span custom domains (from memory) | The proxy only compares host strings; the host → workspace lookup is a cached DAL read; sign-in crosses hosts by a hop, not a shared cookie |
| `multi-tenant-architecture-and-roles.md` §7 | Keep a tenant-to-deployment map | `sitedomains` and the slug are the host-to-workspace map; a dedicated deployment later can key off the same table |
| `video-live-and-hosting-cost.md` §1 | R2: $0.015/GB-month ($0.0185 from 1 Jan 2027 for new pay-as-you-go accounts), Class A $4.50/M, Class B $0.36/M, no egress; free 10 GB, 1 M A, 10 M B | §12 cost arithmetic |
| `video-live-and-hosting-cost.md` §4 | Workers Paid $5 a month with 10 M requests and 30 M CPU-ms, then $0.30/M and $0.02/M CPU-ms; static-asset requests free | Re-read on 16 Dec 2026 on Cloudflare's page: unchanged |
| `video-live-and-hosting-cost.md` §4 | CDN terms ask for paid services to serve "video and other large files"; R2 not named | Site pages and pictures are small (≤ 2 MB each) |
| Research report, "M25 and M26" | "The own domain needs a sign-in design the notes do not cover"; site pages are static, from a CDN | M19 T7b designs it; an own domain uses the same |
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

- **SIT-01** The add-on: asked for by the Owner, turned on by the superadmin, with a last paid day.
- **SIT-02** One own domain per workspace (a sub-domain such as `learn.acme.com`), proved and routed by one record at its provider: a CNAME to a name made for that one request. Its certificate is fetched and renewed by our own server; nothing is connected unless the workspace has the add-on and the record is right; it is looked at again every night.
- **SIT-03** The own domain opens the workspace as its address does: `classifyHost` gains `own`, and M19's session, sign-in and hop apply unchanged. The address goes on working and leads to the domain, so no link sent before is lost: the start of a hop by a 308, the pages anyone opens from inside the page, as an old address has done since M20 (M25 Q2).
- **SIT-04** A full-screen site editor: three templates; name and logo (from the workspace), two colours, up to seven sections in any order, up to 24 courses; live preview; **Publish site** renders static pages to R2; prices republished within a minute of a change; Buy goes to the live checkout.
- **SIT-05** Titles, descriptions, canonical address, share previews, `robots.txt` and `sitemap.xml` for every workspace address.
- **SIT-06** With the add-on on: no "Powered by Aaksharkul" on pages, e-mails and files; mail from the workspace's own domain once its records are there (§8.6).

**Out**

| Out | Why |
|---|---|
| A customer's own HTML, CSS or scripts; analytics or chat widgets | §8.4: a script on a shared site domain can plant cookies for every workspace, phish global passwords and track children (01 §10.2, `payments-tax-and-law-india.md` §6) |
| An apex domain (`acme.com`) as the own domain | A domain's main name cannot carry the one CNAME that proves and routes it; the customer forwards the apex to `www` at the registrar, and the look says so in words (§10.3) |
| More than one own domain per workspace; wildcard own domains | Enterprise-only wildcard; one address is what was asked |
| Several pages per site (About, Contact as their own pages) | One landing page with sections answers D14 ("their own landing page"); §19 Q7 |
| Automatic payment for the add-on (subscriptions, e-mandates) | Subscriptions are not at launch (01 §8, §10.2); §19 Q2 |
| Choosing the free address, the logo and the colour | M20 (SMP-11) |
| A branded mobile app | Not asked for (01 §10.2) |
| Paid DRM, M22–M24 features | Their own milestones |

## 4. Journeys

`aaksharkul.com` (main site) and `aaksharkul.in` (`SITE_DOMAIN`) are examples only until §19 Q3 is answered. Words in quotes are the exact screen text. "Typed" counts what a person types; picking and pressing are not counted. Every New or Edit is a modal (UX-04); every detail is read-only until Edit (UX-01).

### J1 · The Owner asks for the add-on (typed: 0, or 1 optional)

1. Settings → section **Your brand** (M20) shows a read-only line under the address: "Own domain · Not included" and the button "Get your own domain".
2. Modal "Get your own domain": what it brings, as three lines (the domain in place of the address, "Powered by Aaksharkul" gone from pages and e-mails, the address leading to the domain; the landing page joins them in Part 3). Price line from the platform settings, for example "Rs 2,999 a year + 18% GST (Rs 3,538.82 in all)" (§19 Q1), or, while the owner has not set a price, "Ask us for the price." One field: "Anything we should know (optional)", a text area. Main button "Send request".
3. Success in the modal: "Request sent. We will write to you at owner@example.com within two working days." The line now reads "Own domain · Requested on 16 Dec 2026".
4. The superadmin gets an e-mail and sees the workspace under the console filter "Asked for an own domain".

### J2 · The superadmin turns it on after payment (typed: 1)

1. Payment is collected outside the app at first (§19 Q2); the platform's accounts issue the GST invoice.
2. Console → the workspace's window says "Asked for an own domain on 16 Dec 2026". **Change add-on** opens "Own domain add-on" inside it: "Paid until" (date picker, typed 1) and "Note". Main button "Save changes".
3. The modules modal (M20, UX-11) turns on **Own site**. The workspace's Owner is e-mailed: "Your own domain and site are ready. Open Settings to set them up."

### J3 · The Owner sees what the add-on opened (typed: 0)

Settings gains the section **Own domain**: "Your address · asha.<SITE_DOMAIN> · free, and yours to keep"; "Your domain · None yet. Add one if you own a domain: your address works without it." with **Add domain**; "Included until". The site's rows join it in Part 3, and mail from the domain with the mail service.

### J4 · The Owner connects their own domain (typed: 1, plus one record at their DNS provider)

1. **Add domain** opens modal "Add your domain": text box "Domain", example "learn.yourschool.com", hint "Use a name under your domain, like learn. or www. The main name alone (yourschool.com) cannot be used." Main button "Add domain". An address pasted with `https://` and a path is read as its host.
2. The section now shows, read-only, with a **Copy** button on the value: "Point it to us: add a CNAME record at your domain provider. Name: `learn.yourschool.com` · Points to: `7f3c2a9b1d4e5f60.connect.aaksharkul.com`". Status: "Waiting for your record. A new record can take up to an hour to show." and a button "Check now".
3. After the record is found: "Getting a secure certificate. This usually takes a few minutes; we will e-mail you." Then "Connected · https://learn.yourschool.com" with "Open". The Owner is e-mailed when it is connected.
4. What is wrong is said in the section, in the look's own words (§10.3): "We have not found a record for learn.yourschool.com yet. A new record can take up to an hour to show."; "learn.yourschool.com points to old.host.com, not to 7f3c….connect.aaksharkul.com."; "yourschool.com is the main name of the domain. Use a name under it, like www.yourschool.com."; "learn.yourschool.com has an address of its own, not the record we asked for. If your provider can hide a record, as Cloudflare does, switch it to "DNS only"." After 72 hours without the record the domain is given up and the Owner is e-mailed; **Check now** looks for it anew.
5. **Remove domain** asks: "Remove learn.yourschool.com? Visitors to it will no longer reach your site. You can add it again later, but its record will be checked again." Button "Remove domain" (UX-27: it cannot be undone at once).

### J5 · The Owner builds and publishes the site (typed: 0 minimum)

1. **Open site editor** opens the full-screen editor (UX-06). Left: "Template", "Colours", then the sections in page order; right: the preview with "Computer" and "Phone" (two radio buttons). Top right: main button "Publish site".
2. Defaults fill everything: template **Simple**; colours saffron `#FF812E` and ink `#1E1E1E`; sections **Welcome** (headline = the workspace's name, line "Courses by <name>") and **Courses** (every listed course, newest first, up to 24) on; **About**, **Teachers**, **Reviews**, **Questions**, **Contact** off. The name and logo come from the workspace (Settings), shown read-only with "Change in Settings".
3. Each change shows in the preview at once and is saved as a draft ("Saved" beside the title).
4. "Publish site" → "Publishing…" → "Published just now · Open site". A failure says "We could not publish your site. Try again in a minute." and keeps the draft.
5. Later edits show "Changes not published" until published again. "Take site offline" (in the top bar's menu) asks "Take your site offline? Your address will show your course list instead." Button "Take site offline".

### J6 · A new learner arrives at the site and buys (typed: as in M21's checkout)

1. `https://acme.aaksharkul.in` shows the landing page from R2. A course card: cover, title, "Rs 499", rating, button "View course".
2. "View course" opens M21's course page on the same address, live price and button "Buy for Rs 499".
3. "Buy" is M21's checkout on the same domain (D13: 5 %, unless the marketplace brought the learner); they sign in with a code; the payment window opens on our main site's `/pay/[ref]`.
4. After payment they are back on the domain, signed in: "Start learning".

### J7 · A student opens the own domain (typed: 2, once)

`https://learn.acme.com/home`: the sign-in of M19 J9, in Acme's colours, then Home. Someone who was signed in at `acme.<SITE_DOMAIN>` signs in once more: a browser keeps a session for one domain. Someone signed in on the main site arrives with no code, by M19's hop.

### J8 · The address after the domain is connected (typed: 0)

`acme.<SITE_DOMAIN>/any/path` leads to `learn.acme.com/any/path` for as long as the domain works. When it stops (J9), the address serves again by itself.

### J9 · The address changes or stops working

1. An own domain whose records disappear: the nightly check fails; the Owner is e-mailed "learn.acme.com no longer points to your site. Check its records."; after three failed nights the domain is disconnected and shows step 2's records again.

## 5. Data model

### 5.1 `sitedomains` (tenant-owned, `tenantScoped`; new, `lib/models/site-domain.ts`)

The workspace's own record. A request's host is looked up before any workspace is in scope, and a connected host is one workspace's on the whole platform: `lib/auth/host.ts` asks by the host across workspaces (02 §7.4), and the unique key on `host` is one of the platform's (`GLOBAL_UNIQUE`).

| Field | Type | Required | Default | Limits and meaning |
|---|---|---|---|---|
| `workspaceId` | ObjectId → workspaces | yes | — | one own domain per workspace |
| `host` | String | yes | — | lower-case ASCII (another script as punycode), ≤ 253, as `checkOwnDomain` answers it (§10.3) |
| `token` | String | yes | 16 random hex | the record this domain needs points to `<token>.connect.<SITE_DOMAIN>`; public once the record is there, so stored plain |
| `status` | String | yes | `'waiting'` | `waiting` (record not seen) · `issuing` (record seen, the domain not yet answering: its certificate is on its way) · `active` · `failed` (given up) |
| `reason` | String | no | — | what is wrong, a sentence for the Owner, ≤ 200 |
| `failures` | Number | yes | 0 | nights running that a connected domain's record was not right, 0–3 |
| `checkedAt` | Date | no | — | last look |
| `lookAt` | Date | no | — | the moment of the one look it waits for while it is being connected (§8.5); a look queued for another moment was overtaken and does nothing. None once connected or given up |
| `nightOn` | String | no | — | the night, an IST day, last counted in `failures`: a night's job that is run again counts it once |
| `owed` | String | no | — | what the change of state last made still owes: `connected`, `failing` (the first night without its record), `disconnected` or `failed` (`DOMAIN_OWED`). Written with the change and taken away once it is done (§8.5) |
| `waitingSince` | Date | yes | — | since when it waits: the day it was added, the night it was disconnected, the moment **Check now** took up one given up |
| `seenAt` | Date | no | — | since when its record is seen right |
| `activeAt` | Date | no | — | when it was connected |
| `createdBy` | ObjectId → users | yes | — | who added it; the look's entries in the activity log are under them |
| `createdAt`, `updatedAt` | Date | yes | timestamps | |

Indexes: `{ workspaceId: 1 }` unique (the settings section; one per workspace); `{ host: 1, status: 1 }` (a request on an own domain, through the kept read; the server's question before a certificate); `{ host: 1 }` unique where `status` is `active` (`host_1_active`: several workspaces may wait for one name, one alone has it connected).

Invariants: `host` is never the main host nor under it, never `SITE_DOMAIN` nor under it; `workspaces.domain` equals the `host` of that workspace's `active` record while the workspace has the module, and is null otherwise. Each change of the one is made with the other in one transaction: the look that connects or disconnects, **Remove domain**, and the superadmin turning the module on or off.

### 5.2 `sites` (tenant-owned, `tenantScoped`; new, `lib/models/site.ts`)

One per workspace, made by the first change its editor saves. Until then the editor shows `defaultSiteConfig` (§10.6).

| Field | Type | Required | Default | Limits |
|---|---|---|---|---|
| `draft` | `SiteConfig` | yes | — | what the editor holds |
| `published` | `SiteConfig` \| null | no | null | copied from `draft` at **Publish site**: what the address shows while `on` |
| `on` | Boolean | yes | false | true from the first Publish until **Take site offline** |
| `publishedAt` | Date | no | — | the last Publish |
| `updatedBy` | ObjectId | yes | — | who last saved or published |

`draft` and `published` are kept as they are (`Mixed`) and checked by the Zod `SiteConfig` (`lib/schemas/sites.ts`) where one is written and where one is read. Every array in it is bounded (03 §2.3 S3):

| Field | Type | Limits |
|---|---|---|
| `template` | `'simple' \| 'bold' \| 'academy'` | |
| `colours` | `{ main, second }` | `#RRGGBB`, capitals |
| `order` | SectionKey[] | the seven keys `welcome`, `courses`, `about`, `teachers`, `reviews`, `questions`, `contact`, each once |
| `sections.welcome` | `{ on, headline ≤ 80, line ≤ 200, button ≤ 30, picture }` | a picture is the key of a `site-picture` upload of this workspace, or null |
| `sections.courses` | `{ on, heading ≤ 60, listingIds ≤ 24 }` | pages on sale of this workspace (M21's listings), in the order shown |
| `sections.about` | `{ on, heading ≤ 60, text ≤ 2,000 (plain, paragraphs by blank line), picture }` | |
| `sections.teachers` | `{ on, heading ≤ 60, people ≤ 12 × { name 1 to 80, line ≤ 120, photo } }` | typed by the workspace, so it chooses who is public |
| `sections.reviews` | `{ on, heading ≤ 60 }` | the newest reviews of four or five stars of the courses shown, as M21 shows them |
| `sections.questions` | `{ on, heading ≤ 60, items ≤ 12 × { question 1 to 150, answer 1 to 1,000 } }` | |
| `sections.contact` | `{ on, email, phone, whatsapp, address ≤ 300 }` | each may be empty; a number is kept as `+91` and ten digits |
| `seo` | `{ title ≤ 60, description ≤ 160, picture }` | empty means the words of §10.6 |

Index: `{ workspaceId: 1 }` unique (the editor and the address read by it). Size: at most about 40 KB a document.

### 5.3 `workspaces` (changed, M19 §5.1)

| Field | Type | Required | Meaning |
|---|---|---|---|
| `siteRequestedAt` | Date | no | J1: when its Owner asked. Taken away when the add-on is turned on: the request is answered |
| `sitePaidUntil` | Date | no | J2: the last paid day, at its start; the Owner is reminded 14 days and 1 day before it |
| `domain` | String \| null | no | its own domain while that is connected and the workspace has the module (§5.1), written by the domain's look, by **Remove domain** and by the superadmin's change of its modules (`platformSetModules`); every link to the workspace is built from it (`workspaceUrl`) |
| `mailDomain` | — | — | with the mail, later (D40) |

Indexes (new): `{ siteRequestedAt: 1 }` and `{ sitePaidUntil: 1 }`, both sparse, for the console's list (§7.8): who asked, the longest wait first, and whose last paid day is over or within thirty days (`SITE_LIMITS.endingDays`), the nearest first.

The add-on's price is a setting of the platform, not of a workspace: `platformSettings` gains the key `addon`, `{ price }` in paise a year before GST, or null while the owner has named none (`lib/schemas/store.ts`).

### 5.4 Storage

One bucket, the private one (`S3_BUCKET`), as every file. A landing page's pictures are uploads of purpose `site-picture` (03 §4.4: JPEG, PNG or WebP, 2 MB, never SVG, cut in the browser to 1600 × 900), key `<workspaceId>/site-picture/<workspaceId>/<userId>/<uuid>.<ext>`, sent by whoever has `site.manage` where the workspace has the module.

- **In a draft** a picture is its builder's alone: `/api/files/<key>` serves it to someone with `site.manage` in that workspace, for the editor.
- **On a published page** anyone gets it at the workspace's address or own domain: `/api/address/picture/<uuid>` answers with a link of ten minutes, and only for a picture the published page uses (`sitePictureAt`). Taken offline, the page's pictures are nobody's again.

There is no second bucket and nothing is re-encoded (D40).

## 6. Permissions and modules

| Key | Gates |
|---|---|
| module `site` | the settings section "Own domain" (`getSiteSection` shows a domain only with it), every action on the domain, the editor (Part 3); the jobs skip a workspace without it (02 §5.6); **the own domain**: with the module off it leads to the free address, no link of the workspace names it (`workspaces.domain` is null, §5.1), and "Powered by Aaksharkul" is back. Turned on again, a domain that is still connected serves at once. A change of the workspace's kind keeps the module. The free address never depends on it |
| `site.manage` | adding or removing the domain, "Check now"; in Part 3 the editor, publishing, taking offline. The section stands in Settings, which opens with `workspace.settings`: a role with `site.manage` alone has no screen until the editor is there |
| `workspace.settings` | J1 "Get your own domain" (asking is a settings matter; the module is still off) |
| superadmin | `sitePaidUntil`, the module itself (D5), the console filter |

Presets (01 §7.3): **Owner** and **Admin** hold `site.manage` (Admin has all but `store.payouts`). Teacher, Assistant, Student, Support, Dean and Head of department do not; a custom role may tick it ("Own site" group, shown only with the module on). The key is in `lib/schemas/permissions.ts` since M19.

## 7. Screens

Patterns from 04-UX §2; controls from 04-UX §3. Every screen: one main button (UX-25), main information and button on the first screen at 1366×768 and 360×800 (UX-21).

### 7.1 Settings → section "Your brand" (M20's page) · line "Own domain"

- Pattern: a read-only line in an existing section (UX-01), under **Address**, where a workspace looks at its address (the owner's yes to the mock-ups, 1 Jan 2027; December had it in **Workspace**). Who: `workspace.settings`. Live region.
- Values: "Not included" with the button **Get your own domain** · "Requested on <date>" and "We will write to you within two working days." · with the add-on, the domain and how it stands, or "Included", with **Open**, which leads to §7.2's section.
- The small picture of the sign-in page beside the section loses "Powered by Aaksharkul" for a workspace with the add-on (SIT-06).
- Modal **Get your own domain** (medium; `?new=own-domain`, UX-14): what the add-on brings, as three lines; the price a year with its GST and the sum, or "Ask us for the price" while the platform has named none; "Anything we should know": a text area that grows, at most 500 characters, which may stay empty (UX-15, UX-20). Main button **Send request** (UX-25). One request a day per workspace, and none from a workspace that has the add-on.

### 7.2 Settings → section "Own domain" (with the module on)

- Pattern: a section of the one Settings page (UX-11). Who sees: `site.manage` sees the buttons; anyone with `workspace.settings` sees the values only (UX-03). Region: **live**; while a domain is on its way the page asks again every ten seconds (`AutoRefresh`), because the worker changes how it stands, not the viewer.
- It is called "Own domain and site" since Part 3 (the owner's yes, 1 Jan 2027), and has one more row: **Your site**, "Published" with its day or "Not published" with what the address shows meanwhile, and **Open site editor** for `site.manage`.
- **With no domain:** the rows "Your address" (the free one, "free, and yours to keep"), "Your domain" ("None yet. Add one if you own a domain: your address works without it.", UX-28) and "Included until". Main button **Add domain**.
- **With a domain:** its name, how it stands as one small label (UX-16; `statusTone` and `DOMAIN_LABEL` of `lib/format.ts`) and **Remove domain**, on one line. Until it is connected, three steps under it (Add the record, Secure certificate, Connected), in the circles of the set-up checklist.
  - *Waiting:* "Add this record where you bought your domain", then the record as three values, "Type" CNAME, "Name (or Host)" and "Points to (or Value)", the last two each with its **Copy** button, and under them what the last look found and when. Main button **Check now**.
  - *Its record found:* a notice (`ui/alert`), "We found your record". No button: there is nothing to do.
  - *Connected:* one sentence on what that means, and **Open**. After a night without the record: the notice "Its record needs a look" with the reason and the record again, and **Check now** beside **Open**.
  - *Given up:* the notice "We stopped looking" with the reason and the record; or, where the record was found and no certificate came, "Not connected" with the word that nothing is to be changed at the domain's provider. **Check now** starts again.
- Modal **Add your domain** (small; `?new=domain`): one text box "Domain", `inputmode="url"`, with the example "learn.yourschool.com" as its placeholder (UX-17: the label stays above it) and the hint "Use a name under your domain, like learn. or www. The main name alone (yourschool.com) cannot be used." Main button **Add domain**. What is wrong is said at the box (UX-19).
- Confirm **Remove <domain>?** (small; UX-27: it cannot be undone at once, as a domain added again gets a new record): "Visitors to it will no longer reach your site. You can add it again later, but its record will be checked again." Button **Remove domain**.
- **Check now** is a plain button. A second press within a minute is refused in words.

### 7.3 Site editor `app/(site-editor)/site/page.tsx`

As drawn for the owner and approved on 1 Jan 2027 (https://claude.ai/artifact/8XwedT18w4VvYLk1ZuDy6V); it follows D&D Associates, "Website Builder — Editor Experience" (dribbble.com/shots/27594889).

- Pattern: **full-screen editor** (UX-06; 04-UX names "a workspace's site"), in the `(site-editor)` group: no app menu, one `<Suspense>` for the page, as `(attempt)` and `(room)` do (02 §6.1). Who: `site.manage` and the module; anyone else does not find it. Region: **live**. `components/site-editor.tsx` (client).
- Top bar: "← Settings" · the title "Site" with how it stands under it ("Saving…", "Saved · Not published", "Saved · Changes not published", "Published <day and time>", or in red why a save failed) · "Computer" and "Phone" as two radio buttons · a menu "More" with **Open site** and **Take site offline** · the main button **Publish site**. On a phone the title has a row of its own and **Preview** stands in place of the two radio buttons.
- Left pane (360 px on a laptop; the whole screen on a phone): the parts as a list in three groups, "Look" (Template, Name and logo, Colours), "Sections, in the order they show" (the seven, each with Move up and Move down and the word Shown or Hidden) and "When a link is shared" (Search and sharing). Choosing one shows its boxes in place of the list, under "← All parts": one part open at a time, so the pane fits a laptop's screen (UX-21).
- Right pane: the draft as the page it would be, which is `/site/preview` in a frame: the same component the address shows (`components/site-page.tsx`), with the draft's pictures, and nothing in it can be pressed. A computer's width (1280) or a phone's (390), made smaller to fit. That one path may stand in a frame of the same site (03 §5.7).
- Saving: a change is kept in the browser at once and sent by `saveSiteDraft` 800 ms after the last one; only the newest answer says how it stands, and the frame is loaded again once it is saved. **Publish site** waits until the draft is saved.

| Part | Boxes and controls |
|---|---|
| Template | Three choices as radio buttons in cards, each with one line about it: "Simple", "Bold", "Academy" (UX-15) |
| Name and logo | Read-only: the workspace's logo or building and its name, and **Change in Settings** |
| Colours | "Main colour", "Second colour": each a colour box and a text box with its `#RRGGBB` code, kept only once it is a colour. Words on each are made dark or white by the page (§10.5) |
| Every section | "Show this section": a switch |
| Welcome | "Headline" (80), "Short line" (200, a text area), "Button text" (30), each with a count of what it has taken; "Picture (optional)": **Choose a picture**, then the picture with **Change picture** and **Remove** |
| Courses | "Heading"; the chosen pages on sale as rows with Move up, Move down and Remove, one no longer on sale saying so; **Add courses** opens a window with a search box and tick boxes over what the workspace has on sale, twenty at a time (`searchSiteListings`), up to 24 in all |
| About | "Heading"; "Text" (2,000, a text area); "Picture (optional)" |
| Teachers | "Heading"; the people as rows (name, line) with Move up, Move down, Edit and Remove; **Add a person** opens a small window: "Name", "One line about them (optional)", "Photo (optional)"; up to 12 |
| Reviews | "Heading"; a line that says what it shows |
| Questions | "Heading"; rows with Move up, Move down, Edit and Remove; **Add a question** opens a small window: "Question" (150), "Answer" (1,000); up to 12 |
| Contact | "E-mail (optional)", kept once it is an address; "Phone (optional)" and "WhatsApp number (optional)" with "+91" before, kept once they are ten digits; "Address (optional)" (300) |
| Search and sharing | "Page title (optional)" (60), "Description (optional)" (160), "Share picture (optional)", and a small card of how a shared link will look |

- Removing a person, a question or a course offers **Undo** for five seconds (UX-27). **Take site offline** asks first: "Take your site offline? Your address will show your course list instead, or your sign-in page if you sell nothing. Your site stays here as a draft."
- A failed Publish says "We could not publish your site. Try again in a minute." The draft is never lost.

### 7.4 and 7.5

Built in M19 T7b (the sign-in on an address, `/not-a-member`); an own domain uses them as they are.

### 7.6 The published landing page — `components/site-page.tsx`

As drawn for the owner and approved on 1 Jan 2027 (the same canvas). One component with three looks, used by the address and by the editor's frame:

- **Simple** follows the workspace's own public page as approved on 27 Dec 2026 and Budiarti R., "Online Course Landing Page" (dribbble.com/shots/26497165): the words beside the picture on a tint of the workspace's colour; its building stands where it has chosen no picture.
- **Bold** follows Afif Bimantara for Agensip, "Naranja - Online Course Landing Page" (dribbble.com/shots/26386769): large words on the colour itself, a tilted block behind the picture, About as a statement on a tint, Teachers on a band of the second colour.
- **Academy** follows Gagandeep, "Coaching Institute Website Design for Kalam Academy" (dribbble.com/shots/27971234): the words in the middle under a small label with the workspace's name, the picture under them, headings with a dot and a line, questions in two columns.

It stands in the frame of the workspace's public pages (`app/(public)/school/[workspace]/layout.tsx`): the logo or building and the name with **Sign in** at the top, and at the foot the seller's name with the legal pages, as the law asks (01 §8). A workspace with a landing page has the module, so there is no "Powered by".

- Sections in the chosen order; one that is switched off, or has nothing to show (no course still on sale, no review yet, no person, no question, no way to reach), is left out.
- A course's card is M21's own (`ListingCard`): cover, title, rating, price, leading to `/c/<slug>` on the same address. With more on sale than the page shows, "See all N on sale" leads to the whole list (`/?page=1`).
- Contact: `mailto:`, `tel:` and `https://wa.me/91<number>` links, built by us. Questions are `<details>`, so the page needs no script of its own.
- The workspace's two colours are set on the page (`--brand` and its tones, `--site-second`); both are `#RRGGBB`, checked by `SiteConfig` where a page is saved and where one is read.
- Works from 360 px with no scrolling sideways; its own words are 16 px.

### 7.7 A domain nobody has

M19 J14's page, also for an own domain that is unknown, removed or whose workspace is suspended.

### 7.8 Console → a workspace's window (M19's console, extended)

- The window is full at 1366×768, so the add-on has no section of its own there (the owner's yes to the mock-ups, 1 Jan 2027): its facts are lines at the left of the window ("Asked for an own domain on <date>", or "Own domain add-on, paid until <date>"; the domain and how it stands), and **Change add-on**, beside **Change limit**, opens the step **Own domain add-on** inside the window (UX-12's exception; `?do=site`). The step has "Paid until", a date picker that may stay empty; "Note", a text area of at most 500 characters, kept in the activity log; and a line that says whether Own site is on, with the way to **What it has**, where the module is turned on as every module is. Main button **Save changes**.
- The list's third filter (a dropdown, UX-16): "Own domain: any" · "Asked for an own domain" (the longest wait first) · "Add-on ending or over" (within thirty days of its last paid day, or past it, the nearest first). An add-on that is over stays listed until it is turned off: nothing is turned off by itself (the owner's yes, 1 Jan 2027). With the filter on, the list's last column is the day asked, or the last paid day.

### 7.9 Selling settings (M21's screen, one more section)

- Section **Own domain**: read first ("Price a year, before GST" and, with a price, "With 18 % GST"); **Edit** opens the modal with "Price a year, before GST (rupees)", a text box with the decimal keypad and ₹ inside its edge (04-UX §3), which may stay empty. Without a price a workspace that asks reads "Ask us for the price". In the list of sections it stands with a tick and its price, or as neither given nor missing: the store never waits for it.

## 8. Server

### 8.1 An own domain's host — `lib/domain/hosts.ts`, `lib/auth/{host,address}.ts`, `proxy.ts`

- `classifyHost` answers `{ at: 'own', host }` for a name of somebody else's: neither the main site, nor under `SITE_DOMAIN`, nor an IP address or a machine's bare name.
- `proxy.ts` treats such a name as an address and reads no database: for the public pages it writes the host where an address's name stands (`/school/<host>`).
- `ownHost(host)`, kept (`'facts'`, tag `site-host:<host>`): the workspace whose `active` domain it is, with its address's name and whether it is `served`: only while the workspace has the module. `requestHost()` turns a served own host into `{ host, kind: { at: 'address', slug } }`, so the session, the sign-in, the hop and every page read it as the address it is; any other own host is nobody's ("This address is not in use").
- `slugAt(at)` gives the workspace a public page's path names, by its address's name or by its own domain; `getWorkspaceStore`, `getCoursePage`, `getSitemap` and `getCheckout` take either.
- `workspaceUrl(place, path)`, `place` being `{ slug, domain }`: on the domain while one is connected, else on the address. Every read that feeds a link carries `domain` (the viewer's workspace, `schoolOf`, a job's school, a link's landing). `hereUrl(place, path)` is a page on the very host of the request.
- **The leads.** At the address of a workspace with a connected domain, the public pages, the checkout, the sign-in and the start of a hop lead to the same page on the domain (`permanentRedirect`; the hop's route answers 308). Someone already signed in at the address stays there until they sign in again. A domain that is not served leads to the address's sign-in (`leadsToAddress`).
- `/api/address/known` says yes for an own host from `issuing` on (`domainKnown`), so our server fetches no certificate before the record was seen right, and keeps the certificate of a domain whose workspace lost the add-on. It answers the server alone, which asks on its own machine by number: a request that came by the main site's name, an address or a workspace's domain gets 404, whatever it asks.
- **Files that only look like one.** `proxy.ts` passes a path that ends in a dot and letters as a file, on every host; never one that begins with `/school/`, which the workspace's public route is rewritten to: a domain's name ends that way too, and the route is not to open by its own name.

### 8.2 DAL and actions — `lib/data/sites.ts`, `app/(app)/settings/site-actions.ts`

| Function | Gate | Does |
|---|---|---|
| `getSiteSection()` | `workspace.settings` or `site.manage` | `{ on, requestedAt, paidUntil, price, address, domain: { host, url, status, pointsTo, seen, reason, checkedAt } \| null, may: { ask, manage } }`; the domain only with the module on; `price` is the platform's (null: none named); `seen` says that the record was found |
| `expireOwnHost(workspaceId)` | its caller's | forgets what is kept of that workspace's domain: after its address or its modules changed |

| Action | Gate | Input | Does | Errors | Audit | Jobs |
|---|---|---|---|---|---|---|
| `requestSiteAddon` | `workspace.settings` | `{ note ≤ 500 }` | sets `siteRequestedAt`; mails the platform's people | `CONFLICT` for a workspace that has the add-on; `RATE_LIMITED` (`site-request`, workspace, 1 a day) | `site.requested` | `mail/send` `mail-site-request-<wsId>-<userId>-<day>` |
| `addDomain` | `site.manage`, module `site` | `{ host }` | `checkOwnDomain` (§10.3); a `waiting` record with a new token, waiting for the look of that moment (`lookAt`) | `VALIDATION` at the box; `CONFLICT` "This domain is connected to another workspace."; `CONFLICT` "Your workspace has a domain already. Remove it first." | `site.domain_added` | `sync/checkDomain` |
| `checkDomainNow` | the same | `{}` | a look now, which is the one look the domain waits for from then on (`lookAt`): the chain of looks before it ends; one that was given up waits anew | `RATE_LIMITED` (`domain-check`, workspace, 1 a minute); `NOT_FOUND` | — | `sync/checkDomain` |
| `removeDomain` | the same | `{}` | deletes the record and clears `workspaces.domain`, in one transaction | `NOT_FOUND` | `site.domain_removed` | — (tags `site-host:<host>`, `store:ws:<id>`) |
| `setSitePaidUntil` (superadmin, `app/(platform)/platform/actions.ts`) | superadmin | `{ workspaceId, paidUntil, note ≤ 500 }`, an empty day taking it away | sets `sitePaidUntil` | `VALIDATION` | `site.addon_paid`, in that workspace's log, with the note |
| `saveAddonPrice` (superadmin, `app/(platform)/platform/selling/actions.ts`) | superadmin | `{ price }`, rupees as typed; empty takes the price away | the platform setting `addon`, from Rs 1 to Rs 10,00,000 | `VALIDATION` at the box | the setting's own history, as every platform setting |

**The landing page** (SIT-04; `lib/data/sites.ts`, `app/(site-editor)/site/actions.ts`).

| Function | Gate | Does |
|---|---|---|
| `getSiteEditor()` | `site.manage`, module `site` | `{ config, on, publishedAt, changed, workspace: { name, kind, logoKey }, url, chosen: [{ id, title, onSale }] }`: the draft, or `defaultSiteConfig` from the workspace's name and the newest of what it sells while nothing is saved; `changed` when the draft is not what the address shows; `chosen` is what its Courses section names, one no longer on sale saying so. Writes nothing |
| `getPublishedSite(at)` | public | the page the address or own domain `at` shows: `{ workspace: { id, slug, domain, kind, brand }, config, cards, reviews }`, or null where the workspace is not active, has no module `site`, or has none published. `cards` are the chosen pages still on sale, in the order chosen (`getSiteCards`, `lib/data/store-public.ts`); `reviews` the six newest of four or five stars of them, while that section is on. Kept (02 §6.3) |
| `sitePictureAt(at, id)` | public | the key of a picture the page published at `at` uses, by the file's own id; null for any other file |
| `getSitePreview()` | as `getSiteEditor` | the draft as the page it would be: `{ workspace, config, cards, reviews, onSale }`, read now, for the editor's frame |
| `findSiteListings(q, page)` | `site.manage`, module `site` | what the workspace has on sale, by words of its title, twenty at a time, newest first (`listOnSale`, `lib/data/store-public.ts`): the list the Courses section is chosen from |

| Action | Gate | Input | Does | Errors | Audit |
|---|---|---|---|---|---|
| `saveSiteDraft` | `site.manage`, module `site` | a `SiteConfig` | keeps it as the draft, making the record at the first save | `VALIDATION` for what no page may hold, "Choose the picture again." for a picture that is not a `site-picture` upload of this workspace, "Choose from what you have on sale." for a page that is not its own; `RATE_LIMITED` (`site-save`, person, 60 a minute) | — |
| `publishSite` | the same | `{}` | the draft becomes `published`, `on` is set; with nothing saved, the page a workspace starts from. Expires `store:ws:<id>` | as `saveSiteDraft` checks | `site.published` |
| `takeSiteOffline` | the same | `{}` | `on` goes; the draft and the page last published stay. Expires `store:ws:<id>` | `CONFLICT` "Your site is offline already." | `site.unpublished` |
| `searchSiteListings` | the same | `{ q ≤ 80, page }` | `findSiteListings`, for the window that adds courses | — | — |

A page on a list that is no longer on sale is kept on the draft and not shown: saving another change must not fail for it.

`platformSetModules` calls `expireOwnHost`, writes `workspaces.domain` with the modules in its own transaction (null without `site`, else the host of the workspace's `active` domain) and, when `site` has just been turned on, takes `siteRequestedAt` away and mails the Owner "Your own domain and site are ready" (J2). `platformSetKind` keeps `site` through a change of kind: it is paid for by itself. `changeAddress` calls `expireOwnHost`. An order of a court that names a page on a connected domain is entered under that domain's workspace (`enterOrder`, M21). The site's own actions (`saveSiteDraft`, `publishSite`, `takeSiteOffline`) are Part 3's.

### 8.3 Session, hop and sign-out

M19 §8.2, §8.9 and §8.10, unchanged: the session holds `h` and is refused on another host, carries no permission, and ends with that host alone; passwords are typed on the main site only. What is new is only that the host may be the customer's:

- **Cookies** are `__Host-…` on https, so a page the customer runs at `www.acme.com` cannot set one for `learn.acme.com`: the session and the hop's state since M19, and from here the marketplace's mark (`aak_market`, M21) and a meeting's pass (`lms_meeting`, M03c), all named by one rule (`hostCookie`, `lib/domain/hosts.ts`).
- **The hop.** `/hop/issue` sends on to the workspace as a link names it, so to the domain; `/hop` at the address of a workspace with a domain leads there first (308), so that the state the browser holds and the session it gets are of one host.
- **`/api/beacon`** answers 403 when an `Origin` is sent and is not this very host: `www.acme.com` is same-site with `learn.acme.com`, so the cookie would go along. The student app sends none.

### 8.4 The page and publishing it

The landing page is a page of the app (D40): `/school/<workspace>`, which `proxy.ts` shows for the `/` of a workspace's address or own domain to someone not signed in, as it shows what the workspace sells. It reads `getPublishedSite`: the published page if there is one, else what the workspace sells, else its sign-in. Nothing is made into a file, so there is no render script, no job that publishes and no nightly republish: a price on the page is read where M21's own page reads it.

**Publish site** copies the draft and expires the kept reads of the workspace's public pages (`store:ws:<id>`), so the next visit shows it; **Take site offline** expires them too. Turning the module off, suspending the workspace and a change of what it sells expire the same tag, as they did.

**Templates** (T14): one component with three looks, `components/site-page.tsx` (§7.6), which holds no data of its own. The address and the editor's frame render the same one, so the preview cannot differ from the page. It is a component of the app, used by two routes (03 §6.4), not the `lib/sites/templates/` of December's plan, which was for pages made into files.

### 8.5 Looking at a domain — `worker/jobs/sites.ts` (`sync/checkDomain`, `sync/siteNightly`)

Each look asks the public DNS (`lookupDomain`, §9.2) and sets what it finds against the name the domain must point to (`recordFound`, `recordProblem`, §10.3). A domain whose own DNS gives no answer is told so and looked for again, as for any other fault of its record. A resolver of ours that answers for no name fails the job, which the queue tries again four times in a quarter of an hour: no domain is given up for trouble of our own.

**One look at a time.** A look reads the DNS and may wait for the domain to answer, and meanwhile its Owner may remove the domain or press **Check now**. So:

- While a domain is being connected it waits for one look, named by its moment (`lookAt`). The job carries that moment (`{ domainId, at }`, job id `dom-<id>-<at>`); a look that finds the domain waiting for another moment was overtaken, by **Check now** or by the look after it, and does nothing. One chain of looks runs for a domain, however often a look is asked for.
- Every write of a look names how the domain stood when the look read it (its `status` and `lookAt`), and one that finds it changed or gone stops there: nothing is connected that was removed meanwhile.
- The next look is queued first and named on the domain second, for a moment that is never now: a job that stops between the two is tried again as the look the domain still waits for, and the look queued for nothing finds itself overtaken.
- Connecting and disconnecting each write the domain's record, `workspaces.domain` and the activity log in one transaction (§5.1).
- **What a change owes** (the kept reads' tags, the next look after a disconnection, the word to the Owner) is named on the domain in the change's own write (`owed`) and done after it, or by the next job to find it there when that one stopped first. Each part can be done twice.

1. **`waiting`, the record not right:** the reason is kept for the section; the next look comes in 10 minutes during the first hour of waiting, then hourly (`nextLookMs`); 72 hours after `waitingSince` the domain is `failed` and its Owner e-mailed; where no record was found at all, the reason then says so in the days it took ("We found no record for … in 3 days.").
2. **The record right:** `issuing`, with `seenAt`. From here `/api/address/known` says yes. The look opens the domain's own health page once (`domainAnswers`), which makes our server fetch the certificate. If it answers: `active`, `workspaces.domain` set (only where the workspace still has the module), the tags `site-host:<host>` and `store:ws:<id>` expired, `site.domain_connected` written, the Owner e-mailed. If not: the next look in 2 minutes, and `failed` 24 hours after `seenAt`. A name another workspace has connected meanwhile is `failed` too.
3. **`active`, each night** (`siteNightly`, `20 4 * * *` IST, for every workspace with the module): the record alone is looked at, never whether the domain answers, so that a fault of our own server gives nobody's domain up. `nextDomainState` (§10.4) decides: the first night without the record the Owner is e-mailed; after three nights running the domain is disconnected (`waiting` anew, `workspaces.domain` cleared, the tags expired, `site.domain_disconnected`, the Owner e-mailed), and looked for hourly for three more days. A night is counted once (`nightOn`), though its job be run again. A good night also puts right a workspace with the module whose links do not name its connected domain, as the module turned on in the very instant a domain was connected could leave it. Only the night's look counts: one that somebody asked for (**Check now**) says at once that the record is back, or keeps the reason, and brings no disconnection nearer.
4. The same nightly job tells the Owner 14 days and 1 day before `sitePaidUntil` (`addonReminder`): before it looks at anything, so that a look that fails costs nobody that word.
5. The nightly job also takes up a chain of looks that ended without an answer: a domain that is being connected and whose `lookAt` is more than an hour past gets a new look.

Every note is the one template `siteEmail`, once a day at most for each kind (`mail-site-<kind>-<wsId>-<day>`). The entries `site.domain_connected` and `site.domain_disconnected` stand under whoever added the domain.

### 8.6 Mail from the workspace's domain (SIT-06)

1. **Set up** asks the mail service for an identity for the domain of `learn.acme.com`'s parent as the Owner types it ("acme.com"), and shows its three DKIM records and the SPF and DMARC lines to add.
2. `checkDomain` asks for its state with the domain's own (§8.5); `active` after the service says so.
3. While active, what students get comes from `"Acme Academy" <courses@acme.com>`, with replies to the brand's contact (M20). Codes too. The workspace's own sender record (M26 LCH-09) takes the bounces.
4. If it fails three nights running, mail comes from our address again and the Owner is told.

`lib/integrations/mail.ts` gains `createMailDomain`, `mailDomainStatus`, `removeMailDomain`. With Amazon SES these are identity calls of its API, not SMTP: which service and which calls are settled in T1 with M26's choice (§19 Q13).

### 8.6a Under its own name (SIT-06; T9)

With the module a workspace shows under its own name alone: `ownName` on what a page or an e-mail knows of it (`School`, `lib/auth/host.ts` and `lib/domain/email-templates.ts`).

- **Pages.** No "Powered by Aaksharkul" at the foot of its sign-in pages or beside its name (`components/lockup.tsx`, `AuthScreen`); its public page says "Welcome to"; a link to it, shared, says "Sign in to <name>". The page a meeting's link opens names the workspace whose address or domain it is opened at.
- **E-mails.** What a workspace sends to those who learn there is under its name, with its logo, its contact and its own sign-off: sign-in codes, invitations, tests given and their reminders, announcements, records moved, an e-mail address changed. The e-mails that otherwise speak in our own voice are the workspace's too with the module, and only with it (`voiceOf`): a guest's code and a test's invitation, a meeting's invitation and its cancellation, the course plan, a certificate's and a gift's e-mail.
- **Files a student keeps.** A scorecard and a certificate, of a test or of a course, are the workspace's own (`Issuer`, `worker/pdf.ts`): its logo and its name at the top, its name alone while it has set no logo or one a PDF cannot hold (a PDF holds a JPEG or a PNG, which is what the app cuts a logo to); "Made on <day> from the marks on record then." at a scorecard's foot; a certificate's one signature, its teacher's, at the left, and the code at the right with its link at the workspace's own domain, or its address while none is connected; the file's author is the workspace. The page that checks a code says "Issued by <the workspace>" (`issuedBy`, `getCertificate`), wherever it is opened. A certificate made before the add-on keeps its printed link, which goes on opening at our address. Without the module both files and the page are ours, as they were.
- **One workspace's check.** At a workspace's address or own domain, with the module or without, `/v/<code>` finds that workspace's certificates alone: nothing on a workspace's pages speaks for another, or for us. At the main site every code is found.
- **Words that never needed our name.** The Meetings screens speak of "people from <the workspace>", which is whom a meeting may invite besides guests, for every workspace; a project's words about the GitHub App do not name it, as GitHub's own page does.
- **Ours by law or by design, with the module too:** the seller where a learner pays, the receipt, the tax invoice and a refund's note; the legal pages; the page that reports a page; what the platform writes to a workspace's Owner and staff, who work on the main site.
- **Ours until a task of its own:** the address mail is sent from, and with it a calendar file's maker line and identifiers, until mail comes from the workspace's own domain (§8.6).

### 8.7 Shared and found (SIT-05; Part 1, T2 to T4)

For every workspace, with or without the add-on. Nothing here reads a cookie. Each page's tags come from the reads the page itself is drawn from (`lib/data/store-public.ts`), and every address in a tag is built with `workspaceUrl` or from `APP_URL`, never from the request.

**Tags** (`generateMetadata` of the two pages at an address, put together by `shareTags`, §10.8; the marketplace's are the same for every search and page, so they are written once):

| Page | Title | Description | Canonical | Picture |
|---|---|---|---|---|
| A page that sells, `/c/<slug>` | `<its title> · <workspace>` | its summary (160 characters at most, M21); without one, "A course by <workspace>. Rs 499." ("A test", "A test series"; "Free.") | itself | its cover (`/api/covers/<id>`); without one the workspace's logo; without either none |
| A workspace's page, `/` and `/?page=N` | `<workspace>` | "<n> courses and tests on sale at <workspace>. Prices include GST." | itself, with its page number from 2 on | its logo, or none |
| The marketplace, `/explore` | "Explore courses" | as before | none: its tags are in the page as the build keeps it, and a build knows no address | none |

Each has `og:type` `website`, `og:url` (the canonical, where there is one), `og:site_name` (the workspace; the product on the marketplace), `og:title` and `og:description`, and a Twitter card: `summary_large_image` with a cover, `summary` without. The two pages at an address are put together for each visit, so their tags are too: Next waits for them before it answers a reader that runs no script (its `htmlLimitedBots`, WhatsApp's and Facebook's among them: `node_modules/next/dist/shared/lib/router/utils/html-bots.js`), and they are in the `<head>` such a reader gets. A reader Next does not know gets them further down the page. So what these two pages send differs by who reads, and a CDN put in front of them must not keep one copy for both (02 §6.5).

**`robots.txt`** (`app/robots.ts`, by the host). Everything is refused on a host that is no address of ours, on an address that sells nothing, and everywhere while selling is not open (`getStoreState`). Else it allows, on the main site, `/explore` and `/legal/`; on an address `/`, the same with whatever a link added after `?`, and `/c/`, but never `/c/*/buy`. On both it allows `/sitemap.xml` itself, which a search engine reads only where it may, and what a page is drawn with (`/_next/`, `/api/covers/`, the address's logo, the tab's icons and, at an address, the building they lead to), and it names the host's own `sitemap.xml`.

**`sitemap.xml`** (`app/sitemap.ts`, by the host). On the main site: `/explore` and the legal pages. On an address: its page and every page on sale, the newest 1,000 (`getSitemap`, a kept read under the workspace's store tag), each with the day it last changed. Empty wherever `robots.txt` refuses everything.

**The share picture** is the cover as the browser cut it: 1600 × 640, a JPEG at quality 0.82 (`components/file-upload.tsx`). Meta asks for a picture under 600 KB, at least 300 px wide and no wider than 4:1 (its page on link previews, read from a copy on 31 Dec 2026).

## 9. Integrations

### 9.1 `lib/integrations/domains.ts` — custom hostnames (Cloudflare for SaaS)

> Not built (D40): a domain comes straight to our own server, which fetches its certificate (§8.1, §8.5). What follows is December's design, kept as the record of the way not taken.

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

`lookupDomain(host, ours)` → `{ cname, addresses, main, silent }` over `node:dns/promises`: the name it points to (lower case, without its last dot), how many addresses it has of either kind (A and AAAA), and whether it is a domain's main name (it answers for the domain's own record of authority; a name with a CNAME never is, so that is not asked). `ENOTFOUND` and `ENODATA` are answers. Where a question about the name it points to or its addresses got none (the name's servers fail, refuse, or are silent in time), the same resolver is asked for `ours`, a name of our own: an answer there, "no such name" included, means the domain's own DNS is at fault (`silent: true`); none means ours is, and throws `AppError('INTEGRATION', …)`. A name it points to is the whole answer, whatever is said of that name's addresses. `domainAnswers(address)`: whether our own health page answers at that name over a connection its certificate secures; "not yet" is an answer. An adapter so tests mock it; no package.

### 9.3 `lib/integrations/storage.ts` (extended)

`putSiteObject(key, body: Buffer, contentType, cacheControl)` and `deleteSiteObjects(keys)` against `S3_SITES_BUCKET` with the same client (`storage.ts:14-25`); the access key needs write on both buckets. Same error wording as today.

### 9.4 The edge: `edge/sites-worker.ts` and `edge/wrangler.jsonc`

> Not built (D40): a landing page is a page of the app. What follows is December's design.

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

### 10.1 `classifyHost(host, mainHost, siteDomain)` — `lib/domain/hosts.ts`

M19 §10.4, with one more answer: a name that is neither the main site nor under the site domain is `own`. The site domain itself, a name two levels under it, an IP address and a machine's bare name stay nothing.

| Host, with main site `aaksharkul.com` and site domain `aaksharkul.com` | Answer |
|---|---|
| `learn.school.example` | own |
| `notaaksharkul.com` | own |
| `a.b.aaksharkul.com` | null |
| `127.0.0.1`, `localhost` | null |

### 10.2 The address

M19 §10.1 (reserved words) and M20 §4.8 (changing it). `connect` is reserved: the name a domain points to is `<token>.connect.<SITE_DOMAIN>`, two levels under the site domain, where no workspace's address can be.

### 10.3 `checkOwnDomain`, `recordFound`, `recordProblem` — `lib/domain/sites.ts`

`checkOwnDomain(raw, mainHost, siteDomain)` answers the host, or why what was typed cannot be one. Whether a name is a domain's main name is for the look: no list of public suffixes is kept.

| Typed | Result |
|---|---|
| `Learn.Acme.COM.` | `learn.acme.com` |
| `https://learn.acme.com/courses?x=1` | `learn.acme.com` |
| `शिक्षा.भारत` | its `xn--…` form |
| `acme.com` | `acme.com` (the look refuses a main name) |
| `x.aaksharkul.in`, `aaksharkul.com`, `blog.aaksharkul.com` | "This address belongs to Aaksharkul. Use your own domain." |
| `localhost`, `192.168.1.4`, `learn_acme.com`, nothing | "Enter a domain like learn.yourschool.com." |

`recordFound(lookup, expected)`, then `recordProblem` in the Owner's words (J4):

| The DNS says | Found |
|---|---|
| a CNAME to the expected name | right |
| a CNAME to another name | elsewhere, with that name |
| no CNAME, and it is a domain's main name | main |
| no CNAME, and its DNS gave no answer (`silent`) | silent: "The DNS of … gives no answer. Ask whoever keeps your domain’s records to look at it." |
| no CNAME, but addresses | hidden (an A record, or a record its provider hides) |
| nothing | none |

`nextLookMs(waited)`: 10 minutes while under an hour, an hour until 72 hours, then none.

### 10.4 `nextDomainState(failures, passed)`

| Failed nights before | Tonight | After |
|---|---|---|
| 0 | passed | `active`, 0 |
| 0 | failed | `active`, 1 (mail the Owner) |
| 1 | failed | `active`, 2 |
| 2 | failed | `waiting`, 0 (disconnect) |
| 2 | passed | `active`, 0 |

`addonReminder(today, paidUntil)`, both IST days: 14 or 1 when that many days are left, else none. 1 Mar and 15 Mar → 14; 14 Mar → 1; 2 Mar, 15 Mar and 16 Mar → none.

### 10.5 Readable text on a colour

`textOn`, M20 §10.7. `#FF812E` → ink (6.69:1, white only 2.49:1); `#0F766E` → white (5.47:1).

### 10.6 `defaultSiteConfig` and `sitePageProps`

`defaultSiteConfig(workspace, listingIds)`: as J5 step 2, from the workspace's name and its pages on sale, newest first: Welcome on (the name as headline; "Courses by <name>" and the button "See courses" where it sells, "Welcome to <name>" and "Sign in" where it does not); Courses on with the newest 24 where it sells, off where it does not; the other five off under headings it can keep. `siteWords(config, workspace)`: the title and description of a shared link: the page's own (`seo`), else the workspace's name and its Welcome line cut to 160 characters at the end of a word. `sitePicture(config)`: the picture of a shared link, the one chosen for it before the Welcome picture, else none (the caller shows the logo). `sitePictures(config)`: every picture a page uses, each once: what its address may show of the bucket. Vectors (`lib/domain/sites.test.ts`): a workspace that sells three things; one that sells nothing; thirty things on sale and a name of 120 characters; a Welcome line of 33 five-letter words (197 characters) gives 26 of them (155); 160 characters stand whole; a word of 170 is cut at 160; and what a page may not hold (a section twice, a colour in small letters, 25 listings, a person without a name, a number without `+91`).

### 10.7 `addonTotal(price)` — `lib/domain/money.ts`

The add-on's price does not hold the GST: the tax is added to it, in whole paise, a half going up (GST at 18 %, `GST_BPS`). 299,900 → 53,982 GST → **353,882** (Rs 3,538.82); 199,900 → 35,982 → 235,882; 50 → 9 → 59; 25 → 4.5, so 5 → 30; 1 → 0.18, so 0 → 1.

## 11. Security, privacy and abuse

As built in Parts 1 and 2. The rows of the landing page are Part 3's, and say so.

| Threat | Answer |
|---|---|
| A workspace's own domain (it controls the DNS) captures hop tokens by pointing the name at its own server | Tokens are issued only to members of that workspace, or to someone opening a page it has on sale (M21 J3), are host-bound, live 60 s, work once and need the browser's state cookie. A captured session is confined to that workspace by tenancy and by `h`; `/profile`, `/learning`, the switcher, `/platform` and every `acrossWorkspaces` page are main-site only; superadmin powers never exist on a workspace's address or domain |
| The Owner points a connected name at a server of their own | Comes with an own domain: the links we send name it. The night's look finds the record gone, tells the Owner, and disconnects after three nights. A look takes any healthy answer over a valid certificate for our own site, which an Owner could imitate for their own name alone; it would turn that workspace's own links and nobody else's (accepted, review of 1 Jan 2027) |
| Open redirect through `/hop/issue` or `next` | The host is built from the workspace's stored address or connected domain, never from the request; `next` passes `NextPath` |
| Login CSRF (planting the attacker's session in a victim's browser) | The `state` cookie set on the victim's own host must match the token |
| Token replay or leak through logs and Referer | `hop-used:<jti>` with `NX`; 60 s TTL; the finish route redirects at once; the referrer policy strips the path |
| Cookie tossing from the customer's other sub-domains | `__Host-` names on https for every cookie a workspace's host sets (the session, the hop's state, the marketplace's mark, a meeting's pass; `hostCookie`); `h` checked on every request |
| CSRF from a same-site sibling (`www.acme.com` → `learn.acme.com`) | Server Actions compare `Origin` with the host (Next); `/api/beacon` does the same; webhooks keep their signatures; `serverActions.allowedOrigins` stays empty, never a wildcard |
| A record left behind after a customer leaves | The record points to a name made for one request (`<token>.connect.<SITE_DOMAIN>`), which no other workspace is ever given, and which goes with the removed domain; a connected domain is looked at each night and disconnected after three without its record |
| Certificates fetched for names that are nobody's | `/api/address/known` says yes for an own domain only once its record was seen right, and answers the server on its own machine alone; one domain a workspace; `domain-check` rate limit |
| Made-up names opened at port 443, one after another | Each is refused without a certificate. It costs one question to the app on the same machine and one read of the database, every time (Caddy keeps no answer), as a made-up address has since M19; once other names are let in (T5), any name does. Nothing limits their number |
| A look that ends after its domain was removed, or beside another look | Every write of a look names the state it read; one look at a time (§8.5) |
| The workspace's public route opened by its own name on another host | `proxy.ts` never passes `/school/…` as a file (§8.1) |
| Storage asked from a page of any origin | The bucket's rule lets a page of any origin ask, as an own domain is any name: what lets a request in is the signature made for it, good for minutes (03 §5.4) |
| https kept for a year on names under a customer's domain | T5: on a workspace's own domain the server sends `Strict-Transport-Security` without `includeSubDomains`; our own names keep it |
| Phishing or a brand impersonated | Own domains are paid and turned on by a person (D5); for free addresses the reserved words and **Report this page** (M19 §10.1, M21 J13); the superadmin suspends the workspace, which closes its address and its domain at once (the workspace is read live) |
| An order of a court or the government that names a page on an own domain | Entered under that domain's workspace while it is connected (`enterOrder`) |
| Customer code on our domain (Part 3) | None allowed (Out). Template fields are text, escaped by React; links are only `mailto:`, `tel:`, `wa.me` and our own paths, built by us |
| Malicious pictures; location data in photos (Part 3) | As a cover is: JPEG, PNG or WebP only, never SVG (03 §5.4), cut in the browser, kept in the private bucket |
| Personal data on public pages (Part 3) | Only what the workspace typed into the editor and M21's public review names. Teacher entries are typed, not pulled from memberships. No tracking script on any site (children, `payments-tax-and-law-india.md` §6) |
| A suspended workspace's pages | Hidden at once: every page is the app's and reads the workspace live |

Rate limits (03 §5.3): `domain-check` (workspace, 1 a minute), `site-request` (workspace, 1 a day). Audit (03 §5.5, "Own domain"): `site.requested`, `site.addon_paid`, `site.domain_added`, `site.domain_removed`, `site.domain_connected` and `site.domain_disconnected` (written by the worker under whoever added the domain); Part 3 adds `site.published` and `site.unpublished`. No secret is new in the app; the token of T5 lives on the main server, for its web server alone.

## 12. Performance and cost

**Request budget.** A request on an own domain adds one kept read, `ownHost` (a memory hit after the first request of each process, 02 §6.3). Nothing changes on the main site or on addresses. The landing page (Part 3) is a page of the app with the kept reads of M21's page. Load target unchanged: 300 requests a second, p95 < 800 ms (02 §15.2), measured again in T15 with half the requests on a landing page.

**Worker work.** A domain that is being connected has one look at a time: every 10 minutes in its first hour, then hourly, for three days at most. A connected one is looked at once a night. Each look is two to five questions to the DNS and, once the record is right, one request to the domain itself. Nothing of it runs in a request (03 §2.3 S7).

**Cost.** Nothing new (D40): certificates are free (Let's Encrypt, fetched by our own server); there is no Worker, no second bucket and no charge for a hostname; a site's pictures are a few MB in the bucket there is. Let's Encrypt gives one registered domain 50 new certificates a week: every customer's domain has its own 50, and the addresses under ours get one certificate for all of them (T5).

## 13. Migration and rollout

- **Existing data:** no workspace has the `site` module, so nothing changes for anyone until the superadmin turns it on.
- **Cookies:** the session's name is unchanged. The marketplace's mark and a meeting's pass became `__Host-` cookies on https with the fixes after Part 2's review: a mark kept in a browser before that deploy is forgotten (a sale there within the window then counts as the workspace's own), and a pass is asked for again (a passcode, once).
- **Order of release:** Part 1, live since 31 Dec 2026 → Part 2's screens and server side, live since 1 Jan 2027 with the module off everywhere → other names let in on the main server, and the bucket's rule, both since the evening of 1 Jan 2027 → one certificate for all addresses (T5's second step) → an own domain on a name the owner controls → the first customer. Part 3 is built beside these, on the owner's word of 1 Jan 2027, and goes live by itself.
- **Switching back:** turn the module off for a workspace: its domain leads to its address, which serves by itself. Platform-wide: take the rules for other names out of the server's Caddy file and reload it; the main site and the addresses never depended on them.

## 14. Tasks

Three parts (D40), each live by itself. Within a part the order is a dependency order.

**Part 1 · Shared and found** (SIT-05; every workspace; no new screen)

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T1 | The documents: D40, this file read against today's code, the architecture's lines on sites | `docs/01-PRODUCT.md`, this file, `docs/02-ARCHITECTURE.md` §1, §2, §12.4, §17, `docs/05-CASES.md`, `docs/00-START-HERE.md` | the documents agree with each other and with the plan | `M25(docs): the add-on comes straight from our own server, in three parts` |
| T2 | The tags of a shared link | `lib/domain/sites.ts` and its test, M21's course page, workspace page and marketplace (`generateMetadata`) | §10.8's vectors pass; §8.7's tags are on each page | `M25(share): a shared link shows its title, description and picture` |
| T3 | `robots.txt` and `sitemap.xml` | `app/robots.ts`, `app/sitemap.ts`, `lib/data/store-public.ts` (`getSitemap`), `tests/integration/store-public.test.ts`, `tests/integration/isolation.test.ts` | §8.7's answers for each kind of host, and with selling closed | `M25(seo): robots and a sitemap for each host` |
| T4 | The part in a browser, as a reader that runs no script | `tests/e2e/store.spec.ts`, `docs/PROGRESS.md` | §15's Part 1 green; real covers measured against the 600 KB | `M25(e2e): a shared link, read as a chat app reads it` |

**Part 2 · A workspace's own domain** (SIT-01, SIT-02, SIT-03, and SIT-06 without the mail)

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T5 | On the server: one certificate for every address; other names let in when the app says yes | `infra/caddy.json`, `infra/bootstrap.sh`, `infra/caddy.service.d/`, `infra/README.md` | a new address opens without a certificate of its own; a name the app does not know gets none | `M25(infra): one certificate for every address, and room for own domains` |
| T6 | Data and rules | `lib/models/site-domain.ts`, `lib/models/workspace.ts`, `lib/schemas/{sites,workspace}.ts`, `lib/domain/{sites,hosts,workspace}.ts` and tests, `lib/integrations/dns.ts`, `scripts/sync-indexes.ts`, 02 §7.2 | §10's vectors pass; the indexes are made | `M25(models): a workspace's own domain and the add-on's dates` |
| T7 | The domain opens the workspace | `proxy.ts`, `lib/auth/{host,address}.ts`, `lib/data/sites.ts`, `lib/cache-tags.ts`, `app/api/address/known`, `app/(auth)/hop/**`, `app/api/beacon`, 02 §6.3, §8.5 | a request on an own domain finds its workspace; a cookie of the address fails there; the address leads to the domain; every link to a student follows | `M25(tenancy): a workspace opens on its own domain` |
| T8 | Jobs: a new domain checked, each one checked nightly, a reminder before the add-on ends | `worker/jobs/sites.ts`, `lib/schemas/jobs.ts`, `lib/queue.ts`, `worker/index.ts` | §15's cases | `M25(worker): check domains, and remind before the add-on ends` |
| T9 | Our name off its pages and e-mails; the seller's line stays | `components/lockup.tsx` and its callers, `lib/domain/email-templates.ts` | AC-M25-05 | `M25(brand): our name goes with the add-on` |
| T10 | Mock-ups for the owner, then the screens as drawn: the line in Your brand, Settings "Own domain", "Get your own domain", "Add your domain", the console's add-on step and filter, the price | `app/(app)/settings/**`, `app/(platform)/platform/**`, M21's platform settings | J1 to J4 work in the browser | `M25(settings): a workspace asks for its own domain and connects it` |
| T11 | Tests, and one real domain on the live server | `tests/integration/sites.test.ts`, `tests/integration/isolation.test.ts`, `tests/e2e/sites.spec.ts`, `tests/e2e/ux.spec.ts`, `playwright.config.ts`, `scripts/seed.ts` | §15 green; AC-M25-07 (after T5) | `M25(e2e): an own domain in a browser, from asking to connected` |

**Part 3 · The landing page** (SIT-04)

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T12 | Data: a draft and what is published, the page's settings, pictures | `lib/models/site.ts`, `lib/schemas/{sites,uploads}.ts`, `lib/domain/sites.ts` | §10.6's vectors pass | `M25(models): a site's draft and what is published` |
| T13 | Server: save a draft, publish, take offline; the address shows the page | `lib/data/sites.ts`, `app/(site-editor)/site/actions.ts`, M21's workspace page and `proxy.ts` | a published site is what a visitor gets, and what it sells when there is none | `M25(sites): publish a landing page at the address` |
| T14 | Mock-ups for the owner of the three templates (laptop, tablet, phone) and of the editor; then both as drawn | `components/site-page.tsx`, `components/site-editor.tsx`, `app/(site-editor)/**`, the workspace's public page and its layout, `next.config.ts`, 03 §6.4 | J5 works; the preview is the page | `M25(editor): three templates, a live preview and Publish site` |
| T15 | Tests, the UX checks, the load | `tests/e2e/{sites,ux}.spec.ts`, `tests/load/store.js` | §15 green; AC-M25-18 | `M25(tests): the editor, the published page and their load` |

**T5.** In two steps. *Other names let in* is the file alone (`infra/caddy.json`, written and tried on a laptop copy on 1 Jan 2027, and on the main server since that evening with the owner's yes): the main site's name beside `www.` in the first certificate rule, so that it is never asked of the app; a last rule that asks first for any other name; a last route on port 443 and a last page route for any other name, after our own, which stay as they were. *One certificate for every address* needs Caddy's DNS module and the owner's token. The change is put in place as `infra/README.md` says for `caddy.json`: checked on the server with `caddy validate`, the old file kept beside it, then a reload. Adding the DNS module replaces Caddy's program, which needs a restart of about a second: at a quiet hour, with the owner's yes. The token is the owner's to allow, and is never printed. Three things go with it, found by the review of Part 2: on a workspace's own domain the server sends `Strict-Transport-Security` without `includeSubDomains` (§11); the bucket's rule for pages of any origin (`scripts/s3-setup.ts`, 03 §5.4) is applied on the server with its own settings, never from a laptop, with the owner's yes; and `/api/address/known` is asked there by the machine's number, as the file has it, since it answers nobody who asks by a name (§8.1).

**T7.** `ownHost` is the only new server-side cached read; its row goes into 02 §6.3: `cacheLife('facts')`, tag `site-host:<host>`, expired when a domain is connected, disconnected or removed, and when its workspace is suspended, restored or loses the module. `workspaceUrl` gains the connected domain, so its callers follow.

**T14.** Templates use semantic HTML (one `h1`, `alt` from the course title or "<name> logo"), and are shown to the owner at 1440, 834 and 390 px before they are built.

## 15. Tests

**Part 2, its server side (T6 to T9).** Unit: §10.1 to §10.4 and §10.7; `lib/integrations/dns.test.ts` with the resolver mocked; a workspace's e-mails without our name. Integration (`sites.test.ts`, the DNS mocked): what may be typed, one domain a workspace, a domain connected elsewhere; each kind of wrong record in its words and the next look; the record right, the certificate let through, connected, its Owner told; given up after 72 hours, and after 24 without a certificate; two workspaces waiting for one name; the domain as the address by another name (host, pages, links); a session of one host refused on the other; the hop to the domain, and from the address; the beacon from a sister site; the module off and on again; removing; three nights without the record; the reminders; asking for the add-on.

**Part 2, its screens (T10, T11).** Integration (`sites.test.ts`, 24 cases with those above): the price named by the platform and read by a workspace that asks, with what is no price refused at its box; the console's lists of who asked and of whose add-on ends or is over; turning the add-on on answers the request, and a workspace that has it cannot ask; the paid day's note in the activity log; a look somebody asks for never counting as a failed night; a domain given up says whether its record was found. End to end (`tests/e2e/sites.spec.ts`, on the seed's three workspaces of one owner; a name under `.example` opens this computer, `playwright.config.ts`): J1 and J2 from the price to the add-on turned on; J4 with what is no domain said at the box, the record and its Copy buttons, and the question before a domain is removed; a connected domain's sign-in without our name, the address leading to it, a student signing in there with a code, and someone signed in on the main site arriving by the hop, also from the address; the section for a domain that waits and for one that is connected. `tests/e2e/ux.spec.ts` walks two more people: the Owner of a workspace whose domain waits (Settings, the section, its windows and its question, at 1366×768 and 360×800), and a student at a workspace's own domain, whose pages may not say our name (AC-M25-05). The looks themselves run with the DNS stood in for, in the integration tests: in the browser a look asks the computer's resolver for a name under `.example`, and nothing waits for its answer.

**Part 3 (T12 to T15).** Unit (`lib/domain/sites.test.ts`): §10.6's vectors. Integration (`sites.test.ts`, "the landing page"): the editor opens on the page a workspace starts from and writes nothing by opening; a draft nobody else sees; what is not the workspace's own refused (a picture, a page on sale, a page left open in another workspace); Publish site with nothing typed, at the address and at the connected domain; a changed order only after the next Publish; reviews of four and five stars; Take site offline; no page without the add-on or under suspension, whose kept read is told at once; a draft's picture for its builder, a published page's for anyone at its address alone. End to end (`tests/e2e/sites.spec.ts`): J5 from Settings to a published page a visitor opens at the domain, with a picture sent from the browser, another template, a question added in its window, Undo, a section moved, and the site taken offline again. `tests/e2e/ux.spec.ts` walks the Settings section and the editor at both sizes; the editor's boxes are its own exception to UX-01 (UX-06). Load (`tests/load/store.js` with `-e SITES=1`, on the load seed, every second workspace of which has a landing page): half of all requests ask for one (AC-M25-18).

**Part 1 (T2 to T4).** Unit: §10.8's vectors. Integration (`store-public.test.ts`): `getSitemap` answers an address's pages on sale, newest first, with nothing of a draft or of another workspace, and null where nothing is sold; `robots.txt` and `sitemap.xml` asked at the main site, at an address that sells, at one that does not, at one nobody has and at a host that is none of ours, with selling closed and open. End to end (`store.spec.ts`), read with a chat app's user agent and no script: a page that sells has its canonical address, `og:title`, `og:description` and `og:image` in the `<head>`, and the picture's address leads to a picture; `/robots.txt` on the main site, on an address that sells, on one that does not and on a host nobody has; `/sitemap.xml` on an address names its pages on sale.

**Unit** (`lib/domain/sites.test.ts`, `edge/sites-worker.test.ts`, adapters): every vector of §10; the Worker serves a stored page, answers 304 when `If-None-Match` matches, passes `/`-with-no-page and `/home` to `fetch`, never serves `POST /`; `domains.ts` maps each listed status; `dns.ts` turns `ENODATA` into an empty answer.

**Integration** (`tests/integration/sites.test.ts`, MongoDB and Redis, adapters mocked):

- Two workspaces A and B, both with the module: every function of `lib/data/sites.ts` called as A's Owner returns nothing of B (isolation suite, 02 §7.7); `ownHost` for B's domain never returns A.
- The address of a workspace with an active domain leads to the same path there (AC-M25-04); with the domain failed, removed or the module off, it serves again.
- `addDomain`: under `SITE_DOMAIN` → VALIDATION; taken active → CONFLICT; another workspace's `waiting` claim older than 24 h is taken over with a new token; without `CF_*` → "Own domains are not set up yet."
- `checkDomain`, the DNS mocked: no record, a record elsewhere, a hidden one, a main name and a DNS that gives no answer → each its reason, still `waiting`, one next look; the record right → `issuing`; the domain answering → `active`, `workspaces.domain` set, the Owner told; three failed nights → `waiting` and one look an hour later, a night's job run twice counting once. One chain of looks however often **Check now** is pressed; a look that ends after its domain was removed, or after a look was asked for meanwhile, connects nothing; a resolver of ours that is silent fails the look as it is, and the night's job takes the chain up; a connection and a disconnection whose job stopped half way are finished by the next job.
- Hop to an own domain: as M19 §15.2, with the domain as the host; a domain that is not `active` is refused.
- Session: a cookie of the free address sent to the own domain, and the other way round → no viewer.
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
- **AC-M25-03** With the module off, the own domain leads to the free address, which works as before.
- **AC-M25-04** With the domain active, the free address leads to the same page on it: the start of a hop answers 308 (`curl -sI` shows `Location`), and what the workspace sells, a page that sells, the checkout and the sign-in send the browser on from inside the page, at once and to the same path (a page that arrives in parts cannot change its status once it has begun; the owner's yes, 1 Jan 2027, M25 Q2). With the domain given up or removed, or the module off, the address serves by itself again.
- **AC-M25-05** With the add-on on, "Aaksharkul" is on no page, e-mail or file a student gets, except as the seller where they pay and on the invoice; with it off, "Powered by Aaksharkul" is back.
- **AC-M25-06** `addDomain` refuses `x.<SITE_DOMAIN>` and a domain connected elsewhere; the one record, right in the mocked DNS, takes the domain to `issuing` and, once the name answers as our site, to `active`.
- **AC-M25-07** On the live server, once it lets other names in (T5), a real name under a domain the owner controls shows a valid certificate in a browser within 15 minutes of adding the one record.
- **AC-M25-08** The e2e J7 test passes: a student signs in with a code on an own domain, and someone signed in on the main site arrives there with none.
- **AC-M25-09** A replayed, expired, wrong-host or wrong-state hop token sets no cookie (integration test names).
- **AC-M25-10** `/hop/issue` never answers with a host that is not in our tables, and `next=//evil.example` ends at `/home`.
- **AC-M25-11** Signing out on the own domain ends that session and no other; **Sign out everywhere** ends all.
- **AC-M25-12** A cookie copied from one address to another by `curl` gives no viewer.
- **AC-M25-13** A Server Action from another origin is rejected, and `/api/beacon` answers 403 to a foreign `Origin`.
- **AC-M25-14** Publishing with defaults (zero typed entries) shows the landing page at the workspace's address and at its connected domain to someone not signed in; nothing a workspace typed is markup or script on it.
- **AC-M25-15** A price on the published page is the one M21's own page reads, from the same kept read: a change through M21's listing action expires both at once.
- **AC-M25-16** Taking the site offline, turning the module off and suspending the workspace each take the published page away at the next visit; removing the domain leaves it at the address.
- **AC-M25-17** Every public page has a title, a description, a canonical link to its own address and `og:title`, `og:description` and, where it has a cover or a logo, `og:image`, in the `<head>` a reader without script gets; `robots.txt` and `sitemap.xml` answer on every host as §8.7 says.
- **AC-M25-18** The k6 variant with workspace hosts passes 300 requests a second at p95 < 800 ms.
- **AC-M25-19** No secret is new in the app (D40): the token of T5 is on the main server alone, for its web server, and `npm run check:bundle` stays clean.
- **AC-M25-20** **UX rules on M25's screens:** `tests/e2e/ux.spec.ts` passes for the line in Your brand, the Settings section, the modals "Get your own domain" and "Add your domain", the question before a domain is removed, the console's step "Own domain add-on" and the price's modal (Part 2), and the site editor (Part 3), at 1366×768 and 360×800: no standing field outside the editor (UX-01), no modal that scrolls (UX-05), the main button on the first screen (UX-21), Esc and focus return (UX-08), targets ≥ 24×24 on the phone (UX-30); no pill or chip is a control anywhere in them (UX-16).

## 17. Validation checklist

1. [ ] As an Owner without the add-on, Settings → Your brand shows "Own domain · Not included" under the address; "Get your own domain" shows the price you set (or "Ask us for the price") and sends a request; the superadmin receives it by e-mail and sees the workspace under "Asked for an own domain".
2. [ ] As the superadmin, set the price in Selling settings → Own domain; in the workspace's window press **Change add-on**, set "Paid until" with a note, then turn on Own site under What it has; the Owner gets the e-mail, and Settings has the section "Own domain".
3. [ ] Connect a domain you control (step 5) and open the free address: it leads to the domain. Remove the domain: the address serves again.
4. [ ] With mail from the domain set up, ask for a code as a student: it comes from your domain.
5. [ ] On the live site, once its server lets other names in (T5), add a real name under a domain you control; put in the one record shown, with its Copy buttons; see "Waiting for its record", then "Getting its certificate", then "Connected"; open it and check the padlock; the sign-in page there does not say "Powered by Aaksharkul".
6. [ ] Open the site editor, change nothing, press **Publish site**; open the address on a phone and a laptop; read every word on the page; check the footer names the seller and links the terms.
7. [ ] Pick each template, change both colours to a dark and a light one; text stays readable; the preview matches the published page.
8. [ ] Change a course's price; within a minute the site shows it; "View course" then "Buy" shows the same price at checkout on the main site.
9. [ ] In a fresh browser, open the workspace's `/home`: you are sent to the main sign-in that names the workspace; after signing in you are back on the workspace's address, inside it.
10. [ ] Signed in on the main site, open the own domain's `/home`: no second sign-in. As an account that is not a member, see "You have no courses at … yet".
11. [ ] Sign out on the own domain: the main site is still signed in. **Sign out everywhere** ends all of them.
12. [ ] Take the site offline, then remove the domain, then (as superadmin) suspend the workspace: each time the address stops showing the page within a minute, with the words of §7.7.
13. [ ] Share the address in a chat app: the preview shows the title, description and picture. Open `/robots.txt` and `/sitemap.xml` on the address.
14. [ ] **UX check** (04-UX): on Settings, every value is read-only until its button is pressed; each Add or Edit opens a modal that fits a 1366×768 screen and a 360×800 phone without scrolling; a domain is one text box with an example in it, the price a text box with ₹ in it; how a domain stands is one small label, never a control; each screen and modal has one main button named by what it does; the wait for the record and for the certificate is said in plain words. Part 3 adds: colours are colour boxes with their codes, templates are radio cards with pictures, pictures are drop areas.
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
| Q1 | The add-on's price (own domain, site, our name removed, mail from their domain) | @owner | One price for all, shown before GST: **Rs 2,999 a year + 18 % GST (Rs 3,538.82)**. Competitors charge ₹20,000–24,999 a year (`creator-and-coaching-market.md` §2); our cost is under Rs 160 a year (§12) | Only the price line of J1 (it says "Ask us for the price" meanwhile) |
| Q2 | How a workspace pays for it at first | @owner | **Settled 31 Dec 2026 with the plan, as recommended.** The superadmin turns the module on after payment by bank transfer or a payment link, the platform's accounts issue the GST invoice (18 %, the platform's own service; the buyer's GSTIN on a B2B invoice); automatic yearly billing through the payment adapter later | Nothing in the build |
| Q3 | Which domain holds the sub-addresses | @owner | **Settled by what is live:** the addresses are under the main domain since 18 Dec 2026, and its cookies are `__Host-` ones. December's recommendation was: A **second domain the platform owns**, not the main one (for example the `.in` beside a `.com`): a bad site on a sub-address then cannot hurt the main domain's reputation or cookies; the main domain itself is still open (the knockout covered only "aksharkul") | T1 and the `SITE_DOMAIN` value |
| Q4 | Cloudflare for SaaS or Caddy on our servers | @owner | **Settled 31 Dec 2026 (D40): Caddy on our own server,** as every page since D32 | — |
| Q5 | The canonical address of a course of a workspace that has an address: its own address or the main site's marketplace page | @owner | **Settled 31 Dec 2026 with the plan:** its own address (one canonical avoids splitting search results). The marketplace's cards lead there already | — |
| Q6 | Where a learner types their password for a workspace with its own domain | @owner | Settled 17 Dec 2026 (D19): students have none; passwords are typed on the main site only | Nothing (the build follows the recommendation; changing it later moves `/login` handling in the proxy) |
| Q7 | One landing page or several pages per site | @owner | **Settled 31 Dec 2026 with the plan:** one page with sections | — |
| Q8 | Should e-mails about a workspace's courses link to its own address | @owner | Settled 17 Dec 2026: yes, from M19 | — |
| Q9 | What happens when the add-on lapses | @owner | **Settled 31 Dec 2026 with the plan, as recommended.** E-mails 14 days and 1 day before; the superadmin turns the module off; the slug and domain are kept (not served) until the superadmin removes them | Nothing |
| Q10 | Documents owned by others: 01 §7.2 (`site.manage`), 02 §3 (`edge/`, `lib/sites/`), §4.2 (layer row), §6.3 (`ownHost`), §7.2 (`sitedomains`), §7.4 (host resolution), 03 §1.2 (`wrangler`), §4.4 (`site-picture`), §5.3, §5.5, §8.2 | @dev | Changed in the tasks that need them (T2, T4, T6, T11), as the contracts rule requires | Each task's commit |
| Q11 | From M21: the public pages, the checkout and the marketplace's marker work on an address | @dev | Settled in M21: they do; here an own domain is one more address, and payment opens on `/pay/[ref]` | — |
| Q12 | Should the site domain go on the Public Suffix List, so each sub-address is its own site to browsers | @dev | Not now: `__Host-` cookies and no customer script already cover it; revisit if customer code is ever allowed (its listing rules were not checked) | Nothing |
| Q13 | Which mail service carries mail from customers' domains, and is the identity call available to us there | @dev | The one M26 chooses for the platform (Amazon SES is the model's). Mail from a workspace's domain waits for it (D40) | the mail of SIT-06 |
