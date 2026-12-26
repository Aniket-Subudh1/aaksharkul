# M19 · Workspaces and roles

| | |
|---|---|
| Depends on | M18 (the rendering rules in 02 §6) |
| Requirements | WSP-01 … WSP-19, LRN-01 … LRN-08 (01 §12.1) |
| Decisions | D4, D6, D8, D9, D14, D16, D17; from 17 Dec 2026 D18, D19 (01 §3) |
| Cases | `05-CASES.md` §2 (P1–P17), §3 (S1–S17, S20, S21), §7 (B1, B2, B10) |
| Modules | None gated yet. `lib/schemas/modules.ts` is created with the 15 keys, their names on screen and each kind's starting set (01 §6.3); M20 adds the rest of the registry and the gating |
| Permissions | The 22 keys of T3 and the six of WSP-14 (T8), 28 in all (01 §7.2, `lib/schemas/permissions.ts`); the presets of 01 §7.3, three of them new in T8 |
| Collections | New: `workspaces`, `memberships`, `roles`. Changed: `users` (loses roles and structure fields; its e-mail becomes optional; gains `platformRoles`, and `phone` in M21), `auditlogs` (gains `entryId`), `settings` (one per workspace and key), `otps` (gains `purpose` and `contextId`), and every tenant-owned collection (gains `workspaceId`) |
| Routes | New: `(auth)/signup`, `(auth)/switch` (route handler), `(auth)/sign-in` (a workspace's address), `(auth)/hop` with `hop/issue` and `hop/finish` (route handlers), `(app)/people`, `(app)/people/roles`, `(app)/learning`, `(platform)/platform`, `(platform)/platform/workspaces`, `(platform)/platform/health`, `(auth)/keep`, `(auth)/login/code`. Changed: every page and action (permissions); `proxy.ts`; `/notifications`; `/api/mobile/v1/me`, `/api/mobile/v1/me/workspace` (new), `/api/mobile/v1/auth/{code,confirm,pin}` (new). Removed: `(app)/admin/users/**`, `(app)/admin/imports/**`, `(app)/admin/integrations` |
| Packages | — (`happy-dom` stays: `@tiptap/html`'s server renderer needs it) |
| Env vars | Removed: `COURSEWARE_URL`. Added: `SITE_DOMAIN` (optional; the main site's host without it) |
| Components | Primitives added on first use: `checkbox`, `radio-group` (shadcn/ui, pinned version in 03 §1). Inventory: `auth-screen`, `school-art`, `school-board` (T7), `lockup` (T7b), `side-panel` (T8); the switcher lives inside `components/app-nav.tsx` |

## 1. Goal

Today the code serves one customer. After M19 it serves many, safely. Anyone signs up with an e-mailed code and creates a **workspace** with one field, its name. One account can belong to many workspaces and switches between them from the menu. A workspace's Owner adds people by e-mail or CSV with a role, and writes roles of their own from a checklist of permissions. Every record belongs to exactly one workspace, and nothing of one workspace can be read or written from another: one Mongoose plugin adds the workspace to every query, and a query with no workspace in scope fails.

Aniket, as superadmin, lists, creates, suspends and restores workspaces, sets their kind and modules, and can enter any of them with a reason that is written to that workspace's activity log. A learner sees all their courses, from every workspace, on one page.

A student does not come for a workspace; they come for a teacher's course or test (R11). So every workspace also has a free address of its own, `asha.<our domain>`, which looks like that workspace. A student signs in there with an e-mail and a code, or with an ID and a PIN the teacher gives them, and sees that workspace and nothing else (T7b).

At the end nothing of the old customer remains: its importer, its labels, its wording, its people's names in comments, and its data.

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| R4 | "we need to make a superadmin then by which we can create a workspace … if a single person then it will be different, if its a university it will be different" | Workspaces with a kind; the superadmin console (T9) |
| R5 | "things should be properly grouped so that we ca give the access of particular thing a user asks for" | Permissions grouped by module; modules stored on the workspace (T3) |
| D4 | "its complete fresh … old things go" | T2 removes the old customer's code and data; no data migration (§13) |
| D6 | "a university admin make a workspace and then he can add any email into it as per there required role which will also be very flexible where he can write his role and permission … person can create his own workspace for his team or for his group of student, and i am superadmin who can view all workspaces and manage each and everything" | Global account, memberships, presets, custom roles, self-serve workspaces, superadmin (T3–T9) |
| D9 | "Instant self-serve" | Sign-up and a workspace in one step (T6) |
| D14, changed by D18 | People who teach work on the main site; every workspace has a free address; an own domain is paid (M25) | On the main site the active workspace is in the session and links carry `?w=<slug>` (T7; 02 §8.4, ADR-28); students come through the address (T7b; 02 §8.5, ADR-35) |
| R11 | "he wont be sigining in for workspace it will only for the course or test … they will want just to login signin or create account … how will student from different workspace will login to there respective workspace" | T7b: a door of its own for students |
| R12 | "find all the possible cases , scenario and based on that we need to plan things ahead" | `05-CASES.md`; WSP-14 to WSP-19 in T8 and T9 |
| D19 | "6-digit code by e-mail"; "Yes, ID and PIN" | No password for students (ADR-36) |
| D16 | Old documents deleted | T0 writes the new set |
| `multi-tenant-architecture-and-roles.md` §1 | MongoDB: database-per-tenant only for "a small and stable number (up to a few hundred)"; shared collections with a tenant id for "an indefinitely growing number"; 38 collections per workspace pass 10,000 at about 263 workspaces | Shared collections plus `workspaceId` (ADR-25) |
| same, §2 | Mongoose has hooks for `find*`, `count*`, `distinct`, `update*`, `delete*`, `aggregate`, `bulkWrite`, `insertMany`; `doc.deleteOne()` fires no query hook. Measured: 206 `findById`, 87 `countDocuments`, 56 `aggregate`, 54 transactions, 31 `distinct`, 19 `updateMany`, 17 `bulkWrite`, 16 `estimatedDocumentCount`, 7 `insertMany`, 2 `$lookup`, 0 raw collection calls | One plugin covers almost every call site; the rest are fixed by hand (T4) |
| same, §3 | GitHub: custom role = base role + permissions, "additive", capped at 20; Figma built policies over its own database; Moodle's overridable capabilities are the complexity to avoid | Presets plus custom roles copied from one, additive, at most 20 (T3, T8) |
| same, §4 | Slack began with one workspace per user and re-architected; impersonation: keep the actor distinct, log a start event with a reason, short sessions, a banner | One global account; superadmin entry with a reason, a one-hour limit and a banner (T9) |
| same, §7 | Ordered migration: control plane, tenant key, central enforcement, hand fixes, permissions, entitlements, platform-level collections | The task order below |
| `product-and-usability-evidence.md` §7 | GitHub and Notion use four or five named presets; custom roles copy a preset | Presets per kind (01 §7.3) |
| `04-UX.md` | Read first, new and edit in modals, a side panel per row, the right control per field | Every screen in §7 |

Facts from the code:

- `User` holds the roles and the university fields (`lib/models/user.ts:16-29`): `roles`, `rollNo`, `employeeId`, `departmentId`, `schoolId`, `programId`, `batchId`, `section`; e-mail, roll number, employee id and GitHub id are unique across the database (`:35-38`).
- The session cookie holds `{ uid, sv }` (`lib/auth/session.ts:14`); `loadViewer` reads the user every request (`:72-95`); `requireViewer(roles?)` redirects on a role mismatch (`:97-101`).
- `action({ input, roles }, run)` checks a role list (`lib/action.ts:54-72`). There are 179 actions. 56 name a literal role list (29 `['admin']`, 11 `['admin', 'faculty']`, 5 `['faculty']`, 4 `['admin', 'hod']`, 3 `['student']`, and single cases); the rest use constants such as `TEACH` and `STAFF` (`app/(app)/courses/actions.ts:29`, `app/(app)/tests/actions.ts:20`) or `TAKERS` (`app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions.ts:39`). Pages call `requireViewer([...])` with similar lists (25 `['admin']`). 84 more places test `roles.includes` or `roles.some`, most of them in `lib/auth/access.ts` (`:23-36`, `:107`, `:126`, `:132`, `:169-170`, `:197`, `:226`), `app/(app)/home/page.tsx` (`:110-111`, `:516-536`) and `components/app-nav.tsx` (`:40-87`).
- Unique indexes: 33 lines in 27 model files (listed in §5.6).
- Settings are one document per key, the key as `_id` (`lib/models/setting.ts`).
- The code that only reads a `$lookup`'s second collection: `lib/data/classroom.ts:171`, `lib/data/offerings.ts:163`. `estimatedDocumentCount`: `lib/data/audit.ts` (2), `classroom.ts` (2), `courses.ts` (2), `offerings.ts` (1), `structure.ts` (7), `users.ts` (2).
- The guest flow of a test link already signs a person up with an e-mailed code (`app/(auth)/t/[token]/actions.ts:164-245`; `lib/auth/otp.ts`; limits 20 per IP and 5 per e-mail a quarter-hour).
- **For T7b** (17 Dec 2026): the session cookie is host-only and lives 12 hours (`lib/auth/session.ts:49-59`); `iron-session` 9 takes any lifetime, and `cookieOptions: { maxAge: undefined }` makes the cookie end with the browser, but then its seal never expires (`getSessionConfig` sets `ttl` to 0), so the age has to be checked from a time kept in the session. `lib/auth/access.ts` asks about a record in 5 functions; outside it, 11 files look for `viewer.id` among teachers, assistants, owners, hosts or coordinators (`lib/data/{assessments,classroom,courses,engagement-views,live,meetings}.ts`, `app/(app)/{courses,meetings,tests}/actions.ts`, `app/(app)/tests/bank/actions.ts`, `app/api/files/[...key]/route.ts`). 47 files read an e-mail address. `APP_URL` builds links in 14 places. Our name is written in 32 files. BullMQ runs a job with no priority before any with one (`node_modules/bullmq/dist/cjs/classes/job.js:62`).
- The old customer still appears in 37 files that name the courseware importer, 10 that name its "Examination Policy", 69 that name it in lower case, 54 in capitals, and 71 that name its approver in comments (`git grep -il`, 16 Dec 2026).

## 3. Scope

### In

| Id | In this milestone |
|---|---|
| WSP-01 | Sign up with name, e-mail and password, confirmed by an e-mailed code (T6) |
| WSP-02 | A workspace from one field; the creator is its Owner; it starts as Individual (T6) |
| WSP-03 | Many workspaces per account; the switcher; `?w=<slug>` links (T7) |
| WSP-04 | Add people by e-mail with a role, one at a time, a list, or a CSV file; an e-mail without an account is invited (T8) |
| WSP-05 | Presets per kind; custom roles copied from a preset, at most 20, additive; Owner transfer (T3, T5, T8) |
| WSP-06 | Scoped memberships (schools, departments, batches) and scoped checks (T3, T5). The scope pickers appear when the modules that own schools, departments and batches are on (M20, M23, M24) |
| WSP-07 | Every query scoped in one place; no workspace in scope fails (T4, T10) |
| WSP-08 | Codes and names unique within a workspace; e-mail unique on the platform (T3, T4) |
| WSP-09 | The superadmin lists, creates, suspends and restores workspaces and sets kind and modules (T9) |
| WSP-10 | The superadmin enters a workspace with a reason; banner; activity log (T9) |
| WSP-11 | My learning: every course in every workspace on one page (T7) |
| WSP-12 | Nothing of the old customer remains (T2) |
| WSP-13 | The student app's token carries the workspace; its routes are scoped like the web (T7); it signs in with a code or an ID and PIN (T7b) |
| LRN-01 | An address for every workspace, free, that looks like it (T7b) |
| LRN-02 | Signing in there with an e-mail and a code; a name once, for someone new (T7b) |
| LRN-03 | A session for that address only, with no staff power, that shows no other workspace (T7b) |
| LRN-04 | The student's own area: home and a menu of only what the workspace has on (T7b) |
| LRN-05 | Anyone may join, or only people added (T7b; the switch for it is on the People page, T8) |
| LRN-06 | From the main site to their school with no second code (T7b) |
| LRN-07 | An ID and a PIN (T7b signs in; T8 makes them and prints the sheet) |
| LRN-08 | Shared computers; a whole class on one network; codes before all other mail (T7b) |
| WSP-14 | Nobody gives more than they hold; six permissions and three presets (T8) |
| WSP-15 | Who takes over when a teacher is removed or suspended (T8) |
| WSP-16 | A last day on a membership (T8) |
| WSP-17 | Changing one's own e-mail; moving a student's records to another e-mail (T8) |
| WSP-18 | The superadmin transfers a workspace; platform roles are a list (T9) |
| WSP-19 | A code by e-mail on a new browser for the people with most power (T9) |

### Out

| Out | Why |
|---|---|
| Hiding menus, tabs, fields, settings and jobs by module | M20 (SMP-01); M19 only stores the modules |
| A course from one field; the course checklist | M20 (SMP-02, SMP-03) |
| The workspace's name, logo, colour, contact and its choice of address; its name in every e-mail, test, certificate and live room | M20 (SMP-09, SMP-11). T7b shows its name and building on the address, the sign-in and the e-mail with the code |
| Selling, public pages, the phone at checkout | M21 |
| A workspace's own domain | M25 (SIT-02, SIT-03); the same session, sign-in and hop serve it |
| What the six new permissions open | `courses.build`, `notices.send` M20; `tests.manage`, `bank.manage` M20b; `members.contact`, `store.refund` M21. T8 adds them so that roles need no second change |
| Per-workspace limits for fairness | M26 (LCH-06); M19 has only anti-abuse limits (§11) |
| Deleting a workspace; exporting or erasing a person's data | Suspension only (01 §6.1); erasure is M26 (LCH-04) |
| A database per workspace, SSO | 01 §10.2 |
| Changing the student app itself (a separate project) | The API changes here; the app follows (§19 Q4) |
| Signing in with Google, or with a code by SMS | 01 §10.2 |

## 4. Journeys

Entries typed are counted in brackets.

### J1 · A teacher signs up and creates a workspace (5 entries)

1. `/signup`, heading **Create your account**. Fields: **Your name** (1), **E-mail** (2), **Password** with Show (3), help "At least 10 characters." Button **Create account**. Link "Already have an account? Sign in".
2. The page moves to its second step, heading **Check your e-mail**: "We sent a 6-digit code to asha@example.com. It works for 10 minutes." Field **Code** (4), number keypad, one box. Button **Confirm**. Link "Send a new code" (after 60 seconds). Wrong code: "That code is not right. You have 4 tries left." Expired: "That code has expired. Send a new one."
3. Third step, heading **Name your workspace**: help "Your students will see this name. You can change it later." Field **Workspace name** (5), example "Asha's Physics Classes". Button **Create workspace**.
4. Lands on `/home` inside the new workspace, as its Owner.

A person who arrived from a link that needs an account (a course's join link in M20, a checkout in M21) carries it as `?next=`: after step 2 they go straight back to it, and step 3 is not shown, because a learner needs no workspace of their own.

If the e-mail already has an active account, step 2 still says "We sent a code", and the e-mail says "You already have an account. Sign in or reset your password", so the page does not reveal who is registered. If the account was invited but never finished, confirming the code finishes it: the password is set and the invitations appear.

### J2 · The Owner adds people (2 entries for a list)

1. Menu **People** → page **People**, tab **People**: a list of members (name, e-mail, roles, status label). Search box and a **Role** dropdown filter. Main button **Add people**.
2. **Add people** opens a modal: **E-mail addresses** (1), a text area, "One per line, up to 50"; **Role** (2), radio buttons for the workspace's roles with one line each ("Teacher: teaches courses"; default Student; more than six roles → dropdown). Note "Each person gets an e-mail. Someone without an account is asked to create one." Button **Add people**.
3. The modal closes; the list shows them with the label **Invited** until they finish signing up; a message "3 people added. 1 already had an account."
4. **Import from a file** (secondary button) opens a modal with a drop area for a CSV file and "Columns: email, name (optional), role (optional; Student if empty). Up to 5,000 rows." Errors stay in the modal, one line per row: "Row 14: 'tacher' is not a role here. Roles: Owner, Admin, Teacher, Assistant, Student." Nothing is saved until every row is right. Button **Import people**.
5. **Students without an e-mail:** in **Add people**, the choice **How will they sign in?** (radio buttons): "With their e-mail and a code" or "With an ID and a PIN I give them". The second replaces the e-mails by **Names**, "One per line, up to 200. You may put your own ID first: 21CS045, Ravi Kumar". Button **Make IDs and PINs**. Then the sheet to print (J10 step 1), which is the only time the PINs are shown.
6. Under the title, always: "Your students sign in at **asha-s-physics-classes.<our domain>**" with **Copy**, and **Who can join: Anyone** with **Edit** (radio buttons "Anyone who opens this address" and "Only people I add").

### J3 · A person invited by e-mail

- **Added as a student:** the e-mail "Asha added you to Asha's Physics Classes" has **Open Asha's Physics Classes**, which opens the workspace's address. They type their e-mail and the code that comes (J9). No password, whether or not they had an account.
- **Added as anything else, and new to the platform:** the e-mail "Asha invited you to Asha's Physics Classes on Aaksharkul" has **Accept invitation**. It opens the page that sets a password, now asking **Your name** and **Password**, then signs them in to that workspace.
- **Added as anything else, with a password already:** the e-mail "You were added to Asha's Physics Classes" links to the workspace on the main site (`?w=asha-physics`). It also appears in their switcher.

### J4 · The Owner writes a role (4 entries)

1. **People** → tab **Roles**: the presets (Owner, Admin, Teacher, Assistant, Student, plus Support, Dean, Head of department where the kind has them) and custom roles, each with "who it is for" and the number of people. Main button **New role**.
2. **New role** opens a modal, step 1 of 2: **Start from** (1), radio buttons of the presets; **Name** (2), for example "Accounts"; **Who it is for** (3), one line. Button **Next**.
3. Step 2 of 2: **What people with this role can do**, checkboxes grouped under the modules that are on, each with its words from 01 §7.2; the starting preset's boxes are ticked. The person unticks or ticks (4). Button **Create role**.
4. A row opens the role in a side panel: its permissions, read-only, and **Edit** (custom roles only), **Delete** (only when nobody holds it; otherwise "4 people have this role. Give them another role first.").
5. At 20 custom roles **New role** is replaced by "A workspace can have 20 roles of its own."

### J5 · Changing a person's roles

A row on **People** opens the person in a side panel: name, e-mail, roles, scope, the workspace's details about them (only fields whose module is on), status. **Edit roles** opens a modal with checkboxes of roles (and, when the kind allows a scope, the scope pickers). Other actions: **Send password reset link** (`members.reset`), **Suspend in this workspace** and **Restore** (`members.manage`), **Remove from workspace** (confirm: "Remove Ravi from Asha's Physics Classes? Their submissions and marks stay. They lose access now." Button **Remove Ravi**). The Owner also sees **Make owner** (confirm with their password; they become Admin).

- **Someone who teaches** (WSP-15): the same window first says what is theirs, "Ravi teaches or helps in 3 courses, has 5 tests and 120 questions, and hosts 2 meetings to come.", and asks **Who takes over?**: a search of the people who can teach, the person acting chosen at first when they can teach. Button **Remove Ravi and hand over**. Suspending asks the same; the new person is added beside Ravi, so that restoring Ravi changes nothing. What names one person only, a question or a catalogue course, waits for Ravi; with nothing else of theirs, suspending asks nothing.
- **Someone with more power than you** (WSP-14): their panel shows everything and offers no action: "Only someone with the same permissions can change Ravi."
- **Edit roles** has **Last day (optional)** (WSP-16): a date picker, "They can sign in until the end of this day."
- **A student** (`members.reset`): **Give a new PIN** (a student with an ID; it signs them out everywhere, and the sheet shows the new one once), or **Give an ID and PIN** (one without).
- **Move to another e-mail** (WSP-17; students only): **New e-mail**, and, only when that e-mail already has an account here with answers of its own, **Where both have a result for the same test, keep**: "The new e-mail's" or "The old e-mail's". "We will write to the new address. Nothing moves until it is confirmed there." Button **Send the e-mail**.

### J6 · Switching workspace

- The top of the menu shows the current workspace's name. Clicking it opens a menu: the person's workspaces (most recently used first; workspaces where they are only a student are not listed), then **Create a workspace** (a one-field modal, as J1 step 3), then **My learning**.
- A link with `?w=asha-physics` opens straight in that workspace. If the person is not a member: page "You are not a member of Asha's Physics Classes. Ask its owner to add you." with a link to their own workspaces.
- If another tab is still showing the workspace the person left, it shows a banner "You switched to Ravi's Coding Club in another tab." with **Go to Ravi's Coding Club** and **Switch back**. A form submitted from that tab is refused: "This page belongs to another workspace. Reload it to continue."

### J7 · A learner on the main site

**My learning** (`/learning`) lists the schools the person studies at, each with its building, its name and its courses. Opening one goes to its address, already signed in (J12). Someone who is only a student, at one school, never sees this page: they are taken straight there. Empty: "Courses you join will appear here."

### J8 · The superadmin

1. `/platform` opens on **Overview**: the platform at a glance (workspaces, accounts, who learned today, failed jobs, a year of learning day by day, the newest workspaces). **Workspaces** (`/platform/workspaces`): name, kind, people, learning over 12 weeks, learned today, status label, created. Search and filters by kind and status. Main button **New workspace**.
2. **New workspace** opens a modal: **Name** (1), **Kind** (2) as radio buttons (Individual, Institute, University, each with one line), **Owner's e-mail** (3). Button **Create workspace**. The owner gets an invitation.
3. A row opens the workspace in a window of its own (the look the owner approved on 17 Dec 2026; 04-UX UX-12): on the left its building, name, address, kind and status with **Enter workspace**, **Change kind** and **Suspend** or **Restore**; on the right its members, courses and learners, learning each day for 12 weeks, 34 weeks day by day with the streak, what it has, and its owner. Each action below opens inside the same window (UX-07) with **Back**, and returns to it when done:
   - **Change kind**: the three kinds; "The modules will be set to this kind's starting set. You can change them after."
   - **Modules** (**Change** beside "What it has"): one checkbox per module and its line from 01 §6.3; Courses is always on.
   - **Suspend**: **Reason** (text area). "Its members cannot use it and its public pages are hidden until you restore it." Button **Suspend workspace**. **Restore** reverses it.
   - **Enter workspace**: **Reason**. Button **Enter Asha's Physics Classes**. Inside, every page shows the banner "You are inside Asha's Physics Classes as the platform's superadmin. This visit is recorded." with **Leave**. The visit ends after an hour.
   - **Transfer to another owner** (WSP-18): **New owner's e-mail** (someone who already works in the workspace) and **Reason**. "The owner is told by e-mail and has 7 days to object. After that you can complete it here." Button **Tell the owner**. The window then says "Transfer to Meera asked for on 17 Dec 2026. It can be completed from 24 Dec 2026." with **Cancel the transfer** and, from that day, **Complete the transfer**. The owner's e-mail has **Keep my workspace**, which cancels it and tells the superadmin.
4. **Health**: queues, waiting and failed jobs, with **Retry** on a failed job.

### J9 · A new student at the teacher's address (3 entries)

1. `https://asha.<our domain>` opens its sign-in: the workspace's building with its name on the board, heading **Sign in to Asha's Physics Classes**. Field **E-mail** (1). A tick box **This is a shared computer**, "You will be signed out when you close the browser." Button **Send me a code**. Below: **I have an ID and a PIN** (J10). At the foot "Powered by Aaksharkul".
2. Heading **Check your e-mail**: "We sent a 6-digit code to a•••@example.com. It works for 10 minutes." Field **Code** (2). Button **Sign in**. "Send a new code" after 60 seconds; "Use another e-mail". A wrong code: "That code is not right. You have 4 tries left."
3. The code is right and the person is new: the same form now also asks **Your name** (3), "You are new here. Your teachers will see this name." Button **Continue**.
4. Home (J11).

When only added people may join, step 3 is instead: "You have not been added to Asha's Physics Classes yet. Ask them to add meera@example.com." with "Use another e-mail". Until the code is right the page is the same for everyone (S14).

Coming back within 30 days there is nothing to type. A link to a course, a test or a notice opens the sign-in first and then that page.

### J10 · A student with an ID and a PIN (2 entries)

1. The teacher prints the sheet: for each student a slip with the workspace's name, the student's name, the address, the **ID** and the **PIN**, and "Keep this safe. Lost it? Ask Asha's Physics Classes for a new PIN."
2. At the address, **I have an ID and a PIN**: fields **ID** (1) and **PIN** (2), and the same tick box for a shared computer. Button **Sign in**. Wrong: "That ID and PIN do not match. Check the slip you were given." After five wrong tries: "Too many tries for this ID. Wait 15 minutes, or ask Asha's Physics Classes for a new PIN."

### J11 · The student's own area

- **The menu** shows the workspace's building and name at the top, then Home, My courses, Tests, Meetings and Results, each only when there is something behind it; the account at the bottom with Profile and Sign out; "Powered by Aaksharkul". No switcher.
- **Home** is today's student home: what is next, what is due, the courses to go on with. With no course and no test: "You have no courses here yet. When Asha's Physics Classes adds you to one, it will be here."
- **Someone who teaches there** sees the same as a student, and a line at the top: "You teach at Asha's Physics Classes. This is what your students see." with **Open your teaching desk**, which goes to the main site.
- **Someone taken out or suspended** (S16): "Asha's Physics Classes has paused your access. Ask them about it." or "You are not in Asha's Physics Classes any more. Ask them if this is a mistake."

### J12 · A student signed in on the main site (0 entries)

A buyer from the marketplace (M21), or anyone who made an account with a password, signs in on the main site. One school: they are taken to its address. Several: **Choose your school** (J7). Either way no second code: the main site hands them over (§8.10). A link with `?w=` to a school where they only study does the same.

### J13 · A test from a link, on the address

1. A teacher's link is `https://asha.<our domain>/t/…`; an older one on the main site sends its visitor there. The page shows the test's facts as today, then **Your name** and **E-mail** → the code → the test. Someone signed in there already only presses **Continue to the test**. A link for the workspace's own students asks them to sign in at the address first.
2. On a shared computer, handing in signs the student out: "Your answers are in, at 10:42. You are signed out of this computer." with **Sign in** for the next student.

### J14 · An address nobody has

`https://nobody.<our domain>`: "This address is not in use. If you were given this link, ask whoever sent it for the right one." A suspended workspace: "This school is closed for now. If you study here, write to <the address our e-mails come from>." Neither names the workspace.

### J15 · A new browser, for the people with most power (1 more entry; WSP-19)

An Owner, an Admin, the superadmin, or anyone who may change the bank account signs in with their password on a browser the platform has not seen: "Check your e-mail. This is a new browser, so we sent a 6-digit code to a•••@example.com." Field **Code**. Button **Sign in**. That browser is remembered for 180 days, or until the password changes.

### J16 · Changing one's own e-mail (3 entries; WSP-17)

**Profile** → **E-mail** · **Edit**. On the main site: **New e-mail** (1) and **Your password** (2), then the code sent to the new address (3); the old address is told. On a workspace's address, for someone without a password: **New e-mail** (1), then the code sent to the old address (2) and the one sent to the new (3). A student with an ID and no e-mail adds one the same way, with one code. Someone who has a password is told on the address: "Change your e-mail on the main site, where you sign in with your password." When the new e-mail already has an account: "This e-mail is already in use. Ask Asha's Physics Classes to move you to it.", said only after the code sent to it, so the page never tells who is registered. Once changed, every other sign-in ends and the old address is told.

## 5. Data model

All field names are exact. "Plugin" means `tenantScoped` (§5.5).

### 5.1 `workspaces` (platform-wide; new, `lib/models/workspace.ts`)

| Field | Type | Required | Default | Limits and meaning |
|---|---|---|---|---|
| `name` | String | yes | — | trimmed, 2–80 characters |
| `slug` | String | yes | from the name (§10.1) | 3–40 characters `[a-z0-9-]`, no hyphen at either end, not reserved (§10.1); unique on the platform |
| `kind` | String | yes | `'individual'` | `individual` · `institute` · `university` |
| `modules` | [String] | yes | the kind's starting set (01 §6.3) | keys of `MODULE_KEYS`; always contains `core` |
| `status` | String | yes | `'active'` | `active` · `suspended` |
| `suspendedReason` | String | no | — | up to 500 characters; set while suspended |
| `joining` | String | yes | `'anyone'`; `'added'` for a University | `anyone` · `added` (LRN-05, T7b): who becomes a student by signing in at the address |
| `lastStudentNo` | Number | yes | 0 | T7b: the last number given to a student without an ID of their own (`S001`, `S002` …); raised with one `$inc` for a whole list |
| `transfer` | `{ toUserId, reason, askedBy, askedAt, readyAt }` | no | — | T9 (WSP-18): a transfer the owner may still object to |
| `ownerId` | ObjectId → users | yes | — | holds the Owner preset in this workspace |
| `createdBy` | ObjectId → users | yes | — | the owner, or the superadmin who made it |
| `createdAt`, `updatedAt` | Date | yes | timestamps | |

Indexes: `{ slug: 1 }` unique (switch, `?w=`); `{ status: 1, _id: -1 }` (console list, sweeps); `{ kind: 1, _id: -1 }` (console filter); `{ ownerId: 1 }` (an account's own workspaces); text `{ name: 'text', slug: 'text' }` (console search).

### 5.2 `memberships` (plugin; new, `lib/models/membership.ts`)

| Field | Type | Required | Default | Limits and meaning |
|---|---|---|---|---|
| `workspaceId` | ObjectId | yes | plugin | |
| `userId` | ObjectId → users | yes | — | |
| `name`, `email` | String | name yes, e-mail no | copied from the account | kept in step when the account changes either (§8.2, WSP-17) so People can search and sort without a join; no e-mail for a student who signs in with an ID |
| `roleIds` | [ObjectId → roles] | yes | — | 0–5 roles; empty only for a candidate |
| `candidate` | Boolean | yes | `false` | let in by a test link (01 §14); holds no roles; not listed on People by default |
| `scope` | `{ schoolIds, departmentIds, batchIds }` of [ObjectId] | yes | all empty | at most 20 ids each; all empty means the whole workspace (01 §7.4) |
| `status` | String | yes | `'active'` | `active` · `suspended` (in this workspace only) |
| `rollNo`, `employeeId` | String | no | — | trimmed, up to 30; asked only when `structure` is on |
| `departmentId`, `programId`, `batchId` | ObjectId | no | — | asked only when `structure` is on |
| `section` | String | no | — | up to 10 |
| `loginId` | String | no | — | T7b (LRN-07): what a student types instead of an e-mail; upper case, no spaces, 2–30 characters (§10.5); unique in the workspace |
| `pinHash` | String | no | — | T7b: argon2id of a 6-digit PIN the server draws; never read by a query that did not ask for it (`select: false`) |
| `endsAt` | Date | no | — | T8 (WSP-16): the end of the membership's last day in IST; after it the person has no access, as if suspended |
| `lastUsedAt` | Date | yes | now | set when the person switches to this workspace or signs in at its address; orders the switcher |
| `addedBy` | ObjectId → users | yes | — | |
| timestamps | | | | |

Indexes: `{ workspaceId: 1, userId: 1 }` unique (the viewer read, every request); `{ userId: 1, lastUsedAt: -1 }` (the switcher, My learning, sign-in: an account's own memberships across workspaces); `{ workspaceId: 1, rollNo: 1 }` unique partial on string; `{ workspaceId: 1, employeeId: 1 }` unique partial on string; `{ workspaceId: 1, loginId: 1 }` unique partial on string (signing in with an ID); `{ workspaceId: 1, _id: -1 }` (People, newest first); `{ workspaceId: 1, roleIds: 1 }` (people per role, "role in use"); `{ workspaceId: 1, departmentId: 1 }`; `{ workspaceId: 1, batchId: 1, section: 1 }`; text `{ workspaceId: 1, name: 'text', email: 'text', rollNo: 'text', loginId: 'text' }` (People search; a text index with an equality prefix needs the workspace in every search, which the plugin gives).

Invariants: exactly one membership per account and workspace; the workspace's `ownerId` has a membership holding the Owner role; a candidate has `roleIds: []`; an account with no e-mail has exactly one membership, and it has a `loginId` and a `pinHash`.

### 5.3 `roles` (plugin; new, `lib/models/role.ts`)

| Field | Type | Required | Default | Limits and meaning |
|---|---|---|---|---|
| `workspaceId` | ObjectId | yes | plugin | |
| `preset` | String | no | — | `owner` · `admin` · `teacher` · `assistant` · `student` · `support` · `content` · `frontdesk` · `accounts` · `dean` · `hod` for a preset (the three in the middle from T8); absent for a custom role |
| `name` | String | yes | the preset's name | 2–40 characters; unique per workspace whatever its case |
| `description` | String | yes | the preset's line | up to 120 |
| `permissions` | [String] | yes | `[]` | keys of `PERMISSIONS`; **ignored for a preset**, whose permissions come from code (§6.2), so presets stay current when the code changes |
| `basedOn` | String | no | — | the preset a custom role was copied from |
| `createdBy` | ObjectId → users | yes | — | |
| timestamps | | | | |

Indexes: `{ workspaceId: 1, name: 1 }` unique with the collation `{ locale: 'en', strength: 2 }`, so "Accounts" and "accounts" are one name; `{ workspaceId: 1, preset: 1 }` unique partial on string (one document per preset).

Invariants: a workspace has the preset documents of its kind (created with it, added when its kind changes, never deleted); at most 20 custom roles; a role held by anyone cannot be deleted.

### 5.4 Changed collections

**`users`** (platform-wide), `lib/models/user.ts`:
- Removed: `roles`, `rollNo`, `employeeId`, `departmentId`, `schoolId`, `programId`, `batchId`, `section`, and the indexes on them (`:36-37`, `:39-45`).
- Added: `platformRoles: [String]` (T9; default none; `superadmin` is the only value; set only by `scripts/create-superadmin.ts`, never by a screen; a list, so support or finance staff can be added, WSP-18); `phone: String` (M21: optional; digits with country code, for example `+919812345678`; asked at checkout).
- Changed in T7b: `email` is optional (LRN-07). A student who signs in with an ID has an account with none, `active` from the start, with no password. Every screen and file that shows an e-mail shows the ID in its place (`contactOf`, §10.5; a results sheet's column is "Email or ID", a PDF's line is "ID"); mail leaves such a person out (the mail job's `withEmail`), and a reset link for them is refused: they get a new PIN instead.
- Kept: `name`, `email` (unique on the platform), `status` (`invited` · `active` · `disabled`; `disabled` is set only by the superadmin and ends every membership's access), `passwordHash`, `sessionVersion`, `github`, `lastLoginAt`.
- Indexes: `{ email: 1 }` unique, partial on string from T7b, named `email_1_present` so the index script can drop the old `email_1`; `{ 'github.id': 1 }` unique partial; `{ platformRoles: 1 }`.

**`auditlogs`** (platform-wide, built in T4): gains `workspaceId` (the workspace the entry happened in, or null for the account's own events, such as a password set or a GitHub account linked) and, from T9, `entryId` (the audit row of the superadmin's entry, on every row written during that visit). `writeAudit` stamps the workspace in scope; the activity log reads only its workspace's entries. Indexes lead with `workspaceId` (`{ workspaceId, at }`, `{ workspaceId, entity, entityId, at }`, `{ workspaceId, entity, at }`, `{ workspaceId, actorId, at }`), plus `{ offeringId, at }`. Still append-only.

**`settings`** (plugin): `_id` becomes an ObjectId; `key` (the old `_id`, same enum) is a field; `{ workspaceId: 1, key: 1 }` unique. A workspace without a document for a key reads the code's defaults, as today.

**`otps`** (platform-wide): gains `purpose: 'guest' | 'signup'` (required), then `learner` (T7b), `email` (T8) and `device` (T9); `linkId` becomes `contextId`, what the code was asked for: the test link, the workspace, the account, or nothing for a sign-up; the unique index becomes `{ email: 1, purpose: 1, contextId: 1 }`. A `learner` row also keeps `shared` (the tick box of J9), and `sentAt` as a sign-up's does. For `signup` it also stores `passwordHash` (argon2id of the chosen password; the code's own hash is HMAC as today), so the password is never kept in clear while the code is pending, and `sentAt` (as built in T6): a code works 10 minutes from `sentAt` while the row lives an hour (`expiresAt`), so "Send a new code" needs nothing typed again.

### 5.5 The plugin and the 34 tenant-owned collections

`lib/models/tenant.ts` exports `tenantScoped(schema)`. It is applied, in its model file, to: assessment, attainment, attendance, audit-log, bank-item, batch, commit, course, curriculum-entry, department, end-sem-mark, engagement-daily, enrollment, grade-sheet, internal-mark, lesson, lesson-progress, live-session, membership, notification, offering, poll-answer, program, project, project-review, project-task, role, rubric-mark, school, setting, submission, sync-run, term, test-file, test-grant, test-link, test-stats (34 existing plus membership and role; `sync-run` stays for exams and GitHub once the courseware runs are gone). Platform-wide: user, workspace, otp, device.

What the plugin does is in 02 §7.5. Its rules here:

1. It adds `workspaceId: { type: ObjectId, required: true, immutable: true, index: false }` (indexes are written in each model, §5.6).
2. It reads the scope from `lib/tenancy.ts` (§8.1). With none, the operation throws `NoWorkspace` ("A query ran with no workspace in scope"), which `action()` and pages report as `INTERNAL` with an error id: a programming error, never a user's.
3. Inside `acrossWorkspaces` it adds nothing.
4. Writes: a new document gets the scope's workspace; a document whose `workspaceId` differs from the scope is refused on save; replacements and upserts get it through the filter.

### 5.6 Unique indexes, per workspace from now

| Model | Today | From M19 |
|---|---|---|
| attainment | `{ offeringId }` | unchanged (an offering id is unique on the platform) |
| attendance | `{ sessionId, studentId }` | unchanged |
| batch | `{ programId, startYear }` | unchanged |
| commit | `{ projectId, sha }` | unchanged |
| course | `{ code }` | `{ workspaceId, code }` |
| curriculum-entry | `{ programId, courseId }` | unchanged |
| department | `{ code }` | `{ workspaceId, code }` |
| end-sem-mark, internal-mark, enrollment | `{ offeringId, studentId }` | unchanged |
| engagement-daily | `{ offeringId, studentId, day }` | unchanged |
| grade-sheet | `{ termId, studentId }` | unchanged |
| lesson-progress | `{ lessonId, studentId }` | unchanged |
| live-session | `{ roomName }` | unchanged, **platform-wide**: LiveKit room names are global; a new name is `<workspaceId>-<sessionId>` |
| offering | `{ courseId, termId, batchId, section }` | unchanged |
| poll-answer | `{ pollId, userId }` | unchanged |
| program | `{ code }` | `{ workspaceId, code }` |
| project | `{ 'repo.owner', 'repo.name' }` partial | `{ workspaceId, 'repo.owner', 'repo.name' }` partial |
| rubric-mark | `{ offeringId, studentId, component }` | unchanged |
| school | `{ code }` | `{ workspaceId, code }` |
| submission | `{ assessmentId, studentId, attemptNo }` | unchanged |
| submission | `{ certificateCode }` partial | unchanged, **platform-wide** (looked up by `/v/[code]` before the workspace is known) |
| term | `{ code }` | `{ workspaceId, code }` |
| test-file | `{ assessmentId, kind, submissionId }` | unchanged |
| test-grant | `{ assessmentId, userId }` | unchanged |
| test-link | `{ token }` | unchanged, **platform-wide** (looked up by `/t/[token]`) |
| user | e-mail; roll number; employee id; GitHub id | e-mail (where there is one) and GitHub id platform-wide; roll number and employee id move to `memberships`, per workspace, with the sign-in ID |
| setting | `_id` (the key) | `{ workspaceId, key }` |
| membership, role | — | §5.2, §5.3 |

A unique index that does not start with `workspaceId` is correct only when a field in it is an id unique on the platform, or the index is in the platform-wide list `GLOBAL_UNIQUE` in `lib/models/tenant.ts` (live-session room name, submission certificate code, test-link token). A unit test enforces this (§15).

List indexes on workspace-wide lists gain `workspaceId` first: course `{ status, code }`, `{ coordinatorId, code }`, `{ reviewNeeded, code }` and its text index (`{ workspaceId: 1, code: 'text', title: 'text' }`); department, program, school and term lists; the audit log (§5.4). Indexes that lead with an offering, assessment, lesson, session or student id stay as they are.

## 6. Permissions and modules

### 6.1 `lib/schemas/modules.ts` (created here; extended in M20)

```ts
export const WORKSPACE_KINDS = ['individual', 'institute', 'university'] as const;
export const MODULE_KEYS = ['core', 'assessments', 'live', 'tests', 'store', 'batches', 'structure',
  'evaluation', 'outcomes', 'lab', 'proctoring', 'projects', 'engagement', 'ai', 'site'] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];
export const MODULE_NAMES: Record<ModuleKey, { name: string; line: string }>; // 01 §6.3 columns 2 and 3
export const KIND_MODULES: Record<WorkspaceKind, readonly ModuleKey[]>;     // 01 §6.3 "on" and "always"
```

(01 §6.3 also lists `courses`, which M20 splits from `core`.) Starting sets: Individual `core, assessments, live, tests, store`; Institute `core, assessments, live, tests, store, batches`; University `core, assessments, live, tests, batches, structure`. "On request" modules start off.

### 6.2 `lib/schemas/permissions.ts`

```ts
export const PERMISSIONS = {
  'workspace.settings': { module: 'core', label: "Change the workspace's name, logo and settings" },
  // … every key of 01 §7.2, in its order, with its module and its words on screen
  // T8 adds `members.contact`, `notices.send`, `courses.build` (core until M20), `tests.manage`, `bank.manage`, `store.refund`
} as const satisfies Record<string, { module: ModuleKey; label: string }>;
export type Permission = keyof typeof PERMISSIONS;
export const PRESETS: Record<PresetKey, {
  name: string; line: string; kinds: readonly WorkspaceKind[];
  permissions: readonly Permission[] | 'all' | 'all-but-payouts';
  scope?: 'school' | 'department';
}>; // 01 §7.3
```

A viewer's permissions = the union over their roles (a preset's from `PRESETS`, a custom role's from its document), keeping only permissions whose module is on in the workspace (`core` always is). A candidate has none.

### 6.3 Gates

`action()` and `requireViewer()` take `can`, which is required:

| `can` | Passes when |
|---|---|
| a `Permission` | the viewer holds it (anywhere in their scope) |
| `'member'` | the viewer has an active membership in the active workspace (candidates included; the record check inside decides) |
| `'account'` | anyone signed in, with or without a workspace (profile, creating a workspace, switching) |

The superadmin console uses `platformAction(input, run)` and `requirePlatform()`, which pass only for a viewer whose `platformRoles` has `superadmin`, and run nothing in a workspace scope.

**On a workspace's address** (T7b) the same gates answer: a viewer there holds no permission, so every permission gate refuses them, and `'member'` leaves it to the record check, which knows them only as a learner (§6.5).

**Giving and taking** (T8, WSP-14): `members.manage`, `members.reset` and `roles.manage` open the screens; whether this person may do it to that person, or with that role, is `covers` (§10.2). Refused: FORBIDDEN, "Only someone with the same permissions can do this."

### 6.4 How today's checks map

| Today | From M19 |
|---|---|
| `['admin']` on users | `members.manage` (add, change, remove), `members.view` (lists) |
| `['admin', 'support']` (send reset link, user list) | `members.reset`, `members.view` |
| `['admin']` on settings | `workspace.settings` |
| `['admin']` on departments, programmes, terms, schools, batches | `structure.manage` |
| `['admin']`, `['admin', 'hod']` on offerings (create, staff, enrol) | `courses.manage`, within scope |
| `['admin']` on exams, locks, grade sheets | `evaluation.manage` |
| `['admin']` on the audit log | `audit.view` |
| `['admin']` on integrations (queues) | superadmin only, at `/platform/health` (T9); until then `workspace.settings`, showing and retrying only the workspace's own jobs |
| `['admin']` on imports | removed (T2) |
| `TEACH`, `EDITORS`, `['faculty']`, `['admin', 'faculty']` inside a course | `'member'` plus the record check: `teach`, `assist` or `oversee` (§6.5) |
| `STAFF` on tests and the question bank | `tests.create` (create, share); `'member'` plus the record check to edit one's own |
| Catalogue course editing (`canEditCourse`) | record check: the course's coordinator or a teacher of one of its runs; or `courses.manage` |
| Creating a catalogue course (`saveCourse`) | `courses.create` |
| `STAFF_ROLES` on meetings (`lib/data/meetings.ts:34`) | `meetings.host` |
| `['dean', 'hod', 'admin']` on reports | `reports.view`, within scope |
| `['student']` on results and learner pages | `'member'`; records filtered by the viewer's own id |
| `['candidate']`, `TAKERS` (attempt flow) | `'member'` plus the test grant or enrolment check |
| `lib/data/courses.ts:31` `STAFF` (course lists) | `courses.view` or teaching the run |
| `viewer.roles.includes('admin')` → `oversee` (`access.ts:107`) | `can('courses.view')` or `can('courses.manage')` within scope |
| `overseenDepartments` (`access.ts:22-32`) | `scopeFilter(viewer, 'courses.view')`: `{}` unscoped, otherwise the scope's departments and the departments of its schools |
| Home cards by role (`home/page.tsx:516-536`) | by what the viewer does: teaches a run, is enrolled, `reports.view`, any `members.*` or `workspace.settings` |
| Menu items by role (`app-nav.tsx:40-87`) | by permission (§7.9) |

### 6.5 Record access

`offeringAccess(viewer, offeringId)` answers `teach` · `manage` · `assist` · `oversee` · `learn` (as built in T5, M19-A9): `manage` is `courses.manage` and `oversee` is `courses.view`, each with the run's department, that department's school or the run's batch inside the viewer's scope. `manage` may do what the run's teacher may (`leads`); `oversee` reads. A head of department therefore changes their department's runs, marks included, as an admin does everywhere. Everything else in `lib/auth/access.ts` changes only where it read `viewer.roles`.

**A learner's session** (T7b, LRN-03). On an address, and for the student app, `viewer.staffId` is an id that belongs to nobody (24 zeros); on the main site it is the viewer's own. Every place that looks for a person among `facultyIds`, `assistantIds`, `ownerIds`, `hostIds`, `coordinatorId` or a question's `ownerId` uses `staffId`. So at the address `offeringAccess` can only answer `learn`, `assessmentAccess` only `take`, `roomAccess` only `participant`, and `canEditCourse` and `bankAccess` refuse, for the Owner as for a student. `lib/auth/access.test.ts` fails when a file compares one of those fields with `viewer.id`.

### 6.6 Presets by kind (01 §7.3)

| Preset | Individual | Institute | University | Scope |
|---|---|---|---|---|
| Owner, Admin, Teacher, Assistant, Student | yes | yes | yes | — |
| Support | — | yes | yes | — |
| Content editor, Front desk (T8) | — | yes | yes | — |
| Accounts (T8) | — | yes | — | — |
| Dean | — | — | yes | schools |
| Head of department | — | — | yes | departments |

## 7. Screens

Every screen follows `04-UX.md`. "Live" and "pre-loadable" are the stages of 02 §6.2.

### 7.1 `/signup` — `(auth)`, signed out

- Three steps on one page (account, code, workspace name), each a short form: signing up is a UX-01 exception. Controls: text box with name autofill; e-mail box (UX-15); password box with Show and new-password autofill; code box with the number keypad and one-time-code autofill; text box for the workspace name.
- Words in J1. One main button per step (UX-25).
- `?next=` (a same-site path, `NextPath`) is kept through all steps; with it, step 3 is skipped and the person returns to `next` after step 2.
- A signed-in account with no workspace and no `next` is sent to step 3.
- One boundary per page, as for `(auth)` (02 §6.1). Nothing cached.

### 7.2 `(auth)/switch` — route handler

`GET /switch?w=<slug>&next=<path>`: checks the account's membership (or the superadmin's entry), sets `ws`, updates `lastUsedAt`, and redirects (303) to `next` (a same-site path checked by `NextPath`, `lib/schemas/auth.ts:11`). Not a member: redirect to `/not-a-member?w=<slug>`, a page that says J6's words. Signed out: to `/login?next=…`. Built in the T6 fixes: a new workspace is entered through it as a page load, because an action's own redirect renders its target in the action's request, with the viewer read before the change.

### 7.3 `/people` — `(app)`, `members.view`

- Page with two tabs, **People** and **Roles** (UX-10: the two large parts of one place).
- **People** tab: list, a page at a time (04-UX §4; UX-22), columns name, e-mail, roles, status label (UX-16, UX-23). Search box and a **Role** dropdown (UX-15). Main button **Add people** (`members.manage`); secondary **Import from a file**.
- A row opens the person in a side panel (UX-12) with its own address `/people?member=<id>` (UX-14): read-only values (UX-01) and the actions of J5. **Edit roles** and **Edit details** open modals (UX-04).
- **Add people** modal: e-mail text area (one per line), role radio buttons (dropdown above six roles); 2 fields (UX-05). T8 adds, for the Student role, the radio buttons **How will they sign in?**; the second choice shows the names text area in place of the e-mails (J2 step 5). The roles listed are those the person may give (§10.2).
- **The line under the title** (T8): the students' address with **Copy**, and **Who can join** with **Edit**, a small modal with two radio buttons (`workspace.settings`).
- **The sheet** (T8, `(app)/people/sheet`): opened by the action that made the PINs, which sends them in its answer; nothing of it is kept, and reloading the page says "These PINs were shown once. Give a new PIN to anyone who needs one." Two columns of five slips on an A4 page, black on white, **Print** at the top right (`components/print-button`). The one exception to UX-14: an address that could be opened again would have to store the PINs.
- **Import from a file** modal: drop area (UX-15); errors per row inside the modal (UX-19).
- **Edit roles** modal: checkboxes of roles; scope pickers (search with checkboxes, UX-15) only when the kind has scoped presets and the owning module is on.
- **Edit details** modal: roll number, employee id, department, programme, batch, section — only fields whose module is on; in M19, with `structure` on, all six (UX-05).
- Region: **live** (membership status and roles are access facts, D1).
- As built (T8): the reads are in `lib/data/people.ts` and `lib/data/roles.ts`; `lib/data/members.ts` keeps only what the worker shares, as it may not import the session. `member` in the address is the account's id. The panel also lists the first ten courses the person takes, as the old screen did ("See people and their enrolments", 01 §7.2). Dean and Head of department are not offered in **Add people** nor taken from a file: they need their school or department, which **Edit roles** asks. `card` and `label` left `components/ui/` (03 §6.3).
- Empty: "Only you are here. Add the people who teach or learn with you." with **Add people** (UX-28).
- Errors: an e-mail line that is not an address — "Line 3: 'ravi@' is not an e-mail address."; over 50 lines — "Add up to 50 at a time, or import a file."

### 7.4 `/people/roles` — `(app)`, `members.view` to see, `roles.manage` to change

- The **Roles** tab: list of roles (name, who it is for, people), presets first.
- A row opens the role in a side panel: permissions grouped by module, read-only; **Edit** and **Delete** for custom roles (`roles.manage`).
- **New role** and **Edit role**: one large modal in two steps (UX-05): step 1 radio buttons **Start from**, text boxes **Name** and **Who it is for**; step 2 checkboxes grouped by module, only modules that are on.
- Region: pre-loadable (roles change only through actions; no record).

### 7.5 `/learning` — `(app)`, `'account'`

- As built in T7: cards of the viewer's courses across workspaces, a page at a time, newest activity first. After sign-in, a person whose every membership is Student lands here.
- **From T7b:** one card for each school: its building, its name and its courses (the first three, then "and 4 more"), the one used last first, at most 100. Heading **Choose your school** for someone who is only a student, **My learning** for anyone else. A card is a plain link to the school's address through the hop (§8.10). Someone who is only a student, at one school, is sent on without seeing it.
- Region: **live**. Menu: **My learning** appears for anyone who studies anywhere.

### 7.6 `/notifications` and the bell — `(app)`

M19 changes only what they read: the viewer's notifications from every workspace, each link carrying `?w=` so it opens in its workspace. The bell's panel and the page's new shape are M20 (UX-13). Region stays as today.

### 7.7 `(platform)/platform` — superadmin only

- Own layout without the workspace menu; our name with **Platform**, and **Overview**, **Workspaces** and **Health** in the top bar.
- **Overview** (`/platform`): J8 step 1, from counts that stay cheap at any size (accounts by the range of their ids, learning from the daily summary `PlatformDay`).
- **Workspaces** (`/platform/workspaces`): list, a page at a time (04-UX §4); search; **Kind** and **Status** dropdowns; columns name, kind, people, the last 12 weeks, learned today, status label, created (UX-23). Main button **New workspace** (modal: text box, radio cards, e-mail box; 3 fields).
- A row opens the window of J8 step 3, address `/platform/workspaces?workspace=<id>`; its changes open inside it at `&do=kind|modules|enter|suspend|restore|transfer` (radio cards, checkboxes, text areas; **Suspend workspace** is red, UX-27). Entering loads the workspace's home as a page of its own.
- **Health** (`/platform/health`): today's `app/(app)/admin/integrations` content (queues and failed jobs) moved here; **Retry** per failed job.
- Regions: **live** (status and counts are access and operational facts).

### 7.8 Inside a workspace as superadmin

A banner at the top of every `(app)` page (02 §8.4; 04-UX §2): words in J8; **Leave**. Shown from the viewer's entry, so it is part of the shell (§19 Q1).

### 7.9 The menu (`components/app-nav.tsx`)

Items keep their look; who sees them changes:

| Item | Shown when |
|---|---|
| Dashboard, My courses, Meetings | a member |
| My learning | enrolled in any workspace |
| Course catalogue | `courses.create` or `courses.manage` |
| Tests | `tests.create`, or the viewer has a test to take |
| Results | enrolled in this workspace |
| Reports | `reports.view` |
| Departments, Programmes, Terms, Structure overview | `structure.manage` |
| Offerings | `courses.manage` |
| Exams | `evaluation.manage` |
| Activity log (was Audit log) | `audit.view` |
| People (was Users) | `members.view` |
| Settings | `workspace.settings` |
| Imports, Integrations | removed |

The workspace switcher sits at the top of the menu (J6); the shell changes only there and in the banner (§19 Q1). From T7b the switcher's open panel also shows the address the workspace's students use, with **Copy** (§19 Q11).

### 7.10 `/login` on a workspace's address — `(auth)/sign-in`, signed out (T7b)

- `proxy.ts` shows `(auth)/sign-in` for `/login` on an address, so the main site's page stays static. Opened on the main site, `/sign-in` goes to `/login`.
- The split screen of signing in (`components/auth-screen.tsx`) with the workspace's kind of building and its name on the board; its name and building in place of our mark; "Powered by Aaksharkul" at the foot. On a phone the picture is the strip above the form (as `/login`).
- One thing at a time (UX-37): the e-mail (e-mail box, autofill) with the tick box for a shared computer; then the code (one box, number keypad, one-time-code autofill), where the name is asked too when the person is new; or the ID (text box, capitals) and the PIN (number keypad). Words in J9 and J10. One main button per step (UX-25).
- The steps are addresses, so Back works and a reload keeps the place: `/login`, `/login?otp=<id>`, `/login?id`. `next` (a `NextPath`) rides along.
- One boundary for the page (02 §6.1), live: it reads the workspace and the code that waits. Its tab title is "Sign in".

### 7.11 The student's area — `(app)` on an address (T7b)

- The same routes, pages and DAL functions as the main site; the host decides the viewer (§8.2), and the viewer decides what shows.
- **Shell:** `components/lockup.tsx` fills the top of the menu: our mark and name on the main site, the workspace's building and name on an address. It is used by the `(app)` and `(auth)` layouts, each inside a boundary of its own, because a static shell is one for every host (02 §6.1). The switcher's panel is not there. At the foot of the menu, "Powered by Aaksharkul" in muted text.
- **Menu** (UX-36): Home · My courses · Tests · Meetings · Results, by the rules of §7.9 for a learner. From M20 also by module.
- **Tab titles** inside the app and on the sign-in pages carry no product name ("My courses", not "My courses · Aaksharkul"), on both hosts. The tab's icon on an address is the workspace's building: `proxy.ts` sends the icon's path to `GET /api/address/icon`, which answers with the picture for its kind.
- **Home** is `StudentHome`; the line for someone who teaches there (J11) is above it.
- **Profile** on an address: the name, the e-mail or the ID, GitHub when projects are on, **Sign out everywhere**; no password.
- `robots: noindex` on the sign-in page. Nothing else on an address is open to a stranger until M21.

### 7.12 `(auth)/not-a-member` and an address nobody has (T7b)

- On an address, `/not-a-member` says J11's words for someone signed in without access, by what their membership says: suspended, or none. Button **Use another e-mail** (signs out).
- An unknown address or a suspended workspace: J14's words, on every path, from the `(app)` and `(auth)` layouts; nothing of the workspace is shown.

As built (T7b step 5): J14 is the address's sign-in page itself, which every path at an address ends on while nobody is signed in there (an address nobody has has no session, so the proxy and the pages send everything to `/login`, shown by `(auth)/sign-in`); a host that is neither the main site nor an address is shown the same page by the proxy, whatever its path. The layouts stay static. The sign-in page sends someone whose session here still holds but who was paused or taken out to `/not-a-member`, which reads that session (`lostAccess`). The code step keeps the code typed while it asks for the name (`ActionForm`'s `keepValues`). `/learning` lists `listMySchools` in place of the courses of T7; at an address the proxy sends it to `/home`.

## 8. Server

### 8.1 `lib/tenancy.ts` (T4)

```ts
type Scope = { workspaceId: string; userId?: string; entryId?: string } | { across: true };
export function withWorkspace<T>(workspaceId: string, fn: () => Promise<T>, extra?: { userId?: string; entryId?: string }): Promise<T>;
export function acrossWorkspaces<T>(fn: () => Promise<T>): Promise<T>;
export function onRequestScope(resolve: () => Promise<{ workspaceId: string; userId: string; entryId?: string } | null>): void;
export async function currentScope(): Promise<{ workspaceId: string; userId?: string; entryId?: string } | 'across'>;
export class NoWorkspace extends Error {}
```

- `withWorkspace` checks the id is 24 hex characters and runs `fn` in an `AsyncLocalStorage` store.
- `currentScope()` returns the store; else, inside a request, the registered resolver's answer; else throws `NoWorkspace`.
- `lib/auth/session.ts` registers the resolver once, at load: it returns the viewer's active workspace. Inside a `'use cache'` function the resolver cannot read the request and throws: a cached read must pass its workspace and use `withWorkspace` (02 §6.3).
- The viewer read itself runs its membership and role queries inside `withWorkspace(ws)` and its own-membership lookups inside `acrossWorkspaces`, so it never calls the resolver.

### 8.2 Session and viewer (T5)

- `SessionData = { uid: string; sv: number; ws?: string; entry?: { id: string; ws: string; at: number }; h?: string; at?: number; shared?: true }`. The last three are an address's (T7b): the host it was made for, when it was made or last renewed, and the tick box of J9.
- `readViewer()` (still `'use cache: private'`, 02 §6.2): one round of parallel reads — the account; the workspace `ws` (or, when absent, the account's most recently used membership's workspace); the membership in it; all roles of that workspace (at most 28 documents). Then:
  - account missing, not active, or `sv` differs → `null`;
  - workspace suspended → viewer with `workspace: null` and `suspended: { name }` (the page says "This workspace is suspended. Contact the platform's support." and offers the switcher);
  - superadmin with an `entry` for this `ws` younger than one hour → viewer with every permission and `entryId`;
  - no active membership, or its last day has passed → viewer with `workspace: null`.
- **From T7b**, by the host (§8.8):
  - **the main site:** a session with `h` is refused. The workspace is the one `ws` names if the person is more than a student there; otherwise the one they used last among those (`workspacesOf`, `listed`); otherwise none, and a page that needs one sends them to `/learning` when they study anywhere;
  - **an address:** a session whose `h` is not this host is refused, and so is one older than its lifetime: 30 days from `at`, or 3 hours when `shared`. The workspace is the address's, whatever `ws` says; the membership must be active in it. The viewer has no permissions and `learner: true`. `entry` is ignored: the superadmin works on the main site;
  - **the student app's token** gives the same viewer as an address.
- `Viewer = { id, name, email: string | null, learner: boolean, staffId: string, platformRoles, workspace: { id, slug, name, kind, modules } | null, membership: { id, candidate, scope, roleNames, presets, loginId } | null, permissions: ReadonlySet<Permission>, entryId?: string, suspended?: { name } }`. `staffId` is §6.5's.
- `can(viewer, permission, where?: { schoolId?, departmentId?, batchId? })` and `scopeFilter(viewer, permission)` in `lib/auth/access.ts`.
- `requireViewer({ can })`: no viewer → `/login`; `can` not met → `/home`; `'member'` without a workspace → `/signup?step=workspace` (or `/learning` if enrolled elsewhere).
- Sign-in (`passwordSignIn`) sets `ws` to the workspace used last, from T7b among those where the person is more than a student.
- Changing one's name (profile) updates `name` on every own membership through a DAL function in the `acrossWorkspaces` allow-list.
- **Mobile token** (`lib/mobile/session.ts:21-25`): `{ purpose: 'mobile', uid, sv, ws, jti, exp }`; `readMobileToken` builds the same viewer with that `ws`.

### 8.3 `action()` (T5)

`action({ input, can }, run)`:

1. read the viewer; none → `UNAUTHENTICATED`;
2. if the input is `FormData` with a `$ws` field that differs from `viewer.workspace.id` → `CONFLICT`, "This page belongs to another workspace. Reload it to continue." (`ActionForm` adds `$ws` from `document.documentElement.dataset.ws`, which the menu sets when it renders);
3. check `can` → `FORBIDDEN`;
4. expire `cacheTags.screens(viewer.id)` (unchanged);
5. parse; run inside `withWorkspace(viewer.workspace.id, run, { userId, entryId })`; an `'account'` action runs without a scope;
6. (T7b) on an address, renew the session when its `at` is more than a day old, or more than ten minutes old on a shared computer. Not on every action: a cookie set by an action makes Next draw the page again, and answers are saved every few seconds in a test.

`writeAudit()` stamps `entryId` from the scope. A superadmin's own console actions write to the affected workspace's log through `withWorkspace(that id)`.

### 8.4 New DAL functions

| Function | File | Access | Notes |
|---|---|---|---|
| `listMembers({ q, roleId, page })` | `lib/data/members.ts` | `members.view` | a page at a time (04-UX §4); text search or `{ _id: -1 }` |
| `getMember(memberId)` | same | `members.view` | the side panel |
| `listRoles()`, `getRole(roleId)` | `lib/data/roles.ts` | `members.view` | with people per role (one `$group` over `roleIds`) |
| `listMyWorkspaces()` | `lib/data/workspaces.ts` | `'account'` | across workspaces, own memberships, not student-only (01 §7.6); 20 most recent |
| `listMyLearning({ page })` | `lib/data/learning.ts` | `'account'` | across workspaces, own enrolments with their workspace's name and slug; progress live |
| `listMyNotifications(…)` | `lib/data/notifications.ts` (changed) | `'account'` | across workspaces, own notifications |
| `listWorkspaces({ q, kind, status, page })`, `getWorkspace(id)` | `lib/data/platform.ts` | superadmin | counts of members and courses for the page's rows by one `$group` each |
| `queueHealth()` | `lib/data/platform.ts` (moved from `lib/data/integrations.ts`) | superadmin | |
| `listMySchools()` (T7b, replaces `listMyLearning`) | `lib/data/learning.ts` | `'account'` | across workspaces: those where the viewer studies, each with its slug, name, kind, courses (three titles and the count); at most 100, the one used last first |
| `getSignIn(otpId?)` (T7b) | `lib/data/learner-sign-in.ts` | public, on an address | the workspace's name and kind, and the code that waits (its e-mail half hidden, whether the name was asked for) |
| `whatTheyHold(memberId)` (T8) | `lib/data/handover.ts` | `members.manage` | counts of the runs they teach or assist in, courses they coordinate, tests, questions, meetings to come (WSP-15). Beside it `addBeside`, `putInPlace` and `takeOut`, which the two actions run in their transaction |

### 8.5 Actions

All inputs are Zod schemas in `lib/schemas/workspace.ts`. Each writes the audit entry named.

| Action | File | `can` | Input | Does | Audit |
|---|---|---|---|---|---|
| `startSignup` | `app/(auth)/signup/actions.ts` (public) | — | `{ name, email, password }` | limits (§11); hashes the password; stores an `otps` row `signup`; queues the code e-mail (or "you already have an account") | — |
| `confirmSignup` | same (public) | — | `{ otpId, code }` | checks the code (5 tries); creates or finishes the account; signs in | — |
| `createWorkspace` | same, and the switcher's modal | `'account'` | `{ name }` | limit 5 a day per account; slug; the workspace, its presets, the Owner membership, in one transaction; sets `ws` | `workspace.create` |
| `addMembers` | `app/(app)/people/actions.ts` | `members.manage` | `{ emails: string (≤ 50 lines), roleId }` | finds or creates accounts (`invited`), memberships; queues e-mails | `member.add` per person |
| `importMembers` | same | `members.manage` | `{ file }` (≤ 5,000 rows; Individual ≤ 500, §11) | all or nothing, row errors (`csvRejected`); `bulkWrite` in a transaction; e-mails by `fanout` | `member.import` with the count |
| `changeMemberRoles` | same | `members.manage` | `{ memberId, roleIds, scope, lastDay? }` | Owner role only via transfer; at least one role; scope only for scoped presets; a last day is today or later, or the one already there (WSP-16) | `member.roles` before/after |
| `changeMemberDetails` | same | `members.manage` | `{ memberId, rollNo?, employeeId?, departmentId?, programId?, batchId?, section? }` | unique per workspace | `member.details` |
| `setMemberStatus` | same | `members.manage` | `{ memberId, status, heirId? }` | not the Owner; with something to hand over, `heirId` is required and is added beside them (WSP-15) | `member.status` |
| `removeMember` | same | `members.manage` | `{ memberId, heirId? }` | not the Owner; deletes the membership; enrolments become `dropped`; records stay; with something to hand over, `heirId` takes their place in runs, courses, tests, questions and meetings to come, and as guide of the projects in the runs they taught, in the same transaction; the meetings to come they were invited to no longer name them | `member.remove`, with what was handed to whom |
| `sendMemberReset` | same | `members.reset` | `{ memberId }` | `queueResetLink`; limit 3 an hour per person | — |
| `transferOwnership` | same | Owner only | `{ memberId, password }` | password checked; swaps Owner and Admin; `ownerId` | `workspace.owner` |
| `saveRole` | `app/(app)/people/roles/actions.ts` | `roles.manage` | `{ roleId?, basedOn, name, description, permissions }` | ≤ 20 custom; permissions of modules that are on | `role.save` |
| `deleteRole` | same | `roles.manage` | `{ roleId }` | refused while held | `role.delete` |
| `switchWorkspace` | `(auth)/switch/route.ts` | signed in | `?w=&next=` | §7.2; from T7b a workspace where they are only a student goes on to its address | — |
| `sendLearnerCode`, `resendLearnerCode` (T7b) | `app/(auth)/sign-in/actions.ts` (public, an address) | — | `{ email, shared?, next? }`; `{ otpId, next? }` | §8.9; always goes on to the code step | — |
| `confirmLearnerCode` (T7b) | same | — | `{ otpId, code, name?, next? }` | §8.9 | `member.add` when someone joins by themselves |
| `pinSignIn` (T7b) | same | — | `{ loginId, pin, shared?, next? }` | §8.9 | — |
| `setJoining` (T8) | `app/(app)/people/actions.ts` | `workspace.settings` | `{ joining }` | who may join | `workspace.joining` |
| `makeIds` (T8) | same | `members.manage` | `{ names: string (≤ 200 lines) }` | a name, or an ID of their own, a comma or a tab, and the name; a line whose first part has no digit is refused, so "Kumar, Ravi" never becomes an ID; an account, a membership with the Student role, an ID and a PIN for each, in one transaction; answers with the sheet | `member.ids` with the count |
| `giveNewPin` (T8) | same | `members.reset` | `{ memberId }` | students only; a new PIN (an ID too, without one); raises `sessionVersion` when it replaces a PIN; clears that ID's counters; answers with the sheet | `member.pin` |
| `startMove` (T8) | same | `members.manage` | `{ memberId, email, keep? }` | students only; a sealed link to the new address, 7 days; only the last one sent works; 5 an hour; without `keep` it is refused when the e-mail's account has results here | `member.move_asked` |
| `confirmMove` (T8) | `app/(auth)/move/actions.ts` (public, an address) | — | `{ token }` | §8.11 | `member.moved` with the counts |
| `askEmailChange`, `confirmEmailChange` (T8) | `app/(app)/profile/actions.ts` | `'account'` | `{ email, password? }`; `{ otpId, code, oldCode? }` | J16; writes the account and its memberships' copies; raises `sessionVersion` | `user.email_changed` |
| `platformCreateWorkspace` | `app/(platform)/platform/actions.ts` | superadmin | `{ name, kind, ownerEmail }` | as `createWorkspace` plus the owner's invitation | `workspace.create` |
| `platformSetKind` | same | superadmin | `{ workspaceId, kind }` | modules to the kind's set; adds missing presets | `workspace.kind` |
| `platformSetModules` | same | superadmin | `{ workspaceId, modules }` | `core` stays | `workspace.modules` |
| `platformSuspend`, `platformRestore` | same | superadmin | `{ workspaceId, reason }` / `{ workspaceId }` | status; expires the public tags (M21) | `workspace.suspend` / `workspace.restore` |
| `platformEnter`, `platformLeave` | same | superadmin | `{ workspaceId, reason }` / — | writes the entry row; session `entry`; redirect `/home` · clears it; redirect `/platform` | `workspace.enter` / `workspace.leave` |
| `platformRetryJob` | same | superadmin | `{ queue, jobId }` | moved from the integrations page | — |
| `platformAskTransfer`, `platformCancelTransfer`, `platformCompleteTransfer` (T9) | same | superadmin | `{ workspaceId, email, reason }`; `{ workspaceId }` | J8; completing is refused before `readyAt` and does what `transferOwnership` does | `workspace.transfer_asked`, `…_cancelled`, `workspace.owner` |
| `keepWorkspace` (T9) | `app/(auth)/keep/actions.ts` (public) | — | `{ token }` | the owner's link in the e-mail: cancels the transfer, tells the superadmin | `workspace.transfer_cancelled` |
| `confirmDevice` (T9) | `app/(auth)/actions.ts` (public) | — | `{ otpId, code, next? }` | §8.12 | — |

Errors: `VALIDATION` with field errors; `CONFLICT` "That workspace address is taken." (never shown for generated slugs: a suffix is added), "Ravi is already a member."; `FORBIDDEN`; `RATE_LIMITED` "Too many tries. Wait a few minutes."; `NOT_FOUND`.

Cache tags expired: the actor's `screens` tag always (02 §6.2); none server-side except `settings:<ws>:*` and the M21 public tags on suspension. Membership, role and workspace reads are never cached (02 §6.3).

### 8.6 Mobile routes (T7)

- `POST /api/mobile/v1/auth/sign-in`: the token's `ws` is the most recently used membership where the person learns.
- `GET /api/mobile/v1/me`: adds `workspace: { slug, name }` and `workspaces: [{ slug, name }]` (where they learn).
- `POST /api/mobile/v1/me/workspace` `{ slug }`: checks the membership, revokes the old `jti`, answers a new token for that workspace.
- **T7b:** `POST …/auth/code` `{ school, email }` → `{ otpId }`, `POST …/auth/confirm` `{ school, otpId, code, name? }` and `POST …/auth/pin` `{ school, loginId, pin }` run the functions of §8.9 and answer with a token (or `needsName: true`). `school` is the workspace's slug. `POST …/auth/sign-in` with a password stays for students who have one. The token's lifetime stays 12 hours until the app's maintainer asks for more (§19 Q4). The account (`me` and every sign-in's `user`) has `email: string | null` and gains `loginId: string | null`: the app's contract changes with it, and its maintainer is told.
- Notifications and the unread count are those of the token's workspace; a test link of another workspace is `404`, as the app could not open its test.

### 8.7 Jobs (T4)

- `lib/queue.ts` stamps `workspaceId` on every job added inside a workspace (its queues are a `Queue` subclass whose `add` and `addBulk` read the scope); the payload schemas in `lib/schemas/jobs.ts` stay as they are. A job added outside one (a sign-in code's e-mail, a scheduler's run) carries none.
- Each worker runs a job in the workspace it carries (`inJobWorkspace`, `lib/tenancy.ts`).
- Job ids stay built from record ids, which are unique on the platform, joined with `-` (BullMQ refuses `:` in a custom id: `node_modules/bullmq/dist/cjs/classes/job.js:912`).
- A scheduler's run carries no workspace: it reads the platform-wide `workspaces` (no escape needed) and adds one job per active workspace, `<name>-<workspaceId>-<timestamp>` (`forEachWorkspace`); the existing per-run work happens inside that job.
- Platform jobs, such as M21's weekly payout batch, run with no workspace from files allow-listed in 02 §7.4.
- **Codes first** (T7b, LRN-08): `mailQueue`'s default options get `priority: 10`; the jobs that carry a code or a password link are added with `priority: 0`, which BullMQ runs first.

### 8.8 Hosts (T7b)

- `lib/domain/hosts.ts`, pure: `normalizeHost`, `classifyHost`, `addressUrl` (§10.4).
- `lib/env.ts`: `SITE_DOMAIN`, optional; without it the hostname of `APP_URL`. Locally that is `localhost`, so `http://asha.localhost:3000` works in every browser with nothing to set up (`*.localhost` is the computer itself, and Next's dev server already allows "localhost, its subdomains": `allowedDevOrigins.md`).
- `lib/auth/host.ts`, once per request: `requestHost()`, the first `x-forwarded-host`, else `host`: the order Next's own check of a Server Action's origin uses; `hostSchool()`, the active workspace of the address by its slug, live, with its name, kind and `joining` (`schoolOf(slug)` for the app's routes, which name it in the body). One indexed read, in place of the read by id.
- `lib/auth/address.ts`, which the worker may also use: `workspaceUrl(slug, path)`.
- **The main site is for people who work there** (as built in T7b): a membership where someone only studies or only takes tests is never their workspace on the main site, whatever `ws` says; the next one where they do more is, or none. With none, a page that needs a workspace sends someone who is a member somewhere to `/learning`, anyone else to sign-up's last step. The student app's token keeps its workspace.
- `proxy.ts`, still with no database:

  | Host | Request | Answer |
  |---|---|---|
  | neither the main site nor a name directly under `SITE_DOMAIN` | any | J14's page |
  | an address | `/` | `/home` |
  | | `/login` | shows `(auth)/sign-in` |
  | | `/signup`, `/forgot-password`, `/reset-password`, `/switch`, `/platform/**` | the same path on the main site |
  | | `/learning` | `/home` |
  | | the tab's icon | `GET /api/address/icon` |
  | | `?w=` | dropped |
  | | an app page without the cookie | `/login?next=…` here |
  | the main site | `/sign-in`, `/hop`, `/hop/finish` | `/login` |
  | | everything else | as today |

- **Links** (`workspaceUrl` in place of `APP_URL`): a test's link (`lib/data/test-links.ts`), the invitation of a student, the course plan, a meeting's link for anyone who does not host it, and files in those e-mails. `passwordLink`, links for staff and the certificate check `/v/<code>` stay on the main site: a check printed on paper must outlive an address that changes.
- `scripts/s3-setup.ts`: the bucket also allows `https://*.<SITE_DOMAIN>`, so students can send their files. T7b checks on Cloudflare's page that R2 accepts a wildcard there; if not, it lists `*`, which is safe because a presigned link is itself the permission.

### 8.9 A student signs in (T7b)

`lib/auth/learner-sign-in.ts`, used by the page's actions and the app's routes; each function takes the workspace.

- **`sendCode(workspace, email, shared)`:** limits (§11); a `learner` row in `otps` with `contextId` the workspace, a new code's HMAC, `sentAt` and one hour to live; the e-mail, from the workspace's name. It answers the row's id for every address, known or not, disabled or not.
  - An hourly limit counts only codes to people the workspace does not know (S13). Past it no code leaves, and the code step, for everyone while it lasts, adds "Many people are asking for codes right now. If yours has not come in five minutes, send a new one." So the page is never false and never says who is known.
- **`confirmCode(workspace, otpId, code, name?)`:** as a sign-up's: five tries, ten minutes from `sentAt`. Then, in order:
  1. the account is `disabled` → "This account has been turned off.";
  2. a membership that is suspended or past its last day → J11's words;
  3. no membership and `joining` is `added` → "You have not been added to … yet.", in place of the name (J9);
  4. no account, or one whose owner never gave a name (`invited`), and no `name` → the form asks for it; the try is given back and the code still counts, so the name arrives together with the code and nothing is remembered between the two;
  5. the row is deleted, so the code works once; the account is made, or an `invited` one becomes `active` with the name typed, without a password; with no membership and `joining` `anyone`, a membership with the Student role, `addedBy` the person themselves; the session is made.

  A refusal in steps 1 to 3 deletes the row too, and makes nothing.
- **`checkPin(workspace, loginId, pin)`:** one read by `{ workspaceId, loginId }`, then argon2. An ID that does not exist is checked against a fixed hash, so it takes as long. The same answer for both.
- **The session** is `signIn` with the host, `shared` and `at`. `lastUsedAt` and `lastLoginAt` are set.
- **IDs** (`lib/data/student-ids.ts`): `giveIds(people)` takes `lastStudentNo` forward by as many as have no ID of their own (typed, or one they already have), passing over numbers already used by a typed ID, draws the PINs with `randomInt`, hashes them, and answers them once. An ID already taken is refused by name; one that cannot be an ID (§10.5) is refused too. `makeStudents` (T8) does the same for people who are not here yet, and makes their accounts and memberships in one transaction, after the PINs are hashed.
- **Signing out** ends this address's session and shows `/login` there. **Sign out everywhere** raises `sessionVersion`: every address, the main site and the app.
- **Handing in on a shared computer:** `submitAttempt` signs the browser out and answers `{ next: '/login?handed=<time>' }`, opened as a page load.

### 8.10 The hop (T7b, LRN-06)

1. `GET /hop?next=<path>` on an address sets the cookie `lms_hop` (`__Host-` on https; 16 random bytes; 10 minutes) and answers 303 to the main site's `/hop/issue?to=<slug>&state=<state>&next=<path>`. Someone already signed in there goes straight to `next`.
2. `GET /hop/issue` on the main site: no session → `/login?next=…`, which returns here. `to` must be an active workspace: the way back is built from its stored slug, never from the request, so this cannot send anyone to another site. No active membership there → `/not-a-member?w=<slug>`. Then a token, sealed for 60 seconds: `{ purpose: 'hop', uid, sv, slug, state, next, jti }`, and 303 to the address's `/hop/finish?token=…`.
3. `GET /hop/finish` on the address: the token opens, its slug is this address, its state is the cookie's (so nobody can be signed in as someone else by a link they were sent), and its `jti` has not been used (`SET … NX`, two minutes). Then the session, and 303 to `next`. Anything wrong: `/login` with no word about why.

`/login`'s `next` for a hop, `/switch` for a school where the person only studies, and My learning's cards all start at step 1.

As built: `lib/auth/hop.ts` and `app/(auth)/hop/{route,issue/route,finish/route}.ts`. The token also carries the time it was issued, checked exactly, as the seal itself allows a minute of clock skew past its own life; step 3 clears the state cookie, whatever the outcome; `hop` (§11) limits step 2. Each route checks the host it is on and answers the main site's `/login` (or the address's) when it is the wrong one.

**Test links** (as built in T7b): a link is answered at its test's workspace's address; the page sends anyone who opens it elsewhere there, and its actions are refused anywhere else (`NOT_FOUND`), but from the app, whose token names the workspace. A guest's code signs them in at the address; anyone with an account may take that path, as the session it makes is a learner's. Someone of the school presses **Sign in to continue**, which is the address's sign-in with `next` back to the link.

**GitHub** knows only the main site's callback. A link started at an address seals its slug in the state; the main site passes the answer on to the same path at that address, where the student is signed in, and the profile there shows the result.

### 8.11 Moving a student's records (T8, WSP-17)

`confirmMove` opens the sealed link `{ purpose: 'move', memberId, email, keep }`. **The simple case**, nearly every one: the old account has no password and no other membership, and the new e-mail has no account. Then the account's e-mail changes, and nothing else. **Otherwise** a worker job (`compute`, `moveRecords`, one at a time for each workspace) gives this workspace's records to the new e-mail's account, made if it does not exist:

- Every field that names a student, in one list (`PERSON_FIELDS`, `lib/models/person-fields.ts`): attendance, end-semester, internal and rubric marks, engagement, enrolments, grade sheets, lesson progress, live sessions, notifications, poll answers, projects with their tasks and reviews, submissions, test grants, extra time, the people named in a second chance (M20b), commits. A test fails when a model gains a field named `studentId`, `userId`, `memberIds` or `assigneeId` that the list lacks.
- In a transaction for each collection, so a job that stops goes on from where it was. The unique index decides a clash: both have a record for the same thing. Then `keep` decides which stays with the new account; the other stays with the old one. Nothing is deleted.
- The old membership is suspended and shown as "Moved to r•••@example.com". The new one takes its roles, details, ID and PIN. Ranks are worked out again for the tests touched.
- Files keep their keys, which name the old account: `/api/files` gives a hand-in's file to whoever the answer now belongs to, not to whom the key names.
- One audit row with the counts for each collection and each clash; an e-mail to both addresses.

Refused for anyone who is more than a student: they change their own e-mail (J16).

As built: `lib/auth/move.ts` (asking, the link, confirming), `app/(auth)/move/**` (a page with a button, since mail scanners open links by themselves), `worker/jobs/move-records.ts`.

- Confirming changes the two memberships at once, so the student can sign in with the new e-mail and the old one no longer opens anything here; the job then moves the records field by field, each in one transaction with its row in the old membership's `moved.steps`.
- Two moves never overlap: a move to or from an account is refused until the last one is finished, in place of one job at a time for each workspace. It is also refused while either account is taking a test.
- A test is one thing: all of a person's attempts at it are kept or left together, so nobody ends with more attempts than it allows. Someone enrolled on either account is enrolled on the new one, and the old one's enrolments are dropped.
- A membership that was moved cannot be changed, restored or removed: `/api/files` finds by it whose answer an old key belongs to.
- The small pages of `(auth)` at an address show the workspace's building and name, and "Powered by Aaksharkul", as its sign-in does.

### 8.12 A new browser (T9, WSP-19)

After the right password, `login` asks `holdsMost(userId)`: a platform role, or in any active workspace the Owner or Admin preset or a role with `store.payouts`. If so and the cookie `lms_known` does not name this account at its present `sessionVersion`, a `device` code goes out and `/login/code?otp=<id>` asks for it; nobody is signed in before. (A page of its own, not `/login?otp=`: `/login` stays static, and a step streamed into it put two sign-in forms on the page while it loaded.) A right code signs in and sets the cookie: sealed, httpOnly, 180 days, at most five accounts. The superadmin's browser is remembered for 12 hours only.

## 9. Integrations

No vendor API changes. What changes is how a callback finds its workspace (T4):

| Callback | Finds its workspace by |
|---|---|
| LiveKit webhook (`app/api/webhooks/live/**`) | the room name `<workspaceId>-<sessionId>`; a room made before M19 does not exist (fresh database) |
| GitHub webhook (`app/api/webhooks/github/**`) | `Project.find({ 'repo.owner', 'repo.name' }, { workspaceId: 1 })` across workspaces; a job per match |
| GitHub OAuth callback (`app/api/auth/github/callback`) | the account (platform-wide `github` link); no workspace. GitHub knows one address, the main site's, so from T7b the sealed state also carries the slug of the address it was started on; the callback sends such a request, as it came, to the same path there, where the student's session is |
| Test link `/t/[token]` | `TestLink.findOne({ token }, { workspaceId: 1 })` across workspaces; a guest becomes a candidate member |
| Meeting guest link `/m/[token]` | the workspace id sealed into the link (`lib/auth/meeting-link.ts`) |
| Certificate check `/v/[code]` | `Submission.findOne({ certificateCode }, { workspaceId: 1 })` across workspaces |

E-mail templates for sign-up, invitation and "added to" are pure functions in `lib/domain/email-templates.ts`; T7b adds a student's code and invitation, T8 the move and the change of e-mail, T9 the new browser and the transfer. `MailSend` gains `fromName`: a student's e-mail comes from the workspace's name, at our own address (`"Asha's Physics Classes" <…>`).

## 10. Rules and calculations

Pure functions in `lib/domain/`, each with its test file.

### 10.1 Slug — `lib/domain/workspace.ts`

`slugFromName(name, suffix?)`: lowercase; letters and digits outside a–z and 0–9 removed (no transliteration); runs of anything else become one hyphen; hyphens trimmed at both ends; cut to 32 characters at a hyphen if possible; under 3 characters or reserved → `w-<suffix>`; with `suffix` (4 lowercase letters or digits, made by the caller) → `<slug>-<suffix>`. The action tries the plain slug, then with a suffix, up to five times.

Reserved: `about admin api app assets auth blog cdn dashboard docs help home learning login mail platform pricing privacy people settings signup static status support switch terms www aaksharkul devsomeware`.

| Input | Output |
|---|---|
| `"Asha's Physics Classes"` | `asha-s-physics-classes` |
| `"  Ravi  Coding--Club "` | `ravi-coding-club` |
| `"गणित कक्षा"` | `w-` + suffix |
| `"AB"` | `w-` + suffix |
| `"Admin"` | `w-` + suffix |
| `"Asha's Physics Classes"` with suffix `k3x9` | `asha-s-physics-classes-k3x9` |
| a 60-letter name of one word | its first 32 letters |

**From T7b** the slug is a web address, so it is also refused when it has `--` as its third and fourth characters (kept for names in other scripts, RFC 5891), and the reserved list gains: `account accounts beta billing checkout customers demo dev edge files hop id imap live livekit marketplace media mx ns1 ns2 origin pay payments pop ftp sandbox secure sign-in site sites smtp sso staging stun test turn video`, and names a student might take for the real body: `aiims bank cbse cisce gate gov iit india jee nata neet nit nta razorpay rbi sbi ssc ugc uidai upi upsc`. Only the whole name counts: `neet-physics` is free.

### 10.2 Permissions — `lib/domain/permissions.ts`

`permissionsOf(roles, modules)`: union; presets from `PRESETS`; filtered by module.

| Roles | Modules | Permissions |
|---|---|---|
| Owner | Individual set | the 21 permissions of core, live, tests and store |
| Admin | University set | all of its modules' permissions except `store.payouts` (store is off: none of store) |
| Teacher | Individual set | `courses.create`, `meetings.host`, `tests.create` |
| Teacher + custom "Accounts" (`store.sales`) | Individual set | Teacher's plus `store.sales` |
| custom with `evaluation.view` | Individual set (no evaluation) | — |
| Student | any | — |
| candidate | any | — |

`permissionGroups(modules)` (T8): the permissions of these modules under their part's name, for Roles; `core` shows as **The workspace** and **Courses** until M20 splits it.

`covers(giver, needed)` (T8, WSP-14): every permission of `needed` is among `giver`'s, and `giver`'s scope is at least as wide. Both sides are the roles' permissions **before** the filter by module: otherwise an Admin could not see that a role holds something of a module that is off, and would hand it over unnoticed. `needed` is, for giving or taking a role, that role's; for a person, everything their roles give, with their scope.

| Giver | Needed | Allowed |
|---|---|---|
| Admin | Teacher, Support, another Admin | yes |
| Admin | a custom role with `store.payouts` | no |
| Owner | anything but the Owner preset | yes |
| anyone | the Owner preset | no (it passes only by a transfer) |
| Front desk | Student, Assistant | yes |
| Front desk | Teacher (`courses.create`) | no |
| Admin scoped to the school S | Head of department scoped to a department of S | yes |
| Admin scoped to the school S | Teacher with no scope | no |
| anyone | themselves | no |

`inScope(scope, where)`: empty scope → true; a department in `departmentIds`, or its school in `schoolIds`, or the batch in `batchIds` → true; else false.

### 10.3 The switcher's list — `visibleInSwitcher(membership, rolesById)`

False for a candidate, and when every role is the Student preset; true otherwise.

### 10.4 Hosts — `lib/domain/hosts.ts` (T7b)

`normalizeHost(raw)`: lower case, no port, no dot at the end; null when empty or not a host name.
`classifyHost(host, mainHost, siteDomain)`: `{ at: 'main' }`, `{ at: 'address', slug }`, or null.
`addressUrl(slug, path, appUrl, siteDomain)`: the scheme and port of `appUrl`.

| Host | Main site, site domain | Answer |
|---|---|---|
| `Aaksharkul.com.` | `aaksharkul.com`, the same | main |
| `asha.aaksharkul.com` | same | address, `asha` |
| `asha.aaksharkul.com:443` | same | address, `asha` |
| `a.b.aaksharkul.com` | same | null |
| `www.aaksharkul.com` | same | address `www`, which no workspace can have: "not in use" |
| `asha.localhost:3000` | `localhost`, `localhost` | address, `asha` |
| `lms.example.in` | `lms.example.in`, `schools.example.in` | main |
| `asha.schools.example.in` | same | address, `asha` |
| `asha.lms.example.in` | same | null |
| `schools.example.in` | same | null |
| `evil.example` | any | null |
| `""`, `a..b` | any | null |

| Slug, path | `APP_URL`, site domain | Address |
|---|---|---|
| `asha`, `/login` | `https://aaksharkul.com`, `aaksharkul.com` | `https://asha.aaksharkul.com/login` |
| `asha`, `/t/x?otp=1` | `http://localhost:3100`, `localhost` | `http://asha.localhost:3100/t/x?otp=1` |

### 10.5 IDs and the age of a session — `lib/domain/student-id.ts`, `lib/domain/session-age.ts` (T7b)

`cleanLoginId(typed)`: upper case, spaces removed; null unless 2–30 of `A–Z 0–9 / . -` with a letter or digit at both ends.

| Typed | ID |
|---|---|
| `s001` | `S001` |
| ` 21 cs 045 ` | `21CS045` |
| `21/CSE/045` | `21/CSE/045` |
| `-S1`, `S`, `S_1`, 31 letters | null |

`loginIdAt(n)`: `S001` for 1, `S999` for 999, `S1000` for 1000.

`contactOf({ email, loginId })`: the e-mail, else `ID <loginId>`; what a list shows to reach a person.

`sessionAge(at, now, shared)` answers `over`, `renew` or `fresh`:

| Shared | Since `at` | Answer |
|---|---|---|
| no | 23 h 59 min | fresh |
| no | 24 h | renew |
| no | 29 days | renew |
| no | 30 days | over |
| yes | 9 min 59 s | fresh |
| yes | 10 min | renew |
| yes | 2 h 59 min | renew |
| yes | 3 h | over |

## 11. Security, privacy and abuse

- **Isolation:** the plugin fails closed; `acrossWorkspaces` only in the allow-listed files of 02 §7.4, enforced by a test; global unique indexes only for random tokens and codes.
- **Enumeration:** sign-up never says whether an e-mail exists; the not-a-member page names only the workspace the link already named.
- **Rate limits** (`lib/rate-limit.ts`, fixed window, Redis):

  | Name | Key | Limit |
  |---|---|---|
  | `signup-ip` | IP | 20 a quarter-hour |
  | `signup-email` | e-mail | 5 a quarter-hour |
  | `signup-verify-ip` | IP | 30 a quarter-hour; 5 tries per code |
  | `workspace-create` | account | 5 a day |
  | `invite-ws` | workspace | Individual 100 a day; Institute and University 10,000 a day |
  | `ids-ws` (T8) | workspace | IDs made: Individual 500 a day; Institute and University 10,000 a day |
  | `member-reset` | membership | 3 an hour |
  | `email-change` (T8) | account | 5 an hour; 5 tries a change |
  | `member-move`, `move-ip` (T8) | membership; IP | 5 an hour; 30 confirmations a quarter-hour |
  | `learner-code` (T7b) | e-mail | 5 a quarter-hour |
  | `learner-code-ip` | IP and workspace | 300 a quarter-hour: a whole class is on one network |
  | `learner-code-new` | workspace | codes to people it does not know: Individual 200 an hour; Institute and University 2,000 |
  | `learner-verify-ip` | IP and workspace | 60 **wrong** codes a quarter-hour; 5 tries a code |
  | `pin`, `pin-day` | workspace and ID | 5 wrong a quarter-hour, 20 wrong a day; a new PIN clears both |
  | `pin-ip`, `pin-ip-day` | IP and workspace | 100 **wrong** a quarter-hour, 300 wrong a day |
  | `hop` | account | 60 an hour |
  | `device` (T9) | account | 5 codes a quarter-hour; 5 tries a code |

  An Individual workspace may import at most 500 rows at once; the superadmin sets the kind that lifts it. Invitation e-mails carry a workspace name chosen by a stranger, so these limits keep the platform from being used to send spam.
- **A learner's session (T7b)** lives a month and is on many shared phones, so it must be worth little: no permission, nobody's teacher (§6.5), one host, one workspace. What it may never reach, tested by name: marks of others, People, settings, sales, the console, another workspace, the account's password, and the e-mail of an account that has a password (S9: changing it and then asking the main site for a new password would take over a teacher's account).
- **Guessing a PIN:** a PIN has a million values. One ID gets 20 tries a day, so it stands for years; one network gets 300 wrong tries a day at a school, so its chance of opening any one of that school's IDs is 3 in 10,000 a day. What opens is one student's own pages. These limits count networks, so they hold only where the proxy in front sets the client's address itself (03 §5.3): the deploy of T7b changes that setting together with `X-Forwarded-Host`.
- **Locking a student out on purpose** (S6): the lock is for the ID, and a new PIN lifts it at once. The person on duty in an exam hall needs the Front desk role.
- **Which schools a person studies at** is never shown to a school, nor to whoever types an e-mail: §8.9 answers alike until the code is right. Codes are keyed to the workspace, so one asked for at one address does nothing at another.
- **`X-Forwarded-Host`:** the proxy in front overwrites it (03 §8.5). A client that could choose it would only choose which session is refused, because `h` must match.
- **One wrong link of trust:** every address is under one domain until M25's question of a second one is answered, so a page there must never run a customer's code (01 §10.2, M25 §11).
- **Superadmin:** the role is set only by `scripts/create-superadmin.ts` with database access; an entry needs a reason, lasts at most an hour, shows a banner and marks every audit row; leaving is recorded.
- **Owner:** one per workspace; transfer needs the owner's password; the Owner cannot be removed, suspended or demoted.
- **Switch:** `next` must be a same-site path; switching changes only which of one's own workspaces is active.
- **Stale tabs:** `$ws` check in `action()`; banner through `BroadcastChannel`.
- **Accounts across workspaces:** a workspace can suspend or remove a membership; only the superadmin can disable an account. "Sign out everywhere" stays a person's own action (profile) and the superadmin's.
- **Personal data:** a workspace sees its members' name and e-mail, and the details it keeps; never their other workspaces. The phone (M21) is shown to a workspace only when the person ticked to share it with that one (D23).

## 12. Performance and cost

- **Every request** reads the viewer in one round of four parallel indexed reads (account by id, workspace by id, membership by `{ workspaceId, userId }`, the workspace's roles); today it is one read. With the database beside the app that is under 2 ms. Nothing of it is cached on the server (D1).
- **Queries** gain an equality on `workspaceId`; lists of a workspace use indexes that lead with it (§5.6); counts replacing `estimatedDocumentCount` read an index range of one workspace.
- **Sweeps** read active workspace ids in pages of 500 and enqueue one job each, instead of one job for the whole database.
- **Bar:** `tests/load` on the load database spread over 221 workspaces (§15.4) holds 300 requests a second under an 800 ms p95, as M18 measured on one (T10).
- **Cost:** no new service. Storage of the new collections is small (a membership is about 300 bytes; 30,000 members ≈ 9 MB).
- **T7b:** a page on an address makes the same reads as on the main site: the workspace by slug instead of by id. A code costs one e-mail, $0.0001 at Amazon SES; at 30 days a session, a student who comes on two devices costs about $0.0003 a month. Wildcard names and their certificate are free at Cloudflare (`05-CASES.md` §10). An ID and a PIN cost one argon2 check: 7.5 ms measured on the development Mac, and 300 at the same moment in under a second. Making 200 IDs takes 0.7 s, which is why that is the most at once.

## 13. Migration and rollout

- **No data migration.** The old customer's data goes (D4). Local and test databases are dropped and reseeded (`npm run db:indexes` then `npm run db:seed`). The seed makes neutral demo data: an Individual workspace with a teacher, a course and students; an Institute; a University with structure; e-mails at `example.test`.
- **The test server's database** (Atlas `test`) and its storage bucket keep the old data until **the owner says to wipe them** (§19 Q3). Code from M19 does not run on that data: its documents have no `workspaceId`.
- **Order:** T2 → T3 → T4 → T5 → T6 → T7 → T7b → T8 → T9 → T10. Each task leaves `npm run check` and `npm run test:integration` green; the browser suite is green again from T6 (sign-up and seed accounts).
- **Addresses need a wildcard name and certificate** where the site is reached by others. Locally nothing is needed. On Cloudflare: one proxied `*` record and the free certificate, which covers one level (`asha.aaksharkul.com`, not `asha.lms.aaksharkul.com`). The test server is at `lms.devsomeware.com`, so `asha.lms.devsomeware.com` is one level too deep: it needs a certificate of its own from Caddy, or the platform's own domain first (§19 Q12). Until one of them is there, students cannot sign in on the test server; staff can.
- **The session cookie gets a new name on https** (`__Host-lms_session`), so everyone signs in once more after that deploy.
- **Back out:** revert the commits; there is no data to restore.
- **Documents:** T0 replaces the first build's documents (D16).

## 14. Tasks

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T0 | The product's documents | `docs/**`, `AGENTS.md`, `README.md`, code comments citing old sections | the old set is gone; every citation resolves; checks green | `M19(docs)` |
| T1 | Course-level "workspace" renamed "classroom" | `lib/data/classroom.ts` and callers | done in `e70b4ed` | `M19(rename)` |
| T2 | Remove what was the old customer's | §T2 below | done: the grep in §T2 finds nothing; checks green | `M19(remove)` |
| T3 | Workspace, membership and role models; permissions; modules | `lib/models/{workspace,membership,role}.ts`, `lib/schemas/{workspace,permissions,modules}.ts`, `lib/domain/{workspace,permissions}.ts` + tests, `tests/integration/workspaces.test.ts`, `scripts/sync-indexes.ts` | done: models and vectors pass; nothing else changed | `M19(models)` |
| T4 | Every query in a workspace (done) | `lib/tenancy.ts`, `lib/models/tenant.ts`, every tenant model, hand fixes, cached readers, cache tags, queue payloads, worker wrapper and sweeps, storage keys, webhooks, public token routes, `tests/factories.ts`, `tests/setup.ts`, `scripts/seed.ts` | §T4 checks pass; integration green inside workspaces | `M19(tenancy)` |
| T5 | Roles become permissions (done) | `lib/auth/{session,access}.ts`, `lib/action.ts`, `lib/models/user.ts`, `lib/mobile/session.ts`, every action and page with a role check, `components/app-nav.tsx`, `app/(app)/home/page.tsx` | no `roles` field or list remains (`git grep -n "roles: \[\|roles\.includes\|roles\.some"` empty); permission tests pass | `M19(roles)` |
| T6 | Sign-up and the first workspace (done) | `app/(auth)/signup/**`, `lib/models/otp.ts`, `lib/domain/email-templates.ts`, `app/(auth)/reset-password` (name field for invitations) | J1 and J3 pass in the browser suite | `M19(signup)` |
| T7 | Switching, links, My learning, notifications, the app | `proxy.ts`, `app/(auth)/switch/route.ts`, `app/(auth)/not-a-member`, `app/(app)/learning`, `lib/data/{workspaces,learning,notifications}.ts`, `components/app-nav.tsx` (switcher, after Q1), `app/api/mobile/v1/me/**` | J6, J7 pass; mobile tests pass | `M19(switch)` |
| T7b | The student's door | §T7b below | J9, J10 (signing in), J11 to J14 pass on two hosts under `localhost`; the leak tests of §15.2; mock-ups approved first (§19 Q11) | five commits, `M19(door)` |
| T8 | People and Roles | `app/(app)/people/**`, `lib/data/{members,roles,student-ids}.ts`, `lib/schemas/permissions.ts` (six keys, three presets), `lib/domain/permissions.ts` (`covers`), `lib/models/person-fields.ts`, `worker/jobs/move-records.ts`, `app/(auth)/move/**`, `app/(app)/profile/**`; `components/ui/{checkbox,radio-group}.tsx`; `app/(app)/admin/users/**` deleted | J2, J4, J5, J10 step 1, J16 pass; both tabs checked by hand against 04-UX (M20 adds them to the automated check) | `M19(people)`, `M19(handover)`, `M19(ids)`, `M19(email)` |
| T9 | The superadmin console | `app/(platform)/**`, `lib/data/platform.ts`, `scripts/create-superadmin.ts` (replaces `create-admin.ts`), the banner in `app/(app)/layout.tsx` (after Q1), `app/(app)/admin/integrations` deleted; `app/(auth)/keep/**`, the code for a new browser in `lib/auth/sign-in.ts` and `/login` | J8, J15 pass; entries in the audit log | `M19(platform)`, `M19(device)` |
| T10 | Isolation proved | `tests/integration/isolation.test.ts`, `tests/integration/permissions.test.ts`, `scripts/seed-load.ts`, `tests/load/*.js` | §15 passes; load bar met | `M19(isolation)` |

### T0 · Documents

Delete `docs/00-START-HERE.md`, `01-PROJECT-CONTEXT.md`, `03-TECH-STACK.md`, `04-CODING-LAWS.md`, `05-DATA-MODEL.md` to `11-OPERATIONS.md`, `docs/prompts/`, milestones M00–M18, and the old `PROGRESS.md`; they stay in git at `e70b4ed`. Write `00-START-HERE.md`, keep `01-PRODUCT.md`, `02-ARCHITECTURE.md`, `03-ENGINEERING.md`, `04-UX.md`, the research, M19–M26 and a new `PROGRESS.md`. Rewrite `AGENTS.md` (introduction, laws without contract wording, the UX rules, `@owner`) and `README.md`. Remove from code comments the citations of old sections ("02 §5.3", "(09 §3)"): the new documents reuse the numbers with other meanings. Milestone, requirement and question ids in comments stay; 00 says where they resolve.

### T2 · The old customer

Done on 16 Dec 2026 (`PROGRESS.md`).

- **Deleted:** the courseware importer (adapter, parser, jobs, pages, 12 fixture pages, tests); the course-list CSV import with its sample and tests; `scripts/migrate-catalog-v2.ts` and `scripts/seed-student-demo.ts`; `COURSEWARE_URL`.
- **Fields nothing can fill any more, removed with their screen parts:** `Course.type`, `source`, `issues`, `reviewNeeded`, `contentEditedAt`, `cos.suggestedBloom`; `CurriculumEntry.stream` and `courseType`; `SyncRun` kind `courseware`, `mode`, `listedAt`. Gone from the screens: "Import courses", the Type filter, column, field and card label, "Needs review", the review box, "Replace with courseware content", "Listed as", the verb suggestion.
- **Kept:** `happy-dom`. `@tiptap/html`'s server renderer imports it, so every rich-text render needs it.
- **Renamed:** course codes `CUTM…` → `DEMO…`; e-mail domains to `example.test`, `example.local` and `example.org`; the package, compose project and buckets to `aaksharkul`; "Examination Policy" to "marking policy" (its values wait for M24); the 70 comments naming the old customer's approver.
- **Seed:** neutral, written out in `scripts/seed.ts`; in `--e2e` mode it adds the course the catalogue test used to upload.

Done when `git grep -il "cutm\|courseware\|examination policy\|swagat" -- app lib components worker scripts tests hooks public proxy.ts next.config.ts compose.yaml .env.example .prettierignore package.json package-lock.json .github` prints nothing.

### T4 · Tenancy

Done (`PROGRESS.md`). As built:

1. `lib/tenancy.ts` (scope, `withWorkspace`, `acrossWorkspaces`, `inJobWorkspace`, the request resolver hook, the tests' fallback) and `lib/models/tenant.ts` (the plugin, `workspaceKey`, `GLOBAL_UNIQUE`); the 36 tenant models declare `workspaceId: workspaceKey` and apply the plugin; the unique and list indexes of §5.6; settings keyed by `{ workspaceId, key }`.
2. `doc.deleteOne()` and `doc.save()` are checked by document middleware, so their call sites stay as they are; `estimatedDocumentCount` on tenant collections became `countDocuments`; the two `$lookup` stages match `workspaceId` through `let` and `$expr`.
3. The cached readers take the workspace first and run in it; tags `structure:<ws>`, `catalog:<ws>`, `settings:<ws>:<key>`.
4. Storage keys begin with the workspace; `/api/files` refuses another workspace's key.
5. Jobs as §8.7; the six sweeps fan out per active workspace.
6. The live and GitHub webhooks, the test link (whose visitor becomes a member of the link's workspace, a candidate when new), the meeting link and the certificate check find their workspace from their record.
7. `lib/auth/session.ts` resolves a request's workspace (the most recently used membership; T7 adds switching) and `inViewerWorkspace` runs an action, a mobile route, the beacon, the file route and the marks export in it.
8. The activity log is platform-wide with a `workspaceId` (§5.4).
9. Tests run in a workspace `tests/setup.ts` makes; `scripts/seed.ts` builds a Demo University workspace with its presets and memberships.

Checks: `lib/models/tenant.test.ts` (every model scoped or platform-wide; unique keys), `lib/tenancy.test.ts` (scope rules; the allow-list of `acrossWorkspaces` and `setFallbackWorkspace`), `tests/integration/tenancy.test.ts` (the plugin against two workspaces).

### T5 · Roles become permissions

Done (`PROGRESS.md`). As built:

1. `User` lost `roles`, `rollNo`, `employeeId`, `departmentId`, `schoolId`, `programId`, `batchId`, `section` and their indexes; those details live on the membership. `superadmin` and `phone` come with their first reader (T9, M21).
2. The viewer is `{ id, name, email, workspace, membership, permissions }` (§8.2 without `superadmin`, `entryId` and `suspended`, which T9 adds); a suspended workspace or none gives `workspace: null`. `requireViewer(can)` takes the gate itself; a member gate without a workspace goes to `/profile` until T6's sign-up.
3. `action({ input, can }, run)` runs `run` in the viewer's workspace; the `$ws` check comes with switching (T7), as nothing changes the active workspace before it.
4. `lib/auth/access.ts`: `can`, `canAtRun`, `scopeFilter`, `scopeDepartments`, `overseer`, `departmentScope`; `offeringAccess` adds `manage` (§6.5); `leads` and `instructs` take the access alone. A catalogue course is kept by its coordinator, the teachers of its runs and an unscoped `courses.manage`; a teacher who creates one coordinates it.
5. Who is who comes from memberships (`lib/data/members.ts`: `rolesGranting`, `presetRoles`, `asPerson`): teachers are the roles giving `courses.create` plus the Assistant preset; students enrolled by roll number or e-mail hold the Student preset; a batch's students are its members; rosters, mark sheets, grade sheets and exports read the name and roll number the membership keeps.
6. The menu, Home and the profile follow permissions and what the viewer does (teaches, learns, has a test); labels and looks are unchanged until T8 renames Users and Audit log.
7. The old Users screen works on memberships until T8: roles of the workspace, suspension in it, the audit actions `member.add`, `member.import`, `member.roles`, `member.status`; a workspace no longer signs a person out everywhere.
8. A test link signs in by e-mailed code only an account without a password; the app signs in only a Student.
9. `lib/tenancy.ts` keeps its state once per process (02 §7.3): a route handler's viewer read otherwise waited on itself.

### T6 · Sign-up and the first workspace

Done (`PROGRESS.md`). As built:

1. `/signup` (public in `proxy.ts`): step 1 `startSignup`, step 2 `/signup?otp=<id>` with `confirmSignup` and `resendSignupCode` (a minute after the last code), step 3 `/signup?step=workspace` with `createWorkspace`; `next` rides along and, after the code, replaces step 3. Step 2 shows the address half hidden (`maskEmail`), as anyone with the page's address can open it.
2. An e-mail with an account in use gets "You already have an account" instead of a code, so no code can ever confirm it; an invited account is finished by the code (password set, its workspaces there).
3. `lib/data/workspaces.ts` `createWorkspaceFor(owner, name, kind)` (from M20b also `uses`: courses and tests, only courses, or only tests) makes the workspace, its kind's presets and the Owner's membership in one transaction, retrying the address with a suffix; T9's console uses it with another kind. `createWorkspace` answers `{ next: '/switch?w=…&next=/home' }`, opened as a page load (§7.2).
4. A signed-in person without a workspace is sent to step 3 by `requireViewer`.
5. The invitation e-mail names the workspace and who added the person; an account in use gets "You were added to …" instead, from the same `invitation` fan-out (`invitedBy` in its payload). The invitation's page asks the name, written on the account and its memberships.
6. Sign-in links to sign-up; the sign-in pages no longer speak of "the university".

### T7 · Switching

Done (`PROGRESS.md`). As built, from the mock-up the owner approved on 17 Dec 2026 (§19 Q1):

1. **The switcher** (`AppSwitcher` in `components/app-nav.tsx`) is a panel of its own under the logo. Open, it shows the current workspace as a picture with its name on the building's board, the other workspaces as a building for their kind with the person's role, then **Create a workspace** and **My learning**. Every workspace is a plain link to `/switch`, so entering one is a page load.
2. **The artwork** (`public/art`, made by `scripts/art/school.py`): a school on a ruled notebook, built across sign-up's three steps (the plot, the walls, the school with the typed name on its board), and one building for each kind. `/login`, `/forgot-password` and `/reset-password` share the split screen (`components/auth-screen.tsx`).
3. **Session:** sign-in puts the workspace used last into `ws`, so a switch in one browser does not move another.
4. **A path that enters a workspace** (`entersWorkspace`, `lib/domain/workspace.ts`: `/switch`, or any page with `?w=`) is answered by sign-in and sign-up as `{ next }` and opened as a page load. A test link opened by someone signed in elsewhere does the same.
5. **Landing** (`landingOf`): someone who only learns, wherever they are a member, lands on **My learning**; anyone else on Home.
6. **Notifications** come from every workspace on the web; one of another workspace posts to `/notifications/open`, which marks it read and goes through the switch. The app lists only those of its token's workspace.
7. **Tabs:** `WorkspaceTab` carries the workspace id (`data-ws`) that `ActionForm` sends as `$ws`, and shows the banner.

### T7b · The student's door

Each step leaves the checks green. The screens come last, after the owner's answer to the mock-ups (§19 Q11).

1. **Hosts and the session** (`M19(door): name a workspace by its address`): `lib/domain/{hosts,session-age}.ts` with tests; `SITE_DOMAIN` in `lib/env.ts`, `.env.example`, `tests/setup.ts` and 03 §8.2; `lib/auth/{host,address}.ts`; `lib/auth/session.ts` (the cookie's name, `h`, `at`, `shared`; the viewer of §8.2); `staffId` in `lib/auth/access.ts` and the 11 files of §2, with its guard in `lib/auth/access.test.ts`; `app/api/files/[...key]/route.ts`; `lib/mobile/session.ts`; `proxy.ts` (the cookie's name; `?w=` on the main site only; the rest of §8.8's table with the screens, step 5).
2. **Signing in with a code** (`M19(door): students sign in with a code`): `lib/models/{otp,workspace}.ts`, `lib/auth/{otp,learner-sign-in}.ts`, `lib/schemas/auth.ts`, the reserved names, `lib/queue.ts` (codes first), the code's and a student's invitation e-mail with `fromName`, the limits of §11, `app/api/mobile/v1/auth/{code,confirm}`.
3. **An ID and a PIN** (`M19(door): students without an e-mail sign in with an ID and a PIN`): the optional e-mail in `lib/models/{user,membership}.ts` and everything that reads one (the typecheck lists it); `lib/domain/student-id.ts`, `lib/data/student-ids.ts`, `checkPin`, `app/api/mobile/v1/auth/pin`; the seed gives its students IDs and PINs, and three of them no e-mail.
4. **The hop and the links** (`M19(door): from the main site to the school in one step`): `app/(auth)/hop/**`, `/switch`, `workspaceUrl` in the mail job, the test links and the meeting links, `/t/[token]` (its password form goes: on an address a teacher too signs in with a code), GitHub's callback, `scripts/s3-setup.ts`, signing out when a test is handed in on a shared computer.
5. **The screens** (`M19(door): the student's own sign-in, menu and home`): `app/(auth)/sign-in`, `components/lockup.tsx`, the `(app)` and `(auth)` layouts, `/not-a-member`, `/learning`, Home's line for a teacher, the profile, tab titles and icon, the address in the switcher's panel.

In the same commits: 03 §5.2 to §5.8, §6.4, §8.2, §8.3, §8.5 and 02 where the build differs.

### T8 · People and Roles

Vendor `checkbox` and `radio-group` from shadcn/ui at the pinned version (03 §6.3) in this commit. Check `/people` and `/people/roles` by hand against 04-UX; the automated check (`tests/e2e/ux.spec.ts`) arrives in M20 and includes them.

1. **People and Roles** (J2 steps 1 to 4 and 6, J4, J5): as designed, with `covers` (§10.2) in every action that gives, changes or takes away, and in what each screen offers. The six permissions and three presets go in here; a workspace gets the document of a new preset when it is made or when its kind changes; none is older than them outside a development database, which is seeded again.
2. **Handing over** (WSP-15, WSP-16): `whatTheyHold`, `heirId`, the last day. As built: `lib/domain/membership.ts` holds the one rule for when a membership gives access (`accessOf`, and `activeOn` for a query), used by the session, both ways of signing in at an address, the switcher, every search for someone to add to something, and a member's personal link to a meeting, which until now went on working after they were suspended or removed. A batch's grade sheet still lists everyone active in it, whatever their last day.
3. **IDs and PINs** (WSP-04, LRN-07; J2 step 5, J10 step 1): `makeIds`, `giveNewPin`, the sheet. As built: the slips travel from the action to the sheet in the tab's memory (`people/sheet/kept-sheet.ts`), so a reload has nothing to show; a slip prints the PIN in two threes, and the sign-in accepts it with the space; ten slips fit a page on A4 and on Letter.
4. **E-mail addresses** (WSP-17): J16 and §8.11. Last, because it needs the student's door and People. As built, J16 is `lib/auth/email-change.ts`, with the `email` purpose of `otps` (bound to the account, and to the old address too for someone without a password).

### T9 · The superadmin console

1. The console (J8), `platformRoles`, entering a workspace, the banner. As built: `lib/data/platform.ts`, `app/(platform)/**`, `scripts/create-superadmin.ts`, `platformAction` and `requirePlatform`; the black bar with **Leave** in `app/(app)/layout.tsx`, and **Platform console** in the account menu for the superadmin. The screens follow the look approved on 17 Dec 2026: an overview, the list, and each workspace in a window whose changes open inside it (`?workspace=<id>&do=…`). The test seed (`--e2e`) has a superadmin, `platform@seed.example.test`, who belongs to no workspace; `tests/e2e/platform.spec.ts` walks J8.
   - A visit is the session's `entry`: the audit row that opened it, the workspace and when. It stands in for a membership, with every permission of the modules that are on; People weighs it as everything but being the owner. It may be to a suspended workspace. Switching workspace ends it.
   - Rows written during a visit carry `entryId`, and those and the console's own carry `support`: the activity log says "Platform support" (Q7, as recommended) and the row keeps whose account it was.
   - Someone whose workspace is suspended is told on `/not-a-member`, with their other workspaces; one they were not working in never holds them up.
2. The transfer with seven days' notice (WSP-18). Nothing runs by itself: the superadmin completes it once `readyAt` has passed. As built: `lib/data/ownership.ts` passes a workspace on for this and for the owner's own hand-over, which also ends a transfer that waits; `lib/auth/keep.ts` is the owner's link, which names the one request it was sent for.
3. The code on a new browser (WSP-19, §8.12). As built: `holdsMost`, `passwordSignIn` (answers the code's id instead of signing in), `confirmDeviceCode` and the `lms_known` cookie in `lib/auth/sign-in.ts`; the action `confirmDevice`; the page `app/(auth)/login/code`; the e-mail `deviceCodeEmail`. An Owner of a suspended workspace is not asked. Only the sign-in page asks: the mobile app's password sign-in makes a learner's session, which holds no staff permission (02 §8.5). The seed's accounts of this kind get a code in Mailpit; `tests/e2e/sign-in.ts` reads it there and keeps each account's cookie, so later tests start from a browser seen before.

### T10 · Isolation

§15.2 and §15.4.

1. The isolation test (`tests/integration/isolation.test.ts`). As built: two university workspaces alike (codes SOE, CSE, BTECH, 2026-ODD, CS101; roll numbers R001 and R002; a role named Reviewer), the shared account Teacher in A and Student in B. The test switches the tests' fallback workspace off, so every call finds its workspace from the signed-in viewer. Each function is called as the shared account and as A's owner, with A's records and with B's; besides B's records, B's own people may not appear. A function that answers no viewer (a pure calculation, a job's step, a public link found by its token, the superadmin's console) names why in the table and the test that covers it; the views of the account's own places (its workspaces, My learning, its notifications from everywhere) may show its own records in B and nothing else. B's records are compared before and after; the only change allowed is the switch marking the account's own membership in B as used.
2. The permissions test (`tests/integration/permissions.test.ts`). As built: it reads each action's gate from its source (`action({ … can })`, `platformAction`, `publicAction`) and calls every action behind a permission with an empty form, which the gate answers before the input is read. For each permission an action uses, a member whose only role gives exactly that one gets past exactly the actions gated by it; with only `store.sales`, which no action uses yet, and as a candidate, past none. A head of department manages the courses of their department and no other (`canAtRun`, and the course's setup refusing the other department's).
3. The load seed and script (§15.4). As built: `scripts/seed-load.ts` makes the 221 workspaces of §15.4 on an empty local `*_load` database in about a minute, and with `--sessions` seals each student's session for their workspace's address; `tests/load/pages.js` sends each request to that address (`Host`) and fails a page that is the sign-in page. Measured on 17 Dec 2026: the bar is not met on the development laptop (PROGRESS M19 Q18).

## 15. Tests

### 15.1 Unit (with the vectors of §10)

- `lib/domain/workspace.test.ts`: §10.1.
- `lib/domain/permissions.test.ts`: §10.2, `inScope`, `visibleInSwitcher`.
- `lib/models/tenant.test.ts`: every model scoped or platform-wide; unique indexes lead with `workspaceId` or are in `GLOBAL_UNIQUE`.
- `lib/tenancy.test.ts`: `withWorkspace` nests and restores; `currentScope()` with none throws `NoWorkspace`; the allow-list of `acrossWorkspaces` callers.
- `lib/action.test.ts`: a `$ws` mismatch is `CONFLICT`; `can` is required (type test); a permission missing is `FORBIDDEN`; run sees the scope.
- `lib/domain/email-templates.test.ts`: the four new e-mails, and T7b's to T9's.
- T7b: `lib/domain/hosts.test.ts` (§10.4), `student-id.test.ts` and `session-age.test.ts` (§10.5); `lib/auth/access.test.ts`: no file looks for `viewer.id` among teachers, assistants, owners, hosts or coordinators.
- T8: `covers` (§10.2); `lib/models/person-fields.test.ts`: every field of a tenant model that names a student is in the list.

### 15.2 Integration (MongoDB, Redis on 6379)

- **Isolation** (`tests/integration/isolation.test.ts`): builds workspaces A and B with the same course codes, department codes, roll numbers, role names and the same account as a member of both (Teacher in A, Student in B). For **every exported function of `lib/data/*.ts`** it calls the function as the A member and checks that no id from B appears; with B's record ids it gets `notFound` or nothing. A guard fails when a DAL export has no entry in the test's table.
- **No scope:** each model's `find`, `countDocuments`, `aggregate`, `insertMany`, `bulkWrite`, `updateOne` with upsert, and `save` throw `NoWorkspace` outside a scope.
- **Permissions** (`tests/integration/permissions.test.ts`): a custom role with only `store.sales` passes exactly the actions gated by it and fails the rest; a candidate gets `NOT_FOUND` or `FORBIDDEN` from every member action except the test flow; a Head of department passes `courses.manage` in their department and fails in another.
- **Sign-up:** code expiry, five tries, an existing e-mail, an invited account finishing.
- **People:** add 3 (one existing), CSV with errors rejected whole, role in use not deletable, 21st custom role refused, Owner transfer needs the password.
- **Superadmin:** entry writes the audit row; rows during the visit carry `entryId`; after an hour the viewer has no access; suspension refuses members and sweeps skip the workspace.
- **Jobs:** each sweep enqueues one job per active workspace; a job runs in its payload's workspace and cannot read another.
- **Mobile:** the token carries `ws`; `/me/workspace` returns a token for another membership and revokes the old one.
- **The student's door** (T7b, `tests/integration/door.test.ts`), with two workspaces A and B:
  - a code or a PIN for A's address is refused at B's; a code asked for at A and typed at B is refused;
  - A's cookie sent to B's address, to the main site, or the main site's to A, gives no viewer;
  - the Owner of A, signed in at A's address: every function and action that a teacher may use answers as it does to a student (the list of §6.4's right column, one row each), `/api/files` refuses a student's hand-in and a snapshot, and a meeting they host lets them in as someone taking part;
  - the code step reads the same for someone known, someone unknown, a disabled account and someone suspended; what differs comes only after the right code;
  - `joining: 'added'` refuses a stranger after the code and makes nothing; `'anyone'` makes one membership with the Student role, once, when two requests come together;
  - an invited person is let in by a code and their account has no password; the main site still refuses them without one;
  - 200 people get codes and sign in from one network; the 61st wrong code in a quarter of an hour from it is refused;
  - five wrong PINs lock one ID and no other; a new PIN lifts it and ends the old sessions; an unknown ID answers the same and takes as long;
  - two students without an e-mail are in one class; every list, export and e-mail job runs over them;
  - the age of a session: refused after 30 days, after 3 hours when shared, renewed when an action runs in between;
  - a code is sent before 10,000 notices that were queued first;
  - the hop: another browser's state, a used token, a token for another address, one 61 seconds old, and someone who is not a member are all refused; `to=` a slug nobody has never redirects outside;
  - someone who is only a student gets no workspace on the main site, whatever `ws` their cookie names.
- **Giving and taking** (T8): every row of `covers`' table through the actions; a person cannot change their own roles; removing a teacher without an heir is refused, with one moves exactly what `whatTheyHold` counted.
- **Moving** (T8): the simple case changes one address; the other moves each collection, keeps the clash the person chose, and leaves the other school's records alone; a job stopped halfway and run again ends the same.
- **The transfer and the new browser** (T9): completing before the day is refused; the owner's link cancels; a right password without the code signs nobody in.

### 15.3 End to end (Playwright)

- J1 with Mailpit reading the code; J2 and J3 (invitation accepted); J4 then a person with "Accounts" sees only what it allows; J6 with two tabs (banner, refused form); J7; J8 including the banner and the activity log.
- T7b (`tests/e2e/door.spec.ts`), on `demo-university.localhost:3100`, `evening-coding-club.localhost:3100` and `localhost:3100`: a new student signs in with a code read in Mailpit and sees one teacher's courses; the same student at the second address has to sign in again; the main site takes a student of one school straight there and offers two schools to a student of two; a test on a shared computer, from signing in with an ID to handing in, after which Back shows the sign-in; the Owner at their own address sees what a student sees and returns to the main site; an address nobody has. The other specs sign their students in at the address with an ID and a PIN (`tests/e2e/sign-in.ts`), which needs no e-mail.
- The pages `/people`, `/people/roles`, `/learning` and `/platform` are added to the automated UX check when M20 creates it (04-UX §5); until then a person checks them.

### 15.4 Load (k6)

`scripts/seed-load.ts` spreads 30,000 students over 221 workspaces: one University of 20,000, 20 Institutes of 400, 200 Individuals of 10. `tests/load/pages.js` signs in as members of many workspaces. Bar: 300 requests a second, p95 under 800 ms (02 §15.2).

## 16. Acceptance criteria

| Id | Criterion | Checked by |
|---|---|---|
| AC-M19-01 | Sign-up with a wrong code five times blocks the code; the right code makes an active account | integration + J1 |
| AC-M19-02 | A new account creates a workspace with one field and is its Owner; the kind is Individual and its modules the Individual set | integration |
| AC-M19-03 | One account in two workspaces switches from the menu; `?w=` opens the right one; a non-member sees the not-a-member page | e2e J6 |
| AC-M19-04 | Add people by list and CSV; new e-mails are invited, existing accounts are added and told | integration + e2e J2/J3 |
| AC-M19-05 | A custom role grants exactly its permissions; 20 custom roles is the cap; presets cannot be edited | integration |
| AC-M19-06 | A scoped Head of department manages runs only in their department | integration |
| AC-M19-07 | The isolation suite passes for every DAL export; a query with no scope throws | `npm run test:integration` |
| AC-M19-08 | Two workspaces hold the same course code, department code and roll number | integration |
| AC-M19-09 | The superadmin creates, suspends, restores, changes kind and modules; suspended members are refused | integration + e2e J8 |
| AC-M19-10 | An entry needs a reason, shows the banner, ends after an hour, and every change in it is in that workspace's activity log with `entryId` | integration + e2e J8 |
| AC-M19-11 | My learning lists enrolments of every workspace and opens each in its own | e2e J7 |
| AC-M19-12 | The grep of §T2 prints nothing; Imports and Integrations are gone | command |
| AC-M19-13 | A mobile token carries the workspace; another workspace's records are not found through it | integration |
| AC-M19-14 | People, Roles, My learning and the console follow 04-UX: no field open on load, new and edit in modals, row details in side panels (the console's workspace in its window), no pills as controls | a person, then M20's automated check |
| AC-M19-15 | No `roles` list or `roles.includes` remains; every action states `can` | command + typecheck |
| AC-M19-16 | The load bar holds on the spread seed | k6 |
| AC-M19-17 | A new student signs in at a workspace's address with an e-mail and a code and sees only that workspace: no other name, no switcher, no "Create a workspace", and our name only at the foot | e2e J9, a person |
| AC-M19-18 | A session of one address opens nothing on another or on the main site, and the Owner's session on their own address opens nothing a student's does not | integration, "The student's door" |
| AC-M19-19 | The page before the code is the same for someone known, unknown, disabled and suspended | integration |
| AC-M19-20 | With an ID and a PIN, a student without an e-mail signs in, takes a test and is signed out of a shared computer on handing in | e2e J10, J13 |
| AC-M19-21 | 200 students sign in from one network within a quarter of an hour; a code leaves before 10,000 queued notices | integration |
| AC-M19-22 | A student signed in on the main site reaches their school with no second code; with two, they choose | e2e J12 |
| AC-M19-23 | Nobody gives or takes more than they hold, or changes their own roles | integration, `covers` |
| AC-M19-24 | Removing a teacher hands their courses, tests, questions and meetings to the person named, in one step | integration + e2e J5 |
| AC-M19-25 | A student's records move to a new e-mail only after it confirms, and no other workspace's change | integration |
| AC-M19-26 | A transfer completes only after seven days and not if the owner objects; an Owner's password alone does not sign in on a new browser | integration + e2e J15 |

## 17. Validation checklist

A person walks these on a fresh local database (`npm run db:indexes && npm run db:seed`), the worker running, Mailpit open.

- [ ] Sign up as a new person; read the code in Mailpit; name a workspace; you are inside it, and the menu shows only what an Owner of an Individual workspace has.
- [ ] Sign up again with the same e-mail: the page says a code was sent; the e-mail says you already have an account.
- [ ] Add two e-mails as Teacher and one as Student. Accept one invitation in a private window: the name and password are asked, then you are inside, and People and Roles are not in the menu.
- [ ] Import a CSV with one bad role: nothing is saved, the row is named. Fix it: everyone is added.
- [ ] Make a role "Accounts" from Assistant with "See sales and earnings" only; give it to someone; as them, see exactly that and nothing else.
- [ ] Try a 21st custom role: refused with the message of J4.
- [ ] As a person in two workspaces, switch from the menu; open a `?w=` link to the other; in a second tab see the banner, and see a form there refused.
- [ ] Create a course with the same code in both workspaces (catalogue): both exist; neither shows the other's courses, people, settings or search results.
- [ ] As a student in two workspaces, open My learning: both courses, each opening in its workspace.
- [ ] Sign in as the superadmin (`npm run superadmin:create -- --email …`); list, filter, create a workspace for an e-mail; change its kind; turn a module on.
- [ ] Suspend a workspace: its member sees "This workspace is suspended". Restore it.
- [ ] Enter a workspace with a reason: the banner shows; change something; leave; its Activity log shows the entry, the change and the exit with your name.
- [ ] Open the address shown in the switcher's panel on your phone. Sign in as a new student with a code. Look at every page: whose name is on it? Close the browser, open it again: you are still in.
- [ ] Open another workspace's address in the same browser: you have to sign in, and neither page says you use the other.
- [ ] Make IDs for three students, print the sheet, and sign in with one of them on a computer marked as shared. Take a test and hand it in. Press Back: the next student cannot see anything of the last.
- [ ] Type a wrong PIN five times: that ID is locked, another is not. Give it a new PIN: it opens at once.
- [ ] Sign in to your own address as the Owner: you see what your students see. **Open your teaching desk** brings you back.
- [ ] As someone with the Front desk role: add a student, give a new PIN; try to make someone a Teacher (not offered) and to change an Admin (no buttons).
- [ ] Remove a teacher who has a course and a test: choose who takes over; that person sees both.
- [ ] Mistype a student's e-mail, then move them to the right one: their progress is still there.
- [ ] As the superadmin, ask for a transfer; the owner's e-mail comes; **Keep my workspace** cancels it.
- [ ] Every new screen opens read-only, edits in modals, opens rows in side panels, uses no pills to choose (04-UX), and fits a 1366×768 laptop and a 360×800 phone without needless scrolling.
- [ ] the grep of §T2 prints nothing.
- [ ] `npm run check`, `npm run test:integration`, `npm run build`, `npm run check:bundle` and the browser suite pass; the load run meets the bar.

## 18. Risks

| Risk | Mitigation |
|---|---|
| A query path the plugin does not see leaks across workspaces | Fail closed; hand fixes listed; the isolation suite over every DAL export with a guard for new ones; no raw collection access (0 today), checked by a test |
| A cached function is filled again outside the request and loses its scope | Cached readers take the workspace and use `withWorkspace`; the resolver throws inside `'use cache'` |
| Context lost in a transaction or a job | ALS survives `connection.transaction` callbacks (tested); jobs run in `withWorkspace` from the payload |
| The viewer read grows from one query to four | One parallel round; measured in T10 against the bar |
| A stale tab acts in the wrong workspace | `$ws` refusal and the broadcast banner; records of the other workspace are not found anyway |
| Per-membership scope limits a Dean who also teaches to their school | Accepted (01 §7.4); a second scope per role only if a customer needs it (§19 Q6) |
| Invitation spam from free workspaces | Limits by kind (§11); the superadmin can suspend |
| The superadmin's power | Reason, one hour, banner, audit; the flag only from the database |
| The test server runs M19 code on old data | It is not deployed until the owner says (§13, Q3) |
| A place that looks for a teacher by `viewer.id` is missed, and a student's month-long session has power | One id (`staffId`) instead of a rule to remember; a test that reads the source; the Owner walked through every teacher's function at their own address (§15.2) |
| The address is not reachable: no wildcard name or certificate | §13; the deploy checks `https://<a workspace>.<SITE_DOMAIN>/api/health` before anything else |
| A student's code goes to spam | Codes from one steady address with SPF, DKIM and DMARC (M26); an ID and a PIN as the way round; LCH-09 gives each workspace its own record |
| Two hosts double the paths to test | One set of pages and functions; the host decides only the viewer, the top of the menu and the sign-in |
| T4 is one large commit | It is one change: nothing may run outside a workspace. It is reviewed against §T4's list and proved by the suites |

## 19. Open questions

| # | Question | For | Recommendation | Blocks |
|---|---|---|---|---|
| Q1 | The switcher at the top of the menu and the superadmin's banner change the shell. Approve a mock-up before they are built? | @owner | Settled 17 Dec 2026: the switcher in a panel of its own with the school artwork, and both banners (light orange for another tab, black for the superadmin) under the top bar | — |
| Q2 | Should a workspace's kind also be choosable at sign-up ("I teach on my own / I run an institute / a university")? | @owner | No: every self-serve workspace starts Individual (01 §6.2); Institute and University are set by the superadmin on request, which also lifts the invitation limits | — |
| Q3 | When may the test server's database and storage bucket be wiped and reseeded with the neutral seed? | @owner | At the first deploy of M19, during a quiet hour, after the owner's word | deploying M19 |
| Q4 | Who updates the student app (a separate project) for the workspace in its token and the workspace switch? | @owner | The app's maintainer, after T7; until then the app keeps working with the most recently used workspace | the app's release |
| Q5 | The daily invitation limits: 100 for Individual, 10,000 for Institute and University? | @owner | Yes, and the superadmin can change a workspace's kind to lift it | T8 |
| Q6 | One scope per membership (01 §7.4), or a scope per role? | @owner | One per membership now; revisit if a university asks for a Dean who teaches across schools | — |
| Q7 | Show the superadmin's name or "Platform support" to members on changes made during an entry? | @owner | "Platform support" on screens, the superadmin's account in the activity log | T9 |
| Q8 | The repository and its folder still carry the old customer's name (the GitHub repository and the local folder). Rename them? | @owner | Yes, when convenient; renaming the GitHub repository keeps a redirect, and the test server's deploy must be pointed at the new name | — |
| Q9 | A standalone test is its owners' alone, so an Admin no longer sees or edits a teacher's. Keep? | @owner | Settled 17 Dec 2026: `tests.manage`, helpers and a shared question bank, in M20b (TST-03) | — |
| Q10 | "Forgot your password?" said whether an e-mail is registered. Answer the same either way? | @dev | Settled 17 Dec 2026: yes, done | — |
| Q11 | How do the student's sign-in, home with courses, home with only tests, "Choose your school", the choice at creation, the ID sheet and the address in the switcher's panel look? | @owner | Mock-ups shown before T7b's last step; its first four steps need no screen | T7b step 5 |
| Q12 | Which domain carries the addresses? (With Q-P4, the platform's own domain, and M25 Q3, whether addresses use a second one) | @owner | Buy the platform's domain now: it is the one cost of free addresses, about Rs 1,000 a year for a `.com` (price not checked), and the free certificate then covers them. For the test server until then: a wildcard record `*.lms` and certificates from Caddy | students signing in anywhere but this computer |
| Q13 | The proxy in front of the test server: overwrite `X-Forwarded-Host` and set the client's address from `CF-Connecting-IP` (03 §5.3)? | @dev | With the first deploy of T7b. Done with M19b T8: the address since 25 Dec 2026, and since 26 Dec the main server answers only Cloudflare | the limits that count by network |
| Q14 | How long should the student app stay signed in (12 hours today)? | @owner | 30 days, as on the address, when the app's maintainer adds the new sign-in | the app's release |
