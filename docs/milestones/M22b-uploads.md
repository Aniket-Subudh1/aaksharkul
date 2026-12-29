# M22b · Uploads that go on, and nothing stored for nothing

| | |
|---|---|
| Depends on | M22 (a video's pieces, `videoPackages`, the video worker), M23 (files shared by batches, `releaseFiles`), M26 P7 (what a workspace uploads in a day) |
| Requirements | VID-12, VID-13, VID-14 (01 §12.4) |
| Decisions | D37 (everything in R2, our own layer on it), D36 (originals stay while a lesson holds them), D25 (cheap by design) |
| Modules | none added. `courses` gates the uploads; clearing away runs whatever the modules (`core`) |
| Permissions | none added: whoever builds the course (`requireBuilder`) |
| Collections | new: `uploads` |
| Routes | new: `POST /api/uploads` |
| Packages | — |
| Env vars | — |
| Components | `components/send-video.ts` (new), `components/file-upload.tsx`, `components/lesson-uploads.tsx` |

## 1. Goal

The owner, 29 Dec 2026: "make a special storage on top of r2 with proper research so we can provide all best service with minimal cost", then "keep everything in r2 as of try to make it cheap later we will think of other as we know r2 is already cheap".

A teacher sends a lecture filmed on a phone, up to 10 GB, and a broken connection only pauses it. Every video file in the store has a record that says whose it is and whether a lesson uses it; what no lesson uses goes by itself. The platform's owner sees how much is stored and what it costs a month.

## 2. Grounding

### 2.1 What was wrong

| Found on 29 Dec 2026 | What it meant |
|---|---|
| A video could be 2 GB. A phone records full HD at [60 to 130 MB a minute](https://videoproc.com/iphone-video-processing/iphone-video-size-per-minute.htm), so 2 GB is 15 to 33 minutes | A lecture filmed on a phone could not be sent |
| `.mov`, which iPhones and Macs record, was refused, though our server makes every video anew | The same |
| A file went in one piece, so one that broke at 99% began again. At 5 Mbps, 2 GB is 53 minutes | The work of an evening lost |
| A video that was sent and never saved into a lesson stayed for ever, and so did the pieces of a package whose making failed | Paid for every month, and found by nobody |
| Nothing showed how much was stored or what it cost | The bill was the first news |

### 2.2 What the large services do, and what is taken

| They | We |
|---|---|
| Mux takes files in pieces that go on after a break ([UpChunk](https://github.com/muxinc/upchunk)) | The same (§4) |
| Mux keeps one master of each video and makes what is watched from it ([how it encodes](https://www.mux.com/encoding)) | So since M22 |
| Mux keeps a database of every stored object | A record of each video file (§5) |
| Mux's fault of January 2026: a half-written piece was closed as if whole and served, and deleting raced with copying ([its account](https://www.mux.com/blog/22-day-storage-bug)) | Rules 1 and 2 of §4 |
| Mux makes a version only when somebody watches it | Not taken: it needs a fleet of machines, and our three versions cost $0.004 a month for an hour of video |
| [Mux](https://www.mux.com/blog/introducing-our-coolest-pricing-lever-yet-automatic-cold-storage), [YouTube](https://research.google/pubs/warehouse-scale-video-acceleration-co-design-and-deployment-in-the-wild/) and [Facebook](https://blog.acolyer.org/2014/12/16/f4-facebooks-warm-blob-storage-system/) keep what is rarely watched more cheaply | R2's only cheaper class is charged by the started million of operations, $9 at least a month (D36). See §6, Later |

### 2.3 Proven on R2 first (T0, 29 Dec 2026)

With one throwaway file on the live bucket, deleted after:

| Asked | R2 answered |
|---|---|
| Start an upload; join it; drop one | 300 to 535 ms; 343 ms; 123 ms. Dropping twice is answered |
| May a browser on `https://aaksharkul.com` send a part to a signed link? | Yes, by the rule the bucket has already (M19b): nothing to change |
| A part by its link, at its size | Taken; two at a time also |
| A part one byte too short; a link signed for less than is sent | Refused (403). R2 then hangs up, so a browser may see a broken connection instead |
| The parts that have come | Their exact numbers and sizes |
| The same part again | Takes the place of the one before |
| After joining | No such upload: a second join says so. The file has its whole size, its type and ordinary storage |

Read in [R2's documentation](https://developers.cloudflare.com/r2/objects/upload-objects/): a part is 5 MiB to 5 GiB, all but the last of one size, 10,000 at most; what is not joined within seven days of its start is let go. A link must be signed by a client that puts in no checksum (`requestChecksumCalculation: 'WHEN_REQUIRED'`), as the library would sign that of an empty body.

## 3. Scope

### In

| Id | What |
|---|---|
| VID-12 | A lesson's video in parts, up to 10 GB, as MP4, MOV or WebM; it goes on after a break and after the page was closed; a lesson takes it only when it is whole |
| VID-13 | A record of every video file; what no lesson took goes by itself; a package whose making failed leaves no piece |
| VID-14 | What a workspace's videos take and cost, for the superadmin, and the total. The video part of LCH-07 (M26) |

### Out

| Out | Why |
|---|---|
| Another store, for originals or anything else | D37: everything stays in R2 for now |
| Lighter copies of heavy phone files | §6, Later. The exact file would be gone, and no real phone recording has been through the worker yet |
| A limit on what a workspace may keep | M26 Q7. The 50 GB a day stays |
| PDFs and pictures that were sent and never saved | Small; they go as before, in one piece, and stay |
| Class recordings | M23b |
| A video whose length the browser cannot read | Refused, as before: progress could not be measured |

## 4. How it works

**Four rules.**

1. A file counts only once R2 itself says that it has every part, each at its exact size. Nothing half sent is saved into a lesson, made into pieces or shown.
2. The sweep deletes a file only if its record says that no lesson took it **and** the lessons say so too. One mistake alone deletes nothing.
3. Answers, photos and every other file are outside the sweep.
4. No storage class is named in the code (`lib/integrations/storage.test.ts`).

**Sending (VID-12).** The browser asks `POST /api/uploads`, one step at a time; no byte of the file passes through our server.

| Step | What it does | It answers |
|---|---|---|
| `start` | Checks the type, the size and who builds the course. The same person's same file in the same course is one upload: it goes on with the parts the store has, or answers at once if the file is whole. Else a key, an upload and a record | The key, and the parts still to come |
| `links` | A link for each of up to 48 parts, for exactly its size, good for six hours | The links |
| `finish` | Asks the store which parts it has. All there: joins them and writes down that the file is whole. Safe to ask twice, also when the first answer was lost | The parts still missing; none when it is whole |
| `drop` | Lets go of one that is not whole, and of its record | — |

- Parts are 16 MiB: 10 GB is 597 of them, and at 5 Mbps one is 27 seconds.
- A file is known again by its **mark**: a SHA-256 of its size and its first, middle and last megabyte. Reading all of 10 GB would take longer than sending the first parts.
- What the store has is asked of the store each time and never kept by us, so the two cannot disagree.
- It is a route and not an action: a tab that was open before a deploy can no longer call an action, and an upload may run for hours; and each action makes the browser forget the pages it holds.
- Two tabs that begin the same file at the same moment meet at the record's unique index: the later one lets go of what it began and joins the first.
- The workspace's 50 GB a day counts a file once, when the store has begun it.

In the browser (`components/send-video.ts`):

- Three parts travel at once. After one that is lost no other begins: the store is asked what it has, and new links are asked for.
- While our own site cannot be reached, it says "No connection. It goes on by itself from 41.9%." and waits without a limit, trying again as soon as the device is online. While our site answers and still nothing arrives, eight rounds in a row, up to half a minute apart, end it with **Retry**, which goes on from the same place.
- A phone's screen stays on while a video is sent, where the browser can do that: a phone that goes to sleep sends nothing.
- What is on its way holds a browser lock with its key, which ends with its tab. By that lock another tab of the same browser knows that it has not stopped. Another device does not know: there it is named as stopped while it is still on its way.
- Lessons names each of the viewer's videos that stopped, the newest five: "Levers.mp4 is not here completely. Choose the file again and it goes on from where it stopped. What has arrived is kept until 5 Jan 2027.", with **Choose the file**, which adds it to the module that is open, and **Remove**. One stops when its tab, or the window it was chosen in, is closed.

**Saving.** `createLesson` and `replaceLessonFile` take a video only by its record, in the transaction that writes the lesson, and note when. Its type and size come from the record; what the browser says of them is not believed.

**Colours.** An iPhone (12 and later), and many Android phones when asked to, film for bright screens (HDR). In the pieces of M22, whose tags few players on cheap phones and browsers follow, such a film is pale: white paper is about 190 of 255, and red is brown. `makePackage` therefore makes ordinary colours of it, for the pieces and the frame (`PLAIN_COLOURS`, M22 §10.1). Other videos are not touched.

**Clearing away (VID-13).**

| What | When | How |
|---|---|---|
| A file that is not whole | A week after it began, when R2 lets go of the parts too, or when the person presses **Remove** | `compute/uploadSweep`, daily at 04:00, or `dropVideo`: the parts, then the record. If the store has the file after all, joined at a moment when our own note of that was lost, the record stays and says that it is whole |
| A whole one that no lesson took | Two days after it was whole | The sweep hands it to `compute/releaseFiles`, which asks the lessons ten minutes later |
| One whose last lesson was deleted or given another video | Ten minutes later, as since M23 | `releaseFiles`: the record first, and only if no lesson took the file meanwhile; then the file and its frame |
| The pieces of a package that could not be finished | At once | `makePackage` (`worker/jobs/media.ts`); the next try makes them all again |

These run whatever modules a workspace has: storage is paid for either way.

**What it takes and costs (VID-14).** The superadmin reads it in two places: the workspace window ("Videos: 48.6 GB, about $0.90 a month") and Platform → Health, for all workspaces ("48.6 GB in storage, about $0.71 a month. The first 10 GB are free."). It is the size of each whole file by its record and of each package (`videoBytes`, `lib/data/platform.ts`), and the price of ordinary storage (`lib/domain/cost.ts`). The 10 GB are free once for the whole account, so they are taken off the total alone. Not in it: a file still on its way, its parts, the frames (some 50 KB each), and a video sent before M22b, which has no record; on 28 Dec 2026 the live site held none (M22 §13).

## 5. Data model

`uploads` (tenant-owned), one record for each video file:

| Field | Type | What |
|---|---|---|
| `key` | String | The file in the store. Unique in the workspace |
| `offeringId`, `userId`, `mark` | ObjectId, ObjectId, String | Whose file, for which course, and which file. Unique together |
| `fileName`, `contentType`, `size` | String, String, Number | As first sent |
| `uploadId` | String or null | The store's own name for it while parts come; null once they are joined |
| `startedAt` | Date | When its parts began: R2 lets them go a week later |
| `wholeAt` | Date or null | When the store had all of it |
| `takenAt` | Date or null | When a lesson last took it |

Indexes: `{ workspaceId, key }` and `{ workspaceId, offeringId, userId, mark }`, both unique; `{ workspaceId, takenAt, startedAt }` for the sweep; `{ workspaceId, wholeAt, size }` for VID-14, as is `{ workspaceId, bytes }` of `videoPackages`. Both sums are read from those two alone: for 40,000 videos in 400 workspaces, 5 to 7 ms and not one document (measured on the laptop, 29 Dec 2026).

## 6. What it costs

R2's [prices](https://developers.cloudflare.com/r2/pricing/) from March 2027: 10 GB free, then $0.0185 a GB a month; a million writes and ten million reads free; nothing for traffic. Estimates, for 1.5 GB an hour of original, 0.2 GB of pieces and 6 watched hours a student a month:

| | Videos | Students | A month |
|---|---|---|---|
| Up to about 6 hours of video | | | $0 |
| One teacher | 50 hours | 100 | about $1.40 |
| Ten teachers | 500 hours | 2,000 | about $16 |
| Large | 5,000 hours | 50,000 | about $220 |

How teachers record decides most of it: the same 500 hours cost about $6 as screen recordings and $35 to $72 as full-HD phone videos.

**Later**, when VID-14's numbers say so:

| When | What | Effect |
|---|---|---|
| Originals pass about 270 GB ($5 a month), mostly from phones | A heavy phone file is replaced, once its video is ready, by a lighter copy that looks the same. The owner decides: the exact file is then gone | A phone hour costs $0.04 a month instead of $0.14 |
| More than 16,000 watched hours a month, when reads stop being free | Pieces of 12 seconds instead of 6 | Half the reads |
| The owner's AWS credits arrive | AWS is looked at for originals; students keep watching from Cloudflare | Its archive price in Mumbai is about a quarter of R2's |

## 7. Tasks

| # | Task | Files | Done when |
|---|---|---|---|
| T0 | Proven on R2 | — | §2.3 |
| T1 | The rules, the record and the store | `lib/schemas/uploads.ts`, `lib/domain/{uploads,cost}.ts`, `lib/models/{upload,person-fields}.ts`, `lib/integrations/storage.ts`, `scripts/sync-indexes.ts` | Vectors by hand; the links signed as R2 takes them |
| T2 | The server | `lib/data/uploads.ts`, `app/api/uploads/route.ts`, `app/(app)/actions.ts`, `app/(app)/courses/[offeringId]/content/actions.ts`, `lib/queue.ts`, `lib/schemas/{jobs,modules}.ts`, `worker/index.ts`, `worker/jobs/{compute,media}.ts` | AC-M22b-01 to 05 on the server |
| T3 | The browser, and a phone's colours | `components/{send-video.ts,file-upload.tsx,lesson-uploads.tsx}`, the Lessons page, `lib/domain/video.ts`, `worker/jobs/media.ts` | AC-M22b-01, 02, 06 and 08 |
| T4 | What it holds and costs | `lib/data/platform.ts`, `lib/models/{upload,video-package}.ts`, `lib/format.ts`, `/platform/workspaces`, `/platform/health` | AC-M22b-07 |

## 8. Tests

- Unit: parts, ranges and what is left, by hand-worked numbers (10,000,000,000 bytes are 597 parts, the last of 779,264); the month's cost; a part's link signs its size and no checksum; no storage class anywhere; which films are HDR, and where their colours are changed.
- Integration (`tests/integration/uploads.test.ts`): against a stand-in that keeps the rules of §2.3, as the suite's keys open no real store. Start, go on, a part of the wrong size, two tabs at once, an answer that was lost, drop; another person, another workspace, someone taken off the course; the day's limit; a lesson takes only what is whole; the sweep at its days, with a record that is wrong, and beside a lesson being saved at that moment. What a workspace's videos take, and all of them, without a file that is still on its way (`platform.test.ts`). In `media-worker.test.ts`: white paper filmed for bright screens is white in the pieces and in the frame.
- Browser, against a real store on the laptop (`tests/e2e/uploads.spec.ts`): the connection cut in the middle; the window closed in the middle, and the tab, and the same file chosen again; a second tab that does not take what the first one sends for stopped. A `.mov` that becomes a lesson and plays (`video.spec.ts`).

## 9. Acceptance criteria

| Id | Criterion |
|---|---|
| AC-M22b-01 | An upload whose connection breaks says so and goes on by itself; no part that arrived is sent twice |
| AC-M22b-02 | After the page was closed, the same file chosen again within a week sends only what is missing |
| AC-M22b-03 | No lesson can hold a video the store does not have in full |
| AC-M22b-04 | A file that no lesson took is gone within three days of being whole, and parts within eight days of their start; a file a lesson holds never goes, whatever its record says |
| AC-M22b-05 | Another person's upload, or another workspace's, is not found |
| AC-M22b-06 | MP4, MOV and WebM up to 10 GB are taken; anything else is refused with what to choose instead |
| AC-M22b-07 | The superadmin sees each workspace's videos in GB and dollars a month, and the total |
| AC-M22b-08 | A film in HDR plays, and has a picture, in the colours of any other video |

## 10. Validation checklist

A person walks these on the live site:

- [ ] From an iPhone: add a video lesson from the camera roll, longer than half an hour if there is one. Switch to aeroplane mode for a minute in the middle: it says that it waits for the internet, and goes on by itself.
- [ ] From an Android phone: the same, then close the tab in the middle, open Lessons again: the video is named as not all here. Choose it again: it goes on from where it stopped.
- [ ] Both videos play on a phone and on a laptop, upright, with sound and natural colours.
- [ ] As the platform's owner: Platform → Workspaces, open the workspace: its videos are there in GB and dollars; Platform → Health shows the total.

## 11. Risks

| Risk | Answer |
|---|---|
| R2 changes what it answers about parts | Every step asks it anew; a file it does not vouch for is never whole. The stand-in of the tests and §2.3 say what was relied on |
| A record that is wrong | Rule 2. A file without a record is never touched by the sweep |
| A workspace deleted within two days of a video that no lesson took | The file stays without a record. A workspace can be deleted only with no course, student or test in it, so this is rare, and small beside the bill |
| An iPhone may hand over a newly made copy each time a video is chosen from its photos (unverified). The same video would then be another file, and be sent from the start | The walk of §10 with a real iPhone shows it. A connection that breaks is not affected: the page keeps the file it was given |
| A film of an hour in 4K takes the machine that makes videos much longer than one in full HD (not measured) | One video at a time, at the lowest priority; the page says that it is being prepared |
| A 10 GB original on the machine that makes videos | It holds one at a time, in a folder that goes with the service; 21 GB were free on 29 Dec 2026 |

## 12. Open questions

None. Lighter copies and AWS (§6, Later) wait for the numbers and for the owner.
