# M23b · Large live classes

| | |
|---|---|
| Depends on | M23 (batches of more than 1,000 students, `queueRunNotice`, reminders), M22 (the HLS player, expiring links, watermark and device limit) |
| Requirements | INS-04 (01-PRODUCT §12.5) |
| Decisions | D27 (live is a paid extra), D34 (its own step, after M23), D3, D4, D15 (01-PRODUCT §3) |
| Modules | `live` changed (broadcast for large classes) |
| Collections | new: `livequestions` · changed: `livesessions`, `attendances` |
| Status | Not started. It begins when a school wants to pay for live classes |

> **Taken out of M23 on 28 Dec 2026** (`01-PRODUCT.md` D34). What follows is M23's text of 16 Dec 2026, unchanged, **under the section numbers it had there**, so a reference to "M23 §8.5" or "M23 §19 Q9" is answered here. It was written before M20 to M22 were built: file and line numbers are of that day. Before the first task:
>
> - **The trial of 17 Dec 2026 comes first.** One RoomComposite egress reserves 2 to 6 cores a class. A two-day trial decides whether a small relay that copies the teacher's stream into HLS, without encoding it again, replaces it (02 §12.3). It ships only if a class needs under a tenth of a core, the delay is under 15 seconds, and it plays on Android, iPhone and desktop. LiveKit's own HLS output always encodes again.
> - **The live-class server is small** (2 cores), and since M22 it also makes the videos. A broadcast needs a machine of its own.
> - **M22 is built:** its player, its links and `videoPackages` are in the code, and M22 §8.7 says how a live, sliding playlist fits them.
> - **Until this is built** a batch in a workspace with `live` on holds 1,000 students (M23 §10.1), because attendance reads the whole class at once (§8.2 below).

## 1. Goal

A teacher can then hold a live class for a batch of any size up to 50,000 students. Small classes stay an interactive room as today. A class whose batch has more than 150 students is **broadcast**: the teacher and up to four people brought on stage are in the LiveKit room, and everyone else watches the room as a streaming video from R2 about ten seconds behind, raises a hand, asks a question in writing, and is counted present from what their player reports. Delivery costs about $2 per 1,000 viewer-hours against $4 on the media server at 360p (§12).

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| D15 | Free deterrents | Broadcast viewers watch through M22's player: expiring links, watermark, device limit |
| `video-live-and-hosting-cost.md` §3 | LiveKit benchmark, 16 cores: 3,000 viewers of one 720p publisher at 92 % CPU; 150-person video meeting at 85 %; HLS from R2 $0.00065 per viewer-hour (4 s segments); self-hosted SFU $0.004 (360p) and $0.008 (720p) per viewer-hour; plain HLS 10–30 s behind | Classes over 150 students broadcast (§10.3); broadcast uses 2 s segments for about 10 s of delay at $0.0013 of reads per viewer-hour (§12) |
| same §3 | "For a class above a few hundred viewers, send one composed stream through LiveKit Egress to HLS segments on R2 … Students who need to speak can be promoted to WebRTC" | One RoomComposite egress per broadcast; a hand raised, then "Bring on stage" |
| same §3 | Default live video to 360p or 480p on mobile | One 480p rendition at about 0.66 Mbit/s: 0.30 GB an hour, Rs 2.1 at Rs 6.95 per GB (note §1) |
| LiveKit docs (fetched 16 Dec 2026) | Egress: "at least 4 CPUs and 4 GB of memory" per instance; "RoomComposite egress can use anywhere between 2-6 CPUs"; the Helm notes say each instance records one room at a time. Outputs: `live_playlist_name` "when provided, we'll generate a playlist containing only the last few segments" | One egress instance per concurrent broadcast (§12.3) |
| LiveKit egress source, `pkg/pipeline/sink` (fetched 16 Dec 2026) | Live playlist window `defaultLivePlaylistWindow = 5`; the full playlist is `EVENT` type, never drops a segment, and gets `#EXT-X-ENDLIST` on close; the live playlist is uploaded after each segment | Viewers read the 5-segment live playlist; the recording is an MP4 from the same egress, and the segments are deleted a day later |
| Cloudflare R2 docs (fetched 16 Dec 2026) | 1 write per second per object key; download bandwidth 100 Gbps per account by default, throttled beyond; presigned URLs 1 s to 7 days, reusable, S3 API domain only | Playlists rewritten every 2 s stay under the key limit; 100 Gbps ÷ 0.66 Mbit/s ≈ 150,000 concurrent viewers per account (§12.3) |
| hls.js API docs (fetched) | `liveSyncDurationCount` default 3 target durations behind the live edge | The delay arithmetic of §10.4, if M22's player is hls.js |

Facts from the code:

- Presence comes only from the engine's webhooks, for enrolled students (`app/api/webhooks/live/route.ts:25-56`); the live beacon adds focus time to a row the webhook made (`app/api/beacon/route.ts:114-144`), limited to 120 beacons per 10 minutes per person (`:157-163`).
- The live adapter records with one RoomComposite egress to MP4 (`lib/integrations/live.ts:183-207`); recordings are a bounded array on the session (`lib/models/live-session.ts:72-83`, `MAX_RECORDINGS = 20`). Every student may publish a camera (`lib/integrations/live.ts:74-84`).
- Installed `livekit-server-sdk` 2.19.1 accepts `EncodedOutputs { file?, stream?, segments?, images? }` in `startRoomCompositeEgress` (`node_modules/livekit-server-sdk/dist/EgressClient.d.ts:85-90`, `:113`); `@livekit/protocol` 1.51.0 defines `SegmentedFileOutput { protocol, filenamePrefix, playlistName, livePlaylistName, segmentDuration, filenameSuffix, disableManifest, output }` (`node_modules/@livekit/protocol/src/gen/livekit_egress_pb.d.ts:923`), `HLS_PROTOCOL = 1`, `EncodingOptions` (width default 1920, height 1080, framerate 30, video bitrate 4500, audio 128, `keyFrameInterval` "segment duration for segmented output") and `EgressInfo.segmentResults`.

## 3. Scope

| Id | What this step builds |
|---|---|
| INS-04 | Broadcast for classes over 150 students: egress to HLS on R2, playback through M22's player, raise a hand, bring on stage, written questions, attendance from player beacons, an MP4 recording from the same egress |

| Not built | Why |
|---|---|
| One live class shared by several batches | Not asked for; a batch of up to 50,000 covers large classes |
| A second broadcast rendition (720p or 240p) | Doubles encoder cost; §19 Q5 |
| Chat among broadcast viewers, polls for viewers, breakout rooms in broadcast | Forums and chat are little used (`product-and-usability-evidence.md` §2, §6); questions go to the teacher only |

## 4. Journeys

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

## 5. Data model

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

### 5.10 Other changes

- `lib/schemas/uploads.ts` gains the purpose `live-broadcast`: written by LiveKit Egress only, never uploaded by a browser; types `application/vnd.apple.mpegurl` and `video/mp2t`; read through M22's player (§8.5).
- `lib/schemas/live.ts`: `BROADCAST_FROM = 150`, `MAX_STAGE = 4`, `BROADCAST_BEACON_SEC = 60`, `SEGMENT_SEC = 2`.

## 6. Permissions

| Action | Needs |
|---|---|
| Host, stage, questions (host side) | the room's host (`roomAccess`, `lib/auth/access.ts:144-159`) |
| Raise a hand, ask, broadcast beacon | an active student of the run (`offeringAccess` = `learn`) |

## 7. Screens

### 7.2 A batch

- **Live tab:** unchanged list; each upcoming class shows "Broadcast" or "Room" as a label from the current student count (§10.3).

### 7.3 The class room — `app/(room)/courses/[offeringId]/live/[sessionId]/room/page.tsx` (full screen, a UX-01 exception)

- **Host, broadcast class:** `LiveRoom` as today, top bar "Broadcasting · N watching" (refreshed with the room's own 30 s refresh); side panel tabs within the room: People, **Hands**, **Questions** (lists with the buttons of J6). While the broadcast starts: "Starting the broadcast… students see the class in about 20 seconds." Failure: banner "The broadcast stopped. Trying again (2 of 5)…" then "We could not start the broadcast. Students cannot watch. End the class and schedule it again, or ask your administrator." The **Record** button is replaced by "Broadcast classes are recorded."
- **Student, broadcast class, not on stage:** `BroadcastView` (client): M22's player on the live source, watermark, **Raise hand** / **Lower hand**, text area "Ask a question" with **Send question**, "Your questions" (their own, with "Answered" labels), the delay line. Invitation to the stage: a bar at the top "You are invited to speak" with **Join the stage** and **Not now** (no modal over the player).
- **Student on stage:** `LiveRoom` as a participant, microphone allowed, with **Leave the stage**.
- **Before, after, cancelled:** the existing `RoomNotice` states (`room/page.tsx:92-173`).
- **Stage:** live (`await connection()`), as today (`room/page.tsx:33-35`).

## 8. Server

### 8.2 Large runs

| Change | Where | What |
|---|---|---|
| `getAttendanceSheet` | `lib/data/live.ts:577-591` | pages enrolments in join order, keeping its 100 a page (`SHEET_PAGE_SIZE`, a marking grid), then reads those memberships and attendance rows; sorted by roll number only when `structure` is on (M24) |
| `finalizeLiveSession` | `worker/jobs/compute.ts:112-176` | §8.7 |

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

### 8.7 Jobs

| Job | Queue | Payload | Id | Does |
|---|---|---|---|---|
| `startBroadcast` (`liveControl` op) | compute | `{ workspaceId, sessionId, attempt }` | none (as other controls, 3 tries 10 s apart) | claims `broadcast.egressId` empty and `attempt` equal; pushes a `recordings[]` row `{ key: buildKey('live-recording', …), status: 'recording', by: <first host> }` (at most `MAX_RECORDINGS`); `live.startBroadcast(roomName, prefix, recordingKey)`; stores `egressId` on both; tells hosts (`tell(…, 'stage', 'broadcast')`) |
| `cleanBroadcast` | compute | `{ workspaceId, sessionId }` | `clean-<ws>-<sessionId>` | 24 h after the end: `deletePrefix(prefix)` for each attempt's prefix (the segments and playlists, never the MP4); sets `broadcast.cleanedAt` |
| `finalizeLiveSession` (changed) | compute | as today | as today | claims with `finalizingAt`, then pages active enrolments 1,000 at a time; each page's attendance writes, engagement and the cursor `finalizedUpTo` commit in one transaction; at the end sets `finalizedAt`. A retry resumes after the cursor, so nothing is counted twice |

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

## 10. Rules and calculations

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

### 10.7 Beacons

`beaconSecFor(watching)`: 60 s up to 10,000 people watching, 120 s above (the playback answer carries it, and `gapSec` is 2.5 times it). Vectors: 1 → 60; 10,000 → 60; 10,001 → 120.

## 11. Security, privacy and abuse

- **Broadcast access.** The live playlist link is issued per viewer by M22's function, after the enrolment check, and expires (VID-03); the watermark names the viewer (VID-04). A student a host removed (`removed`, `lib/models/live-session.ts:47-54`) gets no playback and no stage. In a broadcast class the room admits only hosts and people on stage: a join by anyone else is removed by the webhook (§8.5), so a token kept from before cannot fill the room.
- **Recording consent.** Broadcast classes are always recorded; the stage invitation and the stage bar say "Everyone watching can hear you, and the class is recorded." Whether this needs a line in the privacy notice is M26's DPDP work (LCH-04).
- **Forged beacons.** A script can keep a student "present" without watching, exactly as an open tab can today; presence never grows faster than real time, needs an active enrolment and a live broadcast, and a teacher can mark attendance by hand (audited, `live/actions.ts` `markAttendance`).

Rate limits: `hand` 10 a minute per person; `question` 1 per 30 s per person, and 20 per person per class (a count on `livequestions`); `beacon` stays 120 per 10 minutes per person (a broadcast sends 10); `stage-poll` 20 a minute per person for `myStage`.

## 12. Performance and cost

### 12.1 Query budgets

| Screen or job | Reads |
|---|---|
| Broadcast beacon | 1 session read (by id) + 1 enrolment `exists` + 1 attendance read and 1 write |
| Host's "watching now" | 1 count on `{ sessionId, lastSeenAt }`, at most every 30 s |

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
- **Playback links:** each viewer asks for 300 segment links every 10 minutes: 10,000 viewers make 17 requests a second, each signing 300 links with M22's `presignMany` in about 0.6 ms (M22 §2.3, measured), about 0.01 of a core in all.
- **Beacons:** 10,000 viewers at 60 s = 167 requests a second; 50,000 at 120 s = 417. Each is one session read, one `exists` and one write; T14's k6 run measures it beside the page load.

## 14. Tasks

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T7 | Live adapter | `lib/integrations/live.ts`, `lib/integrations/live.test.ts` | step 1: the five checks of §9.1 run on local LiveKit and RustFS and recorded in `PROGRESS.md` with the CPU measured; then `startBroadcast`, the `broadcast` webhook event, topic `stage` | `M23(egress): broadcast a room as HLS to the bucket` |
| T8 | Broadcast server | `lib/data/broadcast.ts`, `app/(room)/actions.ts`, `app/(app)/courses/[offeringId]/live/actions.ts`, `app/api/webhooks/live/route.ts`, `app/api/beacon/route.ts`, `lib/data/live.ts`, `lib/data/recordings.ts`, `worker/jobs/compute.ts` (`startBroadcast` op) | §8.5, §8.6; a 200-student class broadcasts locally | `M23(broadcast): stage, questions and attendance for broadcast viewers` |
| T12 | Live screens | `components/broadcast-view.tsx` (new), `components/live-room.tsx` (Hands, Questions, broadcast status), the room page, the Live tab labels | §7.3 on a phone and a laptop | `M23(live): watch, raise a hand and ask in a broadcast` |

Notes:

- **T7** is the only task that may change a vendor call. If the checks show the egress cannot write keys under one prefix, or reports segment results differently, change the adapter's interface and this file, not the callers.
- **T8:** the start of a broadcast must not block `startSession`; the egress starts from the job after the first host joins (a RoomComposite needs an open room, `lib/integrations/live.ts:181-182`).

## 15. Tests

- **Isolation (M19 rule):** `getBroadcastPlayback`, `myStage`, `listQuestions` and `watchingNow`, called by a member of workspace A, never return a record of workspace B.
- **Broadcast:** `startSession` with 151 students sets `broadcast`; a non-stage participant's join is removed; `bringOnStage` beyond 4 → CONFLICT; questions over 20 → CONFLICT; a beacon from a non-enrolled user → 404; 3 beacons a minute apart extend one presence entry; a 4-minute gap opens a second; finalize marks present at 75 %.
- `broadcast.spec.ts`: with `BROADCAST_FROM` lowered by the e2e seed to 2 students, a teacher starts a class, a student's player starts (fake media), raises a hand, is brought on stage, speaks, is sent back; a question reaches the teacher; after the end the recording plays. Requires LiveKit with Egress in CI (03 §7.6); where Egress is absent the spec skips with a message, and the manual checklist covers it.
- `tests/load/broadcast-beacon.js`: 10,000 virtual viewers sending a broadcast beacon every 60 s (167 a second) for 10 minutes beside `pages.js`: same bar; record the database's write latency.

## 16. Acceptance criteria

| Id | Criterion | Checked by |
|---|---|---|
| AC-M23-08 | A class of a batch over 150 active students starts as a broadcast; viewers watch through M22's player within 30 s of the teacher joining; the delay is under 15 s | manual stopwatch; e2e |
| AC-M23-09 | A viewer with a raised hand can be brought on stage (at most 4), is heard in the broadcast, and is sent back | e2e `broadcast` |
| AC-M23-10 | A viewer's written question reaches the hosts' Questions list; limits hold | integration; e2e |
| AC-M23-11 | Broadcast viewers get attendance from beacons and the 75 % rule; the sheet and counts are live | integration; manual |
| AC-M23-12 | A broadcast class ends with its MP4 recording on the class page, as any recorded class; its segments are gone from the bucket a day later | manual; integration (`cleanBroadcast`) |

## 17. Validation checklist

7. Seed a batch above 150 students; start a class; time from **Start class** to a phone's player showing the teacher (target under 30 s) and the delay with a stopwatch on screen (target under 15 s; write both down).
8. On a phone on mobile data, watch 10 minutes; note the data used against 0.30 GB an hour; check the watermark and that the page warns nothing breaks when the tab sleeps and wakes.
9. Raise a hand, get brought on stage, speak; confirm others hear it in the broadcast; send back; ask three questions, see them answered.
10. End the class; check attendance: a viewer who watched 50 of 60 minutes is present, one who watched 20 is absent; play the recording.

## 18. Risks

| Risk | Mitigation |
|---|---|
| Egress capacity: a RoomComposite takes 2–6 CPUs and one instance per broadcast; many institutes at 7 PM | Size egress hosts from T7's measurement; the start job retries and the host is told; the superadmin sees failed starts; LCH-07 shows the cost per workspace |
| An egress fails mid-class | Up to five restarts under new prefixes; players ask for a fresh source after 20 s of no segments; the earlier attempts' playlists stay as recordings |
| The delay is longer than 15 s on real networks | 2 s segments; measured in step 7; M22's player may lower `liveSyncDurationCount` to 2 if stalls stay rare |
| M22's links need a web request per playlist refresh | Named in §19 Q9 before T8 starts; 10,000 viewers would be 5,000 requests a second |
| Recording people on stage without consent | The stage invitation says so; privacy notice in M26 |

## 19. Open questions

| # | Question | For | Recommendation | Blocks |
|---|---|---|---|---|
| Q5 | Add a second broadcast rendition (720p for laptops or 240p for weak phones)? | @owner, @dev | No at launch: each rendition is another egress (2–6 CPUs). Revisit with T7's CPU figure and learners' complaints | Nothing |
| Q6 | May a teacher force a broadcast for a class under 150, or a room above it? | @owner | No: automatic keeps the choice out of teachers' hands (R3); `BROADCAST_FROM` is one constant | Nothing |
| Q9 | **M22** plays a lesson through `GET /api/video/[lessonId]/[playlist]`, re-checking access with a sealed ticket each time the media playlist is read (M22 §8). A live playlist read through that route every 2 s would be 5,000 web requests a second for 10,000 viewers. How does a broadcast viewer reach `<prefix>/live.m3u8` and its segments? | @dev (M22, M23) | Read from R2 directly, with links issued in batches: one presigned link to `live.m3u8` valid for the class's length plus 30 minutes (R2 allows 1 s to 7 days, reusable), and, because the playlist names segments relatively and a relative name loses a link's signature, the player's loader asks `getBroadcastPlayback` for links to the next 300 numbered segment names (10 minutes at 2 s) before it needs them: 10,000 viewers make about 17 requests a second instead of 5,000. Issued per viewer after the enrolment check, with M22's watermark and device limit. A link shared during the class works until it expires; the watermark names its owner. To verify in T8 step 1: segment names follow `filenameSuffix: INDEX`. M22's `getPlayback` already authorizes by the lesson's run, so copied lessons play | T8, T12 |
| Q12 | How do institutes that **sell nothing** through the platform pay for live broadcast, storage and e-mail (research report, open questions)? | @owner | Do not block M23. Show each workspace's cost first (LCH-07, M26), then set a per-active-learner price for workspaces whose sales do not cover it | Nothing in M23 |
