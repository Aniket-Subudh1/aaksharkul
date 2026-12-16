# M19 · Workspaces and roles

| | |
|---|---|
| Depends on | M18 (the rendering rules in 02 §6) |
| Requirements | WSP-01 … WSP-13 (01 §12.1) |
| Decisions | D4, D6, D8, D9, D14, D16, D17 (01 §3) |
| Modules | None gated yet. `lib/schemas/modules.ts` is created with the 15 keys, their names on screen and each kind's starting set (01 §6.3); M20 adds the rest of the registry and the gating |
| Permissions | All 22 keys of 01 §7.2 (`lib/schemas/permissions.ts`); the presets of 01 §7.3 |
| Collections | New: `workspaces`, `memberships`, `roles`. Changed: `users` (loses roles and structure fields; gains `superadmin`, `phone`), `auditlogs` (gains `entryId`), `settings` (one per workspace and key), `otps` (gains `purpose`), and every tenant-owned collection (gains `workspaceId`) |
| Routes | New: `(auth)/signup`, `(auth)/switch` (route handler), `(app)/people`, `(app)/people/roles`, `(app)/learning`, `(platform)/platform`, `(platform)/platform/health`. Changed: every page and action (permissions); `proxy.ts`; `/notifications`; `/api/mobile/v1/me` and `/api/mobile/v1/me/workspace` (new). Removed: `(app)/admin/users/**`, `(app)/admin/imports/**`, `(app)/admin/integrations` |
| Packages | — (`happy-dom` stays: `@tiptap/html`'s server renderer needs it) |
| Env vars | Removed: `COURSEWARE_URL`. Added: — |
| Components | Primitives added on first use: `checkbox`, `radio-group` (shadcn/ui, pinned version in 03 §1). Inventory: — (the switcher lives inside `components/app-nav.tsx`) |

## 1. Goal

Today the code serves one customer. After M19 it serves many, safely. Anyone signs up with an e-mailed code and creates a **workspace** with one field, its name. One account can belong to many workspaces and switches between them from the menu. A workspace's Owner adds people by e-mail or CSV with a role, and writes roles of their own from a checklist of permissions. Every record belongs to exactly one workspace, and nothing of one workspace can be read or written from another: one Mongoose plugin adds the workspace to every query, and a query with no workspace in scope fails.

Aniket, as superadmin, lists, creates, suspends and restores workspaces, sets their kind and modules, and can enter any of them with a reason that is written to that workspace's activity log. A learner sees all their courses, from every workspace, on one page.

At the end nothing of the old customer remains: its importer, its labels, its wording, its people's names in comments, and its data.

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| R4 | "we need to make a superadmin then by which we can create a workspace … if a single person then it will be different, if its a university it will be different" | Workspaces with a kind; the superadmin console (T9) |
| R5 | "things should be properly grouped so that we ca give the access of particular thing a user asks for" | Permissions grouped by module; modules stored on the workspace (T3) |
| D4 | "its complete fresh … old things go" | T2 removes the old customer's code and data; no data migration (§13) |
| D6 | "a university admin make a workspace and then he can add any email into it as per there required role which will also be very flexible where he can write his role and permission … person can create his own workspace for his team or for his group of student, and i am superadmin who can view all workspaces and manage each and everything" | Global account, memberships, presets, custom roles, self-serve workspaces, superadmin (T3–T9) |
| D9 | "Instant self-serve" | Sign-up and a workspace in one step (T6) |
| D14 | Free workspaces live on the main site; sub-address and own domain are paid (M25) | The active workspace is in the session; links carry `?w=<slug>` (T7; 02 §8.4, ADR-28) |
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
| WSP-13 | The student app's token carries the workspace; its routes are scoped like the web (T7) |

### Out

| Out | Why |
|---|---|
| Hiding menus, tabs, fields, settings and jobs by module | M20 (SMP-01); M19 only stores the modules |
| A course from one field; the course checklist | M20 (SMP-02, SMP-03) |
| The workspace's name, logo and settings screen | M20 (SMP-09), where Settings becomes one page (UX-11) |
| Selling, public pages, the phone at checkout | M21 |
| A workspace found by its address | M25 (SIT-03) |
| Per-workspace limits for fairness | M26 (LCH-06); M19 has only anti-abuse limits (§11) |
| Deleting a workspace; exporting or erasing a person's data | Suspension only (01 §6.1); erasure is M26 (LCH-04) |
| A database per workspace, SSO | 01 §10.2 |
| Changing the student app itself (a separate project) | The API changes here; the app follows (§19 Q4) |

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

### J3 · A person invited by e-mail

- **New to the platform:** the e-mail "Asha invited you to Asha's Physics Classes on Aaksharkul" has **Accept invitation**. It opens the page that sets a password, now asking **Your name** and **Password**, then signs them in to that workspace.
- **Already has an account:** the e-mail "You were added to Asha's Physics Classes" links to the workspace (`?w=asha-physics`). It also appears in their switcher, unless they are only a student there (01 §7.6).

### J4 · The Owner writes a role (4 entries)

1. **People** → tab **Roles**: the presets (Owner, Admin, Teacher, Assistant, Student, plus Support, Dean, Head of department where the kind has them) and custom roles, each with "who it is for" and the number of people. Main button **New role**.
2. **New role** opens a modal, step 1 of 2: **Start from** (1), radio buttons of the presets; **Name** (2), for example "Accounts"; **Who it is for** (3), one line. Button **Next**.
3. Step 2 of 2: **What people with this role can do**, checkboxes grouped under the modules that are on, each with its words from 01 §7.2; the starting preset's boxes are ticked. The person unticks or ticks (4). Button **Create role**.
4. A row opens the role in a side panel: its permissions, read-only, and **Edit** (custom roles only), **Delete** (only when nobody holds it; otherwise "4 people have this role. Give them another role first.").
5. At 20 custom roles **New role** is replaced by "A workspace can have 20 roles of its own."

### J5 · Changing a person's roles

A row on **People** opens the person in a side panel: name, e-mail, roles, scope, the workspace's details about them (only fields whose module is on), status. **Edit roles** opens a modal with checkboxes of roles (and, when the kind allows a scope, the scope pickers). Other actions: **Send password reset link** (`members.reset`), **Suspend in this workspace** and **Restore** (`members.manage`), **Remove from workspace** (confirm: "Remove Ravi from Asha's Physics Classes? Their submissions and marks stay. They lose access now." Button **Remove Ravi**). The Owner also sees **Make owner** (confirm with their password; they become Admin).

### J6 · Switching workspace

- The top of the menu shows the current workspace's name. Clicking it opens a menu: the person's workspaces (most recently used first; workspaces where they are only a student are not listed), then **Create a workspace** (a one-field modal, as J1 step 3), then **My learning**.
- A link with `?w=asha-physics` opens straight in that workspace. If the person is not a member: page "You are not a member of Asha's Physics Classes. Ask its owner to add you." with a link to their own workspaces.
- If another tab is still showing the workspace the person left, it shows a banner "You switched to Ravi's Coding Club in another tab." with **Go to Ravi's Coding Club** and **Switch back**. A form submitted from that tab is refused: "This page belongs to another workspace. Reload it to continue."

### J7 · A learner

**My learning** (`/learning`) lists every course they are enrolled in, in every workspace: title, workspace name and progress. Opening one opens its workspace. Empty: "Courses you join will appear here."

### J8 · The superadmin

1. `/platform`, tab **Workspaces**: name, kind, status label, members, courses, created. Search and filters by kind and status. Main button **New workspace**.
2. **New workspace** opens a modal: **Name** (1), **Kind** (2) as radio buttons (Individual, Institute, University, each with one line), **Owner's e-mail** (3). Button **Create workspace**. The owner gets an invitation.
3. A row opens the workspace in a side panel: slug, kind, modules, status, owner, created, members, courses. Actions:
   - **Change kind**: a modal with the three kinds; "The modules will be set to this kind's starting set. You can change them after."
   - **Modules**: a modal with one checkbox per module and its line from 01 §6.3; Courses is always on.
   - **Suspend**: a modal with **Reason** (text area). "Its members cannot use it and its public pages are hidden until you restore it." Button **Suspend workspace**. **Restore** reverses it.
   - **Enter workspace**: a modal with **Reason**. Button **Enter Asha's Physics Classes**. Inside, every page shows the banner "You are inside Asha's Physics Classes as the platform's superadmin. This visit is recorded." with **Leave**. The visit ends after an hour.
4. Tab **Health**: queues, waiting and failed jobs, with **Retry** on a failed job.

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
| `ownerId` | ObjectId → users | yes | — | holds the Owner preset in this workspace |
| `createdBy` | ObjectId → users | yes | — | the owner, or the superadmin who made it |
| `createdAt`, `updatedAt` | Date | yes | timestamps | |

Indexes: `{ slug: 1 }` unique (switch, `?w=`); `{ status: 1, _id: -1 }` (console list, sweeps); `{ kind: 1, _id: -1 }` (console filter); `{ ownerId: 1 }` (an account's own workspaces); text `{ name: 'text', slug: 'text' }` (console search).

### 5.2 `memberships` (plugin; new, `lib/models/membership.ts`)

| Field | Type | Required | Default | Limits and meaning |
|---|---|---|---|---|
| `workspaceId` | ObjectId | yes | plugin | |
| `userId` | ObjectId → users | yes | — | |
| `name`, `email` | String | yes | copied from the account | kept in step when the account changes its name (§8.2) so People can search and sort without a join |
| `roleIds` | [ObjectId → roles] | yes | — | 0–5 roles; empty only for a candidate |
| `candidate` | Boolean | yes | `false` | let in by a test link (01 §14); holds no roles; not listed on People by default |
| `scope` | `{ schoolIds, departmentIds, batchIds }` of [ObjectId] | yes | all empty | at most 20 ids each; all empty means the whole workspace (01 §7.4) |
| `status` | String | yes | `'active'` | `active` · `suspended` (in this workspace only) |
| `rollNo`, `employeeId` | String | no | — | trimmed, up to 30; asked only when `structure` is on |
| `departmentId`, `programId`, `batchId` | ObjectId | no | — | asked only when `structure` is on |
| `section` | String | no | — | up to 10 |
| `lastUsedAt` | Date | yes | now | set when the person switches to this workspace; orders the switcher |
| `addedBy` | ObjectId → users | yes | — | |
| timestamps | | | | |

Indexes: `{ workspaceId: 1, userId: 1 }` unique (the viewer read, every request); `{ userId: 1, lastUsedAt: -1 }` (the switcher, My learning, sign-in: an account's own memberships across workspaces); `{ workspaceId: 1, rollNo: 1 }` unique partial on string; `{ workspaceId: 1, employeeId: 1 }` unique partial on string; `{ workspaceId: 1, _id: -1 }` (People, newest first); `{ workspaceId: 1, roleIds: 1 }` (people per role, "role in use"); `{ workspaceId: 1, departmentId: 1 }`; `{ workspaceId: 1, batchId: 1, section: 1 }`; text `{ workspaceId: 1, name: 'text', email: 'text', rollNo: 'text' }` (People search; a text index with an equality prefix needs the workspace in every search, which the plugin gives).

Invariants: exactly one membership per account and workspace; the workspace's `ownerId` has a membership holding the Owner role; a candidate has `roleIds: []`.

### 5.3 `roles` (plugin; new, `lib/models/role.ts`)

| Field | Type | Required | Default | Limits and meaning |
|---|---|---|---|---|
| `workspaceId` | ObjectId | yes | plugin | |
| `preset` | String | no | — | `owner` · `admin` · `teacher` · `assistant` · `student` · `support` · `dean` · `hod` for a preset; absent for a custom role |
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
- Added: `superadmin: Boolean` (required, default `false`; set only by `scripts/create-superadmin.ts`, never by a screen); `phone: String` (optional; digits with country code, for example `+919812345678`; asked at checkout in M21).
- Kept: `name`, `email` (unique on the platform), `status` (`invited` · `active` · `disabled`; `disabled` is set only by the superadmin and ends every membership's access), `passwordHash`, `sessionVersion`, `github`, `lastLoginAt`.
- Indexes: `{ email: 1 }` unique; `{ 'github.id': 1 }` unique partial; `{ superadmin: 1 }` partial on `true`.

**`auditlogs`** (platform-wide, built in T4): gains `workspaceId` (the workspace the entry happened in, or null for the account's own events, such as a password set or a GitHub account linked) and, from T9, `entryId` (the audit row of the superadmin's entry, on every row written during that visit). `writeAudit` stamps the workspace in scope; the activity log reads only its workspace's entries. Indexes lead with `workspaceId` (`{ workspaceId, at }`, `{ workspaceId, entity, entityId, at }`, `{ workspaceId, entity, at }`, `{ workspaceId, actorId, at }`), plus `{ offeringId, at }`. Still append-only.

**`settings`** (plugin): `_id` becomes an ObjectId; `key` (the old `_id`, same enum) is a field; `{ workspaceId: 1, key: 1 }` unique. A workspace without a document for a key reads the code's defaults, as today.

**`otps`** (platform-wide): gains `purpose: 'guest' | 'signup'` (required); `linkId` becomes required only for `guest`; the unique index becomes `{ email: 1, purpose: 1, linkId: 1 }`. For `signup` it also stores `passwordHash` (argon2id of the chosen password; the code's own hash is HMAC as today), so the password is never kept in clear while the code is pending, and `sentAt` (as built in T6): a code works 10 minutes from `sentAt` while the row lives an hour (`expiresAt`), so "Send a new code" needs nothing typed again.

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
| user | e-mail; roll number; employee id; GitHub id | e-mail and GitHub id platform-wide; roll number and employee id move to `memberships`, per workspace |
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

Starting sets (01 §6.3): Individual `core, assessments, live, tests, store`; Institute `core, assessments, live, tests, store, batches`; University `core, assessments, live, tests, batches, structure`. "On request" modules start off.

### 6.2 `lib/schemas/permissions.ts`

```ts
export const PERMISSIONS = {
  'workspace.settings': { module: 'core', label: "Change the workspace's name, logo and settings" },
  // … every key of 01 §7.2, in its order, with its module and its words on screen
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

The superadmin console uses `platformAction(input, run)` and `requirePlatform()`, which pass only for `viewer.superadmin` and run nothing in a workspace scope.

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

### 6.6 Presets by kind (01 §7.3)

| Preset | Individual | Institute | University | Scope |
|---|---|---|---|---|
| Owner, Admin, Teacher, Assistant, Student | yes | yes | yes | — |
| Support | — | yes | yes | — |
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
- **Add people** modal: e-mail text area (one per line), role radio buttons (dropdown above six roles); 2 fields (UX-05).
- **Import from a file** modal: drop area (UX-15); errors per row inside the modal (UX-19).
- **Edit roles** modal: checkboxes of roles; scope pickers (search with checkboxes, UX-15) only when the kind has scoped presets and the owning module is on.
- **Edit details** modal: roll number, employee id, department, programme, batch, section — only fields whose module is on; in M19, with `structure` on, all six (UX-05).
- Region: **live** (membership status and roles are access facts, D1).
- Empty: "Only you are here. Add the people who teach or learn with you." with **Add people** (UX-28).
- Errors: an e-mail line that is not an address — "Line 3: 'ravi@' is not an e-mail address."; over 50 lines — "Add up to 50 at a time, or import a file."

### 7.4 `/people/roles` — `(app)`, `members.view` to see, `roles.manage` to change

- The **Roles** tab: list of roles (name, who it is for, people), presets first.
- A row opens the role in a side panel: permissions grouped by module, read-only; **Edit** and **Delete** for custom roles (`roles.manage`).
- **New role** and **Edit role**: one large modal in two steps (UX-05): step 1 radio buttons **Start from**, text boxes **Name** and **Who it is for**; step 2 checkboxes grouped by module, only modules that are on.
- Region: pre-loadable (roles change only through actions; no record).

### 7.5 `/learning` — `(app)`, `'account'`

- Page: cards of the viewer's enrolled courses across workspaces, a page at a time, newest activity first: title, workspace name, progress. A card links to `/switch?w=<slug>&next=/courses/<offeringId>`.
- Region: **live** (progress is a record).
- Menu: **My learning** appears for anyone enrolled anywhere. After sign-in, a person whose every membership is Student lands here.

### 7.6 `/notifications` and the bell — `(app)`

M19 changes only what they read: the viewer's notifications from every workspace, each link carrying `?w=` so it opens in its workspace. The bell's panel and the page's new shape are M20 (UX-13). Region stays as today.

### 7.7 `(platform)/platform` — superadmin only

- Own layout without the workspace menu; title **Platform**; tabs **Workspaces** and **Health**.
- **Workspaces**: list, a page at a time (04-UX §4); search; **Kind** and **Status** dropdowns; columns name, kind, status label, members, courses, created (UX-23). Main button **New workspace** (modal: text box, radio buttons, e-mail box; 3 fields).
- A row opens the side panel of J8 step 3, address `/platform?workspace=<id>`. **Change kind** (radio modal), **Modules** (checkbox modal), **Suspend** (text area modal with a confirm-style button, UX-27), **Restore** (small confirm), **Enter workspace** (text area modal).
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

The workspace switcher sits at the top of the menu (J6); the shell changes only there and in the banner (§19 Q1).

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

- `SessionData = { uid: string; sv: number; ws?: string; entry?: { id: string; ws: string; at: number } }`.
- `readViewer()` (still `'use cache: private'`, 02 §6.2): one round of parallel reads — the account; the workspace `ws` (or, when absent, the account's most recently used membership's workspace); the membership in it; all roles of that workspace (at most 28 documents). Then:
  - account missing, not active, or `sv` differs → `null`;
  - workspace suspended → viewer with `workspace: null` and `suspended: { name }` (the page says "This workspace is suspended. Contact the platform's support." and offers the switcher);
  - superadmin with an `entry` for this `ws` younger than one hour → viewer with every permission and `entryId`;
  - no active membership → viewer with `workspace: null`.
- `Viewer = { id, name, email, superadmin, workspace: { id, slug, name, kind, modules } | null, membership: { id, candidate, scope, roleIds } | null, permissions: ReadonlySet<Permission>, entryId?: string, suspended?: { name } }`.
- `can(viewer, permission, where?: { schoolId?, departmentId?, batchId? })` and `scopeFilter(viewer, permission)` in `lib/auth/access.ts`.
- `requireViewer({ can })`: no viewer → `/login`; `can` not met → `/home`; `'member'` without a workspace → `/signup?step=workspace` (or `/learning` if enrolled elsewhere).
- Sign-in (`passwordSignIn`) sets `ws` to the most recently used membership.
- Changing one's name (profile) updates `name` on every own membership through a DAL function in the `acrossWorkspaces` allow-list.
- **Mobile token** (`lib/mobile/session.ts:21-25`): `{ purpose: 'mobile', uid, sv, ws, jti, exp }`; `readMobileToken` builds the same viewer with that `ws`.

### 8.3 `action()` (T5)

`action({ input, can }, run)`:

1. read the viewer; none → `UNAUTHENTICATED`;
2. if the input is `FormData` with a `$ws` field that differs from `viewer.workspace.id` → `CONFLICT`, "This page belongs to another workspace. Reload it to continue." (`ActionForm` adds `$ws` from `document.documentElement.dataset.ws`, which the menu sets when it renders);
3. check `can` → `FORBIDDEN`;
4. expire `cacheTags.screens(viewer.id)` (unchanged);
5. parse; run inside `withWorkspace(viewer.workspace.id, run, { userId, entryId })`; an `'account'` action runs without a scope.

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

### 8.5 Actions

All inputs are Zod schemas in `lib/schemas/workspace.ts`. Each writes the audit entry named.

| Action | File | `can` | Input | Does | Audit |
|---|---|---|---|---|---|
| `startSignup` | `app/(auth)/signup/actions.ts` (public) | — | `{ name, email, password }` | limits (§11); hashes the password; stores an `otps` row `signup`; queues the code e-mail (or "you already have an account") | — |
| `confirmSignup` | same (public) | — | `{ otpId, code }` | checks the code (5 tries); creates or finishes the account; signs in | — |
| `createWorkspace` | same, and the switcher's modal | `'account'` | `{ name }` | limit 5 a day per account; slug; the workspace, its presets, the Owner membership, in one transaction; sets `ws` | `workspace.create` |
| `addMembers` | `app/(app)/people/actions.ts` | `members.manage` | `{ emails: string (≤ 50 lines), roleId }` | finds or creates accounts (`invited`), memberships; queues e-mails | `member.add` per person |
| `importMembers` | same | `members.manage` | `{ file }` (≤ 5,000 rows; Individual ≤ 500, §11) | all or nothing, row errors (`csvRejected`); `bulkWrite` in a transaction; e-mails by `fanout` | `member.import` with the count |
| `changeMemberRoles` | same | `members.manage` | `{ memberId, roleIds, scope }` | Owner role only via transfer; at least one role; scope only for scoped presets | `member.roles` before/after |
| `changeMemberDetails` | same | `members.manage` | `{ memberId, rollNo?, employeeId?, departmentId?, programId?, batchId?, section? }` | unique per workspace | `member.details` |
| `setMemberStatus` | same | `members.manage` | `{ memberId, status }` | not the Owner | `member.status` |
| `removeMember` | same | `members.manage` | `{ memberId }` | not the Owner; deletes the membership; enrolments become `dropped`; records stay | `member.remove` |
| `sendMemberReset` | same | `members.reset` | `{ memberId }` | `queueResetLink`; limit 3 an hour per person | — |
| `transferOwnership` | same | Owner only | `{ memberId, password }` | password checked; swaps Owner and Admin; `ownerId` | `workspace.owner` |
| `saveRole` | `app/(app)/people/roles/actions.ts` | `roles.manage` | `{ roleId?, basedOn, name, description, permissions }` | ≤ 20 custom; permissions of modules that are on | `role.save` |
| `deleteRole` | same | `roles.manage` | `{ roleId }` | refused while held | `role.delete` |
| `switchWorkspace` | `(auth)/switch/route.ts` | signed in | `?w=&next=` | §7.2 | — |
| `platformCreateWorkspace` | `app/(platform)/platform/actions.ts` | superadmin | `{ name, kind, ownerEmail }` | as `createWorkspace` plus the owner's invitation | `workspace.create` |
| `platformSetKind` | same | superadmin | `{ workspaceId, kind }` | modules to the kind's set; adds missing presets | `workspace.kind` |
| `platformSetModules` | same | superadmin | `{ workspaceId, modules }` | `core` stays | `workspace.modules` |
| `platformSuspend`, `platformRestore` | same | superadmin | `{ workspaceId, reason }` / `{ workspaceId }` | status; expires the public tags (M21) | `workspace.suspend` / `workspace.restore` |
| `platformEnter`, `platformLeave` | same | superadmin | `{ workspaceId, reason }` / — | writes the entry row; session `entry`; redirect `/home` · clears it; redirect `/platform` | `workspace.enter` / `workspace.leave` |
| `platformRetryJob` | same | superadmin | `{ queue, jobId }` | moved from the integrations page | — |

Errors: `VALIDATION` with field errors; `CONFLICT` "That workspace address is taken." (never shown for generated slugs: a suffix is added), "Ravi is already a member."; `FORBIDDEN`; `RATE_LIMITED` "Too many tries. Wait a few minutes."; `NOT_FOUND`.

Cache tags expired: the actor's `screens` tag always (02 §6.2); none server-side except `settings:<ws>:*` and the M21 public tags on suspension. Membership, role and workspace reads are never cached (02 §6.3).

### 8.6 Mobile routes (T7)

- `POST /api/mobile/v1/auth/sign-in`: the token's `ws` is the most recently used membership where the person learns.
- `GET /api/mobile/v1/me`: adds `workspace: { slug, name }` and `workspaces: [{ slug, name }]` (where they learn).
- `POST /api/mobile/v1/me/workspace` `{ slug }`: checks the membership, revokes the old `jti`, answers a new token for that workspace.
- Notifications and the unread count are those of the token's workspace; a test link of another workspace is `404`, as the app could not open its test.

### 8.7 Jobs (T4)

- `lib/queue.ts` stamps `workspaceId` on every job added inside a workspace (its queues are a `Queue` subclass whose `add` and `addBulk` read the scope); the payload schemas in `lib/schemas/jobs.ts` stay as they are. A job added outside one (a sign-in code's e-mail, a scheduler's run) carries none.
- Each worker runs a job in the workspace it carries (`inJobWorkspace`, `lib/tenancy.ts`).
- Job ids stay built from record ids, which are unique on the platform, joined with `-` (BullMQ refuses `:` in a custom id: `node_modules/bullmq/dist/cjs/classes/job.js:912`).
- A scheduler's run carries no workspace: it reads the platform-wide `workspaces` (no escape needed) and adds one job per active workspace, `<name>-<workspaceId>-<timestamp>` (`forEachWorkspace`); the existing per-run work happens inside that job.
- Platform jobs, such as M21's weekly payout batch, run with no workspace from files allow-listed in 02 §7.4.

## 9. Integrations

No vendor API changes. What changes is how a callback finds its workspace (T4):

| Callback | Finds its workspace by |
|---|---|
| LiveKit webhook (`app/api/webhooks/live/**`) | the room name `<workspaceId>-<sessionId>`; a room made before M19 does not exist (fresh database) |
| GitHub webhook (`app/api/webhooks/github/**`) | `Project.find({ 'repo.owner', 'repo.name' }, { workspaceId: 1 })` across workspaces; a job per match |
| GitHub OAuth callback (`app/api/auth/github/callback`) | the account (platform-wide `github` link); no workspace |
| Test link `/t/[token]` | `TestLink.findOne({ token }, { workspaceId: 1 })` across workspaces; a guest becomes a candidate member |
| Meeting guest link `/m/[token]` | the workspace id sealed into the link (`lib/auth/meeting-link.ts`) |
| Certificate check `/v/[code]` | `Submission.findOne({ certificateCode }, { workspaceId: 1 })` across workspaces |

E-mail templates for sign-up, invitation and "added to" are pure functions in `lib/domain/email-templates.ts`.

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

### 10.2 Permissions — `lib/domain/permissions.ts`

`permissionsOf(roles, modules)`: union; presets from `PRESETS`; filtered by module.

| Roles | Modules | Permissions |
|---|---|---|
| Owner | Individual set | the 15 permissions of core, live, tests and store |
| Admin | University set | all of its modules' permissions except `store.payouts` (store is off: none of store) |
| Teacher | Individual set | `courses.create`, `meetings.host`, `tests.create` |
| Teacher + custom "Accounts" (`store.sales`) | Individual set | Teacher's plus `store.sales` |
| custom with `evaluation.view` | Individual set (no evaluation) | — |
| Student | any | — |
| candidate | any | — |

`inScope(scope, where)`: empty scope → true; a department in `departmentIds`, or its school in `schoolIds`, or the batch in `batchIds` → true; else false.

### 10.3 The switcher's list — `visibleInSwitcher(membership, rolesById)`

False for a candidate, and when every role is the Student preset; true otherwise.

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
  | `member-reset` | membership | 3 an hour |

  An Individual workspace may import at most 500 rows at once; the superadmin sets the kind that lifts it. Invitation e-mails carry a workspace name chosen by a stranger, so these limits keep the platform from being used to send spam.
- **Superadmin:** the flag is set only by `scripts/create-superadmin.ts` with database access; an entry needs a reason, lasts at most an hour, shows a banner and marks every audit row; leaving is recorded.
- **Owner:** one per workspace; transfer needs the owner's password; the Owner cannot be removed, suspended or demoted.
- **Switch:** `next` must be a same-site path; switching changes only which of one's own workspaces is active.
- **Stale tabs:** `$ws` check in `action()`; banner through `BroadcastChannel`.
- **Accounts across workspaces:** a workspace can suspend or remove a membership; only the superadmin can disable an account. "Sign out everywhere" stays a person's own action (profile) and the superadmin's.
- **Personal data:** a workspace sees its members' name and e-mail, and the details it keeps; never their other workspaces. The phone (M21) is never shown to a workspace.

## 12. Performance and cost

- **Every request** reads the viewer in one round of four parallel indexed reads (account by id, workspace by id, membership by `{ workspaceId, userId }`, the workspace's roles); today it is one read. With the database beside the app that is under 2 ms. Nothing of it is cached on the server (D1).
- **Queries** gain an equality on `workspaceId`; lists of a workspace use indexes that lead with it (§5.6); counts replacing `estimatedDocumentCount` read an index range of one workspace.
- **Sweeps** read active workspace ids in pages of 500 and enqueue one job each, instead of one job for the whole database.
- **Bar:** `tests/load` on the load database spread over 221 workspaces (§15.4) holds 300 requests a second under an 800 ms p95, as M18 measured on one (T10).
- **Cost:** no new service. Storage of the new collections is small (a membership is about 300 bytes; 30,000 members ≈ 9 MB).

## 13. Migration and rollout

- **No data migration.** The old customer's data goes (D4). Local and test databases are dropped and reseeded (`npm run db:indexes` then `npm run db:seed`). The seed makes neutral demo data: an Individual workspace with a teacher, a course and students; an Institute; a University with structure; e-mails at `example.test`.
- **The test server's database** (Atlas `test`) and its storage bucket keep the old data until **the owner says to wipe them** (§19 Q3). Code from M19 does not run on that data: its documents have no `workspaceId`.
- **Order:** T2 → T3 → T4 → T5 → T6 → T7 → T8 → T9 → T10. Each task leaves `npm run check` and `npm run test:integration` green; the browser suite is green again from T6 (sign-up and seed accounts).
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
| T8 | People and Roles | `app/(app)/people/**`, `lib/data/{members,roles}.ts`; `components/ui/{checkbox,radio-group}.tsx`; `app/(app)/admin/users/**` deleted | J2, J4, J5 pass; both tabs checked by hand against 04-UX (M20 adds them to the automated check) | `M19(people)` |
| T9 | The superadmin console | `app/(platform)/**`, `lib/data/platform.ts`, `scripts/create-superadmin.ts` (replaces `create-admin.ts`), the banner in `app/(app)/layout.tsx` (after Q1), `app/(app)/admin/integrations` deleted | J8 passes; entries in the audit log | `M19(platform)` |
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
3. `lib/data/workspaces.ts` `createWorkspaceFor(owner, name, kind)` makes the workspace, its kind's presets and the Owner's membership in one transaction, retrying the address with a suffix; T9's console uses it with another kind. `createWorkspace` answers `{ next: '/switch?w=…&next=/home' }`, opened as a page load (§7.2).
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

### T8 · People and Roles

Vendor `checkbox` and `radio-group` from shadcn/ui at the pinned version (03 §6.3) in this commit. Check `/people` and `/people/roles` by hand against 04-UX; the automated check (`tests/e2e/ux.spec.ts`) arrives in M20 and includes them.

### T10 · Isolation

§15.2 and §15.4.

## 15. Tests

### 15.1 Unit (with the vectors of §10)

- `lib/domain/workspace.test.ts`: §10.1.
- `lib/domain/permissions.test.ts`: §10.2, `inScope`, `visibleInSwitcher`.
- `lib/models/tenant.test.ts`: every model scoped or platform-wide; unique indexes lead with `workspaceId` or are in `GLOBAL_UNIQUE`.
- `lib/tenancy.test.ts`: `withWorkspace` nests and restores; `currentScope()` with none throws `NoWorkspace`; the allow-list of `acrossWorkspaces` callers.
- `lib/action.test.ts`: a `$ws` mismatch is `CONFLICT`; `can` is required (type test); a permission missing is `FORBIDDEN`; run sees the scope.
- `lib/domain/email-templates.test.ts`: the four new e-mails.

### 15.2 Integration (MongoDB, Redis on 6379)

- **Isolation** (`tests/integration/isolation.test.ts`): builds workspaces A and B with the same course codes, department codes, roll numbers, role names and the same account as a member of both (Teacher in A, Student in B). For **every exported function of `lib/data/*.ts`** it calls the function as the A member and checks that no id from B appears; with B's record ids it gets `notFound` or nothing. A guard fails when a DAL export has no entry in the test's table.
- **No scope:** each model's `find`, `countDocuments`, `aggregate`, `insertMany`, `bulkWrite`, `updateOne` with upsert, and `save` throw `NoWorkspace` outside a scope.
- **Permissions** (`tests/integration/permissions.test.ts`): a custom role with only `store.sales` passes exactly the actions gated by it and fails the rest; a candidate gets `NOT_FOUND` or `FORBIDDEN` from every member action except the test flow; a Head of department passes `courses.manage` in their department and fails in another.
- **Sign-up:** code expiry, five tries, an existing e-mail, an invited account finishing.
- **People:** add 3 (one existing), CSV with errors rejected whole, role in use not deletable, 21st custom role refused, Owner transfer needs the password.
- **Superadmin:** entry writes the audit row; rows during the visit carry `entryId`; after an hour the viewer has no access; suspension refuses members and sweeps skip the workspace.
- **Jobs:** each sweep enqueues one job per active workspace; a job runs in its payload's workspace and cannot read another.
- **Mobile:** the token carries `ws`; `/me/workspace` returns a token for another membership and revokes the old one.

### 15.3 End to end (Playwright)

- J1 with Mailpit reading the code; J2 and J3 (invitation accepted); J4 then a person with "Accounts" sees only what it allows; J6 with two tabs (banner, refused form); J7; J8 including the banner and the activity log.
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
| AC-M19-14 | People, Roles, My learning and the console follow 04-UX: no field open on load, new and edit in modals, row details in side panels, no pills as controls | a person, then M20's automated check |
| AC-M19-15 | No `roles` list or `roles.includes` remains; every action states `can` | command + typecheck |
| AC-M19-16 | The load bar holds on the spread seed | k6 |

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
