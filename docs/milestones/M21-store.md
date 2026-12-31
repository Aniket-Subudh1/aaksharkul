# M21 · Store and marketplace

| | |
|---|---|
| Depends on | **M19**: workspaces (`slug`, `status`), memberships with the Student preset, `action({ input, can })` with `can` a permission, `'member'` or `'account'`, `platformAction` and `requirePlatform()`, `withWorkspace` and `acrossWorkspaces` (`lib/tenancy.ts`) with the allow-list of 02 §7.4, the account's optional `phone`, `otps.purpose`, `/switch`, `/learning`, the superadmin console `/platform`. **M19 T7b**: every workspace's address, sign-in there by code, the hop, `viewer.learner`. **M20b**: tests and test series that stand on their own, `testgrants`. **M20**: `brandOf`, groups, the `store` module in `lib/schemas/modules.ts` and `requireModule`, a course with one open run, the publish checklist, course completion (SMP-08), the side panel of UX-12 and `tests/e2e/ux.spec.ts`. **M18**: the speed rules (02 §6) |
| Requirements | STO-01, STO-02, STO-03, STO-04, STO-05, STO-06, STO-07, STO-08, STO-09, STO-10, STO-11, STO-12, STO-13, STO-14, STO-15, STO-16, STO-17, STO-18, STO-19, STO-20, STO-21, STO-22 (Should) |
| Decisions | D12 (platform is the seller; it replaced D7), D13 (5 % own link or coupon, 20 % marketplace), D15 (the phone asked at checkout feeds the watermark), D18 (a workspace's pages are on its free address), D19 (a buyer signs in with a code), D21 (our company stays the seller, said where they pay), D22 (100 students by hand are free), D23 (the phone is shared only if the student agrees), D1 (orders and earnings are records, always live) |
| Cases | `05-CASES.md` §6 (M1 to M12), §9 (G1 to G4), S16, S17, B7, B10 |
| Modules | `store` (registered by M20): permissions `store.manage`, `store.sales`, `store.payouts`; menu item **Earnings**; course tab **Selling**; settings section **Selling**; jobs `storeSweep`, `courseCertificate` |
| Permissions | `store.manage`, `store.sales`, `store.refund`, `store.payouts` and `members.contact` take effect (keys from M19, 01 §7.2). No new key |
| Collections | New, tenant-owned: `listings`, `orders`, `coupons`, `earnings`, `payouts`, `payoutAccounts`, `reviews`. New, platform-wide: `invoices`, `documentCounters`, `complaints`, `platformSettings`. Changed: `lessons` (+`preview`, +`hiddenByPlatform`), `enrollments` (+`orderId`, +`source`, +`accessUntil`, +`certificate`), `testgrants` (+`orderId`, +`accessUntil`), `memberships` (+`phoneShared`), `workspaces` (+`handLimit`, +`studentsKeep`), `users` (+`phone`, +`state`), `settings` (key `store`), `auditlogs` (new actions) |
| Routes | New, public `(public)`, on a workspace's address: `/` (the workspace's page), `/c/[slug]` (a course, a test or a series on sale), `/c/[slug]/buy`, `/report`. New, public, on the main site: `/explore`, `/pay/[ref]`, `/legal/terms`, `/legal/teachers`, `/legal/refunds`, `/legal/privacy`, `/legal/contact`; route handlers `/explore/go/[listingId]`, `/api/webhooks/payments`, `/api/covers/[listingId]`, `/api/previews/[lessonId]`. New, `(app)`: `/earnings`, `/courses/[offeringId]/selling`, `/purchases`. New, `(platform)`: `/platform/selling`, `/platform/orders`, `/platform/payouts`, `/platform/complaints`. Changed: `proxy.ts`, `/v/[code]`, `/learning` (certificate link), `/api/files/[...key]` (purposes `invoice`, `certificate`, `payout-file`), the course Overview checklist, M19's suspend and restore actions. Removed: — |
| Packages | — The gateway is reached with `fetch`; signatures use `node:crypto`; bank details are sealed with the installed `iron-session` |
| Env vars | Added: `PAYMENTS_KEY_ID`, `PAYMENTS_KEY_SECRET`, `PAYMENTS_WEBHOOK_SECRET`, `PAYOUT_DETAILS_PASSWORD`; `PAYMENTS_API` (T21: the gateway's address, set only by the browser tests). Removed: — |
| Components | `listing-card` (`ListingCard`, `ListingCover`, server: `/explore`, `/` on an address, the page that sells, the checkout, `/pay/[ref]`); `public-foot` (`PublicFoot`: the two public layouts); `pay-button` (`PayButton`, client boundary: `/pay/[ref]`). Uses M20's side panel |

## 1. Goal

A teacher who has made a course in M20 sets a price (or makes it free), writes a one-line summary, ticks a few free preview lessons and publishes a course page. The page is on the teacher's own address and carries their brand; the course also appears in a marketplace of every workspace's published courses, on our site, with search. A test or a test series is sold the same way, with or without courses (STO-15). A learner opens the page, gives an e-mail, confirms the code sent to it, gives a name, a phone number and a State, and pays by UPI or card on one page that names our company as the seller. The learner is enrolled at once, gets a GST invoice issued by Aaksharkul, can rate the course, can ask for a refund within the refund window, and gets a certificate with a public check page when they finish.

Aaksharkul is the seller (D12). For each sale it records the GST, its fee (5 % when the learner came by the workspace's own link or coupon, 20 % otherwise, D13) and the workspace's share, to the paisa, in a ledger that is only ever added to. After the refund window the share is due; each week the superadmin prepares the payouts, downloads one bank file, pays it from the company's bank and marks each payout paid with the bank's reference. The workspace sees its orders, refunds, earnings and payouts on one page and keeps its bank account there.

At the end of M21 the store can take real money lawfully once the owner has supplied the seller's legal details, the policies and a chartered accountant's confirmation (§19). Until every one of those is filled in, the store refuses to open: no course can be published for sale and no checkout starts. Nothing in this file presents a tax rate, an invoice rule or a legal duty as settled where the research does not.

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| R7 | "we need a feature like udemy aswell we we can sell the courses for the teachers" | A marketplace across workspaces (STO-03) and public course pages (STO-02) |
| R6, 01 §9 rule 6 | "so many forms to fill in this lms makes it very wierd"; about eight fields at most | Checkout asks a new learner for 4 details, a code and one tick (J2); a signed-in learner types nothing new (J3) |
| D12 | "Platform is the seller": the platform invoices, pays the workspace on a schedule, carries refunds; 18 % GST on every sale; tax deducted on payouts; a chartered accountant confirms before the first sale | Orders, invoices and credit notes in the platform's name; a ledger and manual payouts; a settings gate that keeps the store closed until the accountant's confirmation is recorded (§10.11) |
| D7 | "Platform collects, auto-splits" | Replaced by D12. Automatic splitting stays out (01 §10.2); every order records `seller: 'platform'` so a split later is a new value, not a new shape (research report, "seller-of-record field") |
| D13 | No fixed fee; 5 % own link or coupon, 20 % marketplace; the gateway's charge is the platform's cost; each sale records where it came from | `splitSale` (§10.1) with the vectors of 01 §8; `saleSource` (§10.3) |
| D15 | Watermark with the learner's name and phone number | The phone is asked at checkout and stored on the account; a workspace sees it only if the learner ticked to share it (D23) |
| D1 | Records are always live | Orders, earnings, payouts, refunds and reviews are read live; only public listing pages are cached (02 §6.2) |
| D18, D21 | Every workspace has a free address; "Our company for now" | A workspace's pages and its checkout are on its address; our company is named as the seller where the learner pays and on the invoice; the marketplace and the legal pages are on the main site |
| D22 | "Free up to 100 by hand" | STO-19, §10.14 |
| D23 | "Yes, if the student agrees" | STO-20: a tick, off at first |
| Razorpay and third parties' guides, read 17 Dec 2026 | A live payment from a site that is not registered with the account is refused ("website does not match registered website"); each further site is added and reviewed one at a time ([Zoho](https://help.zoho.com/portal/en/kb/forms/user-guide/faqs-frequently-asked-questions/payment-field/articles/why-do-i-see-payment-blocked-as-website-does-not-match-registered-website-s-while-making-payment-via-razorpay), [GoHighLevel](https://help.gohighlevel.com/support/solutions/articles/155000002559-how-to-integrate-razorpay-within-the-crm)). Whether a sub-domain is covered by its parent is not documented | Addresses appear in an instant and own domains come in M25, so the gateway's window opens in one place only: `/pay/<ref>` on the main site |
| The IT Rules as changed on 20 Feb 2026 (`05-CASES.md` §9, read through a law firm's note) | Take down within 3 hours of an order, 2 hours for an intimate image; settle a complaint in 7 days, 36 hours when it is about unlawful content | STO-21, §10.10 |
| `payments-tax-and-law-india.md` §1 | Razorpay: 2 % on domestic cards, UPI, net banking, wallets; 18 % GST on the fee; standard settlement T+2 | The gateway charge on Rs 499 is Rs 9.98 + Rs 1.80 = Rs 11.78 (01 §8); recorded per order from the gateway's own figure, not computed |
| same §2 | RBI Payment Aggregator Directions (15 Sep 2025): third-party payout only above Rs 40 lakh turnover; refunds go to the original payment method (para 10(f)); merchants may not store card credentials | No split; refunds only through the gateway to the original method; no card data touches our servers (the gateway's checkout collects it) |
| same §3 | 18 % GST on commercial online courses; the platform registers as an e-commerce operator whatever its turnover | `GST_BPS = 1800` stored on every order; the GSTIN is a required seller setting |
| same §4, §8(b) | As seller, payouts attract TDS "at the far higher professional/royalty rate (rate not sourced)" | The TDS rate is a superadmin setting that must be confirmed before any payout (§10.7); no rate is written here |
| same §5 | Rule 4: legal name, address, grievance officer; acknowledge in 48 hours, resolve in one month; explicit consent; no cancellation fee. Rule 5: seller details, refund and cancellation terms, payment modes, ranking parameters. Rule 6: written contract with the platform | `/legal/contact` with the seller and grievance officer; a complaint form with an immediate acknowledgement and a due date one month on; a consent tick at checkout; teacher terms accepted before the first publish; the ranking rule printed on `/explore` |
| same §6 | DPDP duties start 13 May 2027 | M21 collects only what a sale needs (§11.4); the age gate and parental consent stay with LCH-04 (M26), asked in §19 |
| same §9 | Nine points for the chartered accountant | Each is an `@owner` question in §19 with what it blocks |
| same §10 | UPI fee conflict on Razorpay's page (2 % and "zero MDR") | The platform's margin is shown from the fee the gateway reports per payment, so the conflict resolves itself in the data |
| `creator-and-coaching-market.md` §2 | Graphy: minimum Rs 10 a sale; Topmate: 10 % own link, 20 % marketplace, plus at least 2 %; Udemy: instructors keep 37 % of organic and 97 % of own-coupon sales | No minimum fee: on a Rs 49 own-link sale the fee is Rs 2.08 (§10.1); the 5 %/20 % pair is Topmate's shape at half its own-link rate |
| same §3, §6 gaps 7–8 | Support that stops after payment; only Exly publishes a payout time | The payout schedule and refund window are published on `/legal/refunds` and the Earnings page, from the settings |
| same §5 | Learners pay about Rs 400–600 a course, Rs 2,000–5,000 for a year's live batch | A price ceiling of Rs 50,000 loses no realistic sale and keeps every invoice under the Rs 50,000 address rule (§10.2) |
| `product-and-usability-evidence.md` §5 | Five reviews make a purchase 270 % more likely than none; the lift levels off after about five; all-five-star ratings breed scepticism. Bundles and instalments: vendor evidence only. Udemy refunds within 30 days, with denials after heavy use | Reviews from buyers only, shown with their count; "Highest rated" lists only courses with at least 5 ratings; no bundles or instalments (01 §10.2) |
| same §4 | Baymard: most checkouts need about 8 fields; fields hurt more than steps | One checkout page in two short steps, no modal inside it (04-UX §1 exceptions, UX-06) |
| `multi-tenant-architecture-and-roles.md` §6, §7 | Atlas Search co-located under 2 M documents; on Community Edition you run `mongot` yourself; marketplace listings as a platform-level collection | A MongoDB text index on `listings` first (§12.3); a search engine only past the trigger in §19 |
| `2026-12-product-and-architecture.md`, money section | Attribution between link and marketplace "is not researched"; "write down … how a sale is attributed"; a written teacher contract; ranking terms disclosed | The attribution rule (§10.3) and its window are `@owner` questions; teacher terms (`/legal/teachers`) |
| Razorpay docs, read 16 Dec 2026: Orders API | `POST /v1/orders`, Basic auth; `amount` in paise, at least 100 for INR; `receipt` at most 40 characters and unique; `notes` at most 15 pairs; status `created`, `attempted`, `paid` | Price floor Rs 1 for paid courses; our order code is the `receipt` |
| Razorpay docs: Standard Checkout | Handler returns `razorpay_payment_id`, `razorpay_order_id`, `razorpay_signature`; `hmac_sha256(order_id + "\|" + payment_id, key_secret)` with the order id from our own server | `verifyCheckout` (§9); the browser's ids are never trusted alone |
| Razorpay docs: Hosted Checkout | A redirect page; "We do not support EMI, Offers and UPI intent on Hosted Checkout" | Standard Checkout is used: UPI intent matters on Android phones (01 §4.4) |
| Razorpay docs: webhooks | `X-Razorpay-Signature` = HMAC-SHA256 of the raw body with the webhook secret; `x-razorpay-event-id` unique per event; at-least-once delivery; a 2xx within 5 seconds; retries with backoff for 24 hours, then the webhook is disabled; events may arrive out of order; `payment.failed` can be followed by `payment.captured` (UPI retries) | Signature checked in the adapter; transitions that only move forward, so duplicates and replays change nothing; a sweep that asks the gateway for orders its webhooks missed (§8.4) |
| Razorpay docs: capture settings | Auto-capture is the default; authorised payments not captured within 3 days are refunded automatically; late authorisation affects under 0.5 % of payments | An order still unpaid after 3 days is `failed`; a payment arriving later is still honoured |
| Razorpay docs: refunds | `POST /v1/payments/{id}/refund`; `X-Refund-Idempotency` header; `pending`, `processed`, `failed`; "within 5-7 working days"; no normal refund on a payment over 6 months old | Refunds carry our order code as the idempotency key; the screens promise 5–7 working days; the superadmin cannot refund an order older than 6 months through the gateway (§10.6) |
| Razorpay docs: payment entity | `fee` is "Fee (including GST) charged by Razorpay", `tax` the GST in it; the unit is not stated (a sample shows `fee: 2` on `amount: 100`) | Stored as paise after verifying the unit in test mode (T5 step 1) |
| CGST Rules 2017, CBIC compiled copy of 1 Jun 2021 (read 16 Dec 2026; later amendments not checked) | Rule 46: (b) a consecutive serial number of at most 16 characters, letters, digits, `-` and `/`, unique for a financial year; (e)–(f) an unregistered recipient's name, address and State are required from a taxable value of Rs 50,000; (g) the code of the service; (n) place of supply on inter-State supplies; (q) a signature, not required on an electronic invoice (proviso, Notification 74/2018). Rule 47: within 30 days of the supply. Rule 48(2): "ORIGINAL FOR RECIPIENT". Rule 53(1A): a credit note's particulars | The invoice fields and number series of §5.8 and §10.5. Every one of them stays for the accountant to confirm (§19) |

**Facts from the code that this milestone relies on:**

- A run's lessons belong to the run, not the course (`lib/models/lesson.ts:13`); the course has its own text index already (`lib/models/course.ts:96`), and MongoDB allows one text index per collection. So listings get their own collection (§5.1).
- A run's cover is `Offering.coverKey` (`lib/models/offering.ts:57-58`), uploaded as `offering-cover` (`lib/schemas/uploads.ts:27-32`).
- A run holds at most 1,000 enrolments, dropped ones included (`lib/schemas/structure.ts:413-415`); the roster reads them whole (`lib/data/classroom.ts:697-710`) and the enrol action refuses past the cap (`app/(app)/courses/actions.ts:186`). This caps the buyers of one course (§18, §19).
- Enrolment is a unique `{ offeringId, studentId }` pair with `active` or `dropped` (`lib/models/enrollment.ts:21-33`).
- The lesson tree is cached per run with the `content:<offeringId>` tag (`lib/data/content.ts:46-49`); a learner sees only published lessons (`lib/data/content.ts:117-120`).
- `/api/files` answers nothing without a session (`app/api/files/[...key]/route.ts:51-54`), so covers and previews need public routes of their own.
- `proxy.ts:19` lets only `login`, `forgot-password`, `reset-password`, `t/`, `v/`, `m/`, static files and `api/` through signed out.
- Webhooks: raw body, signature in the adapter, a small idempotent write or a job, 200 for what should not be resent (`app/api/webhooks/live/route.ts:13-14`, `:101-117`; `app/api/webhooks/github/route.ts:12-31`; `lib/integrations/github.ts:157-161`).
- Guest codes: six digits, HMAC bound to the e-mail and a context id, 10 minutes, 5 tries counted before the check (`lib/auth/otp.ts:7-22`; `app/(auth)/t/[token]/actions.ts:107-132`, `:209-244`).
- Sealed tokens with a time to live (`lib/auth/tokens.ts:23-25`); rate limits (`lib/rate-limit.ts:8-23`); sign-in limits 5 per e-mail and 30 per IP in 15 minutes (`lib/auth/sign-in.ts:21-24`).
- Certificates: codes of 10 characters from 32 (`lib/domain/test-files.ts:5-11`), `pdfSafe` (`:27-36`), drawn with pdfkit and a QR code to `/v/<code>` (`worker/jobs/test-files.ts:328-415`), given once by a conditional update (`:614-624`), checked publicly from the record as it is now (`lib/data/results.ts:225-260`, `app/(auth)/v/[code]/page.tsx:22-86`).
- Rounding: `roundHalfUp` guards binary noise (`lib/domain/round.ts:1-7`); money in M21 never touches floating point (§10).
- Jobs: deterministic ids, `queueRecompute` (`lib/queue.ts:171-184`); the mail fan-out pattern (`worker/jobs/mail.ts:26-45`); schedulers (`worker/index.ts:20-49`).
- Audit entries are append-only (`lib/models/audit-log.ts:3`, `lib/audit.ts:16-18`).
- Cache tags and their expiry from the worker (`lib/cache-tags.ts:8-36`); `cacheLife` profiles `screen` and `facts` (`next.config.ts:23-28`).
- Security headers include `Permissions-Policy … payment=()` (`next.config.ts:13`), which the gateway's checkout may need relaxed on one page (T5 step 1).

## 3. Scope

### In

| Id | Built as |
|---|---|
| STO-01 | A listing per course: price or free (required), an optional summary of at most 160 characters, the run's cover (optional, M20), free preview lessons chosen from the run's published lessons (§5.1, §7.3) |
| STO-02 | On the workspace's address, `/` and `/c/[slug]`, readable signed out, cached and safe for a CDN (§7.1) |
| STO-03 | `/explore`: published listings of active workspaces, newest or highest rated, with a text search (§7.1, §12.3) |
| STO-04 | One checkout page; Razorpay Standard Checkout behind `lib/integrations/payments.ts`; the buyer signs in with an e-mailed code, as any student on that address (§4 J2–J3, §9) |
| STO-05 | `markPaid` and `fulfilOrder` move only forward and are called by the browser's return, the webhook and a sweep; any order, any number of times (§8.3, §10.4) |
| STO-06 | An invoice per paid sale in the platform's name, its own number series, a PDF from the worker; a credit note for each refund (§5.8, §10.5) |
| STO-07 | Coupons per workspace; the workspace's address is its own link, and an arrival from the marketplace is marked; `source` on every order (§10.3) |
| STO-08 | An `earnings` line per sale and per refund: amount, GST, taxable value, fee, share, payable date (§5.4, §10.1) |
| STO-09 | A learner's refund inside the window; the superadmin's at any time with a reason; both reverse the enrolment and the earning (§10.6) |
| STO-10 | `/platform/payouts`: prepare the week's payouts and their bank file in the worker; mark each paid or failed (§10.7) |
| STO-11 | One rating and review per buyer and course; held when it carries a link or a number; reported reviews moderated by the superadmin (§10.9) |
| STO-12 | A completion certificate for every learner who completes a course in a workspace with `store` on; checked at `/v/<code>` (§8.4) |
| STO-13 | `/legal/*`: seller details, learner terms, teacher terms, refund and cancellation policy, privacy notice, grievance officer, a complaint form acknowledged at once (§7.1) |
| STO-14 | `/earnings`: Sales, Payouts, Coupons and Bank account (§7.3) |
| STO-15 | A listing names a course, a test or a series; buying a test or a series makes a grant (M20b §5.3) instead of an enrolment |
| STO-16 | **How long can they use it?**: always, a number of days from buying, or until a day (§10.13) |
| STO-17 | A student who paid is not removed before a refund; suspending a workspace asks what happens to its students (§8.7) |
| STO-18 | **Refund** on a sale for someone with `store.refund`, until the payout has taken it; a learner's own request is refused once a paid test was started (§10.6) |
| STO-19 | Up to 100 students who did not buy here (§10.14) |
| STO-20 | A tick at checkout and in Profile shares the phone number with that workspace only; People shows it to whoever holds `members.contact` |
| STO-21 | **Report this page** on every address; the platform hides a lesson, a page or a workspace at once; the IT Rules' times counted and shown (§10.10) |
| STO-22 | A tick at checkout, **This is for someone else**, then their e-mail or their ID there |

### Out

| Out | Why |
|---|---|
| Automatic splitting of a payment | Closed below Rs 40 lakh of turnover (D12; 01 §10.2) |
| Instalments and EMI, bundles, subscriptions, affiliates, abandoned-checkout messages | Only vendor evidence (01 §10.2; `product-and-usability-evidence.md` §5) |
| Partial refunds | STO-09 reverses a sale whole; nothing asks for part refunds |
| Sales to learners outside India | OIDAR and export treatment unanswered (`payments-tax-and-law-india.md` §3, §9); §19 Q5 |
| Automated payouts through a payout API | The bank file is enough at launch (02 §13); a payout API is a later change behind the same adapter |
| An export of a teacher's courses, students and sales | Recommended by the research report (gap 5) but not in the register; §19 Q22 |
| Opting a course out of the marketplace, per-workspace fee rates, more than one run sold per course | Not in STO-01–14; §19 Q19, Q20; runs to choose from come with batches (M23) |
| The teacher's own payment account | D21: our company is the seller for now. §19 Q29 keeps the option for paid plans |
| A search engine | The text index first (brief); the point where one is needed is §19 Q21 |
| The age gate and parental consent | LCH-04 (M26); the research asks for them before the first paid sale, §19 Q8 |
| Replies to reviews, messages between teacher and learner, a learner count on the page | Not asked for |
| WhatsApp and SMS from the platform | 01 §10.2; every message here is e-mail or in-app |
| Paid DRM | D15, later |

## 4. Journeys

Typed entries are counted per person. Words in quotes are the exact screen words. Every screen follows 04-UX; §7 gives each one's pattern and controls.

### J1 · A teacher puts a course on sale (`store.manage`; 1 typed entry, 2 with the optional summary)

M20 counts 7 typed entries from sign-up to a published course and leaves M21 one more before "a course on sale", to stay under 10 (01 §9 rule 8; M20 §4.1 and its §19 Q6). So the price is the only thing M21 requires a teacher to type; the summary, the cover and the previews are optional and shown as such.

1. On the course, with `store` on, M20's checklist (`getCourseChecklist`) gains "Set a price or make it free", "Publish the course page", and the optional "Write a short summary (optional)" and "Choose free previews (optional)". M20's own "Add a cover picture (optional)" stays. Each step's button opens the place below.
2. Tab **Selling**. Section **Course page** shows "Not published", "Price: Not set", "Summary: None (optional)", "Web address: asha-physics.aaksharkul.com/c/physics-basics" and **Edit**.
3. **Edit** opens the modal "Course page": **Pricing** (radio: "Free" · "Paid"); with Paid, **Price (rupees)** ("₹" before it, "From ₹1 to ₹50,000, GST included") (1); **How long can they use it?** (radio: "Always", chosen; "For a number of days"; "Until a day"); **Summary (optional)** ("One or two sentences that tell a learner what they will be able to do.", up to 160 characters) (optional 2); **Web address** (prefilled from the title; "Letters, numbers and hyphens"). Button **Save changes**. Error beside Price: "Enter an amount from ₹1 to ₹50,000, like 499."
4. Section **Free previews**: "Anyone can watch these before buying. Pick a short lesson that shows how you teach." A lesson becomes one from its row menu on the Lessons tab (**Make free preview**); here each has **Remove**. Empty: "No free previews. Choose one from a lesson's menu on the Lessons tab."
5. The cover is the course's cover (M20). Without one, the page and cards use the course's colour tile (`components/course-cover.tsx`, `coverTone`).
6. **Publish course page** (the tab's main button). The first time in a workspace, a small modal "Teacher terms" shows the terms' first lines, a link to read them in full, and the checkbox "I accept the teacher terms". Button **Accept and publish**. If the store is not open yet: "Selling opens soon. Your course page is ready and will go live when it does." (nothing published). If the price is not set: "Set a price or make the course free first." If the course itself is a draft: "Publish the course first (Overview → Publish course)."
7. Published: the section shows "Published · Live in the marketplace" and section **Your link**: "Share this link. Sales on your own address cost you 5 %; sales our marketplace brings cost 20 %." with the link `asha-physics.aaksharkul.com/c/physics-basics` and **Copy link**.
8. **Unpublish course page** (secondary): Undo for 10 seconds, then the page reads "This course is not on sale right now." Enrolled learners keep their access.
9. A test and a test series have the same **Selling** screen (M20b), with the same fields, less the previews. A workspace with only tests sells them so. As built (T20e): the button **Selling** in the head of a test's builder (a test on its own, never a course's quiz) and of a series's page, for whoever runs it and holds `store.manage` where `store` is on, opens `/tests/<id>/selling` or `/tests/series/<id>/selling`. All three are one component, `components/selling.tsx`, which says "test" or "series" wherever the course's says "course".

### J2 · A new learner buys through the teacher's link (7 entries since M26 P6, plus a coupon if they have one)

1. The learner taps the link on Instagram: `asha-physics.aaksharkul.com/c/physics-basics`, in Asha's colours, with her logo.
2. The course page: cover, title, teachers, "4.6 out of 5 · 23 ratings" (or "New course"), the summary, **What you will learn** (the run's modules and lesson titles, previews marked "Free preview" with a play button), price "₹499 (GST included)", reviews, and the main button **Buy for ₹499**. A free preview plays in place without signing in.
3. **Buy for ₹499** opens the checkout page "Buy Physics Basics". Step 1: **E-mail** (1), button **Continue**; then "We sent a 6-digit code to l•••@example.com." with **Code** (2), button **Confirm**. It is the address's own sign-in (M19 §8.9) with one difference: buying is how one joins, so it lets in a new person also where only added people may join. Nothing is said of an account, known or not; no password is asked of anybody.
4. Step 2, "Your details", filled in for someone who has them: **Your name** (3), **Phone number** ("+91" before it; "Shown faintly on the videos you watch, so they cannot be shared") (4), the tick box "Let Asha's Physics Classes see my number, so they can reach me (optional)", not ticked, **State** (dropdown with search: "For your GST invoice") (5), the link "Have a coupon?" which opens a **Coupon** box in place (optional entry), and the checkbox "I agree to the terms of use and the refund policy" with both linked (6). Where a test or a series is bought: "You can ask for your money back until you start the first test." Button **Pay ₹499**. Since M26 P6 (29 Dec 2026), where there is a price, a tick "I am 18 or older" stands above the agreement, with "For someone under 18, a parent or guardian buys it and ticks “This is for someone else”." under it; the server refuses without it.
5. The summary above the button: "Physics Basics · ₹499.00 · Includes GST of ₹76.12". With a coupon: "Coupon LAUNCH20: −₹99.80 · You pay ₹399.20".
6. The payment page on our main site, `/pay/<ref>`: "Physics Basics, from Asha's Physics Classes · ₹499 · Sold by Devsomeware Private Limited", the only page where the gateway's window opens (§9.2). It asks for no sign-in: the link is sealed, and names one order for 30 minutes. The gateway's own payment window opens (UPI, card, net banking). It is the gateway's, not one of ours (UX-07 is kept: none of ours opens over it). Closing it shows "Payment not finished. You can try again." and the button again.
7. Paid: back on the address, "You're in. Physics Basics is ready." with **Start learning** (the course, already signed in) and "Your receipt and GST invoice are on their way to asha.learner@example.com." If the gateway has not confirmed yet: "Confirming your payment… This usually takes a few seconds." (the page refreshes itself; no second payment is possible).

### J3 · A signed-in learner buys from the marketplace (0–2 typed entries)

1. On the main site, `/explore` → search "organic chemistry" → a card. It opens the course on the teacher's address, marked as brought by the marketplace (§10.3). Signed in on the main site, the learner arrives signed in: the hop of M19 §8.10 is allowed for a page that is on sale, member or not.
2. The checkout page starts at step 2, "Buying as Ravi Kumar (ravi@example.com) · Not you? Sign out", asks only for what the account lacks (**Phone number**, **State**), and the consent tick. Button **Pay ₹599**. Steps 6–7 of J2 follow.

### J4 · A free course (0–5 typed entries)

Same page with **Enrol for free** instead of the price; no gateway. A new learner gives the J2 details and the code; a signed-in learner presses **Enrol for free** after the consent tick. Enrolled at once; no invoice (§10.5).

### J5 · The payment confirmation arrives in any order

| What happens | What the learner sees | What the system does |
|---|---|---|
| Browser returns first, payment captured | J2 step 7 at once | `confirmPayment` verifies the signature, asks the gateway for the payment, `markPaid`, `fulfilOrder` |
| Browser returns, payment only authorised | "Confirming your payment…" | The webhook (`order.paid`) or the sweep (§8.4) fulfils; the page refreshes into step 7 |
| Webhook first, browser later | Step 7 | The webhook's `markPaid` and the job's `fulfilOrder`; the browser's call finds the order fulfilled and changes nothing |
| Webhook delivered twice, or replayed | — | The second `markPaid` finds the order no longer `created` and changes nothing |
| The learner closed the tab | The receipt e-mail | Webhook or sweep |
| UPI attempt fails, retry succeeds | "Payment not finished" then step 7 | `payment.failed` is only logged on the order; the later capture pays it |
| Paid after the run filled up (1,000 enrolments) | "We could not enrol you: the course is full. Your ₹499 is being refunded; it reaches you in 5–7 working days." | Nothing is given; the order is marked `problem: 'full'` and its refund starts by itself (`refunding`, by `system`; §10.6). Since M23 the same holds for a run whose last day passed before the payment came, with `problem: 'ended'`, and a run may hold 50,000 (M23 §10.1) |
| The amount paid differs from the order | "We could not confirm this payment. Our team will contact you within 48 hours." | Order `paid` with `problem: 'amount'`; shown under **Needs attention** on `/platform/orders` |

### J6 · A learner asks for a refund (0 typed entries)

1. `/purchases` → the row "Physics Basics · ₹499 · 16 Dec 2026" opens the side panel: invoice number and **Download invoice**, "Refundable until 23 Dec 2026, 10:30 AM", **Request refund**.
2. Confirm modal (cannot be undone, UX-27): "Refund ₹499 for Physics Basics? You lose access to the course now. The money goes back to how you paid, in 5–7 working days." Button **Refund ₹499**.
3. The panel shows "Refund started. The money goes back to how you paid, in 5 to 7 working days." When the gateway confirms: "Refunded on 18 Dec 2026." and **Download credit note**; e-mail "Your refund of ₹499 is done".
4. For a test or a series once its first test has been started: "You have started a test of this, so it can no longer be returned here. Ask Asha's Physics Classes." (§19 Q31) The same answer comes in the middle of a test, which goes on; while the test service does not answer: "The test service is not answering. Try again in a minute.", and nothing changes (Q39).
5. After the window the button is absent and the panel says "The 7-day refund window ended on 23 Dec 2026. For a problem with the course, raise a complaint." with a link to `/legal/contact`.
6. A learner with 3 refunds in the last 90 days: "We have passed this request to our team. They reply within 48 hours." (§10.6).

### J7 · The teacher watches sales and earnings (`store.sales`; 0 typed entries) and changes the bank account (`store.payouts`; 6 typed entries)

1. Menu **Earnings**. Figures: "Due in the next payout ₹1,205.22", "In the refund window ₹803.48", "Paid to you this year ₹12,410.00", and "Payouts are sent every Monday for earnings past the 7-day refund window."
2. Tab **Sales**: date, learner's name, course, "Own link", "Coupon" or "Marketplace", price, your share, status. A row opens a side panel with the split (Price, GST, Platform fee 5 %, Your share) and "Payable on 23 Dec 2026". Empty: "Your sales will appear here. Share your course link to make the first one."
   With `store.refund`, the panel also has **Refund** while the sale is in no payout: **Reason** and "Riya gets ₹499 back and loses access now. Your share of ₹401.74 is taken back." Button **Refund ₹499**.
3. Tab **Payouts**: date, amount, TDS, sent, bank reference, status. Empty: "Your first payout comes on the first Monday after a sale clears the refund window."
4. Tab **Coupons** (`store.manage`): **New coupon** modal: **Code** (1, "Letters and numbers, like LAUNCH20"), **Discount (%)** (2), **Course** (dropdown: "All courses" and each course), **Uses allowed (optional)** (3), **Ends on (optional)** (date picker). Button **Create coupon**.
5. Tab **Bank account**: "Account holder: Asha Verma · Account ending 4821 · IFSC HDFC0001234 · PAN ending 12F" and **Change bank account** (only for `store.payouts`; others see the values without the button). Modal: **Account holder name** (1), **Account number** (2), **Account number again** (3), **IFSC** (4, "11 characters, on your cheque book"), **PAN** (5, "For tax deducted on your payouts"), **Your password** (6, "To confirm it is you"). Button **Change bank account**. Then: "Saved. For your safety, payouts to a new account start after 72 hours. We have e-mailed the workspace owner."

### J8 · The superadmin runs the weekly payouts (2 typed entries per payout)

1. `/platform/payouts`: "Ready to pay: 18 workspaces, ₹1,04,322.18 · Held: 2 (new bank account) · Waiting: tax on payouts not confirmed" and **Prepare payouts**.
2. The worker prepares them; the page shows "Preparing…", then the batch "21 Dec 2026 · 18 payouts · ₹1,04,322.18 gross · ₹… TDS · ₹… to send" and **Download bank file**.
3. After paying in the bank: each row's panel → **Mark paid** modal: **Bank reference (UTR)** (1), **Paid on** (date picker, today) (2). Button **Mark paid**. Or **Mark failed**: **What went wrong** (text area). Button **Mark failed** ("The earnings go back into the next payout.").
4. The workspace's owner gets "Your payout of ₹… was sent. Bank reference …".

### J9 · The superadmin opens the store (once)

`/platform/selling`: sections **Seller**, **Grievance officer**, **Tax**, **Rules**, **Fees**, **Tax on payouts**, **Policies**, each read-only with **Edit**. The page's banner says "The store is closed. Still needed: GSTIN, grievance officer's phone, refund policy, accountant's confirmation." until each is filled. The **Tax** section's modal has the checkbox "A chartered accountant has confirmed these tax settings and the invoice format" with **Confirmed on** (date). When nothing is missing: "The store is open."

### J10 · A buyer rates the course (1–2 typed entries)

On the course's Overview (learner view) or the purchase's panel: **Rate this course** opens a modal: **Your rating** (radio, 1 to 5 stars, each with its words "1 – Poor" … "5 – Excellent") (1), **Your review (optional)** (text area, up to 1,000 characters) (2). Button **Post review**. Otherwise "Thanks. Your review is posted." A review with a link, an e-mail address or a phone number: "Thanks. Your review will appear after a quick check." Editing is the same modal with **Save changes**.

### J11 · A learner finishes a course

When M20 records the course complete, the worker makes the certificate; the learner gets "Your certificate for Physics Basics is ready" (in-app and e-mail), both leading to the course's own page, whose Overview says "You finished this course on 3 Jan 2027." with **Download certificate**. Anyone scanning its QR code sees `/v/<code>`: "Certificate of completion · Asha Learner completed Physics Basics, from Asha's Physics Classes, on 3 Jan 2027." or "No longer valid" after a refund.

### J12 · Anyone raises a complaint (4 typed entries)

`/legal/contact` → **Raise a complaint** opens a modal: **Your name** (1), **E-mail** (2), **Order number (optional)** (3), **What happened** (4). Button **Send complaint**. Then "Complaint CMP-7KQ2M-91XAH received. We have e-mailed you a copy. We reply by 16 Jan 2027." The superadmin works it on `/platform/complaints`.

### J13 · Someone reports a page (2–3 typed entries; STO-21)

1. **Report this page**, at the foot of every page of an address, opens `/report`: **What is wrong?** (radio): "It is mine, and was copied without asking" · "It shows me, or someone else, in private" · "It pretends to be someone else" · "It breaks the law" · "Something else"; **Tell us more** (1); **Your e-mail** (2); for the second kind also "Whose picture is it?" Button **Send report**. No sign-in is needed.
2. "Report RPT-… received. We act on it by 24 Dec 2026." with the time that kind allows (§10.10).
3. The superadmin is told at once by e-mail for the kinds that count in hours. On `/platform/complaints` reports stand in the order of their deadlines, each with a clock. From the panel: **Hide this lesson**, **Take this page off sale**, **Close this workspace**, or **Nothing is wrong**, each with a reason. The workspace is told what was hidden, why, and how to answer.

### J14 · Buying for someone else (1 more typed entry; STO-22, Should)

Step 2 of the checkout has the tick **This is for someone else**, off at first; ticked, it asks **Their e-mail, or their ID**. The invoice and the right to a refund are the buyer's; the course is the other person's, who gets "Meera gave you Physics Basics" and signs in with their own code or PIN.

As built (T20d): it is a tick, as 04-UX has it for a yes or no inside a form, and not the two-way choice first written here: one line, so the checkout stays inside two screens of a phone. The field shows only when it is ticked, with "It becomes theirs. Any refund comes back to you." under it. Paid for, the buyer is back at the checkout, which says "Done. Physics Basics is theirs now."; with nothing to pay it says so at once. The other person gets a notice in the app and, where their account has an e-mail, a letter with a button to the thing at the workspace's address; a student who signs in by an ID and has no e-mail gets the notice alone. Someone who already has the thing still sees the checkout, with "You already have this course. Open it, or buy it for someone else." in place of the tick, which has only one answer left, so that a parent with one child enrolled can buy for another. The buyer's Purchases panel of such an order says "You bought this for someone else." in place of **Open course** and the rating, and its refund says whoever it was bought for loses access.

### J15 · More than 100 students added by hand (STO-19)

Adding the 101st: "You have 100 students who did not buy here. That is what is free. Students who buy here never count. Write to us to add more." Nobody already added is taken out. A list that fits only in part is refused as a whole: "You can add 2 more." Someone who joins by the link is told "This course cannot take more students for now. Ask your teacher." People shows "84 of 100 added by hand" to whoever adds people, with "Write to us to add more." once nothing is left. The superadmin changes the number in the workspace's window: **Change limit** opens **Free students by hand** inside it, and an empty box is no limit.

## 5. Data model

Money is integer paise everywhere (02 §16). Every amount field below is an integer ≥ 0 unless marked signed. Times are UTC `Date`s. "Plugin" means `tenantScoped` (M19): `workspaceId` is added, every unique index leads with it, and every query is scoped; "platform-wide" means no plugin, read only through the DAL functions named (02 §7.2, §7.4).

### 5.1 `listings` (new, plugin)

One per course offered or prepared for sale. Its own collection, not fields on `Course`: MongoDB allows one text index per collection and `courses` has one (`lib/models/course.ts:96`); the public pages read one small, public-safe document; and a workspace's suspension is one `updateMany` here.

| Field | Type | Req. | Default | Limits and meaning |
|---|---|---|---|---|
| `item` | String | yes | `'course'` | `course` · `test` · `series` (STO-15) |
| `courseId` | ObjectId | for a course | | the course |
| `offeringId` | ObjectId | for a course | | the run a purchase enrols into: the course's open run (M20) |
| `itemId` | ObjectId | yes | | the course, the test or the series: one listing for each |
| `access` | `{ kind: 'always' \| 'days' \| 'until', days?, until? }` | yes | `always` | STO-16; days 1–3,650; `until` a day after today |
| `slug` | String | yes | from the title | 3–60, `^[a-z0-9]+(?:-[a-z0-9]+)*$`; the "Web address" |
| `title` | String | yes | course title | copy for search and cards; updated by M20's course rename action (one line added in T7) |
| `summary` | String | no | `''` | ≤ 160 |
| `pricing` | String | yes | `'paid'` | `free` · `paid` |
| `price` | Number | yes | `0` | paise; `free` → 0; `paid` → 100 to 5,000,000 (Rs 1 to Rs 50,000, §10.2) |
| `coverKey` | String | no | | copy of the run's `coverKey`, updated by the cover action |
| `status` | String | yes | `'draft'` | `draft` · `published` · `removed` |
| `publishedAt` | Date | no | | first publish; sorts "Newest" |
| `workspaceActive` | Boolean | yes | `true` | false while the workspace is suspended, does not sell, or no longer has the kind of thing the page is of (courses or tests turned off, M20b); set through `setWorkspaceListings` by whatever changes a workspace's status, kind or modules |
| `ratingCount`, `ratingSum` | Number | yes | `0` | changed only by one update pipeline with the review write (§10.9) |
| `ratingAvg` | Number | yes | `0` | `ratingSum ÷ ratingCount`, set in the same pipeline; sorts "Highest rated" |
| `removed` | `{ reason ≤ 500, at, by }` | no | | the superadmin's takedown |

Indexes: `{ workspaceId, itemId }` unique (one listing for each thing sold); `{ workspaceId, slug }` unique (the course page); `{ status: 1, workspaceActive: 1, publishedAt: -1, _id: -1 }` ("Newest"); `{ status: 1, workspaceActive: 1, ratingAvg: -1, _id: -1 }` with the filter `ratingCount ≥ 5` ("Highest rated", §12.3); `{ workspaceId, status, publishedAt: -1, _id: -1 }` (the workspace's page); each of the three ends with the id, so pages published in one instant or rated alike keep one order from page to page; text index on `title` (weight 10) and `summary` (weight 1), `default_language: 'english'` (search). Invariants: `published` needs `price` valid for `pricing`, the run published (M20's `publishCourse`), the teacher terms accepted, and the store open (§10.11); summary, cover and previews are optional (J1); a `removed` listing is published again only by the superadmin. A listed run's join link (M20 SMP-05) opens the checkout when the listing is paid (M20 §4.3).

### 5.2 `orders` (new, plugin)

| Field | Type | Req. | Default | Limits and meaning |
|---|---|---|---|---|
| `ref` | String | yes | | `codeFromBytes` (`lib/domain/test-files.ts:7-11`), e.g. `7KQ2M-91XAH`; shown to people; the gateway's `receipt` |
| `listingId`, `itemId` | ObjectId | yes | | what was bought; `offeringId` too for a course |
| `item`, `access` | as §5.1 | yes | | as they were at purchase |
| `title` | String | yes | | its title at purchase |
| `buyerId` | ObjectId | yes | | the account that pays |
| `learnerId` | ObjectId | yes | the buyer | the account that learns (STO-22). A student moved to another e-mail (M19 WSP-17) takes it with them, as their reviews; `buyerId`, the account that paid, stays (§19 Q35) |
| `buyer` | `{ name ≤ 120, email, state }` | yes | | snapshot for the invoice; `state` one of `INDIAN_STATES` (§10.5) |
| `seller` | String | yes | `'platform'` | `platform` only in M21 (D12); a split later adds a value |
| `source` | String | yes | | `link` · `coupon` · `marketplace` (§10.3) |
| `viaAt` | Date | no | | when the marketplace brought the learner |
| `coupon` | `{ id, code, percent }` | no | | |
| `price`, `discount`, `amount` | Number | yes | | list price; coupon discount; `amount = price − discount`, what the learner pays |
| `gstBps`, `feeBps` | Number | yes | | 1800; 500 or 2000 at the time of sale (§10.1) |
| `gst`, `taxable`, `fee`, `share` | Number | yes | | §10.1; `gst + fee + share = amount` |
| `status` | String | yes | `'created'` | `created` · `paid` · `fulfilled` · `refunding` · `refunded` · `failed` (§10.4) |
| `gateway` | `{ orderId, paymentId?, method?, fee?, tax?, lastError? ≤ 300 }` | no | | `orderId` absent for free orders |
| `consent` | `{ terms, refunds, privacy, adult?, at }` | yes | | the policy versions ticked (rule 4); `adult`, since M26 P6 and only where there was a price: they said they are 18 or older |
| `problem` | String | no | | `amount` · `full` · `ended` (M23) · `refund` |
| `paidAt`, `fulfilledAt`, `failedAt` | Date | no | | |
| `refund` | `{ requestedAt, by, reason?, gatewayId?, status?, processedAt?, error? }` | no | | `by` is `buyer`, `workspace` (STO-18), `superadmin` or `system` |

Indexes: `{ ref: 1 }` unique, platform-wide (a random code looked up before the workspace is known, 02 §7.4); `{ 'gateway.orderId': 1 }` unique partial, platform-wide (the webhook); `{ workspaceId, _id: -1 }` (Sales tab); `{ workspaceId, status, _id: -1 }` and `{ workspaceId, source, _id: -1 }` (the Sales filters: status, and where a sale came from, §12.1); `{ buyerId: 1, _id: -1 }` (Purchases, across workspaces); `{ workspaceId, buyerId, listingId, status }` (already bought?); `{ status: 1, createdAt: 1 }` (the sweep, across workspaces, reading workspace ids only); for the console, across workspaces (T20): `{ problem: 1, _id: -1 }` partial on an order with a problem (what needs a person), `{ 'refund.requestedAt': 1 }` partial on a `fulfilled` order with a refund asked for (the requests that wait), and `{ paidAt, status, source, amount, fee, 'gateway.fee' }` partial on a paid order, from which the console's sums are read without opening an order (§12.1). Invariants: amounts are written once at creation and never updated; only `status`, `gateway`, timestamps, `problem` and `refund` change, each forward only (§10.4).

### 5.3 `coupons` (new, plugin)

| Field | Type | Req. | Default | Limits |
|---|---|---|---|---|
| `code` | String | yes | | 4–20, `A–Z` and `0–9`, stored upper-case |
| `percent` | Number | yes | | 1–100, whole |
| `listingId` | ObjectId | no | `null` | `null` = all the workspace's courses |
| `maxUses` | Number | no | `null` | 1–100,000 |
| `uses` | Number | yes | `0` | `$inc` when an order using it is paid |
| `endsAt` | Date | no | | end of the chosen IST day |
| `active` | Boolean | yes | `true` | **End coupon** sets false |
| `createdBy` | ObjectId | yes | | |

Indexes: `{ workspaceId, code }` unique; `{ workspaceId, _id: -1 }` (Coupons tab).

### 5.4 `earnings` (new, plugin) — the ledger

One line per money event. **Never updated except `payoutId`**; a reversal is a new line.

| Field | Type | Req. | Meaning |
|---|---|---|---|
| `kind` | String | yes | `sale` · `refund` · `adjustment` |
| `orderId` | ObjectId | for sale, refund | |
| `amount`, `gst`, `taxable`, `fee`, `share` | Number, signed | yes | a `refund` line is the negative of its `sale` line; an `adjustment` carries only `share` (others 0) |
| `source` | String | for sale, refund | copied from the order |
| `payableAt` | Date | yes | sale: `paidAt + refund window` (§10.6); refund and adjustment: the time written |
| `payoutId` | ObjectId | no | set when a payout takes the line; cleared if that payout fails |
| `note` | String | for adjustment | ≤ 300, the superadmin's reason |
| `at` | Date | yes | |

Indexes: `{ workspaceId, at: -1 }` (Earnings figures and lists); `{ workspaceId, payoutId: 1, payableAt: 1 }` (what is due: `payoutId: null, payableAt ≤ now`); `{ payoutId: 1 }` (a payout's lines); `{ orderId: 1, kind: 1 }` unique partial (one sale line and one refund line per order). Invariant: for every order, Σ `amount` of its lines is `amount` while sold and 0 once refunded.

### 5.5 `payouts` (new, plugin)

| Field | Type | Req. | Meaning |
|---|---|---|---|
| `batch` | String | yes | the run's IST date, `YYYY-MM-DD` |
| `gross` | Number, signed > 0 | yes | Σ `share` of its lines |
| `tdsBps`, `tds`, `net` | Number | yes | §10.7; `net = gross − tds` |
| `account` | `{ holder, last4, ifsc, sealed }` | yes | snapshot when prepared; `sealed` holds the full number and PAN (§11.3) |
| `status` | String | yes | `prepared` · `paid` · `failed` |
| `bankRef` | String | when paid | ≤ 40 (UTR) |
| `paidOn` | Date | when paid | |
| `failure` | String | when failed | ≤ 300 |
| `fileKey` | String | once written | the batch's bank file |

Indexes: `{ workspaceId, _id: -1 }` (Payouts tab); `{ batch: 1, status: 1 }` (the console, across workspaces); `{ workspaceId, batch }` unique (one payout per workspace per run).

### 5.6 `payoutAccounts` (new, plugin)

One per workspace. `holder` (≤ 120), `ifsc` (`^[A-Z]{4}0[A-Z0-9]{6}$`), `last4`, `panLast4`, `sealed` (`sealData({ number, pan })` under `PAYOUT_DETAILS_PASSWORD`, §11.3), `changedAt`, `changedBy`, `holdUntil` (`changedAt + 72 h`, §19 Q14). Its collection, like `documentCounters` and `platformSettings`, is named as written here, not by Mongoose's plural. Index `{ workspaceId: 1 }` unique. The full number and PAN are opened only by the payouts job and the bank file; screens show `last4`.

### 5.7 `reviews` (new, plugin)

`listingId`, `userId` (the account that learns from the order, §10.9), `orderId` (the order it was written through), `name` (the reviewer's name at posting), `rating` (1–5), `text` (≤ 1,000), `status` (`published` · `held` · `hidden`), `reports` (Number, `$inc`), `reportReasons` (the last 5, `$slice`, each `{ reason, details ≤ 300 }`), `hidden` (`{ reason ≤ 300, at, by }`; `by` is absent when a refund hid it), `postedAt`, `editedAt`. Indexes: `{ workspaceId, listingId, userId }` unique (one a person a page); `{ workspaceId, listingId, status, postedAt: -1 }` (the course page, and the seller's list of every status); `{ status: 1, reports: -1, _id: -1 }` (the console's reported and held reviews, across workspaces: the most reported first, then the newest, merged from the index without a sort).

### 5.8 `invoices` (new, platform-wide)

Invoices and credit notes are the platform's documents (the seller is Aaksharkul) and are numbered across the platform, so the collection is platform-wide. Read only by `lib/data/purchases.ts` (the buyer's own, by `buyerId`) and the console.

| Field | Type | Meaning |
|---|---|---|
| `kind` | `invoice` · `credit_note` | |
| `number` | String | `INV/26-27/000001`, `CRN/26-27/000001` (§10.5) |
| `financialYear` | String | `26-27` |
| `orderId`, `workspaceId`, `buyerId` | ObjectId | references (the order is tenant-owned) |
| `issuedAt` | Date | |
| `seller` | `{ legalName, address, state, gstin }` | snapshot of the settings |
| `buyer` | `{ name, email, state }` | from the order |
| `sac` | String | the service code from the settings |
| `description` | String | "Online course: Physics Basics, by Asha's Physics Classes" |
| `placeOfSupply` | String | the buyer's State (§19 Q3) |
| `taxable`, `cgst`, `sgst`, `igst`, `total` | Number | §10.5; `taxable + cgst + sgst + igst = total` |
| `rateBps` | Number | 1800 |
| `against` | `{ number, issuedAt }` | a credit note's invoice |
| `fileKey` | String | the PDF |

Indexes: `{ number: 1 }` unique; `{ orderId: 1, kind: 1 }` unique (one invoice and one credit note per order); `{ buyerId: 1, issuedAt: -1 }`; `{ issuedAt: -1 }` (the accountant's monthly list).

### 5.9 `documentCounters`, `complaints`, `platformSettings` (new, platform-wide)

- **`documentCounters`**: `_id` = `INV/26-27` or `CRN/26-27`; `seq` (Number). Incremented with `$inc` inside the same transaction that inserts the document, so a number is never skipped or repeated.
- **`complaints`**: `number` (`CMP-` + a random code of ten characters, as an order's; no counter is kept for it), `name` (≤ 120), `email`, `orderRef` (optional, ≤ 11), `text` (≤ 3,000), `receivedAt`, `ackSentAt`, `resolveBy` (§10.10), `status` (`open` · `resolved`), `replies` (≤ 20: `{ text ≤ 3,000, at, by }`), `resolvedAt` (T20: the moment of the first answer that settled it, taken away when an answer opens it again), `workspaceId` (from the order, if any). Indexes: `{ number: 1 }` unique; `{ status: 1, resolveBy: 1 }`; `{ status: 1, resolvedAt: -1 }` (the settled ones, and how many this month); `{ email: 1, receivedAt: -1 }`.
- **`platformSettings`**: `_id` = key, `value` (checked by the key's Zod schema in `lib/schemas/store.ts`), `updatedBy`, `updatedAt`. Keys: `seller`, `grievance`, `tax`, `rules`, `fees`, `payoutTax`, `policies` (§6.3). `settings` became per workspace in M19 (M19 §5), so the platform's own rules need this small collection.

### 5.10 Changed collections

- **`lessons`**: `preview: Boolean` (required, default `false`). Only a published lesson of a listed run can be a preview. Index `{ offeringId: 1, preview: 1 }` (the course page's previews).
- **`enrollments`**: `orderId: ObjectId` (optional; the order that made it); `source`: `checkout` · `invite` · `link` · `csv` · `copy` · `single` (how the student came in; the limit of §10.14 and M23's filter); `accessUntil: Date` (optional, §10.13); `accessNoticeAt: Date` (optional: when the learner was told it closes in a week, cleared by buying again); `certificate: { code, issuedAt, fileKey }` (optional). An action that adds a student by hand, or takes one back, writes its `source` and clears `orderId`, `accessUntil` and `accessNoticeAt` (`byHand`, `lib/data/hand-limit.ts`). Indexes added by T20b: `{ workspaceId, status, studentId, source }` (who is in a course now and how they came, read from the index alone when someone is added by hand) and `{ accessUntil: 1 }` partial (the daily notice, across workspaces and in each). Index `{ 'certificate.code': 1 }` unique partial on string, platform-wide (looked up at `/v/<code>` before the workspace is known, 02 §7.4).
- **`testgrants`** (M20b): `orderId`, `accessUntil`, `accessNoticeAt` (all optional). A test or a series that was bought is a grant. Indexes added by T20b: `{ workspaceId, userId }` partial on a grant by name (the limit of §10.14) and `{ accessUntil: 1 }` partial (the daily notice).
- **`memberships`**: `phoneShared: Boolean` (default `false`, D23).
- **`workspaces`**: `handLimit: Number` (absent until the superadmin sets it: then a number, or null for no limit; absent, it is 100, and none for a University: `handLimitOf`, §10.14); `studentsKeep: Boolean` (default `false`; while suspended, §8.7).
- **`lessons`**: also `hiddenByPlatform: { reason, at, published }` (optional): hidden by the platform after a report. While it is set the lesson is unpublished and no free preview, so no read shows it to anyone, and `setLessonPublished` refuses its teacher with the reason; `published` is what it was, to put back. **`listings`**: `removed` also keeps `was` (`draft` · `published`), so a page is put back as it stood.
- **`complaints`**: also `kind` (`sale` · `copied` · `private` · `pretends` · `unlawful` · `other` · `order`, an order of a court or the government, which only the superadmin enters: §19 Q34), `page` (the address reported), `resolveBy` by kind (§10.10), `done` (`hidden` · `nothing` and the reason).
- **`users`**: `state: String` (optional, one of `INDIAN_STATES`; asked at checkout, prefilled next time) and `phone: String` (optional; digits with country code).
- **`workspaces`**: also `teacherTerms: { version, acceptedAt, acceptedBy }`, the version of the teacher terms the workspace accepted, written only by `publishListing`. Not a key of `settings`: `saveSettings` writes any key of that registry for whoever holds `workspace.settings`, and this is not theirs to set.
- **`auditlogs`**: the actions of §8.6.

## 6. Permissions and modules

### 6.1 Permissions

| Key | Lets a person | Where |
|---|---|---|
| `store.manage` | Set price, summary, web address, previews; publish and unpublish; accept the teacher terms; create and end coupons; report a review on their course | course tab Selling; Earnings → Coupons |
| `store.sales` | See orders, refunds, earnings and payouts | Earnings → Sales, Payouts |
| `store.refund` | Give a learner their money back while the sale is in no payout | a sale's panel |
| `members.contact` | See the phone numbers learners agreed to share | a person's panel on People |
| `store.payouts` | Change the bank account | Earnings → Bank account |

The Earnings menu item shows for any of the three. Presets (01 §7.3): **Owner** all three; **Admin** all but `store.payouts`; **Accounts** `store.sales` and `store.refund`; **Front desk** `members.contact`; **Teacher**, **Assistant**, **Student**, **Support**, **Dean**, **Head of department** none. A custom role may add any of them. A teacher in an Institute who is not given `store.manage` cannot price their course; the checklist's selling steps then say "Someone with selling rights sets the price" (`ChecklistStep.waiting`).

Learner actions (checkout, purchases, refund, review) are `'account'` (M19 §6.3): the buyer acts on their own records found by their account id. A review additionally needs a fulfilled, unrefunded order by which the viewer learns (§10.9). Reporting a review is `'member'`: anyone signed in at that workspace.

### 6.2 The `store` module

On for Individual and Institute, off for University (01 §6.3). Off means: no Selling tab, no Earnings menu and no Purchases menu (`/purchases` itself still opens for whoever bought there), no checklist steps, no certificates made, `requireModule('store')` refuses the workspace's store DAL functions, and `setWorkspaceListings` hides its listings (`workspaceActive` false) so its public pages 404. Orders, earnings and payouts are kept; due earnings are still paid out (money owed does not disappear with a module), and its learners keep their enrolments. Turning it on again shows everything as it was.

### 6.3 The superadmin

Through `platformAction` and `requirePlatform()` (M19 §6.3) on `/platform/selling`, `/platform/orders`, `/platform/payouts`, `/platform/complaints`: edit the platform settings; refund any order with a reason; add an adjustment line with a reason; remove or restore a listing with a reason; hide or restore a review with a reason; prepare payouts and mark them paid or failed; answer complaints. Every action that touches a workspace's records writes that workspace's audit log through `withWorkspace` (M19 §8.3). Platform settings and complaints belong to no workspace: their changes are kept in their own documents (`platformSettings.history`, the last 50 changes with who, when, before and after; `complaints.replies`).

## 7. Screens

Patterns and controls cite 04-UX. "Live" and "pre-loadable" are the stages of 02 §6.2; `(public)` and `(platform)` pages keep one `<Suspense>` each (02 §6.1). Every list is paged 25 at a time (04-UX §4) unless said otherwise.

### 7.1 Public pages — `app/(public)/…`, no sign-in

On the main site the `(public)` layout has a static header (mark, **Explore**, **My learning**, **Teach on Aaksharkul** → `/signup`) and a footer with the seller's legal name and address, "Prices include GST", and links to the five legal pages. On a workspace's address it has the workspace's logo, name and colour (`brandOf`, M20) with **Sign in**, and at the foot **Report this page**, "Sold by Devsomeware Private Limited" with the same links, and "Powered by Aaksharkul"; it is cached for each workspace, and `proxy.ts` shows it for `/` there. Neither reads a cookie, so a page whose data is cached is fully static and the CDN may keep it (02 §5.8; `cdn-caching.md` in the bundled Next docs: ISR pages get `s-maxage`). "My learning" is a plain link: signed out, `proxy.ts` sends it to sign-in.

| Route | Pattern | Shows | Actions | Empty, errors | Stage |
|---|---|---|---|---|---|
**Where these pages live (T15).** A page that is the same for everyone does not ask the request whose address it is on, so a workspace's public pages are routes under `app/(public)/school/[workspace]/…` and `proxy.ts` shows them for the address's own paths: `/` (signed out; `/?page=2` is `/school/<ws>/2`) and `/c/…`. Nobody opens `/school/…` by name: at an address it goes to `/`, on the main site to that workspace's address. Their layout wears the workspace. The main site's pages (`/explore`, `/legal/*`, `/pay/[ref]`) are under `app/(public)/(site)/` with the main site's layout. A workspace's own page and a page that sells are put together for each visit (`connection()`) from reads that are kept (the `public` profile), and `proxy.ts` sends them `s-maxage=60` when the visitor is signed out, so a CDN in front could keep them; the checkout and the report never get it. T15 had Next keep the finished pages instead; T21's load test showed that this costs about five times as much once there are more pages than Next's memory holds (81 pages a second a process against 389, with 2,000 on sale), because the installed Next cannot read such a page back from disk. The policies still are kept: `/legal/[policy]` exports `generateStaticParams` with one sample that names nothing (`_`), refused before any read. **A build reads no database:** a read with no parameter to wait for (the foot's seller on the main site, the refund days on `/explore`, `/legal/contact`) waits for the request (`connection()`), so those pages are a kept shell with their figures read, from the kept settings, when asked for.

| `/explore` | Page (UX-10) | Title "Explore courses", one line of help; a search box and **Order** (radio: "Newest" · "Highest rated", UX-15) in one GET form (UX-16: no pills); 12 `ListingCard`s (cover, title, workspace, "4.6 · 23 ratings" or "New", price or "Free"); pager; "How courses are ordered: newest first, or by rating among courses with at least 5 ratings. Nobody pays to be placed higher." (rule 5) | — | "No courses match "organic chem". Try fewer words." · store closed: "Courses open for sale soon." | Results region reads `searchParams`, so the page renders per request; its data is cached per query (`public` profile, §12.2) |
| `/` on an address (`(public)/school`) | Page | Workspace name, its published courses, tests and series as cards, pager; **Sign in** | — | Nothing on sale or `store` off → the sign-in. Suspended or unknown → M19 J14's page | Static; cached (`store:ws:<id>`) |
| `/c/[slug]` | Page | J2 step 2. The outline is the run's published modules and lessons (`readLessonTree`, `lib/data/content.ts:46`); previews carry "Free preview" and a play button; the 10 newest reviews and **See all reviews** | **Buy for ₹499** (main, UX-25) or **Enrol for free**; a preview opens a large modal with a native `<video controls preload="metadata">` from `/api/previews/<lessonId>`, address `?preview=<lessonId>` (UX-14); **See all reviews** opens a side panel, `?reviews=1`, 10 a page (UX-12, UX-13); **Report** on a review opens a small modal: **Why** (radio: "Spam", "Offensive", "Not about this course", "Something else"), **Details (optional)** (text area); signed out it says "Sign in to report a review." | Removed, draft, unknown → 404; store closed → the button is replaced by "Selling opens soon." | Static; cached (`listing:<id>`, `content:<offeringId>`); the review panel is live |
| `/c/[slug]/buy` | Page: a checkout, where typing is the work (04-UX §1 exceptions). No modal of ours inside it (UX-07); the gateway's own window, on `/pay/[ref]`, is the only overlay | J2 steps 3–7, J3, J4. Order summary at the top: title, price, GST in it, coupon line, "You pay" | Step buttons: **Continue**, **Confirm and pay ₹499**, **Pay ₹599**, **Enrol for free** (one per step, UX-25) | Already bought: "You already have this course." with **Open it**, and the form kept for buying it for someone else (J14). Store closed: "Selling opens soon." Errors beside their fields (UX-19) | Live (`await connection()`): live price, the viewer, the attribution cookie |
| `/legal/terms`, `/legal/teachers`, `/legal/refunds`, `/legal/privacy` | Page | The policy as rich text (`RichTextView`), "Version 3 · Updated 16 Dec 2026"; `/legal/refunds` also prints the refund window and payout day from the settings | — | Empty setting: "This page is being prepared." (the store is closed then, §10.11) | Static; cached (`platform:policies`) |
| `/legal/contact` | Page with two read-only sections (UX-01) | **Seller**: legal name, address, GSTIN, e-mail, phone. **Grievance officer**: name, designation, e-mail, phone, address. "We acknowledge every complaint within 48 hours and resolve it within one month." | **Raise a complaint** (main) → medium modal (UX-04, UX-05): **Your name** (text), **E-mail** (text, e-mail keyboard, autofill), **Order number (optional)** (text, upper-case), **What happened** (text area, up to 3,000 characters). Button **Send complaint**; success stays in the modal with the number (UX-26) | Rate limit: "Too many complaints from this connection. Write to <grievance e-mail>." | Static; cached (`platform:seller`, `platform:grievance`); the modal is a client island |

**How the checkout is built (T16).** Signed out, `/c/<slug>/buy` goes to the address's own sign-in with `next` set to the checkout, and comes back signed in: step 1 is that sign-in, not a copy of it. The page then shows step 2 as one form with one button (`saveBuyer`, then `placeOrder`); the button stays in sight at the foot of a phone's screen (UX-21). The answer's `next` is `/pay/<sealed link>` on the main site, or the thing itself when nothing is to be paid. The payment page opens the gateway's window from `components/pay-button.tsx` and, once `confirmPayment` has answered, goes back to `/c/<slug>/buy?paid=1`, which says "You're in" for a fulfilled order, "Confirming your payment…" (asking again every 3 seconds) while the order is `paid` or still `created`, and what happened where an amount differed or the course filled up.

**Checkout fields and controls** (04-UX §3): **E-mail**: text box, `type=email`, `autocomplete=email`, spell-check off. **Your name**: text box, `autocomplete=name`. **Phone number**: text box, `type=tel`, `autocomplete=tel-national`, "+91" shown before it, 10 digits. **State**: `NativeSelect` of the 36 States and Union Territories in alphabetical order (more than 15 options: a dropdown; the native select's type-to-jump is its search; UX-15). **Coupon**: text box revealed in place by "Have a coupon?", upper-cased, with **Apply** beside it, which shows the new total without leaving the page. **Consent**: checkbox with a positive label (UX-15). **Code**: text box, `inputmode=numeric`, `autocomplete=one-time-code`. **Password**: `PasswordInput`. Each label sits above its field (UX-17); the step fits a 360×800 phone with its button visible (UX-21).

| `/pay/[ref]` | Page on the main site, the one place the gateway's window opens (§9.2) | J2 step 6: what is bought, from whom, the amount, "Sold by Devsomeware Private Limited", a link back | **Pay ₹499** | An old or used link: "This payment link has ended. Go back and press Pay again." | Live; the sealed link names the order, nobody is signed in there |
| `/report` | Page on an address (the route `school/[workspace]/report`, shown by `proxy.ts` like the workspace's other public pages); a form by nature (UX-01 exception). **Report this page**, in the foot of every page of an address, opens it with the page it was pressed on (`?page=`) | J13: **What is wrong?** (five radio buttons), **Whose picture is it?** (only for a private picture), **Tell us more** (text area), **Your e-mail** | **Send report**; then the form gives way to "Report RPT-… received. We act on it by 27 Dec 2026, 11:10 AM." | Rate limit as for complaints | Static; the form reads `?page=` in the browser |

### 7.2 The learner's pages — `(app)`, `can: 'account'`

On a workspace's address `/purchases` lists what was bought there; on the main site, everything. **Profile** on an address has, for a learner who gave a phone number, a **Phone number** section: its last four digits, whether the workspace sees it, and **Edit**, which opens the tick "Asha's Physics Classes can see my phone number" in a pop-up (UX-01, UX-06). The whole number is never shown back. People's panel of a student shows **Phone** only where they ticked it, and only to whoever holds `members.contact`.

| Route | Pattern | Shows | Actions | Empty | Stage |
|---|---|---|---|---|---|
| `/purchases` | Page (UX-10); **Main menu › Purchases**, for a learner where the workspace sells | Columns (UX-23): Course, From (the workspace; left out on a workspace's address, where every row is its own), Paid on, Amount, Status (one label: "Paid", "Refund started", "Refunded", "Payment pending", or "Confirming payment" while a paid order is being given). Ten a page, newest first; a try that was given up is not listed | A row opens a side panel, `?order=<ref>` (UX-12, UX-14): order number, how it stands and when it was paid, price, coupon, GST inside, paid with, invoice number with **Download invoice** ("Being made" until its file is drawn), after a refund the credit note likewise, the refund line of J6, **Request refund** (small confirm, UX-27: it cannot be undone), **Open course**, **Rate this course** or **Change your rating** (J10 modal; neither for whoever bought it for someone else, nor once the review was hidden) | "Courses you buy will appear here." **Explore courses** (UX-28) | Live |
| Course Overview, learner view (M20, changed) | Section | "You finished this course on 3 Jan 2027." with **Download certificate** once its file is made. My learning lists workspaces, not courses, so the certificate is here | — | — | Live (M20) |
| Course Overview, learner view (M20, changed) | Section, for whoever an order gave the course | "Your rating ★★★★☆" with **Edit** ("shown after a quick check" while held; "not shown on the course's page", with no button, once hidden), or "How is this course? Your rating helps other learners choose." with **Rate this course** | J10 modal: **Your rating** (radio buttons 1–5, each labelled, UX-15), **Your review (optional)** (text area) | — | Live (M20) |

### 7.3 The workspace's pages — `(app)`, module `store`

| Route | Pattern | Who | Shows | Actions and fields | Empty, errors | Stage |
|---|---|---|---|---|---|---|
| `/courses/[offeringId]/selling` | Tab of the course (UX-10) | `store.manage` | Sections, each read-only (UX-01): **Course page** (status label, Price, Summary, Web address, cover thumbnail); **Free previews** (the lessons marked, each with **Remove**, Undo for 10 s, UX-27); **Your link** (the `/go` link, **Copy link**); **How it looks in the marketplace** (the listing's own `ListingCard`, as learners see it; Q37); **Reviews** (10 newest with rating, text, date, **Report**) | Main button **Publish course page**, or **Unpublish course page** (secondary, Undo). **Edit** opens the medium modal "Course page": **Pricing** (radio "Free" · "Paid"), **Price (rupees)** (text box, decimal keypad, "₹" before it, shown when Paid), **Summary (optional)** (text area with "112 of 160"), **Web address** (text box after the fixed prefix `asha-physics.aaksharkul.com/c/`). Teacher terms: small modal with checkbox. A lesson becomes a preview from its row menu on the Lessons tab and its page (**Make free preview**, `components/row-menu.tsx`), not from a long checkbox list (UX-05) | J1 errors; "That web address is taken in your workspace. Try physics-basics-2." | Pre-loadable (`'use cache: private'`, `cacheLife('screen')`): listing and reviews change only through actions or other people (02 §6.2) |
| `/tests/[aid]/selling`, `/tests/series/[seriesId]/selling` (T20e) | Page, opened by **Selling** in the head of the test or the series, with a way back (UX-10) | `store.manage` | The same sections as the course's tab, less **Free previews**; the words say test or series | The same button and modal | The same | The same |
| `/earnings` | Page with tabs **Sales**, **Payouts**, **Coupons** (UX-10); one line of help and three figures on top; on Sales, under them, **Your share, week by week** (the last 12 weeks as stacked columns: own link and coupon, marketplace; with a legend and a table view) and **Where sales came from** (this month: own link, coupon, marketplace, each with its count and amount) (Q37) | any of the three permissions; each tab by its permission | **Sales**: filters in one row (UX-16: dropdowns **Status** "All · Paid · Refund started · Refunded" and **Came from** "All · Own link · Coupon · Marketplace"); columns Date, Learner, Course, Came from, Your share, Status | A row opens a side panel `?order=<ref>`: Price, Coupon, GST, Platform fee (5 % or 20 %), Your share, Payable on, Invoice number, refund dates. No phone or address is shown (M19 §11) | J7 empty states | Live (orders and earnings are records, 02 §6.2) |
| `/earnings/payouts` | Tab | `store.sales`; the bank section's **Edit** for `store.payouts` | Section **Where payouts go** (holder, account ending, IFSC, PAN ending, "Changed on …", "Payouts to this account start on …" while held); the list: Date, Amount, TDS, Sent, Bank reference, Status | **Change bank account** → medium modal of J7 step 5: **Account holder name** (text), **Account number** (text, `inputmode=numeric`, spell-check off), **Account number again** (same), **IFSC** (text, upper-case, 11 characters), **PAN** (text, upper-case, 10 characters), **Your password** (`PasswordInput`). Main button **Change bank account** | "The account numbers do not match." · "Enter a valid IFSC, like HDFC0001234." · "Enter a valid PAN, like ABCDE1234F." · "Your password is not right." | Live |
| `/earnings/coupons` | Tab | `store.manage` | Columns: Code, Discount, Course, Used ("12 of 100"), Ends, Status | **New coupon** → medium modal: **Code** (text, upper-case), **Discount (%)** (text, number keypad, "%" after it), **Course** (`NativeSelect`: "All courses" and each listed course), **Uses allowed (optional)** (text, number keypad), **Ends on (optional)** (date picker). Main button **Create coupon**. A row's panel: the facts and **End coupon** (Undo) | "Create a coupon to give a discount. Sales with your coupon cost you 5 %." · "That code is already used in your workspace." | Live |

The figures on `/earnings`: "Due in the next payout" (Σ share, payable, unpaid), "In the refund window" (Σ share, not yet payable), "Paid to you this year" (Σ net of paid payouts since 1 April, the financial year). One aggregation each on the `earnings` and `payouts` indexes (§12.1). The chart and "Where sales came from" are two more sums over the workspace's `earnings` of the last 12 weeks and of the month; T18 adds them to §8.2 and §12.1 with their index.

### 7.4 The superadmin's pages — `(platform)`, `requirePlatform()`

The console's bar (M19 T9) gains one item, **Selling**, with four parts under it: Orders, Payouts, Complaints, Settings (`/platform/selling`). A row of these pages opens a window in two halves, not a side panel: what it is and what can be done at the left, its facts at the right (UX-12's exception for the console; the owner, 27 Dec 2026, Q37). A change opens inside that window (UX-07).

| Route | Pattern | Shows | Actions and fields | Stage |
|---|---|---|---|---|
| `/platform/selling` | One settings page (UX-11): sections listed on the left, each with how it stands ("Given", "2 missing"; for the tax on payouts "Confirmed" or "Not confirmed"), the chosen one on the right, read-only with **Edit**; a `NativeSelect` of the sections on a phone. A banner: "The store is closed", "It opens by itself when the last of these is given: …", or "The store is open", with a bar "15 of 19 given" | Seller; Grievance officer; Tax; Rules; Fees; Tax on payouts; Policies. A value not given says "Not given" | Modals (UX-04): **Seller**: Legal name (text), Address (text area), State (`NativeSelect`), GSTIN (text, upper-case, 15 characters), Support e-mail (text, e-mail keyboard), Support phone (text, phone keyboard). **Grievance officer**: Name, Designation, E-mail, Phone, Address (text area). **Tax**: Service code (SAC) (text, number keypad), checkbox "A chartered accountant has confirmed these tax settings and the invoice format", Confirmed on (date picker). **Rules**: Refund window (text, number keypad, days), Own-link window (same), Payout day (`NativeSelect` of the seven days), Hold after a bank change (text, hours). **Fees**: Own link or coupon (text, per cent), Marketplace (text, per cent). **Tax on payouts**: Rate (text, per cent), checkbox "A chartered accountant has confirmed this rate". **Policies**: four rows (Terms of use, Teacher terms, Refund and cancellation policy, Privacy notice), each with its version and day, or "Not written", and **Edit**, which opens the full-screen editor (UX-06) holding `RichTextEditor`; a policy is several screens of text, so a modal would scroll (UX-05). "The platform's policies" is in UX-06's list with that reason since T20 (§19 Q24) | Live |
| `/platform/orders` | Page | Four figures on top (Sales today with its count of orders, Needs attention with which problems, Refund requests with since when the first waits, Our margin this month), **Sales, day by day** (the last 30 days, with its figures in a table under it) and **Where sales came from** (this month) (Q37; their sums: §8.2, §12.1). The sums are of paid orders that still stand: not refunded, not free. Search box (an order number, or the e-mail of the account that paid, exact) and **Show** (`NativeSelect`: "Needs attention", "Refund requests", "All"); columns Date, Order, Buyer, Workspace, Amount, Status (one label: "Amount differs", "Refund failed", "Course was full", "Course had ended", "Refund asked", "Paid", "Being given", "Refund started", "Refunded", "Payment pending", "Not paid"); ten a page | Row window `?order=<ref>`: at the left the label, the number, the amount, what was bought and from whom, the buyer, what is wrong, and the buttons; at the right **The money** (price, coupon, GST in it, our fee with its rate and where the sale came from, the workspace's share, the gateway's charge, **We keep**: fee − gateway fee) and **What happened** (placed, paid with the gateway's payment id, given with the invoice's number, refund asked or started with who and why, refunded with the credit note's number). **Refund ₹499** (in the window: **Reason** text area; cannot be undone), **Decline refund request** (in the window: **Reason**, e-mailed to the buyer), **Add adjustment** (in the window: **Direction** radio "Pay the workspace more" · "Take from the workspace", **Amount (rupees)**, **Reason**) | Live |
| `/platform/payouts` | Page | What a run would pay now, in a sentence; four figures (Ready to pay, Held, No bank account, To send for the chosen run with how many are marked); **Batch** (`NativeSelect` of the runs, the newest chosen), the run in a sentence ("4 payouts · ₹… gross · ₹… tax held back · ₹… to send"); columns Workspace, Gross, Tax held back, To send, Account (ending), Status; ten a page | **Prepare payouts** (main, asks first; disabled with a link while tax on payouts is unconfirmed: "Confirm the tax on payouts in Selling settings first"; "Preparing…" while the worker is at it); **Download bank file** for the chosen run; row window `?payout=<id>`: at the left the payout, its workspace, the account's holder, last four digits and IFSC, gross with its count of sales, the tax held back and what the bank's statement shows; at the right **Mark paid** (in the window: **Bank reference (UTR)** text, **Paid on** date picker, today, not before the run's day) with **Mark failed** beside it (in the window: **What went wrong** text area), or what it was marked | Live; `AutoRefresh` every 5 s while a run is being prepared |
| `/platform/complaints` | Page with tabs **Complaints**, **Reviews** and **Courses**; the first two with their counts | Complaints: four figures on top (Open with how many are reports, Due within 24 hours with the nearest, Late, Settled this month with how many in their time; Q37); **Show** ("Open", "Settled") and **About** (every kind); columns About (the kind and what it names), Number, From, Received, Act by (the time left while it counts in hours, a "Late" label once past, else its day), Status; open ones with the nearest time first, settled ones the newest first; ten a page. Reviews: **Show** "To look at" (held and reported, most reports first, then the newest) or "Hidden"; columns Review (stars, day, words), Course, By, Reports, Status | Complaint window `?complaint=<number>`: at the left its kind, number, the time left and what it names (an order's number opens that order); at the right what was written, by whom, and what happened (received, acknowledged, each reply). **Reply** (in the window: **Reply** text area, **Status** radio "Resolved" · "Still working on it"), e-mailed to whoever wrote. Review window `?review=<id>`: what it says, each report with its words, why it is hidden; **Hide this review** (in the window: **Your reason**), **Publish** for one held, **Restore** for one hidden. For a report that is open, its window also has **Hide a lesson** (in the window: **Lesson**, the lessons of the page it names, and **Your reason**), **Take this page off sale** (**Your reason**), **Close this workspace** (the workspace's own window, at its suspend step; suspending settles the report) and **Nothing is wrong** (**Your reason**); the first two settle the report and e-mail the workspace's owner. **Enter an order** (main; Q34): a modal with **The address it names** and **What it orders**; it opens the order's window, with its three hours. Courses: a search box over every page that sells, by its name or summary; columns Page, Workspace, Price, Status ("On sale", "Not on sale", "Taken off sale"); the window says how it stands and has **Remove from sale** (in the window: **Your reason**) or **Restore** | Live |

The ux check of M20 (`tests/e2e/ux.spec.ts`) gets every route above at 1366×768 and 360×800 (T22).

### 7.5 Route handlers

| Route | Caller | Auth | Answers |
|---|---|---|---|
| `GET /explore/go/[listingId]` | A card of the marketplace | none | Seals `{ ws, at }` for an hour and answers `302` to the page on the workspace's address with `?m=<seal>`, through the hop when the visitor is signed in. There `proxy.ts` opens the seal, keeps `{ ws, at }` sealed anew in the cookie `aak_market` (httpOnly, on https a `__Host-` cookie since M25, up to 90 days, the longest the window of §10.3 may be set to; the rule counts the days) and drops `m` from the address. Unknown or unpublished → `302` to `/explore` |
| `POST /api/webhooks/payments` | The gateway | `X-Razorpay-Signature` | `200` for every verified event, handled or ignored; `401` for a bad signature; `500` only when the database write fails (the gateway retries) |
| `GET /api/covers/[listingId]` | `<img>` on public pages | none | `302` to a presigned GET (600 s) with `Cache-Control: public, max-age=300` when the listing is published and its workspace active; else `404` |
| `GET /api/previews/[lessonId]` | The preview player | none | `302` to a presigned GET of the lesson's 480p copy (or its file) when the lesson is published, marked `preview`, and its run is the run of a published listing of an active workspace; else `404`. **Replaced by M22 on 28 Dec 2026** by `/api/video/[lessonId]/master.m3u8` and `/picture`: links that end |
| `GET /api/files/[...key]` (changed) | Download links | session | New purposes: `invoice` (its buyer, or the superadmin; looked up in `invoices` by key, so it works whatever workspace is active), `certificate` (its learner, in whatever workspace they are signed in, or the run's staff in theirs; by `enrollments.certificate.fileKey`, while the enrolment is active), `payout-file` (the superadmin only) |

`proxy.ts` lets `explore`, `legal/` and `pay/` (T16) through signed out on the main site, and `/`, `c/` and `report` (T20c) on an address, rewriting the address's `/` and `c/…` to `/school/<workspace>/…` (§7.1); `api/` is already excluded.

## 8. Server

Inputs are Zod schemas in `lib/schemas/store.ts`; job payloads in `lib/schemas/jobs.ts`. Errors are `AppError` codes (03 §4.1). "Tags" are server cache tags expired with `updateTag` in actions and `expireTags` in jobs and route handlers; every action also expires the actor's `screens` tag (02 §6.2).

### 8.1 Cache tags (added to `lib/cache-tags.ts`)

| Tag | Carried by | Expired by |
|---|---|---|
| `listing:<listingId>` | the course page | `saveListing`, `publishListing`, `unpublishListing`, `setLessonPreview`, review writes and moderation, `removeListing`, the cover action |
| `store:ws:<workspaceId>` | the workspace's page | the same, and `setWorkspaceListings` (suspend, restore, module change) |
| `store:market` | the marketplace pages | publish, unpublish, remove, restore, `setWorkspaceListings`, rating changes |
| `platform:<key>` | platform settings reads, legal pages, the store gate | `savePlatformSetting` |
| `content:<offeringId>` (existing) | the outline | lesson actions as today, and `setLessonPreview` |

The `public` cache profile is added to `next.config.ts`: `{ stale: 300, revalidate: 60, expire: 3600 }`. A tag expires what the server keeps at once; a CDN copy lives at most `s-maxage=60` more (the bundled `cdn-caching.md`: on-demand revalidation does not purge a CDN). Checkout reads the price live, so a stale page can never charge a stale price. Since D32 (27 Dec 2026) the app's pages are answered by our own server and pass no CDN, so no copy of a public page is kept at an edge and nothing is cleared there; if they go behind one again, `lib/integrations/cdn.ts` clears by tag where a public tag is expired (02 §6.5).

### 8.2 DAL functions

| Function | File | Access | Notes |
|---|---|---|---|
| `getMarketplace({ q, order, page })` → `{ open, rows, total }` | `lib/data/store-public.ts` | public | nothing while the store is closed; inner `readMarket` (`'use cache'`, `public`, tag `store:market`) inside `acrossWorkspaces`: `{ status: 'published', workspaceActive: true }` plus `$text` or the order; 12 a page; workspace names by one `$in` on `workspaces` |
| `getWorkspaceStore(slug, page)` | same | public | workspace by `slug` (platform-wide); 404 unless active with `store` on; inner read `withWorkspace(id)` |
| `getCoursePage(workspaceSlug, courseSlug)` | same | public | listing by slug inside `withWorkspace`; outline from `readLessonTree` filtered to published lessons; teacher names by `$in`; 10 newest published reviews; cached per listing |
| `listCourseReviews(listingId, page)` | same | public | live; 10 a page; `published` only |
| `coverFor(listingId)`, `previewFor(lessonId)` | same | public | the two public route handlers' checks |
| `getStoreState()` | `lib/data/platform-settings.ts` | public | `{ open, missing[] }` from §10.11, cached by `platform:*` tags |
| `getPlatformSettings()` | same | superadmin | live: `{ values, changedAt, needs }`, every section as stored, the day each was last changed, and `storeNeeds` (the nineteen things the store needs, each with its section and whether it is given) |
| `sellableFor(viewer, { item, id })` | `lib/data/listings.ts` | record: a course by its run (`requireTeach`, which whoever runs courses also passes), a test on its own (`requireManage`), a series (`requireSeries`) | what a page is of: its ids, title, cover, and whether students can open it yet. Every selling action starts here |
| `getSellingTab({ item, id })` | `lib/data/listings.ts` | `store.manage` + record (`sellableFor`: `requireTeach` for a course's run, `requireManage` for a test on its own, `requireSeries` for a series) | the page as saved with the card it shows as, or the web address a new one would get; whether the course is live, the store open and the teacher terms still to accept; the fees; the link; the published lessons marked as previews, in the course's order (none for a test or a series). The screen's reviews are `listReviewsForSelling` |
| `setWorkspaceListings(workspaceId, active)` | same | called by M19's `platformSuspend`, `platformRestore`, `platformSetModules` and `platformSetKind` (a kind brings its own modules) | `updateMany` + the workspace's tag and the marketplace's; every page of a workspace carries its tag |
| `getCheckout(workspaceSlug, courseSlug)` | `lib/data/checkout.ts` | public, live | `{ state, workspace, page, gst, buyer, order, opens }` (`order`: the buyer's newest order of the page, for the return from paying): the live price and the GST inside it, the viewer's name, e-mail, phone and State to prefill, and one state: `open`, `closed` (the store), `owned`, `ended` (its last day past), `full`. Not found unless the page is on sale |
| `getPayPage(seal)` | same | public, live | the payment page's one order, named by its sealed link: `pay` (what is bought, from whom, the amount and its GST, what the gateway's window needs, where to go back), `done` once it is no longer waiting to be paid, `ended` for a link that is altered or over half an hour old (T16) |
| `pageOnSale(slug)`, `refusalFor(page, learnerId, now)` | same | internal, inside the page's workspace | the page as the checkout and `placeOrder` read it; why this person cannot buy it now (`ended`, `owned` while it is still open to them, `full`). Where the thing opens once theirs is `opensAt` of `lib/domain/store.ts`, which the receipt, the purchases list and a gift's notice share |
| `learnerOf(buyer, who, typed)` (T20d) | same | internal, inside the page's workspace | §10.12: `{ id, by: 'me' \| 'id' \| 'email' }`, or null for an ID nobody here holds and for half an e-mail |
| `getPhoneSharing()`, `sharePhoneHere(viewer, share)` (T20d) | `lib/data/users.ts` | `'account'`; a learner at a workspace's address | `{ ending, shared, school }` for an account with a phone number, null otherwise; the tick is written on the viewer's own membership there (STO-20) |
| `marketLink(listingId)` | `lib/data/store-public.ts` | public | where a marketplace card leads: the workspace's own address and the page's, for a page on sale of an active workspace |
| `createOrder(input)` | `lib/data/orders.ts` | internal | computes every amount (§10.1–§10.3); inserts `created` (or, for an amount of 0, `paid` and then fulfils). An order of the same buyer, learner, page, price and coupon that is still `created` and under 30 minutes old is answered instead of a second one |
| `gatewayOrderFor(order)` | same | internal | the gateway's order for a `created` order, asked for once and kept (`gateway.orderId`): the gateway makes a second for a receipt it has seen (§9.3). A failure leaves the order waiting, and the next press of Pay asks again |
| `markPaid(orderId, payment, now)` | same | internal | §10.4; conditional update from `created` or `failed`, for a `captured` payment of the gateway order this order holds. Answers `paid`, `amount` (it differs: marked, never given) or `unchanged` |
| `confirmCheckout(orderId, fields, now)` | same | internal (the payment page's action) | the signature worked out again with the gateway order we hold; the payment asked of the gateway; `markPaid`, `fulfilOrder`. Answers how the order stands: `fulfilled`, `confirming`, `amount`, `full` |
| `payFromWebhook(gatewayOrderId, payment, now)`, `noteFailedPayment(gatewayOrderId, error)` | same | webhook | the order found by `findOrderByGateway`, then, in its own workspace, `markPaid` and the `storeFulfil` job; a failed try is only noted (`gateway.lastError`) |
| `settleFromGateway(order, now)` | same | worker (the sweep) | `listOrderPayments`; a captured try pays and gives the order |
| `readPlatformSetting(key)` | `lib/data/platform-rules.ts` | internal | a setting as stored, read without a cache: for an order's writes and for the worker, which runs outside Next and cannot load the cached read |
| `fulfilOrder(orderId, now)` | same | internal | one transaction (§10.4); then the invoice job, the receipt and tags. Answers `fulfilled`, `full` (a course with no seat left: `problem: 'full'`, nothing given), `ended` (its last day has passed, M23: `problem: 'ended'`, nothing given) or `unchanged` (not paid, already given, or marked for a person) |
| `refundOrder(orderId, { by, actorId, reason }, now)` | same | internal | §10.6; who may, and until when, is `refundBy`'s to say, and a refusal is thrown; one transaction, then the `storeRefund` job. An order kept for a person (an amount that differed, a full course) is refunded the same way; a course that filled up after the payment is refunded by `fulfilOrder` itself, as `system` |
| `askRefund(orderId, buyer, now)`, `declineRefundRequest(orderId, by)` | same | internal | the learner's own request: granted at once, or, from the fourth in 90 days, kept on the order for a person (`'started'` or `'review'`); a request that waited, not granted |
| `sendRefund(orderId, now, lastTry)`, `checkRefund(orderId, now)`, `settleRefund(orderId, status, now)`, `refundFromWebhook(paymentId, refundId, status, now)` | same | worker, webhook | the gateway's side: the payment's own amount under the order's number, once; a slow refund asked about; the gateway's answer settles the order (`refunded` and the credit note's job, or `problem: 'refund'`); the webhook finds the order through the payment's gateway order and settles only the refund that order holds |
| `resendRefund(orderId, actorId)` | same | internal | takes the mark off a refund that did not go out, writes it to the activity log and queues `storeRefund` anew; CONFLICT unless the order is `refunding` with `problem: 'refund'` |
| `addLedgerLine(by, share, now)` | same | internal (the console's action) | an `adjustment` line in the workspace in scope, with its audit entry |
| `findMyOrder(buyerId, ref)`, `refundsLately(buyerId, now)` | `lib/data/purchases.ts` | `'account'` | `acrossWorkspaces`, always `{ buyerId }`: the order of this number that this account paid for; its own refunds of the last 90 days |
| `findAnyOrder(ref)` | `lib/data/platform-store.ts` | superadmin | `acrossWorkspaces`, by the order's number |
| `findOrderByGateway(gatewayOrderId)` | same | webhook | `acrossWorkspaces`, returns only `{ _id, workspaceId }` |
| `getEarningsSummary()`, `listSales({ page, status, source })`, `getSale(ref)`, `getPayoutAccount()`, `listPayouts(page)` | `lib/data/earnings.ts` | `store.sales` | live; the Earnings page's reads, in a file of their own because they ask who is signed in (`next/navigation`), which the worker cannot load, while `orders.ts` and `payouts.ts` are the worker's too. Of a learner only the name is read; of an account only what may be shown |
| `getEarningsCharts(now?)` | same | `store.sales` | live (Q37): the share of each of the last 12 weeks, own link and coupon beside marketplace (`shareWeeks`), and this month's sales and share by where they came from (`shareSources`); two aggregations of the ledger's `sale` and `refund` lines from `{ workspaceId, at }`, grouped by the database into at most 36 and 3 rows. Weeks and months are India's. `getEarningsSummary` also gives what paid payouts sent this month |
| `listCouponPages()` | `lib/data/coupons.ts` | `store.manage` | the workspace's pages a new coupon can be for (saved or on sale, newest first, at most 100) |
| `listMyPurchases(buyerId, page, within?)`, `getMyPurchase(buyerId, ref, now, within?)` | `lib/data/purchases.ts` | `'account'` | always `{ buyerId }`: `acrossWorkspaces`, or inside one workspace (`within`) for a learner on its address, where another workspace's order number opens nothing. Ten a page, newest first, `failed` left out. One purchase carries its invoice and credit note (by `orderId` and `buyerId`), where it opens, `refundStanding`'s answer while it is theirs and was paid for, whether the buyer is the one who learns, and their review |
| `getMyCourseExtras(userId, offeringId)` | `lib/data/purchases.ts` | internal, inside the course's workspace, for the viewer's own account | of their active enrolment: the day it was finished, the certificate's file once made, and, where a fulfilled order gave them the course, its number with their review. A review hidden with the refund of an earlier purchase is not shown: the next is written afresh |
| `refundStanding(order, now)` | `lib/data/orders.ts` | internal | what the learner's own request would be answered now: until when, the days of the window, and `refundBy('buyer', …)`'s refusal or none. The request itself asks again |
| `listCoupons(page)` | `lib/data/coupons.ts` | `store.manage` | |
| `findCoupon(code, listingId)` | same | internal | active, not ended, under its uses, for this listing or all |
| `savePayoutAccount(details, actorId, now)` | `lib/data/payouts.ts` | internal (`changePayoutAccount`) | seals the number and the PAN; `holdUntil`; audit with the last four characters |
| `preparePayoutBatch(batch, tdsBps, actorId, now)`, `payoutStanding(now)`, `workspacesDue(now)`, `payoutsToPay(batch)`, `keepBankFile(batch, ids, key)`, `openPayoutAccount(sealed)` | same | worker only | §10.7: the workspaces with a line due (ids alone, across workspaces); one workspace's payout, in one transaction; the run's payouts still to be paid, with the accounts opened, for the bank's file. `openPayoutAccount` is the only reader of the sealed details |
| `markPaid(payoutId, paid, actorId)`, `markFailed(payoutId, failure, actorId)` | same | internal (the console's actions) | from `prepared` only; a failed payout lets go of its lines |
| `listReviewsForSelling({ item, id }, page)` | `lib/data/reviews.ts` | `store.manage` + record (`sellableFor`) | every review of the page that sells the thing, with how each stands, newest first, 10 a page |
| `saveReview(order, account, input, now)`, `reportReview(reviewId, report)`, `moderateReview(reviewId, what, by, now)`, `hideReviewOf(orderId, now, session)` | `lib/data/ratings.ts` | internal, inside the review's workspace | §10.9: the writes of a review, each with the page's rating in one transaction; none reaches `next/*`, since the refund calls the last from the worker too |
| `findOrderLearntBy(learnerId, ref)` | `lib/data/purchases.ts` | internal | the order of that number by which the account learns, in whatever workspace |
| `findAnyOrder`, `findAnyPayout`, `isPayoutFile`, `listBatches`, `listBatch(batch, page)`, `payoutReadiness(now)` (T11, T12), `findAnyReview` (T13), `listReviewsToModerate(page, hidden?)` | `lib/data/platform-store.ts` | superadmin | `acrossWorkspaces`; ten a page |
| `listAllOrders({ q, show, page })`, `getAnyOrder(ref)`, `getOrderFigures(now)` (T20) | `lib/data/platform-store.ts` | superadmin | `acrossWorkspaces`. The list: ten a page; `q` is an order number, or the e-mail of an account (found among users, then by `buyerId`), exact, and then every order of it whatever is shown; else an order with a problem (newest first), a `fulfilled` order with a refund asked for (the longest wait first), or all (newest first, counted from the collection's own count). One order: every fact, the invoice's and credit note's numbers, and `marginOf` once paid. The figures: one aggregation of paid, standing orders of more than nothing, by India's day and source, from the earlier of 29 days back and the first of the month, shaped by `salesFigures` (`lib/domain/store.ts`); the orders with a problem by which; the requests that wait and the oldest |
| `batchTotals(batch)`, `getAnyPayout(payoutId)` (T20) | `lib/data/platform-store.ts` | superadmin | a run's sums by status (`sumPayouts`), its bank file, and whether the worker is still at it (`payoutRun`, `lib/queue.ts`: `running`, `failed` or neither); one payout with its workspace, the account's holder, last four digits and IFSC (never the sealed number), its sales counted from the ledger, and `payoutReference` |
| `listComplaints({ show, kind?, page })`, `getComplaint(number)`, `getComplaintFigures(now)` (T20) | `lib/data/platform-store.ts` | superadmin | platform-wide, no workspace in scope. Open ones by `resolveBy`, settled ones by `resolvedAt` downwards, ten a page. The figures: open, how many of them are reports, how many fall due within 24 hours with the nearest, how many are late, and those settled this month in India with how many by their time |
| `searchAllListings` (T20c) | `lib/data/platform-store.ts` | superadmin | `acrossWorkspaces` |
| `getCertificate(code)` (changed) | `lib/data/results.ts` | public | a test attempt's code first, then an enrolment's (§8.4) |

`acrossWorkspaces` is called by exactly these new files, which T7–T21 add to 02 §7.4's list and to its test: `lib/data/store-public.ts`, `lib/data/purchases.ts`, `lib/data/orders.ts` (`findOrderByGateway` only), `lib/data/platform-store.ts`, `lib/data/payouts.ts` (`preparePayoutBatch` only), `worker/jobs/store.ts` (the sweep, workspace ids only), and the extended `lib/data/results.ts`.

### 8.3 Actions

| Action | File | `can` | Input | Does | Errors | Audit |
|---|---|---|---|---|---|---|
| `saveListing` | `app/(app)/courses/[offeringId]/selling/actions.ts` | `store.manage` | `{ item, id, pricing, price (rupees text), accessKind, days, until, summary, slug }`; `id` is the run of a course, or the test's or series' own | upsert the course's listing; rupees to paise (§10.8) | VALIDATION; CONFLICT (slug taken) | `listing.saved` (price, summary, slug before and after) |
| `publishListing` | same | `store.manage` | `{ offeringId, acceptTerms? }` | §10.11 gate; a price set; the run published; teacher terms (version check, `settings.store`) | CLOSED "Selling opens soon…"; VALIDATION "Set a price or make the course free first."; CONFLICT "Publish the course first." | `listing.published`; `store.terms_accepted` |
| `unpublishListing` | same | `store.manage` | `{ offeringId }` | to `draft`; the Undo calls `publishListing` | — | `listing.unpublished` |
| `setLessonPreview` | same | `store.manage` | `{ offeringId, lessonId, preview }` | lesson must be published | CONFLICT "Publish the lesson first." | `lesson.preview` |
| `createCoupon`, `endCoupon`, `restartCoupon` | `app/(app)/earnings/coupons/actions.ts` | `store.manage` | `{ code, percent, listingId?, maxUses?, endsOn? }`; `{ couponId }` | | CONFLICT (code taken) | `coupon.created`, `coupon.ended`, `coupon.restarted` |
| `changePayoutAccount` | `app/(app)/earnings/payouts/actions.ts` | `store.payouts` | `{ holder, number, numberAgain, ifsc, pan, password }` | `checkPassword` (`lib/auth/sign-in.ts:17`); seal; `holdUntil`; e-mail the Owner, every `store.payouts` holder and the actor | VALIDATION; UNAUTHENTICATED "Your password is not right."; RATE_LIMITED (3 a day per workspace) | `payout_account.changed` (last 4 digits before and after) |
| (signing in) | M19's `sendLearnerCode`, `confirmLearnerCode`, `pinSignIn` | public, on the address | — | the checkout's first step is the address's own sign-in, with `next` the checkout page; for a page on sale it lets a new person in whatever `joining` says | as M19 §8.9 | — |
| `saveBuyer` | `app/(public)/school/[workspace]/c/[slug]/buy/actions.ts` | `'account'` | `{ name, phone, state, sharePhone }` | writes them on the account, and `phoneShared` on the membership once there is one | VALIDATION | — |
| `checkCoupon` | same | public | `{ workspace, course, coupon }` | returns `{ code, percent, discount, amount, gst }` | VALIDATION "This coupon is not valid for this course."; RATE_LIMITED | — |
| `placeOrder` | same | `'account'`, on the address | `{ slug, coupon?, consent, adult, who, typed }` (`who`: `me` or `other`; `typed`: the other person's e-mail or ID, §10.12) | refuses a suspended membership; finds who will learn (`learnerOf`), and it is their standing, not the buyer's, that refuses a thing already owned; `createOrder`; a paid order gets a gateway order and answers `{ next: '<main site>/pay/<seal>' }`, opened as a page load; an amount of 0 fulfils and answers the thing itself, or for a gift the checkout, which says it is theirs | VALIDATION on `typed` (§10.12); CLOSED (store closed, run full, listing gone, its last day past); CONFLICT (already theirs; membership suspended); INTEGRATION | `order.created` |
| `confirmPayment` | `app/(public)/(site)/pay/[ref]/actions.ts` | public: the sealed link names the order | `{ seal, paymentId, gatewayOrderId, signature }` | `confirmCheckout`: `verifyCheckout`; `getPayment`; `markPaid`; `fulfilOrder` inline | CLOSED (the link has ended); FORBIDDEN (signature, or not this order's gateway order); returns `{ state: 'fulfilled' \| 'confirming' \| 'amount' \| 'full' }` | via `markPaid`, `fulfilOrder` |
| `requestRefund` | `app/(app)/purchases/actions.ts` | `'account'` | `{ ref }` | §10.6; answers `{ state: 'started' \| 'review', message }`, the words the page then says | CLOSED "The 7-day refund window ended on …", "You have started a test of this…"; CONFLICT (already started); RATE_LIMITED (5 a day) | `order.refund_requested` |
| `postReview` | same | `'account'` | `{ ref, rating, text }` | the order of that number, fulfilled and not refunded, by which the viewer learns; refused for whoever sells the thing; upsert; rating pipeline (§10.9); tags; answers `{ status: 'published' \| 'held', message }` | FORBIDDEN "Only learners who bought the course can review it."; CONFLICT "This review was hidden. Write to us if that is not right."; RATE_LIMITED (10 an hour) | — (reviews keep `editedAt`) |
| `reportReview` | `app/(public)/school/[workspace]/c/[slug]/actions.ts` | `'member'` | `{ reviewId, reason, details? }` | a published review of that workspace; `$inc` reports; reason and details kept (last 5) | NOT_FOUND "This review is no longer there."; RATE_LIMITED (10 an hour) | — |
| `raiseComplaint` | `app/(public)/(site)/legal/contact/actions.ts` | public | `{ name, email, orderRef?, text }` | number from `documentCounters`; `resolveBy`; acknowledgement e-mail queued at once | RATE_LIMITED (5 an hour per IP, 3 a day per e-mail) | — (the complaint is its own record) |
| `savePlatformSetting` | `app/(platform)/platform/selling/actions.ts` | `platformAction` | `{ key, value }` | parse by the key's schema; `history` `$push` with `$slice: -50`; policies raise their version | VALIDATION | the setting's `history` |
| `refundAnyOrder`, `declineRefund`, `addAdjustment` | `app/(platform)/platform/orders/actions.ts` | `platformAction` | `{ ref, reason }`; `{ ref, reason }`; `{ workspaceId, direction, amount, reason }` | `refundOrder` (`by: 'superadmin'`); e-mail; a signed `adjustment` line | CONFLICT (state); CLOSED (over 6 months, §10.6) | `order.refunded_by_platform`, `order.refund_declined`, `earning.adjusted` |
| `resendAnyRefund` | same | `platformAction` | `{ ref }` | `resendRefund`: **Send refund again** in the window of an order whose refund did not go out | CONFLICT (on its way, or done) | `order.refund_resent` |
| `preparePayouts`, `markPayoutPaid`, `markPayoutFailed` | `app/(platform)/platform/payouts/actions.ts` | `platformAction` | `{}`; `{ payoutId, bankRef, paidOn }`; `{ payoutId, failure }` | enqueue `storePayouts`; set paid and e-mail the Owner; set failed and clear `payoutId` on its lines | CONFLICT (tax on payouts unconfirmed; a batch already preparing) | `payout.prepared` (per workspace, in the job), `payout.paid`, `payout.failed` |
| `removeListing`, `restoreListing` (T20c), `hideReview`, `publishReview`, `restoreReview` | `app/(platform)/platform/complaints/actions.ts` | `platformAction` | ids, reason | | | `listing.removed`, `listing.restored`, `review.hidden`, `review.published`, `review.restored` |
| `replyToComplaint` (T20) | same | `platformAction` | `{ complaintId, text, status }` | one update: the reply is added, the status set, and `resolvedAt` kept from the first answer that settled it or taken away when it is opened again; then `mail-complaint-reply-<complaintId>-<n>` to whoever wrote, saying whether it is closed | CONFLICT "A complaint holds 20 replies. Write to them by e-mail."; 404 for one that is none | — (the replies are kept in the complaint) |

All learner-facing actions on another workspace's record find it by the viewer's account (`buyerId`) through `lib/data/purchases.ts`, then write inside `withWorkspace(order.workspaceId)`.

### 8.4 Jobs (`compute` queue unless noted; payloads carry `workspaceId`, 02 §11)

| Job | Payload | Id | Does |
|---|---|---|---|
| `storeFulfil` | `{ workspaceId, orderId }` | `fulfil-<ws>-<orderId>` | `fulfilOrder` (a no-op when done) |
| `storeInvoice` | `{ workspaceId, orderId, kind }` | `invoice-<ws>-<orderId>`, `credit-<ws>-<orderId>` | §10.5: counter and document in one transaction (skipped if the document exists), PDF, key `<ws>/invoice/<invoiceId>/<buyerId>/<uuid>.pdf`, then `mail/send` receipt (`mail-receipt-<orderId>`) or refund e-mail (`mail-refund-<orderId>`) with the download link |
| `storeRefund` | `{ workspaceId, orderId }` | `refund-<ws>-<orderId>` | the gateway refund of the payment's own amount (what was really paid, also where it differed from the order's) with `X-Refund-Idempotency: <ref>`; stores its id; 5 tries, then `problem: 'refund'` with what the gateway said (`refund.error`). The gateway pays a refund out of our balance with it and refuses one it cannot cover (§9.3), so a refused one is asked for again by the sweep a quarter of an hour, 1, 6, 24 and 48 hours after it was requested, and by a person at any time (`resendRefund`). One the gateway took and then could not send is only asked for again by a person, under a key of its own (`<ref>-<last six of the lost refund's id>`): the first key would answer with the lost one. An order nothing was paid through the gateway for is settled without it |
| `storeSweep` | `{ workspaceId }` | `storeSweep-<ws>-<quarter hour>` | orders `created` 15 minutes to 3 days old: ask the gateway (`listOrderPayments`), pay a captured one. Each is asked in the one run that meets it at a quarter hour, 1, 6, 24 and 48 hours, and once more before it is given up, so an abandoned checkout costs six calls, not 288; `paid` not fulfilled after 2 minutes: fulfil; `refunding` over an hour: `getRefund`; `created` over 3 days: `failed`; a `fulfilled` order without an invoice after an hour, and for a day: queue it |
| `storeSweep` scheduler | `{}` | scheduler `*/15 * * * *`, `Asia/Kolkata` | reads, across workspaces, only the distinct `workspaceId` of orders in those states, a sale given in the last day among them (index `{ status, createdAt }`), and enqueues one job each |
| `storePayouts` | `{ batch, actorId }` | `payouts-<batch>` | a platform job (no single workspace): §10.7 per workspace inside `withWorkspace`; writes the bank file (`000000000000000000000000/payout-file/<fileId>/<actorId>/<uuid>.csv`: a key of the usual shape whose workspace is the platform's own id, purpose `payout-file`) listing every payout of the run still to be paid, notes it on each, and deletes the file an earlier pass wrote; a second pass the same day takes only what the first did not. Queued with one try: a run that fails is started again by hand. `AutoRefresh` on the page shows progress |
| `refundWorkspace` (T20c) | `{ workspaceId, actorId, reason }` | `refundWorkspace-<ws>-<run>-<ms>` | under `core`. Up to 50 of `runningOrders`, each through `refundOrder(by: 'superadmin')` with the reason of the suspension; a run that found 50 asks for the next. An order refunded already is not found again, so a run repeated does nothing twice |
| `accessNotice` (T20b) | `{ workspaceId }`; the scheduler's has none | `accessNotice-<ws>-<IST day>`; scheduler `0 9 * * *`, `Asia/Kolkata` | listed under `core`, so it runs whatever the workspace's modules are by then. The scheduler's run reads, across workspaces, only the distinct `workspaceId` of active enrolments and of grants whose `accessUntil` lies within the next 7 days and that carry no `accessNoticeAt`, and enqueues one job each. In a workspace: 500 at a time, each learner is marked (`accessNoticeAt`) and then told, by the run that marked them, so two runs tell once; those of one thing that end on one day share one `notify`; a course, test or series that is gone is marked and told nothing |
| `courseCertificate` | `{ workspaceId, enrollmentId }` | `cert-<ws>-<enrollmentId>` | a job of the `store` module, queued, when `store` is on, wherever M20 records a course complete: inside `settleCompletion` when it finishes the course, and for each learner `recomputeCompletion` newly completes (`lib/data/completion.ts`, M20 §8); needs an active enrolment with `completedAt` (M20, SMP-08) and makes nothing without; code given once by a conditional update; one landscape page drawn by `drawCertificate` (`worker/pdf.ts`, shared with a test's certificate): "Certificate of completion", the learner's name as the workspace keeps it, "completed *course*, from *workspace*, on *date*", the QR code of `/v/<code>`, signed by the run's first teacher for the workspace and by the platform; key `<ws>/certificate/<enrollmentId>/<studentId>/<uuid>.pdf`; in-app notice `certificate.issued` once, by the run that kept its file, and `mail-cert-<enrollmentId>` (none for a student with no e-mail), both leading to the course's own page (`/courses/<offeringId>`), where **Download certificate** is. It is asked for once: a job that failed five times is tried again from the console's jobs |
| `mail/send` | | `mail-checkout-<otpId>-<ms>`, `mail-payout-<payoutId>`, `mail-bank-<ws>-<ms>`, `mail-complaint-<complaintId>`, `mail-complaint-reply-<complaintId>-<n>`, `mail-gift-<orderId>` (from `fulfilOrder`, to the learner of an order someone else paid for) | the e-mails of §4, from new pure templates in `lib/domain/email-templates.ts` |

The job wrapper of M19 runs a job inside `withWorkspace(payload.workspaceId)` and skips it when its module is off. `storeFulfil` and `storeSweep` are listed under `core`, so they run whatever the workspace's modules are by then: a learner who paid is given what they bought. `storePayouts` has no workspace and must still run when a workspace has `store` off (money owed is paid, §6.2): T12 adds a "platform job" case to the wrapper, and §19 Q26 asks the lead to confirm it.

The `/v/[code]` check: `getCertificate(code)` reads `Submission` (today, `lib/data/results.ts`), then `Enrollment` by `certificate.code` through `acrossWorkspaces`, reading that workspace only, and answers `{ of: 'test', … }` or `{ of: 'course', name, course, workspace, completedOn, valid }`. Valid while the enrolment is active and its order, if any, is neither `refunding` nor `refunded`. The page prints "Certificate of completion", the learner's name, the course as it is named now, the workspace and the date; when it no longer stands, "No longer valid" and why.

### 8.7 What happens to students when something ends (STO-17, STO-18, STO-21)

- **Taking out a student who paid** (M19's `removeMember`, M20's `setEnrollmentStatus` and the drops of `changeEnrollments`; a group or batch change gives or takes nothing that was bought, so it asks nothing): refused, through `standingPurchase` (`lib/data/orders.ts`), while one of their orders there is `fulfilled` and its access still runs: "Riya paid ₹499 for Physics Basics. Refund it first." Suspending a student stays possible; it stops them from signing in and is not a way round: their panel says "Riya paid for this. Refund it, or let them back in."
- **Suspending a workspace** (M19 J8) now asks **What about its students?**: "They keep what they have" sets `studentsKeep`: students still sign in and learn, nobody new joins, nothing is sold, staff cannot work. "Refund them" closes the address and runs `refundWorkspace`: every `fulfilled` order of the last 6 months whose access still runs, through `refundOrder(by: 'superadmin')`, 50 at a time; older ones are listed for a person. The window says both numbers first: "214 orders, ₹98,430." As built: `openWorkspaceAt` (`lib/auth/host.ts`) keeps the address of a suspended workspace open while `studentsKeep` is set, with `studentsOnly` on its `School`; a session at the address, and the student app's, hold there, the main site's does not; a code's sign-in refuses whoever is not yet a member ("… is not taking new students now."), and so do a join link and a test's link; whatever sells asks `activeWorkspaceAt`, which answers nothing. Restoring forgets the choice. `runningOrders(now, limit)` gives the orders, their sum and the count of older ones
- **A workspace turned off, its owner gone:** due earnings are still paid (§6.2).
- **Hiding one lesson** (`hiddenByPlatform`) or taking a listing off sale leaves everything else as it was. Each is one action of the console, written to the workspace's activity log with "Platform support" as who did it (M19 Q7), and an e-mail to the Owner with the reason and how to answer.

| Action | File | `can` | Does | Audit |
|---|---|---|---|---|
| `refundSale` | `app/(app)/earnings/actions.ts` | `store.refund`, module `store` | `{ ref, reason }`: the order of that number in this workspace, then `refundOrder(by: 'workspace')`, which refuses a sale already in a payout. **Refund** in the sale's panel on Earnings, with **Reason** | `order.refunded_by_workspace` (reason) |
| `sharePhone` | `app/(app)/profile/actions.ts` | `'account'`; a learner at a workspace's address, NOT_FOUND elsewhere | `{ share }`: `phoneShared` on their own membership there | — |
| `reportPage` | `app/(public)/school/[workspace]/report/actions.ts` | public, from a workspace's address only (`requestHost`) | a complaint `RPT-…` with its kind, page, `whose` for a private picture, `resolveBy` and the workspace of that address; e-mails every superadmin at once for the kinds counted in hours (within 72); 5 an hour a connection, 3 a day an e-mail | — |
| `hideLesson`, `showLesson`, `removeListing`, `restoreListing` | `app/(platform)/platform/complaints/actions.ts`, on `lib/data/takedowns.ts` | `platformAction` | one write inside the record's workspace; with `complaintId`, hiding or removing also settles that report (`done: hidden`); the owner is e-mailed what, why and how to answer (`mail-taken-<id>-<ms>`) | `lesson.hidden`, `lesson.shown`, `listing.removed`, `listing.restored` |
| `settleReport` | same | `platformAction` | `{ complaintId, done, reason }`: an open report only, never a complaint about a purchase | — (kept in the complaint) |
| `enterOrder` | same | `platformAction` | `{ page, text }` (§19 Q34): a complaint `ORD-…` of kind `order`, three hours, under the workspace whose address the page names | — |
| `platformSuspend` (M19, changed) | `app/(platform)/platform/actions.ts` | `platformAction` | `{ workspaceId, reason, students: keep · refund, complaintId? }`: sets `studentsKeep`; `refund` queues `refundWorkspace`; from a report it settles it | `workspace.suspend` with `after.students` |
| `setHandLimit` | `app/(platform)/platform/actions.ts` | `platformAction` | `{ workspaceId, limit }`: a whole number from 0 to 10,00,000, or empty for no limit | `workspace.hand_limit`, with the limit that was and the one that is, in that workspace's activity log |

`assertHandRoom(known, strangers)` (`lib/data/hand-limit.ts`) is asked by every action that adds someone without a sale, before it writes anything: M20's `addStudents` (the accounts it found, and how many e-mails have none yet), `changeEnrollments` (the file's rows that add), `setEnrollmentStatus` when it takes a student back, and `joinCourse` (through `handRoomFor`, in a learner's words); M20b's `giveTest` and `giveSeries` by name; the batch enrolment of `app/(app)/admin/offerings/actions.ts`; M23's invites. M19's `addMembers`, `importMembers` and `makeIds` give no course, so they add nobody who counts and ask nothing. `handStanding()` gives `{ used, limit }` or null where there is no limit, to People through `getHandStanding()` (`members.manage`) and to the console's window through `getWorkspace`.

## 9. Integrations

### 9.1 `lib/integrations/payments.ts` (server) — Razorpay, plain `fetch`

No package: the adapter needs five HTTPS calls with Basic auth and two HMACs, which `fetch` and `node:crypto` do in fewer lines than wrapping an SDK (03 §2.1). Every call has a 10-second timeout and turns a vendor error into `AppError('INTEGRATION', 'Payments are unavailable. Try again in a minute.')` after logging it (03 §3.12).

```ts
export function paymentsConfigured(): boolean;
export type GatewayPayment = { id: string; orderId: string; amount: number; currency: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed'; method: string | null;
  fee: number | null; tax: number | null; error: string | null };
export async function createGatewayOrder(input: { ref: string; amount: number; workspaceId: string }): Promise<{ id: string }>;
export function checkoutOptions(input: { gatewayOrderId: string; amount: number; title: string;
  prefill: { name: string; email: string; phone: string } }): CheckoutOptions; // JSON for the browser
export function verifyCheckout(input: { gatewayOrderId: string; paymentId: string; signature: string }): boolean;
export async function getPayment(paymentId: string): Promise<GatewayPayment>;
export async function listOrderPayments(gatewayOrderId: string): Promise<GatewayPayment[]>;
export async function createRefund(input: { paymentId: string; amount: number; key: string }): Promise<{ id: string; status: 'pending' | 'processed' | 'failed' }>;
export async function getRefund(paymentId: string, refundId: string): Promise<{ status: 'pending' | 'processed' | 'failed' }>;
export type PaymentEvent =
  | { type: 'paid'; gatewayOrderId: string; payment: GatewayPayment }
  | { type: 'failed'; gatewayOrderId: string; error: string }
  | { type: 'refund'; paymentId: string; refundId: string; status: 'processed' | 'failed' }
  | { type: 'ignored' };
export function parseWebhook(rawBody: string, signature: string | null): PaymentEvent; // throws AppError('FORBIDDEN')
```

| Function | Vendor call (read 16 Dec 2026) |
|---|---|
| `createGatewayOrder` | `POST https://api.razorpay.com/v1/orders` `{ amount, currency: 'INR', receipt: ref, notes: { workspace } }` |
| `checkoutOptions` | Standard Checkout options: `key`, `amount`, `currency`, `order_id`, `name: BRAND.product`, `description`, `prefill.{name,email,contact}`, `retry: { enabled: true, max_count: 4 }` (the docs recommend 4) |
| `verifyCheckout` | `hmac_sha256(gatewayOrderId + "|" + paymentId, PAYMENTS_KEY_SECRET)`, compared with `timingSafeEqual`; the order id is ours, never the browser's |
| `getPayment` | `GET /v1/payments/{id}` |
| `listOrderPayments` | `GET /v1/orders/{id}/payments` |
| `createRefund` | `POST /v1/payments/{id}/refund` `{ amount, speed: 'normal', receipt: key, notes: { order: key } }` with `X-Refund-Idempotency: key` |
| `getRefund` | `GET /v1/payments/{id}/refunds/{refundId}` (answered in test mode, 27 Dec 2026) |
| `parseWebhook` | HMAC-SHA256 of the raw body with `PAYMENTS_WEBHOOK_SECRET` against `X-Razorpay-Signature`, constant time; events `order.paid` (`payload.payment.entity`, `payload.order.entity`), `payment.failed`, `refund.processed`, `refund.failed`; everything else `ignored` |

### 9.2 `lib/integrations/payments-browser.ts` (client) — the browser half

It runs on one page only, `/pay/[ref]` on the main site: the gateway refuses a window opened from a site it has not registered and reviewed, and a workspace's address exists from the moment it is made. `placeOrder` answers the sealed link (`{ orderId, back }`, 30 minutes); after paying, the page goes back to the address, which shows the order from its own session.

Exports `openCheckout(options, handlers)`: loads `https://checkout.razorpay.com/v1/checkout.js` once and opens it with the options the server made; calls back with the three returned fields or "dismissed". It is the only file that names the vendor in the browser (law 8). Two rules bend for it and T5 records both in 03 in the same commit: 03 §2.5 says every file in `lib/integrations` is server-only, and the layer table forbids UI imports of integrations; `components/pay-button.tsx` is the one importer (§19 Q25).

### 9.3 How it was checked, and what T5 verifies first

Read on 16 Dec 2026 from razorpay.com/docs: Orders API (create, fetch payments), Standard and Hosted Checkout, payment signature, webhooks (setup, validation, best practices, payment, order and refund payloads), capture settings, late authorisation, refunds API, the payment entity. Not read: the fetch-refund page, the account's test-mode behaviour, and the exact unit of `fee`. **T5 step 1, before any code:** in a Razorpay test account, create an order of 100 paise; pay it in Standard Checkout with the current security headers (`Permissions-Policy … payment=()`, `next.config.ts:13`, may block parts of the window); record the handler fields, the `order.paid` body and headers, the `fee`/`tax` units, a refund's events, the response to a duplicate `receipt`, whether UPI is charged, and whether a window opened from a sub-domain of the registered site is accepted in live mode; paste the results into `PROGRESS.md`. If any of it differs from §9.1, change the adapter's inside, never its callers.

**Checked on 27 Dec 2026** (T5 step 1; test mode, with the keys of a test account the owner lent for now; the full record is in `PROGRESS.md`). As §9.1 says, with these to know:

- **A receipt is not unique.** The gateway makes a second order for a receipt it has seen. Our order keeps the gateway order id it was given (`gateway.orderId`) and never asks twice (T8).
- **An order of less than 100 paise is refused** (`400`, "Order amount less than minimum amount allowed"). `validPrice`'s least price is far above it; a free order never reaches the gateway.
- **`fee` and `tax` are paise, and `fee` holds `tax`**: 2,360 and 360 on a net-banking payment of 1,00,000 paise (2 % and its 18 % GST); 2 and 0 on 100 paise. Both are `null` until a payment is captured. The platform's margin on a sale is its fee less the gateway's `fee`, not less `fee + tax`.
- **A payment is `captured` at once** in that account, and the order `paid`. An account set to capture by hand would answer `authorized`: `markPaid` (T9) accepts `captured` only, and the setting is checked when our own account is opened.
- **The window hands back** `razorpay_payment_id`, `razorpay_order_id`, `razorpay_signature`; the signature is the lower-case hex of HMAC-SHA256 over `order_id|payment_id` with the key's secret. A payment that fails stays inside the window for another try (`payment.failed` in the browser carries `code`, `description`, `source`, `step`, `reason`); an order tried and not paid reads `attempted`.
- **The window opens under our headers**, `Permissions-Policy … payment=()` included, and a net-banking payment went through, so the headers stay as they are. It was opened in a desktop browser; cards, UPI and a phone were not tried.
- **A refund** answers `pending` and reads `processed` some minutes later. The same `X-Refund-Idempotency` key answers with the same refund; a refund beyond what was paid is refused (`400`). Part refunds leave the payment `captured` with `refund_status: partial`; a full one makes it `refunded`. The payment's `fee` does not change when it is refunded.
- **The window shows the account's own logo** beside the name we send: with a lent account it is not ours.

**Checked on 28 Dec 2026** (the test keys of the account the owner gave for Aaksharkul; the built app on a local database, a real browser):

- **A whole purchase inside the gateway's window**: net banking, the test bank's **Success**, and back at the checkout with the course open, 11 seconds later; the ledger, the invoice and the receipt as for any sale. The bank's **Failure** leaves the order waiting and the window open for another try.
- **The window asks for the mobile number again when it does not believe the one it was given**: `9876543210` is refused as made up, `9000090000` is taken. A buyer's own number is not asked for twice.
- **A refund is paid out of our balance at the gateway.** With ₹389.58 there, a refund of ₹399 (that very payment, less the gateway's charge) was refused with `400`, "invalid request sent", also with an empty body; with a second payment in the balance the same request answered `processed` at once. The gateway's published pages do not say so. In live mode the balance is moved to the bank every few days, so money has to be kept there, or added, for refunds.

- **The webhook**, set by the owner in the account's test mode to the live site's address. Each delivery carries `X-Razorpay-Signature` (HMAC-SHA256 of the raw body, as §9.1 says) and `X-Razorpay-Event-Id`. `order.paid` came about a second after the bank's **Success**, `refund.processed` half a minute after the refund. The bodies are the published ones; a refund's has its fields in alphabetical order and the payment beside the refund, so nothing may depend on the order of the fields. The three recorded are in `payments.test.ts`.
- **A webhook alone pays, gives and refunds**: with the buyer's browser cut off, the gateway's own `order.paid` gave the course; the same body with another amount was refused (`401`); a second `order.paid`, and a `payment.failed` that came late, changed nothing.

**Not checked, and why:** `refund.failed` and the dispute events (none has come); whether UPI is charged (the window offers UPI only as a QR to scan, and the price is the account's plan); whether live mode accepts a window opened from a sub-domain (needs a live account: §19 Q32).

### 9.4 Mail and storage

Existing adapters (`lib/integrations/mail.ts`, `lib/integrations/storage.ts`); new upload purposes `invoice`, `certificate`, `payout-file` in `lib/schemas/uploads.ts`, written only by the worker (like `test-file`, `lib/schemas/uploads.ts:44-49`).

## 10. Rules and calculations

All in `lib/domain/money.ts` and `lib/domain/store.ts`, pure (no clock, no I/O), integers only, each with its `it.each` vectors (03 §3.10). "Half up" on integers is `floor((2n + d) / (2d))` for `n/d`; no floating point is used, so `roundHalfUp` (`lib/domain/round.ts:2`) is not needed here.

### 10.1 The money rule — `splitSale({ amount, feeBps, gstBps = 1800 })` (STO-08, D13, 01 §8)

- `taxable = floor((amount × 10000 + 5900) / 11800)` — the price ÷ 1.18, half up to the paisa. A tie cannot occur: it would need `100 × amount ≡ 59 (mod 118)`, and 59 is odd while 118 and 100 are even.
- `gst = amount − taxable`; `fee = floor((taxable × feeBps + 5000) / 10000)` (half up); `share = taxable − fee`.
- So `gst + fee + share = (amount − taxable) + fee + (taxable − fee) = amount`, always.

| Case | amount | feeBps | taxable | gst | fee | share | Sum |
|---|---|---|---|---|---|---|---|
| Rs 499, own link (01 §8) | 49,900 | 500 | 42,288 | 7,612 | 2,114 | 40,174 | 49,900 |
| Rs 499, marketplace (01 §8) | 49,900 | 2000 | 42,288 | 7,612 | 8,458 | 33,830 | 49,900 |
| Rs 49, own link | 4,900 | 500 | 4,153 | 747 | 208 | 3,945 | 4,900 |
| Rs 49, marketplace | 4,900 | 2000 | 4,153 | 747 | 831 | 3,322 | 4,900 |
| Rs 1, own link | 100 | 500 | 85 | 15 | 4 | 81 | 100 |
| Rs 1, marketplace | 100 | 2000 | 85 | 15 | 17 | 68 | 100 |
| Rs 499 with a 20 % coupon (pays Rs 399.20) | 39,920 | 500 | 33,831 | 6,089 | 1,692 | 32,139 | 39,920 |
| Rs 499 with a 100 % coupon | 0 | 500 | 0 | 0 | 0 | 0 | 0 |
| Rs 4,999, own link (research report table) | 499,900 | 500 | 423,644 | 76,256 | 21,182 | 402,462 | 499,900 |
| Rs 4,999, marketplace | 499,900 | 2000 | 423,644 | 76,256 | 84,729 | 338,915 | 499,900 |

Worked by hand: 49,900 × 10,000 + 5,900 = 499,005,900; ÷ 11,800 = 42,288.6 → 42,288. 42,288 × 500 + 5,000 = 21,149,000; ÷ 10,000 → 2,114. 42,288 × 2,000 + 5,000 = 84,581,000 → 8,458. 4,900 → 49,005,900 ÷ 11,800 = 4,153.0 → 4,153; 4,153 × 500 + 5,000 = 2,081,500 → 208; 4,153 × 2,000 + 5,000 = 8,311,000 → 831. 100 → 1,005,900 ÷ 11,800 = 85.2 → 85; 85 × 500 + 5,000 = 47,500 → 4; 85 × 2,000 + 5,000 = 175,000 → 17. 39,920 → 399,205,900 ÷ 11,800 = 33,831.0 → 33,831; 33,831 × 500 + 5,000 = 16,920,500 → 1,692. 0 → 5,900 ÷ 11,800 → 0. 499,900 → 4,999,005,900 ÷ 11,800 = 423,644.6 → 423,644; × 500 + 5,000 = 211,827,000 → 21,182; × 2,000 + 5,000 = 847,293,000 → 84,729.

The gateway's charge is the platform's cost and is not in the split; the order stores the gateway's own `fee` and `tax` (§5.2) so the superadmin's panel shows the margin, e.g. Rs 21.14 − Rs 11.78 = Rs 9.36 on the Rs 499 own-link sale (01 §8). On Rs 49 own link at 2 % + 18 %: 98 + 18 = 116 paise, so the platform keeps 92 paise; on Rs 1, 2 paise and 2 paise. The rates 500 and 2000 come from the `fees` setting (defaults from D13) and are written on each order.

### 10.2 Prices and coupons

- `validPrice(pricing, price)`: free → 0; paid → 100 ≤ price ≤ 5,000,000. The floor is Razorpay's minimum (100 paise). The ceiling keeps the taxable value under Rs 50,000 (5,000,000 → taxable 4,237,288), below which CGST rule 46(e) does not require an unregistered buyer's address; Indian course prices sit far below it (`creator-and-coaching-market.md` §5).
- `couponDiscount(price, percent) = floor((price × percent + 50) / 100)`; `amount = price − discount`. Vectors: (49,900, 20) → 9,980, amount 39,920; (49,900, 100) → 49,900, amount 0; (4,900, 15) → 735, amount 4,165; (100, 33) → 33, amount 67.
- A discounted amount from 1 to 99 paise cannot be charged (the gateway's minimum): `chargeable(amount)` is `amount === 0 || amount ≥ 100`; otherwise the coupon is refused at checkout with "This coupon makes the price too small to charge. Ask for a 100 % coupon instead." Vector: (100, 50) → 50 → refused.

### 10.3 Where a sale came from — `saleSource({ couponUsed, broughtAt, studentSince, now, days })` (STO-07)

Every sale happens on the workspace's own address, so it is the workspace's own unless the marketplace brought the learner. `coupon` when a coupon of the workspace is applied; else `marketplace` when the marketplace sent this browser to this address within the last `days` × 86,400,000 ms and the person was not a student there before that; else `link`. Fee: `link` and `coupon` → own rate; `marketplace` → marketplace rate.

| couponUsed | Brought by the marketplace | Student there since | Result |
|---|---|---|---|
| no | never | — | `link` |
| no | 6 days ago | — | `marketplace` |
| no | exactly 7 days ago | — | `marketplace` |
| no | 7 days + 1 ms ago | — | `link` |
| no | 1 day ago | a month ago | `link` |
| no | 2 days ago | 1 day ago | `marketplace` |
| yes | 1 day ago | — | `coupon` |

The arrival is remembered only in the learner's browser, for that address (`aak_market`, sealed, so it cannot be forged or moved), and copied to the order as `viaAt`. Clearing it costs the platform 15 %, never the learner anything. The 7-day window is the owner's to set (§19 Q12).

### 10.4 An order's life — `nextStatus(from, event)` (STO-05)

| From | Event | To | Side effects |
|---|---|---|---|
| — | placed, amount > 0 | `created` | gateway order created after the insert; a failure there leaves `created` with no `gateway.orderId` and returns INTEGRATION |
| — | placed, amount 0 | `paid` then `fulfilled` | no gateway, no invoice, no line in the ledger (nothing was paid) |
| `created`, `failed` | payment captured, amount and currency match | `paid` | `paidAt`, gateway payment id, method, fee, tax |
| `created`, `failed` | payment captured, amount differs | `paid` with `problem: 'amount'` | not fulfilled; the superadmin refunds |
| `created` | 3 days with no capture | `failed` | — |
| `paid` | fulfil | `fulfilled` | one transaction: membership with the Student preset (upsert on `{ workspaceId, userId }`, M19), for a course an enrolment active with `orderId`, `source: 'checkout'` and `accessUntil` (upsert on `{ offeringId, studentId }`), for a test or a series a grant (upsert on its unique key), all for `learnerId`; the `sale` earning line, coupon `uses` `$inc`, audit `order.fulfilled`; after commit: `storeInvoice` (if amount > 0), `classroom:<offeringId>` tag |
| `paid` | run full, or ended (§2) | stays `paid`, `problem: 'full'` or `'ended'` | `refundOrder(by: 'system')` |
| `fulfilled`, `paid` | refund | `refunding` | §10.6 |
| `refunding` | gateway `processed` | `refunded` | credit note job |
| `refunding` | gateway `failed` | stays, `refund.error`, `problem: 'refund'` | shown under Needs attention |

The arrows are the table `ORDER_MOVES` (`captured`, `expired`, `fulfil`, `full`, `refund`, `refunded`, `refundFailed`), each with the statuses it leaves and the one it reaches; `placedAs(amount)` is the first row. Every arrow is one conditional update (`findOneAndUpdate({ _id, status: from }, …)`); a second arrival finds the status already moved and does nothing. Vectors for `nextStatus`: every row above, plus the refusals (`fulfilled` + captured → no change; `refunded` + fulfil → no change; `created` + refund → refused).

### 10.5 Invoices and credit notes (STO-06)

- `financialYear(at)`: the Indian financial year of the IST date, `YY-YY`. Vectors: `2027-03-31T18:29:59Z` (31 Mar 2027 23:59:59 IST) → `26-27`; `2027-03-31T18:30:00Z` (1 Apr 2027 00:00 IST) → `27-28`; `2026-12-16T05:00:00Z` → `26-27`.
- `documentNumber(series, fy, seq)`: `INV/26-27/000001`, `CRN/26-27/000042`: 16 characters, letters, digits and `/` only (CGST rule 46(b)). Vectors: (INV, 26-27, 1) → `INV/26-27/000001`; (CRN, 26-27, 999999) → `CRN/26-27/999999`; seq 1,000,000 → throws (a second series is a CA question, §19 Q4). Numbers restart at 1 each financial year, consecutive, from `documentCounters` in the same transaction as the document.
- `taxSplit(gst, sellerState, buyerState)`: same State → `cgst = floor((gst + 1) / 2)`, `sgst = gst − cgst`, `igst = 0`; different → `igst = gst`. Vectors: (7,612, OD, OD) → 3,806 / 3,806 / 0; (747, OD, OD) → 374 / 373 / 0; (15, OD, OD) → 8 / 7 / 0; (6,089, OD, OD) → 3,045 / 3,044 / 0; (7,612, OD, KA) → 0 / 0 / 7,612. Whether the odd paisa may sit in CGST, and whether the buyer's State decides the place of supply, are for the accountant (§19 Q2, Q3).
- The invoice carries: "Tax invoice", "ORIGINAL FOR RECIPIENT" (rule 48(2)), the seller's legal name, address, State and GSTIN; number and date; the buyer's name, e-mail and State; the service code (SAC) and description; taxable value; rate 18 %; CGST and SGST at 9 % each, or IGST at 18 %; total; place of supply; "Tax payable on reverse charge: No"; "This is a computer-generated invoice." (rule 46(q) proviso; to confirm, §19 Q4). A credit note carries rule 53(1A)'s particulars: "Credit note", its number and date, the invoice's number and date, the same parties, and the taxable value and tax credited.
- Free orders and 100 %-coupon orders get no invoice (no consideration; to confirm, §19 Q6).

### 10.6 Refunds (STO-09)

- `refundableUntil(paidAt, days) = paidAt + days × 86,400,000`; `canRefund(now, paidAt, days) = now < refundableUntil`. Vectors with 7 days, paid 16 Dec 2026 10:30 IST: 23 Dec 10:29:59 → true; 23 Dec 10:30:00 → false.
- `refundBy(who, order)`: the learner while `canRefund` and, for a test or a series, while no attempt was started under it; someone with `store.refund` while the sale line has no `payoutId`; the superadmin at any time up to 6 months, counted as 180 days (inside the shortest six months, so the gateway is never asked for a refund it would refuse); the same limit holds for the workspace and the system. It answers why not (`window`, `started`, `paid_out`, `old`) or null. Vectors: learner, day 3, no attempt → yes; learner, day 3, one attempt started → no; workspace, day 12, unpaid line → yes; workspace, line in a payout → no; superadmin, month 5 → yes; month 7 → no.
- `needsReview(refundsInLast90Days) = refundsInLast90Days ≥ 3`: such a request is not refunded automatically; it waits under Refund requests (abuse, §11.5). Vectors: 2 → false; 3 → true.
- `refundLine(sale)`: the sale line with every amount negated and `payableAt` now. Vector: the Rs 499 own-link line (49,900 / 7,612 / 42,288 / 2,114 / 40,174) → (−49,900 / −7,612 / −42,288 / −2,114 / −40,174); the order's lines then sum to 0.
- `refundOrder`, one transaction: order to `refunding`; enrolment `dropped`, or the grant removed (attempts stay); the `refund` line; the review written through the order `hidden` with reason "Refunded", and out of the page's rating (§10.9); audit. After commit, `storeRefund`. The gateway cannot do a normal refund on a payment over 6 months old (Razorpay refunds API): the superadmin's Refund is refused then with "This payment is over 6 months old. Refund it from the bank and add an adjustment."
- **A test at the edge (Q39, 29 Dec 2026).** Our database hears of a sitting only at its hand-in, so the learner's own request also asks the room of each of these tests whose sheets are not all in (`begunAtEdge`), last of all, once nothing else stands in the way. Begun anywhere, it is refused and nothing changes for them. If not, they are taken out of those rooms just before the money goes back, and the answer to that call is read once more, so nobody begins in the moment between. While a room does not answer (3 seconds), the request is refused and no money moves; a request that waits for a person is asked about in the same way, and takes them out of nothing. The workspace and the superadmin give money back whatever was begun, and ask no room.
- A refund after the share was paid out makes the workspace's balance negative; the next payout nets it (§10.7). The membership stays: a Student membership with no enrolment shows nothing.

### 10.7 Earnings due and payouts (STO-10, STO-14)

- `payableAt(paidAt, days) = refundableUntil(paidAt, days)`: a sale's share is due only once it can no longer be refunded by the learner. Vector: paid 16 Dec 2026 10:30 IST, 7 days → 23 Dec 2026 10:30 IST.
- A line is due at `now` when `payoutId` is null and `payableAt ≤ now`. A workspace is paid when its due sum is above 0, its payout account exists, `holdUntil ≤ now`, and tax on payouts is confirmed. A sum of 0 or below waits for later sales. `payoutBlock({ due, holdUntil, now })` answers why not (`nothing`, `no_account`, `held`) or null; `payoutTaxBps(setting)` the confirmed rate or null.
- `payoutTds(gross, rateBps) = floor((gross × rateBps + 5000) / 10000)`; `net = gross − tds`. The rate is the confirmed setting; these vectors test arithmetic only and are not a rate: (40,174, 1,000) → 4,017, net 36,157; (40,174, 0) → 0, net 40,174; (5, 1,000) → 1 (0.5 rounds up), net 4. Whether TDS is due at credit or at payment, on what base and above what threshold is §19 Q7; until it is answered, no payout is prepared.
- `preparePayoutBatch(batch, now)` per workspace, in a transaction: create the payout, then `updateMany({ payoutId: null, payableAt: { $lte: now } }, { $set: { payoutId } })`; the payout's `gross` is the sum of exactly the lines it took (computed from those lines after the update, so a line written meanwhile is not counted twice).
- `buildBankFile(rows)` (`lib/domain/csv.ts`): one row per payout: beneficiary name, account number, IFSC, amount in rupees (`rupees(net)`), reference `payoutReference(batch, payoutId)`, which is `AKP-<batch without hyphens>-<the last six characters of the payout's id>` (19 characters), e-mail. The bank's own upload format is §19 Q15; until it is known the file is this CSV.

### 10.8 Rupees and paise — `toPaise(text)`, `rupees(paise)`

`toPaise`: digits with at most 2 decimals, commas allowed and ignored: "499" → 49,900; "1,299.5" → 129,950; "0.99" → 99; "12.345" → invalid; "-5" → invalid; "" → invalid. `rupees`: 40,174 → "401.74"; 5 → "0.05"; 100 → "1.00"; 5,000,000 → "50000.00". Screens print through `formatRupees` in `lib/format.ts` with `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })` (40,174 → "₹401.74"; 12,345,600 → "₹1,23,456.00").

### 10.9 Reviews (STO-11)

- `needsCheck(text)`: true when the text has a web address (`http`, `www.` or a word with a dot and a known ending), an e-mail address, or a run of 10 or more digits with optional spaces or dashes. Vectors: "Great course" → false; "see www.example.com" → true; "mail me at a@b.co" → true; "call 98765 43210" → true; "Chapter 10 of 12" → false.
- Rating sums: one update pipeline on the listing (`{ updatePipeline: true }`, 03 §1.2): add the new rating and subtract the old one (an edit), or subtract it (hidden), then `ratingAvg = ratingSum / ratingCount` (0 when no rating). Vectors: (sum 0, count 0) + 5 → (5, 1, 5); (5, 1) + 3 → (8, 2, 4); (8, 2) edit 3 → 4 → (9, 2, 4.5); (9, 2) hide 4 → (5, 1, 5); (5, 1) hide 5 → (0, 0, 0).
- Shown as "4.6 out of 5 · 23 ratings" (one decimal, `formatRating`); "New course" below 1 rating; "Highest rated" only from 5 ratings (`product-and-usability-evidence.md` §5).
- `ratingShift(before, after)` (`lib/domain/store.ts`) says what one review's change adds to the sum and the count: only a `published` review counts, so a held or hidden one, or none, adds nothing. The pipeline adds that shift, keeps both at 0 or more, and sets the mean. The review and the rating change in one transaction (`lib/data/ratings.ts`).
- **Whose review it is.** The learner's: `saveReview` asks for an order with `learnerId` the account and `status: 'fulfilled'`, named by its number. For nearly everyone that is the buyer. When one person pays and another learns (STO-22), the learner reviews and the payer does not; a student moved to another account (M19 WSP-17) takes the review along (`reviews.userId` moves with `orders.learnerId`, `lib/models/person-fields.ts`) and changes it there, and the old account writes no second one. One sale, one review.
- **Who never reviews.** Whoever teaches or assists in the course's run, or holds `store.manage` in its workspace, though they bought it (§11.5).
- **A hidden review.** One the superadmin hid cannot be written back by its writer (CONFLICT). One that went with a refund (`hidden.reason` "Refunded") is written afresh, as a new review with no reports, by whoever buys the thing again: the review then belongs to the new order. **Restore** is refused while the review's order is not `fulfilled` ("Its buyer was refunded, so this review stays hidden."), whoever hid it first.
- **Reports.** Only a published review is reported; the count rises by one and the last five reasons, each with what the reporter added, are kept. Nothing is hidden by a count: a person decides.

### 10.10 Complaints and reports — `resolveBy(kind, receivedAt)`

| Kind | Time | Why |
|---|---|---|
| `private` (an intimate picture) | 2 hours | IT Rules, 20 Feb 2026 |
| an order of a court or the government (entered by the superadmin) | 3 hours | same |
| `unlawful`, `pretends` | 36 hours | same |
| `copied`, `other` | 7 days | same |
| `sale` (a complaint about a purchase) | one calendar month | E-Commerce Rules, rule 4 |

Vectors: `private`, 24 Dec 2026 23:30 IST → 25 Dec 01:30; `unlawful`, 24 Dec 10:00 → 25 Dec 22:00; `copied`, 24 Dec 10:00 → 31 Dec 10:00. The times were read through a law firm's note; counsel confirms them and whether the platform is an intermediary at all (§19 Q30).

For a `sale`: the same IST date one calendar month later, clamped to the month's last day, at 23:59 IST (rule 4: "resolve in one month"). Vectors: 15 Jan 2027 → 15 Feb 2027; 31 Jan 2027 → 28 Feb 2027; 31 Mar 2027 → 30 Apr 2027; 31 Dec 2026 → 31 Jan 2027. The acknowledgement e-mail is sent when the complaint is saved, well inside 48 hours.

### 10.11 The store gate — `storeNeeds` and `storeMissing(settings, paymentsConfigured)` (STO-13, D12)

`storeNeeds` gives all nineteen things the store needs, each with its section (`seller` 6, `grievance` 5, `tax` 3, `policies` 4, `gateway` 1) and whether it is given: the settings page's banner and list read it. `storeMissing` returns the list of what is missing, in plain words; the store is open when it is empty. Required: seller legal name, address, State, GSTIN (15 characters, the format `^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$` as a format check only), support e-mail and phone; grievance officer's name, designation, e-mail, phone and address; the service code; the accountant's confirmation with its date; the four policies; payments configured. Vectors: all present → `[]`; GSTIN empty → `['GSTIN']`; nothing set → every item in order; confirmation ticked without a date → `['accountant's confirmation date']`. While anything is missing: no listing is published, no order placed, `/explore` says "Courses open for sale soon." Nothing ever fills a missing value in for the owner.

### 10.11a The console's figures — `salesFigures`, `marginOf`, `sumPayouts`, `actBy` (Q37)

Pure, in `lib/domain/store.ts`, with vectors beside them. `salesFigures(sums, now, count = 30)` takes the database's sums of paid, standing orders by India's day and source (`{ day, source, orders, amount, fee, gatewayFee }`) and gives the last `count` days with today last (a day with no order at nothing), today by itself, and this calendar month in India: its sales by source in the fixed order own link, coupon, marketplace, and the margin, Σ(fee − gateway's charge). `marginOf` is that difference for one order, and can be below nothing. Vector: fees 4,228 + 8,458 + 1,691 + 2,114 = 16,491, the gateway's 2,356 + 1,178 + 942 + 1,178 = 5,654, kept 10,837. A refunded order is in no sum; whether the gateway keeps its own charge on a refunded payment is not verified and nothing is taken off for it. `sumPayouts` adds one run's sums by status. `actBy(resolveBy, now)` says whether a complaint is `late`, `soon` (within 24 hours: a day to the minute is not) or `later`, with the minutes left.

### 10.12 Who buys, who learns

The buyer signs in on the address with a code like any student (M19 §8.9), so checkout has no rule of its own about accounts: an unknown e-mail makes an account, a known one is signed in, with or without a password, because the session there has no power; a disabled one is refused after the code. `learnerOf(buyer, who, typed)`: `me` → the buyer; anything with an `@` is an e-mail → that account, made as invited if new (its name the part before the `@`, until they sign in and give their own), and the buyer's own e-mail is the buyer; anything else is an ID → the member of this workspace with that ID, or "No student here has this ID."; half an e-mail is "Enter their e-mail in full, or their ID." Nothing tells the buyer whether an e-mail had an account. Someone who already has the thing: "They already have this." is said only of an ID, never of an e-mail; for an e-mail the checkout stops before payment with "Ask them to sign in: it may already be theirs." Whether the thing is already owned is asked of the learner, so a buyer who has it may buy it for someone else. `fulfilOrder` gives it to `learnerId`, makes them a student of the workspace if they were not, and tells them (a notice; `mail-gift-<orderId>` where they have an e-mail). The receipt, the invoice, the refund and the purchases list stay with `buyerId`; the review is the learner's (§10.9)."

### 10.13 How long access lasts — `accessUntil(access, paidAt)` (STO-16)

`always` → null; `days` → the end of the IST day `days` days after the day of buying; `until` → the end of that IST day. Open while `accessUntil` is null or later than now.

| Access | Bought | Open until (IST) |
|---|---|---|
| always | 16 Dec 2026 10:30 | always |
| 1 day | 16 Dec 2026 10:30 | 17 Dec 2026 23:59:59 |
| 365 days | 16 Dec 2026 23:50 | 16 Dec 2027 23:59:59 |
| until 3 May 2027 | 16 Dec 2026 10:30 | 3 May 2027 23:59:59 |

Afterwards lessons and tests not yet taken are closed: "Your access ended on 16 Dec 2027." with **Buy again** while it is on sale. Results, certificates, receipts and questions asked stay. An attempt running at that minute may be finished. A notice goes out 7 days before. `until` needs a day after today when the listing is saved, and nothing is sold after it.

As built (T20b). `accessEnded(studentId, offeringId)` (`lib/auth/access.ts`) answers the moment an active enrolment's `accessUntil` passed, or null; the student stays in the course (`offeringAccess` is still `learn`). It closes: a lesson, which `getLesson` then gives as its name alone with `ended` (no words, file, link or notes), for the web and the app; a lesson's video and files at `/api/files` (its picture stays); watch progress at `/api/beacon`; `completeLesson`; and a new attempt at the course's quizzes and assignments, since `assessmentAccess` answers `given: false` with `ended`, and a start says "Your access ended on …" while an attempt that runs goes on. A test or a series that was bought is a grant: one whose `accessUntil` has passed gives nothing (`isGiven`, `seriesAccess`), so a test not begun is not found and one begun shows what was done. The learner's Overview says "Your access ended on …" with **Buy again**, which leads to the page that sells the course while it is published and its workspace's pages are shown (`getMyCourseExtras`: `ended`, `again`); a closed lesson says the same and leads to the Overview. The notice is the job `accessNotice` (§8.4): `access.ending`, "Your access to Physics Basics ends on 16 Dec 2027", once for each end.

### 10.14 Students who did not buy here — `handAdded(students)` (STO-19)

Counts the people who are active students of the workspace, have at least one running course, test or series whose source is not `checkout`, and never paid for anything here. Sources that count: added by e-mail, file or ID, a join link, a test or series given by name. Not counted: everybody who bought; everybody who took something listed as free; test candidates from a link; staff.

| Student | Counts |
|---|---|
| added by e-mail to a course | yes |
| joined by the join link | yes |
| bought one course, was added by hand to another | no |
| took a course listed as free | no |
| added, then taken out of their only course | no |
| has an ID and no course yet | no |

The limit (100; `handLimit`) is asked when people are added, not when they sign in: at 98, adding 3 is refused as a whole, "You can add 2 more."

As built (T20b): pure `handAdded(people)`, `handLimitOf(workspace)` and `handRoom(limit, counted, adding)` in `lib/domain/store.ts`. The count is read in the workspace from three indexes: the students of its running enrolments that no sale made and of its grants by name; of those, who is an active Student member; and who learns from a `fulfilled` order there. A running enrolment counts whatever the state of its course. Someone given a test "to everyone" or through a group is named by nobody and does not count; a student who opened a test by its link does not either. Whoever was refunded and is then taken back by hand counts, since no purchase of theirs stands.

## 11. Security, privacy and abuse

### 11.1 Scoping

- `listings`, `orders`, `coupons`, `earnings`, `payouts`, `payoutAccounts`, `reviews` are tenant-owned: the plugin scopes every query (02 §7.5). The only cross-workspace reads are the files listed in §8.2, each filtered by public status (published listing of an active workspace), by the viewer's own account (`buyerId`, or `learnerId` for a review), by a vendor's id (webhook) or by a random code (`/v/`), or limited to workspace ids (sweeps); 02 §7.4's test fails if another file calls `acrossWorkspaces`.
- `invoices`, `documentCounters`, `complaints`, `platformSettings` are platform-wide and read only by `lib/data/purchases.ts` (the buyer's own invoices), `lib/data/platform-settings.ts` (public values only: seller, grievance, policies, rules; never `history`) and the console.
- A workspace sees its buyers' name and e-mail (they are its Student members, M19 §11), their phone number if they ticked to share it, never their State or other purchases. The learner sees their own orders in every workspace and nothing of another learner's.
- Every learner action finds the order through the viewer's account; an order code of someone else is `notFound()`.

### 11.2 Secrets

`PAYMENTS_KEY_SECRET`, `PAYMENTS_WEBHOOK_SECRET` and `PAYOUT_DETAILS_PASSWORD` are server-only (03 §5.6); `npm run check:bundle` gains their names and values. `PAYMENTS_KEY_ID` is not secret (the gateway's checkout needs it in the browser); a Server Component passes it as a prop, never through `NEXT_PUBLIC_`. Test keys locally and on the test server; live keys only in production.

### 11.3 Bank details

Account number and PAN are sealed together with `sealData` from the installed `iron-session` (AES-256 with an integrity check) under `PAYOUT_DETAILS_PASSWORD`, which is not `SESSION_PASSWORD`: rotating sessions (03 §5.6) must not lose them. Only `openPayoutAccount` (worker) opens them, for the payout snapshot and the bank file. Screens, e-mails, logs and audit entries show the last four characters. The bank file is a private object readable by the superadmin through `/api/files`. A change needs `store.payouts` (the Owner preset only, 01 §7.3), the person's password, e-mails every holder of `store.payouts` and the Owner, holds payouts for 72 hours (§19 Q14), and is audited.

### 11.4 Personal data

Checkout collects name, e-mail, phone and State, and records the policy versions the learner agreed to (rule 4: explicit consent). No card or UPI detail touches our servers: the gateway's window collects it (RBI: merchants may not store card credentials). The phone is used for the gateway's prefill and the watermark (M22), and is said so beside the field. The privacy notice (the owner's text) lists what is kept and why; the DPDP duties of 13 May 2027 (itemised notice, children) are LCH-04, and §19 Q8 asks whether they come before the first sale. The attribution cookie holds a workspace id and a time, nothing about the person.

### 11.5 Abuse and its answer

| Abuse | Answer |
|---|---|
| Forged webhook | HMAC of the raw body checked in the adapter before parsing; 401 |
| Replayed or duplicated webhook | Every transition is conditional on the current status (§10.4); a replay changes nothing. Event ids need not be stored |
| Forged browser confirmation | Signature recomputed with our own gateway order id and the key secret; then the payment is fetched from the gateway and its amount, currency, order id and status compared |
| Amount tampering | The browser never sends an amount; the server computes it from the live price and the coupon; a captured amount that differs is never fulfilled (`problem: 'amount'`) |
| Coupon guessing | `checkCoupon` and `placeOrder` limited per IP; codes are per workspace and at least 4 characters |
| A coupon published to every marketplace buyer to pay 5 % instead of 20 % | It is the rule D13 states; §19 Q13 asks whether a minimum discount should apply |
| Refund abuse (watch, then refund) | The window; the enrolment is dropped at the request; the certificate and review lapse; a third refund in 90 days goes to a person (§10.6) |
| Fake reviews | Buyers only, one each, with a fulfilled, unrefunded order; refused for anyone who teaches the course or holds `store.manage` in its workspace; links and numbers held; reports; the superadmin hides with a reason |
| Card testing on cheap courses | No gateway order before the e-mail is proven or the person is signed in; `placeOrder` 10 an hour per account and 30 per IP; the gateway's own risk checks |
| Account takeover through checkout | The session made there has no power (M19 LRN-03): it reaches no password, no People, no money. The payment link opens one order and signs nobody in |
| Finding out who has an account, or what they have | The sign-in answers alike for everyone. Buying for someone else by e-mail says only that a thing may already be theirs, to a buyer who is signed in, at most 10 orders an hour (`order`) |
| Forged own-link credit | The cookie is sealed; forging it only moves the fee between the platform and the workspace, never the learner's price |
| Hijacked payout account | Password again, e-mails, 72-hour hold, audit, rate limit 3 a day |
| Paying a workspace twice | One payout per workspace per batch (unique index); lines are claimed by a conditional update |
| Pirated or unlawful courses on sale | Teacher terms accepted before the first publish; complaints; the superadmin removes a listing with a reason |
| A stale price on a cached page | Checkout reads the live price and shows it before payment |
| Personal data in a CDN | Public pages read no cookie and no session; the checkout page is dynamic (`private, no-store`, bundled `self-hosting.md`) |
| Script in summaries, reviews, complaints | Plain text rendered by React; nothing is stored as HTML |
| Open redirect through `/explore/go` | The address is built from the listing's stored workspace, never from the request |

### 11.6 Rate limits (`lib/rate-limit.ts`; 03 §5.3 gains these rows)

| Name | Subject | Limit |
|---|---|---|
| codes at checkout | — | M19's `learner-code…` limits |
| `report-ip` | IP | 10 per hour |
| `order`, `order-ip` | account; IP | 10 and 30 per hour; an order for someone else is one of these, so no more than 10 e-mails an hour can be tried or made into invited accounts by one buyer |
| `coupon-ip` | IP | 20 per 15 minutes |
| `review`, `review-report` | account | 10 per hour each |
| `refund` | account | 5 per day |
| `complaint-ip`, `complaint-email` | IP; e-mail | 5 per hour; 3 per day |
| `bank-change` | workspace | 3 per day |

### 11.7 Audit (03 §5.5 gains an area "Selling")

`listing.saved`, `listing.published`, `listing.unpublished`, `listing.removed`, `listing.restored`, `lesson.preview`, `store.terms_accepted`, `coupon.created`, `coupon.ended`, `coupon.restarted`, `order.created`, `order.paid`, `order.fulfilled`, `order.refund_requested`, `order.refunded`, `order.refunded_by_platform`, `order.refund_declined`, `order.refund_resent`, `earning.adjusted`, `payout_account.changed`, `payout.prepared`, `payout.paid`, `payout.failed`, `review.hidden`, `review.published`, `review.restored`. Before and after hold amounts, statuses and the last four digits of an account; never a full account number, PAN, phone or password. Each money change is written in the same transaction as the change.

## 12. Performance and cost

### 12.1 Query budgets and indexes

| Read | Queries | Index |
|---|---|---|
| Course page, cache miss | workspace by slug; listing by slug; the lesson tree (its own cache); teachers by `$in`; 10 reviews | `workspaces.slug`; `{ workspaceId, slug }`; `{ workspaceId, listingId, status, postedAt }` |
| Course page, hit | none on the server; the CDN for 60 s | — |
| Marketplace page | one listings query (12) and one `$in` on workspaces | `{ status, workspaceActive, publishedAt }`, `{ status, workspaceActive, ratingAvg }`, the text index |
| Checkout page | viewer (M19), listing, store state (cached), order count for "already bought" | `{ workspaceId, buyerId, listingId, status }` |
| `placeOrder` | listing, coupon, run's enrolment count, insert, one gateway call | `{ workspaceId, code }`, `{ offeringId, status }` |
| `fulfilOrder` | one transaction of 5 writes; then 1 job and 1 tag | unique keys of §5 |
| Earnings figures | 2 aggregations over one workspace (what is unpaid; what payouts sent this year) | `{ workspaceId, payoutId, payableAt }`; the payouts' own |
| Earnings charts (Q37) | 2 aggregations of at most 12 weeks of ledger lines, each grouped to a few rows | `{ workspaceId, at }` |
| Sales tab | one page of 25 and a count | `{ workspaceId, status, _id }`; T4 adds `{ workspaceId, source, _id: -1 }` for the "Came from" filter |
| Purchases | one page of 10 across workspaces by buyer; one purchase reads its invoices by order | `{ buyerId, _id }`, `invoices { orderId, kind }` |
| Console, orders (T20) | one page of 10 and a count; with a search, one user by e-mail first | `{ problem, _id }` partial (its values are merged in the index's order, nothing sorted in memory); `{ 'refund.requestedAt' }` partial; `_id`; `{ ref }`; `{ buyerId, _id }` |
| Console, order figures (Q37) | one aggregation of at most 31 days of paid orders, grouped to at most 93 rows, read from the index alone (no order is opened); one of the orders with a problem; a count and one read of the requests that wait | `{ paidAt, status, source, amount, fee, 'gateway.fee' }` partial; the two partial indexes above |
| Console, payouts (T20) | the run's sums by status; one page of 10 and a count; `payoutReadiness` asks up to 500 workspaces that are due, one at a time | `{ batch, status }` |
| Console, complaints (T20) | one page of 10 and a count; seven counts for the figures | `{ status, resolveBy }`, `{ status, resolvedAt }` |

### 12.2 Caching

Public pages use the new `public` profile (§8.1); the server keeps one copy per process (ADR-24) and every tag reaches every process (02 §6.3). Whether the page-level copy kept by Next for an ISR route also hears a tag expired in another process is not documented in the bundled guides for this setup. Measured on 27 Dec 2026 with two processes of one build, a local MongoDB and Redis (T15): it does not. A page renamed in the database with its tags expired through `expireTags` stayed as it was on both processes for the profile's minute and showed the new name after about 50 and 80 seconds (the first request past the minute is answered with the old copy while a new one is made). The reads inside hear the tag at once; the kept page is bounded by the 60-second revalidation. Orders, earnings, payouts, purchases and the checkout are live (02 §6.2).

### 12.3 Search

A MongoDB text index on `title` and `summary` (§5.1): no new service, and every query also filters `status` and `workspaceActive`. Its limits: whole words only (no prefixes, no typo tolerance), English stemming, and a sort by text score that is not tunable. When it stops being enough is §19 Q21; the proposal is: more than 100,000 published listings, or a marketplace search p95 above 300 ms in the k6 profile, or the owner wanting partial words, typos or Hindi matching. Then one search node (the research's suggestion, `multi-tenant-architecture-and-roles.md` §6) fed from `listings`, behind a new adapter.

### 12.4 Worker

Invoices, credit notes, certificates, refunds, payouts and the sweep run in the worker (03 §2.3 S7). PDF time per document is not measured; T10 measures it. The sweep reads only the workspace ids with pending orders, so it costs nothing when there are none.

### 12.5 Cost per sale and per learner

| Line | Arithmetic | Per Rs 499 sale |
|---|---|---|
| Gateway | 2 % of the price + 18 % GST on it (`payments-tax-and-law-india.md` §1): 9.98 + 1.80 | Rs 11.78, the platform's cost (D13) |
| E-mails | 2 (code, receipt) × $0.0001 (SES, `video-live-and-hosting-cost.md` §5) | $0.0002 |
| Invoice PDF in R2 | 1 write × $4.50 per million; about 30 KB stored (assumed size) × $0.0185 per GB-month | under $0.00001 |
| Database and jobs | about 15 writes and 3 jobs | within the existing servers |

A page that sells costs about 2.5 ms of a web process a visit (T21, measured on the development laptop); served from a CDN it would cost nothing after the first request per minute. The research's per-learner model (02 §15.3) is unchanged by M21.

### 12.6 Load test

`tests/load/store.js` (k6; the pages come from `npm run db:seed:load -- --store`): `RATE` 300 requests a second for 10 minutes over the marketplace, a workspace page and course pages, against the load database with 2,000 published listings spread over 200 workspaces (`scripts/seed-load.ts` gains them). Passes at p95 < 800 ms and errors < 0.5 % (03 §7.5). Checkout and the webhook are proven by integration tests with the adapter mocked, not by load against the gateway.

## 13. Migration and rollout

- **Existing data:** nothing to convert. No course is on sale until its teacher saves a listing. `lessons.preview` and the new `enrollments` fields are absent on old documents and read as false or empty (queries use `preview: true`, never `preview: { $ne: false }`).
- **Indexes:** `npm run db:indexes` creates the eleven collections and their indexes before the deploy (03 §8.5).
- **Order of release:** (1) T1–T4 with no screen; (2) the adapter with test keys and the platform settings, so the store stays closed; (3) listings, public pages and checkout on the test server in the gateway's test mode, the owner walking §17; (4) the owner fills the settings, the accountant's confirmation is recorded, live keys go into production's environment; the gate opens by itself.
- **Changes to other milestones' code, made here:** M19's `platformSuspend`, `platformRestore` and `platformSetModules` call `setWorkspaceListings`; M20's course rename updates `listings.title`; the cover action updates `listings.coverKey`; M20's completion records queue `courseCertificate`; M19's job wrapper accepts the one platform job.
- **Switching back:** removing the payment keys closes the store at once through the gate (no new order, no publish); listings stay visible but cannot be bought. Orders, invoices, earnings and payouts are never deleted; refunds and payouts continue once keys are back. Turning `store` off for one workspace hides it as §6.2 says.

## 14. Tasks

Each task updates the documents its change touches in the same commit (03 §2.7): the rows named in its paragraph.

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T1 | The money rule | `lib/domain/money.ts`, `lib/domain/money.test.ts` | §10.1, §10.2, §10.7 (TDS), §10.8 vectors pass | `M21(money): split each sale into GST, fee and share to the paisa` |
| T2 | Store rules | `lib/domain/store.ts`, `lib/domain/store.test.ts` | §10.3–§10.6, §10.9–§10.14 vectors pass | `M21(rules): attribution, order life, invoices, refunds, payouts, reviews and the store gate` |
| T3 | Schemas | `lib/schemas/store.ts`, `lib/schemas/jobs.ts`, `lib/schemas/uploads.ts` | Zod limits of §5 and §7 tested at their edges | `M21(schemas): inputs and jobs for selling` |
| T4 | Models and indexes | `lib/models/{listing,order,coupon,earning,payout,payout-account,review,invoice,document-counter,complaint,platform-setting}.ts`; `lib/models/{lesson,enrollment,user}.ts` | `npm run db:indexes` creates them; tenant ones use the plugin; platform-unique indexes as §5 | `M21(models): listings, orders, the ledger, payouts, reviews, invoices` |
| T5 | Payment adapter | `lib/integrations/payments.ts`, `lib/integrations/payments-browser.ts`, `lib/env.ts`, `.env.example`, `tests/setup.ts`, `scripts/check-bundle.ts` | Step 1 (§9.3) recorded in `PROGRESS.md`; signature and webhook parsing tested with the recorded test-mode bodies | `M21(payments): one adapter for orders, checkout, refunds and webhooks` |
| T6 | Platform settings, the gate, complaints | `lib/data/platform-settings.ts`, `lib/data/platform-store.ts` (complaints), `app/(platform)/platform/selling/actions.ts`, `app/(public)/(site)/legal/contact/actions.ts`, `lib/domain/email-templates.ts` | Gate closed until every value is set; complaint saved with its number and acknowledged | `M21(settings): the seller's details, policies and the store gate` |
| T7 | Listings and public reads | `lib/data/listings.ts`, `lib/data/store-public.ts`, `app/(app)/courses/[offeringId]/selling/actions.ts`, `lib/cache-tags.ts`, `next.config.ts`, `proxy.ts`, `app/api/covers/[listingId]/route.ts`, `app/api/previews/[lessonId]/route.ts`, M19's suspend, restore and modules actions, M20's rename and the cover action | Publish refused while closed or incomplete; tags expire; suspension hides; two-process tag test (§12.2) | `M21(listings): course pages, previews and the marketplace's reads` |
| T8 | Checkout and coupons | `lib/data/checkout.ts`, `lib/data/orders.ts` (`createOrder`), `lib/data/coupons.ts`, `app/(public)/school/[workspace]/c/[slug]/buy/actions.ts`, `app/(public)/(site)/explore/go/[listingId]/route.ts`, `app/(app)/earnings/coupons/actions.ts` | J2–J4 work against the mocked adapter; limits apply | `M21(checkout): an account, a coupon and an order in one page` |
| T9 | Payment and fulfilment | `lib/data/orders.ts` (`markPaid`, `fulfilOrder`, `findOrderByGateway`), `app/api/webhooks/payments/route.ts`, `worker/jobs/store.ts`, `worker/index.ts`, `lib/queue.ts` | Every row of J5 passes as an integration test | `M21(orders): enrol once, however the payment is confirmed` |
| T10 | Invoices and credit notes | `worker/jobs/store.ts`, `worker/pdf.ts` (shared pieces moved from `worker/jobs/test-files.ts`), `lib/models/document-counter.ts`, `app/api/files/[...key]/route.ts` | 20 concurrent sales get consecutive numbers; PDF fields of §10.5; PDF time measured | `M21(invoices): a GST invoice and a credit note from the platform` |
| T11 | Refunds | `lib/data/orders.ts` (`refundOrder`), `app/(app)/purchases/actions.ts`, `app/(platform)/platform/orders/actions.ts`, `worker/jobs/store.ts` | §10.6 vectors hold end to end; gateway failures retried and surfaced | `M21(refunds): reverse the enrolment, the earning and the invoice` |
| T12 | Earnings and payouts | `lib/data/payouts.ts`, `app/(app)/earnings/payouts/actions.ts`, `app/(platform)/platform/payouts/actions.ts`, `worker/jobs/store.ts`, M19's job wrapper | Lines claimed once; holds; TDS gate; bank file; paid and failed | `M21(payouts): the ledger, the bank account and the weekly bank file` |
| T13 | Reviews | `lib/data/reviews.ts`, `lib/data/ratings.ts`, `app/(app)/purchases/actions.ts`, `app/(public)/school/[workspace]/c/[slug]/actions.ts`, `app/(platform)/platform/complaints/actions.ts` | Buyers only, one each; held, reported, hidden; averages | `M21(reviews): ratings from buyers, with moderation` |
| T14 | Certificates | `worker/jobs/store.ts`, `worker/pdf.ts`, `lib/data/results.ts`, `app/(auth)/v/[code]/page.tsx`, `lib/data/completion.ts` (M20) | Issued once on completion; checked publicly; lapses on refund | `M21(certificates): a completion certificate with a public check` |
| T15 | Public pages | `app/(public)/(site)/layout.tsx`, `app/(public)/(site)/{explore,legal}/**/page.tsx`, `app/(public)/school/[workspace]/layout.tsx` and its pages (`[[...page]]`, `c/[slug]`), `proxy.ts`, `components/listing-card.tsx`, `components/public-foot.tsx` (the report page is T20c's) | Signed-out 200s with `s-maxage` (§16) | `M21(public): the marketplace, course pages and legal pages` |
| T16 | Checkout and payment pages | `app/(public)/school/[workspace]/c/[slug]/buy/page.tsx`, `app/(public)/(site)/pay/[ref]/**`, `components/pay-button.tsx` | J2–J4 in a browser in test mode | `M21(checkout-page): buy in one page` |
| T17 | Selling tab | `app/(app)/courses/[offeringId]/selling/page.tsx`, the classroom tabs, the Lessons row menu, `getCourseChecklist` (M20, `lib/data/classroom.ts`), M20's join landing for a paid run | J1 with 1 typed entry | `M21(selling): price, summary, previews and the course link` |
| T18 | Earnings pages | `app/(app)/earnings/**` , `components/app-nav.tsx` (menu item) | J7 | `M21(earnings): sales, payouts, coupons and the bank account` |
| T19 | Learner pages | `app/(app)/purchases/page.tsx`, `components/rate-course.tsx`, `components/app-nav.tsx` (menu item), the course Overview's certificate link and rating section | J6, J10, J11 | `M21(purchases): orders, invoices, refunds and ratings for learners` |
| T20 | Superadmin pages | `app/(platform)/platform/{selling,orders,payouts,complaints}/page.tsx`, `app/(platform)/platform-nav.tsx`, `components/console-window.tsx`, `lib/data/platform-store.ts`, `lib/data/platform-settings.ts`, `replyToComplaint`, `docs/04-UX.md` (UX-06 list) | J8, J9, J12 | `M21(platform): selling settings, orders, payouts and complaints` |
| T20b | Access that ends, and 100 by hand | `lib/domain/store.ts`, `lib/auth/access.ts` (`accessEnded`), `lib/data/content.ts`, the file and beacon routes, the start of an attempt, `lib/data/hand-limit.ts` and its callers, the daily notice (`accessNotice`), `setHandLimit`, People and the console's window | §10.13, §10.14 through the actions | `M21(access): access for a time, and 100 students by hand` |
| T20c | When something ends, and reports | §8.7's actions, `lib/data/takedowns.ts`, `worker/jobs/store.ts` (`refundWorkspace`), `app/(public)/school/[workspace]/report/**` and the foot's link, `proxy.ts`, `/platform/complaints`, M19's suspend and remove, `lib/auth/host.ts` and `lib/auth/session.ts`, `app/(app)/earnings/actions.ts` | J13; §8.7; deadlines of §10.10 | `M21(reports): report a page, hide it, and say what happens to students` |
| T20d | Buying for someone else (Should), sharing the phone | `app/(public)/school/[workspace]/c/[slug]/buy/**`, `/profile`, People's panel, `lib/data/{checkout,orders,users,people}.ts`, `lib/domain/{store,email-templates}.ts`, `lib/schemas/store.ts` | J14; the number shows only when shared, only to `members.contact` | `M21(gift): one person pays, another learns` |
| T20e | Selling a test and a series from their own pages (J1 step 9, left open by T17) | `components/selling.tsx`, `app/(app)/tests/[aid]/selling/page.tsx`, `app/(app)/tests/series/[seriesId]/selling/page.tsx`, the test builder's and the series page's head, `getSellingTab` | A series is put on sale where no courses run, and nothing there says "course" | `M21(selling): a test and a series sold from their own pages` |
| T21 | Proof | `tests/integration/store-*.test.ts`, `tests/integration/isolation.test.ts`, `tests/e2e/store.spec.ts`, `tests/e2e/ux.spec.ts`, `tests/load/store.js`, `scripts/seed-load.ts` | §15 passes; §16 checked | `M21(tests): the selling journeys, isolation and load` |

**T1–T2.** Only integers; every vector of §10 is a row of an `it.each` table. `splitSale` also has a property test over every amount from 0 to 1,000,000 paise at both rates: `gst + fee + share === amount` and every part ≥ 0.

**T4.** Update 02 §7.2 (the platform-wide collections and why) and 02 §7.4 (the new `acrossWorkspaces` files). The orders' `ref` and `gateway.orderId`, and `enrollments.certificate.code`, are platform-unique random references (02 §7.4): T4 checks how M19's plugin is told so.

**T5.** Step 1 is the verification of §9.3, before any code. Record in 03 §8.2 the four env vars, in 03 §5.6 the secret names for the bundle scan, in 03 §2.5 and the layer table the browser half (§19 Q25), in 02 §14 the adapter row ("Razorpay, plain `fetch`, Standard Checkout"). If step 1 finds that `payment=()` blocks the gateway's window, relax `Permissions-Policy` for `/pay/*` only and record it in 03 §5.7.

**T6.** The settings schemas carry no default for any seller, grievance, tax or policy value: an empty value stays empty and the gate names it. Rules and fees default to the proposals (7 days, 7 days, Monday, 72 hours, 5 %, 20 %), each an `@owner` question.

**T7.** `getCoursePage` must not read the session. Add the `public` profile to 03 §1.3 and the cache rows to 02 §6.3. Test, with two web processes and Redis, that publishing on one makes the other serve the new page within the profile's time (§12.2).

**T9.** The webhook answers within the gateway's 5 seconds: verify, `findOrderByGateway`, `markPaid` (one conditional update), enqueue `storeFulfil`, 200. 03 §4.3 gains the route; 02 §11 the jobs and the scheduler; 03 §4.5 their ids.

**T10.** Move `writePdf`, the certificate frame and `pdfSafe`'s callers' shared drawing into `worker/pdf.ts` (two users now: test files and store documents, 03 §2.2). The invoice is drawn with the built-in fonts, so `pdfSafe` applies (`lib/domain/test-files.ts:27-36`); the rupee sign is printed as "Rs" there (Windows-1252 has no ₹).

**T12.** The bank-file CSV columns follow §10.7 until §19 Q15 is answered. The payouts job is the M19 wrapper's one platform job (§19 Q26).

**T20.** The policy editor is a full-screen editor (UX-06); add it to UX-06's list in `docs/04-UX.md` with its reason, in this commit (§19 Q24).

## 15. Tests

**Unit** (`npm run test`): every vector of §10 (money, attribution, order life, financial year and numbers, tax split, refunds, payable dates, TDS arithmetic, rupees, review check, rating sums, complaint due date, the store gate, checkout identity); the property test of T1; Zod edges of `lib/schemas/store.ts` (price "0.99" paid → refused; "50000.01" → refused; summary 161 characters → refused; slug "Physics Basics" → refused; coupon "ab" → refused).

**Integration** (`npm run test:integration`, adapter mocked with `vi.mock('@/lib/integrations/payments')`):

- Two-workspace leak cases for every new DAL function of §8.2 (03 §7.3): a member of workspace A never sees B's listing drafts, orders, coupons, earnings, payouts, bank account or reviews; the public reads show B's published listings only while B is active.
- J5 as tests: browser first; webhook first; webhook twice; replayed body; late payment after `failed`; authorised but not captured; amount mismatch; run full → refund started.
- One sale, one refund: the ledger sums to the amount, then to 0; the credit note references the invoice.
- 20 concurrent fulfilments → invoice numbers 1 to 20 with no gap or repeat.
- Payouts: prepare twice in a row → the second takes nothing; a line written during preparation is not lost; failed payout releases its lines; held account skipped; tax unconfirmed → CONFLICT.
- Permissions: Admin's `changePayoutAccount` → FORBIDDEN; Teacher's `saveListing` → FORBIDDEN; `store` off → the DAL behaves as if nothing exists.
- Each action: bad input → VALIDATION; wrong permission → FORBIDDEN; another workspace's id → not found; success writes its audit entry (§11.7).
- `acrossWorkspaces` allow-list test passes with the new files and fails if one more is added.
- The raw `payoutAccounts` document contains no account number or PAN in clear text.
- A learner in the middle of a test at the edge: refused, and taken out of nothing; not begun: out of the room before the money moves; begun in the moment between: refused; the service silent: refused, and the superadmin not held up; a series with one of its tests begun.
- A test and a series sold in a workspace without `courses`: bought, taken, refused a refund once started, refunded by the workspace until the payout takes it.
- §10.13 at its edges: a lesson one second before and after the end; results, receipt and certificate after it; an attempt running across it.
- §10.14: the 101st refused, a buyer added by hand not counted, a join link counted; people already over the limit stay.
- Suspending with "They keep what they have": a student learns, a teacher is refused, nothing is sold; with "Refund them": every running order of 6 months is refunded once though the job runs twice.
- A paid student cannot be removed, dropped or moved out of a group's test before the refund.
- A phone number is in no answer of the DAL unless shared, and then only for `members.contact`.
- A sale started from a marketplace card is `marketplace`, the same learner a day later by the address too, and 8 days later `link`; someone who was a student there before is `link`.
- `/pay/<seal>`: another order's, an old and a used link are refused; it opens no session.

**End to end** (`tests/e2e/store.spec.ts`, gateway in test mode on CI only when its test keys are present; otherwise against a stub page served by the fake server that returns signed results made with the test secret):

1. J1: a teacher publishes a course page (after the superadmin fills the settings in a fixture).
2. J2: a second browser follows the own link, buys with the code from Mailpit, lands in the course; the teacher's Sales shows "Own link" and the share ₹401.74.
3. J3: a signed-in learner buys from `/explore` by search; "Marketplace", share ₹338.30.
4. J4: a free course enrols without the gateway.
5. J6: the learner refunds; the course disappears from My learning; the credit note downloads.
6. J8: the superadmin prepares payouts (time moved past the window in the fixture), downloads the bank file, marks one paid.
7. J10–J12: a review appears with its rating; a completion makes a certificate checked at `/v/<code>`; a complaint gets its acknowledgement e-mail.
8. The count of typed entries in J2 is asserted (6, plus the coupon).
9. J1 step 4 (added with M23 T14): a video made a free preview from its menu opens for anyone on the page that sells, and is gone from it once removed on the Selling tab.

**UX** (`tests/e2e/ux.spec.ts`, M20): every route of §7 at 1366×768 and 360×800.

**Load** (`tests/load/store.js`): §12.6.

## 16. Acceptance criteria

| Id | Criterion | Checked by |
|---|---|---|
| AC-M21-01 | Every vector of §10 passes, including Rs 499 own link 7,612 / 2,114 / 40,174 and marketplace 8,458 / 33,830 | `npm run test` |
| AC-M21-02 | For any amount 0–1,000,000 paise at 5 % and 20 %, `gst + fee + share = amount` | `npm run test` (property test) |
| AC-M21-03 | Signed out, `/explore` on the main site, and `/` and `/c/<slug>` on an address, answer 200 with no `Set-Cookie`; the last two carry `s-maxage` | `curl -sI` against `npm run start:local` |
| AC-M21-04 | A draft, removed, suspended-workspace or `store`-off listing is never shown by any public page or search | integration |
| AC-M21-05 | A new learner buys through the own link with 6 typed entries; the order is `fulfilled`, `source: 'link'`, fee 2,114 on 49,900 | e2e J2 |
| AC-M21-06 | A marketplace purchase is `source: 'marketplace'` with fee 8,458 on 49,900 | e2e J3 |
| AC-M21-07 | Browser first, webhook first, webhook twice or replayed: exactly one enrolment, one sale line, one invoice | integration |
| AC-M21-08 | A webhook with a bad signature gets 401 and changes nothing; a captured amount that differs is never fulfilled | integration |
| AC-M21-09 | Invoices are numbered `INV/<fy>/<6 digits>`, consecutive under 20 concurrent sales, with the fields of §10.5; each refund gets a credit note referencing its invoice | integration; open one PDF |
| AC-M21-10 | A refund inside the window drops the enrolment, writes the negative line, hides the review and voids the certificate; after the window it is refused with the date | integration + e2e J6 |
| AC-M21-11 | Payouts take each due line once; a failed payout returns its lines; a held account and an unconfirmed tax rate stop a payout | integration |
| AC-M21-12 | Changing the bank account needs `store.payouts` and the password, e-mails the Owner, holds payouts 72 hours, and stores no clear account number | integration; inspect the document |
| AC-M21-13 | Only buyers review, once each; a review with a link is held; averages follow §10.9 | integration |
| AC-M21-14 | Completing a course in a `store` workspace gives one certificate whose `/v/<code>` page is valid until a refund | e2e |
| AC-M21-15 | With any required platform setting empty, publishing and ordering are refused and `/explore` says "Courses open for sale soon." | integration |
| AC-M21-16 | `/legal/contact` shows the seller and grievance officer; a complaint gets its number on screen and its acknowledgement e-mail within a minute | e2e (Mailpit) |
| AC-M21-17 | Every new DAL function has a two-workspace case, and the `acrossWorkspaces` allow-list test passes | `npm run test:integration` |
| AC-M21-18 | Admin cannot change the bank account; Teacher sees no Earnings; with `store` off its menu, tab, checklist steps and public pages are gone | integration + e2e |
| AC-M21-19 | `tests/load/store.js` meets p95 < 800 ms at 300 requests a second | k6 report in `PROGRESS.md` |
| AC-M21-20 | **UX:** every screen of §7 has the pattern and each field the control §7 gives it, citing 04-UX; `tests/e2e/ux.spec.ts` passes on all of them at 1366×768 and 360×800; the checkout opens no modal of ours; no pill or chip chooses anything | e2e + the reviewer's walk of §7 |
| AC-M21-21 | `npm run check:bundle` passes and finds none of the three new secrets | command |
| AC-M21-22 | 02 §6.3, §7.2, §7.4, §11, §14 and 03 §1.3, §2.5, §4.3–§4.5, §5.3, §5.5–§5.8, §8.2 describe what was built | `git log -p` of the task commits |
| AC-M21-24 | In a workspace with only tests, a test series is put on sale, bought and taken, and nothing speaks of courses | e2e |
| AC-M21-25 | Access ends on its day; results, receipts and certificates stay | integration |
| AC-M21-26 | A student who paid cannot be taken out before a refund; a suspended workspace's students keep or get back what they paid, as chosen | integration |
| AC-M21-27 | 100 students by hand are free, buyers never count, and the 101st is refused in plain words | integration |
| AC-M21-28 | A report gets its deadline by §10.10 and the superadmin can hide a lesson, a page or a workspace from it in one step | e2e J13 |
| AC-M21-29 | Wherever a learner pays, and on the invoice, "Sold by Devsomeware Private Limited" is written | e2e; one invoice |
| AC-M21-23 | From sign-up to a course on sale takes at most 9 typed entries: M20's count plus the price (01 §9 rule 8) | e2e, counted in the J1 journey |

## 17. Validation checklist

- [ ] As superadmin, open `/platform/selling`: the banner lists what is missing. Fill every section; tick the accountant's confirmation with a date. The banner says "The store is open."
- [ ] Each section shows read-only values with **Edit**; each modal fits the laptop screen without scrolling; a policy opens the full-screen editor.
- [ ] As a teacher, name a course (M20), add a video, publish it. On **Selling** set ₹499 (the summary is optional); mark a lesson **Make free preview** from the Lessons tab; **Publish course page**; accept the teacher terms. Count the typed entries from sign-up: M20's 7 or 8 plus the price, under 10 (01 §9 rule 8).
- [ ] Signed out in another browser, open the course from **Your link**: the page shows the price with GST included, the outline, the free preview plays.
- [ ] Buy with a new e-mail: e-mail, name, phone, State, the tick, the code: 6 entries. Pay with the gateway's test UPI. "You're in." **Start learning** opens the lesson.
- [ ] The receipt and GST invoice arrive by e-mail; the invoice shows the platform as seller, the GSTIN, the number `INV/26-27/000001`, ₹422.88 + ₹76.12 = ₹499.00.
- [ ] The teacher's **Earnings → Sales** shows "Own link", your share ₹401.74; the row's panel shows the split and "Payable on" seven days later.
- [ ] From `/explore`, search a word of the summary, buy as a signed-in learner: "Marketplace", share ₹338.30.
- [ ] Close the browser right after paying on a third purchase: the enrolment and the e-mail still arrive.
- [ ] Create coupon LAUNCH20 (20 %) and buy with it: ₹399.20, "Coupon", 5 %.
- [ ] As a learner, open **Purchases**, request a refund: the confirm names the amount and what happens; the course leaves My learning; the credit note arrives once the gateway confirms.
- [ ] Rate a course 4 stars with a review; it shows on the public page with "4.0 out of 5 · 1 rating". Post a review with a web address: it is held.
- [ ] Finish a course: the certificate arrives; its QR code opens `/v/<code>` as valid. After refunding that order the page says "No longer valid".
- [ ] As Owner, change the bank account: the password is asked, the e-mail arrives, the Payouts tab says when payouts to it start. As Admin, there is no **Change bank account**.
- [ ] As superadmin, with time past the window (test server clock or fixture), **Prepare payouts**: a held workspace is listed as held; download the bank file; **Mark paid** one with a reference; the Owner receives the e-mail.
- [ ] Raise a complaint from `/legal/contact`: number on screen, acknowledgement e-mail; it appears on `/platform/complaints` with its due date; reply and resolve it.
- [ ] Suspend the workspace (M19): its course page and listing disappear from `/explore`; restore it: they return.
- [ ] In a workspace with only tests, sell a series for 30 days; buy it; start a test; ask for a refund as the learner (refused) and give it as the teacher.
- [ ] Try to remove a student who paid: refused until refunded.
- [ ] Report a page of a workspace from another browser: the superadmin gets an e-mail; hide the lesson; its students no longer see it; its teacher sees why.
- [ ] Suspend a workspace with "They keep what they have": as its student go on learning; as its teacher you cannot work.
- [ ] Tick to share your phone as a student: the teacher sees it on People. Untick it: gone.
- [ ] On a phone (360×800) and a laptop (1366×768), every M21 screen shows its main information and main button without scrolling; lists open rows in side panels; New and Edit open modals; nothing is chosen by a pill; the checkout has no modal of ours.

## 18. Risks

| Risk | Mitigation |
|---|---|
| Tax or invoice details turn out wrong after sales | Nothing sells until the accountant's confirmation is recorded (§10.11); every rate and rule is stored on each order and invoice, so a correction is a new credit note and invoice, never an edit |
| A paid learner is not enrolled (lost webhook, crash between steps) | Three paths to the same idempotent fulfilment: browser, webhook, 15-minute sweep that asks the gateway; `paid` orders older than 2 minutes are fulfilled by the sweep |
| Double enrolment, double earning or double invoice | Forward-only conditional transitions; unique indexes on enrolment, sale line, invoice per order |
| The gateway disables our webhook after 24 hours of failures | The sweep keeps orders correct meanwhile; failed jobs and webhook errors show on `/platform/health` (M19); the gateway e-mails its alert address |
| A popular course passes 1,000 buyers (the run cap) | Checkout refuses before payment with a plain message; a paid order that cannot enrol is refunded automatically; §19 Q23 to lift the cap |
| Bank details leak from a database copy | Sealed with a key the database does not hold; masked everywhere; only the worker opens them |
| Payout to a hijacked account | Password, e-mails to the Owner, 72-hour hold, audit |
| Refund after payout leaves a negative balance the workspace never repays | The ledger nets it against later sales; a workspace with a long negative balance is visible on the console; recovery terms are in the teacher terms (counsel) |
| Chargebacks are invisible to the system | The superadmin records them as adjustments; §19 Q27 proposes subscribing to the gateway's dispute events |
| Public pages served stale after a change | Tags expire server copies at once; the CDN at most 60 seconds; checkout reads live |
| Text search is not good enough | Measured trigger to add a search node (§12.3, §19 Q21) |
| The gateway changes its API or prices | One adapter; T5's recorded bodies as fixtures show the change in tests; fees are read from each payment |
| Support load lands on the platform as seller | Published policies, the complaint form with due dates, the Needs attention list |

## 19. Open questions

The legal and tax items come from `payments-tax-and-law-india.md` §9 and the research report's open questions; none is settled here.

| # | Question | Tag | Recommended answer | Blocks |
|---|---|---|---|---|
| Q1 | Does Aaksharkul register for GST as the supplier and e-commerce operator, and are the invoice's particulars (§10.5), an electronic invoice without signature (rule 46(q) proviso) and "ORIGINAL FOR RECIPIENT" enough? | @owner (CA) | Confirm §10.5 as written | The store gate's confirmation, so every paid sale |
| Q2 | Rounding: taxable value half up to the paisa with GST as the remainder (§10.1); the odd paisa in CGST (§10.5); no rounding line | @owner (CA) | Accept | First sale |
| Q3 | Place of supply for a learner in India: the State they give (proposed) or the supplier's location when no address is on record; is the State field needed at all | @owner (CA) | Keep the State: one field, and it serves either answer | First sale (the field could be removed) |
| Q4 | Numbering: one series per financial year, 6 digits, restarting each April; credit notes in their own series; a second series past 999,999; no daily consolidated invoice | @owner (CA) | Accept | First sale |
| Q5 | Learners outside India: export or OIDAR treatment | @owner (CA) | India only at launch; the State list has no "outside India" | Foreign sales (out of scope) |
| Q6 | Free and 100 %-coupon orders: no invoice because there is no consideration? | @owner (CA) | Accept | Free enrolments' paperwork |
| Q7 | Tax deducted on payouts while the platform is the seller: section, rate, base (the share; GST included or not), at credit or at payment, thresholds, the no-PAN rate under the 2025 Act, Forms 140 and 131 | @owner (CA) | Deduct at payment on the share until told otherwise | Every payout (§10.7) |
| Q8 | Minors: the age gate and parental consent (LCH-04) are in M26; the research asks for them before the first paid sale | @owner (counsel) | Settled 29 Dec 2026 (D35): whoever pays says they are 18 or older, and a parent buys for a child as for someone else (M26 P6). The full step comes with M26's part 2 | — |
| Q9 | Reverse charge on content supplied by teachers, and GST on a registered workspace's share | @owner (CA) | Ask before the first payout to a GST-registered workspace | Payouts to registered workspaces |
| Q10 | Can the platform claim back the GST on the gateway's fee (01 §8) | @owner (CA) | — | Nothing in code |
| Q11 | Is Aaksharkul also a marketplace under rule 5; what the teacher terms and seller undertaking must say | @owner (counsel) | Meet both rule 5 and rule 6 duties, as built | The policies, so the store gate |
| Q12 | How long an arrival by the workspace's link counts for 5 % | @owner | Settled 27 Dec 2026 (Q-P3): 7 days, a setting | — |
| Q13 | Does any coupon make a sale 5 %, even one advertised on the marketplace page; a minimum discount? | @owner | Any coupon counts (D13's words); revisit with data | Nothing |
| Q14 | Hold on payouts after a bank account change | @owner | 72 hours, a setting | Nothing |
| Q15 | The company's bank and its bulk-payment upload format | @owner | Tell us the bank; T12 maps the CSV to its template | The bank file's final format (a generic CSV until then) |
| Q16 | Refund window, and a third refund in 90 days going to a person; any limit on how much was watched | @owner | The window settled 27 Dec 2026 (Q-P3): 7 days, a setting. Still his: the 3-in-90 rule; no watch limit at launch | Nothing |
| Q17 | Payout day and a minimum payout | @owner | Weekly, after the refund window, settled 27 Dec 2026 (Q-P3). Still his: Monday; no minimum | Nothing |
| Q18 | Price ceiling Rs 50,000 (keeps invoices under rule 46(e)'s address requirement) | @owner | Accept | Nothing |
| Q19 | Should a course be sellable by its own link without appearing in the marketplace | @owner | Not now; STO-03 lists every published course | Nothing (out of scope) |
| Q20 | Per-workspace fee rates (the approved plan's `Workspace` had "fee rates") | @owner | One platform rate pair, stored on each order | Nothing |
| Q21 | When to replace the text index with a search node | @owner | Past 100,000 listings, p95 above 300 ms, or a wish for partial words, typos or Hindi | Nothing now |
| Q22 | Export of a teacher's sales and students (research gap 5, not in the register) | @owner | Add an STO id and build it next | Nothing |
| Q23 | Lift the 1,000-enrolment cap for runs that sell (`lib/schemas/structure.ts:415`) | @owner, @dev | Lift it for runs without `structure` and `evaluation`, with the roster paged | Courses above 1,000 buyers |
| Q24 | Add "the platform's policies" to UX-06's full-screen editors | @owner | Accept: each policy is several screens of text. Built so with T20 and added to UX-06 with that reason, on the owner's "Yes continue and do whatever is the best" (27 Dec 2026) | — |
| Q25 | The browser half of the payment adapter in `lib/integrations/payments-browser.ts`, imported by one UI file | @dev | Accept as the one exception, recorded in 03 | T5, T16 |
| Q26 | M19's job wrapper running one platform job (`storePayouts`) without a workspace; and M19's job ids written with `:` (M19 §8, sweeps) against 03 §4.5's "never `:`" | @dev | Allow named platform jobs; use `-` in ids | T9, T12 |
| Q27 | Subscribe to the gateway's dispute events and show chargebacks under Needs attention | @dev | Yes, once their payloads are recorded: T5 step 1 could not (Q38) | Nothing |
| Q28 | Abandoned checkouts: an unpaid order older than 3 days becomes `failed`; nothing is e-mailed (01 §10.2) | @owner | Accept | Nothing |
| Q29 | The teacher's own payment account, for paid plans: the workspace becomes the seller, invoices in its name, and pays us by plan | @owner | After launch, when the first institute asks; `orders.seller` already allows it | Nothing |
| Q30 | Is the platform an "intermediary" under the IT Rules, and are the times of §10.10 the right ones | @owner (counsel) | Build as if it were | The launch (gate A, M26) |
| Q31 | No refund by the learner's own request once a test of a paid test or series was started: lawful, and said clearly enough at checkout? | @owner (counsel) | Yes, as written in J2 step 4; the teacher may still give one | The refund policy's text |
| Q32 | May the gateway's window open from a sub-domain of our registered site? If so, should payment stay on the teacher's address? | @dev | Not answered by T5 step 1: test mode opens the window from any site, and the question is about live mode. Keep `/pay` in any case: own domains (M25) need it | Nothing |
| Q33 | The free limit for a University, and what "Write to us" offers above 100 (Q-P5) | @owner | No limit by hand for a University until its price is set | Nothing |
| Q39 | A paid test taken at the edge (M20c) reaches our database at its hand-in. Until then `testStarted` (`lib/data/orders.ts`) did not know that its buyer began it, so their own request for a refund, made in the middle of the test, was given though §10.6 refuses it | @dev | Settled 29 Dec 2026: the test's room is asked, and the request is refused while it does not answer (§10.6) | — |
| Q38 | The gateway's account. T5 was checked with lent test keys (27 Dec 2026); on 28 Dec 2026 the owner gave the test keys to go on with, and a purchase and a refund went through with them, and the webhook the owner added in its test mode was proven (§9.3). A live sale needs the live keys of an account in the seller's name | @owner | The account is Devsomeware Private Limited's, activated for live payments. In its live mode add the same webhook (`https://aaksharkul.com/api/webhooks/payments`; `order.paid`, `payment.failed`, `refund.processed`, `refund.failed`) with a secret of its own, and put the live keys on the server. Keep automatic capture on | The first real sale |
| Q37 | The second mock-ups (27 Dec 2026) draw things §7 does not name: on `/earnings`, a chart of the share week by week and "Where sales came from"; on `/platform/orders`, four figures (sales today, needs attention, refund requests, our margin this month), a chart of sales day by day and "Where sales came from"; on `/platform/complaints`, four figures (open, due within 24 hours, late, settled this month); a row of a console page opens a window in two halves, where §7.4 says a side panel; the console's bar gains one item, **Selling**, with Orders, Payouts, Complaints and Settings under it; on the Selling tab, "How it looks in the marketplace", the card as learners will see it | @owner | Settled 27 Dec 2026: shown the second mock-ups and asked about the look and these additions, he answered "Yes continue and do whatever is the best". Read as yes to the look and to each addition as recommended. §7.3 and §7.4 are changed to match; each figure's sum is added to §8 and §12.1 with its index in the task that builds its page (T18, T20) | — |
| Q36 | `/explore` and a workspace's page showed 24 cards, which is more than two screens on a tablet and a phone (UX-23) | @owner | Settled 27 Dec 2026 ("keep 12"): 12 a page on every device, four across on a laptop, three on a tablet, slim rows on a phone. `MARKET_PAGE` is 12 | — |
| Q35 | A student moved to another e-mail (M19 WSP-17) has bought something there: does it go with them? | @owner | Yes: what they learn and their reviews go to the new account (`orders.learnerId`, `reviews.userId`); the receipt, the invoice and the right to ask for a refund stay with the account that paid (`buyerId`). Built so in T4 | Nothing |
| Q34 | §10.10 gives 3 hours for an order of a court or the government "entered by the superadmin" (`05-CASES.md` G1), and §7.4 names no button that enters one | @owner | **Enter an order** on `/platform/complaints`, a small modal (the page, what is ordered), shown with the mock-ups before it is built. The kind `order` and its 3 hours are in the rules since T2 | The 3-hour clock of an order (T20c) |
