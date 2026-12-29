# M26 · Hardening and launch

| | |
|---|---|
| Depends on | **M19:** the tenant plugin and `withWorkspace`/`acrossWorkspaces` (02 §7), `tests/integration/isolation.test.ts` with its guard over every `lib/data` export, `scripts/seed-load.ts` spread over 221 workspaces (M19 §15.4), the superadmin console `/platform` with its workspace window (`/platform/workspaces?workspace=<id>`) and `/platform/health` (M19 §7.7), the cookie `{ uid, sv, ws }`. **M20:** the module registry and the worker's module gate (02 §10), `tests/e2e/ux.spec.ts` (04-UX §5 item 3), the profile and sign-up screens in the read-first pattern. **M21:** the legal pages (STO-13), orders and invoices, earnings with a payable date and payouts with a paid date, the checkout's account step, the platform settings the superadmin edits (refund window, payout schedule), the `(public)` route group. **M22:** the HLS ladder and its segment length, the player's progress beacon kept at `app/api/beacon`, originals in ordinary storage for as long as a lesson holds them (VID-08, D36). **M23:** broadcast viewers report watched seconds like recorded video; bulk invites enqueue through `lib/queue.ts`. **M24:** locks on marks in the `evaluation` module (which records erasure keeps). **M19 T7b:** every workspace's address, sign-in by code or by ID and PIN, the `X-Forwarded-Host` rule. **M20b:** the exam-start load script. **M25:** how own domains reach the servers (through Cloudflare or not), because the client-IP rule (§11) depends on it |
| Requirements | LCH-01, LCH-02, LCH-03, LCH-04, LCH-05, LCH-06, LCH-07, LCH-08, LCH-09 (01 §12.8) |
| Decisions | D1, D2, D3, D5, D6, D12, D13, D15, D17, D19 (01 §3) |
| Cases | `05-CASES.md` S18, S19, W1, W5, W6, G6, T12 |
| Modules | none added; `engagement`, `proctoring` and `live` (focus time) change for learners under 18 (§10.6) |
| Permissions | none added; every new screen except the learner's own is superadmin-only (01 §7.5) |
| Collections | New: `consents`, `supportrequests`, `erasures`, `workspaceusages`, `backupruns`, `breachnotices`, `trashedobjects`, `workspaceexports`, `suppressions`. Changed: `users` (age and guardian), `workspaces` (education flag, limit overrides, storage counter, `closing`, `senderId`), `memberships` (`bouncedAt`), the platform settings of M21 (four groups) |
| Routes | New: `(public)/support`, `(platform)/platform/support`, `api/health/platform`. Changed: `(auth)/signup`, the invitation and reset password page, `(auth)/t/[token]` (guest sign-up), `(app)/profile`, `(platform)/platform` (workspace panel sections), `(platform)/platform/health`, `api/files/[...key]`, `api/beacon`, `api/webhooks/live`. Removed: — |
| Packages | — (k6, `lk`, MongoDB Database Tools and Caddy are tools on hosts, not dependencies) |
| Env vars | Added: `HEALTH_KEY`, `BACKUP_MONGODB_URI`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`, `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (build time), `DEPLOYMENT_VERSION` (build time). Removed: — |
| Components | — (every screen uses the modal, side panel, section and table of 03 §6; nothing new is shared by two routes) |

> **Changed on 17 Dec 2026** (the plan "Cheap by design", `01-PRODUCT.md` D25 to D30). Hosting is decided: the servers stay on a mainstream host in Mumbai, Vultr today (Q1), and the database stays on Atlas, raised a plan at a time (Q2, 02 §15.4). M19b builds first what this file also names: the origin answering Cloudflare only for the main site (A4), the copies of the database and their weekly restore check (`scripts/db-copy.ts`, `scripts/db-copy-check.ts`, which this file's `backup.ts` and `restore.ts` build on; LCH-03), and the server as scripts. This milestone adds the second server and the load balancer, the locked bucket and the record of each backup on the console, and the platform's own domain, whose free first-level certificate brings every address behind the CDN.

> **Changed on 29 Dec 2026** (D35). This milestone is built in two parts. **Part 1, ready to sell**, is §3.4: its tasks, P0 to P11, come before M24. **Part 2** is everything else here. Since this file was written: the servers are Google Cloud's in Mumbai, one for the site and one for live classes and videos; the site's pages go straight to the server and not through Cloudflare (D32), so A4 and AC-M26-17 ask that a forged address header is not believed, and not that only Cloudflare is answered; M21 built complaints with their deadlines and the grievance officer's page, so `supportrequests` is not needed for A3; M19b built the copies of the database (`scripts/db-copy.ts`), which were never switched on; GitHub's checks are not waited for, so the nightly probe of §8.6 needs another place to run.

## 1. Goal

Aaksharkul takes its first paid sale only when it is proved, not claimed, to keep workspaces apart, to hold its load on the servers it will really run on, to survive losing its database, and to tell its owner within minutes when something breaks. M26 does that proving on the real servers, and adds what the law and the promises need: the DPDP duties that start on 13 May 2027, published support and payout commitments that the product measures, limits that stop one workspace from slowing the others, and a per-workspace cost view for the superadmin.

Who gets what: **learners** get an itemised notice, a record of what they agreed to, a copy of their data and the deletion of their account on request; **under-18s** get a parent's consent and no behavioural monitoring; **teachers and institutes** get published reply and payout times that the platform measures against itself, and a platform that one heavy neighbour cannot slow; **the owner** gets a launch gate in two parts, nightly backups with a timed restore, alerts on a phone, the cost of each workspace and the cost per learner against the research's model.

What exists at the end: the gate of §3.3 walked and signed; the isolation suite green on the production database servers and a nightly probe of the live site; a load record of the production servers at 300 requests a second and their knee; nightly database dumps in a locked bucket and a restore drill on record; a status endpoint watched by an outside monitor; consent, age and parent records; export and erasure jobs; a support inbox; fair queues; per-workspace usage counters and cost figures; and every screen audited against `04-UX.md`.

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| R1 | "lakhs of user at a time … very cheap yet very optimal and highly scallable" | LCH-02 proves capacity on the real servers and prices it per learner |
| R8 | "extremely cheap for student" | Cost per learner is measured against the research's model (§12) |
| R10 | build on every decision and answer | Every number below is sourced or worked |
| D1 | "Fast, records live" | Limits never refuse a test in progress (§10.3); health and cost reads are live |
| D2 | "Local for dev, measure server" | The load test runs against the production servers from a machine beside them |
| D3 | "Scale-ready code + proof" | No spend ahead of need: start small, measure the knee, add servers when the alerts say |
| D5, D6 | superadmin sees and manages every workspace | Limits, costs, health and support live on the superadmin's screens |
| D12, D13 | the platform is the seller; 5 % / 20 % | Payout commitments are the platform's; invoices outlive an erasure |
| D15 | watermark with name and phone | The notice must itemise the phone number on video (research report §Data protection) |
| W5 | the teacher's data is theirs, exportable | The person's export is built here; a whole-workspace export has no requirement id (§19 Q11) |
| W6 | published support and payout times | LCH-05 |
| W11 | about a US cent per learner a month at a million learners | LCH-02 and LCH-07 measure it |
| W4 | no caps on live classes or tests | Fairness limits never count a test attempt or a live class (§10.3) |
| `payments-tax-and-law-india.md` §5 | E-commerce Rules (23 Jul 2020) rule 4: legal name, address, grievance officer; acknowledge in 48 hours, resolve in a month; record only explicit consent | Gate A; the support inbox computes both deadlines |
| same, §6 | DPDP Rules: substantive duties from 13 May 2027; itemised notice; breach report to the Board within 72 hours beside CERT-In's 6 hours; logs kept a year; verifiable parental consent; section 9(3) bans tracking, behavioural monitoring and targeted ads for children, penalty up to Rs 200 crore | LCH-04 and Gate B |
| same, §10 | one search summary put the children's rules in force from Nov 2025; AZB and SCC say 13 May 2027 | Kept as a conflict; building to the earlier reading is not required, the date stays 13 May 2027 |
| `video-live-and-hosting-cost.md` §4 | DigitalOcean has a Bangalore data centre; Basic 4 vCPU / 8 GiB $48 with 5,000 GiB transfer; Hetzner's nearest is Singapore after two 2026 rises; Atlas M10 from $56.94 | Hosting recommendation (§19 Q1, Q2) |
| same, §6 | $134 / $1,991 / $12,798 a month at 1,000 / 100,000 / 1,000,000 learners; $0.13 / $0.020 / $0.013 per learner | The model the measured cost is set against |
| same, §7 | nightly dumps to R2 cost storage only; monitoring not researched | §8.7, §19 Q3 |
| `multi-tenant-architecture-and-roles.md` §1 | Google SRE: per-customer quotas mean overload "only delivers error responses to misbehaving customers"; Azure: a big tenant's query "might affect other tenants"; "test your isolation model" | LCH-06; LCH-01 on the real servers |
| same, §6 | open-source BullMQ limiter "is global"; per-tenant groups are BullMQ Pro | Fairness by priority within the installed BullMQ (§10.2) |
| same, §5 (AWS) | "Measure the cost impact of individual tenants" | LCH-07 |
| `research/2026-12-product-and-architecture.md` §M25 and M26 | load-test the modelled peak of about 463 requests a second; three-node replica set; nightly dumps to R2; two web nodes; Cloudflare; monitoring; breach process for 72 h and 6 h; logs a year; WCAG check | The step run in §15.4 goes past 463; the UX audit covers WCAG 2.2 AA (UX-31) |
| same, risks table | "Pull GST, invoices, grievance pages, the teacher contract, the age gate and parental consent into M21, not M26" | 01 §12.8 puts LCH-04 here; §19 Q5 asks the owner to ship the age step before the first sale |
| `04-UX.md` §5 item 5, §6 | M26's audit checks every screen before the first paid sale and catches any screen no earlier milestone put right | Gate A item A12, T15 |

**Checked on 16 Dec 2026 for this file** (public pages, nothing about the project sent):

- DPDP Rules: PIB's backgrounder says "notified on 14 November 2025"; AZB says 13 November. Rule 1(4): rules 3, 5–16, 22 and 23 start "eighteen months after the date of publication" — 13 or 14 May 2027; build to **13 May 2027**. Rule 3: a notice "understandable independently", an "itemised description" of the data, the purpose, and a link to withdraw consent (as easily as it was given), exercise rights and complain to the Board. Rule 6: encryption or masking, access control, "visibility … through logs, monitoring and review", backups for continued processing, logs and personal data kept one year. Rule 7: each affected person told "without delay" (what happened, likely effects, what we did, what they can do, a contact); the Board told without delay and in detail "within seventy-two hours". Rule 8(3): personal data, traffic data and logs kept at least one year. Third Schedule (erasure after three years of inactivity) applies to e-commerce entities with "not less than two crore registered users" — not to Aaksharkul at launch. Rule 10: verifiable consent of a parent who is an identifiable adult, checked against "reliable details of identity and age" already held, or given voluntarily, or a "virtual token" from an authorised entity such as a Digital Locker provider. Rule 14(3): grievances answered within "a reasonable period not exceeding ninety days". Fourth Schedule Part A item 3: an educational institution ("an institution of learning that imparts education, including vocational education") is exempt from section 9(1) and 9(3) where processing is restricted to tracking and behavioural monitoring for its educational activities or the safety of enrolled children; Part B item 5 covers confirming that a person is not a child. Act section 8(7): erase on withdrawal "unless retention is necessary for compliance with any law". Read through dpdpa.com's copies (MeitY's PDF answered 403); **unverified against the Gazette itself**.
- CERT-In directions (28 Apr 2022, section 70B): incidents reported within 6 hours; logs of all ICT systems kept a rolling 180 days "within the Indian jurisdiction". The FAQ of 18 May 2022 reportedly allows logs abroad if produced in reasonable time; commentators disagree. **Secondary only.**
- CGST Act section 36: accounts kept 72 months from the due date of the year's annual return. **Secondary only.**
- Cloudflare R2: `PutBucketVersioning` and `PutObjectLockConfiguration` are **unimplemented**; lifecycle rules and `ListObjectsV2` are implemented. Bucket locks stop deletion and overwrite for a period, per prefix, up to 1,000 rules. Metrics are per account and bucket; **no prefix dimension**. `ListObjects` is Class A ($4.50 a million), `GetObject` Class B ($0.36); Infrequent Access $0.01 per GB-month, $0.01 per GB retrieved, 30-day minimum. Standard storage $0.015, rising to $0.0185 on 1 Jan 2027 for new and 15 Mar 2027 for existing subscriptions.
- Cloudflare headers: an incoming `X-Forwarded-For` is **appended to**, not replaced; `CF-Connecting-IP` carries the client; Cloudflare advises authenticating the origin connection before trusting either.
- DigitalOcean Managed MongoDB: $15.23 (1 GiB), $30.51 (2 GiB), $60.84 (4 GiB, 2 vCPU), $121.80 (8 GiB, 4 vCPU), $243.72 (16 GiB, 6 vCPU), $487.56 (32 GiB, 8 vCPU) a month per listed size; whether a three-node set is three times that is not stated; available in BLR1 (read from the regional table); daily backups and point-in-time restore over seven days.
- MongoDB Atlas: Flex "ideal for development and testing"; M10 and M20 "suitable for pre-production and small, non-critical workloads"; M30+ recommended for production; backup billed by snapshot and oplog storage, by region.
- LiveKit's benchmark page gives `lk load-test --url … --api-key … --api-secret … --room load-test --video-publishers 1 --subscribers 3000` (720p default).
- **Not checked** (a usage limit stopped the fetches): Caddy's `trusted_proxies` and `client_ip_headers` options, R2's single-PUT size limit, DigitalOcean Cloud Firewalls and Monitoring alerts, any uptime service's price. Each is the first step of the task that uses it.

**Facts from the code:**

- The load bar is in the scripts: `tests/load/pages.js:5-6,28` and `tests/load/beacon.js:26` (p95 < 800 ms, < 0.5 % failed); M18's run is commit `35cf838` ("300 requests a second for ten minutes with a p95 of 36 ms"), four processes and the database on one laptop.
- `scripts/seed-load.ts:33-38` refuses any host but `localhost` and any database not named `*_load`; `:241-244` seals `{ uid, sv }` (M19 adds `ws`); `:250` writes `tests/load/.sessions.json`, git-ignored.
- `tests/setup.ts:10-13` uses `TEST_MONGODB_URI` with a fresh `lms_test_<pid>` database and `:48` drops it: the suite can run against any replica set.
- `.github/workflows/ci.yml:3-5` runs on push and pull request; it has no deploy and no scheduled job.
- `app/api/health/route.ts:28-43` checks MongoDB and Redis and returns their round trips; it is public (`proxy.ts:19` lets `api/` through).
- `worker/index.ts:12-17` starts four workers; `:20-49` registers six schedulers (`liveSweep`, `assessmentSweep`, `proctorRetention`, `internalMarksNightly`, `engagementNightly`, `githubNightly`).
- Concurrency: compute 4 (`worker/jobs/compute.ts:914`), mail 10 (`worker/jobs/mail.ts:236`), media 1 (`worker/jobs/media.ts:87`), sync 2 with a global limiter of one job a second (`worker/jobs/sync.ts:329-330`). Queues retry five times (`lib/queue.ts:93-97`).
- Installed BullMQ is **6.3.13, MIT** (`node_modules/bullmq/package.json`); it has no group option; `priority` runs 0 to 2,097,151 and "jobs with no explicit priority are processed before prioritized jobs" (`dist/esm/interfaces/base-job-options.d.ts`); a prioritized job's score is `priority * 0x100000000 + counter` (`dist/esm/commands/includes/getPriorityScore.lua:5-7`), so equal priorities run in the order added. `getJobCounts`, `getWorkersCount`, `getMetrics` exist (`dist/esm/classes/queue-getters.d.ts:66,234,260`); workers take a `metrics` option (`dist/esm/interfaces/worker-options.d.ts:39`).
- Every rate limit is keyed by person, address or record, none by workspace: `lib/rate-limit.ts:8-23`, 32 calls listed in 03 §5.3. `clientIp()` takes the **first** `X-Forwarded-For` entry (`lib/rate-limit.ts:25-28`), which behind Cloudflare the client controls.
- `createUpload` signs the size into the PUT (`lib/integrations/storage.ts:41-56`; a presigned URL here signs `content-length;content-type;host`, checked offline with the installed SDK), so a per-workspace byte count taken there is exact. `uploadFromFile` stats the size (`storage.ts:103-118`); `deleteObjects` deletes without knowing sizes (`storage.ts:74-89`), called from 11 places.
- The audit log is append-only, with no expiry (`lib/models/audit-log.ts:3-23`). `lib/log.ts:12-18` writes JSON lines to stdout and stderr; nothing ships or keeps them.
- Behavioural signals that exist: daily engagement counters with `focusedSec` (`lib/models/engagement-daily.ts:8-15`), the live room's focus beacon (`app/api/beacon/route.ts:114-140`, every 60 s, `components/live-room.tsx:189`), camera snapshots (`app/(app)/actions.ts:51-67`). No third-party analytics or advertising script exists in `app`, `components`, `lib` or `worker` (searched for the common tag managers and analytics libraries).
- The live webhook's `left` event carries `joinedAt` (`app/api/webhooks/live/route.ts:59-74`), so connected seconds are exact.
- Next 16.4's self-hosting guide: `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` keeps actions valid across processes and servers, and `deploymentId` handles version skew in rolling deploys (`node_modules/next/dist/docs/01-app/02-guides/self-hosting.md:163-197`). `instrumentation.ts` may export `onRequestError` for server errors (`…/03-file-conventions/instrumentation.md`).
- `write-excel-file` 4.1.1 writes several sheets in one file (`node_modules/write-excel-file/README.md:536-551`), as `worker/jobs/test-files.ts:590-607` already does.

## 3. Scope

### 3.1 In

- **LCH-01** The isolation suite on the production database servers before launch; a nightly HTTP probe of the live site across two probe workspaces.
- **LCH-02** 300 requests a second under an 800 ms p95 on the production servers over the 221-workspace load database, the knee found by a step run, and the cost per learner measured and set against the model.
- **LCH-03** Nightly database dumps to a locked bucket, logs shipped nightly, deletions of files deferred 30 days, a restore drilled and timed monthly, alerts when any of it fails.
- **LCH-04** Itemised notice and consent records; an age step and a parent's consent; no behavioural monitoring of under-18s outside educational institutions; breach notices with their clocks; logs kept a year; export and erasure on request.
- **LCH-05** Published reply, complaint, privacy and payout commitments, and the measurement of each.
- **LCH-06** Per-workspace ceilings on changes and uploads, fair queues, storage thresholds; the client IP made trustworthy behind Cloudflare.
- **LCH-07** (Should, built) Usage counters per workspace and day; the estimated cost of each workspace and of each learner on the superadmin's screens. What the videos take and cost is there since M22b (VID-14), from their records.
- **LCH-08** The Owner exports everything in the workspace, and closes it with 30 days to change their mind (§8.7). Refused while paid access runs or money is owed.
- **LCH-09** Bounces and complaints from the mail service stop mail to that address and show on People; every workspace has its own sender record at the mail service, so one bad list never stops another's mail, sign-in codes above all (§8.8).

### 3.2 Out

| Out | Why |
|---|---|
| Choosing and buying hosting | An owner decision (§19 Q1, Q2); the tasks run on whatever is chosen |
| DigiLocker or any identity token for a parent | Not researched; needed only if counsel says self-declaration is not "verifiable" (§19 Q4) |

| A per-workspace page-render limit | A render cannot answer 429 cleanly and `proxy.ts` must stay free of I/O (02 §5.1); covered by edge limits and suspension (§10.3, §18) |
| Paid DRM, SMS, WhatsApp, abandoned-checkout messages | 01 §10.2 |
| Changing M21's legal page texts or M22–M25 features | Their milestones; M26 checks them in the gate |

### 3.3 The launch gate

Each item has an owner and a check. Gate A is walked before the first paid sale; Gate B before 13 May 2027. The record of each tick goes in `PROGRESS.md` (03 §7.7).

**Gate A — before the first paid sale**

| # | Item | Owner | Checked by |
|---|---|---|---|
| A1 | M21's pages live: legal name and address, GSTIN, grievance officer with contact, terms, refund and cancellation policy, privacy notice (STO-13; E-commerce Rules rule 4) | @owner | Open each public page signed out |
| A2 | The chartered accountant's written confirmations of 01 §3 D12 and the list in `payments-tax-and-law-india.md` §9 (GST as e-commerce operator, invoicing as seller, TDS on payouts, learners abroad, the Rs 40 lakh rule) | @owner | The letter's date in `PROGRESS.md` |
| A3 | A named grievance officer who answers within 48 hours, and the support inbox of LCH-05 in use | @owner | A test complaint acknowledged inside 48 h on `/platform/support` |
| A4 | Production servers in place (§19 Q1, Q2); origin accepts only Cloudflare; `X-Forwarded-For` overwritten from `CF-Connecting-IP` | @dev | AC-M26-17 |
| A5 | Nightly dumps for 7 nights running; one restore drill timed | @dev | `/platform/health` → Backups; AC-M26-08, -09 |
| A6 | Outside monitor on `/api/health` and `/api/health/platform`; alerts reach the owner's phone within 5 minutes | @dev, @owner | AC-M26-10 |
| A7 | Isolation suite green on the production database servers; nightly probe green 7 nights | @dev | AC-M26-01, -02 |
| A8 | Load bar met on the production servers; knee recorded; cost per learner recorded | @dev | AC-M26-04, -05 |
| A9 | Fair queues and change ceilings on; defaults set from A8 (§19 Q7) | @dev | AC-M26-11, -12 |
| A10 | Support and payout commitments published on `/support` (§19 Q6) | @owner | Open `/support` |
| A11 | Secrets: production values unique and random; `SESSION_PASSWORD` not shared with any other environment; R2 tokens scoped one bucket each | @dev | Walk 03 §5.6 on the servers |
| A12 | UX audit of every screen against `04-UX.md`, the automated check included (04-UX §5 item 5) | @dev, @owner | AC-M26-25 |
| A13 | `npm audit --omit=dev`: no high or critical finding without a recorded decision | @dev | Command output |
| A14 | The exam-start bar of M20b §12 met on the production servers: 5,000 students start a test in a minute | @dev | k6 summary in `PROGRESS.md` |
| A15 | The mail service's sender record for each workspace in place, bounces wired to LCH-09, SPF, DKIM and DMARC published | @dev | AC-M26-27 |
| A16 | The student app signs in by code or by ID and PIN and lists the person's schools (M19 Q14) | @owner (the app's maintainer) | The app's release |

**Gate B — before 13 May 2027 (DPDP Rules 3, 5–16)**

| # | Item | Owner | Checked by |
|---|---|---|---|
| B1 | Counsel's answers to §19 Q4 recorded | @owner | `PROGRESS.md` |
| B2 | Itemised notice (Rule 3), versioned, shown wherever an account is made | @owner (text), @dev | AC-M26-13 |
| B3 | Consent recorded for every active account, older accounts asked at their next sign-in | @dev | AC-M26-14 |
| B4 | Age step and parent's consent (Rule 10) | @dev | AC-M26-15 |
| B5 | No engagement, focus or camera monitoring of under-18s outside educational institutions (section 9(3); Fourth Schedule) | @dev | AC-M26-16 |
| B6 | Breach runbook in 03 §8 and the breach notice tool; a drill timed against 6 h and 72 h | @owner, @dev | AC-M26-20 |
| B7 | Logs kept a year (Rule 6, 8(3)); CERT-In's 180 days in India settled (§19 Q10) | @dev | AC-M26-21 |
| B8 | Export and erasure work end to end; requests answered within 30 days (law: 90) | @dev | AC-M26-18, -19 |
| B9 | Privacy contact published (Rule 9) and requests possible through the support form (Rule 14) | @owner | Open the notice and `/support` |
| B10 | Processor terms for workspaces in M21's terms, if counsel says the platform processes for them (§19 Q4) | @owner | The terms page |
| B11 | Consent asked on the students' door too: the code step's name screen (M19 J9) and the ID sheet (a workspace that makes IDs for children records that their parents agreed, §19 Q15) | @dev | AC-M26-26 |

### 3.4 Part 1, ready to sell (D35)

One commit each, in this order. The tasks of §14 stay for part 2, less what is done here.

| # | Task | Takes from §14 | Gate A |
|---|---|---|---|
| P0 | This section and the documents that name the milestone | — | — |
| P1 | **Waits for the first real customer.** The database copied every six hours into a bucket that is locked for 28 days, and restored and counted every Sunday | T11 | A5 |
| P2 | Done 29 Dec 2026. Packages with known faults replaced | — | A13 |
| P3 | **Waits with P1.** A file a teacher deletes is kept 30 days under `trash/`, and then removed by a rule of the bucket. No collection and no sweep: this replaces §5's `trashedobjects` and §8.4's `trashObjects` and `emptyTrash`. What must be gone at once (exam photos), or can be made again (a video's pieces), is still deleted | T4 | — |
| P4 | Done 29 Dec 2026. One address that says what is wrong, for a monitor outside, and the same on the console's Health page | T8, T9 | A6 |
| P5 | Done 29 Dec 2026. Every handler under `app/api` has its two-workspace case | T13 | A7 |
| P6 | Done 29 Dec 2026. The checkout asks whoever pays to say that they are 18 or older | — | — |
| P7 | Done 29 Dec 2026. A day's uploads of one workspace have a limit, 50 GB (§10.3's day; no storage limit yet) | T2 | A9, in part |
| P8 | Done 29 Dec 2026. Bounces and complaints from the mail service (§8.8), without a sender record for each workspace | T18 | A15, in part |
| P8b | With P8: no list of our own of addresses that bounced (§5's `suppressions`), as the service keeps one and sends them nothing; a workspace's invitations wait for the next day once more than 5 in 100 came back; at most `MAIL_PER_SECOND` mail jobs a second | T18 | A15, in part |
| P9 | Its steps are written (`infra/README.md`, "Mail"); it waits for the owner's Amazon and Cloudflare consoles. Mail from the platform's own domain | T18 | A15, in part |
| P10 | Its tools are ready since 29 Dec 2026 (`tests/load/step.js`, `scripts/seed-load.ts --allow-host`, `infra/README.md`); the night waits for the owner's word and a larger database plan. The load the live server holds, measured in one night on a database of its own | T14, T19 | A8, A14 |
| P11 | Gate A walked with the owner | T16 | all |

**Why P1 and P3 wait.** The owner, asked on 29 Dec 2026 to switch the copies on: "no need of backup everything in the website is just demo and dummy data". The scripts and the timers are ready (`infra/README.md`, "The database's copies"); a kept file is of use only beside a copy that names it. Both come before the first real customer, and Gate A asks for them.

**What raises an alert (P4).** A queue without a worker, or standing still for 10 minutes with work waiting; more than 20 failed jobs in an hour; 10 errors within 5 minutes (not a share of all requests: on a quiet day one would ring the phone); an order that waits for a person for over an hour; a complaint within 6 hours of its deadline; a disk over 85 % full. With P1: the newest copy older than 13 hours, or the newest restore check older than 8 days.

**Left for later, and why.** A ceiling on a workspace's changes, fair queues, a sender record for each workspace, the cost of a workspace and a second server matter once several busy schools share the platform. A code to sign in already goes before every other mail (`CODE_FIRST`).

## 4. Journeys

Words in quotes are on screen. "Typed" counts entries a person types.

**J1 · A new learner signs up (adult).** 1. On "Create your account" (M19), below the password: a checkbox "I am 18 or older", a link "I am under 18", a checkbox "I agree to how Aaksharkul uses my data, as the privacy notice describes" with the link "Read the privacy notice" (opens a side panel). 2. "Create account" with a box left empty shows, beside that box, "Tick this to continue." (UX-19; the button is never greyed out). Typed: unchanged from M19 (name, e-mail, password, code); two ticks.

**J2 · A learner under 18 signs up.** 1. "I am under 18" replaces the age box with "Month and year you were born" (two boxes, e.g. 03 and 2010) and "Your parent's or guardian's e-mail". 2. "Create account" → the code step (M19) → the app opens with the banner "Your parent or guardian needs to agree before you can start. We sent an e-mail to p••••@gmail.com." and the buttons "Send the e-mail again" and "Change the e-mail". Nothing else of any workspace opens. Typed: three more than J1.

**J3 · The parent agrees.** 1. E-mail "Ria asked to use Aaksharkul" → "See what Ria is asking". 2. Signed out, the link opens sign-in with "Sign in or create an account to answer Ria's request." 3. After sign-in (or J1 sign-up) the modal "Ria's request" opens at `/home?guardian=<token>`: what is collected about Ria (the notice's items), a checkbox "I am Ria's parent or legal guardian, I am 18 or older, and I agree to Ria using Aaksharkul as described." 4. "Give consent" → toast "Ria can now use Aaksharkul." Or "Say no" (small confirm: "Ria's account will be deleted. This cannot be undone." → "Delete Ria's account"). Typed: none beyond sign-in. If no answer in 7 days, the link expires and Ria sees "The request expired. Send it again."

**J4 · An existing account meets the notice.** At the first sign-in after release, the modal "How we use your data" lists the items, with "I am 18 or older" if age is unknown, and "I agree…". Main button "Agree and continue"; link "Delete my account instead" (goes to J6). The modal has no close button: those two are the only ways out (§19 Q13).

**J5 · A learner downloads their data.** Profile → section "Your data" shows "Agreed to the privacy notice of 1 Jan 2027 on 3 Jan 2027" and "Last copy: never". "Download a copy" → small modal "We'll e-mail you a link when your file is ready. It holds what Aaksharkul has about you in every workspace." → "Prepare my copy" → toast "We're preparing it. This can take a few minutes." E-mail "Your Aaksharkul data is ready" → link (signed in) downloads `Aaksharkul data - <name> - <date>.xlsx`, valid 7 days. A second request the same day: "You asked for a copy today. Try again tomorrow."

**J6 · A learner deletes their account.** Profile → "Delete my account" → medium modal "Delete your account": what goes (account, progress, answers, files, reviews), what is kept and why ("Invoices for your purchases, for 6 years, because tax law requires it." "Marks and attendance a university must keep as academic records."), the password box "Your password", the checkbox "I understand this cannot be undone after 7 days". "Delete my account" → signed out everywhere; e-mail "Your account will be deleted on 10 Jan. Sign in before then to keep it." Signing in shows the banner "Your account will be deleted on 10 Jan." with "Keep my account". Typed: 1. An Owner of a workspace sees instead: "You own Ria's Classes. Make someone else its Owner first, or write to us to close it." with "Contact us".

**J7 · Someone writes to support.** Signed out: `/support` shows "What we promise" and "Contact us" → modal: "Your name", "Your e-mail", "What is it about?" (radio: "Help with something", "A complaint", "My personal data", "A payout"), "Your message". Signed in: the same modal from the account menu's "Help", without name and e-mail, with "Workspace (optional)". "Send message" → toast "Sent. We reply within 1 working day." and an e-mail receipt with the reference (`S-000123`). Typed: 4 signed out, 1 signed in.

**J8 · The superadmin answers.** `/platform/support` lists open requests by reply due. A row opens the side panel: message, who, workspace, "Reply due in 3 h", "Resolve by 12 Feb". "Reply" → modal with "Your reply" → "Send reply" (records the first reply and e-mails the person, `Reply-To` the support address). "Mark resolved" → toast with Undo. A complaint shows both deadlines; one past due is labelled "Late".

**J9 · A workspace hits a ceiling.** A script in one workspace saves 1,001 changes inside ten seconds: the next save shows beside its button "This workspace is making a lot of changes right now. Try again in 4 seconds." A test taker's autosave in the same workspace is never refused by this ceiling. An upload over the day's allowance: "This workspace has uploaded 49.2 GB today; the limit is 50 GB. Try again tomorrow, or write to us to raise it."

**J10 · The superadmin checks a workspace's cost.** `/platform/workspaces?workspace=<id>` → the workspace window's section "Usage and cost (this month)": Storage 48.6 GB (it takes the place of M22b's line "Videos"), Video watched 612 hours, Live 41 participant-hours, E-mails 2,140, "Estimated cost $1.43". "Count storage again" (small confirm) recounts it in the background. Section "Limits": values with "(platform default)" beside each; "Edit" → modal.

**J11 · Something breaks at night.** The worker stops. Within 2 minutes `/api/health/platform` answers 503 `worker: no worker on mail, compute`; the outside monitor alerts the owner's phone. `/platform/health` → "Alerts now" shows the same line.

**J12 · A breach.** `/platform/health` → "Report a data breach" → step 1 "What happened": "When did you become aware?" (date and time), "What happened", "What it means for people", "What we are doing", "What people can do" → "Next" → step 2 "Who to tell": radio "Everyone", "People in some workspaces" (search with checkboxes), "A list of e-mail addresses" (text area, one per line) → "Send notice to 1,240 people". The breach row then shows "CERT-In report due 14:20 today" and "Board report due 11 Mar 08:20", each with "Mark as sent".

**J13 · The Owner exports and closes the workspace (LCH-08).** Settings → **Workspace** → **Export everything**: "We'll e-mail you a link when the file is ready." The file is a workbook per area (people, courses and lessons with their file names, tests with questions and answers, marks, attendance, sales) and the files themselves in one archive, both kept 7 days. **Close workspace** (the Owner, with the password): refused while a student's paid access runs ("12 students paid for courses that are still open. Refund them or wait until their access ends.") or a payout is due. Otherwise: "Asha's Physics Classes closes on 16 Jan 2027. Until then you can open it again from Settings. Its students are told today." On that day the address shows M19 J14's page; data is erased 30 days later by §10.7, invoices kept.

**J14 · A student's e-mail bounces (LCH-09).** The mail service reports a hard bounce: that address gets no more mail from anyone; the person's row on People shows "E-mails to this address bounce" with **Change e-mail** (M19 WSP-17). The student can still sign in with an ID and a PIN, or after a teacher moves them to a working e-mail.

## 5. Data model

All new platform-wide collections are read only by DAL functions in `lib/data/privacy.ts`, `lib/data/support.ts`, `lib/data/usage.ts` and `lib/data/platform.ts`, each checking the viewer is the person concerned or the superadmin; they are added to 02 §7.2's platform-wide list in T1.

**`users` (changed, platform-wide)**

| Field | Type | Req. | Default | Notes |
|---|---|---|---|---|
| `adult` | Boolean or null | no | null | null = not yet asked (accounts before M26) |
| `born` | `{ month: 1–12, year }` | no | — | Only for under-18s; dropped when they become adults (§10.6) |
| `guardian` | `{ email, userId?, status: 'waiting' \| 'given', askedAt, givenAt? }` | no | — | Only for under-18s; e-mail ≤ 254 |
| `status` | enum | yes | | gains `'erased'` |
| `erasureDueAt` | Date | no | — | Set while an erasure is scheduled |

Invariant: `adult === false` ⇒ `born` and `guardian` are set. Index `{ 'guardian.email': 1 }` (partial, string) for "Ria's request" when the parent signs up.

**`workspaces` (changed, platform-wide)**

| Field | Type | Default | Notes |
|---|---|---|---|
| `educationalInstitution` | Boolean | false | Set by the superadmin only, with a reason (audited) |
| `limits` | `{ changesPerSecond?, uploadGbPerDay?, storageWarnGb?, storageMaxGb? }` | `{}` | Empty = platform default; integers 1–100,000 |
| `storage` | `{ bytes: Number, countedAt: Date }` | `{ bytes: 0 }` | Running total (§8.4); never negative (clamped, logged) |

**`consents` (new, platform-wide)**

| Field | Type | Req. | Notes |
|---|---|---|---|
| `userId` | ObjectId | yes | Whose data |
| `kind` | `'notice' \| 'guardian'` | yes | |
| `noticeVersion` | string ≤ 20 | yes | e.g. `2027-01` |
| `via` | `'signup' \| 'invite' \| 'checkout' \| 'test-link' \| 'sign-in' \| 'guardian'` | yes | |
| `guardianId` | ObjectId | for `guardian` | The parent's account |
| `method` | `'self-declared'` | yes | A token method is added only after §19 Q4 |
| `ip` | string ≤ 45 | yes | Evidence of an explicit act (E-commerce rule 4) |
| `givenAt`, `withdrawnAt` | Date | yes / no | |

Indexes: `{ userId: 1, givenAt: -1 }` (the person's record, the export); `{ guardianId: 1 }` (a parent's children). Never updated except `withdrawnAt`.

**`erasures` (new, platform-wide)** — `userId`, `requestedAt`, `dueAt` (+7 days), `status` (`scheduled`, `cancelled`, `done`, `failed`), `doneAt`, `counts` (object: collection → `{ deleted, kept }`), `kept` (array ≤ 20 of `{ what, why }`), `error` (≤ 500). Indexes `{ status: 1, dueAt: 1 }` (the sweep), `{ userId: 1 }`.

**`supportrequests` (new, platform-wide)**

| Field | Type | Req. | Notes |
|---|---|---|---|
| `ref` | string | yes | `S-` + 6 digits, unique (counter in `platformsettings`) |
| `userId` | ObjectId | no | Signed in |
| `name`, `email` | string ≤ 120, ≤ 254 | yes | Copied from the account when signed in |
| `workspaceId` | ObjectId | no | |
| `kind` | `'help' \| 'complaint' \| 'privacy' \| 'payout'` | yes | |
| `message` | string ≤ 5,000 | yes | |
| `status` | `'open' \| 'replied' \| 'resolved'` | yes | `open` |
| `replies` | array ≤ 50 of `{ at, byId, text ≤ 5,000 }` | | Past 50 the conversation continues by e-mail |
| `replyDueAt`, `resolveDueAt`, `firstReplyAt`, `resolvedAt` | Date | | §10.5 |

Indexes: `{ status: 1, replyDueAt: 1 }` (inbox order), `{ createdAt: -1 }` (monthly figures), `{ userId: 1, createdAt: -1 }` (the export), unique `{ ref: 1 }`.

**`workspaceusages` (new, tenant-owned)** — `workspaceId`, `day` (IST `YYYY-MM-DD`), `videoSec`, `liveSec`, `uploadBytes`, `emails`, `changes`, `storageBytes` (end of day), `expiresAt` (+400 days, TTL). Unique `{ workspaceId: 1, day: 1 }` (the flush upsert, the panel's month); `{ day: 1 }` (platform totals, inside `acrossWorkspaces` in `lib/data/platform.ts`).

**`backupruns` (new, platform-wide)** — `kind` (`database`, `logs`, `restore-drill`, `storage-recount`), `startedAt`, `finishedAt`, `ok`, `bytes`, `key`, `sha256`, `durationSec`, `host`, `error` (≤ 500). Index `{ kind: 1, startedAt: -1 }`. Written by the scripts with the backup database user, which may insert here and read everything else.

**`breachnotices` (new, platform-wide)** — `awareAt`, `createdBy`, `texts` (`happened`, `effects`, `measures`, `advice`, `contact`, each ≤ 2,000), `scope` (`{ kind: 'all' \| 'workspaces' \| 'emails', workspaceIds ≤ 100 }`), `recipients`, `sent`, `certInReportedAt`, `boardToldAt`, `boardReportAt`. Index `{ createdAt: -1 }`.

**`trashedobjects` (new, platform-wide)** — `key` (≤ 1,024, unique), `workspaceId` (or null for `platform/…` keys), `bytes`, `deleteAfter` (+30 days). Index `{ deleteAfter: 1 }` (the nightly empty).

**Platform settings (M21's document, four groups added)** — `limits` (`changesPerSecond` 100, `uploadGbPerDay` 50, `storageWarnGb` 500, `storageMaxGb` 2,000), `unitPrices` (storage $/GB-month 0.0185, reads $/million 0.36, segment seconds 6, live $/participant-hour 0.004, e-mail $/1,000 0.10), `fixedCosts` (US dollars a month by line: web, worker, database, cache, live, monitoring, misc), `commitments` (`replyHours` 24, `supportHours` "Monday to Saturday, 10:00 to 19:00 IST", `privacyDays` 30, `payoutDay` and `payoutWithinDays` 7). Defaults are §19 Q6/Q7's recommendations; prices from `video-live-and-hosting-cost.md` §1, §3, §5.

## 6. Permissions and modules

| Who | May |
|---|---|
| Any signed-in person | Read their own consent and erasure state; ask for a copy; schedule or cancel their erasure; write to support; answer a guardian request addressed to their e-mail |
| Superadmin | Everything else in this milestone; every change audited in the platform's log (`workspace.limits_changed`, `workspace.education_flag_changed`, `support.replied`, `breach.notice_sent`, `settings.updated`) and, where a workspace is named, in that workspace's log |
| Workspace members with `audit.view` | See `member.erased` and `member.consent_withdrawn` entries in their workspace's log |

Modules: none added. With `engagement`, `proctoring` or `live` on, the rules of §10.6 decide what is recorded for an under-18. A module that is off already records nothing (02 §10).

## 7. Screens

Patterns and controls follow `04-UX.md` §2 and §3; every screen meets UX-21, UX-25 and UX-31.

| Screen | Pattern | Who | Regions (02 §6.2) | Contents and controls |
|---|---|---|---|---|
| Sign-up additions (`(auth)/signup`, guest sign-up on `t/[token]`, invitation password page, M21's checkout account step) | Section of an existing form (making an account is typing work, like the checkout 04-UX §1 exempts from UX-01) | anyone | no layout boundary (02 §6.1) | Checkbox "I am 18 or older" (UX-15); link "I am under 18" reveals: "Month and year you were born" as two number boxes with the number keypad (UX-15, the date-of-birth row without the day, by data minimisation), "Your parent's or guardian's e-mail" (e-mail box, UX-15); checkbox "I agree to how Aaksharkul uses my data…" (UX-17 label above); "Read the privacy notice" opens a side panel (UX-12) |
| Notice modal | Medium modal (UX-04, UX-05) | an account with no current consent | live | Itemised list (read-only text, UX-01); the two checkboxes; "Agree and continue" (UX-25); "Delete my account instead" link. Esc does nothing here: the modal is a gate (exception to UX-08, owner approval needed per UX-34, §19 Q13) |
| Guardian banner | Banner (04-UX §2) | an under-18 waiting | live | "Send the e-mail again", "Change the e-mail" (small modal, one e-mail box) |
| "Ria's request" | Medium modal at `?guardian=<token>` (UX-14) | the addressed parent | live | Child's name and e-mail, the items, one checkbox, "Give consent"; "Say no" → small confirm "Delete Ria's account" (UX-27) |
| Profile → "Your data" | Section of the profile page (UX-02, UX-11) | the person | live | Facts: notice agreed (version, date); guardian (under-18s); last copy; buttons "Download a copy" (small modal), "Delete my account" (medium modal: password box with Show, UX-15; checkbox). Scheduled erasure: banner with "Keep my account" |
| `(public)/support` | Page (a place people return to, UX-10) | anyone | cached public read of the commitments (02 §5.8); no record | Title "Help and support"; section "What we promise" (label and value pairs, UX-01); section "Last month" (measured figures, if §19 Q6); main button "Contact us" → modal: name, e-mail (signed out only), "What is it about?" radio of four (UX-15), message text area that grows (UX-15), workspace dropdown (signed in, optional, UX-20). Empty: none (static) |
| `(platform)/platform/support` | Page with a table and side panel (UX-12) | superadmin | live (records) | Section "This month": replies on time %, complaints acknowledged in 48 h %, resolved in a month %, privacy requests in 30 days %. Table (UX-23, six columns): Received, From, About, Status (one label, UX-16), Reply due, Resolve due; search box and two dropdown filters (status, about) in one row with the count (04-UX §4); 25 rows a page. Row → panel `?request=<id>`: message, replies, "Reply" (modal, one text area, "Send reply"), "Mark resolved" (toast with Undo, UX-27). Empty: "Messages people send from Help and from the support page appear here." |
| Workspace window (`/platform/workspaces?workspace=<id>`, M19) → "Usage and cost" | Section in the window | superadmin | live | Facts for this month (§J10); "Count storage again" (small confirm). Empty: "No use recorded yet." |
| → "Limits" | Section with Edit (UX-02) | superadmin | live | Facts with "(platform default)" beside an unset value; Edit → modal: "Changes a second" (number box, unit "a second"), "Uploads a day" (number box, "GB"), "Storage warning at" ("GB"), "Storage limit" ("GB"); each "(optional)" (UX-20); "Save changes" |
| → "Children's data" | Section with Edit | superadmin | live | "Educational institution: No"; Edit → modal: checkbox "This workspace is an institution of learning that imparts education (DPDP Rules, Fourth Schedule)" and "Why" text area (required); "Save changes" |
| `(platform)/platform/health` (M19) → "Alerts now" | Section | superadmin | live | The same problems `/api/health/platform` reports, one line each; empty: "Nothing needs attention." |
| → "Backups" | Section with a table (last 14) and panel | superadmin | live | Kind, Started, Took, Size, Result (label); panel shows key, checksum, error |
| → "Cost per learner" | Section with Edit | superadmin | live | This month: fixed costs, variable costs, active learners, cost per learner, the model's figure for that size (§10.4); Edit → modal of money boxes "(US dollars)" for each fixed line (UX-15 money row, dollar sign) |
| → "Data breaches" | Section with a table, the page's main button "Report a data breach" | superadmin | live | Large modal in two steps (UX-05): step 1 date and time picker, four text areas; step 2 radio of three, then search with checkboxes or a text area; "Send notice to N people". Row panel: deadlines and "Mark as sent" for CERT-In, the Board's first notice and its 72-hour report |
| Platform settings (M21) → "Limits", "Unit prices", "Fixed costs", "Support commitments" | Sections of the one settings page (UX-11), each read-only with Edit → modal of ≤ 6 number boxes with units | superadmin | live | |
| Engagement column (M20/M23 screens) | Row label | teachers | as today | "Not recorded" for an under-18 outside an educational institution; never the word "minor" |

## 8. Server

Every function below runs its queries in a scope: a viewer's (`action()`), `withWorkspace`, or `acrossWorkspaces` in a file added to 02 §7.4's list in the same commit.

### 8.1 Limits and fairness (LCH-06)

| Name | File | Input → output | Errors | Notes |
|---|---|---|---|---|
| `limitWorkspace(workspaceId, kind)` | `lib/rate-limit.ts` | `'change'` → void | RATE_LIMITED with `retryAfterSec` | Uses `limit()` with `rl:ws-change:<ws>:<10 s window>`, max = 10 × the workspace's or the platform's `changesPerSecond`. Redis unreachable: logs `warn` and lets the change through, as `cache-handler.mjs:189-191` does for tag expiry (a fairness counter must not take the site down with Redis) |
| `action()` | `lib/action.ts` | — | as above | Calls `limitWorkspace(viewer.workspace.id, 'change')` after the permission check, unless the action is declared `{ attempt: true }`: autosave, hand-in, proctoring beats, code runs, section entry (`app/(attempt)/**/actions.ts`, the mobile attempt routes) |
| Mobile route builder | `lib/mobile/route.ts` | — | 429 with `Retry-After` (`lib/mobile/route.ts:35`) | The same call for POST, PUT and DELETE routes that are not attempt routes |
| `createUpload`, and `startVideo` for a lesson's video (M22b) | `app/(app)/actions.ts`, `lib/data/uploads.ts` | adds `{ uploadBytesToday, storage }` checks | VALIDATION with the J9 messages | `uploadAllowed()` (§10.3); on success `HINCRBY usage:<day>:<ws> uploadBytes <size>`; snapshots exempt (an attempt) |
| `fairPriority(queueName, workspaceId, now)` | `lib/queue.ts` | → priority 1…2,097,151 | — | `INCR fair:<queue>:<ws>:<window>` with `EXPIRE 1200`; `fairPriorityOf(count)` (§10.2). Every producer of a job that carries a workspace passes `{ priority }`. Without priority: sign-up and reset codes, single password links, breach notices, `finalizeLiveSession`, `gradeCode`, the schedulers' own runs |
| Worker metrics | `worker/jobs/*.ts` | — | — | `metrics: { maxDataPoints: 1440 }` on each `Worker`, for "completed in the last 10 minutes" |

### 8.2 Privacy (LCH-04)

| Name | File | Input (Zod) → output | Errors | Access · audit · jobs |
|---|---|---|---|---|
| `NOTICE_VERSION`, `NOTICE_ITEMS` | `lib/schemas/privacy.ts` | — | — | The itemised list shown and exported; each item names its module so off modules are not listed (01 §9 rule 3) |
| `recordConsent(userId, via, ip)` | `lib/data/privacy.ts` | → void | — | Called by sign-up, invitation, guest sign-up, checkout (M21) and `agreeToNotice`; log `security` `consent_given` |
| `agreeToNotice` | `app/(app)/actions.ts` | `{ adult?: true, agree: true }` | VALIDATION | the viewer; refused for an under-18 without a guardian |
| `startGuardianRequest` | `app/(auth)/signup/actions.ts` (and resend in `app/(app)/actions.ts`) | `{ bornMonth: 1–12, bornYear, guardianEmail }` | VALIDATION ("Ask a parent or guardian who is 18 or older." when the e-mail is the child's own) | queues mail `guardianRequest`, jobId `guardian-<childId>-<askedAt>`, no priority; limit `guardian` per child 3 an hour |
| `answerGuardianRequest` | `app/(app)/home/actions.ts` | `{ token, answer: 'give' \| 'refuse', adult: true }` | NOT_FOUND (expired or used token), FORBIDDEN (signed-in e-mail ≠ addressed e-mail) | token = `sealData({ uid: child, sv, purpose: 'guardian' }, ttl 7 days)` (`lib/auth/tokens.ts`); `give` writes the `guardian` consent; `refuse` schedules immediate erasure; audit `user.guardian_answered` |
| Guardian gate | `lib/auth/session.ts` `requireViewer`, `lib/action.ts` | — | FORBIDDEN "Your parent or guardian needs to agree first." | An under-18 with `guardian.status !== 'given'` sees only the profile and "My learning"; `loadViewer` adds `guardianPending` |
| `requestExport` | `app/(app)/profile/actions.ts` | `{}` | RATE_LIMITED (1 a day) | queues compute `exportPersonalData` `{ userId }`, jobId `export-<userId>-<IST day>` |
| `exportPersonalData` | `worker/jobs/privacy.ts` (new file in the compute worker's dispatch) | → xlsx at `platform/export/<userId>/<uuid>.xlsx` | — | `acrossWorkspaces`, filtered by the account id; sheets: Account, Consents, Workspaces, Courses and progress, Attempts (own saved answers and published scores; never keys), Attendance, Orders and invoices, Earnings and payouts, Support messages, Files (names and links). E-mails the link; `trashObjects` it with `deleteAfter` +7 days |
| `/api/files/platform/export/…` | `app/api/files/[...key]/route.ts` | — | 404 | Serves a `platform/export/<userId>/` key only to that user |
| `scheduleErasure`, `cancelErasure` | `app/(app)/profile/actions.ts` | `{ password }` / `{}` | VALIDATION (wrong password), CONFLICT (owner of a workspace) | raises `sessionVersion`; `erasures` row; log `security` `erasure_requested` |
| `erasureSweep` | scheduler `30 4 * * *`, compute | — | — | enqueues `erasePerson` per due row, jobId `erase-<userId>` |
| `erasePerson` | `worker/jobs/privacy.ts` | `{ userId }` | — | §10.7's plan, in a transaction per workspace; files through `trashObjects`; writes `member.erased` to each workspace's log; puts `platform/erasures/<userId>.json` (id and time only) for replay; marks `done` |
| `scripts/replay-erasures.ts` | `scripts/` | `--since <ISO time>` | — | After any restore: re-runs `erasePerson` for every `platform/erasures/` object newer than the dump |
| `sendBreachNotice` | `app/(platform)/platform/health/actions.ts` | the J12 fields | VALIDATION | superadmin; writes `breachnotices`; queues mail `breachFanout` (no priority) that pages recipients 500 at a time inside `acrossWorkspaces`; audit `breach.notice_sent` |
| Minor rules | `lib/data/engagement.ts` `addEngagement`, `app/api/beacon/route.ts` (focus), `app/(app)/actions.ts` (`proctor-snapshot`), `worker/jobs/compute.ts` `snapshotEngagement` | — | FORBIDDEN for a snapshot | `monitoringAllowed()` (§10.6) |

### 8.3 Support and payouts (LCH-05)

| Name | File | Input → output | Errors | Notes |
|---|---|---|---|---|
| `sendSupportMessage` | `app/(public)/support/actions.ts` (public) and `app/(app)/actions.ts` | `{ name?, email?, kind, message ≤ 5,000, workspaceId? }` | VALIDATION; RATE_LIMITED (`support-ip` 5 an hour; `support` per e-mail 3 an hour) | Computes the due dates (§10.5); mail receipt; mail to the support address |
| `listSupport({ status, kind, q, page })`, `getSupport(id)` | `lib/data/support.ts` | → rows, total | NOT_FOUND | superadmin; paginated 25 |
| `replySupport`, `resolveSupport`, `reopenSupport` | `app/(platform)/platform/support/actions.ts` | `{ id, text }` / `{ id }` | CONFLICT past 50 replies | first reply sets `firstReplyAt`; audit `support.replied`, `support.resolved` |
| `supportFigures(month)` | `lib/data/support.ts` | → four percentages and the median first reply | — | One `$group` on `{ createdAt }` |
| `payoutFigures(month)` | `lib/data/platform.ts` | → share of earnings paid within `payoutWithinDays` of payable; latest lateness | — | Reads M21's earnings by `payableAt`; live |

### 8.4 Usage, cost and health (LCH-07, monitoring)

| Name | File | Notes |
|---|---|---|
| Counters | `app/api/beacon/route.ts` (accepted video seconds → `videoSec`), `app/api/webhooks/live/route.ts` `left` (connected seconds of anyone, teachers included → `liveSec`), `worker/jobs/mail.ts` `sendMail` (→ `emails`), `action()` (→ `changes`) | `HINCRBY usage:<IST day>:<ws> <field> <n>`; never a record |
| `usageFlush` | scheduler `*/10 * * * *`, compute | Moves each hash into `workspaceusages` by `$inc` upsert and deletes the moved fields; at most 10 minutes of counts are lost with Redis |
| `addStorage(workspaceId, bytes)` | `lib/data/usage.ts` | `$inc` on `workspaces.storage.bytes`. Callers: every consuming action that accepts an upload key (size by `headSize`, in `lib/integrations/storage.ts` since M22b; a lesson's video from its record, `uploads.size`), the media, test-file and privacy workers (`uploadFromFile` now returns bytes), the live webhook on a finished recording (its file size), and `emptyTrash` (negative) |
| `trashObjects(keys)` | `lib/data/trash.ts` | Replaces `deleteObjects` at the 11 call sites: records `trashedobjects` with sizes (`headSize`), `deleteAfter` +30 days. `emptyTrash` (scheduler `0 4 * * *`) deletes due objects through the adapter and calls `addStorage(-bytes)` |
| `recountStorage` | compute job, jobId `recount-<ws>-<IST day>`; monthly scheduler `0 5 1 * *` per workspace; on demand from the panel | Lists `<workspaceId>/` with `ListObjectsV2` through a new adapter function `sumPrefix(prefix)`; sets `storage.bytes`; a difference over 1 % logs `error` `storage drift` (a missed call site); writes `backupruns` kind `storage-recount` |
| `workspaceCost(id, month)`, `platformCost(month)` | `lib/data/usage.ts` | `costOf()` and `costPerLearner()` (§10.4); active learners = accounts with `lastLoginAt` in the month (`lib/models/user.ts:30`; index `{ lastLoginAt: -1 }` added) |
| `GET /api/health` | unchanged | The load balancer's check: this process, MongoDB, Redis |
| `GET /api/health/platform?key=<HEALTH_KEY>` | `app/api/health/platform/route.ts` | 404 without the right key (constant-time compare). 200 `{ ok: true }` or 503 `{ ok: false, problems: [...] }`. Problems: a queue with `getWorkersCount() === 0`; waiting + prioritized above its threshold (mail 5,000, compute 2,000, media 50, sync 500) with nothing completed in 10 minutes; failed jobs in the last hour above 20; newest ok `database` run older than 26 h; newest ok `logs` run older than 26 h; error share above 1 % over 5 minutes (from `stats:req` and `stats:err` minute counters); a workspace over its storage warning; a support reply overdue; a breach deadline under 1 hour away |
| `onRequestError` | `instrumentation.ts` (new) | `INCR stats:err:<minute>`; `lib/action.ts` `settle()` counts the same for unexpected action errors; `action()` and the page shell count `stats:req:<minute>` |
| Security events | `lib/auth/sign-in.ts`, `lib/auth/session.ts`, profile and platform actions | `log.info('security', { event, userId, workspaceId?, ip })` for: `sign_in`, `sign_in_failed` (no e-mail logged), `password_changed`, `sessions_revoked`, `superadmin_entered`, `export_requested`, `erasure_requested`, `erasure_done`, `consent_given`, `consent_withdrawn`, `breach_notice_sent` |

### 8.5 Backups, logs and restore (LCH-03)

| Name | File | Notes |
|---|---|---|
| Backup target | `lib/integrations/storage.ts` | `uploadFromFile(key, path, type, target = 'app' \| 'backup')`, `downloadToFile(…, target)`; the `backup` client uses `BACKUP_S3_*`, which exist only on the backup host |
| `scripts/backup.ts` | new | `mongodump --uri $BACKUP_MONGODB_URI --readPreference=secondary --oplog --archive=<tmp> --gzip`; sha256; refuses above 4.5 GB until multipart exists (the 5 GiB single-PUT ceiling is to be verified, T0); uploads `db/<YYYY-MM-DD>.archive.gz`; writes `backupruns` |
| `scripts/restore.ts` | new | `--date`; downloads, checks the sha256, `mongorestore --archive --gzip --oplogReplay` into `--uri` of a **scratch** server (refuses the production host); prints counts per collection and the time taken; writes `backupruns` kind `restore-drill` |
| `scripts/ship-logs.ts` | new | Yesterday's Caddy access log and `journalctl` of the web and worker units, gzipped, to `logs/<host>/<date>/…`; writes `backupruns` kind `logs` |
| `ops/` (new folder, 02 §3) | `Caddyfile`, `aaksharkul-web@.service`, `aaksharkul-worker.service`, `aaksharkul-backup.service` + `.timer` (01:00 IST), `aaksharkul-logs.service` + `.timer` (00:30 IST), `journald.conf` drop-in | Caddy: origin certificate from Cloudflare, `X-Forwarded-For` set from `CF-Connecting-IP` with Cloudflare as the only trusted proxy, gzip and zstd, health-checked upstreams on `/api/health`, JSON access log rolled daily |
| Backup bucket rules | set once with Cloudflare's dashboard or API (T11) | Lock `db/` 35 days and `logs/` 365 days; lifecycle deletes `db/` after 36 days and `logs/` after 400 days; both in ordinary storage, as the first write of a month in Infrequent Access costs $9 (§12) |
| Build | `next.config.ts` | `deploymentId: process.env.DEPLOYMENT_VERSION`; the build runs once with `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` and the same output goes to every server (self-hosting guide lines 163–197) |

### 8.6 Isolation and load (LCH-01, LCH-02)

| Name | File | Notes |
|---|---|---|
| Suite on the real database servers | none new | `TEST_MONGODB_URI=<scratch user on the production replica set> npm run test:integration` before launch; the user may create and drop `lms_test_*` only by being used on a set holding no customer data yet (rehearsal, §13) |
| Route guard | `tests/integration/isolation.test.ts` (M19's) | Adds a table of every `app/api/**/route.ts` method (66 files today) with its two-workspace case; fails on a handler with no case, as M19's guard does for DAL exports |
| Probe | `tests/probe/isolation.spec.ts`, `playwright.probe.config.ts` | Against `PROBE_BASE_URL` with no web servers: signs in as probe member B, collects record ids from B's pages and the mobile API, signs in as probe member A (same e-mail domain, different workspace), requests each id by page, `/api/mobile/v1/*` and `/api/files/*`, and fails unless every one is 404 or empty. Also asserts no page has a `<script src>` from another origin (B5) |
| Probe schedule | `.github/workflows/probe.yml` | `schedule: '30 21 * * *'` (03:00 IST) and manual; secrets `PROBE_BASE_URL`, `PROBE_A_EMAIL`, `PROBE_B_EMAIL`, `PROBE_PASSWORD`; the probe workspaces are made by the superadmin, flagged hidden from the marketplace (M21) |
| `scripts/seed-load.ts` | changed | `--allow-host <name>` accepted only when it equals the URI's host and the database ends in `_load`; seals `{ uid, sv, ws }` (M19) |
| `tests/load/autosave.js` | new | 600 takers saving every 2 s (300 a second, `components/assessment-runner.tsx:91`) for 10 minutes, same thresholds |
| `tests/load/step.js` | new | `ramping-arrival-rate` over `pages.js`'s mix from 150 to 900 a second in steps of 150, 3 minutes each; reports the last step under the thresholds (the knee) |

### 8.7 Export and closing (LCH-08)

- `exportWorkspace` (the Owner) queues `worker/jobs/privacy.ts` `workspaceExport`: one `withWorkspace` pass, each collection in pages of 1,000, written as M24's Excel files (`write-excel-file`) and the stored files listed; the archive of files is made by the storage adapter's copy into `<ws>/workspace-export/…`; a `workspaceexports` row with its keys, 7 days.
- `closeWorkspace` sets `closing: { at, by, until }`; `cancelClosing` clears it; the nightly sweep suspends at `until` and schedules the erasure of §10.7 for 30 days later. Audit `workspace.closing`, `workspace.closed`.
- Settles §19 Q11 and W5.

### 8.8 Bounces and one sender record per workspace (LCH-09)

- **The service.** Amazon SES is the model's (`video-live-and-hosting-cost.md` §5): it reviews a sender at a 5 % bounce rate and may pause it at 10 %, and 0.1 % and 0.5 % for complaints. It offers **tenants**: a configuration set and a tenant for each workspace, at $0.005 a tenant a month and $0.005 per 1,000 e-mails, chosen by the SMTP header `X-SES-TENANT` ([SES tenants](https://docs.aws.amazon.com/ses/latest/dg/tenants.html), [prices](https://aws.amazon.com/ses/pricing/), read 17 Dec 2026). `lib/integrations/mail.ts` gains `createSender(workspaceId)` and adds the header from `MailSend.senderId`; the platform's own mail (sign-up, staff resets) has its own tenant.
- **Bounces and complaints** come by the service's notifications to `POST /api/webhooks/mail` (signed by the service; the adapter checks it), which writes a `suppressions` row `{ email, kind, at }` (platform-wide) and `bouncedAt` on that e-mail's memberships. The mail job skips a suppressed address and says so in the log; People shows it.
- **Paused tenant.** When the service pauses one workspace's tenant, that workspace's mail stops and the superadmin and the Owner are told; codes for its students go out through the platform's tenant, so nobody is locked out by a teacher's list.

## 9. Integrations

- **R2 (storage adapter):** `headSize(key)` is there since M22b; adds `sumPrefix(prefix)` (`ListObjectsV2Command` with `ContinuationToken`, summing `Size`), and the `backup` target; the command is in the installed `@aws-sdk/client-s3` 3.1149.0 (verify its input type in `node_modules/@aws-sdk/client-s3/dist-types/commands/` as T4's first step). `uploadFromFile` returns the size it already reads. R2 implements `ListObjectsV2` and lifecycle, not versioning (checked, §2).
- **Mail adapter:** unchanged; new templates `guardianRequest`, `exportReady`, `erasureScheduled`, `supportReceipt`, `supportReply`, `breachNotice` in `lib/domain/email-templates.ts` with tests.
- **No new vendor adapter.** The outside monitor polls our URLs; nothing calls it. A parent-identity token (DigiLocker) would be `lib/integrations/identity.ts`, blocked on §19 Q4.
- **Tools on hosts:** MongoDB Database Tools (`mongodump`, `mongorestore`, the version matching MongoDB 8.0), Caddy 2, k6 (M18 used 2.4.0), LiveKit's `lk`. Each version is recorded in 03 §1.1 in T12.

## 10. Rules and calculations

Pure functions in `lib/domain/`, each with its test file.

### 10.1 Ceiling window (`lib/domain/limits.ts`)

`changeWindow(nowMs) = floor(nowMs / 10,000)`; `changeMax(perSecond) = perSecond × 10`; `retryAfter(nowMs) = ceil((10,000 − nowMs mod 10,000) / 1000)`.
Vectors: perSecond 100 → max 1,000; the 1,001st change in a window is refused; at `nowMs` = 1,700,000,006,200, `retryAfter` = ceil(3,800 / 1000) = 4 (J9's "4 seconds").

### 10.2 Fair priority (`lib/domain/limits.ts`)

`fairWindow(nowMs) = floor(nowMs / 600,000)`; `fairPriorityOf(count) = min(max(count, 1), 2,097,151)`.
Vector: in one window A adds jobs a1, a2, a3, then B adds b1 → priorities 1, 2, 3, 1 → BullMQ runs a1, b1 (equal priority, added later), a2, a3. In the next window A's a4 gets priority 1 and runs before a2 and a3 if they still wait: a busy workspace's backlog yields to everyone's newer work, which is the fairness wanted. `fairPriorityOf(0)` = 1; `fairPriorityOf(3,000,000)` = 2,097,151.

### 10.3 Uploads and storage (`lib/domain/limits.ts`)

`uploadAllowed({ usedTodayBytes, sizeBytes, perDayGb, storedBytes, maxGb })` → `'ok' | 'day' | 'storage'`, with 1 GB = 1,000,000,000 bytes.
Vectors: used 49.2 GB, size 2 GB, per day 50 → `'day'`; used 0, size 2 GB, stored 1,999 GB, max 2,000 → `'storage'`; used 10 GB, size 2 GB, stored 100 GB → `'ok'`. Snapshots and attempt answers never reach this function (W4, D1).

### 10.4 Cost (`lib/domain/cost.ts`)

`readsOf(videoSec, segmentSec) = videoSec / segmentSec + videoSec / 3600 × 20` (20 playlist reads an hour, `video-live-and-hosting-cost.md` §1).
`costOf(usage, prices) = storageGb × storagePrice + readsOf(…) / 1e6 × readPrice + liveSec / 3600 × livePrice + emails / 1000 × emailPrice`, rounded half up to cents (`lib/domain/round.ts`).
`costPerLearner(fixed, variable, learners) = (fixed + variable) / learners`, to $0.001; `null` with no learners.
Vectors: one learner-month of the model — 21,600 s at 6 s segments → 3,600 + 120 = 3,720 reads → $0.0013392 (the note's $0.0013). Workspace of J10 — 50 GB → $0.925; 600 h → 372,000 reads → $0.13392; 40 h live → $0.16; 2,000 e-mails → $0.20; total $1.41892 → **$1.42**. Platform at the model's smallest size — fixed $125 (web 48, database 30, live 42, misc 5) + variable $9 (storage 5, notifications 4) over 1,000 learners → **$0.134**, the note's $0.13.

### 10.5 Due times (`lib/domain/support.ts`)

`replyDue = createdAt + replyHours`; `resolveDue`: complaint +30 days (E-commerce rule 4 "one month"), privacy + `privacyDays` (law: 90, Rule 14(3)), help and payout +7 days. Complaints also get `ackDue = createdAt + 48 h`; the first reply is the acknowledgement.
Vectors: a complaint at 2027-02-10 10:00 IST → reply due 2027-02-11 10:00, acknowledgement due 2027-02-12 10:00, resolve by 2027-03-12 10:00; a privacy request at the same time → resolve by 2027-03-12 10:00 (30 days). `onTime(firstReplyAt, replyDue)` is true when equal.
Payout: `paidOnTime(payableAt, paidAt, withinDays)`: payable 2027-03-01, paid 2027-03-08, within 7 → true; paid 2027-03-09 → false.

### 10.6 Age and monitoring (`lib/domain/privacy.ts`)

`isAdult({ month, year }, today)`: adult from the first day of the month after the 18th birthday month (no day is kept, so the safe side). Born 2009-01: on 2027-01-31 → false; on 2027-02-01 → true. Born 2009-12: on 2027-12-31 → false; on 2028-01-01 → true. A nightly step of `erasureSweep`'s job sets `adult = true` and drops `born` and `guardian` once true.
`monitoringAllowed({ adult, educationalInstitution })` = `adult !== false || educationalInstitution`.

| Signal | Adult | Under 18, educational institution | Under 18, elsewhere |
|---|---|---|---|
| Engagement counters and score (`engagement`) | recorded | recorded (Fourth Schedule Part A item 3) | not recorded; teachers see "Not recorded" |
| Live focus time (`kind: 'focus'` beacon) | recorded | recorded | ignored (204) |
| Camera snapshots (`proctoring`) | as the test says | as the test says | not taken; the lobby lists no camera |
| Full-screen and tab warnings | recorded | recorded | not recorded |
| Lesson progress, completion, attendance, attempts, marks | recorded | recorded | recorded: the teaching itself (assumption, §19 Q4) |
| Third-party scripts, ads, recommendations from behaviour | none exist | none | none; the probe asserts it |

### 10.7 Erasure plan (`lib/domain/privacy.ts` `erasurePlan`)

For each collection holding a person's data: `delete`, `anonymise` or `keep(reason)`. A unit test lists every model path that references an account (`ref` or a known name: `userId`, `studentId`, `actorId`, `createdBy`, `facultyIds`, `assistantIds`, `requestedBy`, `guardianId`) and fails when one has no entry, as M19's guard does for DAL exports.

| Data | Plan |
|---|---|
| Account | anonymise: name "Deleted person", e-mail `deleted-<id>@invalid`, no password, phone, GitHub or sign-in time; `status: 'erased'` |
| Memberships | delete; in a workspace with `evaluation` on and the person's marks locked: keep the roll number as part of the academic record |
| Enrolments, progress, engagement counters, notifications, devices, OTPs, guest grants, poll answers, reviews, certificates, support messages over 90 days old | delete |
| Attempts, attendance | delete; keep where the workspace's `evaluation` marks are locked |
| Files (answers, snapshots, profile pictures) | `trashObjects` (gone within 30 days) |
| Orders, invoices, earnings, payouts | keep: CGST Act section 36, 72 months (secondary) and TDS records |
| Audit rows | keep (append-only, `lib/models/audit-log.ts:3`); the actor resolves to "Deleted person" |
| Consents | keep, anonymised, as proof of what was agreed |
| Logs and backups | expire on their own: logs at 400 days, dumps at 36 days |

## 11. Security, privacy and abuse

- **Client IP.** Cloudflare appends to `X-Forwarded-For` (checked, §2), and `clientIp()` reads its first entry (`lib/rate-limit.ts:25-28`), so today a client can choose its own address and walk past every per-address limit. The origin accepts connections only from Cloudflare (firewall to Cloudflare's published ranges, or Cloudflare Tunnel, T12), and Caddy replaces `X-Forwarded-For` with `CF-Connecting-IP`. `clientIp()` does not change; AC-M26-17 proves it from outside. M25 must keep custom domains behind Cloudflare or the rule breaks (Depends on).
- **Status endpoint.** `/api/health/platform` answers 404 without `HEALTH_KEY` (≥ 32 random characters) and returns problem names, never record contents. `/api/health` stays minimal for the load balancer.
- **Least privilege.** The app's R2 token reaches the app bucket only; the backup token the backup bucket only and lives only on the backup host; locks on `db/` and `logs/` stop even that token from deleting them early. The backup database user reads and may insert only into `backupruns`.
- **Personal data in logs.** Security events carry ids and addresses, never e-mails, passwords, tokens or answers (03 §5.6). Logs live a year, then go.
- **Abuse.** A workspace inviting thousands of catch-all addresses and scripting changes meets the change ceiling; scripted page loads meet Cloudflare's per-address rules and, at worst, suspension (01 §6.1), which every request checks live (02 §8.3). Free video hosting meets the upload and storage limits. The support form has per-address and per-e-mail limits. A forged guardian answer needs the addressed e-mail's account. An erasure needs the password and waits 7 days, so a stolen session cannot delete an account at once.
- **Restore resurrects erased people** unless `scripts/replay-erasures.ts` runs; the restore runbook (03 §8) makes it a step, and AC-M26-19 tests it.
- **Children.** §10.6. Whether the parent's self-declaration is "verifiable" is counsel's call (§19 Q4); until then it is the method recorded in every guardian consent.

## 12. Performance and cost

- **Hot path budget.** The change ceiling adds one Redis `INCR` (and one `PEXPIRE` per window) to each Server Action; usage counting adds one `HINCRBY` to each accepted beacon, live leave, sent e-mail and action. At 300 requests a second that is under 600 Redis operations a second. Pages get nothing new.
- **Indexes:** every new query in §5 names its index; the new `users` index `{ lastLoginAt: -1 }` serves the monthly active count.
- **Worker:** export, erasure, recount, usage flush, breach fan-out and trash emptying all run in the worker, fairly (§10.2).
- **Log storage**, worked: an access line is about 500 bytes; 120 requests a learner a month (note §6) → 60 KB, about 6 KB gzipped; at 1,000,000 learners 6 GB a month, 72 GB for a year, at $0.0185 = **$1.33 a month**. Application logs are of the same order.
- **Dump storage**, worked with an assumption to be replaced by the rehearsal's measured size: 10 KB gzipped a learner → 10 GB a dump at a million learners × 36 kept = 360 GB × $0.0185 = **$6.66 a month**. Infrequent Access would save $3.67 a month on dumps and logs together and charge at least $9 for its writes (`infra/README.md` → What Cloudflare rounds up); at 1,000 learners it is inside R2's free 10 GB.
- **Storage recount**, worked with the note's 6-second segments and four renditions (about 2,407 objects an hour of video: 4 × 600 segments, playlists, original, frame): 10,000 hours → 24.07 million objects → 24,070 list calls → $0.11 a run; 60,000 hours → 144,420 calls → **$0.65 a run**, $0.65 a month at one run a month. M22's packaging decides the real count.
- **Cost per learner (LCH-02).** Web cost per learner = node price ÷ (requests a second the node holds × 2,592,000 × average use ÷ 120). The note's arithmetic with the laptop's 300 a second on a $48 node at 30 % use: 233 million pages a month, $0.21 a million (note §4). T14 replaces 300 with the measured per-node figure; T14 and the first full month fill the health page's "Cost per learner" from invoices and counters and set it against $0.13 / $0.020 / $0.013.
- **Database hosting, the costs to choose between** (§19 Q2): self-run on DigitalOcean droplets 3 × $63 = $189 at 100,000 learners and 3 × $252 = $756 at a million (note §6); DigitalOcean Managed MongoDB 8 GiB $121.80 per listed node (×3 if a three-node set is priced per node: $365.40) and 32 GiB $487.56 (×3: $1,462.68), with daily backups and 7-day point-in-time restore; Atlas from $56.94 (M10, "pre-production"), M30+ for production at an unretrieved price, and only beside servers in the same cloud region (M18 measured pages 15 to 20 times slower with the database 44 ms away, commit `ce78d77`). The note's $30 Flex line at 1,000 learners rests on a tier Atlas calls "ideal for development and testing".

## 13. Migration and rollout

1. **Rehearsal (before launch, production servers empty of customers).** Provision (T12) → `npm run db:indexes` → the 221-workspace load database `lms_load` on the production replica set (`--allow-host`) → T13's suite with `TEST_MONGODB_URI` → T14's runs from a temporary droplet beside the servers → drop `lms_load` and every `lms_test_*` → rotate `SESSION_PASSWORD` (signs out nobody: there are no users).
2. **Existing data.** `users.adult` stays null until J4; `workspaces.limits` empty (platform defaults); `storage.bytes` starts at 0 and the first `recountStorage` for every workspace sets it. The test server's database (Atlas `test`) is untouched: M26 writes nothing to it.
3. **Order of release.** Models and limits (dormant defaults far above the load) → fair queues → counters → privacy screens behind the notice version (J4 appears when `NOTICE_VERSION` is set) → backups and shipping → status endpoint and monitor → probe.
4. **Switching back.** Every collection change is additive. The ceiling's per-second default can be raised to 100,000 in settings without a deploy; fair priorities stop when producers pass none (one commit reverted); the notice modal stops when `NOTICE_VERSION` is unset. Erasures and sent breach notices cannot be undone, by design.

## 14. Tasks

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T0 | Verify what §2 could not: Caddy client-IP options, R2 single-PUT and multipart limits, DigitalOcean firewall and monitoring alerts, the chosen uptime service's checks and price | this file, 03 §1.1 | each fact cited with its page and date in `PROGRESS.md` | `M26(docs): verify the launch tools and limits` |
| T1 | New collections and changed fields | `lib/models/{consent,support-request,erasure,workspace-usage,backup-run,breach-notice,trashed-object}.ts`, `user.ts`, `workspace.ts`, `lib/schemas/{privacy,support,limits}.ts`, 02 §7.2, §3 | model guard (M19) passes; indexes build | `M26(models): consent, support, usage, backup and erasure records` |
| T2 | Change ceiling and upload limits | `lib/domain/limits.ts`(+test), `lib/rate-limit.ts`, `lib/action.ts`, `lib/mobile/route.ts`, `app/(app)/actions.ts`, attempt actions marked | §10.1, §10.3 vectors; AC-M26-11 | `M26(limits): a ceiling on each workspace's changes and uploads` |
| T3 | Fair queues | `lib/queue.ts`, every producer, `worker/jobs/*.ts` (metrics) | §10.2 vector; AC-M26-12 | `M26(queues): share the worker fairly between workspaces` |
| T4 | Usage counters, storage counting, trash, recount | `lib/integrations/storage.ts`, `lib/data/{usage,trash}.ts`, the 11 delete sites, the upload acceptors, beacon, live webhook, mail worker, `worker/index.ts` (three schedulers), `lib/domain/cost.ts`(+test; there since M22b with the price of storage) | §10.4 vectors; AC-M26-22, -23 | `M26(usage): count each workspace's storage, video, live and mail` |
| T5 | Notice, consent, age step, guardian | `lib/data/privacy.ts`, `lib/domain/privacy.ts`(+test), sign-up, invitation, guest and checkout steps, `lib/auth/{session,tokens}.ts`, `lib/action.ts`, mail templates | AC-M26-13, -14, -15 | `M26(consent): an itemised notice, consent and a parent's yes` |
| T6 | Monitoring rules for under-18s; education flag | `lib/data/engagement.ts`, `app/api/beacon/route.ts`, `app/(app)/actions.ts`, `worker/jobs/compute.ts`, `(platform)` panel section | §10.6 table; AC-M26-16 | `M26(children): no behavioural monitoring of children outside schools` |
| T7 | Export and erasure | `worker/jobs/privacy.ts`, `app/(app)/profile/actions.ts`, `app/api/files/[...key]/route.ts`, `scripts/replay-erasures.ts`, `erasurePlan` (+test) | AC-M26-18, -19 | `M26(rights): a copy of one's data, and deletion on request` |
| T8 | Security events, error counts, log shipping | `lib/auth/*`, `instrumentation.ts`, `lib/action.ts`, `scripts/ship-logs.ts` | lines appear; a day ships | `M26(logs): security events, error counts and a year of logs` |
| T9 | Status endpoint, health sections, breach tool | `app/api/health/platform/route.ts`, `lib/data/platform.ts`, `app/(platform)/platform/health/**` | AC-M26-10, -20 | `M26(health): one status for the monitor, and the breach tool` |
| T10 | Support and payout commitments | `app/(public)/support/**`, `app/(platform)/platform/support/**`, `lib/data/support.ts`, `lib/domain/support.ts`(+test), platform settings groups | AC-M26-06, -07 | `M26(support): published promises, measured` |
| T11 | Backups and restore | `scripts/{backup,restore}.ts`, storage adapter target, bucket locks and lifecycle | AC-M26-08, -09 | `M26(backups): nightly dumps in a locked bucket, and a timed restore` |
| T12 | Production servers | `ops/**`, `next.config.ts` (`deploymentId`), `lib/env.ts`, `.env.example`, `tests/setup.ts`, 02 §3, 03 §1.1, §8 (runbooks: deploy, restore, Redis loss, breach, rotation) | AC-M26-17; servers answer behind Cloudflare | `M26(ops): the production servers as files` |
| T13 | Isolation on the real servers | route guard, `tests/probe/**`, `playwright.probe.config.ts`, `.github/workflows/probe.yml` | AC-M26-01, -02, -03 | `M26(isolation): prove isolation on the real servers, every night` |
| T14 | Load and cost on the real servers | `scripts/seed-load.ts`, `tests/load/{autosave,step}.js`, `lk load-test` record | AC-M26-04, -05 | `M26(load): the bar, the knee and the cost per learner on the real servers` |
| T15 | UX audit | every screen; fixes in the files the audit names | AC-M26-25 | `M26(ux): every screen checked against 04-UX` |
| T16 | Walk the gate | `PROGRESS.md` | §3.3 ticked with evidence | `M26(launch): the launch gate, walked` |
| T17 | Export and close a workspace | `worker/jobs/privacy.ts`, `app/(app)/settings/actions.ts`, the sweep, `lib/models/workspace-export.ts` | J13; AC-M26-28 | `M26(leave): export everything and close a workspace` |
| T18 | Bounces and senders | `lib/integrations/mail.ts`, `app/api/webhooks/mail/route.ts`, `lib/models/suppression.ts`, `worker/jobs/mail.ts`, People's row | J14; AC-M26-27 | `M26(mail): one sender record per workspace, and bounces that stop` |
| T19 | The exam start on the real servers | `tests/load/exam-start.js` (M20b) against production | Gate A14 | `M26(exam-load): five thousand starts on the real servers` |

**T0.** No code. If a fact differs from this file, change the file before the task that uses it.
**T2.** The list of attempt actions is checked by a test that every action in `app/(attempt)/**/actions.ts` is declared `{ attempt: true }` and nothing else is.
**T4.** `headSize` costs one Class B read ($0.36 a million) per accepted upload or trashed object. A missed site shows as drift at the monthly recount; the recount's log line names the workspace.
**T5.** The notice text is the owner's and counsel's (§19 Q4); the code takes `NOTICE_ITEMS` and `NOTICE_VERSION` and ships with the version unset until the text is approved. The checkout's two ticks go into M21's form, not a copy of it.
**T11.** Run the first drill the day the first dump lands; record download, restore and verify times separately.
**T12.** Hosting follows §19 Q1 and Q2. Two web servers (one process per core, behind Caddy and a load balancer or DNS of Cloudflare's), the worker beside one of them, Redis primary and replica, the database per Q2, LiveKit as 03 §8.5. Rotation runbook for each secret.
**T14.** k6 from a droplet in the same data centre against the origin with the right `Host` (Cloudflare would see a flood), then a one-minute 50-a-second run through Cloudflare to check the path. `lk load-test` with 1 video publisher and rising subscribers per node until CPU reaches 70 %, recording subscribers per node against the note's derated 120 a core.
**T15.** Run `tests/e2e/ux.spec.ts` on every listed page at both sizes; walk 04-UX §1 by hand on every screen of 04-UX §6 and every screen M19–M26 added; fix or record each finding with the owner's approval (UX-34).

## 15. Tests

### 15.1 Unit

`lib/domain/limits.test.ts` (§10.1–10.3 vectors), `cost.test.ts` (§10.4), `support.test.ts` (§10.5), `privacy.test.ts` (§10.6 `isAdult`, `monitoringAllowed`; §10.7's completeness test over the models), `email-templates.test.ts` (the six new templates hold no token in plain sight and render the five breach items).

### 15.2 Integration

- **Two-workspace leak test for every new DAL function:** `workspaceCost`, `listSupport`, `getSupport`, `supportFigures`, `payoutFigures`, `platformCost`, `recordConsent`, `trashObjects`, `addStorage` — as a member of A, no value of B; the platform ones refuse a non-superadmin.
- Ceiling: 1,000 changes pass and the 1,001st is RATE_LIMITED with `retryAfterSec`; an autosave in the same window passes; Redis down → the change passes and a warning is logged.
- Fairness: with a real Redis, A's three jobs and B's one leave in the order a1, b1, a2, a3.
- Upload: the three §10.3 cases through `createUpload`.
- Consent: sign-up without the boxes is VALIDATION; with them a `consents` row with the version and address; J4's action for an old account.
- Guardian: an under-18 is FORBIDDEN on any action but the gate's; the parent's `give` opens the account; a token used twice, or by another e-mail, is NOT_FOUND / FORBIDDEN; `refuse` schedules erasure.
- Minors: no `engagementdailies` row, no focus seconds, a snapshot refused — unless the workspace is flagged.
- Export: the workbook has the listed sheets, the person's rows from two workspaces, no row of another person, no answer key.
- Erasure: after `erasePerson` the account is anonymised, enrolments and progress are gone, invoices and locked marks remain, each workspace's log has `member.erased`, the replay object exists; `replay-erasures` after restoring an older dump erases the person again.
- Support: due times stored; first reply sets `firstReplyAt`; the 51st reply is CONFLICT.
- Status endpoint: 404 without the key; 503 with each problem forced (no worker, old backup run, overdue reply).
- Route guard: fails when a new route handler has no case.

### 15.3 End to end (Playwright)

`tests/e2e/privacy.spec.ts`: J1, J2 and J3 with two browser contexts and Mailpit; J5 downloads the file; J6 schedules and cancels. `tests/e2e/support.spec.ts`: J7 signed out and signed in; J8 reply and resolve. `tests/e2e/ux.spec.ts` (M20) gains every M26 screen. `tests/probe/isolation.spec.ts` runs against the e2e build in CI too, with two seeded probe workspaces.

### 15.4 Load (k6, production servers)

`pages.js` at 300 a second for 10 minutes over the 221-workspace database; `beacon.js` with 3,000 watchers; `autosave.js` 600 takers; `step.js` from 150 to 900 a second (past the research's modelled 463). Thresholds as the scripts state. Record instance sizes, processes, CPU, the knee and `/api/health`'s `mongoMs`.

## 16. Acceptance criteria

| Id | Criterion | Checked by |
|---|---|---|
| AC-M26-01 | `npm run test:integration` passes with `TEST_MONGODB_URI` on the production replica set before launch | Command output in `PROGRESS.md` |
| AC-M26-02 | The probe workflow is green on 7 consecutive nights against production | GitHub Actions run list |
| AC-M26-03 | Adding a route handler without an isolation case fails the suite | A throwaway branch's run |
| AC-M26-04 | `pages.js` at 300 a second for 10 minutes on the production servers: p95 < 800 ms, < 0.5 % failed; `beacon.js` and `autosave.js` the same | k6 summaries |
| AC-M26-05 | The knee, the per-node rate and the cost per learner are recorded beside the model's figure | `PROGRESS.md`; `/platform/health` → Cost per learner |
| AC-M26-06 | `/support` shows the commitments of §5's `commitments` group, signed out, at 360×800 without scrolling to the main button | Open it |
| AC-M26-07 | A complaint shows reply, acknowledgement and resolve dues on `/platform/support`; replying records the first reply; the month's figures change | J7–J8 |
| AC-M26-08 | `backupruns` shows 7 nightly `database` and `logs` runs, each ok, each in the locked bucket | `/platform/health` → Backups; deleting one with the backup token fails with 409 |
| AC-M26-09 | A restore drill into a scratch server finishes, counts match the source at dump time, and its time is recorded | `scripts/restore.ts` output |
| AC-M26-10 | Stopping the worker makes `/api/health/platform` answer 503 within 2 minutes and the owner's phone alerts within 5 | Stop the unit |
| AC-M26-11 | A workspace's 1,001st change in 10 s is refused with J9's words; a test taker's autosave is not | Integration test and a scripted run on staging |
| AC-M26-12 | With one workspace's 200 queued transcodes, another workspace's first video starts after at most the one transcode in progress | Staging run with timestamps |
| AC-M26-13 | Every account-making screen shows the notice link and the two ticks; the notice lists only items of modules that are on | J1, guest link, invitation, checkout |
| AC-M26-14 | Every active account has a current `consents` row, or meets J4 at its next sign-in | Count query; sign in as an old account |
| AC-M26-15 | J2 and J3 pass; an unanswered request expires in 7 days | `privacy.spec.ts` |
| AC-M26-16 | For an under-18 outside a flagged workspace no engagement row, focus second or snapshot is stored; flagged, they are | Integration test; a DB query after a live class |
| AC-M26-17 | From outside, a request with a forged `X-Forwarded-For` is limited by its real address, and the origin refuses a connection that is not Cloudflare's | `curl` from a test machine: direct to the origin times out; through Cloudflare six wrong passwords give RATE_LIMITED whatever the header says |
| AC-M26-18 | J5 delivers a workbook with the person's data from every workspace and nothing of anyone else's | `privacy.spec.ts`; open the file |
| AC-M26-19 | J6 erases after 7 days by §10.7; a restore followed by `replay-erasures` erases again | Integration test; the drill |
| AC-M26-20 | A breach drill sends notices to a test list and shows both deadlines from the aware time | J12 on staging; the e-mails in Mailpit |
| AC-M26-21 | Yesterday's access and application logs are in `logs/` and cannot be deleted for a year | Bucket listing; a delete attempt returns 409 |
| AC-M26-22 | A workspace's panel shows month usage and an estimated cost matching `costOf()` on its counters | J10 |
| AC-M26-23 | `recountStorage` agrees with the counter within 1 % after uploads, replacements and deletions | Staging run |
| AC-M26-24 | No page served has a script from another origin | Probe assertion |
| AC-M26-25 | `tests/e2e/ux.spec.ts` passes on every listed page at 1366×768 and 360×800, and the hand audit has no open finding without the owner's recorded approval | Test output; `PROGRESS.md` |
| AC-M26-26 | A student who signs in for the first time at an address, by code or by ID, is asked the notice and the age step before anything else | `privacy.spec.ts` |
| AC-M26-27 | A hard bounce stops mail to that address and shows on People; one workspace's paused sender record stops no other's mail, and its students still get codes | Integration with the adapter mocked; a staging run |
| AC-M26-28 | An export holds every collection of the workspace and nothing of another; closing is refused while paid access runs, and can be undone for 30 days | Integration; open the file |

## 17. Validation checklist

- [ ] Walk Gate A (§3.3) and see the evidence of each line; the first paid sale waits for the last tick.
- [ ] Walk Gate B before 13 May 2027.
- [ ] Sign up as an adult and as a 16-year-old; agree as the parent from another browser; see the child's account open (UX: two ticks, no field pre-filled, the main button named "Create account").
- [ ] As an old account, sign in and meet "How we use your data"; agree.
- [ ] Download your data and open the file on a phone.
- [ ] Schedule your account's deletion; sign in again and keep it.
- [ ] Write to support signed out with a complaint; answer it from `/platform/support`; mark it resolved and undo once.
- [ ] Open a workspace's panel: usage and cost read sensibly; edit its limits in the modal; the values show "(platform default)" when cleared.
- [ ] Mark a workspace as an educational institution with a reason; see the audit entry.
- [ ] Stop the worker for 3 minutes: the phone alerts; start it: the alert clears.
- [ ] Read last night's backup run; restore it on the scratch server and note the time.
- [ ] Run a breach drill to your own two addresses; read both e-mails; mark the deadlines sent.
- [ ] Every screen of M26 at 1366×768 and 360×800: main information and main button without scrolling (UX-21), one main button (UX-25), no pill used as a control (UX-16), read-only first (UX-01).
- [ ] Export a workspace and open the file; close it, open it again the next day.
- [ ] Make an address bounce (the service's simulator): People shows it, and no more mail goes there.

## 18. Risks

| Risk | Mitigation |
|---|---|
| The load bar fails on cloud vCPUs, slower than the laptop | The step run finds the knee; add a web server (D3) before launch rather than lower the bar |
| A page-render flood from one workspace's many accounts | Cloudflare per-address rules (T0 verifies the plan's limits), the per-workspace change ceiling for writes, live suspension; the request counts on the health page show who |
| A storage call site misses `addStorage` | The monthly recount corrects it and logs the drift |
| Self-declared parental consent judged not "verifiable" | §19 Q4 before Gate B; the method is recorded on every consent so they can be asked again |
| An erased person comes back with a restore | `replay-erasures` is a runbook step and an acceptance criterion |
| Redis loss: queued jobs, counters and app sign-outs (`mobile-revoked:<jti>`) lost | Replica and AOF; counters lose 10 minutes at most; M21 and M22 sweeps re-derive money and video jobs from MongoDB (Depends on); the Redis-loss runbook drill in T12 lists what recovers |
| Fair priorities reorder a workspace's own jobs across windows | Every job is idempotent with a deterministic id (02 §11); nothing depends on order between jobs of one workspace |
| Locks make a mistaken backup or log undeletable for their period | That is their purpose; size is small (§12) |
| Being a processor for workspaces, not only a fiduciary | §19 Q4; processor terms in M21's terms if counsel says so |
| The research's $30 database line is a development tier | §19 Q2 prices the production options |
| Monitoring vendor unknown | §19 Q3; the status endpoint works with any monitor that checks a URL |

## 19. Open questions

| # | Question | Tag | Recommended answer | Blocks |
|---|---|---|---|---|
| Q1 | Where do the production servers run? | @owner | **Settled 17 Dec 2026 (D25): a mainstream host in Mumbai; Vultr, where the test server is.** Was: DigitalOcean Bangalore (BLR1): two Basic 4 vCPU / 8 GiB web servers ($48 each), the worker on one, Redis primary and replica; LiveKit on CPU-Optimized nodes. In India, beside the database, with bandwidth included (note §4) | T12, T14, Gate A4 |
| Q2 | Database: self-run, DigitalOcean managed, or Atlas? | @owner | **Settled 17 Dec 2026 (D26): Atlas, by the ladder of 02 §15.4.** Was: DigitalOcean Managed MongoDB in BLR1 at launch (backups and 7-day point-in-time restore included, beside the servers, no database administration); our nightly dumps on top; move to a self-run three-node set when its bill passes the self-run cost by more than the time saved. Costs in §12 | T11, T12 |
| Q3 | Which outside monitor? | @owner | Any service that checks two URLs every minute from more than one place and alerts by phone push and e-mail; the research priced none (note §7), so T0 compares two before choosing | T9's setup, Gate A6 |
| Q4 | For counsel: the platform's role (fiduciary for accounts and sales; processor for a workspace's teaching?); the notice text; whether a parent's self-declaration is verifiable consent under Rule 10; whether a coaching institute is an "educational institution"; whether progress, attendance and completion of a minor are "tracking"; the watermark's phone number in the notice | @owner | Ask before 13 Mar 2027 so Gate B has two months | Gate B, T5's text, T6's flag policy |
| Q5 | Ship the age step and the parent's consent before the first paid sale, as the research report advises? | @owner | Yes for checkout at least: a purchase by someone under 18 is a contract question before it is a DPDP one | T5's order |
| Q6 | The numbers to publish: support hours, reply time, privacy days, payout day; and publish last month's measured figures? | @owner | Monday–Saturday 10:00–19:00 IST; reply within 24 hours; privacy requests in 30 days; payouts every Wednesday for earnings past the 7-day window; publish measured figures after three months of data | T10's copy, Gate A10 |
| Q7 | Fairness defaults: 100 changes a second, 50 GB of uploads a day, a storage warning at 500 GB and a limit at 2 TB per workspace — acceptable as fairness rather than price caps (W4 promises none on live classes and tests)? | @owner | Yes; set the change ceiling to half the measured capacity after T14; storage costs $9.25 a month at 500 GB and $37 at 2 TB ($0.0185/GB) | T2, Gate A9 |
| Q8 | Dumps kept 36 days (erased data gone from backups in that time), or longer? A second copy of video originals ($0.01/GB-month in Infrequent Access: about $75 a month for 7.5 TB)? | @owner | 36 days; no copy of originals until files pass 1 TB | T11 |
| Q9 | Recovery targets? | @owner | Data lost at most 24 hours with dumps alone (minutes with the managed service's point-in-time restore); back within 4 hours | T11's drill pass mark |
| Q10 | CERT-In's 180 days of logs "within the Indian jurisdiction": does an R2 copy abroad suffice? | @dev (with counsel) | Keep 180 days on the India-hosted backup server's disk as well (journald and Caddy retention), which Q1's answer makes free | T8, T12 |
| Q11 | W5 promises a workspace's own export (and a way to leave); no requirement id builds it | @owner | Settled 17 Dec 2026: LCH-08, built here | — |
| Q12 | M21's platform settings: if M21 names them differently, M26's four groups follow M21's names | @dev | Follow M21 | T1 |
| Q13 | The notice modal of J4 cannot be closed with Esc (exception to UX-08) | @owner | Approve: it is a gate, with "Delete my account instead" as the way out | T5 |
| Q14 | 01 §7.5 has the console list storage per workspace from M19; nothing counts it before M26 | @owner | M19 shows "—" until M26's first recount. Since M22b the window shows the videos' part (VID-14) | — |
| Q15 | A school that makes IDs for children: is the school's own consent from parents enough, recorded as a tick when it makes IDs, or must each parent agree with us? | @owner (counsel) | The school's, recorded with the date and who ticked; a school is the "educational institution" of the Fourth Schedule | B11 |
| Q16 | Which mail service: Amazon SES with tenants, or another with the same separation? | @owner | SES: the cheapest, and tenants answer LCH-09 | T18 |
| Q17 | Close a workspace whose Owner cannot be reached? | @owner | Only after M19's transfer (WSP-18), never by the superadmin alone | — |
