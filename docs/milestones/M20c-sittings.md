# M20c · Sittings at the edge

| | |
|---|---|
| Depends on | M19b (the main site behind Cloudflare, R2, `infra/`); M20b T1 to T3 (`papers`: a paper stored once; an attempt that keeps references; `buildPaper(source, seed)`); M19 (the student's session on an address, `viewer`, the 28 permissions) |
| Requirements | EXM-01 … EXM-08 (01 §12.2c); it delivers TST-08 for objective tests |
| Decisions | D28 (tests are taken at the edge), D25 (cheap by design), D26 (the database stays small), D1 (records live), D3 (proved by load tests) |
| Modules | `tests` and `assessments`: how an objective test or quiz is taken changes; nothing is added to a menu |
| Permissions | — |
| Collections | Changed: `assessments` (`pack`, one index), `submissions` (`sheetKey`, `via`) |
| Routes | New: `/take`, the page such a test is taken on. Changed: a test's page, the app's attempt routes under `app/api/mobile/v1/` (one new: `…/assessments/[assessmentId]/ticket`). New, on Cloudflare and not in `app/`: `/sit/*` on the main site's host |
| Packages | `wrangler` and `@cloudflare/workers-types`, development only, pinned in T2's commit with their reason in `03-ENGINEERING.md` §1.2 |
| Env vars | `EDGE_URL` (the service's address), `EDGE_TICKET_KEY` (signs tickets; the service holds the same secret), `EDGE_PAPER_KEY` (M27; locks papers and names attempts; our server's alone), `EDGE_QUEUE_ID`, `CLOUDFLARE_ACCOUNT_ID`; `CLOUDFLARE_API_TOKEN` gains the right to pull the queue. `EDGE_QUEUE_API` only where a test stands in for Cloudflare |
| Components | `edge-sitting` (client): getting ready, and the lobby's Start; `forget-tests` (client): a sign-in screen clears what was kept. `assessment-runner` gives out `Runner`, the screen both ways of saving share |

## 1. Goal

A coaching centre gives a mock test to 40,000 students at ten on Sunday. Today every Start, every saved answer and every hand-in is a request to our server and a write to the database: `startAttempt`, `saveAnswer` and `submitAttempt` in `app/(attempt)/…/attempt/actions.ts`. M20b's own bar is 83 starts and 250 saves a second through the database, and the database plans we mean to stay on allow 100 or 500 operations a second in all (02 §15.4).

After M20c the paper is on each student's device before ten, locked. At ten the device asks a small service on Cloudflare for the key; answers are stored there, a few metres of network from the student; a hand-in goes onto a queue. Our server and the database take no part while the test runs. Afterwards the job worker draws the hand-ins from the queue a hundred at a time, writes them, and marks them with the same pure functions as today.

A student notices that Start is instant and that a dropped connection loses nothing. A teacher notices nothing, except that the count of who has started is always there. If our server is down during the test, nobody taking it can tell.

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| D28 | A test is taken at the edge, "more optimal and better", and "can still handle the scale" | The whole milestone |
| D26 | The database stays on Atlas and climbs its plans slowly | The database must not be in the path of a test being taken |
| 01 §12.2b TST-08 | "5,000 students start a test within a minute, under load test" | EXM-07 raises it to 50,000 in one second for objective tests |
| AGENTS.md law 6 | "Answer keys and hidden test cases never reach the browser" | A pack holds no key and no explanation; the service never sees one; marking stays in the job worker |
| AGENTS.md law 7 | Marks come from pure functions; every change to a mark is in the audit log | Marking is `lib/domain`, unchanged. Starting, saving and handing in write no audit row today, so the ingest writes none (§19 Q10); a later change to a mark is audited as before |
| Cloudflare, Durable Objects pricing and limits (fetched 17 Dec 2026) | A request $0.15 per million; 20 incoming WebSocket messages count as one request; a row written $1 per million; an object that only waits on a WebSocket is not charged for time; about 1,000 requests a second for one object; 10 GB an object | One object for each sitting. A sitting of 60 saves costs about $0.00008 (measured, §12) |
| Cloudflare, Queues pricing, limits and pull consumers (same day) | $0.40 per million operations, three for a message; 5,000 messages a second for a queue; a message at most 128 KB; kept up to 14 days; "consuming messages from existing infrastructure outside of Cloudflare Workers" over HTTP, 100 at a time | The hand-in notice is small and points at the sheet in R2; our job worker pulls |
| Cloudflare, data location (same day) | An object is created "close to where the first request is made"; hint `apac`; it does not move afterwards | Measured in T0 from one laptop in India: its provider carries the trial's address to Marseille, so the sittings were made in Paris, Marseille, Milan and London; the room's parts, with the hint, in Singapore, Hong Kong, Seoul, Osaka and Tokyo. A save still came back in 218 ms for 95 in 100 |
| Cloudflare, Free plan (read again 24 Dec 2026) | Durable Objects with SQLite storage and Queues are on the Free plan, with daily limits: 100,000 rows written and 10,000 queue operations among them | Enough for about 1,300 sittings of 60 saves a day, so for the test server and not for a load test. The trial ran on the Workers Paid plan ($5 a month) |
| Cloudflare, API limits and pull consumers (read 24 Dec 2026) | 1,200 calls in five minutes for one account's user, over which every call is refused for five minutes; at most 100 messages a pull; whether an empty pull is billed is not said (unverified) | 50,000 hand-ins are about 1,000 calls, a pull and an acknowledgement for each hundred. One job pulls for every workspace |

Facts from the code (17 Dec 2026), to be read again after M20b T3:

- `startAttempt` (`attempt/actions.ts:54`) checks the window and the grant, builds the paper and inserts the attempt. `saveAnswer` (`:184`) reads the attempt and writes one answer. `submitAttempt` (`:475`) hands in through `handInAttempts` (`lib/data/attempts.ts:78`), which is also what the sweep calls for those who closed the page.
- The order of an attempt's questions and options comes from its id (`buildPaper(source, seed)`, `lib/data/papers.ts:136`).
- Extra minutes for one person and for everyone exist (TP-07) and are read from the database when an answer is saved.
- `runCode` (`:273`) needs the code runner; `proctorBeat` (`:369`) and `addSnapshot` (`:451`) write proctoring events and photos.
- The student app takes a test through `app/api/mobile/v1/assessments/**` and `submissions/**`.

## 3. Scope

### In

| Id | What is built |
|---|---|
| EXM-01 | Publishing an objective test packs its paper, without keys, into R2; the attempt page downloads it, locked, as soon as it is opened |
| EXM-02 | Start, save and hand-in go to the service; no request to our server and no database operation |
| EXM-03 | "Saved" is shown only after the service has stored the answer; the device keeps every answer until then and sends again by itself |
| EXM-04 | The service's clock decides; an alarm hands in at the deadline; extra minutes and "end now" reach sittings in progress |
| EXM-05 | The job worker pulls hand-ins, writes them in bulk and marks them. The activity log has no line for each (§19 Q10) |
| EXM-06 | The teacher's page for a running test shows started, answering and handed in, from the service |
| EXM-07 | Load proof: 5,000, then 50,000 starts in one second; our server stopped for five minutes in the middle; a cost under ₹0.01 a sitting |

### Out

| Out | Why |
|---|---|
| Coding questions | `runCode` needs the code runner; a test with one keeps today's path. EXM-08 (Could). M20d moves the runner itself to Cloudflare; the answers of such a test still go through the origin |
| Proctored tests | A beat and a photo are kept on the attempt in the database (`proctorBeat`, `addSnapshot`), and a test at the edge has none until it is handed in. Such a test keeps today's path (§19 Q8). EXM-08 |
| Written answers longer than 100 KB, and file answers | They keep today's path: an upload is a presigned PUT already |
| Results, ranks and analysis | Unchanged: the job worker computes them after marking (`testStats`) |
| A course's short quiz with no time limit | Kept on today's path unless T0 shows no reason to; §19 Q3 |
| Lesson progress through the service | M22 |

## 4. Journeys

### J1 · A student takes a test (typed: the answers)

1. On Saturday Riya opens **Tests** on her phone and taps Sunday's test. The page says "Sunday 10 Jan, 10:00 AM · 180 minutes · 180 questions" and, a moment later, "Ready on this phone." The paper is on the phone, locked.
2. On Sunday at 9:58 she opens it again: "Starts in 2 minutes." At 10:00 the button reads **Start**. She taps it and the first question is there at once.
3. She answers. Beside the clock: "Saved" a moment after each change; "Saving…" while a change waits.
4. In a tunnel the line reads "No connection. Your answers are kept on this phone." She goes on answering. When the connection returns it reads "Saved".
5. Her phone dies. She signs in on her brother's phone, opens the test, and is at the question she left, with the answers that were saved and the time that is left.
6. At 1:00 PM the test hands itself in. "Handed in at 1:00 PM. Your result comes when your teacher publishes it."

### J2 · A teacher watches and helps (typed: the minutes)

On the test's page while it runs: "31,204 started · 30,870 answering · 334 handed in", refreshed as she looks. **Give minutes** → **Who** (Everyone, or a student) and **Minutes** → "Everyone has 10 more minutes." It reaches every phone within a few seconds. **End for everyone** asks to be sure. **Message everyone** puts a line at the top of every running test ("Question 12: read 5 for 6").

### J3 · Our server is down

Nobody taking the test sees anything. A student who opens the test's page for the first time during those minutes sees "We cannot open this just now. Try again in a minute." The hand-ins wait and are marked when the server is back.

### J4 · A student who was removed

A student removed from the test after opening its page holds a ticket. The test's room has told her sitting, which refuses the Start: "You are no longer in this test. Ask your teacher."

## 5. Data model

**`assessments.pack`** (T4; null unless packed): `{ sha256, bytes, small, pool, keyName, packedAt, settledAt }`. `sha256` is the hash of what the pack holds and names its two files; `bytes` is the size of the plain one and `small` (M27) of the squeezed one, for the student's page; `pool` is the hash that names the file of bank questions, null when no section draws. `keyName` (M27) says which of our keys its papers and attempt ids are made with. `settledAt` (T5) is when the test was over and every sheet handed in was an attempt here; until then its results wait. Null for a test that keeps today's path, and until the test's room is open, and again 30 days after the last window closed, when its files are deleted (M27, 03 §5.10). The index `pack_awaited` (`pack.settledAt`, `opensAt`, only where there is a pack) finds the tests whose hand-ins are awaited.

**`assessments`** gain (T7) `minutes` (extra minutes everyone has in all, 0 to 600), `endedAt` (when its teacher last ended it for everyone; null) and `messages` (`[{ text, at }]`, what was written to everyone, the last 20). `extraTime` stays what one person has besides. A window is ended while its closing time is not after `endedAt` (`endedIn`, `lib/domain/attempts.ts`), so opening the test again with a later closing time, or a second chance still to come, needs nothing more.

**`submissions`** gain `via` (`'server'` | `'edge'`, default `'server'`) and `sheetKey` (the sealed answer sheet in R2, for `via: 'edge'`). Answers are written into the attempt as today, so every reader of an attempt is unchanged; the sheet in R2 is the copy that was handed in, kept to prove it. Long written answers stay in the database too (§19 Q2). A year after the hand-in, or the results where they came later, the sheet is deleted and `sheetKey` is null again (M27, 03 §5.10).

**R2 keys** (each written once; the hash is in its name, so the same paper is the same file and there is no version to count):

| Key | Holds |
|---|---|
| `<workspaceId>/packs/<assessmentId>/<sha256>.pack` | The test's own questions (`Pack`, `lib/schemas/sitting.ts`), locked. Its key is worked out from `EDGE_PAPER_KEY` (M27; from `EDGE_TICKET_KEY` before), the test and the hash; it is stored nowhere of ours, and the test's room is told it |
| `<workspaceId>/packs/<assessmentId>/<sha256>.small` | The same pack (M27, EXM-10), made small with gzip and then locked with the same key. A device that says it can open it (`gzip` in `sittingTicket`'s input) is given this one; the student app and an old browser get the other |
| `<workspaceId>/packs/<assessmentId>/<sha256>.pool` | The bank questions its sections may draw, with the rules of the draw (`Pool`). Not locked: no device is given it, and it holds no answer |
| `<workspaceId>/sheets/<assessmentId>/<submissionId>-<sha256>.json` | A sealed sheet, which names the pack and the pool it was answered on |

**`papers`** (M20b) hold the same questions with their keys. Packing writes them, and a pack names its paper (`paperId`), a pool one for each question, so a sheet is marked against what its student was given.

**In the service** (not MongoDB):

| Object | One for | Holds |
|---|---|---|
| Sitting | an attempt | the ticket, started at, deadline, the test's rules as they stand for this person, the sheet, handed-in at and by whom; all of it one stored value, so a save is one row written. Before it begins: what the room said of this student (`Permission`), until the test closes |
| Room | a test, in 64 parts | each part: the names of the pack and the pool and the pack's key, the test's window and each second chance's with when it was ended, minutes for everyone and by person, the sections' times, the messages; and of its own students, when one was taken out, and a row for each sitting from its first connection, which is told of every change, and counted once it has begun |

**The sheet** (`Sheet`, `lib/schemas/sitting.ts`) holds what an attempt holds today: for each question its answer, the flag, the seconds spent and a counter; the sections opened and left (TP-06); and the question changed last, where another device goes on. A test's second chance and the attempt's number travel in the ticket (M20b, TST-06).

The origin gives the attempt its id with the ticket, so the id that orders the paper is the one the database will hold. The id is worked out (`attemptId`: from the test, the student, the attempt's number and the second chance, under the ticket key) and not made up: until the hand-in is brought in, the database does not know that someone has begun, and their second device must be given the same sitting.

## 6. Permissions and modules

None added. The ticket is given by the same checks as today's `startAttempt`: the session, the workspace, the test's window, who it is given to (M20b), and chances left.

## 7. Screens

| Screen | Change |
|---|---|
| A test's page for a student | The line "Ready on this phone." once the pack is stored ("device" on a wide screen); "Getting ready…" before; Start, Continue, or "Handed in at 1:00 PM."; today's wording when the test keeps the old path |
| `/take` | Today's runner, its look unchanged. Start, save and hand-in call the service. The save line's words (J1 steps 3 and 4) are used on both paths, and its mark now shows on a phone too |
| A running test for the teacher (Live monitor) | Three tiles (Started, Answering, Handed in), read again every 15 seconds, in place of the list of who is writing; **Give minutes** (everyone, or one student), **Message everyone** and **End for everyone**, which asks to be sure. Below the tiles, the minutes everyone has and when it was ended |
| `/take` for someone taken out | "You are no longer in this test. Ask your teacher." |

No new look: the save line stands where today's stands. If the owner wants it to look different, a mock-up comes first (law 9).

## 8. Server

### 8.1 The service (`edge/`)

One Worker with two Durable Object classes and one queue, written against Cloudflare's runtime only. It imports `lib/schemas/sitting.ts`, `lib/domain/sitting.ts` and the draw of `lib/domain/papers.ts`, through them the shapes of an answer and today's attempt rules, and nothing else of ours (`lib/outside-next.test.ts` holds it to that).

| Request | Who | Does |
|---|---|---|
| `GET /sit/ws?ticket=…` (WebSocket) | the device | Checks the ticket; connects to that attempt's Sitting. One that has not begun first asks its part of the Room about this student, once, and keeps the answer: the paper's name and key, the window, minutes, messages, and whether they were taken out |
| message `start` `{ agree }` | the device | A first start needs the rules agreed to. Goes by what the Room said before: open, not taken out since the ticket was given, minutes, messages; asks it again only before it refuses. Reads the questions this student draws, if the test draws any; notes the start on the object's clock; sets the alarm; answers with the pack's name and key, the drawn questions, the service's time, the deadline, the teacher's messages and the sheet. When the questions cannot be read it answers `not_ready` and no clock starts. On a sitting that runs it only answers, so a device that comes back, or another one, goes on |
| message `save` `{ n, changes }` | the device | Merges into the sheet; stores it; answers `saved n`, naming each question it did not take and what the sheet has instead. M27 (EXM-09): a change for a section whose own time is over is kept beside the sheet, as a late answer. After the deadline plus 15 seconds the answer is `over` until the sheet is sealed; from then on everything newer than the sheet is a late answer, and the reply is `handed-in` with the save's number |
| message `section` `{ to }` | the device | Opens a section by the rules of today's `enterSection` (TP-06), and closes one with no going back |
| message `hand-in` | the device | Seals the sheet, tells every device of this sitting, and sets the alarm for now. The connection stays open: the device closes it once it owes nothing (M27) |
| reply `told` `{ now, deadlineAt, messages }` | the service, unasked | Minutes given or a message written since: the timer moves and the line shows. A test ended for everyone is an end like any other, moved to now (M27): each device sends what it still owes and hands in, in a second or two, and the alarm seals the sheet of one that does not answer |
| the alarm | the service | At the deadline plus 15 seconds, spread over 20 more: asks the room for the minutes once more, and seals the sheet unless there are more. For every sealed sheet, however it was sealed: puts it into R2; puts `{ submissionId, assessmentId, workspaceId, sheetKey, startedAt, handedInAt, by }` on the queue. Late answers wait five seconds for more of them, and those after them a minute; then the whole sheet goes once more, as a new file with its own notice. A send the queue refuses (it takes 5,000 messages a second) is tried again by the alarm a few seconds later; the sheet is already in R2, so only the marking waits |
| reply `handed-in` `{ handedInAt, by, n, late }` | the service | At the end to every device, and in answer to whatever one says after it. `n` is the save it answers; `late` says when the first late answer came and how many differ from the sheet, or is null |
| `POST /sit/room/:assessmentId` | our server, signed | `open`: everything the room knows of the test, sent whole each time something changes (the paper, windows and when each was ended, minutes, sections, messages), the newest standing. Written to all 64 parts, and each tells its own sittings, those that wait for the opening too. `people` `{ at, studentIds }`: those taken out of the test at that time, each written to the one part they belong to, which tells their sittings that have not begun. Answers `{ begun }`: which of them had, in any attempt. An `at` of 0 takes nobody out and only asks (M21 Q39) |
| `GET /sit/room/:assessmentId/counts` | our server, signed | The three counts: the sum of the 64 parts |

A sitting reports to its part of the room when it starts (nobody waits for that; it is told again at each message and at the deadline until the room has heard, since our server waits for the hand-ins of those the room counts) and when it hands in, and reads minutes from it at its alarm before closing: a test extended at the last minute is extended.

**Settled by the trial (T0, 24 Dec 2026).**

- **Seal first, then wait.** A hand-in marks the sheet as handed in before it awaits anything. Otherwise a save that arrives while the sheet is being sent is answered "saved" and left out.
- **Sent at least once.** The alarm is set again before the send and cleared after it, so a send that fails is repeated. The other side drops repeats by `submissionId` and the sheet's name.
- **A connection that goes is closed by the object** (`webSocketClose` calls `close`). Without it a dropped connection of a sleeping object took about 35 seconds to end; with it, 0.2.
- **One row a save.** A table with a text primary key has an index, and Cloudflare charges the index's row as well. A sitting is one value in the object's key-value store (§5).
- **An empty pull does not mean an empty queue.** With 58 hand-ins still in it, the queue answered with nothing several times running.
- **A dropped connection is counted by Cloudflare as an error** (`clientDisconnected`), on alarms too, with every sheet safe. The alert must leave that status out.

**As built (T2).** Every sheet leaves by the alarm, whoever sealed it, so there is one way out and one place where a failure is tried again. The alarm is set again before anything is tried: Cloudflare repeats an alarm that throws only six times. The student hears "handed in" as soon as the sheet is sealed, before it is in R2 or on the queue. A sitting that was opened and never begun keeps what the room said until the test closes, and then nothing (T8). How many parts a room has and how many days a sheet is kept are settings (`PARTS`, `KEEP_DAYS` in `edge/wrangler.jsonc`).

**Why the room is in parts.** One Durable Object answers about 1,000 requests a second (Cloudflare's limits, fetched 17 Dec 2026). With one room for a test, 50,000 students pressing Start in one second would send it 50,000 reports, which take the better part of a minute. So a test's room is 64 objects, and a sitting talks only to the part its student falls in (T7: by the student and not the attempt, so that someone taken out is written once, for every attempt of theirs): about 800 a second each at that peak. Since T8 no Start waits for them: with 5,000 at once, a Start that asked the room first took up to 5 seconds. Our server writes a change (minutes, a message, the end) to all 64; the teacher's counts are their sum. The number of parts is a setting of the service, raised if T0 or T8 shows a part near its limit.

### 8.2 Our side

| Function | Where | Does |
|---|---|---|
| `packPaper(assessmentId)` | compute job (`worker/jobs/pack-paper.ts`), at publishing and after every change to a published test's questions, sections, times, minutes or proctoring | Keeps the questions with their keys as `papers`; stores the pack, locked, and the pool; tells the room everything; then writes `assessments.pack` |
| `sittingTicket(assessmentId)` | action in the attempt segment, `can: 'member'` | Today's checks of `startAttempt`, before the test opens too; works out the attempt's id; returns the ticket, the pack's address, name and size, and the attempt's order, locked. Null where our server takes the test. It starts nothing |
| `ingestSittings` | compute job (`worker/jobs/ingest-sittings.ts`), every 5 seconds; it asks the queue only from a test's opening until every sitting its room counts as handed in has arrived (an empty pull is no sign of an empty queue, §8.1), and then once a minute for eight days, for late answers (M27) | Pulls 100 at a time; for each, reads the sheet, leaves out an answer that does not fit its question or was saved under another section than the question's (the service does not know the paper), marks it, and inserts the attempt as started and handed in (20 in a write, keyed by `submissionId` so a repeat changes nothing); acknowledges what was written |
| `giveMinutes({ assessmentId, to, userIds[], minutes })` | action beside the monitor's others; its helpers too, as today's added time | Adds to what everyone, or one student, has (600 at most each), lengthens the attempts that run here, tells the room at once |
| `messageTakers` | today's action; for a test at the edge, to everyone | Keeps the message on the test, writes it into the attempts that run here, tells the room at once |
| `endTest(assessmentId)` | action; whoever manages the test, not its helpers | `endedAt` is now, and so is the closing time of the test and of each second chance that is open. Refused before it opens, and for a quiz between a course's lessons, which has no closing time |
| `takenOut` | compute job (`worker/jobs/taken-out.ts`), asked for wherever someone may have lost a test: a test or a series given to fewer, a series without the test or gone, a group left or deleted, a course dropped, someone suspended in the workspace or removed from it | Works out who can still take each test whose sheets are not all in, by the rules a start goes by (`takersAmong`, `lib/data/members.ts`), and tells the room of the others |
| `sittingsNow` | `lib/data/sittings.ts` | The room's counts for a teacher's pages, which open without them when the service does not answer |

**As built (T4).**

- **Which tests.** `sitsAtEdge` (`lib/domain/pack.ts`): objective and written questions only, not proctored (Q8), and a course's test only with a time limit (Q3). A written answer is at most 100 KB already. Every other test, and every test where the edge service is not set up, has no pack and is taken as today.
- **The order.** The files, then the room, then `assessments.pack`: a test says it has a pack only once a student could sit it. If the test changed meanwhile, the pack is not written and the job is queued again. Packing does not move the test's `updatedAt`.
- **Questions from a bank** (Q1). The device never gets the pool. The sitting draws from it at the start, with the attempt's id as the seed and the same function our server uses (`drawSections`), and sends the student only theirs. The pool is what the bank held when it was packed: a bank question changed later is not in it, so such a test is packed once more ten minutes before it opens.
- **A bank that becomes too short.** Before the test opens it is withdrawn from the edge, and today's path says what is missing. After it opened it goes on with what was packed.
- **A test that may no longer be taken at the edge** (made proctored, for example) has its room ended and its pack taken away.
- **Words are packed as ready HTML** (T6), made by our server from the checked document as on today's page (`renderRichText`), so a phone loads no library to show them. The student app gets the same HTML from a pack.
- **Lists whose stored order is the answer** (an ordering question's steps, the right sides of a matching one) are packed in the order of their ids, which says nothing.
- **A question's second language** (M23) is packed beside its first, with its words as HTML too. A pack from before does not name it and is still read.
- **Old files stay.** Each is named by its contents, and a student may hold an earlier one; nothing deletes them yet.

**As built (T5).**

- **The ticket.** Asked for again, by the same device or another, it is for the same sitting. It is good from five minutes before it was given (two clocks need not agree) until seven days after the window closes, with everyone's minutes and the person's own (M27; it was a day). The days are for a device that had no connection at the end and still holds answers; whether anyone may begin is the room's word and not the ticket's. Where the test or a second chance has closed for someone who has extra minutes, they still get one, to go on with on another device; the room begins nothing new by then.
- **The order.** Only our server can work out the order of an attempt's questions and options: an ordering question never starts in its right order, and a device that could tell would know the answer. The ticket's answer gives it as `[{ id, order }]`. It names the bank questions that will be drawn, so it is locked with the pack's own key, which the room gives at the start.
- **One way to line a paper up.** `lineUp` (`lib/data/papers.ts`) serves `buildPaper` and `paperFromPack`. A sheet is marked against the paper it names: the pack's `paperId` for the test's own questions, the pool's paper for each drawn one, drawn again from that pool with the attempt's id; never the bank or the test as they are by now.
- **A bank is read in the order of its ids** (`sectionPools`). Without it our server and the edge drew different questions from the same bank with the same seed.
- **One bad sheet holds up no other.** When a group of 20 cannot be written they are tried one by one. One that fails is logged and stays on the queue, which gives it out again after two minutes, a hundred times at most; its sheet is in R2.
- **The attempt's number.** Tickets for the test and for a second chance may both be given as attempt 1; the one begun first keeps it and the other takes the next free number.
- **When a test is settled.** From a minute after its last window, once a minute, the worker asks the room for its counts. When as many attempts are here as were handed in, `settledAt` is written. After ten minutes the sheets still missing are fetched from R2, 1,000 a time. A sitting that says it still runs is waited for for an hour, then logged and passed over. A second chance clears `settledAt` before the room is told.
- **Results wait for it.** A test whose rule publishes at the close is passed over by the sweep until it is settled. By hand, the teacher is told how many are still taking it or on their way.
- **"Has anyone begun?"** is asked of the room too (`hasBegun`) wherever questions, sections, rules or proctoring are fixed once someone has started, and before a wrong key is put right. If the room does not answer, the change is refused. A second chance that has opened cannot be taken back while any sitting is out.
- **No audit rows** (Q10), as today's start and hand-in write none.

**As built (T6).**

- **`/take` is one fixed page**, the same bytes for everyone, on the main site and at a school's address, and Cloudflare keeps it (`Cache-Tag: deploy`). The test is named after the `#`, which no server is told. So a test can be started, reloaded and handed in while our server is down. Everything it shows of the student and the test comes from the device or the service.
- **The kit** (`Kit`, `lib/schemas/sitting.ts`) is the ticket's answer: the ticket, the service's address, the paper's address and hash, the locked order, and what the page says (title, name, whether timed, whether the computer is shared, whether marks show at once). It is kept with the paper in the browser's Cache Storage and deleted at the hand-in. A browser that keeps nothing asks our server at the start.
- **When a device asks again.** The test's page carries a key made of all that a ticket depends on (the person, the attempts made, the window's end, the paper, the results' rule). With the same key the device asks our server for nothing.
- **Start appears by the device's clock**, put right by our server's when the page was opened. The page is not loaded again at that second, when everyone would.
- **One test, one way.** Where a test has a pack and the edge is set up, `startAttempt` refuses with "Reload the page, then start." An attempt that runs at our server goes on there.
- **What the service knows, the page asks it**: with `start { agree: false }`, which begins nothing. The answer is "running" (Continue), "handed in" (its time), or the rules not agreed to (Start).
- **A paper packed again** after the device got ready: the room names another pack, and the device asks for a new kit by itself.
- **The connection.** One message is under way at a time. One without an answer in 8 seconds counts as a lost connection: the socket is closed and opened again, at once the first time and then with growing waits up to 15 seconds, and what is still owed is sent. Answers go 2 seconds after the last change, and at least every 10.
- **It speaks to its sitting before the opening** (T8). The test's page connects once, at a moment of its own within the last ten minutes, so that the sitting has asked the room before everyone presses Start.
- **Start agrees to the rules once.** `&agreed` in the address is taken off when the sitting has begun, so a reload can go on with it and never begin another attempt.
- **Marks shown at once** (TP-11) take the seconds until the worker has brought the hand-in in. The page says "in about a minute" and reads itself again with growing waits, only while it is looked at. Where another attempt is left it does the same.
- **On a shared computer** the browser is signed out after the hand-in as today, once nothing is owed (M27); while our server does not answer, it is tried again.
- **Nothing is left for the next person.** Every sign-in screen clears the kits and papers a browser keeps, so nobody opens a test with the ticket of whoever used the computer before. A test's page also replaces a kit that was kept for someone else.
- **The device check** measures the way to `/take`, not to our server: a class that comes back online together asks our server for nothing.
- **A school's tab icon** may be kept for a day, by Cloudflare too.

**The student app** (T6; for its maintainer).

- `GET …/assessments/:id` has a new field, `sitting: { key, opensAt } | null`. When it is not null, this person's next attempt is taken at the edge. An app that does not know the field sees `check.action: "none"`, with the reason "Take this test in your browser: <address>".
- `POST …/assessments/:id/attempts` answers 409 `CLOSED` with the same words for such a test. An attempt that runs at our server goes on as before.
- `POST …/assessments/:id/ticket` (new; no body) gives the `Kit`; 409 where our server takes the test. It may be asked for before the test opens, and is asked for again when `sitting.key` has changed.
- Within the last ten minutes before the opening, at a random moment, connect once, send `start` with `agree: false` and close. Start then waits for nobody.
- Then, as `components/edge-sitting.tsx` and `app/(attempt)/take/take.tsx` do it: download `pack.url` (a link for a short time) and keep the file; connect to `<socket>?ticket=<ticket>`; speak `SittingMessage` and read `SittingReply`, one message at a time; open the pack and `order` with `paper.key` from `started` (AES-256-GCM; the first 12 bytes are the lock's number); line the questions up in `order`. An answer is saved only when `saved` says so.
- From M27, what the app must do at the end: keep what it still owes until `saved`, or `handed-in` with the save's `n`, names it; close the connection itself, and only then. A page that was closed with answers still on the device sends them the next time the app has a connection, until the kit's `notAfter`. At its own deadline without a connection it closes the questions, and opens them again when `started` or `told` names a later one: only the student's own hand-in is final. `countsLate` in the kit says whether the end's words are "Your teacher decides…" or "Late answers count in this test…".
- A test our server takes has no such road in the app yet: `submit` and the saves there answer as before.

**As built (T7).**

- **Two ways to say the same.** The room is always told everything, from the test's own record (`packPaper`), so minutes, a message and the end are first written to the test and then told. Those changes are told at once; a change to the questions still waits five seconds for the next one.
- **The end.** What is on the service's sheet once the devices have sent what they owed (M27; until then, at `endedAt`) is handed in, as at `endedAt` and not late, by "teacher". Whoever handed in by hand in the seconds before the end reached them counts at that time too. The old closing time stands in the activity log's row. If the closing time had passed already (late hand-ins were allowed), it stays, since it says who was late.
- **Opened again.** With a later closing time the test takes new students. Whoever was handed in stays handed in.
- **Taken out, and put back.** The room keeps when someone was taken out, and a ticket carries when it was given: one given later stands. So there is no call to put someone back; their device asks for a new ticket. A ticket says five seconds less than the clock, for whoever is taken out while it is being checked. Someone who has already begun goes on to the end, as on today's path.
- **Who had begun (M21 Q39, 29 Dec 2026).** A sitting tells the room of its start without waiting for it, so a part that is asked who had begun asks each sitting it has not heard begin, in the call that tells it. Whoever is not named in the answer begins nothing afterwards with the ticket they hold, also when they press Start at that moment.
- **Who began here.** In the moment between publishing and packing a student may begin at our server. Minutes, messages and the end reach that attempt too.
- **A teacher's other pages** (the builder, the hand-ins) count who is writing with the room's counts. When the service does not answer they say nothing of it, and a test that is open counts as begun, so its questions stay as they are.
- **The room hears of a removal within seconds, but not of everything**: a role changed so that someone is no longer a student, or a membership that reaches its end date, is not told. Such a person's ticket works until the test closes.

### 8.3 What stays

`saveAnswer`, `startAttempt` and `submitAttempt` stay for tests without a pack. `handInAttempts` and the sweep stay for them.

## 9. Integrations

`lib/integrations/edge.ts` (new; 02 §14 has its row): `hasEdge`, `ticketOf`, `packKeyOf`, `tellRoom`, `takeOut`, `roomCounts`, `pullHandIns`, `ackHandIns`, `attemptIdOf` (T5). Only this file knows the service's address or Cloudflare's queue API.

**As built (T3).** Opening a room and changing it are one call, because a room is always told everything (§8.1), so there is `tellRoom` and no `openRoom`. A sheet is a file like any other and is read through `lib/integrations/storage.ts` (`readObject`, T5). Without all five settings `hasEdge` is false and every test keeps today's path.

**Seen on Cloudflare (T3, 24 Dec 2026).**

- The queue hands a JSON notice to a puller as plain text, while its guide says base64. The adapter reads both.
- The puller's end of a queue is made by a command and not from `wrangler.jsonc`, and a message given out more often than the queue's `max_retries` is dropped. It is set to 100, the most there is (`infra/README.md`).
- Telling a room's 64 parts took 4.6 s the first time, when they are made, and 2.4 s each time after, from a laptop in India; reading the counts, 2.4 s.

## 10. Rules and calculations

`lib/domain/sitting.ts`, pure, with these tables as its tests:

- **Ticket.** `{ v, workspaceId, assessmentId, submissionId, studentId, attemptNo, chanceId, givenAt, notAfter }`, signed with HMAC-SHA-256. A call from our server is signed with the same key as a different thing, with its time, method, path and body, and is good for five minutes. Valid from five minutes before it is given until seven days after the test closes for that person (M27; it was a day). The attempt's id is the first 24 hex digits of the HMAC of the test, the student, the attempt's number and the second chance. A ticket for another test, a changed field, or a wrong signature is refused.
- **Window.** `deadline = min(startedAt + minutes + extra, closes + extra)`, where `extra` is everyone's minutes and the person's own; and never after the time it was ended for everyone; a save goes into the sheet until `deadline + 15 s`, and is a late answer after it (M27 §10.1); a hand-in after the deadline counts as made at the deadline (as `handInAttempts` does today).
- **Merge.** Each change carries the question's id, its section and a counter from the device; the higher counter wins for a question, so a save sent twice changes nothing. The save's own number only matches an answer to it: two tabs number their saves apart, and going by that number would drop one tab's answer under the word "Saved". What is not taken is named in the answer, with what the sheet has. The seconds on a question are sent as a total, and the higher total stays.
- **Sections.** As today (`planSectionMove`, `sectionOpen`), except that a section's time has the same 15 seconds of grace as the test's. A question keeps the section it was first saved under.
- **How often.** Five messages at once, then one a second; a hand-in always passes.
- **The paper's lock** (`lib/domain/pack.ts`). AES-256-GCM through WebCrypto, which Node, Cloudflare and browsers all have. The file is the lock's own number (12 bytes, new each time), then the text. A changed file does not open. The key is HMAC-SHA-256 of the test's id and the pack's hash, under the ticket key.

- **What a device still owes** (`lib/domain/outbox.ts`). An answer is owed until the service has said it is stored. One message is under way at a time, with everything owed in it. A counter goes up only once the last change may have left the device, so ten changes made without a connection count as one and what another device did later wins over them. What is owed is written down on the device with its counters; after a reload or a lost connection it is laid over the service's sheet, and an old phone switched on later cannot undo newer answers. Seconds spent on a question whose answer did not change ask for no message of their own.
- **An attempt's questions on the device** (`itemsOf`, `lib/domain/pack.ts`): the pack's and the drawn ones, in the order our server gave. The same, field for field, as what `toStudentItem` gives today's page (`tests/integration/sittings.test.ts`).

Marking is not here: it is M20b's `lib/domain/{grading,corrections}.ts`, called by the job worker.

## 11. Security, privacy and abuse

- **No key leaves the origin.** A packed question holds only the fields `PackedItem` names, taken from what a student is shown (`toStudentItem`), so a new field of a question reaches no device by itself. A test fails if a pack or a pool holds an answer, an accepted blank, an explanation, a rubric or an outcome.
- **The paper cannot be read early.** It is locked with a key the room gives only after the test opens and only to a valid ticket. Bank questions reach a device only at the start, and only the ones drawn.
- **The device's clock is not believed.** Start, deadline and hand-in times are the service's.
- **A ticket cannot be withdrawn**, so it begins nothing outside the test's window, and the room keeps who was taken out and when (J4).
- **One sitting, one object:** a student cannot write to another's sheet, because the object is found by the ticket's attempt id.
- **Abuse.** A sitting refuses more than one message a second (five at once after a lost connection) and a sheet or a message over 2 million characters. The Worker refuses a ticket it cannot verify before any object is woken.
- **Two keys** (M27). `EDGE_TICKET_KEY`, which the service holds too, signs tickets and our calls and makes nothing else. Attempt ids and the papers' locks are worked out from `EDGE_PAPER_KEY`, which never leaves our server, so the service can open only the papers whose key a room was told.
- **A test keeps the key it was first packed with** (`pack.keyName`; none for a test packed before M27, which goes on with the tickets' key): with another, a second device would be given another sitting, and a paper a phone holds would not open. Either key can be changed while tests run: its setting then holds the new one and the old (`infra/README.md`).
- **Answers that came late** (M27) are kept apart from the sheet and never count by themselves unless the test's own rule says so. A sitting keeps at most 200 of them and 2 million characters with the sheet, and delivers them once a minute at most.
- **What Cloudflare holds:** answers and attempt ids for the length of the test and 30 days after, then the object deletes itself. No name, e-mail or phone number is in a ticket or a sheet.

## 12. Performance and cost

The cost of a sitting is measured (T0, and T8 with 5,000 students: ₹0.0070); what is not marked measured is an estimate:

| | Through the database (M20b §12) | At the edge |
|---|---|---|
| Start | 2 reads and 1 insert | no database operation |
| Save | 1 read and 1 write | no database operation |
| Hand-in | 1 write | one hundredth of a bulk write, afterwards |
| 50,000 starts in a second | far past any plan below Atlas M30 | 50,000 small messages, each to its own sitting; about 800 a second at each of the room's 64 parts |
| Opening the test's page and getting a ticket | — | about 20 database operations a student, once: the page (about 12) and the ticket's checks (the session, the test, who it is given to, chances left). Spread over the day before, nothing; 5,000 in the last ten minutes, about 170 a second (within Atlas Flex's 500, past Free's 100); 50,000 in the last ten minutes, about 1,700 a second (past Flex: a dedicated plan, or tickets taken earlier) |
| Asking the queue | — | one call every 5 seconds while a packed test is open and until it is settled: 17,280 a day. Nothing while no such test exists. A test that never closes is asked after for ever; on the Free plan (10,000 operations a day) that may be too many, if empty pulls count (unverified) |
| Marking after a deadline for 50,000 | — | 500 pulls and 500 acknowledgements, under Cloudflare's 1,200 calls in five minutes; the attempts written 20 at a time (on Atlas Flex, 500 operations a second, about two minutes: estimate). Measured in T8 with the worker on a laptop: 20 hand-ins a second, 5,000 in a little over four minutes; at that rate 50,000 take about 40, so it is measured again from the server. Results come minutes after the deadline, not seconds |
| One sitting of 60 saves | — | $0.00008 (₹0.0075 at ₹90 to the dollar), from Cloudflare's usage figures at list price: 72 rows written $0.000072, 0.28 GB-s of running time $0.0000035, 3 queue operations $0.0000012, 6.6 object requests $0.000001, the Worker $0.0000005; and one R2 write and read, priced and not tried, $0.0000049 |
| Each further save | — | about ₹0.0001. ₹0.01 is reached at about 86 saves; 200 saves are about ₹0.02 (Q6) |
| A test for 5,000 | — | about ₹38 with 60 saves each, ₹100 with 200 |
| Included in the $5 plan | — | about 150,000 sittings of 60 saves a month before anything is charged for use; object requests run out first |

## 13. Migration and rollout

1. T0's trial decides whether to build at all (its pass marks: §14).
2. The service is deployed beside the old path. A test is taken at the edge only if it has a pack; a pack is made only for a test with no coding question.
3. On the test server first, with the seeded tests; then the load proof; then every new objective test.
4. Tests in progress when the service is first deployed finish on the old path.

**As done, 26 Dec 2026.** The service answers on an address of its own, `sit.aaksharkul.com` (a custom domain of the Worker, since 27 Dec; the night before on the main site's `/sit/*`, which needed the main site behind Cloudflare), with the queue `aaksharkul-hand-ins` and the server's own bucket, and the main server has known of it since 23:29 that night. The load proof was run once before (§12); its run again waits for the 50,000 (Q13). A test published or changed from then on is packed; the owner walks §17 with one small test. Since D32 (27 Dec) `/take` comes from our server and not from Cloudflare, so a test cannot be started while our server is down; one that runs goes on, as AC-M20c-08 says.

## 14. Tasks

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T0 | Trial | a throwaway Worker outside the repository; numbers into `PROGRESS.md` | 5,000 simulated students from India: a save answered in under 500 ms for 95 in 100; no answer lost with connections dropped at random; under ₹0.01 a sitting. Otherwise stop and report | `M20c(trial): measured` |
| T1 | Schemas and rules | `lib/schemas/sitting.ts`, `lib/domain/sitting.ts` and its test | §10's tables pass | `M20c(domain): ticket, window, merge` |
| T2 | The service | `edge/**`, `03-ENGINEERING.md` §1.2, `02-ARCHITECTURE.md` §3 | its own tests on Cloudflare's local runtime: start, save, reconnect, deadline, minutes, removal | `M20c(edge): a sitting and a room` |
| T3 | The adapter | `lib/integrations/edge.ts`, `lib/env.ts`, `.env.example` | a signed call opens a room; a pull returns what the service queued | `M20c(edge): the adapter` |
| T4 | Packing | `lib/domain/pack.ts`, `lib/models/assessment.ts`, `lib/data/papers.ts`, `worker/jobs/pack-paper.ts`, `edge/sitting.ts` (the draw) | a published objective test has a pack with no key in it | `M20c(pack): a paper packed once` |
| T5 | Ticket and ingest | the attempt segment's `actions.ts`, `lib/data/{sittings,attempts,papers}.ts`, `worker/jobs/{ingest-sittings,compute,pack-paper}.ts`, `lib/models/{assessment,submission}.ts` | an ingested sitting equals, field for field, the attempt the old path makes for the same answers; twice is once | `M20c(ingest): hand-ins from the queue` |
| T6 | The attempt page and the app's routes | `app/(attempt)/**`, `app/api/mobile/v1/**` | J1 in the browser, with the network cut and restored | `M20c(attempt): taken at the edge` |
| T7 | The teacher's counts and minutes, a message to everyone, the end; a student taken out | the monitor and its actions, `worker/jobs/{pack-paper,taken-out}.ts`, `edge/` | J2, J4 | `M20c(teacher): counts and minutes while it runs` |
| T8 | Proof | `tests/load/{exam-start,exam-answers}.js`, `tests/load/exam-check.ts`, `scripts/seed-load.ts` (`--exam`) | EXM-07, on a copy of the service: 5,000 students first, then 50,000 | `M20c(load): five thousand starts`, then `M20c(load): fifty thousand starts` |

## 15. Tests

- Unit: §10's tables; a packed paper has no key.
- The service: on Cloudflare's local runtime, without the network.
- Integration: ticket refused for a test not given, closed, or with no chance left; ingest twice; every field of the attempt, the marks, the engagement and the lesson equal to the old path's for the same answers (`tests/integration/sittings.test.ts`).
- Browser (`tests/e2e/sitting.spec.ts`): J1 to J4, on the real service run by Cloudflare's local runtime (`tests/e2e/fake-edge.ts`, which also stands in for the queue's API). From "Ready" to the hand-in every request to our server is refused, and one is a failure. `results.spec.ts` and `tests.spec.ts` take their tests at the edge too; `assessments.spec.ts` keeps today's path, with a quiz that has no time limit.
- Load (03 §7.5): `tests/load/exam-start.js` plays the students' phones, and `tests/load/exam-check.ts` compares every answer and mark with the database afterwards.

## 16. Acceptance criteria

| Id | Criterion |
|---|---|
| AC-M20c-01 | While a seeded objective test is taken, the web server's log and the database's operation counter show nothing from the student between opening the page and handing in |
| AC-M20c-02 | A pack contains no answer key, explanation or hidden test case |
| AC-M20c-03 | A pack fetched before the test opens cannot be read: no key is given |
| AC-M20c-04 | With the connection cut for two minutes and restored, every answer given is in the handed-in sheet |
| AC-M20c-05 | A second device continues the same sitting with the saved answers and the same deadline |
| AC-M20c-06 | Ten more minutes given to everyone moves every running sitting's deadline within 10 seconds |
| AC-M20c-07 | A removed student's Start is refused |
| AC-M20c-08 | With the web server stopped for five minutes during a test, no sitting fails and every hand-in is marked after it returns |
| AC-M20c-09 | For the same answers the marks, the times and the audit rows equal the old path's (which writes none, Q10) |
| AC-M20c-10 | 50,000 starts in one second: every one answered within 2 seconds; 0 answers lost |
| AC-M20c-11 | Cloudflare's bill for the proof, divided by its sittings, is under ₹0.01 |

## 17. Validation checklist

1. Take the seeded test on a phone; switch to flight mode for a minute in the middle; hand in.
2. Open it on a second phone mid-test.
3. As the teacher, give five minutes to everyone; watch the phone's clock.
4. Stop the web service; go on answering; start it; see the result marked.
5. Open the packed paper's address before the start; it is unreadable.
6. Read the load proof's numbers and the bill in `PROGRESS.md`.

## 18. Risks

| Risk | Cover |
|---|---|
| Objects land far from India and saves are slow | Measured in T0: they landed in Europe, and 95 in 100 saves came back in 218 ms; in T8 353 ms, with 5,000 at once. A start is what suffers: it waits for the room, in Asia, before it answers (T8: 99 in 100 within 1.4 s, the slowest 5.2 s). Which data centre the main site's own address reaches is measured once it is behind Cloudflare (Q7) |
| Everyone opens the test's page in its last minutes, and the database is asked for tens of thousands of tickets at once | A ticket is valid from when it is given until the test closes, so it can be taken the day before: the notice of the day before says "Open the test once today on the phone you will use" (M20b J2), and the test's page shows "Ready on this phone." once it is. The test itself is read from the server's cache, not once a ticket. A test for tens of thousands is scheduled on a dedicated Atlas plan (02 §15.4) |
| One object becomes the bottleneck of a big test | Each student has a sitting of their own; the test's room is 64 parts; hand-ins at a deadline are spread over 20 seconds by attempt id (M20b §8.4) and a refused queue send is retried |
| Cloudflare has an outage during a test | Answers stay on the device and are sent again; the teacher gives minutes; hand-ins already queued are safe |
| The service and the origin disagree about a rule | Both import the same `lib/domain/sitting.ts` and `lib/schemas/sitting.ts` |
| A second thing to deploy and watch | One Worker; `infra/deploy.sh` deploys it; its errors go to the same alert |
| A bug loses a sheet | The object keeps its sheet 30 days after the hand-in, and R2 its copy. Until a test is settled, a sheet the queue lost is fetched from R2 |
| Hand-ins come faster than Cloudflare's API lets us pull | 1,200 calls in five minutes are about 60,000 hand-ins. Past that every call is refused for five minutes; the hand-ins wait on the queue and nothing is lost. Two big tests closing together may meet it |
| M20b's as-built attempt differs from what is written here | T5 reads the code again first; this file is corrected in that commit |

## 19. Open questions

| Id | Question | For | Recommendation | Blocks |
|---|---|---|---|---|
| Q1 | A test that draws questions from the bank: the whole pool on the device, locked, or only the drawn questions sent at Start? | @dev | Settled in T4: only the drawn ones, sent at Start by the sitting, which reads them from R2; the test's own questions are downloaded ahead | — |
| Q2 | Do long written answers stay only in R2, with the database holding marks and a pointer? | @dev | Settled in T5: no. Answers are kept in the attempt as today, so every reader of one is unchanged; the sheet in R2 is the copy that was handed in | — |
| Q3 | Do a course's short quizzes use the service too? | @owner | Only those with a time limit; the rest keep today's path. T4 is built this way; the other answer changes one line (`sitsAtEdge`). Settled 25 Dec 2026 | — |
| Q4 | The words of the save line and "Ready on this phone." | @owner | Settled 25 Dec 2026 with the plan of T6: as written in J1 | — |
| Q5 | How long the service keeps a sheet after the hand-in | @owner | 30 days. Settled 25 Dec 2026 | — |
| Q6 | ₹0.01 is the mark for a sitting of 60 saves. A test may hold 200 questions (M20b), and 200 saves cost about ₹0.02 | @owner | Keep the mark for 60 saves; a longer test costs in proportion, about ₹100 for 5,000 students with 200 saves each | T8 |
| Q7 | `/sit/*` is on the main site's host, whose traffic goes through Cloudflare only once M19b T8 is done | @owner | T6 and T7 are built and tested on Cloudflare's local runtime; M19b T8 comes before the service goes live. Settled 26 Dec 2026: the main server answers only Cloudflare since that night. 27 Dec: the service has an address of its own and no longer needs the main site behind Cloudflare (D32) | — |
| Q8 | Does a proctored test keep today's path? Its beats and photos are kept on the attempt in the database, which a test at the edge does not have until it is handed in | @owner | Settled 24 Dec 2026: yes, until EXM-08 is asked for | — |
| Q10 | EXM-05 said each hand-in "is in the activity log". Today's start and hand-in write no row there. Write one for each hand-in? | @owner | Settled 25 Dec 2026: no. 50,000 rows for one big test, on a database we mean to keep small (D26). The attempt says when it was started and handed in and by whom it was ended, and the sealed sheet in R2 proves it | — |
| Q11 | What does the student app do with a test taken at the edge, until its maintainer updates it? | @owner | Settled 25 Dec 2026: it says "Take this test in your browser", with the address | — |
| Q12 | The live monitor lets a teacher message those who are writing; J2 had no message. Keep it for a test at the edge? | @owner | Settled 25 Dec 2026: a message to everyone, no list of single students | — |
| Q13 | How large is the proof (T8)? | @owner | Settled 25 Dec 2026: 5,000 from one laptop first; then 50,000 from machines rented for an hour, asked for again before any is started. 26 Dec: the 5,000 were run once, and the run again after the change to a start was left for the 50,000 | — |
