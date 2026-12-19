# M20d · The code runner

| | |
|---|---|
| Depends on | The first build's coding questions (`lab`: `runCode`, `gradeCode`, `lib/domain/code.ts`); M19b's Cloudflare account. Independent of M20b and M20c: it can be built before either |
| Requirements | RUN-01 … RUN-08 (01 §12.2d) |
| Decisions | D31 (a runner of our own, at Cloudflare), D25 (cheap by design, on mainstream platforms), D4 (cost at high load decides the technology), D3 (proved by load tests) |
| Modules | `lab`: how code is run changes; nothing is added to a menu |
| Permissions | — |
| Collections | None new. The `codeRunner` setting loses its runner ids (§5) |
| Routes | None in `app/`. New, on Cloudflare and not in `app/`: the service's `/run` |
| Packages | `wrangler` and `@cloudflare/workers-types`, development only, pinned in T3's commit with their reason in `03-ENGINEERING.md` §1.2 (M20c T2 uses the same two; whichever task comes first pins them) |
| Env vars | `CODE_RUNNER_URL` and `CODE_RUNNER_TOKEN` keep their names and now point at our service; the token becomes required outside development |
| Components | — |

## 1. Goal

Today a learner's code goes to Judge0. The default address is Judge0's public server, a third party with its own limits (03 §8.2); the plan before launch was a Linux server of our own with an old kernel setting, always on, with a web application, a database and a queue of its own beside the sandbox (03 §1.1). It would sit idle most of the month and have two to four seats on the morning of a test. It also compiles a program again for every test case.

After M20d the code is run by a small service of ours on Cloudflare. An open-source sandbox runs inside a container that is a small virtual machine of its own. The container sleeps a minute after the last run and costs nothing asleep; it wakes by itself in a second or two. More containers open as more people press **Run** and close again. A program is compiled once and run on all its tests.

A student notices that results come sooner. A teacher notices nothing. The owner notices the bill: nothing in a month when nobody codes, a few rupees for a lab, and under Rs 0.01 a program at any size (§12).

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| D31 | A code runner of our own "where it can use cloudflare architecture to execute the code", "very very and real cheap"; "the system design should be top notch … so it would cost us pennies to run it" | The whole milestone |
| D25 | Cheap from how the system is built, on mainstream platforms that stay up | Cloudflare, not a bargain server; the saving is in sleeping when idle and compiling once |
| AGENTS.md law 6 | "Answer keys and hidden test cases never reach the browser" | The runner gets a test's input and never its expected output; comparing stays in `lib/domain/code.ts` at the origin |
| AGENTS.md law 7 | Marks come from pure functions; AI never marks | Marking is unchanged. A fault of the runner is never a mark (RUN-05) |
| AGENTS.md law 8 | Vendors stay behind adapters | Only `lib/integrations/code-runner.ts` knows the service; its callers change by one argument |
| [Cloudflare Containers, pricing](https://developers.cloudflare.com/containers/pricing/) (fetched 19 Dec 2026) | CPU $0.000020 a vCPU-second, "billed on active usage only"; memory $0.0000025 a GiB-second and disk $0.00000007 a GB-second, on the size provisioned; billed for every 10 ms running; billing "stops after the instance goes to sleep"; 375 vCPU-minutes, 25 GiB-hours and 200 GB-hours a month are inside the $5 Workers Paid plan | An idle runner costs its memory only, and a sleeping one nothing. Two levers decide the bill: little memory per seat, and a short time awake after the last run |
| [Cloudflare Containers, limits](https://developers.cloudflare.com/containers/platform/limits/) (same day) | An instance has at most 4 vCPU, 12 GiB, 20 GB; an account 15,000 vCPU at once; custom sizes from 1/16 vCPU and 256 MiB under the `durable_object` policy | A bench is at most 4 seats. Whether 1 GiB a vCPU is accepted is not certain: a changelog of 29 Sep 2026 still speaks of "3 GiB of memory per vCPU". **Unverified; T0 tries it** |
| [Cloudflare Containers, architecture and scheduling](https://developers.cloudflare.com/containers/configuration/scheduling-policy/) (same day) | "Each container instance runs in a microVM with its own kernel and network"; cold starts "often in the 1-3 second range"; the `durable_object` policy is in public beta and the `default` policy is deprecated; under it the code that starts an instance chooses its image and size | A machine boundary round the sandbox. Each bench chooses its own size. The beta is a risk (§18) |
| [Cloudflare, the container interface](https://developers.cloudflare.com/containers/api/durable-object-container/) (same day) | `start({ image, instance, enableInternet })` with the internet off by default; `setInactivityTimeout(ms)`; after a sleep "a fresh disk from the container image"; under `durable_object` "every process has root-equivalent capabilities" | No network unless asked for. A recycled bench is clean. The sandbox can make its own namespaces and control groups, which is what it needs; nothing in the container may be trusted to an unsandboxed process |
| [Cloudflare, Workers](https://developers.cloudflare.com/workers/platform/pricing/) and [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) (same day) | Workers: $0.30 a million requests, waiting is not charged. Durable Objects: $0.15 a million requests; $12.50 a million GB-seconds while in memory, at 128 MB each; an idle object that may hibernate is not charged | The service round the container costs about Rs 0.0004 a program. A bench must not hold a promise open between runs, or it is charged while idle |
| [go-judge](https://github.com/criyle/go-judge) v1.14.2 (26 Nov 2026, MIT licence; its [API](https://docs.goj.ac/api), same day) | A sandbox of Linux namespaces, control groups (version 2) and a system-call filter, as one program with an HTTP interface: limits for CPU time, clock time, memory, processes and output; a compiled file kept and used by later runs; needs a privileged container | Compile once, run many. No database or queue of its own. The sandbox is not ours to write: writing one is where security faults come from |
| Judge0's faults of 2024 ([CVE-2024-28185, -28189, -29021](https://nvd.nist.gov/vuln/detail/CVE-2024-28185); fixed in 1.13.1) | Three ways out of its sandbox, two scored 10 of 10; the faults were in Judge0's own scripts round the sandbox | A reason not to carry its web application, database and queue |
| Judge0 as a service ([its listing](https://rapidapi.com/judge0-official/api/judge0-extra-ce/pricing), seen 19 Dec 2026; a third party's page, unverified) | $107 a month for 10,000 submissions a day, $0.001 for each one more; a test case is a submission | About Rs 0.09 a test case there, against under Rs 0.01 for a whole program here |

Facts from the code (19 Dec 2026):

- `lib/integrations/code-runner.ts` sends each test case to Judge0 as a submission of its own, twenty at a time, and asks every 500 ms whether they are done, for up to 20 seconds. Fifteen tests of one program are fifteen compilations.
- `runCode` (`app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions.ts`) runs the visible tests while the student waits; `gradeCode` (`worker/jobs/compute.ts:369`) runs every test of every code question of a hand-in, in the job worker, and BullMQ tries it again when the runner fails.
- The runner only runs; `testStatus` and `codeItemMarks` (`lib/domain/code.ts`) compare and mark. No expected output is sent to the runner today, and none will be.
- A code question has at most 15 tests, 1 to 10 seconds, 64 to 512 MB, and a source of at most 64,000 characters (`lib/schemas/assessment.ts`). A student has `runLimit` runs a question, one run every `runCooldownSec` (3) and 200 an hour.
- The `codeRunner` setting holds `{ key, label, runnerId }` for each language, the ids being Judge0's (C 50, C++ 54, Java 62), and the Settings page asks Judge0 for its languages so that an administrator can check them (`getRunnerLanguages`, `lib/data/settings.ts:44`).
- A sandbox fault (Judge0's statuses 13 and 14) is stored today as the test's result, `internal_error`, and the test then counts as failed.

### 2.1 What was weighed

| Choice | Cost when idle | Cost of a program | Why not, or why |
|---|---|---|---|
| **A sandbox in Cloudflare containers that sleep (chosen)** | Nothing | About Rs 0.005 | Paid by the second of use; a machine boundary round every bench; grows to thousands of seats in the same account; the plan it needs ($5) is the one the edge service needs at load |
| Judge0 on a server of ours (the plan until today) | $24 to $48 a month for 2 to 4 cores | Nothing more, until the cores are full | Idle most of the month and too small on the day of a test. It needs control groups version 1, a privileged container, a web application, PostgreSQL and Redis. A run that escapes is on a server we keep |
| Judge0 as a service | $107 a month | About Rs 0.09 a test case beyond the plan | Learners' code at a third party; twenty times the price |
| The sandbox on the web server | Nothing | Nothing | Strangers' code beside the session keys and the database address. Never |
| AWS Lambda, one call a program | Nothing | About the same | A call's environment is used again for the next call, so one student's program could leave something behind for the next; the sandbox that would prevent it needs rights a call is not given (not verified here). Wrong marks are the one thing not risked |
| Code compiled and run in the student's browser | Nothing | Nothing | C, C++ and Java need tens of megabytes of tools on a phone or a lab computer (an estimate), behave differently from the server, and can be tampered with. Marks must come from our runner in any case. Looked at again only if runs are counted in millions a day |
| Cloudflare's isolates (Dynamic Workers) | Nothing | Less | They run JavaScript and what compiles to WebAssembly. A C++ or Java compiler does not run there |

## 3. Scope

### In

| Id | What is built |
|---|---|
| RUN-01 | The service in `runner/`: one Worker, a container image with the sandbox and the compilers, a Durable Object for each bench |
| RUN-02 | A program compiled once and run on every test; `lib/integrations/code-runner.ts` speaks to the service and Judge0's code is deleted |
| RUN-03 | A bench sleeps 60 seconds after its last run and wakes on the next |
| RUN-04 | Benches open and close with the load; "busy" is an answer, not a failure; marking never takes a bench's last seat |
| RUN-05 | A sandbox fault throws and is tried again; it is never stored as a test's result |
| RUN-06 | The attack list, run against every image before it is used |
| RUN-07 | Load proof and the measured cost |

### Out

| Out | Why |
|---|---|
| Python and JavaScript | RUN-08 (Could). A language is one row in the service's table, a package in the image and the editor's package for it. §19 Q3 |
| A result "memory limit" of its own | The sandbox reports it, but `RunStatus` has no such value and three screens show the status. It stays a runtime error as today. §19 Q5 |
| Stopping a program's remaining tests after some ran out of time | It can change a mark. §19 Q4 |
| Keeping results so that the same code is not run twice | A program is half a paisa; a store of results is one more thing that can be wrong about a mark |
| Opening benches ahead of a booked test | They open in seconds as presses arrive. Added only if T7 shows waiting at the start |
| A meter or a price for runs | `lab` is given on request (01 §6.3); what it costs a workspace is a pricing question like Q-P11, not this milestone's |
| SQL questions, questions marked by a checking program, interactive programs | Nobody asked (01 §10.2) |
| Coding questions inside a test taken at the edge | M20c's EXM-08. This milestone only moves where the code runs |

## 4. Journeys

### J1 · A student runs their code (typed: the code)

Nothing on the screen changes. Riya presses **Run sample tests**; each visible test shows passed or not, with her output, as today. Behind it the program was compiled once, and the tests ran side by side.

### J2 · The first run of a quiet evening

Nobody has run code for an hour, so no bench is awake. Riya's press wakes one; her result takes two or three seconds longer than usual. The next presses are fast. A minute after the last one the bench sleeps.

### J3 · A coding test for a few thousand

At ten, students read the first question; presses begin a minute or two later. The first bench fills; the service answers "busy" to a few presses, which the server sends again within a second without the student seeing it, and opens more benches. Ten minutes after the test the benches are asleep.

### J4 · Hand-ins are marked

At the deadline every hand-in's code questions are run on all their tests by the job worker, as today. Marking uses the seats students are not using: a student still pressing Run in another test is not kept waiting by it.

### J5 · The runner cannot be reached

A student pressing Run reads today's line: "The code runner is busy. Try again in a minute." Their code is saved. Hand-ins wait in the job queue and are marked when the runner answers; no test is marked failed because the runner was away.

### J6 · The administrator chooses languages

Settings → **Coding** → **Edit**: **Languages** is three tick boxes, "C (GCC 14)", "C++ (G++ 14)", "Java (OpenJDK 21)" (the versions are what T2's image holds), and **Seconds between runs**. The box of lines with a number for each language, and the list to check the numbers against, are gone.

## 5. Data model

No collection changes.

**The `codeRunner` setting** becomes `{ languages: LanguageKey[], runCooldownSec }`: the keys offered, out of the service's own table (§10.1), at least one. `runnerId` and `label` go; a language's name comes from the table. A code question keeps its `languages: string[]` of keys, so questions and attempts need no change.

**In the service:** nothing is stored. A bench holds, in memory, how many of its seats are taken and how many programs it has run since it last started. The desk holds, in memory, how many benches are open. A service that restarts forgets both and starts from one bench.

## 6. Permissions and modules

None added. `lab` gates the setting, the question type and the job as today (`lib/schemas/modules.ts`).

## 7. Screens

| Screen | Pattern | Change |
|---|---|---|
| Settings → Coding | Read-only details, **Edit** opens the modal (04-UX), as today | **Languages**: tick boxes from the service's table, in place of the text box of `key, name, id` lines. **Seconds between runs**: a number, unchanged. The runner's list of languages below it is removed |
| The attempt page | — | None. The wait is shorter |

No new look.

## 8. Server

### 8.1 The service (`runner/`)

One Worker, two Durable Object classes and one container image, written against Cloudflare's runtime only. It imports `lib/schemas/runner.ts` and `lib/domain/runner.ts` and nothing else of ours.

```
 web (runCode) ───┐
                  ├─► lib/integrations/code-runner.ts ──HTTPS + token──► Worker ──► two benches of those open,
 worker (gradeCode)┘                                                       │        the first with a free seat
                                                                           │
                               Desk (one object): how many benches are open ┤
                                                                           ▼
                                             Bench 0        Bench 1   …   Bench n      (each a Durable Object
                                             container      container     container     with its own container)
                                             2 seats        4 seats       4 seats
                                             sandbox + gcc, g++, JDK; no network; asleep 60 s after its last run
```

| Part | Does |
|---|---|
| The Worker, `POST /run` | Refuses a request without the token (404, before any object is woken). Checks the program against `lib/schemas/runner.ts`. Picks two of the open benches at random and gives the program to the lower-numbered one that has a free seat; if neither has, tries one more pair, then answers `busy` with a time to wait. Counts what it asked and what was refused, and every two seconds tells the desk and reads the number of open benches back |
| The desk | One object. Keeps the number of open benches by §10.4's rule: more when benches refuse, one fewer for every 30 quiet seconds, never below one |
| A bench | Starts its container when a program arrives and none is running: bench 0 at the small size, the others at the full size (§12), internet off; waits until the sandbox answers; sets the 60-second sleep. Gives each program a seat or answers `busy` at once. Compiles; runs the tests, borrowing seats nobody is using so that they run side by side; removes the compiled file; frees the seat. After 2,000 programs, or any fault of the sandbox, it finishes what it holds and destroys its container: the next program starts a clean one |
| The container | The sandbox and the compilers, nothing else. It listens only to its bench. It has no network and holds no secret of ours |

A program marked `later` (marking a hand-in) is refused by a bench on its last free seat, so someone pressing Run always finds it (RUN-04).

**Why benches are filled low numbers first.** A bench that is awake costs its memory whether it runs anything or not. Work spread evenly over every open bench keeps them all awake; work that prefers the lower numbers lets the higher ones fall asleep, and the desk then closes them.

**Why the desk is not asked for every program.** One Durable Object answers about 1,000 requests a second (M20c §8.1). The number of open benches is read every two seconds by each copy of the Worker instead, and a bench says for itself whether it is full.

### 8.2 Our side

| Function | Where | Change |
|---|---|---|
| `runProgram(program, urgency)` | `lib/integrations/code-runner.ts` | New, in place of `runBatch` and `listLanguages`. One request a program. On `busy` it waits as told (0.2 to 1 second) and asks again, for up to 20 seconds when `urgency` is `now` and 2 minutes when `later`, then throws today's error. A sandbox fault in the reply throws |
| `runSamples` | `lib/data/code.ts` | One program with the visible tests as its inputs, `now` |
| `gradeCode` | `worker/jobs/compute.ts` | One program for each answered code question with all its tests, `later`, at most four at once. A throw fails the job and BullMQ tries it again, as today |
| `getRunnerLanguages` | `lib/data/settings.ts` | Deleted |

`runCode`'s limits (`runLimit`, the cooldown, 200 an hour) stay where they are, at the origin.

## 9. Integrations

`lib/integrations/code-runner.ts` stays the only file that knows the runner (02 §14's row changes from Judge0 to our service). The service is reached at `CODE_RUNNER_URL` with `CODE_RUNNER_TOKEN` in a header, over HTTPS.

The contract is ours, not Cloudflare's: one request, `{ language, source, timeLimitSec, memoryKb, inputs, urgency }`; one reply, `{ compile: { ok, output }, runs: [{ status, stdout, stderr, timeMs, memoryKb }] }` or `{ busy, retryAfterMs }`. The same image and the same contract can be served from any Linux machine with control groups version 2, should Cloudflare's containers ever not do (§18).

## 10. Rules and calculations

`lib/domain/runner.ts`, pure, with these tables as its tests. Numbers marked "T0" are set from the trial's measurements and written here in T1's commit.

### 10.1 Languages

| Key | Compiled with | Run as | Processes allowed |
|---|---|---|---|
| `c` | `gcc -O2 -std=c17 main.c -o main -lm` | `./main` | 16 |
| `cpp` | `g++ -O2 -std=c++17 main.cpp -o main` | `./main` | 16 |
| `java` | `javac Main.java`, the classes packed into one file | `java -Xmx<memory> -Xss64m Main` | 64 |

### 10.2 Limits of a run

| | Compiling | Running one test |
|---|---|---|
| CPU time | 10 s | the question's `timeLimitSec` |
| Clock time | 20 s | twice the CPU time plus 1 s (a program that sleeps) |
| Memory | 1 GiB | the question's `memoryKb`; for Java, what the JVM itself needs is added (T0) |
| Output | 64 KB of messages | 64 KB each of output and errors; more is cut, as today |
| Files | a memory disk of 128 MB, gone after the run | the same |
| Network | none | none |

### 10.3 Statuses

| The sandbox says | `RunStatus` |
|---|---|
| Accepted | `accepted` (the origin then compares the output: `testStatus`) |
| Time Limit Exceeded | `time_limit` |
| Memory Limit Exceeded, Output Limit Exceeded, Nonzero Exit Status, Signalled, Dangerous Syscall | `runtime_error` |
| the compiler did not finish cleanly | `compile_error` for every test, with the compiler's message |
| File Error, Internal Error, no answer | no status: the reply says `fault` and the adapter throws (RUN-05) |

### 10.4 Open benches

`nextOpen(open, asked, refused, quietSeconds)`, at most `MAX_OPEN` (64 until T7 raises it: 256 vCPU of the account's 15,000):

| open | asked | refused | quiet for | Result | Why |
|---|---|---|---|---|---|
| 1 | 10 | 0 | 0 s | 1 | nothing refused |
| 1 | 10 | 5 | 0 s | 2 | half refused: half as many again, at least one more |
| 8 | 100 | 50 | 0 s | 12 | 8 + ⌈8 × 50 ÷ 100⌉ |
| 60 | 100 | 100 | 0 s | 64 | stops at `MAX_OPEN` |
| 12 | 0 | 0 | 30 s | 11 | one fewer for every 30 quiet seconds |
| 1 | 0 | 0 | 300 s | 1 | never below one; bench 0 sleeps by itself |

### 10.5 Side by side

A program holds one seat from its compilation to its last test. Its tests run in groups of `1 + the seats nobody holds at that moment`, at most the bench's seats: alone on a bench, fifteen tests run four at a time; on a full bench, one at a time.

Marking is not here: it is `lib/domain/code.ts`, unchanged.

## 11. Security, privacy and abuse

- **Three walls.** A run is inside the sandbox: namespaces of its own for processes, network and mounts, a control group for memory, processes and CPU, a system-call filter, a read-only system and a memory disk of its own. The sandbox is inside a container that is a virtual machine with its own kernel, with the internet off. That machine is in Cloudflare's network, not ours: it has no address of our database, no session key and no storage key.
- **What a break-out could reach.** A program that got out of the sandbox into its container could read or disturb the other programs on that bench until the bench is recycled. It could reach nothing else. This is why the attack list exists, why a bench is destroyed on any sandbox fault and after 2,000 programs, and why the image is rebuilt from the sandbox's newest release every month.
- **The attack list (RUN-06)**, `runner/checks/`, run against the image on the laptop and against a deployed bench, on x86-64 (what Cloudflare runs) as well as on the laptop's ARM. Each must be refused or contained: an endless loop; a program that sleeps; memory beyond the limit; a fork bomb; output without end; filling the memory disk; opening a socket to the internet, to the sandbox's own port and to the container's neighbours; a netlink socket; writing outside its directory; reading `/proc`, `/sys` and the container's environment; making a user or network namespace (by `unshare`, `clone` and `clone3`); `mount`, `ptrace`, `chroot`; signalling another run's processes; reading another run's files; leaving a process behind after the run. An image that fails one is not deployed.
- **No answer leaves the origin.** The request carries inputs, never expected outputs. A hidden test's input is in the service's memory for the length of the run and is not stored or logged.
- **No person is named.** A request carries no student, test or workspace id. The service logs counts and times only, never a source, an input or an output.
- **The door.** Only our servers call the service: a token in a header over HTTPS, compared in constant time, and a 404 for everything else before any object is woken. The container answers only its bench, and the sandbox inside it asks for a key of its own that the bench makes at each start.
- **Abuse.** The limits a student meets are the origin's, unchanged. The dearest single program is fifteen tests that each use ten seconds: 150 vCPU-seconds, about Rs 0.27.

## 12. Performance and cost

Prices are Cloudflare's of 19 Dec 2026 (§2); Rs 90 to the dollar as elsewhere in these documents. **Every figure here is an estimate until T0 and T7 replace it with a measurement.**

**Sizes.** CPU is charged only while used, memory for as long as a bench is awake. So a bench has as many vCPU as its memory safely serves: about 1 GiB a seat (a run of at most 512 MB, the compiler, the memory disk).

| Bench | If 1 GiB a vCPU is accepted | Otherwise | Awake and idle, an hour |
|---|---|---|---|
| Bench 0, small | 2 vCPU, 2 GiB, 4 GB disk | 1 vCPU, 3 GiB, 4 GB | $0.019 (Rs 1.70), otherwise $0.028 |
| The others, full | 4 vCPU, 4 GiB, 4 GB disk | `standard-4`: 4 vCPU, 12 GiB, 20 GB | $0.037 (Rs 3.30), otherwise $0.113 |

**One program** (a compilation and all its tests; planned at 2 vCPU-seconds):

| Part | Cost |
|---|---|
| CPU, 2 vCPU-seconds | $0.000040 |
| Its share of the bench's memory, on a bench half in use | $0.000010 (on `standard-4`, $0.000031) |
| The Worker and two objects: 3 requests, 2 seconds in memory | $0.000004 |
| **Together** | **about $0.000054: Rs 0.005, half a paisa** (on `standard-4`, Rs 0.007) |

A lone press that wakes bench 0 also pays for the minute the bench then stays awake: about Rs 0.03.

**A month.**

| Use | Programs | Benches | Bill |
|---|---|---|---|
| Nobody codes | 0 | none awake | nothing |
| A class practising, scattered over the month | 3,000 | bench 0, on and off | under $1; most of it is inside the plan's 25 GiB-hours and 375 vCPU-minutes |
| A lab of 60 for two hours, 30 runs each | 1,800 | bench 0, a second at times | about $0.11 (Rs 10); Rs 0.17 a student |
| A coding test for 5,000: 20 runs each and three questions marked on 15 tests | 115,000 | about 20 for three hours | about $7.40 (Rs 670); Rs 0.13 a student. On `standard-4`, about $12 |
| The same for 50,000 | 1,150,000 | about 200 | about $74 (Rs 6,700); 800 vCPU of the account's 15,000 |

The fixed cost is the $5 Workers Paid plan, which the edge service (M20c) needs at load too; 02 §15.3 already counts it.

**Against the plan until today.** A Judge0 server of two to four cores is $24 to $48 every month, used or not, and on the morning of that test for 5,000 it has four seats where about sixty are needed. Bought as a service, the same test is about 525,000 submissions (three visible tests a press, fifteen a marked question), some $600 at the listed price.

**Time.** Aims, measured in T0 from the server in Mumbai: a C program with three tests answered in under 1.5 seconds for 95 in 100 on an awake bench; Java under 3 seconds; a sleeping bench awake in under 3 seconds. Today's path waits half a second before each time it asks Judge0 whether a run is done.

## 13. Migration and rollout

1. T0's trial decides whether to build at all (its pass marks: §14).
2. No customer has data. The `codeRunner` setting of each workspace on the development and test databases is rewritten to the keys it holds (`scripts/`, one-time, T5); the seed gains nothing.
3. The service is deployed to the test server's Cloudflare account first. `CODE_RUNNER_URL` is changed there and the seeded code questions are run: every status must equal what Judge0 gave for the same code, or the difference is explained in `PROGRESS.md` (a newer compiler; a time limit measured differently).
4. Judge0's code is deleted in the adapter's commit: there is one path, not two.
5. Back out: revert the adapter's commit and point `CODE_RUNNER_URL` at Judge0 again.

## 14. Tasks

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T0 | Trial | a throwaway Worker and image outside the repository; numbers into `PROGRESS.md` | On Cloudflare: the sandbox starts with its limits enforced, not in its weaker fallback; every attack of §11 is refused; the sizes of §12 are tried and the accepted ones recorded; a sleeping bench answers in under 3 s and an awake one runs a C program with three tests in under 1.5 s for 95 in 100, from Mumbai; a bench that is awake and idle is charged for its container only; vCPU-seconds a program are measured for each language; the trial's bill divided by its programs is under Rs 0.01. Otherwise stop and report | `M20d(trial): measured` |
| T1 | Schemas and rules | `lib/schemas/runner.ts`, `lib/domain/runner.ts` and its test | §10's tables pass | `M20d(domain): languages, limits, statuses, open benches` |
| T2 | The image and the attack list | `runner/image/**`, `runner/checks/**` | the image builds from pinned versions; the attack list passes on the laptop and on a deployed bench | `M20d(image): a sandbox and three compilers` |
| T3 | The service | `runner/src/**`, `runner/wrangler.jsonc`, `runner/tsconfig.json`, `package.json`, `03-ENGINEERING.md` §1.2, `02-ARCHITECTURE.md` §3 | its own tests on Cloudflare's local runtime with a stand-in for the sandbox: a seat taken and freed, `busy`, `later` refused on the last seat, tests side by side, a fault destroys the container, recycling at 2,000 | `M20d(runner): benches and a desk` |
| T4 | The adapter | `lib/integrations/code-runner.ts`, `lib/env.ts`, `.env.example`, `tests/integration/code-runner.test.ts`, `03-ENGINEERING.md` §1.1, §8.2, §8.4, `02-ARCHITECTURE.md` §1, §2, §14 | a program's reply becomes today's `RunResult`s; `busy` is waited for; a fault throws; Judge0's code is gone | `M20d(adapter): our own runner` |
| T5 | Callers and the setting | `lib/data/code.ts`, the attempt segment's `actions.ts`, `worker/jobs/compute.ts`, `lib/schemas/settings.ts`, `lib/data/settings.ts`, the Settings form, `scripts/` (one-time), `03-ENGINEERING.md` §4.7 | the suites pass; a hand-in with a runner fault is not marked and is tried again; J6 | `M20d(lab): compile once, run every test` |
| T6 | Deploy | `infra/deploy.sh`, `infra/README.md` | one command builds the image, runs the attack list and deploys; the test server runs the seeded code questions through it (§13 step 3) | `M20d(deploy): the runner on the test server` |
| T7 | Proof | `tests/load/code-run.js` | RUN-07, with its numbers and the bill in `PROGRESS.md` | `M20d(load): a thousand programs a minute` |

T0 needs two things from the owner (§19 Q1, Q2). T1 can be written before T0 ends; T2 onward waits for T0's answer.

## 15. Tests

- Unit: §10's tables; the request and reply schemas refuse an expected output, an unknown language and a source over 64,000 characters.
- The service: on Cloudflare's local runtime, the sandbox replaced by a stand-in that speaks its HTTP interface.
- The image: the attack list; one accepted, one wrong, one slow and one broken program in each language.
- Integration: the adapter against a stand-in for the service (accepted, compile error, `busy` then accepted, `busy` past the wait, a fault); `gradeCode` leaves an attempt unmarked on a fault and marks it on the next try; isolation unchanged.
- Browser: `tests/e2e/code.spec.ts` as it is, against the test server's runner.
- Load: §14 T7.

## 16. Acceptance criteria

| Id | Criterion |
|---|---|
| AC-M20d-01 | A seeded C, C++ and Java question gives the same statuses as before for an accepted, a wrong, a slow and a broken program |
| AC-M20d-02 | A program with fifteen tests is compiled once: the sandbox's count of compilations for it is one |
| AC-M20d-03 | No request to the service contains an expected output; a test proves it for `runSamples` and `gradeCode` |
| AC-M20d-04 | Ten minutes after the last run no container is running, and Cloudflare's usage for an hour with no runs is nothing |
| AC-M20d-05 | A run on a sleeping runner is answered in under 5 seconds |
| AC-M20d-06 | Every attack of §11 is refused on a deployed bench |
| AC-M20d-07 | With the sandbox made to fault, no test of the hand-in is stored as failed, and the hand-in is marked after the fault is removed |
| AC-M20d-08 | While 200 `later` programs wait, a `now` program is answered in under 5 seconds |
| AC-M20d-09 | 1,000 programs in a minute, then 10,000 in five: 95 in 100 answered within 5 seconds, none lost, none answered wrongly |
| AC-M20d-10 | Cloudflare's bill for the proof, divided by its programs, is under Rs 0.01 |
| AC-M20d-11 | A request without the token gets 404, and no object is woken by it |

## 17. Validation checklist

1. As a student on the test server, run a correct C program, then one with a mistake, one that never ends and one that does not compile; read the four results.
2. Do the same in C++ and Java.
3. Wait two minutes, run again, and count the seconds.
4. Hand in a test with a coding question; see its marks.
5. In Settings → Coding, untick Java; a new question no longer offers it.
6. In Cloudflare's dashboard, see no container running ten minutes after the last run.
7. Read the attack list's result, the load proof's numbers and the bill in `PROGRESS.md`.

## 18. Risks

| Risk | Cover |
|---|---|
| The scheduling policy the design uses is in public beta; the older one is deprecated | T0 before anything is built. The contract of §9 is ours: the same image behind the same adapter runs on any Linux machine, and that is the fallback |
| A fault in the sandbox lets a program out | Three walls (§11); the attack list on the real processor type before every image; a monthly rebuild; a bench recycled on any fault. What is reachable from inside is other runs on one bench, not our systems |
| Benches land far from India | T0 measures from Mumbai. A run is a second or two of work, so 100 ms of distance is felt little; the aim is in §12 |
| Waking takes longer than a few seconds, the first time after a deploy most of all | T0 measures it. If it does, bench 0 stays awake longer during the hours a workspace has a coding test open, at Rs 1.70 an hour |
| A compiler newer than Judge0's gives a different result for the same code | No customer has marks from the old one. §13 step 3 compares the seeded questions and records every difference |
| Cloudflare is down or refuses new containers | A run says "busy"; hand-ins wait in the queue and are marked later; no mark is invented (RUN-05) |
| The memory rule of custom sizes is the stricter one | The second column of §12's table: a program is then Rs 0.007, still under the bar |
| Someone finds the service's address | It answers 404 without the token, and has no page |
| A second thing to deploy and watch | One Worker; `infra/deploy.sh` deploys it; its errors go to the alert M19b sets up |

## 19. Open questions

| Id | Question | For | Recommendation | Blocks |
|---|---|---|---|---|
| Q1 | The Workers Paid plan ($5 a month) on the Cloudflare account, and a token that may deploy Workers and containers there | @owner | Yes. Containers need the plan, and the edge service needs it at load too | T0 and everything after |
| Q2 | A Docker-compatible engine on the laptop (Colima is free), to build the image | @owner | Yes. Cloudflare's tools build the image on the machine that deploys it | T0, T2 |
| Q3 | Python and JavaScript beside C, C++ and Java? | @owner | Not until a customer asks: each is a compiler in the image and an editor package | RUN-08 |
| Q4 | When two tests of a program have run out of time, are the rest marked "time limit" without being run? | @owner | No. Every test runs, as today: a mark should not depend on what a run costs, and the worst program costs Rs 0.27 | T1 |
| Q5 | Show "memory limit" as a result of its own? | @owner | Later, with the wording on the three screens that show a status | — |
| Q6 | Is a size of 1 GiB a vCPU accepted? | @dev | T0 tries it; §12 has both columns | T3 |
| Q7 | How much memory the JVM needs beyond a question's limit | @dev | T0 measures it; written into §10.2 | T1 |
