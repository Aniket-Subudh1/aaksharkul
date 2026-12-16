# 01 · Product

What Aaksharkul is, who it is for, what its owner decided, and what is in and out of scope. Every milestone file cites this document. The research behind it is in `research/` (16 Dec 2026): the six notes in `research/2026-12-notes/` and the report `research/2026-12-product-and-architecture.md`.

## 1. What Aaksharkul is

- **A learning platform for three kinds of customer**, India first and then worldwide:
  - a **teacher** (or a trainer, or a small team) who teaches and sells courses;
  - a **coaching or training institute** that runs batches of students;
  - a **university or college**.
- **Publisher:** Devsomeware Private Limited. **Owner:** Aniket, who is also the platform's superadmin.
- **History:** built from October to December 2026 as the learning system of one university. On 16 Dec 2026 the owner made it a product. That customer is gone; its data and everything made only for it are removed (M19 T2); what was built for it stays as optional modules (§6.3).
- **What it must be**, in the owner's words: "the best in the world", "extremely cheap for student", tech "which cost pennies for very high load", and simple for "someone who isnt into tech".

## 2. What the owner asked for

Each request is quoted from the owner's messages of 16 Dec 2026, unchanged except for the omissions marked "…".

| # | Request | In his words |
|---|---|---|
| R1 | Speed at very high load, cheaply (built in M18) | "make it blazing fast shouldnt load on every load and also on every click on every filter … reduce the latency almost to 0 for almost handling lakhs of user at a time … research about the system design and the best practice for the website from the big companies big research papers using the latest tech, make sure its very cheap yet very optimal and highly scallable" |
| R2 | A product for different customers, from research | "analyze the complete lms perfectly based on the colleages and university present all across the world especially india because we have to sell it single users who sell courses and also university which has different patterns and structure so research about it" |
| R3 | Remove what a customer does not need; reduce complexity | "remove all the unncessary things like co po mapping or something in the lms because currently its so complex its very hard to use for someone who isnt not into tech … single person wont need … co po or department programs and all so based on that divide it" |
| R4 | A superadmin and workspaces of different kinds | "we need to make a superadmin then by which we can create a workspace … if a single person then it will be different, if its a university it will be different and if its something else it will be different" |
| R5 | Features grouped so access can be given per request | "things should be properly grouped so that we ca give the access of particular thing a user asks for" |
| R6 | Fewer forms | "so many forms to fill in this lms makes it very wierd" |
| R7 | Selling, like Udemy | "we need a feature like udemy aswell we we can sell the courses for the teachers and all" |
| R8 | Research to world standard | "so much research in detail … be the best in the world very best in the world with best architecure follow the best books, system design articles, the new tested tech to make it scalable and extremely cheap for student and the most imp the market reseach which will decide what we need in our product" |
| R9 | New documents | "delete the existing docs and milestone it has and make really really detailed milestone for the new stuff we are gonna do" |
| R10 | Build on everything decided | "take reference of each research and all my prompts in detail and all decisions we took to proceed with and all my answers and based on that we need to proceed" |

## 3. Decisions

All taken by the owner on 16 Dec 2026, in answer to the questions shown. Where he wrote his own answer it is quoted in full. A milestone that implements a decision cites its number.

| # | Question | Decision | What it means |
|---|---|---|---|
| D1 | How fresh must screens be? (M18) | **"Fast, records live"** | Lists, menus, course structure and counts may be remembered and are refreshed the moment they change. Marks, attendance, grades, tests in progress, live classes, proctoring, the audit log and every access check are always read live |
| D2 | The database was far from the app (M18) | **"Local for dev, measure server"** | Development uses a local database; the server's distance is measured, not assumed |
| D3 | "Lakhs of users" (M18) | **"Scale-ready code + proof"** | Code that scales by adding servers, proved by load tests; no hosting spend until it is needed |
| D4 | What happens to the old customer? | "its complete fresh for aquiring multiple types of user so old things go we need new better things and better cheap very scalable tech which cost pennies for very high load" | No obligation to the old customer. Its data, importers, labels and wording go. Technology is chosen by its cost at high load |
| D5 | CO-PO, attainment, internal marks, grade sheets, exam exchange? | **"Optional modules, off by default"** | A teacher or institute never sees them. A university workspace gets them only when the superadmin turns them on; they can be charged for |
| D6 | How do accounts and roles work? | "workspace could be based on the university or person or etc, lets say a university admin make a workspace and then he can add any email into it as per there required role which will also be very flexible where he can write his role and permission he is assigned with and along with that person can create his own workspace for his team or for his group of student, and i am superadmin who can view all workspaces and manage each and everything" | One account (an e-mail) can belong to many workspaces. A workspace's admin adds people by e-mail with a role, and can write roles of their own: a name and the permissions it gives. Anyone can create a workspace. The superadmin sees and manages every workspace |
| D7 | Who receives a learner's money? (first answer) | "Platform collects, auto-splits" | **Replaced by D12**: the research found automatic splitting closed to a new company in India |
| D8 | Rewrite or reshape? | **"Reshape this codebase"** | Keep the stack and the measured speed; change what is needed |
| D9 | How does a workspace come into being? | **"Instant self-serve"** | Anyone signs up and creates one at once. The superadmin can also create one for a customer |
| D10 | How does a teacher start a course? | **"One box, then a checklist"** | The title is the only field. Everything else has a default and is shown as a checklist; what is required is checked when the course is published |
| D11 | Which customer first? | **"Solo teacher and selling"** | Build order: teachers and selling, then institutes, then universities |
| D12 | How does selling work at launch? | **"Platform is the seller"** | Aaksharkul sells the course, issues the invoice and pays the workspace its share on a schedule from its own account. 18 % GST applies to every sale; the platform carries refunds; tax is deducted on payouts. Automatic splitting comes once the platform's turnover passes Rs 40 lakh. A chartered accountant confirms the details before the first sale |
| D13 | What does Aaksharkul charge? | **"No fixed fee; 5% own link, 20% marketplace"** | Free to start. The platform keeps 5 % of a sale when the learner came through the teacher's own link or coupon, 20 % when the marketplace brought them. Payment processing (about 2.2 %) is the platform's cost. The system records where each sale came from |
| D14 | How is a workspace reached on the web? | "they can have subaddress after paying some amount they will be provide it under there domain and later on we will provide a webbuilder where they can create there own landing page which will have few templates as well they can customize logo and name and everything it will be in react and can be hosted on r2 for cheap" | Free workspaces live on the main site; a person switches workspace from the menu. A sub-address under the platform's domain, or the customer's own domain, is a paid add-on. Later, a site builder: templates, logo, name and more, written in React, published to R2 |
| D15 | What protects paid videos? | **"Free deterrents now, DRM later"** | At launch: links that expire, video cut into streaming pieces instead of one downloadable file, a moving watermark with the learner's name and phone number, and a limit on simultaneous sign-ins. Paid DRM later, as an add-on a workspace can buy |
| D16 | What happens to the old documents? | **"Delete all, write a new set"** | The first build's documents, milestones and progress log are deleted (they remain in git at commit `e70b4ed`). This set replaces them. Code comments that cited old sections lose those citations |
| D17 | The plan "Aaksharkul as a product" | **Approved** | The roadmap M19–M26 (§11) and the design in `02-ARCHITECTURE.md` |

## 4. Who it is for, and what the research says each needs

Figures are from the research notes, with the note named. Items marked "(unverified)" there stay unverified here.

### 4.1 Teachers who sell

- **How many:** about 4.1 million creators in India in 2025, two thirds outside the metros (ISB–Hashfame, July 2026, read through a search summary; Kofluence puts it at 4.0–4.4 million). `creator-and-coaching-market.md` §1.
- **What they pay today:**

  | Tool | Fixed price | Cut of each sale |
  |---|---|---|
  | Graphy | Rs 24,999–99,999 a year | 10–5 %, at least Rs 10 a sale |
  | TagMango | Rs 0–35,000 a month | 10–0 %; EMI and DRM only on dear plans |
  | Exly | Rs 0–1,08,000 a year | 10–3 % |
  | Classplus | from Rs 19,999 a year | live classes metered by credits |
  | Topmate | none | 10 % own link, 20 % marketplace, plus at least 2 % for payments |
  | Udemy | none | keeps 63 % of sales it brings, 3 % of the teacher's own coupon sales |

  `creator-and-coaching-market.md` §2.
- **What they complain about:** support that stops after payment; credits and caps; apps published under the vendor's developer account, so leaving loses the app; multi-year plans; features held back for expensive plans. Much of this evidence comes from competitors and is to be re-checked. §3.
- **What they need first:** a course page, video lessons and quizzes, a price, checkout with UPI, a GST invoice, a payout, tracking of their own link and coupons, and protection against casual piracy (Telegram is the main channel for pirated test-prep video; DRM does not stop screen recording; a per-learner watermark traces leaks). §4; `video-live-and-hosting-cost.md` §2.

### 4.2 Coaching and training institutes

- **Market:** Indian test preparation is about $14.8 billion in FY26, growing 12–15 % a year; 27 % of Indian students take private coaching; JEE and NEET are nearly 70 % of undergraduate entrance preparation. `creator-and-coaching-market.md` §1.
- **Needs:** batches with dates; live classes for large audiences (one platform claims 60,000–100,000 students in a class; press figure); test series without caps; bulk enrolment; staff roles; piracy protection; Hindi and other languages (Hindi-medium batches sell for less than half the English price). §4–§5.
- **Payments:** institutes often have their own payment gateway and GST status, which suits a "pay to the institute's own account" option later. `payments-tax-and-law-india.md` §8.

### 4.3 Universities and colleges

- **How many:** 1,289 universities and 48,246 colleges (AISHE 2023-24); about 96 % of colleges are affiliated, so their university owns the curriculum and the final exam. `universities-and-regulation.md` §2.
- **Accreditation:** the NBA accredits programmes on outcome-based education. Its 2025 Tier-II format lists **11 programme outcomes** (the first build hard-coded 12) and computes PO attainment as **80 % direct plus 20 % indirect**. Faculty compute this in Excel. It matters to a few thousand programmes (2,016 accredited in 2022), not to every college: "off by default" fits. §1, §2, §6.
- **Not to hard-code:** NAAC's new binary framework has not launched; no single national 75 % attendance rule exists (each university sets its own); SWAYAM credits are capped at 40 % a semester; the APAAR id is becoming compulsory at institutions. §1.
- **Price today:** about Rs 200–1,200 per student a year; faculty training and resistance are the main barriers. §3, §6.
- **Abroad, later:** WCAG 2.1 AA (US public-university deadlines moved to April 2027 and 2028), a VPAT or HECVAT, and LTI 1.3. Nothing found says an Indian sale depends on them. §4.

### 4.4 Learners

- **What they pay:** about Rs 400–600 for a course, under Rs 1,000 a year for unlimited tests, Rs 2,000–5,000 for a full-year live batch. `creator-and-coaching-market.md` §5.
- **How they learn:** mostly on Android phones on mobile data with daily caps; low bandwidth and data cost are the main problems. An hour of lecture video costs a learner about Rs 2 at 480p and Rs 0.8 at 240p (TRAI's Rs 6.95 per GB). `product-and-usability-evidence.md` §2; `video-live-and-hosting-cost.md` §1.
- **What makes them finish:** paying (about 60 % of paying learners finish, against 5–13 % of free ones), short videos, quizzes inside lessons, and a strong first two weeks. Forums are used by under 10 %; badges and leaderboards lowered motivation in the best-known study; nudge engines barely move completion at scale. `product-and-usability-evidence.md` §2, §6.

### 4.5 What every teacher actually uses

Teachers use a learning system mostly to hand out content: 58 % mainly store content, and few use advanced features (EDUCAUSE, 2014 and 2017). The core is **content, announcements, an assignment or quiz with a simple score, and a student list**. Everything else is a module. `product-and-usability-evidence.md` §1.

## 5. How Aaksharkul wins

From the research's list of gaps (`creator-and-coaching-market.md` §6, `universities-and-regulation.md` §6), each tied to a decision:

| # | Promise | Against | Decision or milestone |
|---|---|---|---|
| W1 | No fixed fee; 5 % on the teacher's own sales | Graphy, TagMango, Exly cost a teacher 12–17.5 % of Rs 5 lakh a year of sales | D13, M21 |
| W2 | A fair marketplace: the platform keeps 20 % of what it brings | Udemy keeps 63 % | D13, M21 |
| W3 | No minimum fee on small prices | Graphy's Rs 10 minimum is 20 % of a Rs 49 item | D13, M21 |
| W4 | No credits and no caps on live classes or tests | Classplus credits; Learnyst caps mock tests at 50–200 | M20, M23 |
| W5 | The teacher's data is theirs: exportable, and any app built later is published under their name | Apps under the vendor's account | M21, M26 |
| W6 | Published support and payout times | Support that stops after payment | M21, M26 |
| W7 | Public prices, no long contracts | Sales-led pricing, 7-year plans | M21 |
| W8 | Usable without training: one field to start, a checklist after | 58 required entries before a student saw one lesson and one quiz in the first build | D10, M20 |
| W9 | Cheap for the learner: video that adapts to a weak connection, 240p to 720p | A single 480p copy | D15, M22 |
| W10 | Universities: outcomes done to the 2025 NBA format, configurable, with exports that do not assume a format | Excel by hand | D5, M24 |
| W11 | Cheap to run: about a US cent per learner a month at a million learners | Managed video and live services cost about 30 times more | `video-live-and-hosting-cost.md` §6, `02-ARCHITECTURE.md` §15 |

## 6. Workspaces, kinds and modules

### 6.1 Workspace

A customer's own space: its name, people, courses, settings and sales. Anyone signed in creates one with one field, its name (D9). Free workspaces live on the main site, and a person who belongs to several switches between them from the menu (D14). A sub-address or the customer's own domain is a paid add-on (M25).

A workspace is **active** or **suspended**. Only the superadmin suspends one; its members cannot use it and its public pages are hidden until it is restored.

### 6.2 Kinds

A kind is the starting set of modules and words. The superadmin can change a workspace's kind and modules at any time.

| Kind | For | Starts with |
|---|---|---|
| **Individual** | A teacher, a trainer, a team or a study group (D6: "his own workspace for his team or for his group of student") | Every self-serve workspace starts here |
| **Institute** | A coaching or training institute | Set by the superadmin, or on request |
| **University** | A university or college | Set by the superadmin, or on request |

### 6.3 Modules

A module is a group of features that can be given to a workspace (R5). With a module off, nothing of it appears anywhere: no menu item, course tab, form field, setting, permission or job. Only the superadmin turns modules on or off (D5).

| Key | Name on screen | What it adds | Individual | Institute | University | Built |
|---|---|---|---|---|---|---|
| `core` | Courses | Courses, lessons (video, PDF, link), students, announcements, notifications, the course checklist | always | always | always | yes; reshaped in M20 |
| `assessments` | Quizzes and assignments | Quizzes, assignments, the question bank, grading with a simple score | on | on | on | yes |
| `live` | Live classes | Live classes, meetings, attendance from who was present, recordings; broadcast for large classes | on | on | on | yes; broadcast in M23 |
| `tests` | Tests | Tests shared by link, outside candidates, scorecards and test certificates | on | on | on | yes |
| `store` | Selling | Price, course page, checkout, coupons, own-link tracking, earnings, reviews, course certificates | on | on | off | M21 |
| `batches` | Batches | A course run for a group of students, with dates; bulk invites; test series | off | on | on | M23 |
| `structure` | Academic structure | Schools, departments, programmes and their yearly intakes, terms, sections, course codes and credits | off | off | on | yes; reshaped in M24 |
| `evaluation` | Internal marks | The marking policy, internal marks, records, locks, grade sheets, marks exchange with the exam section | off | off | on request | yes; reshaped in M24 |
| `outcomes` | Outcomes (CO-PO) | Course outcomes, programme outcomes, their mapping, attainment | off | off | on request | yes; reshaped in M24 |
| `lab` | Coding | Coding questions and the code runner | off | on request | on request | yes |
| `proctoring` | Proctoring | Full screen, camera snapshots and warnings in tests | off | on request | on request | yes |
| `projects` | Projects | Project groups, a task board, GitHub, reviews | off | on request | on request | yes |
| `engagement` | Engagement | An engagement score and trend for each student | off | on request | on request | yes |
| `ai` | AI help | Drafting questions; suggesting outcomes and levels (a person always confirms) | off | on request | on request | yes |
| `site` | Own address | A sub-address or own domain, and the site builder (paid) | off | off | off | M25 |

"On request" means off until the superadmin turns it on. Paid DRM (D15) becomes a module when it is built.

### 6.4 Words by kind

The same thing is named for the person looking at it (R3). The code keeps one name.

| In the code | Individual | Institute | University |
|---|---|---|---|
| Offering (a run of a course) | not shown: each course has one open run | Batch | Class (term and section) |
| Faculty | Teacher | Teacher | Faculty |
| Students page | Students | People | People |

## 7. People, roles and permissions

### 7.1 Account, membership, role

- **Account:** one per e-mail address on the whole platform: name, e-mail, password, an optional phone number (asked at checkout, used for the video watermark, D15) and, for the owner only, the superadmin flag.
- **Membership:** an account in a workspace. It holds the person's roles there, an optional scope (§7.4), and the details that workspace keeps about them: a roll number, an employee id, a batch and section, a department. Each detail is asked for only when the module that needs it is on.
- **Role:** belongs to a workspace: a name, one line saying who it is for, and a set of permissions.

### 7.2 Permissions

Fixed in code (`lib/schemas/permissions.ts`, M19), grouped by module, each with the words shown on screen. A permission of a module that is off has no effect and is not shown.

| Module | Key | On screen |
|---|---|---|
| core | `workspace.settings` | Change the workspace's name, logo and settings |
| core | `members.view` | See people and their enrolments |
| core | `members.manage` | Invite, remove and change people |
| core | `members.reset` | Send someone a password reset link |
| core | `roles.manage` | Create and change roles |
| core | `audit.view` | See the activity log |
| core | `courses.create` | Create courses and teach them |
| core | `courses.manage` | Run every course: change it, choose its teachers, enrol students |
| core | `courses.view` | See every course and its records without changing them |
| core | `reports.view` | See the workspace's reports |
| live | `meetings.host` | Host meetings |
| tests | `tests.create` | Create tests and share them |
| store | `store.manage` | Set prices, coupons and course pages |
| store | `store.sales` | See sales and earnings |
| store | `store.payouts` | Change the bank account that payouts go to |
| batches | `batches.manage` | Create batches and add students to them |
| structure | `structure.manage` | Change schools, departments, programmes and terms |
| evaluation | `evaluation.manage` | Set the marking policy, lock and unlock marks, exchange marks, publish grade sheets |
| evaluation | `evaluation.view` | See internal marks and grade sheets |
| outcomes | `outcomes.manage` | Set programme outcomes and see attainment |
| engagement | `engagement.view` | See engagement scores |
| site | `site.manage` | Set the workspace's own address and build its site (M25) |

What a person may do **inside one course** comes from the course, not from a role: its teachers teach it, its assistants help in it, and its enrolled students learn in it.

### 7.3 Presets

Every workspace starts with the presets of its kind. Presets cannot be changed; a custom role starts as a copy of one.

| Preset | Who it is for | Permissions | Kinds |
|---|---|---|---|
| Owner | The person who created the workspace | All | all |
| Admin | Someone who runs the workspace with the owner | All except `store.payouts` | all |
| Teacher | Teaches courses | `courses.create`, `meetings.host`, `tests.create` | all |
| Assistant | Helps in the courses they are added to | none beyond the courses they are in | all |
| Student | Learns | none beyond the courses they are in | all |
| Support | Answers people's questions | `members.view`, `members.reset` | institute, university |
| Dean | Oversees a school | `courses.view`, `reports.view`, `evaluation.view`, `engagement.view`, within their school | university |
| Head of department | Runs a department | `courses.manage`, `reports.view`, `evaluation.view`, `engagement.view`, within their department | university |

**Custom roles** (D6): a workspace with `roles.manage` copies a preset, names it, and ticks permissions from a list grouped by module (only modules that are on are listed). Permissions only add; a person with several roles has all their permissions; there are no deny rules; a workspace has at most 20 custom roles. This follows GitHub and Notion and avoids Moodle's hundreds of overridable capabilities. `product-and-usability-evidence.md` §7; `multi-tenant-architecture-and-roles.md` §3.

The Owner preset is held by one person at a time and passes only when the owner transfers it.

### 7.4 Scope

A membership applies to the whole workspace unless it names schools or departments (University) or batches (Institute). A permission held through a scoped membership applies only to records inside its scope: a Dean sees their school's courses, a Head of department runs their department's courses. `multi-tenant-architecture-and-roles.md` §3.

### 7.5 Superadmin

A flag on the owner's account, outside every workspace (D6). At `/platform` the superadmin:

- lists every workspace with its kind, modules, members, courses, storage and sales;
- creates a workspace for a customer (name, kind, owner's e-mail);
- changes a workspace's kind and modules;
- suspends and restores a workspace;
- enters a workspace to act in it, giving a reason; a banner shows while inside, and the entry and every change made are written to that workspace's activity log with the superadmin as the actor (`multi-tenant-architecture-and-roles.md` §4);
- sees the platform's health: queues, failed jobs, storage;
- runs payouts (M21) and sets the platform's selling rules (refund window, payout schedule).

### 7.6 Learners across workspaces

A learner who buys from several teachers has one account. **My learning** lists every course they are enrolled in, in every workspace; opening one opens its workspace. A workspace where someone is only a student does not appear in their workspace switcher. This keeps the Udemy-like experience (R7) without a learner ever having to understand workspaces.

## 8. Selling

The platform is the seller (D12). In short; M21 has the detail and the test vectors.

- **Who pays whom:** the learner pays Aaksharkul; Aaksharkul issues the invoice with GST; the workspace earns its share; payouts are made to the workspace's bank account on a schedule, after the refund window. The workspace pays its own teachers.
- **The money rule (D13):**
  - the price is what the learner pays, GST included;
  - taxable value = price ÷ 1.18;
  - platform fee = 5 % of the taxable value when the sale came through the workspace's own link or coupon, otherwise 20 %;
  - workspace share = taxable value − platform fee;
  - the payment gateway's charge is paid by the platform out of its fee;
  - tax deducted on payouts is applied as the accountant confirms.
- **Worked example, a Rs 499 course** (illustrative; M21 fixes rounding to the paisa):

  | | Own link or coupon | Marketplace |
  |---|---|---|
  | GST inside the price (499 − 499 ÷ 1.18) | 76.12 | 76.12 |
  | Taxable value | 422.88 | 422.88 |
  | Platform fee | 21.14 (5 %) | 84.58 (20 %) |
  | Workspace share | 401.74 | 338.30 |
  | Gateway charge borne by the platform (2 % of 499 = 9.98, plus 18 % GST 1.80) | 11.78 | 11.78 |
  | Platform keeps before its own taxes | 9.36 | 72.80 |

  Gateway rate: `payments-tax-and-law-india.md` §1. Whether the platform can claim back the GST on the gateway charge is for the accountant.
- **Proposed numbers, each a superadmin setting:** refund window 7 days; payouts weekly, once the refund window has passed.
- **Not at launch:** automatic splitting (after Rs 40 lakh of turnover), instalments and EMI, bundles, subscriptions, affiliates. Bundles and instalments have only vendor evidence (`product-and-usability-evidence.md` §5).
- **Required by law before the first sale:** the seller's legal name and address, a grievance officer, published refund and cancellation terms, complaints acknowledged in 48 hours and resolved in a month (Consumer Protection (E-Commerce) Rules 2020, `payments-tax-and-law-india.md` §5).

## 9. Simplicity rules

Applied to every screen (R3, R6, D10). From `product-and-usability-evidence.md` §3–§4.

1. **Creating anything asks for its name only.** Everything else has a default and is changed in place.
2. **What is required is checked when publishing**, shown as a checklist with what is done (Udemy asks for its requirements at publish time, not to start a draft).
3. **A field belongs to a module.** With the module off the field is not shown and not required.
4. **Words follow the kind** (§6.4).
5. **Advanced options are one level down, never two** (more than two levels "typically has low usability", NN/g).
6. **About eight fields at most on a form** (most checkouts need about eight; field count hurts more than the number of steps, Baymard).
7. **Defaults over choices; plain words over jargon.** "Thinking level (Bloom)", course outcomes, "Counts toward", "T-P-Pj credits", "offering" and "section" appear only in the modules that need them.
8. **Target:** from sign-up to a course on sale in under 10 typed entries (the first build needed 58 before a student saw one lesson and one quiz).
9. **Every screen stays fast:** the M18 rules (`02-ARCHITECTURE.md` §6) apply to every new screen.

## 10. Scope

### 10.1 In

By milestone (§11). Everything the first build made stays, as part of a module (§6.3): content and lessons, live classes and meetings with attendance, quizzes, assignments, tests, records, the code runner and proctoring, projects with GitHub, internal marks, grade sheets, marks exchange, outcomes and attainment, engagement, AI help, and the student mobile app's API.

### 10.2 Out

Nothing here is built without the owner's approval recorded in `PROGRESS.md`.

| Out | Why |
|---|---|
| Automatic splitting of a payment | Closed until the platform's turnover passes Rs 40 lakh (D12) |
| Paid DRM | Later, as an add-on (D15) |
| Instalments and EMI, bundles, subscriptions, affiliates, abandoned-checkout messages | Only vendor evidence; after the first selling release |
| Badges and leaderboards, discussion forums, nudge engines | Little use or measured harm (`product-and-usability-evidence.md` §6) |
| SCORM, xAPI, LTI, a VPAT or HECVAT | Needed only abroad; nothing found ties an Indian sale to them |
| A database per workspace | Shared collections; a large customer may get its own later (`02-ARCHITECTURE.md` §7) |
| Anything made for one customer only | A customer's need becomes a setting or a module any workspace can have |
| SSO and student-information-system links; admissions, institutional fees, hostel, library, timetable generation | Not asked for |
| A user interface in languages other than English | Content may be in any language; the interface is English for now |
| Native apps beyond the existing student app's API; offline viewing | Not asked for |
| WhatsApp and SMS sent by the platform | E-mail and in-app notices are the default; one marketing WhatsApp per learner would cost more than all infrastructure (`video-live-and-hosting-cost.md` §5). A workspace's own WhatsApp is its own cost |
| AI that writes a mark, an attendance record or a grade; AI verdicts of cheating | Marks are sacred (AGENTS.md law 7) |

## 11. Roadmap

Built in this order (D11). Each milestone has its own file in `milestones/`.

| # | Milestone | What exists at the end |
|---|---|---|
| M19 | **Workspaces and roles** | Sign-up; a workspace in one step; memberships, presets and custom roles; every query scoped to its workspace; the superadmin console; the old customer's code and data gone |
| M20 | **Simple course and modules** | The module registry gating menus, tabs, forms, settings and jobs; a course from one field and a checklist; announcements; quizzes as steps in a course; plain words by kind |
| M21 | **Store and marketplace** | Course pages and the marketplace; checkout with the platform as seller; orders and invoices; coupons and own-link tracking; refunds; earnings and payouts; reviews; course certificates; the legal pages |
| M22 | **Video delivery and protection** | Adaptive streaming from R2; expiring links; the moving watermark; a limit on simultaneous sign-ins |
| M23 | **Institutes** | Batches with dates; bulk invites; large live classes by broadcast; test series |
| M24 | **University pack** | Structure, internal marks and outcomes as modules with a short setup; programme outcomes configurable (11 by default); 80/20 attainment; the attendance rule as a setting; the APAAR id; exports that assume no format |
| M25 | **Own address and site builder** | A paid sub-address or own domain; the workspace found by its address; template pages published to R2 |
| M26 | **Hardening and launch** | Load and isolation proved on the real servers; backups and monitoring; DPDP duties in place before 13 May 2027; support and payout commitments published |

## 12. Requirement register

One line per requirement; the milestone file holds the detail and the acceptance criteria. Priority: **Must** is built in its milestone; **Should** is built unless the milestone records why not; **Could** waits for the owner.

### 12.1 Workspaces and roles (M19)

| ID | Requirement | Priority |
|---|---|---|
| WSP-01 | Sign up with name, e-mail and password, confirmed by a code e-mailed to that address | Must |
| WSP-02 | Create a workspace with one field, its name; the creator becomes its Owner; it starts as Individual | Must |
| WSP-03 | One account belongs to many workspaces and switches between them from the menu; a link can name its workspace | Must |
| WSP-04 | Add people by e-mail with a role, one at a time or from a CSV file; an e-mail without an account is invited | Must |
| WSP-05 | Presets per kind; custom roles copied from a preset with a checklist of permissions, at most 20; permissions only add | Must |
| WSP-06 | A membership can be scoped to schools, departments or batches; its scoped permissions apply only inside the scope | Must |
| WSP-07 | Nothing of one workspace can be read or written from another: every query is scoped in one place, and a query with no workspace in scope fails | Must |
| WSP-08 | Codes and names are unique within a workspace; e-mail is unique on the platform | Must |
| WSP-09 | The superadmin lists, creates, suspends and restores workspaces and sets their kind and modules | Must |
| WSP-10 | The superadmin enters a workspace with a reason; a banner shows; the entry and every change are in that workspace's activity log | Must |
| WSP-11 | A learner sees all their courses, in every workspace, on one page | Must |
| WSP-12 | Nothing of the old customer remains: its importers, labels, wording and data | Must |
| WSP-13 | The student app's sign-in carries the workspace, and its routes are scoped like the web | Must |

### 12.2 Simple course and modules (M20)

| ID | Requirement | Priority |
|---|---|---|
| SMP-01 | A module registry: a workspace's modules decide its menu, course tabs, form fields, settings, the permissions offered and the jobs that run | Must |
| SMP-02 | "New course" asks for a title only; it creates the course and its open run and lands inside it | Must |
| SMP-03 | A checklist on the course shows what is left; publishing checks what is required | Must |
| SMP-04 | Words follow the workspace's kind; academic fields are hidden unless their module is on | Must |
| SMP-05 | A teacher adds students to a course by e-mail, or shares a join link | Must |
| SMP-06 | Announcements: a teacher posts a notice to a course's students, in the app and by e-mail | Must |
| SMP-07 | A quiz can be a step between lessons in a course's modules | Should |
| SMP-08 | A course is complete for a learner when every published step is done | Must |
| SMP-09 | Settings show only the groups of the modules that are on, with plain labels | Must |
| SMP-10 | A teacher can export their course's students and their progress | Should |

### 12.3 Store and marketplace (M21)

| ID | Requirement | Priority |
|---|---|---|
| STO-01 | A course can be listed with a price (or free), a short summary, a cover and preview lessons | Must |
| STO-02 | A public course page and a public page per workspace, readable without signing in | Must |
| STO-03 | A marketplace that lists published courses from every workspace, with search | Must |
| STO-04 | Checkout with UPI and cards through one payment adapter; the learner's account is made or found during checkout | Must |
| STO-05 | A paid order enrols the learner at once, even if the gateway's confirmation arrives late or twice | Must |
| STO-06 | A GST invoice for every sale, issued by the platform as seller | Must |
| STO-07 | Coupons and the workspace's own link; each sale records whether it was own-link or marketplace | Must |
| STO-08 | An earnings ledger: for each sale, GST, the platform fee at 5 % or 20 %, and the workspace's share, to the paisa | Must |
| STO-09 | Refunds within the refund window reverse the enrolment and the earning | Must |
| STO-10 | Payouts: the superadmin produces the bank file for the earnings that are due and marks them paid | Must |
| STO-11 | Reviews and ratings from learners who bought the course | Must |
| STO-12 | A course completion certificate with a public check page | Must |
| STO-13 | The seller's details, terms, refund policy, privacy notice and grievance officer, published | Must |
| STO-14 | A workspace's sales page: orders, refunds, earnings and payouts | Must |

### 12.4 Video delivery and protection (M22)

| ID | Requirement | Priority |
|---|---|---|
| VID-01 | Each uploaded video is packaged as adaptive streaming at 240p, 360p, 480p and 720p (or the source's height if lower) | Must |
| VID-02 | The player picks the quality for the connection and lets the learner choose; phones start low | Must |
| VID-03 | Playlists and segments are reached only by links that expire | Must |
| VID-04 | A moving watermark shows the learner's name and phone number (or e-mail) over the video | Must |
| VID-05 | A workspace sets how many devices may play at once per learner; the oldest is stopped | Must |
| VID-06 | No downloadable file of a paid video is exposed to a learner | Must |
| VID-07 | Existing videos are repackaged without a teacher doing anything | Must |
| VID-08 | Originals are kept in cheaper storage for re-packaging only | Should |

### 12.5 Institutes (M23)

| ID | Requirement | Priority |
|---|---|---|
| INS-01 | Batches: a run of a course for a group, with start and end dates, its own teachers and students | Must |
| INS-02 | A new batch can copy the modules and lessons of another batch of the same course (files are shared, not copied) | Must |
| INS-03 | Bulk invites from a CSV file, and a join link per batch | Must |
| INS-04 | Live classes for large audiences: the class is broadcast as streaming video; a learner can be brought on to speak | Must |
| INS-05 | Test series: a set of tests sold or assigned together, with a schedule and a results summary | Must |
| INS-06 | Live and test reminders by e-mail and in the app; WhatsApp only through the workspace's own account | Should |

### 12.6 University pack (M24)

| ID | Requirement | Priority |
|---|---|---|
| UNI-01 | Structure: schools, departments, programmes, batches and sections, terms, set up in a short guided sequence with CSV import of students | Must |
| UNI-02 | Internal marks by the workspace's own marking policy, with locks, grade sheets and marks exchange by CSV | Must |
| UNI-03 | Programme outcomes and specific outcomes configurable per programme; 11 POs by default (NBA 2025) | Must |
| UNI-04 | Attainment with direct and indirect weights set per workspace, 80/20 by default; indirect attainment from course-exit surveys | Must |
| UNI-05 | The attendance threshold is a workspace setting | Must |
| UNI-06 | The APAAR id on a student's membership | Should |
| UNI-07 | Exports of outcomes, attainment, marks and attendance as CSV and Excel, assuming no accreditation format | Must |
| UNI-08 | Credits earned through SWAYAM recorded against a programme, within the 40 % cap | Could |

### 12.7 Own address and site builder (M25)

| ID | Requirement | Priority |
|---|---|---|
| SIT-01 | A paid sub-address under the platform's domain for a workspace | Must |
| SIT-02 | A workspace's own domain, with its certificate issued automatically | Must |
| SIT-03 | A request to a workspace's address opens that workspace, and one sign-in works across addresses | Must |
| SIT-04 | A site builder: a few templates; name, logo, colours, sections and courses chosen by the workspace; published as static pages to R2 | Must |
| SIT-05 | Search engines can read a workspace's public pages | Should |

### 12.8 Hardening and launch (M26)

| ID | Requirement | Priority |
|---|---|---|
| LCH-01 | The isolation suite passes for every data-layer function, and on the real servers | Must |
| LCH-02 | The load target holds on the real servers, with the measured cost per learner | Must |
| LCH-03 | Backups every night, a restore tried, and alerts for failure | Must |
| LCH-04 | DPDP duties in place before 13 May 2027: itemised notice, consent, an age gate and verifiable parental consent for children, no tracking of children, breach reporting, logs kept a year, a person's data exported or erased on request | Must |
| LCH-05 | Published support and payout commitments | Must |
| LCH-06 | Per-workspace limits so one customer cannot slow the others | Must |
| LCH-07 | The cost of each workspace (storage, video, live) visible to the superadmin | Should |

## 13. The first build's requirement ids

Comments, tests and commits of the first build name requirement ids such as `CE-06` or `TP-07`. Their text is in git: `git show e70b4ed:docs/01-PROJECT-CONTEXT.md` (§7). The same commit holds the first build's milestones (`docs/milestones/`), open questions (`Q-nn`) and assumptions (`A-nnn`) in `docs/PROGRESS.md`.

| Prefix | Covered | Now in |
|---|---|---|
| `CRS`, `SKL` | Courses, content, skill courses | `core` |
| `COM` | Communication | `core` |
| `ATT`, `LIV` | Attendance, live classes | `live` |
| `ASG`, `REC` | Assignments, records | `assessments`, `evaluation` |
| `CE`, `EXM` | Continuous evaluation, exams | `evaluation` |
| `LAB` | Code runner, proctoring | `lab`, `proctoring` |
| `PRJ` | Projects | `projects` |
| `CPP` | CO-PO-PSO | `outcomes` |
| `ENG` | Engagement | `engagement` |
| `DSH` | Dashboards | `reports.view`, by module |
| `ADM`, `SUP`, `ROL` | Administration, support, roles | `core`; roles replaced by permissions in M19 |
| `TP` | Test platform | `tests` |
| `MOB` | Student app API | `core` |
| `NFR` | Non-functional | `03-ENGINEERING.md` |

## 14. Glossary

| Word | Meaning |
|---|---|
| Workspace | A customer's own space on the platform (§6.1) |
| Kind | Individual, Institute or University: a workspace's starting modules and words (§6.2) |
| Module | A group of features a workspace has or does not have (§6.3) |
| Account | A person: one per e-mail on the platform |
| Membership | An account in a workspace, with roles, an optional scope and the workspace's details about them |
| Role, preset, permission | A named set of permissions; a fixed role every workspace starts with; one thing a person may do (§7) |
| Scope | The schools, departments or batches a membership is limited to (§7.4) |
| Superadmin | The platform's owner, above every workspace (§7.5) |
| Course | What is taught and sold: its title, description, cover and outcomes |
| Run | A course taught to a group over a time: one open run for an Individual, a batch for an Institute, a class for a University. `Offering` in the code |
| Classroom | The code's name for a course page's data (`lib/data/classroom.ts`) |
| Step | A lesson or a quiz in a course's module, in order |
| Test | An assessment shared by link, possibly with outside candidates |
| Listing | A course offered for sale: price, summary, cover, preview lessons |
| Order, earning, payout | A learner's purchase; the workspace's share of it; a payment of due earnings to the workspace |
| Own-link sale, marketplace sale | A sale through the workspace's own link or coupon (5 % fee), or any other sale (20 % fee) |
| Candidate | A person outside the workspace let into a test by its link |
