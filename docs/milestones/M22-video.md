# M22 · Video delivery and protection

| | |
|---|---|
| Depends on | M19 (tenancy, viewer, storage keys with the workspace id, job payloads with `workspaceId`, the account's `phone`, digits with country code such as `+919812345678`, shown to a workspace only when the learner shared it, D23; the learner's session on the workspace's address, T7b, where lessons are watched); M20 (the one-page Settings with its sections, the module registry, the reshaped lesson pages, its beacon changes `videoDone`/`settleCompletion`, `tests/e2e/ux.spec.ts`); M21 (`lessons.preview`, `previewFor(lessonId)` in `lib/data/store-public.ts`, the course page's preview modal, the phone asked at checkout). M23 builds on this file: it signs broadcast links with `presignMany` and shares one video file between batches (§8.5 handles that) |
| Requirements | VID-01 to VID-11 (`01-PRODUCT.md` §12.4); VID-09 is held by using R2's own address, VID-10 was true already |
| Decisions | D33 (straight from R2, 720p by the workspace's choice, two devices), D30 (the qualities), D15 (free deterrents now, DRM later), D4 (cost at high load decides the technology), D1 (records live), D11 (built for the solo teacher who sells); win W9 (`01-PRODUCT.md` §5) |
| Modules | none added. `courses` gates lessons, playback and the new `video` settings group; `store` gates preview playback (M21) |
| Permissions | none added. `workspace.settings` edits the Video section; inside a course, access stays record-based (`offeringAccess`) |
| Collections | new: `videoPackages`. Changed: `lessons` (`stream` in place of `lowKey` and `transcode`); settings (+ key `video`) |
| Routes | new: `GET /api/video/[lessonId]/[playlist]` (master and media playlists); `GET /api/video/[lessonId]/picture` (a free preview's picture); `POST /api/video/playing` ("still playing"); `GET /api/mobile/v1/courses/[offeringId]/content/[lessonId]/stream` (the app's start of playback). Changed: `GET /api/files/[...key]`, `GET /api/mobile/v1/courses/[offeringId]/content/[lessonId]`, the lesson page and the content list under `app/(app)/courses/[offeringId]/content/**`, the settings page (M20), the preview modal of M21's course page (`/c/<page>` on a workspace's address). Removed: M21's `GET /api/previews/[lessonId]` (it redirects to an MP4; M21 §7 says "M22 replaces it with its expiring HLS links") |
| Packages | added: `hls.js` **1.7.5** (Apache-2.0), imported only as `hls.js/light`, on the first press of Play. Reason: desktop Firefox and Edge have no native HLS and desktop Chrome only from version 142, and native HLS gives a page no way to choose a quality (VID-02). It goes into `03-ENGINEERING.md` §1.2 and out of §1.4 in T9's commit |
| Env vars | `WORKER_QUEUES` (optional: the queues a worker serves; all of them without it) |
| Components | none added; `video-player` changes (its inventory row in `03-ENGINEERING.md` §6.4 is rewritten in T9); `AutoRefresh` gains one call site |

> **Settled on 28 Dec 2026, before the work started** (`01-PRODUCT.md` D33; the plan the owner approved that day). Where a section below was written before it, this list wins until the task that builds the section corrects it in its own commit:
>
> - **No old videos.** The live site holds no video lesson, no saved progress and no phone of the student app. One release instead of three; no `video:status`, no script for the 480p copies; `lowKey` and `transcode` go with T4 and T9.
> - **The ladder (VID-01):** 240p, 360p and 480p for every video; 720p only when the workspace turned it on (`video.hd`). One name says which of the two a package was made by, `v1` or `v1hd` (`VIDEO_LADDERS`); another way of cutting gets another name. Where a section below says `version`, read `ladder`.
> - **Delivery (VID-03, VID-09):** option (a) of §9.2, links to R2's own S3 address, stays. Measured from the owner's Airtel line on 28 Dec: that address answers from Kolkata, 7 ms away; every address of ours at Cloudflare (`sit.`, `workers.dev`) from Marseille, 164 ms. Option (c) would be slower here and waits (Q9).
> - **Progress (VID-11):** not through the edge service. "Still playing" (every 30 s) is a call of its own that touches only the server's own Redis; progress goes to `POST /api/beacon` as before, but after the first 30 s, then every 2 minutes, on pause, on leaving and at the end.
> - **Pictures (VID-10):** already so since M03b and M20: the browser cuts and sizes covers, thumbnails and logos before the upload (`toJpeg` in `components/file-upload.tsx`), a video's frame is made by the worker, and all are served from R2. Nothing is built.
> - **Where videos are made (§12.4):** not on the main server. Measured on 28 Dec: an hour of an ordinary lecture takes it 1¼ to 1½ hours, and a page's own work beside it takes nearly twice as long. The same job runs on the live-class server, by a setting that says which queues a worker serves.
> - **Paid access that ended (M21, STO-16) and a lesson hidden by the platform (STO-21)** close playback too.

> **Changed on 29 Dec 2026** (`01-PRODUCT.md` D36). A video's original no longer moves to R2's Infrequent Access class: that class is charged by the started million of operations with nothing included, and six operations cost $9.92. It stays where it was uploaded, in ordinary storage, for as long as a lesson holds it; `archiveOriginal` and `S3_ARCHIVE_CLASS` are gone.

## 1. Goal

A learner on an Android phone with a 1.5 GB daily data cap opens a paid lesson and it starts at once, at the lowest quality, then climbs as far as the connection and their data allow. The same video plays sharp on a laptop. The learner can always pick a quality, and the menu says what each one costs in data. Today one 480p copy and the full original are offered as two MP4 files that anyone holding the link can download.

The teacher's paid video becomes hard to share casually. It is cut into 6-second pieces, never one file. Every link to a piece or a list of pieces stops working within minutes to an hour. The learner's name and phone number (or e-mail) drift across the picture, so a screen recording posted to Telegram names its source. When a learner's account plays on more devices than the workspace allows, the device that started first stops. This is decision D15: free deterrents now, paid DRM later. The research is plain that none of these stops a determined screen recorder, and neither does DRM on desktop web.

At the end: every uploaded video is packaged as HLS at 240p, 360p and 480p, and at 720p when the workspace turned it on, or up to the source's own height when that is lower. It is served from R2 by links that expire, with no MP4 of a lesson reachable by a learner. Originals stay in R2's ordinary storage for as long as a lesson holds them (D36), so a video can be packaged again. Delivery costs about $0.0002 per learner-hour in R2 reads. A learner pays about ₹0.8 an hour of mobile data at 240p and ₹2.1 at 480p.

## 2. Grounding

### 2.1 Requests, decisions and research

| Source | What it says | What it means here |
|---|---|---|
| R1 | "make it blazing fast … very cheap yet very optimal and highly scallable" | Playback starts from the lowest rung; no file passes through Next.js; the extra web CPU per learner-hour is measured (§12) |
| R8 | "extremely cheap for student" | Phones start at 240p and Auto stops at 480p unless the learner asks for more; the menu shows data per hour (§10.2) |
| D4 | "better cheap very scalable tech which cost pennies for very high load" | Keep R2 (zero egress) and the existing ffmpeg worker; no managed video service |
| D15 | "Free deterrents now, DRM later": expiring links, streaming pieces instead of one file, a moving watermark with name and phone, a limit on simultaneous sign-ins | VID-03, VID-01/VID-06, VID-04, VID-05. Paid DRM stays out (`01-PRODUCT.md` §10.2) |
| W9 | "video that adapts to a weak connection, 240p to 720p" against "a single 480p copy" | VID-01, VID-02 |
| `video-live-and-hosting-cost.md` §1, arithmetic | Assumed lecture bitrates, audio included: 240p 250 kbps, 360p 450, 480p 670, 720p 1,400. GB per hour = kbps × 0.00045. At ₹6.95 a GB (TRAI Jul–Sep 2026, one third-party source, unverified): ₹0.8, ₹1.4, ₹2.1, ₹4.4 an hour | The ladder's caps (§10.1); the data hints in the quality menu (§10.2) |
| same §1 | R2 Standard $0.015 per GB-month, $0.0185 from 1 Jan 2027; Class A $4.50 and Class B $0.36 per million; IA $0.01 per GB-month, $0.01 per GB retrieval, operations $9.00 and $0.90 per million | Re-checked on the R2 pricing page on 16 Dec 2026: all match. Also found: IA has a **30-day minimum**; the free tier does not apply to IA; `DeleteObject` is free; `CopyObject` is Class A; only Standard's price changes in 2027 |
| same §1, delivery | "HLS with 6-second segments, so 600 segment reads plus about 20 playlist reads an hour, 620 in all"; R2 delivery $0.0013 per learner-month (6 hours at 480p) | 6-second segments; here playlists are built from MongoDB, so 600 R2 reads an hour (§12.3) |
| same §1, inference | "Infrequent Access storage suits originals that are kept only for re-encoding" | VID-08, until D36: not below about 1,200 GB of originals (§12.2) |
| same §2 | DRM costs about $99–100 a month flat (Gumlet, a vendor, May 2026) and "Screen Grab Protection is not available on Widevine clients with L3" (Bunny docs). The free deterrents are "the note's engineering judgement, not sourced findings". "HLS AES-128 encryption hands the key to the browser. It defeats casual download extensions and nothing more" | No AES-128 (§3.2); the limits are stated to the owner (§11.3) |
| same §2 | Telegram is the main channel for pirated test-prep video; "5,000 groups, ₹2,000 crore" is single-source, unverified | Why the watermark carries the phone number |
| same §6 | Catalogue stored "at 1.5 GB an hour (original plus renditions)" | **Conflict:** at the note's own caps the four renditions alone are 1.25 GB an hour (§12.2). Kept visible; the measured size is lower |
| same, gaps | "Whether Cloudflare's CDN terms allow caching HLS segments from R2 on a free plan must be confirmed" | Option (a) in §9.2 does not use the CDN for segments, so the question does not arise for M22. Checked anyway: §9.2 |
| `product-and-usability-evidence.md` §2 | "88.8% used an Android phone, and low bandwidth and data cost were the main problems" (probable source, not confirmed); 52% of Indian Coursera learners on mobile; short videos (under 6 min, contested) | Phones start low (VID-02); the player must fit a 360×800 phone (UX-21) |
| `creator-and-coaching-market.md` §4 | "DRM does not stop screen recording; per-user watermarks trace leaks" (Kinescope, vendor) | VID-04 |
| `research/2026-12-product-and-architecture.md`, Release 1 | M22 P1: ladder, signed URLs, watermark, concurrent-session limit, "360p or 480p by default on mobile", originals in IA. P2: per-workspace storage and transcode quotas | P1 is this milestone. P2 is LCH-06/LCH-07 (M26), §3.2 |
| `04-UX.md` (binding, 16 Dec 2026) | Read first (UX-01), modals for edit (UX-04), the control fits the data (UX-15, UX-16), little scrolling (UX-21) | §7 gives each screen its pattern and each field its control |

### 2.2 Facts from the code

| Fact | Where |
|---|---|
| The worker makes one 480p MP4: `scale=-2:480`, H.264 Main, `yuv420p`, `-preset veryfast -crf 28 -maxrate 700k -bufsize 1400k`, AAC 64 kbps mono, `+faststart` | `worker/jobs/media.ts:16-21` |
| The poster frame: one frame 640 px wide, a tenth into the video | `worker/jobs/media.ts:24-27`; `frameAtSec` in `lib/domain/uploads.ts:52-54` |
| Every write names the file the job was made for; a replaced video's job writes nothing and deletes what it uploaded; the worker expires `content:<offeringId>` | `worker/jobs/media.ts:47-57` |
| Media concurrency is 1 per worker process; after the last retry the lesson is marked `failed` | `worker/jobs/media.ts:82-103` |
| Media queue: 5 tries, exponential from 30 s | `lib/queue.ts:103-114` |
| Job id `transcode-<lessonId>-<file uuid>`; a new lesson is `transcode: 'pending'` | `app/(app)/courses/[offeringId]/content/actions.ts:85-91`, `:252-258` |
| A video can be replaced only until a student has watched any of it; delete removes `fileKey`, `lowKey`, `frameKey`, `thumbKey` | same file `:294-328`, `:393-428` |
| **A learner's player plays the original upload** (`src={fileSrc(video)}`) as "HD", the 480p copy as "Data saver" | `app/(app)/courses/[offeringId]/content/[lessonId]/page.tsx:695-701`; `components/video-player.tsx:46-49`, `:278-279` |
| The teacher's preview plays the original and the copy the same way | `page.tsx:526-539` |
| The lesson page is live (`await connection()`) | `page.tsx:82` |
| A phone starts in Data saver unless the viewer chose otherwise (`max-width: 767px`) | `components/video-player.tsx:40`, `:84` |
| Progress goes by `navigator.sendBeacon` every 30 s, on pause, on hide and `pagehide`, only with `lessonId` | `components/video-player.tsx:41`, `:288-297`, `:340-352` |
| An expired link is recovered once by reloading with `?fresh=n` at the same place | `components/video-player.tsx:300-315` |
| Full screen is requested on the player's box, so overlays stay; on an iPhone it falls back to `webkitEnterFullscreen`, the video alone | `components/video-player.tsx:459-475` |
| A mini window (picture-in-picture) is offered where the browser has it | `components/video-player.tsx:255-259`, `:477-482` |
| The beacon answers 204; only an enrolled student of a non-draft run records progress; limit 120 per 10 min per user | `app/api/beacon/route.ts:82`, `:96-100`, `:159` |
| `/api/files` answers a 302 to a presigned GET of 600 s with `Cache-Control: private, max-age=300`; for `lesson-video` it serves `fileKey`, `lowKey` and `frameKey` to staff and to learners of published lessons | `app/api/files/[...key]/route.ts:33-37`, `:74-95`; `lib/integrations/storage.ts:58-72` |
| Keys are `<purpose>/<contextId>/<userId>/<uuid>.<ext>`; derived files sit beside the original (`-480p.mp4`, `-frame.jpg`) | `lib/domain/uploads.ts:14-15`, `:41-44`. M19 puts the workspace id in front (`02-ARCHITECTURE.md` §5.3) |
| `lesson-video` uploads: MP4 or WebM, at most 2 GB (since M22b also MOV, 10 GB, in parts) | `lib/schemas/uploads.ts:22` |
| Lesson fields: `fileKey`, `durationSec`, `lowKey`, `transcode` (`pending`, `ready`, `failed`), `frameKey`, `thumbKey` | `lib/models/lesson.ts:19-31` |
| Progress rows: merged ranges, `watchedSec`, `progressPct`, `lastBeaconAt` | `lib/models/lesson-progress.ts:3-22` |
| The lesson tree is cached (`'use cache'`, `facts`, tag `content:<offeringId>`) and carries `transcode` | `lib/data/content.ts:46-91` |
| **The student app gets both the original and the copy**: `file: { key: fileKey, … }` and `lowKey`; it presigns either through `/files/url` (600 s, JSON) | `app/api/mobile/v1/courses/[offeringId]/content/[lessonId]/route.ts:21-22`; `app/api/mobile/v1/files/url/route.ts:21-33` |
| The app's beacon is the web's, re-exported | `app/api/mobile/v1/beacon/route.ts:3` |
| `getViewer()` reads the cookie, else the app's bearer token | `lib/auth/session.ts:57-68` |
| Live recordings: LiveKit RoomComposite egress writes one MP4 straight to the bucket; `/api/files` serves it to the class or the meeting's people | `lib/integrations/live.ts:180-207`; `lib/data/recordings.ts:7-23`; `components/recording-list.tsx:21`; `app/api/files/[...key]/route.ts:136-149` |
| Bucket CORS: `GET`, `PUT`, `HEAD` from `APP_URL` only | `scripts/s3-setup.ts:34-48` |
| Settings: `whole(fallback, min, max, unit)` gives the messages "Use 1 to 5 devices."; the `lessons` group holds `completePct` | `lib/schemas/settings.ts:26-32`, `:92-101` |
| BullMQ 6.3.13: "jobs with no explicit priority are processed before prioritized jobs" | `node_modules/bullmq/dist/esm/interfaces/base-job-options.d.ts:11-17` |
| `S3RequestPresigner` can be built from an S3 client's config (README); `getSignedUrl` takes `expiresIn` per call | `node_modules/@aws-sdk/s3-request-presigner/README.md`, `dist-types/presigner.d.ts` |
| `ffmpeg-static` 5.3.0 pins release `b6.1.1`; the macOS binary on the development machine reports **ffmpeg 6.0** | `node_modules/ffmpeg-static/package.json`; `ffmpeg -version` |
| The e2e fixture is H.264 Main 320×180 at 15 fps with AAC 22.05 kHz mono, 6 s, and already plays in the e2e Chromium | `tests/e2e/fixtures/lecture.mp4`; `tests/e2e/content.spec.ts:107-113` |

### 2.3 Measured for this file (16 Dec 2026, development Mac, Apple silicon, Node 24.21)

Run in a scratch folder against the installed packages. Nothing in the repository was run or changed.

| What | Result |
|---|---|
| One ffmpeg 6.0 pass, four rungs, fMP4 HLS, 61.5 s of synthetic 1080p30 with audio (§10.1 arguments) | 4.34 s wall, 30.4 CPU-seconds: **0.49 CPU-seconds per second of video**. Output 11.1 MB in all: 240p 1.2 MB, 360p 1.8 MB, 480p 2.6 MB, 720p 5.3 MB, all below their caps |
| Master playlist written by ffmpeg | `BANDWIDTH` = (video maxrate + audio) × 1.1: 275,000 / 495,000 / 737,000 / 1,540,000; `CODECS` filled (`avc1.4d4015`…`avc1.4d401f`, `mp4a.40.2`); `EXT-X-VERSION:7` |
| Layout written | `master.m3u8`, `<rung>.m3u8`, and the pieces where `-hls_segment_filename` puts them. A list names a piece by its file alone (found on 28 Dec 2026: with a folder per rung every list says `0.m4s`), so the pieces are `<rung>-<n>.m4s` in one folder; init files `init_<i>.mp4` with several rungs but **`init.mp4` with one rung**. So the worker reads the names from the playlists |
| Segments | `EXTINF:6.000000` each and the remainder last (61.5 s → ten of 6 s and one of 1.5 s) |
| One poster call with `-vf showinfo,scale=640:-2` | Prints the display size after rotation (`s:1080x1920` for a phone video with a 90° rotation flag) and the input's streams (whether there is audio) |
| `fps=fps='min(source_fps,30)'` | 60 fps in → 30 fps out; 15 fps stays 15 |
| Presigning 600 segment URLs | `getSignedUrl`: 44 ms (73 µs a URL). `S3RequestPresigner` built from the client's config: **10 ms (17 µs a URL)**. An HMAC token: 0.6 ms. As built since T11 (§9.1): **1.1 ms**. One presigned URL is 526 characters |

## 3. Scope

### 3.1 In

| Id | In one line |
|---|---|
| VID-01 | The worker packages each uploaded lesson video in one ffmpeg pass as fMP4 HLS, 6-second segments, at 240p, 360p and 480p, and 720p when the workspace turned it on, each rung capped at the source's short side (§10.1) |
| VID-02 | `hls.js` (or native HLS on an old iPhone) adapts the rung; a gear menu offers Auto and every rung with its data per hour; phones start at 240p, and Auto stops at 480p on a phone (§10.2) |
| VID-03 | Master and media playlists come only from `/api/video/…` with a sealed ticket; every segment is a presigned R2 GET that expires 10 minutes plus its place in the video later (§10.3) |
| VID-04 | A watermark of the learner's name and phone number, or e-mail without a phone, moves across the picture every 10 seconds and stays in full screen (§10.5) |
| VID-05 | A workspace setting "Devices at once" (default 2, from 1 to 5); playback sessions in Redis, kept alive by a call every 30 s; a new one stops the oldest (§10.4) |
| VID-06 | No MP4 of a lesson video reaches anyone: `/api/files` and the app's `/files/url` refuse originals and copies; the app gets a stream URL instead (§8.3, §8.6) |
| VID-07 | An hourly sweep queues every video whose package is missing or not what the workspace asks for (a lost job, 720p turned on, a new ladder), behind new uploads; nobody does anything (§8.5) |
| VID-08 | An original stays where it was uploaded, in ordinary storage, for as long as a lesson holds it, and is read again only to package anew (D36). It goes with the lesson's file (`releaseFiles`, M23) |
| VID-09 | Pieces come from R2's own address, the nearest there is from Indian lines (§9.2) |
| VID-11 | Between saves a video that plays asks the database for nothing (§8.3) |

### 3.2 Out

| Out | Why |
|---|---|
| Paid DRM (Widevine, FairPlay) | D15: "DRM later", an add-on; `01-PRODUCT.md` §10.2 |
| HLS AES-128 encryption | Not in D15's list; the key goes to the browser, so it adds nothing over expiring links (`video-live-and-hosting-cost.md` §2) |
| Packaging live-class and meeting recordings | VID-01 says "each uploaded video"; recordings are made by LiveKit, not uploaded. Question Q3 (§19) |
| The student app's own player, watermark and quality menu | The app is another repository. M22 gives its API (§8.6); Q4 |
| Per-workspace storage and transcode quotas | LCH-06 and LCH-07 (M26); the research report lists them as P2 for M22. M22 records each package's bytes so M26 can count them |
| Offline download | `01-PRODUCT.md` §10.2: "Native apps beyond the existing student app's API; offline viewing" are out |
| A per-workspace default quality | Not in VID-02, which gives the choice to the player and the learner. Q8 |
| 1080p | VID-01 stops at 720p |
| Edge caching of segments through a Cloudflare custom domain or Worker | Option (c) in §9.2: the longer way from Indian lines, and not needed at launch cost; Q9 |
| A teacher downloading their own original | Not asked; Q10 |

## 4. Journeys

Words in quotes are the exact words on screen. "Types" counts what a person enters.

### J1 · A teacher adds a video lesson (types: 1, the title; chooses 1 file)

1. On the course's content, the teacher opens "Add a video lesson" (M20's modal), types the title, drops the MP4 and presses "Add lesson". The upload works as today.
2. The lesson row shows the label "Preparing…". On the lesson's page, the Video section reads "Preparing your video for streaming. A long video can take longer than its own length. You can leave this page."
3. When it is ready (without reloading if the page is open: `AutoRefresh` every 20 s while preparing) the section reads "Ready to stream in 3 qualities, up to 480p." (4 and 720p where the workspace turned 720p on). The frame becomes the thumbnail as before.
4. If it failed: "We could not prepare this video. Replace it with an MP4 file exported again from your editor." and the existing "Replace" button.

### J2 · A learner on an Android phone with mobile data (types: 0)

1. Opens the lesson. The player shows the poster and the big play button. Nothing loads yet.
2. Presses Play. The video starts at 240p within a few seconds. Their name and phone number ("Asha Rao · +919876543210") show faintly over the picture and move to another place every 10 seconds.
3. On a good connection the picture sharpens up to 480p and stops there.
4. Opens the gear: "Speed  1×" and "Quality  Auto (480p)". Taps Quality. The list reads "Auto", "720p · about 0.6 GB an hour" (only where the workspace turned 720p on), "480p · about 0.3 GB an hour", "360p · about 0.2 GB an hour", "240p · Data saver · about 0.1 GB an hour", with a check beside the current one. Taps "240p". It switches within a few seconds and the choice is remembered on this phone.
5. Turns the phone sideways and taps "Full screen". The picture fills the screen and the watermark stays.
6. Progress is saved as today ("It counts as done at 90% watched; skipped parts do not count.").

### J3 · A learner on a laptop (types: 0)

1. Presses Play; Auto starts near 480p and climbs as far as the video goes, never above what the player's size can show.
2. "Full screen (f)" fills the screen; the watermark moves within it. There is no "Mini window" button on a lesson.

### J4 · The same account on one device too many (types: 0)

1. A learner's workspace allows 2 devices. The learner watches on a laptop; a friend with the same account watches on a phone; a third person presses Play on a tablet.
2. The tablet plays. Within 30 seconds the first device (the laptop, which started first) pauses and shows over the picture:
   - heading "Playing on another device"
   - text "Your account started a video on another phone or computer, so it stopped here. Your course allows 2 devices at a time."
   - one button, "Watch here".
3. Pressing "Watch here" plays again on the laptop and stops whichever other device started first.

### J5 · A copied link (types: 0)

1. A learner copies a piece's address or a playlist's address from the browser's developer tools and posts it.
2. The playlist address needs the learner's session or a ticket that lasts at most the length of the video plus 10 minutes. The opening pieces' addresses stop working 10 minutes after they were made; later ones a little after the time they would play. Anyone opening them then gets "Access denied" from storage.

### J6 · An owner or admin changes how videos play (types: 1)

1. Settings → "Video". The section reads "Devices at once: 2 devices" and "720p: Off", each with its help line, and has an "Edit" button.
2. "Edit" opens the modal "Edit video settings" with the two fields of §7.4. Buttons: "Save changes" and "Cancel".
3. Typing 7 devices shows beside the field "Use 1 to 5 devices." Typing 1 and saving closes the modal and shows "Devices at once: 1 device" with "Saved.".
4. The device limit applies at the next Play of each learner; nobody playing is stopped by the change itself. After 720p is turned on, videos made without it keep playing and are made again in the background, behind new uploads. After it is turned off, videos that have 720p keep it and new ones are made without.

### J7 · A video whose preparation was lost (types: 0)

Nobody does anything. Within the hour the sweep finds a video still "Preparing…" whose job is gone and queues it again.

### J8 · A teacher or assistant previews a lesson (types: 0)

Same player as the learner's, with the quality menu, without the watermark, without a device limit and without progress being recorded.

### J9 · A visitor plays a free preview lesson (M21) (types: 0)

On the public course page, "Free preview" opens M21's modal and the lesson plays in the same player, with adaptive quality and the quality menu, signed in or not. A preview has no watermark and no device limit (§7.5).

## 5. Data model

### 5.1 `videoPackages` (new, tenant-owned)

One document per packaged **file** and ladder: lessons that share a file (M23 copies a batch's lessons without copying files) share its package. It is read by the playlist route and the cleanup job, never by a page. Tenant-scoped by the M19 plugin (`workspaceId` added, unique indexes led by it).

| Field | Type | Required | Default | Limits and meaning |
|---|---|---|---|---|
| `workspaceId` | ObjectId | yes (plugin) | | |
| `fileKey` | String | yes | | The original's key; the package belongs to this file only |
| `ladder` | `v1`, `v1hd` | yes | | What it was made by: `v1` is 240p, 360p and 480p; `v1hd` has 720p too |
| `prefix` | String | yes | | `<original key without its extension>-hls-<ladder>/` (§10.6) |
| `master` | String | yes | | ffmpeg's master playlist, verbatim; ≤ 4 KB |
| `rungs` | `[{ name: String, text: String }]` | yes | | 1 to 4 items. `name` `240p`…; `text` ffmpeg's media playlist for that rung, verbatim; ≤ 600 KB each (a 6-hour video is about 110 KB) |
| `bytes` | Number | yes | | Bytes uploaded for the package (VID-14) |
| `createdAt` | Date | yes | timestamps | |

Indexes:

| Index | Query it serves |
|---|---|
| `{ workspaceId, fileKey, ladder }` unique | The playlist route (the package of the lesson's file) and the cleanup (every package of a file) |
| `{ workspaceId, bytes }` (M22b) | How much a workspace's packages take, and all of them (VID-14) |

Invariants: written before any lesson is marked ready; never changed after; removed with its objects by `media/deletePackage` (§8.5) only when no lesson of the workspace holds its `fileKey`. No array grows: `rungs` has at most 4 items.

### 5.2 `lessons` (changed)

| Field | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `stream` (new) | `{ ladder, status: 'pending' \| 'ready' \| 'failed', heights: [Number] }` | on a video | | The package of the current `fileKey` that plays, or that is being made. `heights` (≤ 4) is its ladder, for the teacher's Video section and the quality menu |
| `lowKey`, `transcode` | | | | **Removed**: nothing of the live site holds them |

New indexes: `{ workspaceId: 1, kind: 1, 'stream.status': 1, 'stream.ladder': 1 }`, the sweep's reads (§8.5); `{ workspaceId: 1, fileKey: 1 }` partial on `fileKey: { $gt: '' }` (M19b: a range, which the planner can use), "which lessons hold this file" (§8.5). M23 declares the same file index for its shared files and reuses this one.

Invariant: `stream.status: 'ready'` implies a `videoPackages` document exists for `{ fileKey, ladder: stream.ladder }`. A lesson keeps playing its ready package while another is being made: the job flips `stream` only when the new package is complete.

### 5.3 Settings key `video` (new)

`lib/schemas/settings.ts`: `video: { schema: z.object({ devicesAtOnce: whole(2, 1, 5, 'devices'), hd: <a yes or no, no at first> }), label: 'Video', … }`, added to `settingsKey`. Settings belong to a workspace from M19; `getSettings('video')` is cached with tag `settings:<workspaceId>:video` (`02-ARCHITECTURE.md` §6.3). The registry lists `video` under the `courses` module, beside `lessons`.

### 5.4 Redis keys (not a collection)

Playback sessions for VID-05 (§10.4). Bounded: each learner's set is pruned on every start, so it holds at most `devicesAtOnce` live entries plus the few that lapsed since.

In the server's own Redis (`nearRedis()`, M18b), as a rate limit is: a click never waits for the queues' Redis.

| Key | Type | Life | Holds |
|---|---|---|---|
| `vp:<workspaceId>:<userId>` | sorted set | refreshed to 12 h on every start | member: playback id (a UUID); score: when it started (ms) |
| `vp:of:<playbackId>` | string | 12 h | whose playback it is and the limit it started with, so "still playing" needs neither a session nor the database |
| `vp:hb:<playbackId>` | string | 90 s, renewed by each "still playing" | that the playback is alive |
| `vp:stop:<playbackId>` | string | 12 h | that the playback was stopped |

## 6. Permissions and modules

| What | Gate |
|---|---|
| Playing a lesson's video | Record-based, through `getPlayback` (§8.1): `offeringAccess` gives `teach`, `assist` or `oversee` (staff: any lesson of the run) or `learn` (published lessons); else a preview lesson of a listed course (M21) |
| The device limit | Only for `learn` access. Staff and previews have none |
| The watermark | For `learn` access only. Staff previews and free previews (M21) have none |
| Seeing and editing the Video settings section | `workspace.settings` (Owner and Admin presets); others do not see the section (`01-PRODUCT.md` §7.2) |
| Module `courses` | Lessons, packaging, playback, the `video` settings group |
| Module `store` | Preview playback (M21). With `store` off, no lesson is a preview |

| Preset | In M22 |
|---|---|
| Owner, Admin | Change "Devices at once"; preview every lesson of every run they oversee |
| Teacher, Assistant | Upload and replace videos in their runs; preview them; no watermark, no limit |
| Student | Play published lessons of their runs, with watermark and limit |
| Support, Dean, Head of department | As their record access allows (oversee: preview, read-only) |

## 7. Screens

Patterns and controls follow `04-UX.md`; each line names the rule it applies. No new page and no new tab.

### 7.1 Lesson page, learner view — `/courses/[offeringId]/content/[lessonId]`

- **Pattern:** the existing page (UX-10). The player is one section of it; its menu is a popover (UX §2, "a short list"); its notices are in place over the picture, not modals (UX-13).
- **Who:** `learn` access, published lessons (`getLesson`, unchanged rule).
- **Stage:** live (`page.tsx:82` already awaits `connection()`): it shows progress, a record, and the watermark text is personal. Nothing of it is cached; the master URL it holds carries no secret.
- **Size (UX-21, UX-24):** the whole player, its bar included, is inside the first screen when the page opens at 1366×768 and at 360×800. The page scrolls; the player never scrolls inside itself.
- **Player states, in the player's frame:**

| State | What shows | Main button (UX-25) |
|---|---|---|
| Not started | Poster; nothing loads until Play | big Play ("Play") |
| Preparing (`stream` absent or `pending`) | Poster and "This video is being prepared" / "It will play here as soon as it is ready."; `AutoRefresh` every 20 s | none |
| Failed (`stream.status: 'failed'`) | "This video can't be played right now. Your teacher can fix it by uploading it again." | none |
| Playing | Video, bar, moving watermark (§10.5) | — |
| Stopped by the device limit | "Playing on another device" / "Your account started a video on another phone or computer, so it stopped here. Your course allows N devices at a time." (N from the setting; "1 device" in the singular) | "Watch here" |
| This browser cannot play HLS | "This browser cannot play this video. Update it, or open the lesson in Chrome." | none |
| Loading failed (kept from today) | "This video could not be played." / "Check your connection, then try again." | "Try again" |

- **Gear menu (UX-15, UX-16):** today's six speed buttons in a grid and the HD/Data saver pair (`video-player.tsx:796-838`) look and act like pills. They become a menu. The first level has two rows, "Speed" with its value and "Quality" with its value ("Auto (480p)" while Auto plays 480p). Each opens its list in the same popover, one level down, with a "Back" row. Every option is a radio menu item with a check on the chosen one (`role="menuitemradio"`, `aria-checked`). Quality lists "Auto" first, then each rung from high to low with its data per hour (§10.2), the lowest also named "Data saver". With one rung only, the Quality row is not shown.
- **As drawn (T8, approved by the owner on 28 Dec 2026):** the menu is dark and opens under the gear, over the page, so the picture stays in view while a quality is chosen; in full screen it opens above. The Quality list says "data an hour" once, in its Back row, and each quality its amount ("480p", "0.3 GB"; "240p, data saver", "0.1 GB"). A notice lies on the picture blurred and darkened, with one mark above its words. The watermark is white at 78 % with a thin dark outline instead of a shadow: on a white slide a shadow smudged it.
- **Controls (UX-30):** with a touch pointer every control and menu row is at least 44×44 px (today `size-9`, 36 px, `video-player.tsx:213`).
- **Full screen:** where `document.fullscreenEnabled`, the player's own box goes full screen, as today, so the watermark stays. On an iPhone (element full screen is "only available on iPad, not on iPhone", MDN compatibility data), "Full screen" fills the window with the player instead of calling `webkitEnterFullscreen`, which would show the video without the watermark (`video-player.tsx:470-473` goes).
- **No mini window for a lesson:** the button stays for a class recording alone, and the video carries `disablePictureInPicture` and `disableRemotePlayback` whenever a watermark shows (a picture-in-picture window or a TV would show the video without it).
- **Empty and error states:** as in the table; no stack text, no vendor text.

### 7.2 Lesson page, teacher view (and the preview)

- **Pattern:** the existing page; the "Video" section is read-only (UX-01, UX-03) with "Replace" opening the existing modal (UX-04).
- **Who:** `teach`, `assist`; `oversee` sees it without "Replace" (UX-03).
- **Stage:** live, as today.
- **The Video section** shows the file name, length and size (as today) and, instead of the phone-copy line (`page.tsx:312-321`), one of: "Preparing your video for streaming. A long video can take longer than its own length. You can leave this page." · "Ready to stream in N qualities, up to 720p." (N and the top from `stream.heights`; "1 quality, 180p" for a small source) · "We could not prepare this video. Replace it with an MP4 file exported again from your editor." `AutoRefresh` (20 s) runs while it is preparing.
- **The "Replace the video" modal** keeps its one file field (UX §3: a drop area). Its description becomes "The new video is prepared for streaming again. The old file is removed." Its main button stays "Replace".
- **Preview:** the same player (§7.1) with `lessonId` withheld, so no progress, no watermark and no limit. It plays the package, never the original (VID-06).

### 7.3 Content list, teacher view — `/courses/[offeringId]/content`

- **Pattern:** unchanged page. The row's status under "Draft"/"Published" changes from "Making phone copy…" (`content/page.tsx:376`) to a label "Preparing…" or "Could not prepare" (UX-16: a label, never a control). The thumbnail's `processing` follows `stream.status === 'pending'`.
- **Stage:** unchanged.

### 7.4 Settings, "Video" section (on M20's settings page)

- **Pattern:** one section of the settings page (UX-11), read-only (UX-01): "Devices at once", "2 devices", with the help line "How many phones or computers can play this workspace's videos at the same time for one learner."; and "720p", "Off" or "On", with "A sharper picture for board work and small text. Learners use about twice the data when they choose it." "Edit" (UX-02) opens a small modal (UX-04, UX-05, UX §2 "small").
- **Who:** `workspace.settings`; without it the section is not listed (`01-PRODUCT.md` §7.2).
- **Stage:** as M20 sets for the settings page (it shows no record; `02-ARCHITECTURE.md` §6.2 allows pre-loadable).
- **Modal "Edit video settings":**

| Field | Control (UX §3, UX-15) | Label and hint (UX-17, UX-20) | Errors (UX-19) |
|---|---|---|---|
| `devicesAtOnce` | Text box with the number keypad (`inputMode="numeric"`, not `type="number"`) and the unit "devices" beside it; filled with the current value | "Devices at once"; hint "From 1 to 5. When a learner starts one more, the one they started first stops." | As it is typed: "Write a number from 1 to 5." / "Write a whole number.", as every number box says it. From the server: "Use 1 to 5 devices." / "Use whole devices." / "Enter a number of devices." (from `whole()`, `lib/schemas/settings.ts`) |
| `hd` | A check box, as the settings' other yes-or-no values | "Make videos in 720p too"; hint "Videos already uploaded are made again in the background and keep playing meanwhile." | none |

  Buttons: "Save changes" (main, UX-25) and "Cancel"; Esc closes and asks "Discard your changes?" if a value changed (UX-08). After saving: the section shows the new values and "Saved." (UX-26). Two fields, so it fits 1366×768 and 360×800 without scrolling (UX-05).

### 7.5 The public course page's preview (M21)

M21 owns the page and its large preview modal (address `?preview=<lessonId>`, UX-14). M22 changes only what plays inside it: M21's native `<video controls>` from `/api/previews/<lessonId>` (an MP4) becomes `VideoPlayer` with `src="/api/video/<lessonId>/master.m3u8"`, the same player as a lesson (§7.1), started by its Play button. Before Play it shows the video's frame, from `/api/video/<lessonId>/picture`, as the approved drawing does. The lesson is offered as a preview once its video is ready. That address holds no ticket and no personal data, so the page stays cacheable as M21 designs it. A preview has no watermark and no device limit: it is free to everyone, VID-04 names the learner, and personal text would stop the page being cacheable. The modal fits 1366×768 and 360×800 with the player and its bar visible (UX-05, UX-21).

## 8. Server

`AppError` codes and HTTP statuses follow `03-ENGINEERING.md` §4.1 and §4.3.

### 8.1 Data access — `lib/data/video.ts` (new) and `lib/data/content.ts` (changed)

| Function | Input | Output | Access and errors | Notes |
|---|---|---|---|---|
| `getLesson(offeringId, lessonId)` (changed) | ids | `LessonDetail` without `lowKey`/`transcode`, with `stream: { status, heights } \| null` and `watermark: string \| null` (a learner's video only) | unchanged (`contentAccess`; learners see published lessons) | |
| `getContent` / `readLessonTree` (changed) | ids | `transcode` replaced by `stream` status | unchanged | The cached tree projects `stream.status` |
| `getPlayback(viewer \| null, lessonId)` | id | `{ workspaceId, as: 'learner' \| 'staff' \| 'preview', fileKey, ladder, heights }` or null | In the viewer's workspace, by their part in the course (`contentRole`, the rule behind `contentAccess`, which answers null instead of "not found"): anyone who teaches, runs, builds or oversees it → `staff`; `learn`, published, not hidden by the platform and their paid access not over → `learner`. Otherwise, signed in or not, `previewFor(lessonId)` (M21) → `preview`. Null too while `stream.status` is not `ready` | Asked for every list a player loads |
| `playlistOf(playback, name)` | the playback's workspace, file and ladder; `master` or `240p` … | `{ prefix, text }` or null | none; after `getPlayback` | One read by the unique index, of that list alone |
| `watermarkOf(viewer)` | the viewer | the text (§10.5) | the viewer's own account | The number is shown to its owner alone, so it does not wait for `phoneShared` |
| `startPlayback(workspaceId, userId, playbackId)` | ids, a UUID | `'ok' \| 'stopped'` | after `getPlayback`, for a learner | The limit is the workspace's `video` setting. Three trips to the server's own Redis: whether it was stopped and who plays; who was heard from; the change (`playbacksToStop`, §10.4). Whoever is stopped is logged (`video.stopped`) |
| `keepPlaying(playbackId)` | a UUID | `'ok' \| 'stopped'` | none: it touches no record, and the id cannot be guessed | One trip. One that fell silent for 90 s starts again as the newest. An id nobody knows answers `ok`: it was started over 12 hours ago and its links are over |

### 8.2 Tickets — `lib/auth/tokens.ts` (changed)

`sealVideoTicket(ticket, ttlSec)` and `openVideoTicket(sealed)`: iron-session `sealData`/`unsealData` with `SESSION_PASSWORD`, like the reset and mobile tokens (`02-ARCHITECTURE.md` §8.2); the seal carries its own end. Schema `VideoTicket` in `lib/schemas/video.ts`; `learner` is `{ uid, sv, pid }`, the account, its session version and the playback:

| Purpose | Made by | Lives | Carries |
|---|---|---|---|
| `video-start` | the app's stream route (§8.6) | 5 minutes | `workspaceId`, `lessonId`, `learner` |
| `video-media` | the master playlist | `segmentExpirySec(last segment's start)` (§10.3), at most 12 h | `workspaceId`, `lessonId`, the `ladder` the video was opened in, and `learner` for a learner. Staff send their session with every request, and a preview is nobody's |

### 8.3 Route handlers

**New `GET /api/video/[lessonId]/[playlist]`** (`app/api/video/[lessonId]/[playlist]/route.ts`). Callers: `hls.js`, a phone's own player, the student app's player. Not our UI's data fetch, so a route handler (`03-ENGINEERING.md` §3.11). Lists carry `Content-Type: application/vnd.apple.mpegurl` and `Cache-Control: private, no-store`; a refusal is a status alone. Caddy compresses them (an hour's list: 287 KB to 25 KB).

| `playlist` | Query (Zod) | Steps | Answers |
|---|---|---|---|
| `master.m3u8` | `p`: the web player's playback id, a UUID; `t`: the app's `video-start` ticket | 1. With `t`: it must open and name this lesson, and the viewer is its `session`'s, by the check every session passes, in its workspace. Without: `getViewer()`. 2. Limit `video-start`. 3. `getPlayback`. 4. A learner: the playback id is the ticket's or `p`, else 400; `startPlayback`. 5. Each quality becomes `<h>p.m3u8?k=<video-media ticket>` | 200; 400; 403 a bad ticket or a stopped device; 404 no such lesson, no access or not ready; 429 |
| `<h>p.m3u8` | `k`: the `video-media` ticket | 1. `k` must open and name this lesson. 2. The viewer: the ticket's `session`, else `getViewer()`. 3. Limit `video-playlist`. 4. `getPlayback` again: access is checked at every list. 5. A learner: the ticket must carry a playback (a preview's does not), and `keepPlaying` says whether it was stopped. 6. `playlistOf` in the ticket's ladder. 7. Every piece becomes a link of `presignMany`, for `segmentExpirySec(its start)`; the file that opens the quality (`EXT-X-MAP`) as long as the last piece, since it may be asked for again and holds no picture | 200; 403; 404; 429 |

**New `POST /api/video/playing?p=<playback id>`** (VID-11): `keepPlaying`, answering `{ playback: 'ok' \| 'stopped' }`, or 400. Every 30 s from a learner's player. No session, no database and no limit: one trip to the server's own Redis, and an id nobody can guess that says nothing to whoever has it.

**New `GET /api/video/[lessonId]/picture`** (T9): the frame of a free preview, for anyone, answered as a cover is (`302`, public for five minutes); `404` for any other lesson, whose frame is a file of its course.

**`POST /api/beacon` is unchanged:** it saves progress, now less often (T9).

**Changed `GET /api/files/[...key]`.** For `lesson-video` the match is `{ frameKey: key }` only (`route.ts:76-78`): originals and copies are never served, to anyone (VID-06). The app's `/files/url` calls this handler (`files/url/route.ts:23`), so it refuses them too.

### 8.4 Actions — `app/(app)/courses/[offeringId]/content/actions.ts` (changed)

| Action | Change |
|---|---|
| `createLesson` (video) | Sets `stream: { ladder: ladderNow(hd), status: 'pending' }` instead of `transcode`; queues `media/packageLesson` with no priority (new uploads first) |
| `replaceLessonFile` (video) | The same for the new file; queues `media/deletePackage` for the old file's packages (delay 12 h) instead of deleting `lowKey` |
| `deleteLesson` | Also queues `media/deletePackage` for the lesson's file (delay 12 h, the same job). The job keeps a package that another lesson still holds (M23's shared files) |

Their access checks, audit (`lesson.deleted`), `updateTag(cacheTags.content(offeringId))` and `refresh()` are unchanged. The settings action (M20's `saveSettings`) handles key `video` like any key: Zod by the key's schema, audit `settings.updated`, tag `settings:<workspaceId>:video`.

### 8.5 Worker jobs — `worker/jobs/media.ts`, `worker/jobs/compute.ts`

Payloads in `lib/schemas/jobs.ts`; `lib/queue.ts` stamps `workspaceId` and the worker runs each there. The media queue's defaults stay (5 tries, exponential from 30 s); one video at a time per process.

| Job | Payload | Id | Priority | Does |
|---|---|---|---|---|
| `media/packageLesson` (replaces `transcodeLesson`) | `{ fileKey, ladder }` | `pack-<file uuid>-<ladder>`: one job per file, however many lessons share it | none for a lesson just made, which BullMQ takes first; 10 from the sweep | Steps below |
| `media/deletePackage` | `{ fileKey }` | `unpack-<file uuid>-<ms>` | none; 12 h later, so playbacks in flight finish | Every package of the file whose ladder no lesson plays or waits for: its files (`packageKeys`), then its document |
| `compute/packageSweep` (scheduler, `20 * * * *`, Asia/Kolkata) | `{}` | one a workspace a run, as every sweep (`forEachWorkspace`) | none | Lessons that wait (`stream.status: 'pending'`) and, where 720p is on, ready ones of another ladder: `queuePackage` for each, behind new uploads. A job already known is left alone, so nothing is added twice and a failed remake is not tried for ever; one that ended while its lesson still waits makes way for a new one |
| `compute/expireTags` | `{ tags }` | none | none | `expireTags(tags)`. The marks of the site's cache are in the main server's own Redis, which the machine that makes videos cannot reach, so its worker asks this way |

A failed lesson is not taken again; the teacher replaces the file. A new ladder (VID-07) is a new name in `VIDEO_LADDERS` and its line in the sweep.

`packageLesson`, in order:

1. No video lesson holds `fileKey` (replaced or deleted meanwhile): nothing to do.
2. A package of this file and ladder is there (a worker stopped after step 7): go on at step 8.
3. Download the original to a temporary folder, on the disk (`TMPDIR`: a server's `/tmp` is in memory).
4. The thumbnail and the picture's size in one run (`FRAME_ARGS`, `parseProbe`); no picture → throw. An HDR film's is taken a second time, in ordinary colours (M22b). The thumbnail is uploaded and shown at once.
5. `rungsFor(width, height, ladder)` and `packageArgs(…)` (§10.1); one ffmpeg run, at the lowest priority.
6. Upload every file the lists name (`packageKeys`), eight at a time; one that is missing throws. What fails here or in step 7 leaves no piece behind (M22b): the next try makes them all again.
7. Save the `videoPackages` document with the lists and the size.
8. Every lesson that holds the file becomes `ready` with its heights, and its pages are told (`expireTags`). If none holds it any more, what was made is deleted, files first.
9. The file has a package of another ladder: `deletePackage` in 12 h, and nothing more, as step 10 was done the first time.
10. A draft's uploader is told it is ready. The original is left as it is (VID-08, D36).

After the last failed try, lessons that still wait become `failed`; one that plays by another ladder keeps playing.

**Where it runs** (§12.4): the live-class server, whose worker serves `media` alone (`WORKER_QUEUES`); the main server's serves the others. Only a worker that serves a queue registers its schedulers, since another may lack the settings that say which there are.

### 8.6 The student app — `app/api/mobile/v1/**`

| Route | Change |
|---|---|
| `GET …/content/[lessonId]` | For a video: `file: null`, `lowKey` removed, new `stream: { status: 'pending' \| 'ready' \| 'failed', heights: number[] } \| null`. Documents keep `file` |
| **New** `GET …/content/[lessonId]/stream` | `studentRoute`, asked at each Play. `getLesson` decides who may; 404 unless the video is ready. Answers `{ url, playbackId, watermark, heights, devicesAtOnce }`: `url` is `APP_URL` + `/api/video/<lessonId>/master.m3u8?t=<video-start ticket>`, good for 5 minutes. The device is counted when it is opened; a playback another device replaced gets 403 at its next list |
| `POST /api/video/playing?p=<playbackId>` | The app calls it every 30 s while the video plays (§8.3); on `stopped` it stops and says so |
| `POST /beacon` | Unchanged: progress |
| `GET /files/url` | Refuses video originals through `/api/files` (§8.3) |

How the app plays HLS is the app's work; the options are in Q4. Until the app ships it, an old app version shows a video lesson without a file.

### 8.7 A live, sliding playlist (M23b's broadcasts)

M22's routes serve **recorded** video: a media playlist is fetched once per rung per start (`EXT-X-PLAYLIST-TYPE:VOD`, `EXT-X-ENDLIST`), so the web process signs about three playlists per learner-hour (§12.3). A live playlist is the opposite: M23b's broadcast keeps a 5-segment window refreshed every 2 seconds (M23b §2). Sent through `/api/video/…`, that would be one web request per viewer every 2 s, about **5,000 requests a second at 10,000 viewers** (M23 §19 Q9). That is too many, and nothing in M22's design needs it. So a live source does not use these routes. M22 provides the parts M23 reuses:

| Part | From M22 | How a live source uses it |
|---|---|---|
| Access, once per viewer | `getPlayback`'s rule (record access in the viewer's workspace) | M23b's `getBroadcastPlayback` checks `learn` and the class state before it hands out links |
| Links that expire | `presignMany(items)` (§9.1), each with its own `expiresIn` | One presigned link to `live.m3u8`, valid for the class's remaining length plus 30 minutes (R2 allows 1 s to 7 days), and batches of links to the next 300 segment names (10 minutes at 2 s), each valid until a little after its segment would be shown |
| The device limit | `registerPlayback` / `touchPlayback` and the beacon's `{ playback }` answer | The same calls, with the broadcast's own playback id |
| The watermark | `watermarkText`, `watermarkSpot`, the player's overlay | Unchanged |
| The player | `VideoPlayer` with `hls.js` | M23b's `BroadcastView` gives `hls.js` a loader that swaps each relative segment name for its presigned link and asks for the next batch before the current one runs out |

At 10,000 viewers that is about 10,000 ÷ 600 s ≈ **17 web requests a second** for link batches instead of 5,000, plus R2 reads of the live playlist every 2 s (cost in §12.3). The loader options of `hls.js` (`loader`, `pLoader`, `fLoader` in its API) are **not verified here**: M23b's first player task reads them in `node_modules/hls.js/dist/hls.d.ts`, which T9 installs. A leaked live-playlist link plays only the class's current window; the segment links expire within minutes of their place in the class. Joint question: Q12.

## 9. Integrations

### 9.1 Object storage — `lib/integrations/storage.ts` (changed)

| Function | Interface | Vendor calls | How it was checked |
|---|---|---|---|
| `presignMany(items)` | `(items: { key: string; expiresIn: number }[]) => Promise<string[]>` | One `getSignedUrl` for a file that need not exist. Every other link repeats that signature (AWS Signature Version 4: the same key of the day, the same query) with its own path and `X-Amz-Expires` | `storage.test.ts` holds each link equal to the library's own for the same moment, with the bucket in the path and in the name. The library signing all 600 was two thirds of what a start cost, and the load test failed on it (T11) |
| `presignDownload`, `downloadToFile`, `uploadFromFile`, `deleteObjects` | unchanged | | |

Errors become `AppError('INTEGRATION', 'Object storage is unavailable. Try again in a minute.')` as today (`storage.ts:27-30`).

### 9.2 How playlists and segments expire (VID-03): the options

Counted per learner-hour at 6-second segments with audio in each segment: 600 segment requests.

| Option | How | Cost per learner-hour | Other cost | Verdict |
|---|---|---|---|---|
| **(a) The app signs every segment** | Our route builds the media playlist from MongoDB and presigns each URI against R2's S3 endpoint | R2 Class B: 600 × $0.36/M = **$0.000216**. Web CPU: about 1 ms to sign a one-hour rung (10 ms before T11), about 3 loads an hour | A one-hour media playlist is about 330 KB of text (600 × ~550 characters) before compression, under 0.3 % of an hour at 240p (0.11 GB) | **Chosen**, and again on 28 Dec 2026: R2's S3 address answered the owner's Airtel line from Kolkata in 7 ms. No new vendor or deployable, nothing on the CDN |
| (b) Token checked at the edge | A Cloudflare Worker bound to the bucket checks an HMAC token per path prefix, so one token covers a rung | Workers: 600 × $0.30/M = $0.00018 beyond the 10 M included, **plus** R2 reads ($0.000216, the Workers page does not say whether binding reads are billed as R2 operations; R2's page bills operations) | $5 a month minimum; "requests served from the Worker's cache are billed at the same per-request rate" (Workers pricing, fetched); `wrangler` is in the stack since M20c | No: same reads, more parts, and from an Airtel line through Marseille (164 ms) |
| (c) WAF HMAC on an R2 custom domain | A public custom domain on the bucket; a firewall rule `is_timed_hmac_valid_v0` checks a token per path or fixed-length prefix | Cache hits cost no R2 read; HMAC 1 µs a URL (measured) | Needs the Pro plan or above ("requires a Cloudflare Pro, Business, or Enterprise plan", fetched; the plan's price was not fetched). Presigned URLs "cannot be used with custom domains" (R2 docs). Video through the CDN: the CDN terms (updated 14 Dec 2026) allow it with paid services "e.g., the Developer Platform, Images, and Stream", and R2 is listed under the Developer Platform terms, but Cloudflare's video-delivery page names only Stream and Stream Delivery and warns of redirects. Not settled | Later, if reads dominate the bill (Q9), and once our domain is reached from India as R2's address is |
| (d) Long-lived links or unguessable public paths | Presign for days; or a public bucket with random prefixes | $0.000216 | — | No: the links do not expire (VID-03) |
| (e) Segments through Next.js | The route streams each segment | — | Every byte through the web process | No: AGENTS.md law 5 |
| (f) One file per rung with byte ranges (`-hls_flags single_file`) | 4 objects instead of 2,400 | — | One presigned URL fetches a whole playable rendition | No: a downloadable file (VID-06) |

**Is a playlist "file bytes"?** No. Law 5 keeps the bytes of stored files (here, the video itself) out of the web process. A playlist is a short text answer composed for one request from a database row, like a page: it lists where the pieces are and is signed for that viewer. Every byte of video still goes from R2 straight to the player. It also cannot be a stored file, because its links are made per viewer and per minute. It is never cached on a server or a CDN (`Cache-Control: private, no-store`), as `02-ARCHITECTURE.md` §6.2 requires for anything personal.

### 9.3 `hls.js` in the player

Not a vendor API (it runs in the browser and calls our routes and R2), so it lives in `components/video-player.tsx`, imported as `await import('hls.js/light')` on the first Play. Package facts, fetched 16 Dec 2026: version 1.7.5, Apache-2.0; `exports` has `"./light"` → `./dist/hls.light.mjs`; `hls.light.min.mjs` is 374,807 bytes. The light build leaves out alternate audio, subtitles, CMCD, EME (DRM), variable substitution, interstitials, I-frame trick play and advanced TS codecs, none of which M22 uses.

**API to use**, from `docs/API.md` and `README.md` of the project's repository (fetched 16 Dec 2026). **T9's first step re-reads each name in `node_modules/hls.js/dist/hls.d.ts` after install:** `Hls.isSupported()`; `new Hls({ startLevel, capLevelToPlayerSize, maxBufferLength })` (defaults: `startLevel` undefined, `capLevelToPlayerSize` false, `maxBufferLength` 30 s, `abrEwmaDefaultEstimate` 500,000, `preferManagedMediaSource` false, meaning "ManagedMediaSource will only be used as a fallback when MediaSource is undefined"); `hls.loadSource(url)`; `hls.attachMedia(video)`; `hls.startLoad(startPosition)`; `hls.levels`; `hls.currentLevel` (−1 is Auto); `hls.nextLevel`; `hls.autoLevelCapping` (default −1, none); `hls.destroy()`; events `Hls.Events.MANIFEST_PARSED`, `LEVEL_SWITCHED`, `ERROR` with `{ type, details, fatal, response: { code } }`; details `MANIFEST_LOAD_ERROR` (fatal), `LEVEL_LOAD_ERROR` (fatal), `FRAG_LOAD_ERROR`. Support: "Safari for iOS 17.1+ since HLS version 1.5.0 using Managed Media Source", "Chrome for Android 5+", "Safari for iPadOS 13+".

**Native HLS** (caniuse, fetched 16 Dec 2026): Safari 6+, iOS Safari 3.2+, Samsung Internet 4+, Chrome desktop only from 142, Edge desktop not at all (79–159), Firefox desktop not at all. That is why the package is needed. A one-article report of the Chrome 142 rollout was not confirmed by Google's notes.

**Found in the installed 1.7.5 (T9).** Every name above is as written. Also:
- `hls.js/light` ships no types; `hls-light.d.ts` at the root gives it the package's own. This build starts no worker.
- `maxBufferLength` is only the least it reads ahead: on a light quality it goes on for ten minutes (`maxMaxBufferLength`, 600). Set to 60 s, or a learner who leaves after a minute has paid for ten.
- A request with no answer at all counts as final at once. Ours are tried again (`shouldRetry`), 3 times before the first picture and 20 times while something shows, so a gap in the connection is a wait and not a notice.
- A refused piece (403, a link that ended) is asked for again with growing pauses for about 30 s before it is `fatal`. The player asks for new links at the first refusal instead, once a minute at most.
- With `navigator.onLine` false it waits for the connection by itself.

**Which path:** `Hls.isSupported()` → `hls.js`. Else `video.canPlayType('application/vnd.apple.mpegurl')` → native, with "Auto" only (an iPhone below iOS 17.1). Else the "cannot play" state (§7.1).

**Page facts used** (MDN compatibility data, fetched): `disablePictureInPicture` from Chrome 69, Chrome Android 105, Safari 13.1 (iOS follows), Firefox only partly from 122, where a user setting can ignore it; element full screen on iOS is "Only available on iPad, not on iPhone".

### 9.4 ffmpeg (`ffmpeg-static` 5.3.0)

Every flag in §10.1 was run on the bundled ffmpeg 6.0 (macOS) on 16 Dec 2026 (§2.3), and `ffmpeg -h muxer=hls` lists `-hls_segment_type fmp4`, `-var_stream_map`, `-master_pl_name`, `-hls_playlist_type vod` and the `independent_segments` flag. The Linux binary of release `b6.1.1` may differ: **T4's first step runs the same command on the worker's Linux image and compares the tree and playlists** (the init file names differ between one and several rungs already on 6.0).

## 10. Rules and calculations

Pure functions in `lib/domain/video.ts`, each with an `it.each` table in `lib/domain/video.test.ts`. No clock or chance inside: callers pass `now` and the playback id.

### 10.1 The ladder and ffmpeg's arguments (VID-01)

Constants: the rungs of `v1` are 240, 360 and 480, those of `v1hd` 720 too (`ladderNow(hd)` says which a workspace makes now); `SEGMENT_SEC = 6`; audio AAC-LC 64 kbps mono (as `media.ts:19` today); video caps from the note's totals less the audio: `VIDEO_KBPS = { 240: 186, 360: 386, 480: 606, 720: 1336 }` (250 − 64, 450 − 64, 670 − 64, 1,400 − 64); buffer = 2 × cap (as today's 700k/1400k).

`rungsFor(width, height, ladder)`: the short side `S = 2 × floor(min(width, height) / 2)` (H.264 4:2:0 needs even sizes); rungs = the ladder's `.map(r => min(r, S))` without repeats. This is VID-01's "(or the source's height if lower)" read literally, on the short side so that a portrait phone video gets the same ladder.

| width × height | Rungs | With 720p on |
|---|---|---|
| 1920 × 1080 | 240, 360, 480 | 240, 360, 480, 720 |
| 1280 × 720 | 240, 360, 480 | 240, 360, 480, 720 |
| 1080 × 1920 (portrait) | 240, 360, 480 | 240, 360, 480, 720 (scaled by width: 240×426 … 720×1280, measured) |
| 960 × 540 | 240, 360, 480 | 240, 360, 480, 540 |
| 854 × 480 | 240, 360, 480 | the same |
| 720 × 405 | 240, 360, 404 | the same |
| 640 × 360 | 240, 360 | the same |
| 481 × 271 | 240, 270 | the same |
| 426 × 240 | 240 | the same |
| 320 × 180 (the e2e fixture) | 180 | the same |

`rungKbps(h)` = `VIDEO_KBPS` of the largest ladder rung ≤ `h`, or of 240 when `h` < 240: 720 → 1336; 540 → 606; 404 → 386; 270 → 186; 180 → 186.

`packageArgs({ input, dir, rungs, portrait, audio, hdr })` returns the argument list. Vector for 1920 × 1080 with audio and 720p (the command measured in §2.3); without 720p the fourth rung is absent:

```
-loglevel error -y -i <input>
-filter_complex [0:v]fps=fps='min(source_fps,30)',scale=-2:720,split=2[v3][n2];[n2]scale=-2:480,split=2[v2][n1];[n1]scale=-2:360,split=2[v1][n0];[n0]scale=-2:240[v0]
-map [v0] -map 0:a:0 -map [v1] -map 0:a:0 -map [v2] -map 0:a:0 -map [v3] -map 0:a:0
-c:v libx264 -preset veryfast -profile:v main -pix_fmt yuv420p -crf 28 -sc_threshold 0 -force_key_frames expr:gte(t,n_forced*6)
-maxrate:v:0 186k -bufsize:v:0 372k -maxrate:v:1 386k -bufsize:v:1 772k -maxrate:v:2 606k -bufsize:v:2 1212k -maxrate:v:3 1336k -bufsize:v:3 2672k
-c:a aac -b:a 64k -ac 1
-f hls -hls_time 6 -hls_playlist_type vod -hls_segment_type fmp4 -hls_flags independent_segments
-hls_fmp4_init_filename init.mp4 -hls_segment_filename <dir>/%v-%d.m4s -master_pl_name master.m3u8
-var_stream_map v:0,a:0,name:240p v:1,a:1,name:360p v:2,a:2,name:480p v:3,a:3,name:720p <dir>/%v.m3u8
```

Other vectors: portrait → `scale=240:-2` … (width first); no audio → no `-map 0:a:0`, no `-c:a …`, and `v:0,name:240p …`; one rung (180) → no split: `[0:v]fps=…,scale=-2:180[v0]`. Each rung is shrunk from the one above it: 15 % less work than each from the original (measured on the server, 28 Dec 2026).

**A film in HDR (M22b).** `PLAIN_COLOURS` follows the largest rung's scale, so every rung has it:

```
zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:param=0.7:peak=5:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p
```

Measured on 29 Dec 2026 with patches of known light, the same for Apple's kind (HLG) and Samsung's (PQ), and byte for byte the same on the laptop's ffmpeg 6.0 and the server's 7.0.2:

| Light, candelas | 50 | 100 | 150 | 203 (white paper) | 300 | 400 | 600 | 1,000 |
|---|---|---|---|---|---|---|---|---|
| Brightness, of 255 | 142 | 190 | 225 | 239 | 247 | 250 | 253 | 255 |

Up to 150 that is what an ordinary video has for the same light; what is brighter presses together above it. Of the curves tried, `clip` made one white of everything above 203, `hable` darkened the whole picture, and `mobius` with 0.8 or 0.9 left the lights fewer steps. 12 seconds of 1080p took 7.3 CPU-seconds instead of 4.4 for three qualities, and 11.8 instead of 5.6 with 720p on top; with the colours before the scale, 16.2.

Why each choice:

- **fMP4 segments, not MPEG-TS.** `hls.js` appends fMP4 to Media Source as it is, without rewrapping TS in the browser, which matters on cheap phones (inference). Safari plays fMP4 HLS (`EXT-X-VERSION:7`); T9 checks it on a real iPhone.
- **6-second segments**, as the research's cost model assumes. Shorter segments mean more requests and R2 reads; longer ones mean slower quality changes.
- **One keyframe per segment** (`-force_key_frames` by time, `-sc_threshold 0`): the same boundaries in every rung, so a quality change lands cleanly. A keyframe costs a lot at 186 kbps; one per segment, not one every 2 s, keeps the low rungs sharp (inference).
- **At most 30 fps**: a 60 fps screen recording would spend the low rungs' bits on frames; slower sources keep their rate (measured).
- **One pass**: the original (up to 10 GB since M22b) is decoded once for all rungs; measured 0.49 CPU-seconds per second of video.
- **Audio in every segment**: one request per piece (600 an hour). Separate audio would double the requests and R2 reads.

### 10.2 Quality and data (VID-02)

`dataGbPerHour(totalKbps)` = `totalKbps × 3600 / 8 / 1,000,000`, shown to one decimal ("about 0.1 GB an hour"). The research's formula is `kbps × 0.00045`. Totals are the caps plus audio, so these are upper bounds:

| Rung | Total kbps | GB an hour | Shown | ₹ an hour at ₹6.95/GB (note §1; unverified) |
|---|---|---|---|---|
| 240p | 250 | 0.1125 | about 0.1 GB | 0.8 |
| 360p | 450 | 0.2025 | about 0.2 GB | 1.4 |
| 480p | 670 | 0.3015 | about 0.3 GB | 2.1 |
| 720p | 1,400 | 0.63 | about 0.6 GB | 4.4 |
| 540p (rate of 480) | 670 | 0.3015 | about 0.3 GB | 2.1 |

Player rules (in the component; the numbers are constants beside it):

- **Phone** = `(max-width: 767px)`, the player's existing test (`video-player.tsx:40`). A phone starts at the lowest rung (`startLevel: 0`). In Auto it stops at 480p (`autoLevelCapping` = the index of the highest rung ≤ 480), as the research report suggests ("360p or 480p by default on mobile"). A learner who picks 720p gets it. Q2 asks the owner to confirm.
- **Other screens** start in Auto (`startLevel` left to `hls.js`'s estimate) with `capLevelToPlayerSize: true`, so a small player never fetches 720p.
- **The learner's choice** is kept in `localStorage` under `lms-video-quality` as `auto` or `<h>p`. The old values `hd` and `low` read as `auto`. A remembered rung the video lacks reads as the nearest lower rung.
- **Native fallback:** Auto only.

### 10.3 Expiry (VID-03)

`segmentExpirySec(startSec)` = `min(43,200, 600 + ceil(startSec × 4 / 3))`. Ten minutes for the first piece; each later piece lives until it would be reached at 0.75× speed (the slowest the player offers), plus those ten minutes; never more than 12 hours (the session's life). A learner who pauses longer than that, or whose links run out, gets one automatic reload at the same place (today's recovery, `video-player.tsx:300-315`, re-pointed at the master playlist).

| Start of the piece (s) | Expires after (s) |
|---|---|
| 0 | 600 |
| 6 | 608 |
| 594 | 600 + 792 = 1,392 |
| 3,594 | 600 + 4,792 = 5,392 |
| 36,000 | 600 + 48,000 = 48,600 → 43,200 |

The media ticket lives `segmentExpirySec` of the rung's last piece. The start of each piece is the sum of the `EXTINF` values before it.

`playlistEntries(text)` lists every address a playlist names with where it starts and ends in the video (the `EXT-X-MAP` file at 0): the pieces to upload, to sign and to delete, and the video's length, all come from it. `rewritePlaylist(text, map)` keeps every line, but a line that is not empty and does not start with `#` becomes `map(line)`, and `#EXT-X-MAP:URI="x"` becomes `#EXT-X-MAP:URI="map(x)"`. Line ends `\r\n` and `\n` both work; output uses `\n`.

| In | `map` | Out |
|---|---|---|
| `240p.m3u8` (master) | `u => u + '?k=T'` | `240p.m3u8?k=T` |
| `#EXT-X-MAP:URI="init_1.mp4"` | `u => 'S/' + u` | `#EXT-X-MAP:URI="S/init_1.mp4"` |
| `#EXTINF:6.000000,` | any | unchanged |
| `12.m4s` | `u => 'S/' + u` | `S/12.m4s` |
| `#EXT-X-ENDLIST` and empty lines | any | unchanged |

### 10.4 The device limit (VID-05)

`playbacksToStop(members, limit, current)`: `members` are `{ id, startedAt, alive }`; returns `{ remove, stop }`. `remove` = the ids not alive (never `current`). `stop` = the alive ids other than `current`, oldest `startedAt` first, beyond `limit − 1`, so `current` plus the newest others make `limit`.

| limit | members (id, started, alive) | current | remove | stop |
|---|---|---|---|---|
| 2 | A 1000 yes · B 2000 yes · C 3000 yes | C | — | A |
| 2 | A 1000 no · B 2000 yes · C 3000 yes | C | A | — |
| 1 | A 1000 yes · B 2000 yes · C 3000 yes | C | — | A, B |
| 2 | A 1000 yes | A | — | — |
| 3 | A 1000 yes · B 2000 no · C 3000 yes · D 4000 yes | D | B | — |

A playback is alive while `vp:hb:<id>` exists: 90 s, three missed beacons of 30 s. A paused player sends no beacon, so after 90 s it no longer takes a place. On its next beacon it starts again as the newest, which may stop another. That is "the oldest is stopped" with the most recent device always winning. Two starts at the same moment read the same set and compute the same answer. A brief race can leave one playback too many until the next beacon (at most 30 s); this is accepted.

Default 2, range 1–5. No research gives a number. 2 lets one learner watch on a phone and a laptop; 1 would stop a learner who opens a second tab; above 5 the limit no longer deters sharing (reasoning, Q1).

### 10.5 The watermark (VID-04)

`watermarkText({ name, phone, email, loginId })` = the trimmed name (at most 40 characters, then "…"), " · ", then the phone as stored, else the e-mail, else the ID the student signs in with (M19 LRN-07: a student may have neither).

| name | phone | email | Text |
|---|---|---|---|
| `Asha Rao` | `+919876543210` | `asha@example.com` | `Asha Rao · +919876543210` |
| `Asha Rao` | null | `asha@example.com` | `Asha Rao · asha@example.com` |
| `  Ravi  ` | null | `r@example.com` | `Ravi · r@example.com` |
| 45 × `x` | null | `x@example.com` | 40 × `x` + `… · x@example.com` |

With neither a phone nor an e-mail, the ID: `Ravi Kumar`, `S014` → `Ravi Kumar · S014`.

`watermarkSpot(seed, tick)`: nine places on a 3 × 3 grid, `x` ∈ {12 %, 50 %, 88 %}, `y` ∈ {14 %, 50 %, 86 %}; index = `(seed + 4 × tick) mod 9`, column = index mod 3, row = floor(index / 3). The stride 4 shares no factor with 9, so every place comes once in nine moves. `seed` = the first 8 hex digits of the playback id as a number. The player moves it every 10 s.

| seed | tick | index | x, y |
|---|---|---|---|
| 0 | 0 | 0 | 12 %, 14 % |
| 0 | 1 | 4 | 50 %, 50 % |
| 0 | 2 | 8 | 88 %, 86 % |
| 5 | 0 | 5 | 88 %, 50 % |
| 5 | 1 | 0 | 12 %, 14 % |

Display: an element inside the player's box, above the video and under the controls; the nine places are measured on the picture itself, not on the black beside an upright video or around a phone's full screen, where cropping would remove the text; `pointer-events-none`, `aria-hidden`, `select-none`; white at 78 % opacity with a thin dark outline so it reads on light slides and dark video; size `clamp(12px, 2.4cqw, 20px)` from the player's container. It changes place in one step, with a 150 ms fade only when the system allows motion (`04-UX.md` §4). It shows from the first Play on, over playing and paused video, not over the notices of §7.1.

### 10.6 Keys and the probe

`packagePrefix(fileKey, ladder)` = the key without its extension + `-hls-<ladder>/`: `w1/lesson-video/o1/u1/abc.mp4`, `v1` → `w1/lesson-video/o1/u1/abc-hls-v1/`. The prefix starts with the workspace id because the original's key does (M19).

`packageKeys(pkg)` = for each rung, `prefix +` every URI its text names (the `EXT-X-MAP` file and each segment), without repeats. For one rung `180p` whose text names `init.mp4`, `180p-0.m4s` → `[prefix + 'init.mp4', prefix + '180p-0.m4s']`. For a one-hour, four-rung video: 4 init files + 4 × 600 segments = 2,404 keys.

`parseProbe(stderr)` → `{ width, height, audio, hdr }` or null: `width` and `height` from the first `Parsed_showinfo` line's `s:<w>x<h>`; `audio` true when a line matches `Stream #0:<n>…: Audio:`; `hdr` (M22b) when the video's line names a BT.2020 matrix, BT.2020 or P3 primaries and HLG or PQ, as `yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67)`. Vectors (the outputs of §2.3): 1080p clip → `{ 1920, 1080, true, false }`; the rotated phone clip → `{ 1080, 1920, true, false }`; a silent 720p clip → `{ 1280, 720, false, false }`; no showinfo line → null.

## 11. Security, privacy and abuse

### 11.1 Scoping and access

- Every read runs inside one workspace's scope: the viewer's (pages, the master playlist, the beacon) or the ticket's (`withWorkspace(k.ws)` in the media playlist and the app's start). A lesson of another workspace is simply not found. Every new DAL function and both routes get a two-workspace leak test (§15.2).
- Record access is checked on **every** playlist, master and media, by `getPlayback`, not only when the page was drawn. A learner whose enrolment ends, or who is refunded (M21), gets no new links. Links already handed out stop by their own expiry (§10.3), at most 12 hours.
- Tickets are sealed by iron-session (encrypted and signed), bound to a purpose, a lesson and an expiry. A ticket for one lesson opens nothing else. With a `uid` the account, its session version and the membership are checked again: "sign out everywhere" ends playlists too.
- Redis keys carry the workspace id; playback ids are random UUIDs. A learner can stop only their own playbacks.
- No new secret. `SESSION_PASSWORD` seals tickets; rotating it ends every running playback, and the player recovers once by asking for a new master playlist (a signed-in web learner) or the app asks for a new stream.

### 11.2 Rate limits (add to `03-ENGINEERING.md` §5.3)

| Name | Subject | Limit | Guards |
|---|---|---|---|
| `video-start` | account; IP when signed out | 60 per 10 min | Master playlists and the app's stream route (a start, a recovery or a "Watch here" each count) |
| `video-playlist` | account; IP when signed out | 300 per 10 min | Media playlists (one per rung per start, more after a quality change) |
| `beacon` | account | 120 per 10 min (unchanged) | The heartbeat rides on it |

### 11.3 What the deterrents can and cannot do (for the owner, plainly)

| Attempt | What happens | Stopped? |
|---|---|---|
| Posting a playlist or piece link to a group | The playlist needs the learner's session or a ticket of at most the video's length plus 10 minutes; the opening pieces' links die after 10 minutes | Yes, after minutes |
| One account shared by several people | The (limit + 1)th device to press Play stops the one that started first, within 30 s | Deterred: they keep stopping each other |
| A screen recorder or a phone camera pointed at the screen | Records the picture with the moving name and phone number | **No**, but the leak names its source. DRM on desktop web cannot stop this either (`video-live-and-hosting-cost.md` §2) |
| A download extension or a command-line tool that reads the playlist while the links live | Saves the pieces and joins them into a clean file **without** the watermark | **No.** Only DRM could stop it (D15: later). It needs the learner's own session, so it is the learner pirating, and it is untraceable |
| Cropping or blurring the watermark | It visits all nine places of the picture in 90 seconds | Deterred: a crop loses large parts of the lesson |
| Deleting the watermark in the browser's developer tools before recording | Possible | **No**: anything in a web page can be changed by its user |
| Picture-in-picture or casting, to get a copy without the overlay | Turned off for watermarked playback (`disablePictureInPicture`, `disableRemotePlayback`); Firefox users can override picture-in-picture in their settings (MDN) | Mostly |
| Guessing another lesson's playlist | Sealed tickets; `getPlayback` on every playlist; 404 | Yes |
| Flooding starts to push others out | `video-start` limit; the set is pruned on every start | Yes |

Capture blocking needs native apps (Android `FLAG_SECURE` with hardware DRM, iOS FairPlay; research inference). That is Q4's option (A) plus DRM later.

### 11.4 Personal data

- The watermark shows the learner their own name and phone number (or e-mail). The text is in the live lesson page only (never cached, §7.1) and in the app's stream answer; never in a log, a URL or a ticket.
- A leaked recording carries the learner's phone number to whoever sees it. That is the deterrent D15 chose. The research lists "the watermark in the privacy notice" as a question for counsel before 13 May 2027 (`2026-12-product-and-architecture.md`, open questions); M22 adds it to Q5 and to the DPDP notice work of LCH-04 (M26).
- Tracing a leak is done by people. A workspace sees a learner's phone only when they shared it (D23), so the teacher finds the name among their students, and a phone number alone is matched by the superadmin on request. Devices are counted for each account and workspace, whichever way the student signed in; on a shared computer the playback ends with the session. No automatic matching is built.
- Playback sessions hold an account id, a random id and times, for at most 12 hours.

## 12. Performance and cost

### 12.1 Query budget per request

| Request | Database | Redis | Other |
|---|---|---|---|
| Master playlist | the viewer (as every request); `offeringAccess` (≤ 3 reads, memoized); lesson (1, `_id`); package (1, unique index); settings (cached) | learner: 1 pipeline of about 8 commands | none |
| Media playlist | account check (M19, live); `offeringAccess`; lesson; package | 1 `EXISTS` | presign N pieces: about 1 ms for 600 (§2.3) |
| Beacon with `playbackId` | as today (`beacon/route.ts:96-100`), plus settings (cached) | 1–3 commands | none |
| Sweep, per workspace | the setting; 1 read of at most 20 lessons on `{ workspaceId, kind, 'stream.status', 'stream.ladder' }` | queue writes | hourly |

Indexes: §5.1 and §5.2. Each is checked with `explain()` in T4 and T5.

### 12.2 Storage per hour of video

| Part | Arithmetic | Size an hour | A month at $0.015 (2026) | At $0.0185 (from 2027) |
|---|---|---|---|---|
| Three renditions at their caps (720p off) | (250 + 450 + 670) kbps = 1,370 kbps × 0.00045 | **0.6165 GB** (upper bound) | $0.0092 | $0.0114 |
| Four renditions at their caps | (250 + 450 + 670 + 1,400) kbps = 2,770 kbps × 0.00045 | **1.2465 GB** (upper bound) | $0.0187 | $0.0231 |
| The same, measured on synthetic 1080p | 11.1 MB in 61.5 s × 3,600 / 61.5 | about 0.65 GB | $0.0098 | $0.0120 |
| Original, in ordinary storage (D36) | as uploaded (≤ 10 GB a file since M22b) | e.g. 1 GB | $0.015 | $0.0185 |

The research's model stores "1.5 GB an hour (original plus renditions)" (`video-live-and-hosting-cost.md` §6). At its own bitrates the renditions alone reach 1.25 GB, so with any original the model's storage line is low; measured lecture content sits well below the caps. M26 recomputes the line from real packages (`videoPackages.bytes`, LCH-07).

Writing a package once: 4 init files + 2,400 pieces + 1 poster = 2,405 `PutObject` × $4.50 / 1,000,000 = **$0.0108 an hour of video**. The free 1 million Class A operations a month cover about 415 hours of new video a month. With three qualities it is 1,803, so about 555 hours. Cloudflare charges by the started million: the first operation past what is included costs the whole $4.50. The Infrequent Access class, where originals went until 29 Dec 2026, includes nothing and charges $9 a started million of writes, an automatic move there included (`LifecycleStorageTierTransition`), so the first original moved in a month cost $9. It pays only once the $0.0085 a GB it saves in a month passes that, at over 1,000 GB of originals, and is not used (D36).

### 12.3 Delivery per learner

- **R2 reads:** 600 an hour × $0.36 / 1,000,000 = **$0.000216 a learner-hour**. With the research's 6 hours a month: 3,600 reads, **$0.0013 a learner-month**. The note's 620 reads an hour counted about 20 playlist reads that here come from MongoDB. At a million learners: 3.6 billion reads × $0.36 / 1,000,000 = **$1,296 a month** (note: $1,339).
- **Egress:** none on R2.
- **Web CPU,** measured in T11 on the development Mac, the whole request each time (a server's core is slower): a start, its master and one media playlist of an hour, 6.3 ms; "still playing" 1.4 ms; a save of progress 4.6 ms. A learner-hour of one start, two more playlists, 120 beats and 30 saves is about 0.32 s, of which the beats and the saves are nine tenths; before M22 the 120 saves of an hour alone took 0.55 s. A million learners × 6 hours × 0.32 s = 1.9 million CPU-seconds a month, 0.7 of one core over the month's 2,592,000 seconds and about 7 cores at a peak of ten times the average.
- **Redis:** about 370 commands a learner-hour (one start, 120 beacons); a playing learner holds about 200 bytes.
- **A live broadcast (M23b, §8.7), for comparison:** every viewer reads the 5-segment playlist every 2 s and one 2-second segment every 2 s: 1,800 + 1,800 = 3,600 R2 reads an hour × $0.36 / 1,000,000 = $0.0013 a viewer-hour. Link batches add about 6 web requests a viewer-hour (one per 10 minutes); signing 300 links is about 0.6 ms (T11). The same window through M22's routes would be 1,800 web requests and 1,800 signed playlists a viewer-hour, which §8.7 avoids.
- **The learner's data** (§10.2): ₹0.8 an hour at 240p, ₹2.1 at 480p, ₹4.4 at 720p, plus about 1 MB of playlists an hour (three loads of 330 KB before compression), under 1 % of an hour at 240p.

### 12.4 The worker

Measured on 28 Dec 2026 on the live-class server, idle, at the lowest priority, with the main server's own ffmpeg (7.0.2). Both servers are Google's `e2-medium`: two processors that share one core, of which each is promised half.

| What | Result |
|---|---|
| 20 s of a filmed talk, 1080p, three rungs | 25 s, 47 CPU-seconds |
| 20 s of slides with a voice, 1080p, three rungs | 31 s, 56 CPU-seconds |
| The same with x264's `superfast` | no faster, and nearly twice the size |
| A page-sized piece of work, alone | 61 ms; the slowest 5 % 71 ms |
| The same beside packaging | 112 ms; 133 ms |
| The same beside packaging kept to one processor | 106 ms; 121 ms |

So an hour of 1080p video takes 1¼ to 1½ hours, on either server, and makes a page's own work on the same machine take 1.8 times as long while it does, whatever its priority. The plan's bar for the main server (an hour in under an hour) is not met. **The media queue is served by the live-class server** (`WORKER_QUEUES`, T4), which has nothing to do while no class runs; the job is the same wherever it runs. A machine made for it would be faster: Q13.

The size of what comes out: 5.3 MB for two minutes of a hard synthetic clip, 3.4 MB for a minute of the talk, so about 0.16 to 0.2 GB an hour in three rungs, a third of the caps.

### 12.5 Load test

`tests/load/video.js` (k6), on the load database (`scripts/seed-load.ts` gives every class one video of an hour): 3,000 students of many workspaces start videos, each start a master and one media playlist of 600 pieces, `RATE` lists a second for 10 minutes (300 by default), while 3,000 players say every 30 s that they still play. Passes with p95 under 800 ms for each kind of request, and errors under 0.5 %, at the target of `02-ARCHITECTURE.md` §15.2.

## 13. Migration and rollout

One release. On 28 Dec 2026 the live site held no video lesson, no saved progress and no phone of the student app, so nothing waits for old videos and nothing old has to keep playing. Before the deploy: `npm run db:indexes` runs with it (`03-ENGINEERING.md` §8.5) and makes `videoPackages` and the lesson indexes; Caddy is told to compress playlists (`infra/caddy.json`). The worker registers `packageSweep` when it starts. Live recordings, documents and links are untouched.

Going back is the previous build: a video uploaded meanwhile then has no player until it is uploaded again, which matters only once teachers have uploaded some.

## 14. Tasks

Every commit leaves `main` working: the worker and the pages move to `stream` together (T4), and the old file addresses close with the player that stops needing them (T9).

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T0 | The documents | `01-PRODUCT.md`, `02-ARCHITECTURE.md` §3, §6.5, §12, `00-START-HERE.md`, this file | They say what the approved plan says | `M22(docs): bring the video milestone in line with the approved plan` |
| T1 | The pure rules | `lib/domain/video.ts`, `lib/domain/video.test.ts` | Every vector of §10 passes in `npm run check` | `M22(domain): the ladder, playlists, expiry, device limit and watermark as pure functions` |
| T2 | Models and schemas | `lib/models/video-package.ts` (new), `lib/models/lesson.ts`, `lib/schemas/{video,jobs,settings,modules,content}.ts`; `02-ARCHITECTURE.md` §11, §12.2; `03-ENGINEERING.md` §4.5, §4.7 | `npm run check`; the collection and indexes are made in the test database | `M22(models): video packages, a lesson's stream state, the video settings key` |
| T3 | Storage | `lib/integrations/storage.ts` (`presignMany`; `archiveOriginal`, removed with D36) | Both proved on the local store and on real R2 with a throwaway object, then deleted (commands and answers in `PROGRESS.md`) | `M22(storage): presign many pieces at once, keep originals in the cheap class` |
| T4 | Packaging and the sweep | `worker/jobs/media.ts`, `worker/index.ts` and `lib/env.ts` (`WORKER_QUEUES`), `lib/queue.ts`, `app/(app)/courses/[offeringId]/content/**`, `tests/integration/media-worker.test.ts` | §15.2 worker and sweep cases pass; the Linux comparison and the timing are in `PROGRESS.md`; `explain()` of the sweep uses its index | `M22(worker): package each video as an HLS ladder` |
| T5 | Playback data | `lib/data/video.ts` (new), `lib/data/content.ts`, `lib/data/store-public.ts`, `lib/auth/tokens.ts`, `tests/integration/video.test.ts` | Access, limit and leak cases pass | `M22(playback): who may play, playback sessions and tickets` |
| T6 | Routes | `app/api/video/[lessonId]/[playlist]/route.ts`, `app/api/video/playing/route.ts` (new), `infra/caddy.json`, `tests/integration/video-routes.test.ts`; `03-ENGINEERING.md` §4.3, §4.4, §5.3, §5.4; `02-ARCHITECTURE.md` §5.3 | Route cases pass | `M22(routes): playlists by expiring links, and "still playing"` |
| T7 | The app's API | `app/api/mobile/v1/courses/[offeringId]/content/[lessonId]/route.ts`, `…/[lessonId]/stream/route.ts` (new), `tests/integration/mobile-video.test.ts` | App cases pass; the contract change is written for the app's team in `PROGRESS.md` | `M22(mobile): a stream address instead of video files` |
| T8 | Mock-ups | none in the repo | The owner approved the player, its menu, the watermark, the notices and the setting on a phone, a tablet and a laptop | — |
| T9 | The player | `package.json` (`hls.js` 1.7.5), `components/video-player.tsx`, the lesson page and content list, `app/(public)/school/[workspace]/c/[slug]/preview-player.tsx`, `app/api/files/[...key]/route.ts`, `app/api/previews/[lessonId]/route.ts` (removed); `03-ENGINEERING.md` §1.2, §1.4, §6.4, §6.7 | §7.1–§7.3 and §7.5 hold in the browser on the four targets of §17; no `.mp4` of a lesson can be asked for | `M22(player): adaptive quality, watermark and device notice` |
| T10 | The Video setting | `app/(app)/settings/page.tsx`, `forms.tsx` | §7.4 holds; saving audits `settings.updated` | `M22(settings): devices at once and 720p` |
| T11 | Browser and load tests | `tests/e2e/fixtures/lecture-720p.mp4` (new; `.mov` since M22b), `tests/e2e/video.spec.ts` (new), `tests/e2e/content.spec.ts`, `tests/load/video.js` (new) | The journeys pass; the k6 result is in `PROGRESS.md` | `M22(tests): video journeys and a playlist load test` |

**T1.** Only functions with a caller in T4–T9. `parseProbe` vectors use the exact `stderr` lines of §2.3, stored as strings in the test.

**T2.** `stream` is optional on the schema; the lesson indexes are declared in the model. `VideoTicket` uses `objectId` and `z.uuid()`. The jobs schemas are §8.5's. The settings key `video` follows `lessons`.

**T3.** First step: build `S3RequestPresigner` from the client's config and make one URL for the local store (path style) and one for R2 (virtual host); fetch both with `curl`. If either fails, fix the host and path rule before going on. Then `CopyObject` to `STANDARD_IA` on both. If the local store refuses the class, the class becomes an optional setting of the environment, so the adapter needs no special case for a vendor.

**T4.** The comparison of the Linux tool with §2.3 and the timing are done (§12.4). The job replaces `transcodeLesson` under the new name `packageLesson` (one queue, the same defaults) and runs ffmpeg at the lowest priority (`os.setPriority`), so pages come first on a machine they share. The sweep is a job of the compute queue, one per workspace like the others (`forEachWorkspace`); the videos it queues have priority 10, an upload's none, which BullMQ takes first. `WORKER_QUEUES` names the queues a worker serves, all of them when it is not set.

**T5.** `getPlayback` throws `notFound()` like every DAL read; the routes turn its digest into 404 as the mobile helpers do (`lib/mobile/route.ts`). It refuses an enrolment whose access ended and a lesson the platform hid. `getLesson` reads the phone only for `learn` access.

**T6.** The route parses `params` with Zod (`lessonId: objectId`, `playlist: /^(master|\d{3,4}p)\.m3u8$/`) and the query by the playlist's kind. `presignMany` is called once per media playlist. Statuses only (`03-ENGINEERING.md` §3.11). "Still playing" takes a playback id nobody can guess, touches only the server's own Redis and answers `{ playback: 'ok' | 'stopped' }`.

**T7.** The stream route is a `studentRoute`; its `FORBIDDEN` text "This video is playing on another device." is what the app shows. Old app versions keep working for everything but video.

**T9.** First step: `npm install --save-exact hls.js@1.7.5`; read `node_modules/hls.js/package.json` (`exports['./light']`) and `dist/hls.d.ts`, and confirm every name of §9.3 before writing code; record any difference in `PROGRESS.md` and follow the installed types. Then:
- load `hls.js/light` on the first Play only, so the lesson page's initial JavaScript does not grow;
- generate the playback id with `crypto.randomUUID()` at the first Play and keep it for recoveries; "Watch here" makes a new one;
- ask "still playing" every 30 s while the video plays; send progress with `fetch('/api/beacon', { method: 'POST', body, keepalive: true })` after the first 30 s, then every 2 minutes, on pause, on leaving and at the end, and keep what was not answered for the next one;
- replace the quality and speed grids with the menu of §7.1;
- draw the watermark (§10.5); the iPhone full-window mode; remove the mini-window button for watermarked playback;
- on a fatal `hls.js` error or a media `error` event: a 403 on the master means stopped (show §7.1's notice); anything else, recover once from the master at the same place, as today.

The lesson page passes `src`, `poster`, `title`, `watermark`, `heights` and `devicesAtOnce` (for the notice's wording) and, for learners, `lessonId`. The teacher's preview passes no `lessonId` and no `watermark`. `RecordingList` keeps calling the player with an MP4 `src`, so the player still plays a plain file when `src` does not end in `.m3u8`.

**T10.** One section and one modal on the settings page, as §7.4; the action is the settings action with key `video`.

**T11.** The 720p fixture is synthetic: `ffmpeg -f lavfi -i testsrc2=size=1280x720:rate=30 -f lavfi -i sine=frequency=440:sample_rate=48000 -t 13 -c:v libx264 -preset veryfast -crf 35 -pix_fmt yuv420p -c:a aac -b:a 64k -shortest lecture-720p.mp4`, kept under 1 MB; the command is written beside it in the spec. Since M22b it is a `.mov`, as an iPhone or a Mac records. The existing journey (`content.spec.ts`) keeps the 320×180 fixture and now plays its one 180p rung through HLS.

## 15. Tests

### 15.1 Unit (`lib/domain/video.test.ts`)

Every table of §10: `rungsFor` (10 cases, with and without 720p), `rungKbps` (5), `packageArgs` (landscape with audio as the full vector; portrait; no audio; one rung), `dataGbPerHour` (5), `segmentExpirySec` (5), `rewritePlaylist` (5, and `\r\n`), `playbacksToStop` (5), `watermarkText` (4), `watermarkSpot` (5), `packagePrefix` and `packageKeys` (2), `parseProbe` (4).

### 15.2 Integration (`tests/integration/`)

Storage is mocked as in `media-worker.test.ts:14-26`, with `presignMany` returning `signed:<key>?exp=<expiresIn>`.

| File | Cases |
|---|---|
| `media-worker.test.ts` (rewritten) | A generated 1280×720 13 s clip with audio → `videoPackages` with three rungs, four with 720p on, every key of `packageKeys` uploaded, the lesson `stream` ready with those heights, the frame made, the original left as it was; a silent clip → rungs without audio; a 320×180 clip → one rung 180; a corrupt input → `stream.status: 'failed'` after the last try, the original intact; a video replaced before the job ran → nothing kept, what it uploaded deleted; a retry after a crash between upload and flip → one package, ready; two lessons holding one file (as M23 copies) → one job, both lessons ready; `deletePackage` after deleting one of them keeps the package, after deleting both removes it and its objects |
| same | The sweep: two workspaces, lessons pending without a job and one ready → a job for each pending one at priority 10 with the deterministic ids, none for the ready one; running it again adds nothing; 720p turned on → the ready one is queued and stays ready until its new package is complete; with the worker paused, an upload's job added after three of the sweep's runs first |
| `video.test.ts` | `getPlayback`: learner of a published lesson → `learner` with the workspace's limit and watermark; unpublished → 404 for a learner, `staff` for a teacher, assistant and overseer; not enrolled → 404; a preview lesson (M21) → `preview`, without watermark or limit, signed in (from another workspace too) and signed out; a lesson not marked preview, signed out → 404; not ready → 404. `registerPlayback` with limit 2 and three ids → the oldest stopped, its `touchPlayback` answers `'stopped'`; a lapsed heartbeat → re-registered as the newest. **Two workspaces:** the same lesson id is not found from the other workspace; a learner of A's run gets 404 for B's lesson with the same title; Redis keys of A are not read for B |
| `video-routes.test.ts` | Master: learner 200 with every variant URI carrying `k`; no `p` → 400; stopped → 403; teacher without `p` → 200; stranger → 404; signed out on a preview → 200, on any other lesson → 404; M21's `/api/previews/<lessonId>` → 404 (removed). Media: valid `k` → every piece and the `EXT-X-MAP` signed with `segmentExpirySec` of its start; `k` for another lesson → 403; expired → 403; the learner unenrolled after the master → 404; stopped → 403; `k` from workspace A used on workspace B's lesson id → 404. "Still playing": a live id → `ok`, a stopped or unknown one → `stopped`, and no read of the database. `/api/files`: an original or `-480p.mp4` of a lesson the viewer may watch → 404; its frame → 302. Rate limits answer 429 with `Retry-After`. **Two workspaces** for each |
| `mobile-video.test.ts` | The lesson route: `file` null and `stream` present for a video, `file` kept for a PDF; the stream route: an absolute URL whose `t` opens a master for this lesson only; stopped → 403 `FORBIDDEN` with the message; `/files/url` with an original's key → 404. **Two workspaces** |

### 15.3 End to end (`tests/e2e/video.spec.ts`)

1. A teacher adds the 720p fixture; the row shows "Preparing…", then the Video section "Ready to stream in 4 qualities, up to 720p." (720p is turned on by step 7, which runs first; the last test puts both settings back)
2. A student plays it: the video element's `currentTime` advances; the watermark shows the student's name and e-mail (the seed has no phone) and has moved after 11 s; the gear's Quality lists Auto, 720p, 480p, 360p, 240p with their data hints; choosing 240p switches (`video.videoHeight === 240` within 15 s).
3. At 360×800 (phone): the player starts at 240p; the player and its bar are inside the viewport.
4. Full screen keeps the watermark inside the fullscreen element.
5. With "Devices at once" 1, a second browser context of the same student plays; within 35 s the first shows "Playing on another device" and its "Watch here" resumes it and stops the second.
6. The page's network log has no request for an `.mp4` but the pieces' own `init_<n>.mp4`, which holds no picture.
7. Settings: the Video section is read-only; "Edit" opens its window; 7 shows "Write a number from 1 to 5."; 1 saves and shows "1 device"; ticking 720p saves and shows "On".
8. `04-UX.md` §5 checks on the lesson page and the settings page at 1366×768 and 360×800 (no enabled field outside the modal; the modal does not scroll; Esc closes it and focus returns to "Edit").

### 15.4 Load

`tests/load/video.js`, §12.5, run before the deploy; the result goes in `PROGRESS.md`.

## 16. Acceptance criteria

| Id | Criterion | Checked by |
|---|---|---|
| AC-M22-01 | A 1920×1080 upload becomes three rungs (426×240, 640×360, 854×480) of fMP4 pieces of 6 s, and 1280×720 too when the workspace turned 720p on; a portrait one is scaled by its width; a 320×180 one becomes one rung | integration; `GET` the master as a teacher |
| AC-M22-02 | The master's `BANDWIDTH` values are 275,000, 495,000 and 737,000, and 1,540,000 with 720p, for a 1080p source with audio | integration |
| AC-M22-03 | On a phone (≤ 767 px) playback starts at the lowest rung, and Auto stays at or below 480p | e2e 3; checklist |
| AC-M22-04 | The gear's Quality lists Auto and each rung with its data per hour; a choice switches within 15 s and is remembered on the device | e2e 2 |
| AC-M22-05 | Every playlist answer is `private, no-store`; every piece URL is a presigned R2 GET whose `X-Amz-Expires` equals `segmentExpirySec` of its start | integration |
| AC-M22-06 | A piece URL fetched 11 minutes after its media playlist was made, for a piece starting at 0 s, answers 403 from storage | checklist (real R2) |
| AC-M22-07 | A media playlist URL with another lesson's id, an expired ticket, or from another workspace answers 403 or 404 | integration |
| AC-M22-08 | A learner whose enrolment ended gets 404 on the next media playlist | integration |
| AC-M22-09 | The watermark shows the learner's name and phone, or e-mail without a phone, moves every 10 s through nine places, and stays inside full screen on desktop, Android and iPhone | e2e 2, 4; checklist |
| AC-M22-10 | No picture-in-picture or mini-window control is offered on a watermarked lesson | e2e; checklist |
| AC-M22-11 | With "Devices at once" N, the (N + 1)th device to press Play stops the earliest within 35 s and that device shows "Playing on another device" with "Watch here" | integration; e2e 5 |
| AC-M22-12 | "Devices at once" and "720p" are read-only on the settings page and edited only in their modal; devices accept 1 to 5 and reject others beside the field; a change is in the activity log as `settings.updated` | e2e 7; integration |
| AC-M22-13 | `/api/files` and the app's `/files/url` answer 404 for every lesson video, to every role | integration |
| AC-M22-14 | A learner's and a teacher's lesson pages request no `.mp4` of a lesson | e2e 6 |
| AC-M22-15 | The app's lesson route gives `file: null` and `stream` for a video; its stream route gives a master URL that works without a cookie for 5 minutes | integration |
| AC-M22-16 | A video whose job was lost, or made before 720p was turned on, is queued by the next sweep with no teacher action, and a ready one plays meanwhile | integration |
| AC-M22-17 | A job of the sweep never starts while an upload's job is waiting | integration |
| AC-M22-18 | The original of a ready lesson is where it was uploaded, unchanged, in the store's ordinary class; nothing that speaks to the store names a storage class; no 480p copy is made (D36) | integration; unit; checklist |
| AC-M22-23 | Between two saves of progress a playing video makes no database read; progress is saved after 30 s, every 2 minutes, on pause, on leaving and at the end | integration; e2e |
| AC-M22-19 | Every new DAL function and both playlist routes have a two-workspace leak test that passes | `npm run test:integration` |
| AC-M22-20 | `tests/load/video.js` passes at 300 requests a second with p95 under 800 ms | k6 |
| AC-M22-21 | **UX:** on the lesson page at 1366×768 and 360×800 the whole player and its bar are on the first screen (UX-21); the gear menu uses radio menu items, no pill or button grid (UX-15, UX-16); touch targets in the player are at least 44×44 px (UX-30); the device notice and the settings modal each have one main button named by what it does (UX-25); the Video setting is read-only until "Edit" (UX-01, UX-02) | e2e 3, 7, 8; checklist |
| AC-M22-22 | `npm run check`, `npm run test:integration`, `npm run build`, `npm run check:bundle` pass | CI |

## 17. Validation checklist

A person signs each line in `PROGRESS.md`.

- [ ] Upload a real 20-minute lecture recorded on a phone (portrait or landscape) and one screen recording. Both show "Ready to stream…" within the time measured in T4.
- [ ] On a mid-range Android phone on mobile data (not Wi-Fi): Play starts within about 3 seconds at 240p; the watermark shows your name and phone; in Auto it never goes above 480p; the phone's data counter after 10 minutes at 240p is about 0.02 GB.
- [ ] On that phone at 360×800: the whole player is visible without scrolling; every control is easy to hit with a thumb; full screen sideways keeps the watermark.
- [ ] On an iPhone (iOS 17.1 or later) in Safari: plays through `hls.js`; quality menu works; "Full screen" fills the window and the watermark stays.
- [ ] On a laptop at 1366×768 in Chrome, Firefox and Safari: the player and its bar are visible when the page opens; Auto reaches 480p on a good connection, and 720p once it is turned on and the video was made again; no mini-window button.
- [ ] Open the network tab: no `.mp4` of the lesson is requested; pieces come from the R2 address. Copy a piece of the first minute; open it in a private window after 11 minutes: refused.
- [ ] Copy the master playlist address into a private window (signed out): it does not play.
- [ ] Set "Devices at once" to 1 (Settings → Video → Edit). Play on the laptop, then on the phone: the laptop shows "Playing on another device"; "Watch here" takes it back and the phone stops.
- [ ] As the teacher, the preview plays with the quality menu and without the watermark.
- [ ] Record the laptop screen while playing; the recording shows the name and phone number.
- [ ] In the R2 dashboard an uploaded video's original and its pieces are in Standard storage, and the video plays.
- [ ] UX rules on M22's screens (`04-UX.md`): Settings → Video shows "Devices at once: 2 devices" and "720p: Off" as text with **Edit** (UX-01, UX-02); the modal has a number box with "devices" beside it and a check box, each with a label and a hint, no pills (UX-15, UX-16, UX-17); a wrong value shows its message beside the field (UX-19); the only main button is "Save changes" (UX-25); Esc closes it and focus returns to **Edit** (UX-08). In the player, the gear menu lists Speed and Quality choices as rows with a check, never as pill buttons (UX-16), and "Playing on another device" offers the one button "Watch here" (UX-25).
- [ ] The words on every new notice and label read as plain English to someone who is not technical (UX-32).

## 18. Risks

| Risk | Mitigation |
|---|---|
| The course header pushes the player below the first screen at 768 px high (UX-21) | AC-M22-21 catches it; M20 reshapes the lesson pages (`04-UX.md` §6); if it still fails, the lesson page shows the compact course header M20 provides, recorded as an `@dev` question then |
| Safari's Managed Media Source behaves differently on real iPhones (a WebKit report from the iOS 17 betas needed `disableRemotePlayback`) | `disableRemotePlayback` is set for watermarked playback anyway; the iPhone line of §17 is on a device, not a simulator |
| The server's ffmpeg (7.0.2) writes other file names or attributes than the 6.0 measured here | Compared on 28 Dec 2026 (§12.4); the worker reads names from the playlists, so it does not depend on them |
| Many uploads at once wait for each other | One video at a time per worker process, at the lowest priority; more worker processes, or the job on another machine, by settings alone (`02-ARCHITECTURE.md` §11); the sweep yields to uploads |
| A future ladder change re-packages the whole catalogue (about 5,000 CPU-hours at 10,000 hours) | A new ladder's name makes it a background job for the sweep, with the old package playing meanwhile; plan worker capacity for it |
| Large media playlists (330 KB an hour) on slow phones | Built once per rung per start; compressed in transit where the server compresses; a 6-hour video is the limit case (≈ 2 MB) |
| The student app cannot play video until its own update | Q4; no phone used it on 28 Dec 2026 |
| Class recordings in paid courses stay downloadable MP4 | Stated in §3.2; Q3 proposes packaging them in M23b |
| Presigned links fail when a server's clock drifts | NTP on every server (operations); the 10-minute minimum life absorbs small drift |
| A sweep across workspaces conflicts with M19's rules | It reads only workspace ids, the case `02-ARCHITECTURE.md` §7.4 allows |
| Originals are the larger part of what is stored: about 1 GB an hour of a screen recording against 0.2 GB of pieces | Kept on the owner's word (D36): any video can be made again. Infrequent Access is looked at again past about 1,200 GB of originals, where the $0.0085 a GB it saves in a month passes its smallest charge, $9 for the writes and $0.90 for the reads of a month |
| Learners on a cheap plan hit their daily cap at 720p | Auto stops at 480p on phones; the menu shows data per hour |

## 19. Open questions

| # | Question | Tag | Recommended answer | Blocks |
|---|---|---|---|---|
| Q1 | The default and range of "Devices at once" | @owner | **Answered 28 Dec 2026 (D33):** 2, from 1 to 5 | — |
| Q2 | On phones, should Auto stop at 480p unless the learner picks 720p? | @owner | **Yes, by the approved plan (28 Dec 2026):** ₹2.1 against ₹4.4 an hour, and 720p itself is off until the workspace turns it on (D33) | — |
| Q3 | Package live-class recordings like uploads (HLS, expiring links, watermark) | @owner | Yes, in M23b with large live classes, reusing `packageLesson` by key (`videoPackages` is keyed by the file); meeting recordings stay MP4 for their members. Until then a paid course's recordings remain downloadable files | Nothing in M22 |
| Q4 | How the student app plays HLS | @owner, @dev | **(A)** The app's own player (ExoPlayer on Android, AVPlayer on iOS, both play HLS) with the stream route of §8.6, its own moving watermark and beacons with `playbackId`, and, on Android, `FLAG_SECURE` to block screen capture. (B) Keep MP4 for the app: breaks VID-06. (C) Show the web player in a WebView: works at once, loses native feel and capture blocking. Recommend (A) | Video in the app |
| Q5 | The watermark shows the full phone number. Mention it in the privacy notice? | @owner (with counsel) | Keep the full number (D15); M21's checkout already says "Shown faintly on the videos you watch, so they cannot be shared"; add the same line to the privacy notice in LCH-04 | Nothing in M22 |
| Q6 | M21: does `previewFor(lessonId)` return the workspace id with its verdict, so the master playlist can read the preview inside `withWorkspace`; and may M22 remove `/api/previews/[lessonId]` and swap the modal's `<video>` for `VideoPlayer`? | @dev (M21) | Yes to both: `previewFor` returns `{ workspaceId, offeringId } \| null`; both go in T9 | `getPlayback`'s preview branch (T5) |
| Q7 | Bucket CORS for every workspace's address (M19 T7b) and customers' own domains (M25): `hls.js` fetches pieces cross-origin; today only `APP_URL` (`scripts/s3-setup.ts:40`) | @dev | **Settled with M25, 1 Jan 2027:** `GET`, `PUT` and `HEAD` from any origin, as a workspace's own domain is any name and each request needs its signature anyway (`scripts/s3-setup.ts`, 03 §5.4); applied on the server with T5 of M25 | — |
| Q8 | A workspace-wide "default quality" setting | @owner | No: VID-02 gives the choice to the player and the learner; one setting less (`01-PRODUCT.md` §9 rule 7) | Nothing |
| Q9 | Serve pieces through a Cloudflare custom domain with HMAC tokens and edge caching (option (c), §9.2) | @dev | **Not now (28 Dec 2026):** from an Airtel line it is the longer way, 164 ms against 7. Again when R2 reads pass about $1,000 a month (about 770,000 learners at 6 hours), after Cloudflare confirms video from R2 through the CDN is allowed on the chosen plan | Nothing |
| Q10 | May a teacher download their own original? | @owner | No for now: they have the file they uploaded; it would put the original back behind `/api/files` | Nothing |
| Q11 | M19: the viewer's check when a ticket carries `uid`, `sv` and `ws` (outside a cookie) | @dev (M19) | One function shared by the cookie, the app's token and these tickets: account active, same session version, active membership in `ws` (`02-ARCHITECTURE.md` §8.3) | T5 |
| Q12 | **Joint with M23b (M23b §19 Q9):** how a live, sliding playlist expires without a web request per refresh | @dev (M22, M23b) | As §8.7: M22's routes stay for recorded video; a broadcast viewer gets, after one access check, a presigned link to `live.m3u8` (class length plus 30 minutes) and batches of 300 presigned segment links from M23b's `getBroadcastPlayback`, built with M22's `presignMany`; the device limit, beacon and watermark are M22's. About 17 web requests a second at 10,000 viewers instead of 5,000. M23 verifies the `hls.js` loader options after T9 installs the package | M23's broadcast player; nothing in M22 |
| Q13 | A machine of its own for making videos, once teachers upload more than a few hours a day or live classes run on the live server | @owner | Later: a machine with four real processors makes an hour of video in roughly 15 to 20 minutes (estimated, not measured) and can be switched on only when a video waits; its price is to be looked up then | Nothing now |
