# M18b · Every action fast

| | |
|---|---|
| Depends on | M18 (the page rules of 02 §6, `components/form-dialog.tsx`, `components/action-form.tsx`); M19b (the server as scripts, `infra/`); M20c (the edge service, `lib/integrations/edge.ts`) |
| Requirements | SPD-01 … SPD-07 (01 §12.1c) |
| Decisions | D32 (the app's pages go straight to the server), D1 (records live), D25 (cheap by design) |
| Modules | — |
| Permissions | — |
| Collections | — |
| Routes | — |
| Packages | — |
| Env vars | `REDIS_FAST_URL` (optional: a Redis beside the server for what a click needs; without it, `REDIS_URL`) |
| Components | `components/new-link.tsx` and `components/window-fields.tsx` (new), `components/form-dialog.tsx`, `components/toaster.tsx`, `components/new-assessment-dialog.tsx` |

## 1. Goal

The owner, 27 Dec 2026: "everything loads so slow … when i click on add test it takes so much time to open modal", then "speed up each and everything … each and every action on website". Every click is answered at once, a pop-up opens and closes without waiting for the server, and a save costs one trip and no pause.

## 2. Grounding

Measured on the live site on 27 Dec 2026 (the figures and how they were taken are in `PROGRESS.md`, "D32, the app's pages go straight to the server"):

| Cause | Size |
|---|---|
| The route: behind Cloudflare's free plan a click from the owner's Airtel line entered Cloudflare in France | 0.45 to 0.60 s a click, against 0.06 s straight to the server |
| A fixed wait after every save in a pop-up (`SUCCESS_MS`, `components/form-dialog.tsx`) | 1.6 s |
| **New** buttons that are links (`?new=…`): the whole page is rendered again before the pop-up shows, and again when it closes | one server trip each way |
| A call to the owner's Valkey from the server (rate limits, cache marks) | 16 ms each; the server's own Redis answers in under 1 ms |
| A room's counts, asked of the edge service by the builder, the hand-ins and the monitor of a test at the edge | 0.76 s, 3.7 s the first time; up to 15 s when it does not answer |

Found not to need work: an ordinary page makes no Redis call and costs 8 to 15 ms of server time; the menu's reads are made once a request though it is worked out twice (`cache()` on `learnsAnywhere` and `getViewerFacts`); a pop-up and a side panel already hide at once when closed.

## 3. Scope

### In

| Id | What |
|---|---|
| SPD-01 | The route (D32): done on 27 Dec 2026, `PROGRESS.md` |
| SPD-02 | A **New** button on the page that holds its pop-up opens it without asking the server: Tests, a course's Assessments and Records, Series, Projects |
| SPD-03 | No fixed wait after a save; the short message (UX-26) at the foot of the screen; a create loads one page |
| SPD-04 | Closing a pop-up without saving asks the server nothing |
| SPD-05 | What a click needs of Redis is on a Redis beside the server |
| SPD-06 | A teacher's page waits two seconds at most for a room's counts |
| SPD-07 | One script measures the common actions, before and after |

### Out

| Out | Why |
|---|---|
| Pop-ups a row opens (**Edit** in a row's menu, a session of the plan, a lesson's parts) | Each needs that row's own values, read live; they keep their one trip, which is 0.1 s on the straight route. Second pass |
| A side panel's opening | It shows a record (UX-14), read live |
| A spinner on every button that leads somewhere | The top bar shows after 0.15 s (`components/nav-progress.tsx`); a mark on each button changes their look, which is shown to the owner first. Second pass |
| Settings saves that render the whole page again; fewer session reads in a row | Measured first. Second pass |
| The room's counts without any wait (their own boundary, or kept some seconds) | Changes three pages' structure. Second pass, with the figure above |
| Pre-loading records | D1: never |

## 4. How it works

**A New pop-up (SPD-02, SPD-04).** The page renders its pop-up always, closed, where it rendered it only while `?new=…` was in the address. The button is a `NewLink`: a link with the same address, which on a plain click puts that address in the browser's history itself (`window.history.pushState`; Next's guide, "Native History API": the router's `useSearchParams` follows and no request is made). `FormDialog` opens when its parameter appears and closes when it goes. Closing without saving takes the parameter off the same way. Arriving by the address (a link on Home, a bookmark) opens it as before. After a save the page is read again as before, since the list has changed.

**The times a new assessment starts with** were worked out when the page was rendered; with the pop-up always there, they would be those of the moment the page was opened, and a quiz made from a page left open could close before it began. They are worked out in the browser when the pop-up opens (`WindowFields`, `components/window-fields.tsx`).

**After a save (SPD-03).** The pop-up closes as the page behind it shows what the action changed. That page comes in the action's own answer, so nothing is waited for; closing an instant sooner is slower, not faster, because Next drops the page an action brought back when the address changes while it is on its way to the screen, and asks for it again. Where the app stays on a page whose address opened the pop-up, that page is read again at its own address, as before: part of what an action brings back was read before the action wrote (the viewer, the workspace's settings), so a setting saved there would show its old value. The address is put right first, and the page read again once that shows (30 Dec 2026): done in one moment, React holds the new address back until the page is here, and the link that opens the pop-up, pressed meanwhile, changes nothing. A pop-up the page shows only while something is left to finish (a code to type) goes with the page its action brought, and says its message as it goes. What it said inside itself for 1.6 s ("Created.") is said at the foot of the screen for four seconds by the toaster that already offers Undo there (UX-27); with an Undo it stays eight. Where the answer names a place (`next`), the app goes there at once, and that page takes the place of the pop-up's address in the browser's history: Back does not open the pop-up again, and the list is not read for nothing on the way. The messages that spoke of the wait ("Opening the builder…") say what was done ("Test created.").

**Redis (SPD-05).** `nearRedis()` (`lib/queue.ts`) is a second client, on `REDIS_FAST_URL`. It serves the rate limits (`lib/rate-limit.ts`), the cache's marks and their broadcast (`lib/cache-tags.ts`, `cache-handler.mjs`), spent hop links (`lib/auth/hop.ts`) and the student app's sign-outs (`lib/mobile/session.ts`). The queues stay on `REDIS_URL`. A command to it is tried twice and then fails, so a limit fails closed and no action hangs. `/api/health` asks both. On one server the web processes and the worker share the server's own Redis; with more than one server it must be one they all reach. At the change the app's sign-outs and spent links are copied over, so nobody signed out is let back in.

**The room's counts (SPD-06).** `roomCounts` takes how long it may wait; `sittingsNow` gives it two seconds and says `unheard` after that, as it does when the service fails. `hasBegun` and `sittingsOut`, which decide whether questions may still change, keep the full wait and still refuse when unheard.

## 5. Tasks

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T1 | The route | `infra/**`, the server, Cloudflare | SPD-01 | `M19b(ops): the app's pages go straight to the server` |
| T2 | Pop-ups and saves | `components/{form-dialog,action-form,toaster,new-link,window-fields,new-assessment-dialog}.tsx`, `lib/domain/time.ts`, the five pages, 02 §6.1, 03 §6.4 | SPD-02, SPD-03, SPD-04 | `M18b(ui): pop-ups without a trip, saves without a pause` |
| T3 | The server | `lib/{queue,rate-limit,cache-tags,env}.ts`, `lib/auth/hop.ts`, `lib/mobile/session.ts`, `cache-handler.mjs`, `app/api/health/route.ts`, `lib/integrations/edge.ts`, `lib/data/sittings.ts`, `.env.example`, 03 §8.2 | SPD-05, SPD-06 | `M18b(server): a click's Redis beside the server` |
| T4 | Measured | `tests/load/clicks.mjs` | SPD-07 | with T2 |

## 6. Tests

- Unit (`lib/integrations/edge.test.ts`): a room's counts are waited for as long as told, and no longer.
- Integration (`tests/integration/near-redis.test.ts`): a limit, a cache mark, a spent link and an app sign-out are kept on the near Redis and not on the queues'.
- Browser (`tests/e2e/navigation.spec.ts`): New test opens, closes and follows Back and Forward without a request; a save closes it at once with its message at the foot of the screen, and loads one page. Then the whole suite, since every modal is a `FormDialog`.
- `tests/load/clicks.mjs`: on a production build with 100 ms added to every request, the requests and the time of: open New test, close it, create a test.

## 7. Acceptance criteria

| Id | Criterion |
|---|---|
| AC-M18b-01 | Opening and closing New test, New assessment, New series, New project and a new record make no request |
| AC-M18b-02 | After a save the pop-up is gone as the page shows what the action changed, with no wait added, and the message is at the foot of the screen |
| AC-M18b-03 | A create makes one page request after the action |
| AC-M18b-04 | With `REDIS_FAST_URL` set, a rate limit, a cache mark, a spent link and an app sign-out make no call to `REDIS_URL` |
| AC-M18b-05 | A page that asks for a room's counts opens within about two seconds when the edge service does not answer |

## 8. Risks

| Risk | Answer |
|---|---|
| A pop-up always on the page reads more for every view | Only pop-ups whose contents need nothing but what the page already reads |
| The near Redis is lost (the server is rebuilt) | Rate limits start again; a signed-out app token could be used until it ends (12 hours at most). The server's Redis saves to disk |
| A second server | `REDIS_FAST_URL` must then name a Redis all of them reach, or be left out |

## 9. Open questions

None. The out-of-scope rows above are the second pass, for the owner to ask for.
