# M23 · Institutes

| | |
|---|---|
| Depends on | M19 (workspaces, memberships with `scope.batchIds`, `action({ input, can })`, `can(viewer, permission, { batchId })`, the tenant plugin, per-workspace jobs and storage keys), M20 (the module registry, runs without the university chain, "Add students" by e-mail, the join link per run, quiz steps, `tests/e2e/ux.spec.ts`), M21 (course listing, checkout, enrolment on payment), M22 (the HLS player, expiring links, watermark and device limit; broadcast viewers use it) |
| Requirements | INS-01, INS-02, INS-03, INS-04, INS-05, INS-06 (01-PRODUCT §12.5) |
| Decisions | D1, D3, D4, D5, D6, D10, D11, D12, D13, D15 (01-PRODUCT §3) |
| Modules | `batches` built (off · on · on for Individual · Institute · University, 01 §6.3); `live` changed (broadcast for large classes); `assessments` changed (series results, test reminders) |
| Permissions | none added; `batches.manage` (01 §7.2) gets its first use; batch scope applied to `batches.manage`, `courses.manage`, `courses.view`, `members.view`, `members.reset`, `reports.view` |
| Collections | new: `runinvites`, `livequestions`, `seriesresults` · changed: `offerings` (dates; its unique index made partial), `lessons`, `enrollments`, `livesessions`, `attendances`, `assessments` (an index), `memberships`, `notifications` (kinds); `listings` (M21) is written, not changed |
| Routes | new: `app/(app)/batches/page.tsx`, `app/(app)/courses/[offeringId]/results/page.tsx`, `app/(auth)/r/[token]/page.tsx` · changed: the run's Overview, Content, People, Live and Assessments tabs, the class room page `app/(room)/courses/[offeringId]/live/[sessionId]/room/page.tsx`, `app/api/beacon/route.ts`, `app/api/files/[...key]/route.ts`, `app/api/webhooks/live/route.ts` · removed: — |
| Packages | — (the HLS player is M22's) |
| Env vars | — (`LIVEKIT_EGRESS=on` is already required for recording and is now required for broadcast) |
| Components | `broadcast-view` (`BroadcastView`, client boundary: player, hand, question box, beacons; 03 §6.4 client-boundary exception) |

## 1. Goal

A coaching or training institute runs the same course for many groups at once: a morning and an evening batch, a Hindi and an English batch, this year's and next year's. After M23 an Institute workspace creates a **batch** of a course with a name and dates, fills it with the lessons of an earlier batch in one step (the video files are shared, never copied), adds a few thousand students from a CSV file or a join link, and lets a person look after only the batches they are given.

A teacher can then hold a live class for a batch of any size up to 50,000 students. Small classes stay an interactive room as today. A class whose batch has more than 150 students is **broadcast**: the teacher and up to four people brought on stage are in the LiveKit room, and everyone else watches the room as a streaming video from R2 about ten seconds behind, raises a hand, asks a question in writing, and is counted present from what their player reports. Delivery costs about $2 per 1,000 viewer-hours against $4 on the media server at 360p (§12).

Tests become a **test series**: a run whose steps are scheduled tests, sold through M21's checkout like any course or given to a batch, with a results summary per learner (overall percentage over every test, rank, best, trend). Learners are reminded of live classes and tests in the app, on the student app and by one morning e-mail on days that have something. WhatsApp waits for the owner (§19 Q4).

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| R2, D6 | "a university admin make a workspace and then he can add any email into it as per there required role" | Bulk invites land as memberships with the Student role (M19) plus enrolments in the batch |
| R3, R6, D10 | Fewer forms; one box, then a checklist | "New batch" asks a name and two dates, all filled in; copying content is one modal |
| R5 | Access given per request | A membership scoped to batches (M19 `scope.batchIds`) acts only on those batches (§6) |
| R1, D3 | Lakhs of users, cheaply, proved by load tests | Runs up to 50,000 students; every roster read pages; fan-outs move to the worker; a k6 test on a 20,000-student batch (§15) |
| D1 | Records live | Attendance, viewer counts, results and series standings are read live (`await connection()`) |
| D12, D13 | Platform is the seller; 5 % own link, 20 % marketplace | A batch is sold through M21's checkout as its course; an institute's own gateway is §19 Q1 |
| D15 | Free deterrents | Broadcast viewers watch through M22's player: expiring links, watermark, device limit |
| `creator-and-coaching-market.md` §4 | Institutes need batches with dates, live batches, test series without caps; Learnyst caps mock tests at 50/100/200 by plan; Testbook sets the bar at 1,50,000+ mocks | No plan limit on tests or series; a series is a run, and a workspace may have any number (§10.5) |
| same §5 | PW full-year JEE batches Rs 4,500–5,200; Hindi-medium Rs 1,999 against about Rs 4,800 | Hindi and English batches differ in price, so each language is its own course (price lives on the course, M21); batches of one course differ by dates and teachers |
| same §4 | TagMango includes WhatsApp automation; Exly sells WhatsApp pay-per-use | WhatsApp is wanted by institutes; it is the workspace's own cost (01 §10.2) |
| `video-live-and-hosting-cost.md` §3 | LiveKit benchmark, 16 cores: 3,000 viewers of one 720p publisher at 92 % CPU; 150-person video meeting at 85 %; HLS from R2 $0.00065 per viewer-hour (4 s segments); self-hosted SFU $0.004 (360p) and $0.008 (720p) per viewer-hour; plain HLS 10–30 s behind | Classes over 150 students broadcast (§10.3); broadcast uses 2 s segments for about 10 s of delay at $0.0013 of reads per viewer-hour (§12) |
| same §3 | "For a class above a few hundred viewers, send one composed stream through LiveKit Egress to HLS segments on R2 … Students who need to speak can be promoted to WebRTC" | One RoomComposite egress per broadcast; a hand raised, then "Bring on stage" |
| same §3 | Default live video to 360p or 480p on mobile | One 480p rendition at about 0.66 Mbit/s: 0.30 GB an hour, Rs 2.1 at Rs 6.95 per GB (note §1) |
| same §5 | WhatsApp in India: marketing Rs 0.8631, utility Rs 0.115 per message (3P); one marketing message per learner costs more than all infrastructure; SES $0.10 per 1,000 e-mails | E-mail and in-app by default, at most one reminder e-mail per learner per batch per day; WhatsApp only through the workspace's account |
| `payments-tax-and-law-india.md` §8 | Option (c): the teacher's or institute's own gateway, platform bills a fee; no section 52 TCS; suits institutes | §19 Q1 for the owner |
| `product-and-usability-evidence.md` §2 | Cohort courses 53.4 % completion against 41.9 % self-paced (vendor, observational); first two weeks critical; paying learners finish | Batches with dates are the cohort form; reminders cover the first weeks' classes and tests |
| same §2, §6 | Nudges: effects an order of magnitude smaller at scale (Kizilcec 2020); nudge engines out (01 §10.2) | Reminders are factual (time and link), never motivational messages or streaks |
| Research report "Release 2" | P1: decide how institutes pay before building; batches; HLS above a few hundred viewers with stage; test series without caps; WhatsApp utility reminders billed to the workspace | §19 Q1, Q4 |
| LiveKit docs (fetched 16 Dec 2026) | Egress: "at least 4 CPUs and 4 GB of memory" per instance; "RoomComposite egress can use anywhere between 2-6 CPUs"; the Helm notes say each instance records one room at a time. Outputs: `live_playlist_name` "when provided, we'll generate a playlist containing only the last few segments" | One egress instance per concurrent broadcast (§12.3) |
| LiveKit egress source, `pkg/pipeline/sink` (fetched 16 Dec 2026) | Live playlist window `defaultLivePlaylistWindow = 5`; the full playlist is `EVENT` type, never drops a segment, and gets `#EXT-X-ENDLIST` on close; the live playlist is uploaded after each segment | Viewers read the 5-segment live playlist; the recording is an MP4 from the same egress, and the segments are deleted a day later |
| Cloudflare R2 docs (fetched 16 Dec 2026) | 1 write per second per object key; download bandwidth 100 Gbps per account by default, throttled beyond; presigned URLs 1 s to 7 days, reusable, S3 API domain only | Playlists rewritten every 2 s stay under the key limit; 100 Gbps ÷ 0.66 Mbit/s ≈ 150,000 concurrent viewers per account (§12.3) |
| hls.js API docs (fetched) | `liveSyncDurationCount` default 3 target durations behind the live edge | The delay arithmetic of §10.4, if M22's player is hls.js |
| Meta template docs (fetched) | "Template messages are the only type of message that can be sent to WhatsApp users outside of a customer service window"; categories authentication, marketing, utility; templates must be `APPROVED` | A reminder by WhatsApp needs an approved utility template per workspace (§19 Q4) |

Facts from the code:

- A run is `Offering`. Today it requires `termId`, `batchId`, `programId`, `departmentId` (`lib/models/offering.ts:34-41`); M20 makes them optional. Its modules are embedded (`:5-10`, `:53`); its unique index is `{ courseId, termId, batchId, section }` (`:66`).
- `lib/models/batch.ts:3-14` is the **university intake** (programme, start year, sections), used by `createOfferings` (`app/(app)/admin/offerings/actions.ts:62-185`: batch, term, programme, department and curriculum entry at `:64-89`, students found by `User.batchId` at `:115-131`, modules copied from the catalogue course at `:152`). An institute's batch is **not** this model; it is a run. The code never calls a run a "batch" (§19 Q7).
- Lessons hold file keys (`lib/models/lesson.ts:18-32`: `fileKey`, `lowKey`, `frameKey`, `thumbKey`, `attachments[].key`); indexes only `{ offeringId, moduleId, order }` and `{ offeringId, published }` (`:39-40`). A run holds at most 300 lessons (`lib/data/content.ts:18`) and 40 modules (`app/(app)/courses/[offeringId]/content/actions.ts:40`).
- Every lesson file action deletes the old objects at once: `replaceLessonFile` (`content/actions.ts:296-328`), `setLessonThumb` and `clearLessonThumb` (`:330-347`), `removeLessonNote` (`:366-375`), `deleteLesson` (`:393-428`). A key is accepted only under `<purpose>/<this offering>/<this viewer>/` (`:58-76`).
- `/api/files` authorizes a lesson file by the run named in its key (`app/api/files/[...key]/route.ts:74-95`): a copy in another run would be refused.
- The media job writes its result to one lesson by id and file (`worker/jobs/media.ts:47-57`, failure `:95-102`).
- A run holds at most 1,000 enrolments (`MAX_ENROLLMENTS`, `lib/schemas/structure.ts:415`), and several readers load the whole roster on that promise: `listRoster` (`lib/data/classroom.ts:697-709`), `getClassProgress` (`:971-1015`), `getAttendanceSheet` (`lib/data/live.ts:577-591`), `getRecordsGrid` (`lib/data/assessments.ts:1668-1702`).
- Fan-outs run in the request: `tellStudents` (`app/(app)/courses/[offeringId]/live/actions.ts:67-74`), the published-assessment notice (`app/(app)/courses/[offeringId]/assessments/actions.ts:755-762`), results (`lib/data/results.ts:196-202`).
- `finalizeLiveSession` derives attendance for the whole roster in one transaction (`worker/jobs/compute.ts:112-176`; `distinct` at `:130`, one `bulkWrite` at `:169`).
- Presence comes only from the engine's webhooks, for enrolled students (`app/api/webhooks/live/route.ts:25-56`); the live beacon adds focus time to a row the webhook made (`app/api/beacon/route.ts:114-144`), limited to 120 beacons per 10 minutes per person (`:157-163`).
- The live adapter records with one RoomComposite egress to MP4 (`lib/integrations/live.ts:183-207`); recordings are a bounded array on the session (`lib/models/live-session.ts:72-83`, `MAX_RECORDINGS = 20`). Every student may publish a camera (`lib/integrations/live.ts:74-84`).
- Installed `livekit-server-sdk` 2.19.1 accepts `EncodedOutputs { file?, stream?, segments?, images? }` in `startRoomCompositeEgress` (`node_modules/livekit-server-sdk/dist/EgressClient.d.ts:85-90`, `:113`); `@livekit/protocol` 1.51.0 defines `SegmentedFileOutput { protocol, filenamePrefix, playlistName, livePlaylistName, segmentDuration, filenameSuffix, disableManifest, output }` (`node_modules/@livekit/protocol/src/gen/livekit_egress_pb.d.ts:923`), `HLS_PROTOCOL = 1`, `EncodingOptions` (width default 1920, height 1080, framerate 30, video bitrate 4500, audio 128, `keyFrameInterval` "segment duration for segmented output") and `EgressInfo.segmentResults`.
- Notices: `notify()` inserts in-app rows in chunks of 1,000 and queues push in jobs of 500 (`lib/data/notify.ts:10-28`); 16 kinds (`lib/models/notification.ts:4-22`). E-mail fan-out pages users 500 at a time with per-recipient job ids (`worker/jobs/mail.ts:98-110`). The 24-hour due reminder runs in the hourly sweep (`worker/jobs/compute.ts:242-279`).
- Tests: a course assessment belongs to a run (`lib/models/assessment.ts:146`); a run holds at most 200 (`ASSESSMENT_LIMITS.perOffering`, `lib/schemas/assessment.ts:91`); `testStats` writes `rank` and `percentile` on each counted attempt (`worker/jobs/compute.ts:516-541`). Standalone tests reach outsiders through `TestLink` and `TestGrant` (`lib/models/test-link.ts:6-25`, `lib/models/test-grant.ts:4-13`).
- CSV: `readCsv(text, maxRows)` takes a row limit (`lib/domain/csv.ts:17-47`, default 5,000 at `:13`); files post inside the action up to 2 MB (`lib/schemas/structure.ts:99-102`, `next.config.ts` `bodySizeLimit: '2mb'`); imports are all or nothing (`app/(app)/admin/users/actions.ts:117-213`).
- M19 (`docs/milestones/M19-workspaces.md` §5.2, §10.2, §11): memberships copy `name` and `email` and have a text index for search; `scope` is `{ schoolIds, departmentIds, batchIds }`, at most 20 ids each; `inScope(scope, where)` matches a batch in `batchIds`; `invite-ws` allows an Institute 10,000 invitations a day.

## 3. Scope

**In**

| Id | What M23 builds |
|---|---|
| INS-01 | A batch is a run with a name, start and end dates, its own teachers and students; the batches list; dates that close joining and move a batch to "Past"; batch-scoped memberships; runs up to 50,000 students (§10.1) |
| INS-02 | "Copy lessons from another batch" of the same course: modules, lessons and quiz steps; files shared by key and deleted only when no lesson holds them |
| INS-03 | Invite students into a batch from a list of e-mails or a CSV file of up to 10,000 rows, processed in the worker with a result per row; the batch's join link with the batch's rules; "Add students from another batch" |
| INS-04 | Broadcast for classes over 150 students: egress to HLS on R2, playback through M22's player, raise a hand, bring on stage, written questions, attendance from player beacons, an MP4 recording from the same egress |
| INS-05 | A test series as a run whose steps are scheduled tests: schedule order, sold through M21 or given to a batch, results summary per learner and for teachers |
| INS-06 | Reminders: in the app and the student app 15 minutes before a live class and when a test opens; one morning e-mail per batch on days with a class or a test; a one-click stop for reminder e-mails. WhatsApp not built (§19 Q4) |

**Out**

| Not built | Why |
|---|---|
| WhatsApp sending | Should item; waits for §19 Q4 (per-workspace credentials, Meta onboarding, phone consent). The platform never pays for it (01 §10.2) |
| Payment into an institute's own gateway | §19 Q1; D12 makes the platform the seller |
| Part-payment, EMI, fee reminders, bundles, subscriptions | 01 §8 "Not at launch"; 01 §10.2 |
| Access that ends after a batch ends ("validity") | §19 Q2; learners keep their records (§10.1) |
| One live class shared by several batches | Not asked for; a batch of up to 50,000 covers large classes |
| A second broadcast rendition (720p or 240p) | Doubles encoder cost; §19 Q5 |
| Chat among broadcast viewers, polls for viewers, breakout rooms in broadcast | Forums and chat are little used (`product-and-usability-evidence.md` §2, §6); questions go to the teacher only |
| Copying tests with a batch's lessons | Not in INS-02; §19 Q8 |
| Leaderboards across a series shown to learners | 01 §10.2 (badges and leaderboards out); a learner sees their own rank only |
| Parents' view, offline downloads, Hindi interface | 01 §10.2 |

## 4. Journeys

Words on screen are exact. "Field" counts what a person types or picks. Every New and Edit is a modal (UX-04); every detail is read-only until **Edit** (UX-01, UX-02).

### J1 · An institute admin creates a batch (3 fields, all filled in)

1. Menu **Batches** opens the batches page: title "Batches", help line "Each batch is one group taking a course, with its own dates, teachers and students.", main button **New batch** (UX-25).
2. **New batch** opens a medium modal "New batch":
   - **Course** — searchable dropdown of the workspace's courses (UX-15; preselected when opened from a course).
   - **Batch name** — text box, filled with "<course title> · Batch <n>", n = the course's batch count + 1.
   - **Starts on** — date picker, filled with today. **Ends on (optional)** — date picker on the same line (UX-18).
   - Main button **Create batch**; **Cancel**.
3. Error beside its field (UX-19): "End the batch on or after the day it starts." · "A batch of this course already has this name." · "Choose a course."
4. The new batch opens (UX-26: a place to work in), on its Overview with M20's checklist.

### J2 · A teacher fills a new batch from last year's (2 fields)

1. In the batch, tab **Content** (Institute words, 01 §6.4) shows the empty state "No lessons yet. Add the first lesson, or copy them from another batch of this course." with **Add lesson** and **Copy from another batch**.
2. **Copy from another batch** opens "Copy lessons": **From batch** (dropdown of the course's other batches the person can see, newest first, each "name · starts 5 Jan 2026 · 84 lessons"); checkbox **Publish the copied lessons now** (unticked). Main button **Copy lessons**.
3. Done in under a second: message "84 lessons in 12 modules copied from JEE 2026 · Morning. They share the same videos and files." The modules appear after any the batch already had.
4. Refused: "This would make 312 lessons. A batch holds 300. Remove some first." · "This would make 44 modules. A batch holds 40."

### J3 · An admin invites 4,212 students (1 field)

1. Batch tab **People** shows read-only sections: **Students** (list), **Join link**, **Latest invite**. Main button **Invite students**.
2. "Invite students" modal: **E-mail addresses (optional)** — text area, one per line, up to 100; **or a CSV file** — drop area with Browse, "Columns: email, name (optional). Up to 10,000 rows." and **Download a sample**. Main button **Invite students**.
3. A file with a broken row is refused as a whole, rows listed beside the drop area: "Nothing was sent. Fix the rows below and upload the file again." · "Row 12: This is not an e-mail address." · "Row 40: julia@example.com already appears in row 7." · "The file has more than 10,000 rows. Split it into smaller files."
4. A good file: the modal closes and **Latest invite** reads "Inviting 4,212 people…" with a bar, refreshing every 5 seconds while it runs.
5. Finished: "4,190 added · 18 were already in this batch · 4 not added. Show the 4 rows" (side panel, UX-12: row, e-mail, reason: "This account is closed.", "The batch is full."). New accounts get the invitation e-mail; existing members get "You were added to <batch> at <workspace>" in the app and by e-mail.

### J4 · A learner joins by the batch's link (0–3 fields)

1. **Join link** section: the link, **Copy link**, a switch **Link is on** (takes effect at once, UX-15), **Make a new link** (confirm: "Make a new link? The old link stops working at once." button **Make new link**; UX-27).
2. The learner opens the link, signs in or signs up (M19), sees "Join JEE 2027 · Evening at Sharma Classes?" and **Join batch**. After the end date: "This batch has ended. Ask your institute for the current batch." Full: "This batch is full." Sold batch: the link section is replaced by "This batch is sold. Share its course page instead." (M21 sells it).

### J5 · A support person scoped to two batches

1. The admin opens the person from **People** (M19 side panel) → **Edit roles** → role **Support**, **Limit to batches**: search with checkboxes; chosen batches listed below with **Remove** (UX §3, at most 20). **Save changes**.
2. The support person sees in **Batches** only their two batches, in **People** only the members of those batches, and can **Send password reset link** to them. Anything else is not found.

### J6 · A broadcast class, the teacher's side

1. The class page of a batch with 2,340 students says before the start: "This class will be broadcast: students watch from their browser about 10 seconds behind, raise a hand to speak, and send questions in writing." (decided at the start, §10.3).
2. **Start class** opens the room as today. Within about 20 seconds the top bar shows "Broadcasting · 1,912 watching". The room's side panel has **People** (hosts and people on stage), **Hands** and **Questions**.
3. **Hands**: newest last, each "Riya Sharma · 2 min ago" with **Bring on stage**; at most four on stage ("The stage is full. Send someone back first."). On stage: **Send back**.
4. **Questions**: unanswered first, 25 at a time, each with **Mark answered**.
5. **End class for everyone** ends the room and the broadcast; "The recording appears on the class page in a minute or two."

### J7 · A broadcast class, the learner's side (0 fields to watch, 1 to ask)

1. The notice "Starts in 15 minutes: Rotational motion (JEE 2027 · Evening)" opens the class page; **Join class** opens the room tab.
2. The player starts low on a phone (M22), with the moving watermark; under it: **Raise hand**, a text area "Ask a question" (up to 300 characters) with **Send question**, and "You are watching about 10 seconds behind the class."
3. Hand raised: "Your hand is up. The teacher may bring you on stage." with **Lower hand**. Brought on stage: "You are invited to speak" with **Join the stage** (one main button) and **Not now**. On stage, the room shows with the microphone on and "You are on stage. Everyone watching can hear you." and **Leave the stage**.
4. Errors: "Wait half a minute before sending another question." · "The class has ended." · "We lost the stream. Reconnecting…" (the player asks for a fresh link once).

### J8 · A test series (teacher: 1 field to create; learner: 0)

1. The institute creates a course "NEET 2027 Mock Test Series" (M20, one field) and adds scheduled tests as steps (M20 quiz steps and tests); M21 lists it for Rs 499.
2. For a batch, **Add students from another batch** on People: one dropdown **Batch**, main button **Add students**; "2,105 added · 40 were already in."
3. The learner's **Tests** tab lists tests by date: "Upcoming · Opens Sun 11 Jan, 10:00 AM", "Open now", "Results out · 142 / 180 · rank 87 of 2,130".
4. Tab **Results** (shown when the run has two or more tests): learner sees tiles "Overall 71.5 % · Rank 312 of 2,130 · Tests taken 9 of 10 · Best 84 %" and a table of tests. A teacher sees learners ranked, 25 a page, searchable; a row opens a side panel with that learner's tests.

### J9 · Reminders

1. 15 minutes before a class: in-app and push "Starts in 15 minutes: <class> (<batch>)".
2. When a test opens: "Open now: <test> (<batch>) · closes Sun, 1:00 PM".
3. At 7:00 AM IST on a day with a class or a test opening or closing in a batch: one e-mail "Today in JEE 2027 · Evening" listing them with times and links, and **Stop reminder e-mails from Sharma Classes**.
4. The stop link opens a page with no sign-in: "Reminder e-mails from Sharma Classes are off." with **Turn them back on**. In-app reminders continue.

## 5. Data model

All collections below are tenant-owned (M19 plugin `tenantScoped`): `workspaceId` is added, required and immutable, and leads every list and unique index. Field names are exact.

### 5.1 `offerings` (changed, `lib/models/offering.ts`)

| Field | Type | Required | Default | Limits and meaning |
|---|---|---|---|---|
| `title` | String | yes | — | For a batch, the batch's name as typed ("JEE 2027 · Evening"), 2–120 characters, unique among the runs of one course (checked in the action, not by index, because University runs share titles across terms) |
| `startsOn` | Date | no | — | The IST day the batch starts, stored as that day's midnight IST (`istDateToDate`); set for every run created with `batches` on |
| `endsOn` | Date | no | — | The IST day it ends (inclusive), ≥ `startsOn`; absent means "no end date" |

Indexes added: `{ courseId: 1, startsOn: -1, _id: -1 }` (a course's batches, newest first; the copy dropdown); `{ status: 1, startsOn: -1, _id: -1 }` (the batches page). Changed: M20 keeps the unique `{ workspaceId, courseId, termId, batchId, section }`, which "keeps one open run per course when all four are null" (M20 §5.3); that would forbid a second batch. It becomes partial on `{ termId: { $type: 'objectId' } }` (University runs, as before), and "one open run per course" without `batches` is kept by M20's create path, which makes only one.

Invariants: `endsOn ≥ startsOn`; a run whose `endsOn` is before today (IST) takes no new enrolments (§10.1).

### 5.2 `lessons` (changed, `lib/models/lesson.ts`)

No new field. Indexes added so a file is found by its key across runs: `{ fileKey: 1 }` partial on `fileKey: { $type: 'string' }`, `{ thumbKey: 1 }` partial likewise, `{ 'attachments.key': 1 }`. They serve the file route (§8.4) and the release check (§10.2). M22's packaging fields follow `fileKey` (§19 Q9).

### 5.3 `enrollments` (changed, `lib/models/enrollment.ts`)

| Field | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `source` | String | no | — | `invite` · `link` · `checkout` · `copy` · `single` · `csv`: how the student came in, for the People list's filter |

Index `{ offeringId: 1, status: 1 }` (`:33`) becomes `{ offeringId: 1, status: 1, _id: -1 }` (the roster newest first, paged, §8.2). Invariant: one row per run and student (`:31`).

### 5.4 `runinvites` (new, `lib/models/run-invite.ts`)

One bulk invite into one run.

| Field | Type | Required | Default | Limits and meaning |
|---|---|---|---|---|
| `offeringId` | ObjectId → offerings | yes | — | |
| `source` | String | yes | — | `list` · `csv` · `run` (students of another run) |
| `fromOfferingId` | ObjectId | no | — | for `run` |
| `rows` | Number | yes | — | 1–10,000 people to process |
| `chunks`, `chunksDone` | Number | yes | —, 0 | jobs of 500 rows |
| `added`, `already`, `invited`, `failed` | Number | yes | 0 | `$inc` by each chunk; `invited` counts new accounts among `added` |
| `failures` | [{ row: Number, email: String, reason: String }] | yes | `[]` | at most 200 (`$slice: 200`); the count is in `failed` |
| `status` | String | yes | `'running'` | `running` · `done` |
| `by` | ObjectId → users | yes | — | |
| `expiresAt` | Date | yes | created + 90 days | TTL: the document and its failure lines go |
| timestamps | | | | |

Indexes: `{ offeringId: 1, _id: -1 }` (the People tab's latest invite); `{ expiresAt: 1 }` TTL. Rows themselves travel in the job payloads, never in this document (03 §2.3 S3).

### 5.5 `livesessions` (changed, `lib/models/live-session.ts`)

| Field | Type | Required | Default | Limits and meaning |
|---|---|---|---|---|
| `delivery` | String | no | — | `room` · `broadcast`; set when the class starts (§10.3); absent before |
| `broadcast` | sub-document | no | — | only for `broadcast` |
| `broadcast.status` | String | yes | `'starting'` | `starting` · `live` · `ended` · `failed` |
| `broadcast.attempt` | Number | yes | 1 | 1–5; each attempt writes under its own prefix |
| `broadcast.egressId` | String | yes | `''` | the running egress |
| `broadcast.prefix` | String | yes | — | `<workspaceId>/live-broadcast/<sessionId>/<attempt>` |
| `broadcast.liveAt`, `broadcast.endedAt` | Date | no | — | first segment seen; end |
| `broadcast.stage` | [ObjectId] | yes | `[]` | people brought on stage, at most 4 (`MAX_STAGE`) |
| `broadcast.hands` | [{ userId: ObjectId, at: Date }] | yes | `[]` | raised hands, at most 200 (`$slice: -200`), one per person |
| `broadcast.cleanedAt` | Date | no | — | when the segments were deleted, a day after the end (§8.7) |
| `finalizingAt` | Date | no | — | the finalize job's claim (§8.7) |
| `finalizedUpTo` | ObjectId | no | — | the last enrolment `_id` whose attendance is written; a retry resumes after it |

Indexes: none added (the session is read by id and room name, `:134-142`). The broadcast's recording is an ordinary M03c `recordings[]` row (MP4, `live-recording` purpose): the same egress writes it beside the segments (§9.1), so recordings keep one format and one player.

### 5.6 `attendances` (changed, `lib/models/attendance.ts`)

| Field | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `lastSeenAt` | Date | no | — | the last broadcast beacon accepted |

`presence[].sid` for a broadcast stretch is `hls-<ms of its first beacon>`; at most 50 entries kept (`$slice: -50`, as the webhook does, `app/api/webhooks/live/route.ts:30`). Index added: `{ sessionId: 1, lastSeenAt: 1 }` ("watching now", §8.5).

### 5.7 `livequestions` (new, `lib/models/live-question.ts`)

| Field | Type | Required | Default | Limits |
|---|---|---|---|---|
| `sessionId` | ObjectId → livesessions | yes | — | |
| `userId` | ObjectId → users | yes | — | the asker, an active student of the run |
| `text` | String | yes | — | 1–300 characters, trimmed, plain text |
| `answeredAt`, `answeredBy` | Date, ObjectId | no | — | |
| `expiresAt` | Date | yes | created + 90 days | TTL, like notifications (`lib/models/notification.ts:38`) |
| timestamps | | | | |

Indexes: `{ sessionId: 1, answeredAt: 1, _id: 1 }` (the host's list, unanswered first); `{ sessionId: 1, userId: 1, _id: -1 }` (a learner's own questions and the per-class limit); `{ expiresAt: 1 }` TTL. At most 20 questions per person per class (§11).

### 5.8 `seriesresults` (new, `lib/models/series-result.ts`)

One learner's standing in one run's tests, written only by the `seriesSummary` job (like `testStats`, `worker/jobs/compute.ts:512-541`).

| Field | Type | Required | Limits and meaning |
|---|---|---|---|
| `offeringId`, `studentId` | ObjectId | yes | |
| `released` | Number | yes | tests of the run with results out when computed |
| `taken` | Number | yes | of those, tests with a counted attempt |
| `scored`, `maxMarks` | Number | yes | Σ counted totals; Σ maximum marks of the released tests |
| `overallPct` | Number | yes | §10.5, 2 decimals |
| `averagePct`, `bestPct` | Number | no | over tests taken; absent when `taken = 0` |
| `averagePercentile` | Number | no | mean of the tests' percentiles |
| `recent` | [Number] | yes | percentages of the last 5 tests taken, oldest first (at most 5) |
| `rank`, `of` | Number | yes | competition rank by `overallPct` among learners with `taken ≥ 1` |
| `computedAt` | Date | yes | |

Indexes: `{ offeringId: 1, studentId: 1 }` unique; `{ offeringId: 1, rank: 1, _id: 1 }` (the teacher's list).

### 5.9 `memberships` (changed, M19's `lib/models/membership.ts`)

| Field | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `reminderEmails` | Boolean | yes | `true` | the morning reminder e-mail of §10.6; the stop link sets it `false` |

### 5.10 Other changes

- `notifications.kind` gains `live.soon`, `test.open`, `run.added`, `invite.done` (20 kinds).
- `assessments` gains the index `{ offeringId: 1, opensAt: 1, _id: 1 }` (the schedule order of §7.2 and the morning e-mail's "tests opening today").
- `lib/schemas/uploads.ts` gains the purpose `live-broadcast`: written by LiveKit Egress only, never uploaded by a browser; types `application/vnd.apple.mpegurl` and `video/mp2t`; read through M22's player (§8.5).
- `lib/schemas/live.ts`: `BROADCAST_FROM = 150`, `MAX_STAGE = 4`, `BROADCAST_BEACON_SEC = 60`, `SEGMENT_SEC = 2`.
- `lib/schemas/structure.ts`: `MAX_ENROLLMENTS` (1,000) stays for runs of a workspace with `evaluation`, `outcomes`, `projects` or `engagement` on; `MAX_RUN_STUDENTS = 50_000` otherwise (§10.1).

## 6. Permissions and modules

### 6.1 Module gates

| Key | Gates |
|---|---|
| `batches` | The **Batches** menu item and page; more than one run per course; the batch dates; "Copy from another batch"; "Add students from another batch"; the batch scope picker on a membership; the word "Batch" (01 §6.4) |
| `live` | Broadcast, stage, questions, broadcast beacons, live reminders; the `startBroadcast` and `liveReminder` jobs |
| `assessments` | Series results (tab and job), test reminders |
| `core` | Bulk invites, the join link, the morning e-mail and its stop link |

Without `batches`, a course keeps its one open run (M20); invites, broadcast, series results and reminders still work on that run. `requireModule('batches')` guards every function marked "batches" in §8.

### 6.2 Permissions

| Action | Needs |
|---|---|
| See the batches page | `courses.view`, `courses.manage` or `batches.manage`; or teaching any run (sees those) |
| Create a batch | `batches.manage`, **unscoped** (a new batch is outside every scope) |
| Edit a batch's name and dates | `batches.manage` within scope, or teaching the run |
| Change a batch's teachers | `courses.manage` within scope (M19 §6.4) |
| Copy lessons into a batch | teaching or assisting the target run, or `courses.manage` within scope; and reaching the source run (teach, assist or oversee) |
| Invite, join link, add students from another batch | `batches.manage` within scope, or teaching the run; the source run must be reachable |
| Host, stage, questions (host side) | the room's host (`roomAccess`, `lib/auth/access.ts:144-159`) |
| Raise a hand, ask, broadcast beacon | an active student of the run (`offeringAccess` = `learn`) |
| Series results, own | `learn`; all learners: teach, assist or oversee |
| Choose which batch the course page sells | `store.manage`, unscoped |

"Within scope" is M19's `can(viewer, permission, { batchId: offeringId })`, which passes when the membership's `scope.batchIds` is empty or holds the run (`inScope`, M19 §10.2). Lists use `scopeFilter(viewer, permission)`, which M23 extends: a batch scope becomes `{ _id: { $in: batchIds } }` on runs.

### 6.3 Presets in an Institute

| Preset | Unscoped | Scoped to batches B |
|---|---|---|
| Owner, Admin | everything here | — (cannot be scoped, M19) |
| Teacher (`courses.create`, `meetings.host`, `tests.create`) | creates courses; teaches the runs they are listed on | cannot create a course; teaches the runs they are listed on (record-based, unaffected); keeps meetings and own standalone tests |
| Assistant | helps in runs they are listed on | same |
| Support (`members.view`, `members.reset`) | sees everyone; sends reset links | sees and resets only students and staff of B |
| Student | learns where enrolled | — |
| Custom "Batch coordinator" (`batches.manage`, `members.view`) | every batch | edits, invites and fills B only |

## 7. Screens

Pattern and control for each, by 04-UX §2–§3. Lists are 10 rows a page (04-UX §4). "Live" and "pre-loadable" follow 02 §6.2.

### 7.1 Batches — `app/(app)/batches/page.tsx` (page, UX-10)

- **Who:** §6.2; a scoped viewer sees their batches only.
- **Shows:** header (mark, "Batches", help line, **New batch**); a filter row: **Search** (text box: batch or course name), **Course** (dropdown; with search above 15 courses), **Status** (dropdown: All, Starting soon, Running, Ended), and the count. Table, six columns at most (UX-23): Batch, Course, Dates ("5 Jan – 30 Jun 2027"), Students, Teachers, Status label (one small label, UX-16). Phone: each row a card.
- **Row → side panel** (UX-12, own address `?batch=<id>`, UX-14): read-only facts (course, dates, students, teachers, join link on/off, latest invite), buttons **Open batch** (main) and **Edit batch**.
- **Modals:** "New batch" (J1: Course searchable dropdown, Batch name text box, Starts on and Ends on date pickers on one line; **Create batch**); "Edit batch" (Batch name, Starts on, Ends on; **Save changes**).
- **Empty:** "No batches yet. A batch is one group taking a course, with its own dates." **New batch**.
- **Stage:** the list region is pre-loadable (`'use cache: private'`, `cacheLife('screen')` under `<Preload>`): it shows names, dates and counts, no record. The side panel's student count is read with it.

### 7.2 A batch — the run's pages under `app/(app)/courses/[offeringId]/` (page with tabs, existing)

- **Header** (pre-loadable, existing `ClassroomHeader`): batch name, course title, dates, a status label.
- **Overview tab, section "Batch"** (read-only, UX-01): Course, Starts on, Ends on, Teachers, Students, Joining ("Open" · "Closed: the batch has ended" · "Closed: full"), and with `store` on, Selling ("Sold on the course page" or the button **Sell this batch**, §8.1); **Edit batch** (modal of §7.1); **Change teachers** (M19/M20 modal). Live region (it sits beside attendance and progress, 02 §6.2).
- **Content tab:** the existing builder (a full-screen editor area, UX-06) plus **Copy from another batch** in its header and empty state; modal "Copy lessons" (J2): **From batch** dropdown, checkbox **Publish the copied lessons now**; main **Copy lessons**. Refusals beside the dropdown.
- **People tab** (live): sections
  - **Students:** search box (e-mail or name), status dropdown (Active, Dropped), table: Name, E-mail, Joined, How (source label), Status; 25 a page; newest first; a row opens M19's person panel with **Drop from batch** (Undo for 10 s, UX-27). For more than 1,000 students the class-level filters of engagement are absent (that module is limited to 1,000, §10.1).
  - **Join link:** read-only link, **Copy link**, switch **Link is on**, **Make a new link** (confirm). For a sold batch: "This batch is sold. Share its course page instead."
  - **Latest invite:** progress or result line; **Show the N rows** opens a side panel of failures.
  - Header buttons: **Invite students** (main), **Add students from another batch** (secondary). Modals: "Invite students" (text area, one e-mail per line, optional; CSV drop area with sample; main **Invite students**); "Add students from another batch" (Batch dropdown; main **Add students**).
- **Live tab:** unchanged list; each upcoming class shows "Broadcast" or "Room" as a label from the current student count (§10.3).
- **Assessments tab** (Institute word "Tests"): the existing list with a **Schedule** order (opens first, upcoming at the top) as the default for learners.
- **Results tab** — `app/(app)/courses/[offeringId]/results/page.tsx` (tab, live): shown when the run has two or more published tests. Learner: four tiles (Overall, Rank, Tests taken, Best) and a table (Test, Date, Marks, %, Rank) of released tests, 25 a page. Teacher: search box, table (Rank, Name, Overall %, Taken, Best, Last 5 as numbers), 25 a page; a row opens a side panel with that learner's tests. Empty: "Results appear here once a test's results are out." Computed at: "Worked out 4 minutes ago".

### 7.3 The class room — `app/(room)/courses/[offeringId]/live/[sessionId]/room/page.tsx` (full screen, a UX-01 exception)

- **Host, broadcast class:** `LiveRoom` as today, top bar "Broadcasting · N watching" (refreshed with the room's own 30 s refresh); side panel tabs within the room: People, **Hands**, **Questions** (lists with the buttons of J6). While the broadcast starts: "Starting the broadcast… students see the class in about 20 seconds." Failure: banner "The broadcast stopped. Trying again (2 of 5)…" then "We could not start the broadcast. Students cannot watch. End the class and schedule it again, or ask your administrator." The **Record** button is replaced by "Broadcast classes are recorded."
- **Student, broadcast class, not on stage:** `BroadcastView` (client): M22's player on the live source, watermark, **Raise hand** / **Lower hand**, text area "Ask a question" with **Send question**, "Your questions" (their own, with "Answered" labels), the delay line. Invitation to the stage: a bar at the top "You are invited to speak" with **Join the stage** and **Not now** (no modal over the player).
- **Student on stage:** `LiveRoom` as a participant, microphone allowed, with **Leave the stage**.
- **Before, after, cancelled:** the existing `RoomNotice` states (`room/page.tsx:92-173`).
- **Stage:** live (`await connection()`), as today (`room/page.tsx:33-35`).

### 7.4 Stop reminder e-mails — `app/(auth)/r/[token]/page.tsx` (page, no sign-in)

Shows "Reminder e-mails from <workspace> are off." and the line "You still see reminders in the app." Main button **Turn them back on** (then "Reminder e-mails are on again."). An invalid or old token: "This link no longer works. Change reminder e-mails from your profile." Live.

### 7.5 Profile (M19) — one checkbox per workspace

A read-only section "Reminder e-mails" listing the person's workspaces with On or Off; **Edit** opens a modal of checkboxes (UX §3: several of a few), **Save changes**.

### 7.6 Words by kind

| Code | Individual | Institute | University |
|---|---|---|---|
| a run | not shown | Batch | Class |
| "New batch", "Batches" menu | absent (`batches` off) | shown | shown as "New class", "Classes" (M24 decides; §19 Q7) |

## 8. Server

Inputs are Zod schemas in `lib/schemas/runs.ts` (batches, copy, invites), `lib/schemas/live.ts` (broadcast) and `lib/schemas/series.ts`. Every action uses `action({ input, can }, run)` (M19), runs inside the viewer's workspace, expires the actor's `screens` tag, and checks the record inside `run`. Every DAL function begins with `requireViewer()` and the record check. Job payloads carry `workspaceId`; job ids contain it.

### 8.1 Batches — `lib/data/runs.ts`, `app/(app)/batches/actions.ts`

| Function | Input | Output · errors | Access · audit · tags · jobs |
|---|---|---|---|
| `listRuns` (DAL) | `{ q?, courseId?, phase?: 'soon'\|'running'\|'ended', page }` | `{ rows: RunRow[], total }`; 25 a page | `requireModule('batches')`; `scopeFilter(viewer, 'courses.view')` ∪ runs taught; query on `{ status, startsOn, _id }` or `{ courseId, startsOn, _id }` |
| `getRunFacts` (DAL) | `offeringId` | dates, students, teachers, joining state | `offeringAccess` ≠ `learn` |
| `createRun` | `{ courseId, title (2–120), startsOn: istDate, endsOn?: istDate }` | `{ next: '/courses/<id>' }` · VALIDATION (dates, name taken), NOT_FOUND course | `can: 'batches.manage'` and the membership unscoped (FORBIDDEN "Ask an administrator to create batches."); copies M20's run defaults; teachers: the creator if they teach, else none; audit `offering.created` |
| `updateRun` | `{ offeringId, title, startsOn, endsOn? }` | — · VALIDATION (dates, name taken); dates may move either way, and live classes or tests already set outside them are kept | `can(viewer, 'batches.manage', { batchId })` or teaches; audit `offering.dates_changed` before/after; `updateTag(cacheTags.classroom(id))` |

`createRun` checks the name among the course's runs (`{ courseId, title }`, collation strength 2) and refuses `endsOn < startsOn`. Both write in one document; no transaction.

**Which batch a course page sells.** M21's listing names the one run a purchase enrols into (`listings.offeringId`, M21 §5.1). M23 adds `sellBatch({ offeringId })` (`can: 'store.manage'`, unscoped): the run must belong to the listing's course and its `joinState` be `open` (§10.1); it sets `listings.offeringId`, audits `listing.batch_changed` before/after, and expires M21's public tags. The batch's Overview shows "Sold on the course page" or **Sell this batch**. When the sold batch ends or fills, checkout refuses with M21's "full" path and the course page says "No batch is open for joining right now." A buyer choosing among several open batches is §19 Q11.

### 8.2 Large runs — `lib/data/classroom.ts`, `lib/data/live.ts`, `lib/data/assessments.ts`, `lib/data/enrolment.ts` (new file of shared writes)

| Change | Where | What |
|---|---|---|
| `enrolmentLimit(modules)` | `lib/domain/runs.ts` | §10.1 |
| `assertRoom(offeringId, adding)` | `lib/data/enrolment.ts` | counts the run's enrolments (index `{ offeringId, status, _id }`) and throws CONFLICT "This batch is full: it holds up to N students." Called by `addStudent` (`app/(app)/courses/actions.ts:186`), `changeEnrollments` (`:96`), M20's join and add actions, M21's checkout, the invite job |
| `enrol(rows)` | `lib/data/enrolment.ts` | the one shared write: upsert `Enrollment` active with `source`, re-activate a dropped one; returns counts. Used by the actions above and the invite job (02 §4.1: action and job) |
| `listRoster` | `lib/data/classroom.ts:697-709` | pages enrolments newest first (`skip`/`limit` 25) and joins the page's memberships for name and e-mail; search: membership text search (M19 §5.2 index) limited to 200 matches, intersected with the run's enrolments; the engagement filters stay for runs of up to 1,000 |
| `getClassProgress` | `:971-1015` | for a run over 1,000 students, the buckets come from `$group` over `lessonprogresses` by student (index `{ offeringId, … }`) without the whole-roster `distinct`; students with no row count as not started from the enrolment count |
| `getAttendanceSheet` | `lib/data/live.ts:577-591` | pages enrolments in join order, keeping its 100 a page (`SHEET_PAGE_SIZE`, a marking grid), then reads those memberships and attendance rows; sorted by roll number only when `structure` is on (M24) |
| `getRecordsGrid` | `lib/data/assessments.ts:1668-1702` | pages enrolments like `listRoster` |
| Fan-outs | `live/actions.ts:67-74`, `assessments/actions.ts:755-762`, `lib/data/results.ts:196-202` | call `queueRunNotice({ offeringId, kind, title, href, refId })` instead of reading the roster; the job pages enrolments 1,000 at a time into `notify()` |
| `finalizeLiveSession` | `worker/jobs/compute.ts:112-176` | §8.7 |

### 8.3 Copying lessons — `app/(app)/courses/[offeringId]/content/actions.ts`, `lib/data/content.ts`

`copyLessons` — `can: 'member'`; input `{ offeringId, fromOfferingId, publish: z.stringbool() }`.

1. `requireInstructor(viewer, offeringId)` or `can(viewer, 'courses.manage', { batchId: offeringId })`; `offeringAccess(viewer, fromOfferingId)` must not throw and be `teach`, `assist` or `oversee`. Both runs must have the same `courseId` and differ (VALIDATION "Choose another batch of this course.").
2. Read the source's modules and lessons (≤ 40 and ≤ 300) and the target's counts; refuse past the limits (J2 messages).
3. In one transaction: `$push` the copied modules (new `_id`s, `order` after the target's last); `insertMany` the lessons with new `_id`s, the new `moduleId`s, `order` kept, every file field copied **as the same key** (`fileKey`, `fileName`, `contentType`, `size`, `durationSec`, `frameKey`, `thumbKey`, `attachments`, and M22's `stream`, or `lowKey` and `transcode` before M22's T12), `published` = `publish`, `publishedAt` = now when published. A quiz step (M20: lesson `kind: 'quiz'` with `assessmentId`, unique per workspace) gets a new draft copy of its quiz (questions, sections and settings; no attempts, links or results) and an unpublished step pointing to it, whatever the checkbox says (a published quiz step cannot be unpublished, M20); the message adds "3 quizzes were copied as drafts: publish them from their builder." Audit `content.copied` `{ from, modules, lessons, quizzes }`. M22's packages are found by `fileKey` (M22 §5.1), so a copied video plays its package with no work.
4. `updateTag(cacheTags.content(offeringId))`; `refresh()`.

Output `{ modules, lessons }`. Runs in under a second (one insert of at most 300 small documents), so it stays in the request (03 §2.3 S7).

**Files are shared, not copied.** Every place that deleted a lesson's objects at once calls `releaseLessonFiles(keys)` instead (`lib/data/content.ts`), which adds `compute/releaseFiles` `{ workspaceId, keys }` with a 10-minute delay and job id `release-<workspaceId>-<first key's uuid>-<ms>`. The job (§8.7) deletes only keys that no lesson holds then. Callers: `replaceLessonFile` (`content/actions.ts:325`), `setLessonThumb` (`:334`), `clearLessonThumb` (`:344`), `removeLessonNote` (`:372`), `deleteLesson` (`:422-425`). Why delayed: a copy that read a lesson before its deletion committed may commit its own reference afterwards; ten minutes is far longer than any copy (§10.2).

### 8.4a Invites and joining — `app/(app)/courses/[offeringId]/people/actions.ts`, `lib/domain/csv.ts`

| Function | Input | Does | Access · audit · jobs |
|---|---|---|---|
| `inviteToRun` | `{ offeringId, emails?: string (≤ 100 lines), file?: csvFile }`, exactly one | parses with `parseInviteCsv` (§10.7) or the same rules per line; any bad row → `csvRejected(rows)` and nothing is queued; refuses an ended batch (CONFLICT "This batch has ended.") and a batch that cannot take the rows (`assertRoom`, CONFLICT "This batch has room for 812 more students; the file has 4,212."); counts the new e-mails against M19's `invite-ws` limit (RATE_LIMITED "Your workspace can invite 10,000 new people a day. Try the rest tomorrow."); creates the `runinvites` document and adds the chunk jobs in one `addBulk` | `can(viewer, 'batches.manage', { batchId })` or teaches the run; audit `run.invited` `{ rows, source }`; `refresh()` |
| `addStudentsFromRun` | `{ offeringId, fromOfferingId }` | as above with `source: 'run'`: the job reads the source's active enrolments 500 at a time instead of rows from a file | the same, and the source reachable; audit `run.invited` |
| `getLatestInvite` (DAL) | `offeringId` | the latest `runinvites` document, failures included | teach, assist or oversee |
| M20's join (changed) | the run's join token | adds the rules of §10.1 (ended, full) and refuses a sold run (M21 sells it); `enrol` with `source: 'link'` | as M20 |
| M20's link controls (changed) | `{ offeringId, on }`, `{ offeringId }` | turn on or off; make a new token (the old one stops) | as M20, plus `batches.manage` within scope |

The CSV and the list post inside the action as today's imports do (`next.config.ts` 2 MB; 03 §4.8); 10,000 rows of `email,name` are about 450 KB. Parsing and checking 10,000 rows is pure and takes well under a second; every write runs in the worker.

### 8.4 The file route — `app/api/files/[...key]/route.ts:74-95`

For `lesson-video`, `lesson-doc` and `lesson-thumb`, find the lessons that hold the key in the workspace (`Lesson.find({ $or: match }, { offeringId, published, fileKey, fileName, attachments }).limit(50)`, on the new indexes), not the one run named in the key. Allow staff of any of their runs (`reach(viewer, { _id: { $in: runIds } })`), or a student enrolled in a run whose copy is published. The file name comes from the lesson that allowed it. The key's workspace must be the viewer's (M19). The 302 and `Cache-Control` are unchanged.

### 8.5 Broadcast — `lib/data/broadcast.ts`, `app/(room)/actions.ts`, `app/(app)/courses/[offeringId]/live/actions.ts`

| Function | Input | Does | Access · audit · jobs |
|---|---|---|---|
| `startSession` (changed, `live/actions.ts`) | as today | counts active students; sets `delivery` by `deliveryFor` (§10.3); for `broadcast` also `broadcast: { status: 'starting', attempt: 1, prefix, stage: [], hands: [] }` in the same update | as today; the class-start notice goes through `queueRunNotice` |
| webhook `joined` (changed, `app/api/webhooks/live/route.ts:45-56`) | event | in a broadcast class: a host's join with `broadcast.status = 'starting'` and no `egressId` queues `liveControl { op: 'startBroadcast', sessionId, attempt }`; a non-host identity not in `broadcast.stage` is removed (`removeFromRoom`); identities that are not account ids, such as the egress's own, are ignored as today (`app/api/webhooks/live/route.ts:115`) | signed webhook |
| webhook egress events | event | `parseWebhook` returns `{ type: 'broadcast', roomName, egressId, status, recording }` for an egress with segment outputs (§9); `active` → `broadcast.status = 'live'`, `liveAt`; `failed` while the class is live and `attempt < 5` → `attempt + 1`, new prefix, a new recording row, queue `startBroadcast`; `failed` at 5 → `broadcast.status = 'failed'`; `complete` → `ended`, and `recordingEnded` (`lib/data/recordings.ts:7-24`) settles the MP4 row as for any recording; queue `cleanBroadcast` a day later | `withWorkspace` from the session's room name (M19 §5.5) |
| `getBroadcastPlayback` (DAL) | `{ sessionId, fromSegment? }` | `{ playlist, segments: { name, url }[] ≤ 300, expiresAt, beaconSec, delaySec: 10 }`: a presigned link to `<prefix>/live.m3u8` (the class's remaining length plus 30 min) and links to the next 300 segment names, signed with M22's `presignMany` (`lib/integrations/storage.ts`, M22 §9) (§19 Q9) | `offeringAccess` = `learn`, not removed, not on stage, class live and `broadcast.status = 'live'`; else `null`; rate `broadcast-links` 20 a minute per person |
| `raiseHandToSpeak` / `lowerMyHand` | `{ sessionId }` | `$push` `{ userId, at }` with `$slice: -200` where no hand of theirs is up / `$pull`; `tell(roomName, 'stage', 'hands')` | learner of the run; rate `hand` 10 a minute |
| `myStage` (DAL) | `sessionId` | `{ hand: boolean, invited: boolean }`; polled every 5 s **only while the hand is up** | learner |
| `bringOnStage` | `{ sessionId, userId }` | person must have a hand up; stage < 4 else CONFLICT "The stage is full. Send someone back first."; moves them from `hands` to `stage` | `requireRoomHost`; audit `live.stage_added` |
| `sendBackFromStage` | `{ sessionId, userId }` | `$pull` from `stage`; `removeFromRoom`; the person's page returns to the player | host, or the person themselves; audit `live.stage_removed` when a host does it |
| `roomToken` (changed, `app/(room)/actions.ts:465-497`) | as today | in a broadcast class a student gets a token only while in `stage` | as today |
| `askQuestion` | `{ sessionId, text (1–300) }` | inserts a `livequestions` row | learner; rate `question` 1 per 30 s; 20 per person per class (CONFLICT "You have sent 20 questions in this class.") |
| `listQuestions` (DAL) | `{ sessionId, page }` | unanswered first, 25 a page, with names from memberships | host |
| `markAnswered` | `{ questionId }` | sets `answeredAt`, `answeredBy` | host of its session |
| `watchingNow` (DAL) | `sessionId` | `Attendance.countDocuments({ sessionId, lastSeenAt: { $gte: now − 150 s } })` on `{ sessionId, lastSeenAt }` | host |

Not audited: hands and questions (not records, like polls, `app/(room)/actions.ts:308-311`).

### 8.6 Broadcast beacon — `app/api/beacon/route.ts`

`Beacon` (`lib/schemas/content.ts:100-107`) gains `{ kind: 'broadcast', sessionId, focusedSec: 0–120 }`, sent every 60 s by `BroadcastView` while the live player is mounted, and once on `pagehide`. The handler (within the existing `beacon` limit, `route.ts:157-163`): session live with `delivery = 'broadcast'`; the viewer has an active enrolment in its run (else 404); read the attendance row (`presence`, `lastSeenAt`, `lastFocusAt`, `updatedAt`); apply `extendPresence` and `acceptFocusBeacon` (§10.4); write with the optimistic check on `updatedAt` and one retry (the pattern of `storeVideo`, `route.ts:34-80`); `$setOnInsert` the run and `source: 'derived'`. Engagement counters as for live focus (`:139-141`). Returns 204. Never cached (D1).

### 8.7 Jobs — `lib/queue.ts`, `lib/schemas/jobs.ts`, `worker/jobs/compute.ts`, `worker/jobs/mail.ts`

| Job | Queue | Payload | Id | Does |
|---|---|---|---|---|
| `runInvite` | compute | `{ workspaceId, inviteId, offeringId, chunk, rows: [{ row, email, name? }] ≤ 500 }` | `invite-<ws>-<inviteId>-<chunk>` | per row: find the account by e-mail (platform-wide) or create it `invited`; ensure the membership with the Student role (M19's shared write behind `addMembers`); `assertRoom`; `enrol`; collect e-mails: M19's invitation for new accounts, "added to <batch>" for existing; `$inc` counts and `$push` failures (`$slice: 200`) on the invite; the last chunk sets `done` and notifies the inviter (`invite.done`). Idempotent: an enrolled row counts as `already` |
| `runNotice` | mail | `{ workspaceId, offeringId, kind, title, href, refId, email?: { subject, lines } }` | `notice-<ws>-<offeringId>-<kind>-<refId>` | pages active enrolments 1,000 at a time; `notify()` each page; with `email`, one `mail/send` per member whose `reminderEmails` is true, id `mail-<kind>-<refId>-<studentId>` |
| `liveReminder` | compute | `{ workspaceId, sessionId, startMs }` | `remind-live-<ws>-<sessionId>-<startMs>` | delayed to `startMs − 15 min` when scheduled or moved; if the class is still `scheduled` at `startMs`, queue `runNotice` kind `live.soon` |
| `testReminder` | compute | `{ workspaceId, assessmentId, opensMs }` | `remind-test-<ws>-<assessmentId>-<opensMs>` | delayed to `opensAt` when published or moved; if still published with that `opensAt`, `runNotice` kind `test.open` |
| `reminderDigest` (scheduler, `0 7 * * *` IST, one job per workspace with `live` or `assessments` on) | compute | `{ workspaceId, day }` | `digest-<ws>-<day>` | finds the day's scheduled classes and tests opening or closing that day (indexes `{ offeringId, scheduledStart }`, `{ status, closesAt }`, plus `{ offeringId, opensAt }` added by §5) grouped by run; one `runNotice` per run with `email` |
| `startBroadcast` (`liveControl` op) | compute | `{ workspaceId, sessionId, attempt }` | none (as other controls, 3 tries 10 s apart) | claims `broadcast.egressId` empty and `attempt` equal; pushes a `recordings[]` row `{ key: buildKey('live-recording', …), status: 'recording', by: <first host> }` (at most `MAX_RECORDINGS`); `live.startBroadcast(roomName, prefix, recordingKey)`; stores `egressId` on both; tells hosts (`tell(…, 'stage', 'broadcast')`) |
| `cleanBroadcast` | compute | `{ workspaceId, sessionId }` | `clean-<ws>-<sessionId>` | 24 h after the end: `deletePrefix(prefix)` for each attempt's prefix (the segments and playlists, never the MP4); sets `broadcast.cleanedAt` |
| `releaseFiles` | compute | `{ workspaceId, keys ≤ 20 }` | `release-<ws>-<uuid>-<ms>` | §10.2: deletes each key family no lesson holds; a video's packages through M22's `media/deletePackage` (M22 §8) |
| `seriesSummary` | compute | `{ workspaceId, offeringId }` | `series-<ws>-<offeringId>` (work it out again, `queueRecompute`) | queued at the end of `testStats` for a course test, and on publish, regrade or enrolment change; §10.5; streams counted attempts (`rank ≠ null`) of the run's released tests; `bulkWrite` rows 1,000 at a time; deletes rows of learners gone |
| `finalizeLiveSession` (changed) | compute | as today | as today | claims with `finalizingAt`, then pages active enrolments 1,000 at a time; each page's attendance writes, engagement and the cursor `finalizedUpTo` commit in one transaction; at the end sets `finalizedAt`. A retry resumes after the cursor, so nothing is counted twice |

`worker/index.ts` registers `reminderDigest`. The worker's wrapper skips a job whose module is off (02 §11). `notify()` (`lib/data/notify.ts:6`, `KEEP_MS` 90 days) keeps `live.soon` and `test.open` for 7 days (§12.3).

### 8.8 Error codes used

VALIDATION (input, limits, dates), FORBIDDEN (scoped person creating a batch), NOT_FOUND, CONFLICT (full batch, stage full, name taken, ended batch: "This batch has ended."), CLOSED ("The class has ended.", "The broadcast is not running."), RATE_LIMITED, INTEGRATION ("The live-class service did not answer. Try again in a moment.", from the adapter).

## 9. Integrations

### 9.1 LiveKit — `lib/integrations/live.ts`

Checked against the installed `livekit-server-sdk` 2.19.1 and `@livekit/protocol` 1.51.0 types (§2) and the egress source (fetched). New and changed exports:

```ts
// One RoomComposite egress, two outputs from one encode: HLS (2 s segments, a 5-segment live playlist) and the MP4 recording.
export async function startBroadcast(roomName: string, prefix: string, recordingKey: string): Promise<string | null>;
// Webhook events: an egress with segment outputs is a broadcast; its file output is its recording.
export type LiveEvent = … | { type: 'broadcast'; roomName: string; at: Date; egressId: string; status: 'active' | 'complete' | 'failed'; recording: Recording };
export type RoomTopic = 'notice' | 'controls' | 'poll' | 'breakout' | 'board' | 'stage';
```

`startBroadcast` calls `egressService().startRoomCompositeEgress(roomName, { file: new EncodedFileOutput({ fileType: EncodedFileType.MP4, filepath: recordingKey, output }), segments: new SegmentedFileOutput({ protocol: SegmentedFileProtocol.HLS_PROTOCOL, filenamePrefix: `${prefix}/seg`, playlistName: 'index.m3u8', livePlaylistName: 'live.m3u8', segmentDuration: 2, output }) }, { layout: 'speaker', encodingOptions: new EncodingOptions({ width: 854, height: 480, framerate: 24, videoBitrate: 600, audioBitrate: 64, keyFrameInterval: 2 }) })`, where `output` is the `S3Upload` that `startRecording` builds (`:183-207`), and returns `info.egressId` or `null` when the room is not open (the `request()` wrapper, `:62-70`). The SDK sends `EncodedOutputs` as `fileOutputs` and `segmentOutputs` of one request (`node_modules/livekit-server-sdk/dist/EgressClient.js:222-234`). `recordingOf` (`:247-257`) reads the request's `fileOutputs` and `fileResults`, so it serves the broadcast's recording too; `parseWebhook` marks the event `broadcast` when `info.request.value.segmentOutputs` is not empty.

**Verify first (step 1 of T7):** on the local LiveKit and RustFS, start one broadcast and list the bucket. Confirm (a) how `filenamePrefix` and `playlistName` combine into object keys (the egress source builds storage paths from a storage directory and the playlist file name), (b) that `live.m3u8` holds the last five segments and is rewritten after each, (c) the `videoBitrate` unit (kbit/s, as the 4500 default suggests), (d) the events and statuses the webhook sends for a segmented egress, and (e) the CPU one 480p broadcast uses on the egress host. The deprecated `output` field of `SegmentedFileOutput` is the one the installed SDK and today's recording use; the docs' `StorageConfig` replacement is not adopted here. If any of (a)–(d) differs, change only this adapter.

### 9.2 M22's player and links

M22 plays lessons through `GET /api/video/[lessonId]/[playlist]` with sealed tickets and deletes a video's packages with `media/deletePackage` (M22 §8). A broadcast is not a lesson and its playlist changes every 2 s, so M23 needs from M22's player a live source that does not pass through the web processes on every playlist refresh (10,000 viewers refreshing every 2 s would be 5,000 requests a second), plus the watermark and the device limit. The recommended scheme (batches of presigned links, `getBroadcastPlayback` in §8.5) is §19 Q9; no package is added.

### 9.3 Storage — `lib/integrations/storage.ts`

`deleteObjects` (`:74-89`) serves the release job. New: `deletePrefix(prefix: string): Promise<number>` pages `ListObjectsV2Command` (1,000 keys a page, `@aws-sdk/client-s3` 3.1149.0, installed) and deletes each page with `deleteObjects`; it refuses a prefix that does not start with a workspace id and `/live-broadcast/`. A two-hour class has 3,600 segments: 4 list and 4 delete requests. The broadcast's objects are written by Egress with the platform's S3 key (as recording does).

### 9.4 Mail — `lib/integrations/mail.ts`

`sendMail` (`:6-29`) gains optional `headers` so reminder e-mails carry `List-Unsubscribe: <https://…/r/<token>>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058); nodemailer passes custom headers (read its v10 README before the change, 03 §1.2). `MailSend` gains `headers?: Record<string, string>` (≤ 4 entries).

### 9.5 WhatsApp

Not built (§19 Q4). When built, it is `lib/integrations/whatsapp.ts` with one function `sendTemplate(credentials, to, template, params)` over Meta's Cloud API, using the workspace's own credentials; the template must be an `APPROVED` utility template (Meta docs, §2). The send endpoint was not read on Meta's page (it moved); reading it is that task's first step.

## 10. Rules and calculations

Each rule is a pure function with its vectors in the test beside it (03 §3.10). Days are IST date strings (`istDayKey`, `lib/domain/time.ts`); `now` is passed in.

### 10.1 Batch dates and size — `lib/domain/runs.ts`

`runPhase(startsOn, endsOn | null, today)` → `'soon' | 'running' | 'ended'`: `soon` before the start day, `ended` after the end day (the end day itself is running), else `running`.

| startsOn | endsOn | today | phase |
|---|---|---|---|
| 2027-01-05 | 2027-06-30 | 2027-01-04 | soon |
| 2027-01-05 | 2027-06-30 | 2027-01-05 | running |
| 2027-01-05 | 2027-06-30 | 2027-06-30 | running |
| 2027-01-05 | 2027-06-30 | 2027-07-01 | ended |
| 2027-01-05 | none | 2030-01-01 | running |

What the dates do, and why:

- **Before the start:** learners already enrolled see the batch under "Starting soon" and may open it; what they see is what the teacher has published. A second gate on top of publishing would make "I published it, why can't they see it?" a support question, and would add a check to every content read.
- **Joining** (`joinState(phase, active, limit)` → `open | ended | full`) is open until the end day; after it, invites, the join link and checkout refuse. Teachers may still add one person by hand (a late admission) — `addStudent` refuses only `full`.
- **After the end:** the batch moves to "Past" in the learner's My learning (M19) and in the batches list; lessons, recordings, results and certificates stay readable, because they are the learner's records and the learner may have paid. No new live class may be scheduled after the end day ("This batch ends on 30 Jun 2027. Pick an earlier day."). Ending access ("validity") is §19 Q2.

| phase | active | limit | joinState |
|---|---|---|---|
| running | 4,000 | 50,000 | open |
| soon | 0 | 50,000 | open |
| ended | 10 | 50,000 | ended |
| running | 50,000 | 50,000 | full |
| running | 1,000 | 1,000 | full |

`enrolmentLimit(modules)`: 1,000 when any of `evaluation`, `outcomes`, `projects`, `engagement` is on (their readers load a run's whole roster, bounded by `MAX_ENROLLMENTS`: `lib/data/internal-marks.ts:104`, `lib/data/attainment.ts:150`, `lib/data/projects.ts:107`, `lib/data/engagement.ts:103`), else 50,000. Vectors: `['core','live','batches']` → 50,000; `['core','engagement']` → 1,000; `['core','evaluation','outcomes']` → 1,000. M19's `platformSetModules` refuses to turn one of those four on while a run of the workspace holds more than 1,000 students ("<batch> has 4,212 students. Engagement works for batches of up to 1,000.").

Why 50,000: the press figure for the largest Indian classes is 60,000–100,000 (`video-live-and-hosting-cost.md` §3, unverified), but every whole-run worker read below stays small at 50,000 (a `distinct` of 50,000 ids is about 1 MB of a 16 MB document), the finalize job pages it, and a larger batch can be split. §19 Q3.

### 10.2 Shared files — `lib/domain/uploads.ts`

`familyOf(key)` = the upload's uuid (`fileUuid`, `:47-49`); derived objects (`-480p.mp4`, `-frame.jpg`, `:42-44`, and M22's renditions) share it. `toDelete(released, held)` → the released keys whose family no lesson still holds, each with its derived keys.

| released | still held by some lesson | deleted |
|---|---|---|
| `…/A.mp4`, `…/T.jpg` | `…/A.mp4` | `…/T.jpg` |
| `…/A.mp4` | — | `…/A.mp4`, `…/A-480p.mp4`, `…/A-frame.jpg` (and M22's family) |
| `…/N.pdf` (a note) | `…/N.pdf` (another batch's note) | — |
| `…/A.mp4` | `…/A-frame.jpg` only | — (a family is kept while any of it is held) |

Why a delay of 10 minutes before the check: a copy reads the source's lessons, then commits; a deletion committed between the read and the commit would otherwise remove a file the copy is about to hold. A copy takes under a second; the job re-reads the lessons when it runs.

### 10.3 Room or broadcast — `lib/domain/live.ts`

`deliveryFor(activeStudents, egressOn)` → `'broadcast'` when `activeStudents > BROADCAST_FROM` (150) and egress is set up, else `'room'`. Decided once, when the class starts; a class never switches while running.

| activeStudents | egressOn | delivery |
|---|---|---|
| 40 | yes | room |
| 150 | yes | room |
| 151 | yes | broadcast |
| 2,340 | yes | broadcast |
| 2,340 | no | room, and the class page warns "Broadcast is not set up on this server. A room this large may not hold everyone." |

Why 150 and automatic: LiveKit's own benchmark puts a 150-person video meeting at 85 % of a 16-core server (`video-live-and-hosting-cost.md` §3), and every student in a room may publish a camera (`lib/integrations/live.ts:74-84`), so a room above that size cannot stay interactive on one node; a broadcast costs about half as much per viewer-hour as the room even at 1,000 viewers (§12.2). Teachers do not choose: they would need to understand SFU and HLS to choose well (R3). Whether a teacher may force a broadcast for a smaller class is §19 Q6.

### 10.4 Presence from the player — `lib/domain/attendance.ts`

`extendPresence(presence, now, { gapSec: 150, beaconSec: 60 })`: among entries whose `sid` starts `hls-`, take the latest; if `now − leftAt ≤ gapSec`, set its `leftAt` to `now`; else append `{ sid: 'hls-<now ms>', joinedAt: now − beaconSec, leftAt: now }`. A beacon older than the latest `leftAt` changes nothing. Webhook entries are untouched. The gap allows one lost beacon (2.5 × 60 s).

| presence before (hls entries) | now | after |
|---|---|---|
| none | 10:00:00 | [09:59:00–10:00:00] |
| [09:59:00–10:00:00] | 10:01:00 | [09:59:00–10:01:00] |
| [09:59:00–10:01:00] | 10:03:30 | [09:59:00–10:03:30] (gap 150 s) |
| [09:59:00–10:03:30] | 10:07:00 | [09:59:00–10:03:30], [10:06:00–10:07:00] (gap 210 s) |
| [09:59:00–10:07:00] | 10:05:00 | unchanged (late beacon) |

`deriveAttendance` (`lib/domain/attendance.ts:7-31`) then works unchanged. A class 10:00–11:00 with the 75 % threshold (`liveThresholdPct`, 03 §4.7): presence [09:59–10:41] and [10:44–11:00] gives 2,460 + 960 = 3,420 s, 95 %, present; [10:00–10:30] gives 1,800 s, 50 %, absent. Focus time uses `acceptFocusBeacon` (`lib/domain/ranges.ts:48-59`): at most real time plus 5 s and 120 s per beacon.

**Delay a viewer sees** (to be measured, §17): egress encoding about 1 s (unmeasured) + one 2 s segment + upload about 1 s + the player starting 3 target durations behind the live edge (hls.js default `liveSyncDurationCount` 3 × 2 s = 6 s) ≈ **10 s**. With 4 s segments it would be about 1 + 4 + 1 + 12 = 18 s at half the reads (§12.2). The note puts plain HLS at 10–30 s.

### 10.5 Series results — `lib/domain/series.ts`

Over the run's tests whose results are out (`results_published`; tests are assessments of mode `written_test`, `coding_test` or `lab_test`; quizzes and assignments are practice and do not count, §19 Q10). For each learner with an active enrolment: `scored` = Σ counted totals (a test not taken counts 0); `maxMarks` = Σ maximum marks of the released tests; `overallPct` = `roundHalfUp(100 × scored ÷ maxMarks, 2)`; `averagePct` and `bestPct` over tests taken; `averagePercentile` = mean of the counted attempts' `percentile` (`testStats`); `recent` = percentages of the last five tests taken by `opensAt`; `rank` = competition rank by `overallPct` among learners with `taken ≥ 1` (ties share a rank, the next rank skips, as `rankAll`, `lib/domain/results.ts:7-20`); `of` = that count. Learners with `taken = 0` get no rank.

Why missing tests count 0: everyone is measured over the same tests, so skipping a hard test cannot raise a rank; the learner still sees their average over tests taken.

Tests released: T1 (100 marks), T2 (50), T3 (50); Σ max 200.

| Learner | T1 | T2 | T3 | scored | overallPct | taken | averagePct | bestPct | rank / of |
|---|---|---|---|---|---|---|---|---|---|
| A | 80 | 40 | 25 | 145 | 72.5 | 3 | 70 | 80 | 1 / 4 |
| D | 70 | 45 | 30 | 145 | 72.5 | 3 | 73.33 | 90 | 1 / 4 |
| B | 90 | — | 45 | 135 | 67.5 | 2 | 90 | 90 | 3 / 4 |
| E | −5 | — | — | −5 | −2.5 | 1 | −5 | −5 | 4 / 4 |
| C | — | — | — | 0 | 0 | 0 | — | — | — |

(A: 80 %, 80 %, 50 %, mean 70; D: 70 %, 90 %, 60 %, mean 73.33; E's negative total comes from negative marking and is kept as marked.) One more vector: one released test of 3 marks, scored 1 → 33.33. With no released tests, no rows are written and the tab says "Results appear here once a test's results are out."

### 10.6 Reminders — `lib/domain/reminders.ts`

`reminderAt(start, now)` = `max(now, start − 15 min)`; a class scheduled less than 15 minutes ahead is announced at once; a class whose start has passed gets none.

| start | now | reminder |
|---|---|---|
| 18:00 | 09:00 | 17:45 |
| 18:00 | 17:50 | 17:50 (now) |
| 18:00 | 18:05 | none |

`dayItems(classes, tests, day)`: classes whose `scheduledStart` falls on `day` (IST) and are `scheduled`; tests that are published and open or close on `day`. Vector, day 2027-01-11: class at 2027-01-11 18:00 IST → in; class at 2027-01-12 00:10 IST → out; test opening 2027-01-11 10:00 and closing 2027-01-11 13:00 → in once, as "10:00 AM – 1:00 PM"; test opening 2027-01-04 and closing 2027-01-11 23:59 → in as "closes 11:59 PM"; a cancelled class → out. A run with no item sends no e-mail.

### 10.7 Invite rows — `lib/domain/csv.ts`

`parseInviteCsv(text)`: header row required; column `email` required, `name` optional (other columns ignored and named in the result: "Columns not used: phone, city"); at most 10,000 data rows (`readCsv(text, 10_000)`); e-mail trimmed and lower-cased, checked with `Email` (`lib/schemas/auth.ts`); name trimmed, up to 80 characters; an e-mail already in an earlier row is that row's error (`claim`, `:56-62`). All or nothing.

| Input | Result |
|---|---|
| `email,name` / `Riya@Example.com,Riya Sharma` | `[{ row: 1, email: 'riya@example.com', name: 'Riya Sharma' }]` |
| `email` / `asha@example.com` | `[{ row: 1, email: 'asha@example.com' }]` (the account's name is asked when they accept, M19 J3) |
| `name` / `Riya` | error row 0: `Missing column "email".` |
| `email` / `not-an-address` | error row 1: "This is not an e-mail address." |
| `email` / `a@x.com` / `A@x.com` | error row 2: `Email "a@x.com" already appears in row 1.` |
| 10,001 data rows | error row 0: "The file has more than 10,000 rows. Split it into smaller files." |
| `email,phone` / `a@x.com,98…` | ok, with `unused: ['phone']` |

`beaconSecFor(watching)`: 60 s up to 10,000 people watching, 120 s above (the playback answer carries it, and `gapSec` is 2.5 times it). Vectors: 1 → 60; 10,000 → 60; 10,001 → 120.

## 11. Security, privacy and abuse

- **Scoping.** Every new collection is tenant-owned. Every function checks the run (`offeringAccess`, `roomAccess`) and, for batch staff, `can(viewer, permission, { batchId })`; lists use `scopeFilter`. A scoped person creating a batch is refused (FORBIDDEN). The file route now finds lessons by key but only inside the viewer's workspace (M19's key prefix check stays), and only allows a run the viewer reaches.
- **Broadcast access.** The live playlist link is issued per viewer by M22's function, after the enrolment check, and expires (VID-03); the watermark names the viewer (VID-04). A student a host removed (`removed`, `lib/models/live-session.ts:47-54`) gets no playback and no stage. In a broadcast class the room admits only hosts and people on stage: a join by anyone else is removed by the webhook (§8.5), so a token kept from before cannot fill the room.
- **Recording consent.** Broadcast classes are always recorded; the stage invitation and the stage bar say "Everyone watching can hear you, and the class is recorded." Whether this needs a line in the privacy notice is M26's DPDP work (LCH-04).
- **Rate limits** (`lib/rate-limit.ts`): `hand` 10 a minute per person; `question` 1 per 30 s per person, and 20 per person per class (a count on `livequestions`); `invite-ws` (M19) counts new people invited; `beacon` stays 120 per 10 minutes per person (a broadcast sends 10); `stage-poll` 20 a minute per person for `myStage`.
- **Spam through invites.** An invitation names a workspace a stranger chose; M19's `invite-ws` limit (Institute 10,000 a day) caps it, and the superadmin sees invite counts (M19 console).
- **Personal data.** A CSV's rows live only in the job payloads (removed with completed jobs, `removeOnComplete`) and in up to 200 failure lines, kept on the invite document, which is deleted 90 days after it is made (TTL `expiresAt`, §5.4). Phone numbers are never taken from a CSV: an account's phone is its owner's (M19 §5.4). Questions are deleted after 90 days (TTL).
- **Forged beacons.** A script can keep a student "present" without watching, exactly as an open tab can today; presence never grows faster than real time, needs an active enrolment and a live broadcast, and a teacher can mark attendance by hand (audited, `live/actions.ts` `markAttendance`).
- **Stop link.** The reminder stop token is `sealData({ mid: membershipId, purpose: 'reminders' })` with no expiry (the RFC 8058 one-click link must keep working); it changes only that one membership's `reminderEmails`, never signs anyone in, and shows only the workspace's name.
- **Secrets.** None new. The egress gets the bucket's key in the request, as recording does (`lib/integrations/live.ts:184-198`).

## 12. Performance and cost

### 12.1 Query budgets (each on a declared index)

| Screen or job | Reads |
|---|---|
| Batches page | 1 count + 1 page of runs (`{ status, startsOn, _id }` or `{ courseId, startsOn, _id }`) + 1 `$group` of active enrolment counts for the 25 runs (`{ offeringId, status, _id }`) |
| People tab, any size | 1 page of enrolments + 1 `$in` of 25 memberships + 1 count; search: 1 text search (≤ 200) + 1 `$in` on enrolments |
| Copy lessons | 2 run reads + 1 lesson read (≤ 300) + 1 insert, 1 update, 1 audit (transaction) |
| File request | 1 lesson `find` on a key index (≤ 50) + the reach check, as today |
| Broadcast beacon | 1 session read (by id) + 1 enrolment `exists` + 1 attendance read and 1 write |
| Host's "watching now" | 1 count on `{ sessionId, lastSeenAt }`, at most every 30 s |
| Series results, teacher | 1 page of `seriesresults` on `{ offeringId, rank, _id }` + 25 memberships |

Load bar unchanged (02 §15.2): 300 requests a second with p95 under 800 ms, now with a 20,000-student batch in the load database (§15.4).

### 12.2 Cost per 1,000-viewer hour of broadcast

One class, 1,000 viewers, one hour, 2 s segments, 480p at 0.66 Mbit/s:

| Line | Arithmetic | $ |
|---|---|---|
| Segment reads | 3,600 s ÷ 2 s = 1,800 per viewer × 1,000 = 1.8 M | |
| Live playlist reads | about one per segment: 1.8 M | |
| R2 Class B | 3.6 M × $0.36 per million (`video-live-and-hosting-cost.md` §1) | 1.30 |
| Egress encoder | one 4 vCPU CPU-Optimized node, $84 a month (note §4), busy 100 hours a month (the note's assumption, §6) | 0.84 |
| R2 Class A writes | 1,800 segments + 1,800 live and 1,800 full playlist uploads = 5,400 × $4.50 per million | 0.02 |
| LiveKit room | teacher, up to 4 on stage, the egress: about 6 connections | ≈ 0.01 |
| Egress (data out of R2) | free | 0 |
| **Total** | | **≈ 2.17**, $0.0022 per viewer-hour |

Against the same 1,000 viewers on the room (note §3): $4.00 at 360p, $8.00 at 720p; LiveKit Cloud Scale $44; Cloudflare Stream Live $60; 100ms $72. At 10,000 viewers: reads $12.96 + encoder $0.84 + writes $0.02 = $13.82, $0.0014 per viewer-hour. The room is cheaper below about 320 viewers (0.87 + 0.0013 N = 0.004 N), so between 150 and 320 students broadcast is chosen for capacity and order, not cost. With 4 s segments the reads halve ($0.65) at about 18 s of delay instead of 10 (§10.4). The encoder line is the note's unverified sizing; LiveKit says a RoomComposite uses 2–6 CPUs; T7 measures it.

The MP4 recording costs storage only: 0.30 GB per class-hour × $0.015 per GB-month = $0.0045 a month ($0.0056 from 2027 at $0.0185); it comes from the same encode, so it adds no encoder. The segments (another 0.30 GB) live one day. A learner's data: 0.30 GB an hour, Rs 2.1 at Rs 6.95 per GB (note §1).

### 12.3 Capacity

- **Encoders:** one egress instance per concurrent broadcast (LiveKit: one room per instance, at least 4 CPUs and 4 GB). Ten concurrent broadcasts need ten instances; the platform's live dashboard (M26, LCH-07) shows them. When none is free the start job retries and the host sees "Starting the broadcast…" then the failure banner (§7.3).
- **R2 bandwidth:** 100 Gbps per account by default ÷ 0.66 Mbit/s ≈ 150,000 concurrent viewers across the platform before R2 throttles; raising it is a request to Cloudflare (R2 limits page).
- **R2 write rate:** each playlist key is written every 2 s, under R2's one write per second per key.
- **Playback links:** each viewer asks for 300 segment links every 10 minutes: 10,000 viewers make 17 requests a second, each signing 300 links with M22's `presignMany` at 17 µs a link (M22 §2, measured) = 5 ms, about 0.09 of a core in all.
- **Beacons:** 10,000 viewers at 60 s = 167 requests a second; 50,000 at 120 s = 417. Each is one session read, one `exists` and one write; T14's k6 run measures it beside the page load.
- **Notices:** in-app rows for reminder kinds (`live.soon`, `test.open`) expire after 7 days instead of 90 (`notify` takes the keep time from the kind): a 50,000-student batch with a daily class writes 100,000 reminder rows a day; at 7 days that is 0.7 M rows instead of 9 M.
- **E-mail:** at most one reminder e-mail per learner per batch per day with something on it: a batch with a daily class costs 30 × $0.10 ÷ 1,000 = $0.003 per learner-month (SES, note §5), against the model's $0.0004 for 4 e-mails (02 §15.3). The stop link lowers it.
- **Worker:** a 10,000-row invite is 20 jobs of 500; a 50,000-student finalize is 50 transactions of 1,000; a series of 50 tests for 50,000 learners streams 2.5 M counted attempts once per results release.

## 13. Migration and rollout

- **Existing data.** Runs made before M23 have no dates: they show "No dates" and behave as `running` with no end. University runs (M24) are unaffected; `batches` stays off for Individual. Recordings stay MP4. No document is rewritten.
- **Indexes.** `npm run db:indexes` builds the new indexes, including the three lesson key indexes over existing lessons (one entry per lesson file; built online). Run it before the web deploy (03 §8.5). The run's unique index changes shape (§5.1), and `scripts/sync-indexes.ts` never drops an index: T1 adds `scripts/migrate-run-index.ts`, which drops the old unique index and builds the partial one, refuses to run when two runs would break the new one, and is run once per environment before T4 ships (recorded in `PROGRESS.md`).
- **Deletes.** From T5 every lesson file deletion goes through the release job; an object kept by mistake costs storage only, while an object deleted by mistake loses a lesson, so the delay errs toward keeping.
- **Order of release.** T1–T3 (models, rules, large runs) can ship alone and change nothing visible. T4–T6 and T11 (batches, copy, invites, screens) ship together. T7–T8 and T12 (broadcast) ship once Egress runs in production (`LIVEKIT_EGRESS=on`) and T7's measurements are recorded. T9–T10 and T13 last.
- **Switching back.** Batches: the superadmin turns `batches` off for a workspace (its runs stay, M20). Broadcast: setting `BROADCAST_FROM` to 50,000 in `lib/schemas/live.ts` and deploying makes every class a room again; a class already broadcasting ends normally. Reminders: the scheduler and delayed jobs can be removed by reverting T10; nothing else reads them.

## 14. Tasks

Database → backend → frontend → tests. One commit per task on `main`. Before T1, read 02 §6–§7, 03 §2–§4, 04-UX, M19 §5–§6 and §10, and the M20–M22 files for the names this file assumes (§19 Q9–Q11).

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T1 | Models and schemas | `lib/models/{offering,lesson,enrollment,live-session,attendance,notification}.ts`, M19's `lib/models/membership.ts`; new `lib/models/{run-invite,live-question,series-result}.ts`; `lib/schemas/{runs,series,live,content,jobs,uploads,structure}.ts`; `scripts/sync-indexes.ts` list | §5 exactly; `npm run db:indexes` creates every index; the model-list test (M19) passes | `M23(models): batch dates, invites, broadcast, questions and series results` |
| T2 | Pure rules | `lib/domain/{runs,live,series,reminders}.ts`, `lib/domain/attendance.ts` (`extendPresence`), `lib/domain/uploads.ts` (`familyOf`, `toDelete`), `lib/domain/csv.ts` (`parseInviteCsv`), each with its test | every vector of §10 passes | `M23(domain): batch phases, presence from the player, series standing` |
| T3 | Large runs | `lib/data/enrolment.ts` (new: `assertRoom`, `enrol`), `lib/data/{classroom,live,assessments,results,notify}.ts`, `app/(app)/courses/actions.ts`, `app/(app)/courses/[offeringId]/{live,assessments}/actions.ts`, `worker/jobs/{compute,mail}.ts`, `lib/queue.ts` (`queueRunNotice`), M19's `platformSetModules` | §8.2 and §8.7 `runNotice`, `finalizeLiveSession`; a 20,000-student run's People, Live and Overview open under 800 ms p95 locally | `M23(scale): page every roster and fan out notices in the worker` |
| T4 | Batches server | `lib/data/runs.ts`, `app/(app)/batches/actions.ts`, `lib/auth/access.ts` (`scopeFilter` for batches) | §8.1; scope rules of §6 | `M23(batches): create, date and scope batches` |
| T5 | Shared files and copying | `lib/data/content.ts` (`releaseLessonFiles`), `app/(app)/courses/[offeringId]/content/actions.ts` (`copyLessons`, five delete sites), `app/api/files/[...key]/route.ts`, `worker/jobs/media.ts` (or M22's packaging job), `worker/jobs/compute.ts` (`releaseFiles`) | §8.3, §8.4, §10.2 | `M23(copy): copy a batch's lessons and share their files safely` |
| T6 | Invites and joining | `app/(app)/courses/[offeringId]/people/actions.ts`, `worker/jobs/compute.ts` (`runInvite`), M20's join action, `lib/domain/email-templates.ts` ("added to batch"), `public/samples/invite-students.csv` | §8.4a; a 10,000-row file finishes in the worker with the right counts | `M23(invites): invite thousands into a batch by file, list or link` |
| T7 | Live adapter | `lib/integrations/live.ts`, `lib/integrations/live.test.ts` | step 1: the five checks of §9.1 run on local LiveKit and RustFS and recorded in `PROGRESS.md` with the CPU measured; then `startBroadcast`, the `broadcast` webhook event, topic `stage` | `M23(egress): broadcast a room as HLS to the bucket` |
| T8 | Broadcast server | `lib/data/broadcast.ts`, `app/(room)/actions.ts`, `app/(app)/courses/[offeringId]/live/actions.ts`, `app/api/webhooks/live/route.ts`, `app/api/beacon/route.ts`, `lib/data/live.ts`, `lib/data/recordings.ts`, `worker/jobs/compute.ts` (`startBroadcast` op) | §8.5, §8.6; a 200-student class broadcasts locally | `M23(broadcast): stage, questions and attendance for broadcast viewers` |
| T9 | Series | `lib/data/series.ts`, `worker/jobs/compute.ts` (`seriesSummary`, queued from `testStats`), `lib/data/assessments.ts` (schedule order) | §10.5 rows written for a seeded series | `M23(series): results across a run's tests` |
| T10 | Reminders | `worker/jobs/compute.ts` (`liveReminder`, `testReminder`, `reminderDigest`), `worker/index.ts`, `lib/queue.ts`, the schedule and publish actions, `lib/integrations/mail.ts` (`headers`), `lib/schemas/jobs.ts` (`MailSend.headers`), `lib/domain/email-templates.ts`, `app/(auth)/r/[token]/{page.tsx,actions.ts}` | §8.7, §10.6; Mailpit shows one e-mail per batch on a day with items, none on an empty day | `M23(reminders): remind learners of classes and tests` |
| T11 | Batch screens | `app/(app)/batches/page.tsx`, the run's Overview, Content and People pages, `components/app-nav.tsx` (menu item by module) | §7.1–§7.2, 04-UX checks pass | `M23(screens): batches, copy, invites and join link` |
| T12 | Live screens | `components/broadcast-view.tsx` (new), `components/live-room.tsx` (Hands, Questions, broadcast status), the room page, the Live tab labels | §7.3 on a phone and a laptop | `M23(live): watch, raise a hand and ask in a broadcast` |
| T13 | Series and profile screens | `app/(app)/courses/[offeringId]/results/page.tsx`, the Assessments tab, M19's profile section, the run layout's tabs | §7.2 Results, §7.5 | `M23(results): a series' results for learners and teachers` |
| T14 | End-to-end and load | `tests/e2e/{batches,broadcast,series}.spec.ts`, `tests/e2e/ux.spec.ts` (M23's pages), `tests/load/{broadcast-beacon,big-batch}.js`, `scripts/seed-load.ts` | §15 green; numbers in `PROGRESS.md` | `M23(tests): journeys and load for institutes` |
| T15 | Documents | `docs/02-ARCHITECTURE.md` (§11 jobs, §12.3, §17 ADR-31 detail), `docs/03-ENGINEERING.md` (§4.4 purpose, §4.5 jobs, §4.6 kinds, §4.8 CSV, §5.3 limits, §5.5 audit, §6.4 `broadcast-view`), `docs/PROGRESS.md` | every contract changed here is written there | `M23(docs): record the institute contracts` |

Notes:

- **T3** goes first among the backend tasks because T6 and T8 rely on runs above 1,000. If M21 already lifted the cap for sold runs, keep only what it did not do and say so in `PROGRESS.md`.
- **T1** also adds `scripts/migrate-run-index.ts` (§13) and `deletePrefix` needs nothing new installed.
- **T5:** M22 replaces `transcodeLesson` with `packageLesson`, whose step 8 writes `stream` with `Lesson.updateOne({ _id, fileKey }, …)` and whose failure handler does the same (M22 §8). Both become `Lesson.updateMany({ fileKey }, …)` and expire `content:<offeringId>` for each run touched, so a copy made while its video is being packaged becomes ready with it. M22's `deleteLesson` queues `media/deletePackage` at once; from T5 that goes through `releaseFiles`, which queues `deletePackage` only for a family no lesson holds.
- **T7** is the only task that may change a vendor call. If the checks show the egress cannot write keys under one prefix, or reports segment results differently, change the adapter's interface and this file, not the callers.
- **T8:** the start of a broadcast must not block `startSession`; the egress starts from the job after the first host joins (a RoomComposite needs an open room, `lib/integrations/live.ts:181-182`).
- **T11–T13:** each modal and panel uses the one modal and side panel of 03 §6 (UX-33); M20's `ux.spec.ts` gets the new pages added to its list.

## 15. Tests

### 15.1 Unit (Vitest, beside the code)

Every vector of §10: `runPhase`, `joinState`, `enrolmentLimit`, `familyOf` and `toDelete`, `deliveryFor`, `extendPresence` with `deriveAttendance`, `seriesStanding` (including ties, a negative total, no released test), `reminderAt`, `dayItems`, `parseInviteCsv`, `beaconSecFor`. The adapter's `startBroadcast` request shape and `parseWebhook` for a segmented egress, against a mocked SDK (`lib/integrations/live.test.ts`).

### 15.2 Integration (Vitest, MongoDB, Redis; adapters mocked)

- **Isolation (M19 rule):** every new DAL function (`listRuns`, `getRunFacts`, `getLatestInvite`, `getBroadcastPlayback`, `myStage`, `listQuestions`, `watchingNow`, the series readers) called by a member of workspace A never returns a record of workspace B with the same course codes, e-mails and batch names; the file route refuses a key of B.
- **Batches:** create with a scoped membership → FORBIDDEN; dates out of order → VALIDATION; scoped Support lists only their batches' people and resets only them.
- **Copy:** 84 lessons copied with the same keys; the target's limits enforced; deleting the source lesson leaves the object (release job run with the copy present) and the copy's student downloads it through `/api/files`; deleting both copies deletes the family after the job.
- **Media:** a copy made with `transcode: 'pending'` becomes ready when the job finishes.
- **Invites:** a 1,200-row file makes 3 jobs; counts add up; an ended batch, a full batch and the `invite-ws` limit refuse; a repeat of the same file adds nobody (`already`).
- **Large runs:** with 20,000 enrolments, `listRoster` reads 25 rows; `tellStudents` no longer reads the roster in the action; finalize writes 20,000 rows in 20 transactions and, interrupted after 7, resumes without counting engagement twice.
- **Broadcast:** `startSession` with 151 students sets `broadcast`; a non-stage participant's join is removed; `bringOnStage` beyond 4 → CONFLICT; questions over 20 → CONFLICT; a beacon from a non-enrolled user → 404; 3 beacons a minute apart extend one presence entry; a 4-minute gap opens a second; finalize marks present at 75 %.
- **Series:** results released on 3 tests write the §10.5 rows; a regrade queues the job again; a learner sees only their own row.
- **Reminders:** a class moved after scheduling replaces its reminder job; the digest sends one e-mail per learner per batch with items and none to a learner whose `reminderEmails` is false; the stop token turns it off and on.

### 15.3 End to end (Playwright)

- `batches.spec.ts`: J1, J2, J3 (a 50-row file and its failure panel), J4 with a second browser, J5.
- `broadcast.spec.ts`: with `BROADCAST_FROM` lowered by the e2e seed to 2 students, a teacher starts a class, a student's player starts (fake media), raises a hand, is brought on stage, speaks, is sent back; a question reaches the teacher; after the end the recording plays. Requires LiveKit with Egress in CI (03 §7.6); where Egress is absent the spec skips with a message, and the manual checklist covers it.
- `series.spec.ts`: J8 with two released tests; learner and teacher views.
- `ux.spec.ts` (M20): `/batches`, the batch's People and Results tabs, each M23 modal opened at 1366×768 and 360×800.

### 15.4 Load (k6)

- `tests/load/big-batch.js`: one run of 20,000 students in the load database (`seed-load.ts --batch 20000`); teachers open People (search and paging), Live and Overview at 20 requests a second beside `pages.js` at 300: p95 under 800 ms, errors under 0.5 %.
- `tests/load/broadcast-beacon.js`: 10,000 virtual viewers sending a broadcast beacon every 60 s (167 a second) for 10 minutes beside `pages.js`: same bar; record the database's write latency.

## 16. Acceptance criteria

| Id | Criterion | Checked by |
|---|---|---|
| AC-M23-01 | An Institute admin creates a batch with three filled-in fields and lands in it; a scoped person cannot create one | e2e `batches` J1; integration |
| AC-M23-02 | After its end day a batch refuses invites, its join link and checkout, shows under "Past", and its learners still open its lessons and results | integration; e2e |
| AC-M23-03 | A membership scoped to two batches sees and acts on those two only, in Batches, People and resets | integration; e2e J5 |
| AC-M23-04 | Copying a batch's lessons gives the same keys; deleting a lesson in either batch never removes a file the other uses; both deleted, the files go within the release delay | integration |
| AC-M23-05 | A copied lesson's video, notes and thumbnail open for a student of the copy and not for a student of neither | integration on `/api/files` |
| AC-M23-06 | A 10,000-row CSV is checked in the action (row errors, all or nothing) and processed in the worker with correct counts and up to 200 failure lines | integration; manual J3 |
| AC-M23-07 | A run holds up to 50,000 students (1,000 with engagement, projects, evaluation or outcomes on); People, Live, Overview and the attendance sheet page; no action reads a whole roster | integration; `big-batch.js` |
| AC-M23-08 | A class of a batch over 150 active students starts as a broadcast; viewers watch through M22's player within 30 s of the teacher joining; the delay is under 15 s | manual stopwatch; e2e |
| AC-M23-09 | A viewer with a raised hand can be brought on stage (at most 4), is heard in the broadcast, and is sent back | e2e `broadcast` |
| AC-M23-10 | A viewer's written question reaches the hosts' Questions list; limits hold | integration; e2e |
| AC-M23-11 | Broadcast viewers get attendance from beacons and the 75 % rule; the sheet and counts are live | integration; manual |
| AC-M23-12 | A broadcast class ends with its MP4 recording on the class page, as any recorded class; its segments are gone from the bucket a day later | manual; integration (`cleanBroadcast`) |
| AC-M23-13 | A series run shows tests in date order; results for learner and teacher match §10.5; nothing limits the number of series a workspace has | integration; e2e `series` |
| AC-M23-14 | Reminders: in-app 15 minutes before a class and when a test opens; one morning e-mail per learner per batch on days with items; the stop link works without signing in | integration; Mailpit |
| AC-M23-15 | Every M23 screen follows 04-UX: details read-only with Edit; New and Edit in modals of at most 8 fields that do not scroll at 1366×768; rows open side panels; controls as §7 (dropdowns, date pickers, checkboxes, drop area; no pill chooses anything); one main button named by its action; main content and button visible without scrolling at 1366×768 and 360×800 | `ux.spec.ts`; checklist step 12 |
| AC-M23-16 | The load bar holds with a 20,000-student batch and 10,000 broadcast viewers' beacons | k6 output in `PROGRESS.md` |
| AC-M23-17 | Isolation: no M23 function returns another workspace's record | `npm run test:integration` |

## 17. Validation checklist

A person signs off each step in `PROGRESS.md`.

1. As superadmin, set a test workspace to Institute; **Batches** appears in its menu; an Individual workspace has none.
2. Create a course and two batches ("Morning", "Evening") with dates; edit Evening's end date to yesterday: it moves to Past, its join link says "This batch has ended", its learners still open lessons.
3. Upload two videos and a PDF to Morning; copy into Evening; open the same lesson in both as students; delete it in Morning; after ten minutes it still plays in Evening; delete it in Evening; after ten minutes its objects are gone from the bucket.
4. Invite a CSV of 1,000 test addresses (`example.com`) with three broken rows: see the row errors; fix, upload; watch the progress; open the failure panel; read one invitation and one "added" e-mail in Mailpit.
5. Open the join link in a private window, sign up and join; turn the link off and try again; make a new link and check the old one fails.
6. Give a Support person two batches; sign in as them; they see only those batches' people and can send a reset link only to them.
7. Seed a batch above 150 students; start a class; time from **Start class** to a phone's player showing the teacher (target under 30 s) and the delay with a stopwatch on screen (target under 15 s; write both down).
8. On a phone on mobile data, watch 10 minutes; note the data used against 0.30 GB an hour; check the watermark and that the page warns nothing breaks when the tab sleeps and wakes.
9. Raise a hand, get brought on stage, speak; confirm others hear it in the broadcast; send back; ask three questions, see them answered.
10. End the class; check attendance: a viewer who watched 50 of 60 minutes is present, one who watched 20 is absent; play the recording.
11. Build a three-test series, release results; compare the Results tab with a hand calculation by §10.5.
12. **UX (04-UX):** on every M23 screen at 1366×768 and on a 360×800 phone: details are text with **Edit** (UX-01, UX-02); New batch, Edit batch, Copy lessons, Invite students and Add students are modals that do not scroll (UX-04, UX-05); rows open side panels (UX-12); dates use date pickers, courses and batches use dropdowns, the copy option and reminder settings are checkboxes, the CSV is a drop area, and no pill is clickable (UX-15, UX-16); one main button per screen named by its action (UX-25); the main content and button show without scrolling (UX-21); dropping a student offers Undo (UX-27); empty states say what to do (UX-28).
13. Check Mailpit on a day with a class: one "Today in <batch>" e-mail; click the stop link signed out; no e-mail the next day; in-app reminders still arrive.
14. Read the k6 results and T7's egress CPU figure in `PROGRESS.md`.

## 18. Risks

| Risk | Mitigation |
|---|---|
| Egress capacity: a RoomComposite takes 2–6 CPUs and one instance per broadcast; many institutes at 7 PM | Size egress hosts from T7's measurement; the start job retries and the host is told; the superadmin sees failed starts; LCH-07 shows the cost per workspace |
| An egress fails mid-class | Up to five restarts under new prefixes; players ask for a fresh source after 20 s of no segments; the earlier attempts' playlists stay as recordings |
| The delay is longer than 15 s on real networks | 2 s segments; measured in step 7; M22's player may lower `liveSyncDurationCount` to 2 if stalls stay rare |
| M22's links need a web request per playlist refresh | Named in §19 Q9 before T8 starts; 10,000 viewers would be 5,000 requests a second |
| A file deleted while another batch uses it | Reference check in the job, after a delay, on indexed keys; integration tests; deletes err toward keeping |
| Whole-roster reads left somewhere | §8.2's list from a code search of `Enrollment.distinct` and `MAX_ENROLLMENTS`; the 1,000 limit stays where module readers need it; `big-batch.js` |
| Reminder e-mail cost and spam complaints in big batches | One per batch per day; one-click stop; List-Unsubscribe headers; in-app reminders free |
| Notification rows grow with big batches | 7-day life for reminder kinds |
| Recording people on stage without consent | The stage invitation says so; privacy notice in M26 |
| A course sells the wrong batch, or one that ended | `sellBatch` accepts only an open batch of the listing's course; checkout refuses an ended or full one; join links refuse sold batches (§8.1, §8.4a) |
| Two meanings of "batch" in code | New code says "run"; §19 Q7 renames the university model in M24 |

## 19. Open questions

| # | Question | For | Recommendation | Blocks |
|---|---|---|---|---|
| Q1 | May an institute take learners' payments into its **own gateway account** (payments note §8, option c: the platform never touches the money, no section 52 TCS, the institute's GST and invoices stay its own), with the platform billing its fee to the institute? | @owner, with the accountant | Not at launch. Sold batches go through M21 as platform-seller (D12). An institute that collects its own fees enrols students by invite or link (built here) and pays nothing per sale. Revisit when a GST-registered institute asks; it needs a per-workspace payment configuration with stored secrets, invoicing of the platform's fee to the institute, and a decision on how the fee is measured without seeing the sale | Nothing in M23. A "pay the institute" checkout is a new milestone |
| Q2 | Should a learner lose access some time after a batch ends ("validity", common in coaching)? | @owner | No by default: records and results stay the learner's, and ending access needs published terms (payments note §5). If institutes ask, add "Access ends N days after the batch ends" per batch as a Could | Nothing; M23 keeps access |
| Q3 | Is 50,000 students per batch enough, and should a bulk invite file be 10,000 rows (M19's `invite-ws` gives an Institute 10,000 new invitations a day)? | @owner | Yes to both; a larger group is split into batches; the superadmin may raise `invite-ws` for one workspace | Nothing |
| Q4 | **WhatsApp reminders** through the workspace's own account (INS-06 Should): build the adapter now or wait? | @owner | Wait. It needs per-workspace credentials stored encrypted (today every secret is an environment variable, 03 §5.6), Meta onboarding per workspace (a pasted token or becoming a Meta Tech Provider for embedded sign-up), approved utility templates, and learners' phone numbers with their opt-in (accounts' phones are optional, M19 §5.4). E-mail and in-app are built | INS-06's WhatsApp half, recorded as not built |
| Q5 | Add a second broadcast rendition (720p for laptops or 240p for weak phones)? | @owner, @dev | No at launch: each rendition is another egress (2–6 CPUs). Revisit with T7's CPU figure and learners' complaints | Nothing |
| Q6 | May a teacher force a broadcast for a class under 150, or a room above it? | @owner | No: automatic keeps the choice out of teachers' hands (R3); `BROADCAST_FROM` is one constant | Nothing |
| Q7 | Two meanings of "batch": the university intake (`lib/models/batch.ts`) and the institute's batch (a run) | @dev (M24) | Rename the university model to `Intake` in M24 (collection `intakes`, `Membership.batchId` → `intakeId`, `listBatchesForSelect` → `listIntakesForSelect`). `Membership.scope.batchIds` (M19) keeps run ids. M23's new code says "run" everywhere except the module key, the permission key and screen words | Nothing in M23 |
| Q8 | Copy a batch's **tests** with its lessons, dates moved by the gap between start dates? | @owner | Yes, as a Could after M23: it makes re-running a test series one step | Nothing |
| Q9 | **M22** plays a lesson through `GET /api/video/[lessonId]/[playlist]`, re-checking access with a sealed ticket each time the media playlist is read (M22 §8). A live playlist read through that route every 2 s would be 5,000 web requests a second for 10,000 viewers. How does a broadcast viewer reach `<prefix>/live.m3u8` and its segments? | @dev (M22, M23) | Read from R2 directly, with links issued in batches: one presigned link to `live.m3u8` valid for the class's length plus 30 minutes (R2 allows 1 s to 7 days, reusable), and, because the playlist names segments relatively and a relative name loses a link's signature, the player's loader asks `getBroadcastPlayback` for links to the next 300 numbered segment names (10 minutes at 2 s) before it needs them: 10,000 viewers make about 17 requests a second instead of 5,000. Issued per viewer after the enrolment check, with M22's watermark and device limit. A link shared during the class works until it expires; the watermark names its owner. To verify in T8 step 1: segment names follow `filenameSuffix: INDEX`. M22's `getPlayback` already authorizes by the lesson's run, so copied lessons play | T8, T12 |
| Q10 | **M20** names the test modes. Which modes count as a series' tests? | @dev (M20) | `written_test`, `coding_test`, `lab_test` as today; quizzes and assignments are practice | T9 |
| Q11 | A course with several open batches: should the course page let a buyer choose one (M21 sells one run per listing, `listings.offeringId`, and leaves "more than one run sold per course" to M23)? | @owner | Not now: `sellBatch` (§8.1) moves the course page to the next batch in one click. A choice at checkout adds a field to M21's checkout, order and refund; build it when an institute sells two batches of one course at once | Nothing in M23 |
| Q12 | How do institutes that **sell nothing** through the platform pay for live broadcast, storage and e-mail (research report, open questions)? | @owner | Do not block M23. Show each workspace's cost first (LCH-07, M26), then set a per-active-learner price for workspaces whose sales do not cover it | Nothing in M23 |



