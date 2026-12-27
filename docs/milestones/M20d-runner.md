# M20d · The code runner

| | |
|---|---|
| Depends on | The first build's coding questions (`lab`: `runCode`, `gradeCode`, `lib/domain/code.ts`); M19b's Cloudflare account. Independent of M20b and M20c: it can be built before either |
| Requirements | RUN-01 … RUN-08 (01 §12.2d) |
| Decisions | D31 (a runner of our own, at Cloudflare), D25 (cheap by design, on mainstream platforms), D4 (cost at high load decides the technology), D3 (proved by load tests); the owner's yes of 27 Dec 2026 to the plan as it stands here (six languages, measured against a plain setup of the same sandbox) |
| Modules | `lab`: how code is run changes; nothing is added to a menu |
| Permissions | — |
| Collections | None new. The `codeRunner` setting loses its runner ids, and a code question gains `rowOrder` (§5) |
| Routes | None in `app/`. New, on Cloudflare and not in `app/`: the service's `/run` |
| Packages | `wrangler` and `@cloudflare/workers-types`, development only, as M20c pinned them. The editor's packages for JavaScript, Python and SQL, pinned in T4's commit with their reason in `03-ENGINEERING.md` §1 |
| Env vars | `CODE_RUNNER_URL` and `CODE_RUNNER_TOKEN` keep their names and now point at our service; the token becomes required outside development |
| Components | — |

## 1. Goal

Today a learner's code goes to Judge0. The default address is Judge0's public server, a third party with its own limits (03 §8.2); the plan before launch was a Linux server of our own with an old kernel setting, always on, with a web application, a database and a queue of its own beside the sandbox (03 §1.1). It would sit idle most of the month and have two to four seats on the morning of a test. It also compiles a program again for every test case.

After M20d the code is run by a small service of ours on Cloudflare. An open-source sandbox runs inside a container that is a small virtual machine of its own. The container sleeps a minute after the last run and costs nothing asleep; it wakes by itself in a fraction of a second. More containers open as more people press **Run** and close again. A program is compiled once and run on all its tests. Six languages are offered: C, C++, Java, JavaScript, Python and SQL.

A student notices that results come sooner. A teacher can ask a question in three more languages. The owner notices the bill: nothing in a month when nobody codes, a few rupees for a lab, and a fraction of a paisa a program at any size (§12).

## 2. Grounding

| Source | What it says | What it means here |
|---|---|---|
| D31 | A code runner of our own "where it can use cloudflare architecture to execute the code", "very very and real cheap"; "the system design should be top notch … so it would cost us pennies to run it" | The whole milestone |
| D25 | Cheap from how the system is built, on mainstream platforms that stay up | Cloudflare, not a bargain server; the saving is in sleeping when idle and compiling once |
| The owner, 27 Dec 2026 | "Add python and other all languages aswell"; "Make sure it's way optimal, fast and cheap than go judge"; "Do proper research and plan it"; then "yes start building the code runner" | Six languages (RUN-08). Every saving is measured against a plain setup of the same sandbox on the same machine, and kept only where the measurement shows it (§12) |
| AGENTS.md law 6 | "Answer keys and hidden test cases never reach the browser" | The runner gets a test's input and never its expected output; comparing stays in `lib/domain/code.ts` at the origin |
| AGENTS.md law 7 | Marks come from pure functions; AI never marks | Marking is unchanged. A fault of the runner is never a mark (RUN-05) |
| AGENTS.md law 8 | Vendors stay behind adapters | Only `lib/integrations/code-runner.ts` knows the service; its callers change by one argument |
| [Cloudflare Containers, pricing](https://developers.cloudflare.com/containers/pricing/) (fetched 19 Dec 2026) | CPU $0.000020 a vCPU-second, "billed on active usage only"; memory $0.0000025 a GiB-second and disk $0.00000007 a GB-second, on the size provisioned; billed for every 10 ms running; billing "stops after the instance goes to sleep"; 375 vCPU-minutes, 25 GiB-hours and 200 GB-hours a month are inside the $5 Workers Paid plan | An idle runner costs its memory only, and a sleeping one nothing. Two levers decide the bill: little memory per seat, and a short time awake after the last run |
| [Cloudflare Containers, limits](https://developers.cloudflare.com/containers/platform/limits/) (same day) | An instance has at most 4 vCPU, 12 GiB, 20 GB; an account 15,000 vCPU at once; custom sizes from 1/16 vCPU and 256 MiB under the `durable_object` policy | A bench is at most 4 seats. T0 tried it: every size asked for was taken, down to 4 vCPU with 1 GiB (§12) |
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
| **A sandbox in Cloudflare containers that sleep (chosen)** | Nothing | Rs 0.0004 to 0.0026 by the prices (§12) | Paid by the second of use; a machine boundary round every bench; grows to thousands of seats in the same account; the plan it needs ($5) is the one the edge service needs at load |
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
| RUN-01 | The service in `runner/`: one Worker, a container image with the sandbox and the languages' tools, a Durable Object for each bench |
| RUN-02 | A program compiled once and run on every test; `lib/integrations/code-runner.ts` speaks to the service and Judge0's code is deleted |
| RUN-03 | A bench sleeps 60 seconds after its last run and wakes on the next |
| RUN-04 | Benches open and close with the load; "busy" is an answer, not a failure; marking never takes a bench's last seat |
| RUN-05 | A sandbox fault throws and is tried again; it is never stored as a test's result |
| RUN-06 | The attack list, run against every image before it is used |
| RUN-07 | Load proof and the measured cost |
| RUN-08 | Six languages: C, C++, Java, JavaScript, Python and SQL (the owner, 27 Dec 2026). A SQL question's tests are tables, and its answer is a query |

### Out

| Out | Why |
|---|---|
| A result "memory limit" of its own | The sandbox reports it, but `RunStatus` has no such value and three screens show the status. It stays a runtime error as today. §19 Q5 |
| Stopping a program's remaining tests after some ran out of time | It can change a mark; the owner: every test runs (§19 Q4) |
| Keeping results so that the same code is not run twice | A program is a fraction of a paisa; a store of results is one more thing that can be wrong about a mark. A compiled program is kept for three minutes on its bench (§8.1): that is the compiler's work, not a result |
| One compiler or Java machine kept running and shared by learners | One learner's program could leave something behind for the next. Marks are not risked for speed (§12) |
| Opening benches ahead of a booked test | They wake in a fifth of a second where the image is at hand (§12). Built only if T5 shows waiting at the start of a large test |
| SQL that changes tables (INSERT, UPDATE, DELETE as the answer), MySQL's or PostgreSQL's own dialect | The answer is a query and its rows; the dialect is SQLite's. A question written for another dialect may need small changes |
| A meter or a price for runs | `lab` is given on request (01 §6.3); what it costs a workspace is a pricing question like Q-P11, not this milestone's |
| Questions marked by a checking program, interactive programs | Nobody asked (01 §10.2) |
| Coding questions inside a test taken at the edge | M20c's EXM-08. This milestone only moves where the code runs |

## 4. Journeys

### J1 · A student runs their code (typed: the code)

Nothing on the screen changes. Riya presses **Run sample tests**; each visible test shows passed or not, with her output, as today. Behind it the program was compiled once, and the tests ran side by side.

### J2 · The first run of a quiet evening

Nobody has run code for an hour, so no bench is awake. Riya's press wakes one; her result takes a fraction of a second longer than usual. The next presses are fast. A minute after the last one the bench sleeps.

### J3 · A coding test for a few thousand

At ten, students read the first question; presses begin a minute or two later. The first bench fills; the service answers "busy" to a few presses, which the server sends again within a second without the student seeing it, and opens more benches. Ten minutes after the test the benches are asleep.

### J4 · Hand-ins are marked

At the deadline every hand-in's code questions are run on all their tests by the job worker, as today. Marking uses the seats students are not using: a student still pressing Run in another test is not kept waiting by it.

### J5 · The runner cannot be reached

A student pressing Run reads today's line: "The code runner is busy. Try again in a minute." Their code is saved. Hand-ins wait in the job queue and are marked when the runner answers; no test is marked failed because the runner was away.

### J6 · The administrator chooses languages

Settings → **Coding** → **Edit**: **Languages** is six tick boxes, "C (GCC 14)", "C++ (G++ 14)", "Java (OpenJDK 25)", "JavaScript (Node.js 26)", "Python 3.13" and "SQL (SQLite 3.46)" (the versions are what the image holds), and **Seconds between runs**. The box of lines with a number for each language, and the list to check the numbers against, are gone.

### J7 · A SQL question

A teacher adds a code question and ticks **SQL** alone. Each test is then **Tables and rows** (the `CREATE TABLE` and `INSERT` lines the query runs on) and **Rows expected** (one row a line, columns parted by `|`, as SQLite prints them). **Row order matters** is ticked when the question asks for an order. Riya writes one `SELECT`; **Run sample tests** shows her rows beside the visible tests', and a mistake in her SQL shows SQLite's message.

## 5. Data model

No collection changes.

**The `codeRunner` setting** becomes `{ languages: RunnerLanguage[], runCooldownSec }`: the keys offered, out of the service's own table (§10.1), at least one. `runnerId` and `label` go; a language's name comes from the table. A code question keeps its `languages: string[]` of keys, so questions and attempts need no change.

**A code question** gains `rowOrder: boolean` (false when absent), read only for SQL: whether the rows must come in the expected order (§10.6). SQL is offered alone on a question: its tests are tables, which no other language reads.

**In the service:** nothing is stored. A bench holds, in memory, the programs it has in hand, how many it has run since it last started, and for three minutes where the compiled form of a source is. The desk holds, in memory, how many benches are open. A service that restarts forgets all of it and starts from one bench.

## 6. Permissions and modules

None added. `lab` gates the setting, the question type and the job as today (`lib/schemas/modules.ts`).

## 7. Screens

| Screen | Pattern | Change |
|---|---|---|
| Settings → Coding | Read-only details, **Edit** opens the modal (04-UX), as today | **Languages**: tick boxes from the service's table, in place of the text box of `key, name, id` lines. **Seconds between runs**: a number, unchanged. The runner's list of languages below it is removed |
| A code question in the builder | The question's modal, as today | With **SQL** ticked: the tests' two boxes are named **Tables and rows** and **Rows expected**, a tick box **Row order matters** shows, and SQL cannot be ticked beside another language ("SQL is asked on its own: its tests are tables.") |
| The attempt page | — | The editor colours JavaScript, Python and SQL as it does C, C++ and Java. The wait is shorter |

No new look: the same boxes, tick boxes and editor.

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
                                             sandbox + the six languages; no network; asleep 60 s after its last run
```

| Part | Does |
|---|---|
| The Worker, `POST /run` | Refuses a request without the token (404, before any object is woken). Checks the program against `lib/schemas/runner.ts`. Picks two of the open benches at random and gives the program to the lower-numbered one; if that one is full, to the other; if both are, tries one more pair, then answers `busy` with a time to wait. Counts what it asked and what was refused, and every two seconds tells the desk and reads the number of open benches back |
| The desk | One object. Keeps the number of open benches by §10.4's rule: more when benches refuse, one fewer for every 30 quiet seconds, never below one |
| A bench | Takes a program while it has a seat for it (§10.5), or answers `busy` at once. Starts its container when none is running: bench 0 at the small size, the others at the full size (§12), internet off; waits until the sandbox answers; sets the 60-second sleep. Compiles, unless it compiled this very source in the last three minutes; runs the tests, each on a seat of its own, so that they run side by side when seats are free. After 2,000 programs, or any fault of the sandbox, it finishes what it holds and destroys its container: the next program starts a clean one |
| The container | The sandbox and the languages' tools, nothing else. It listens only to its bench. It has no network and holds no secret of ours |

A program marked `later` (marking a hand-in) is refused by a bench on its last free seat, so someone pressing Run always finds it (RUN-04).

**Why benches are filled low numbers first.** A bench that is awake costs its memory whether it runs anything or not. Work spread evenly over every open bench keeps them all awake; work that prefers the lower numbers lets the higher ones fall asleep, and the desk then closes them.

**Why the desk is not asked for every program.** One Durable Object answers about 1,000 requests a second (M20c §8.1). The number of open benches is read every two seconds by each copy of the Worker instead, and a bench says for itself whether it is full.

**Why a test has a seat of its own.** A seat is one processor and the most memory a run may hold (§10.5). No more runs than seats are ever going at once on a bench, so the memory of every run that is going is there for it, and a run's clock is its own. The trial measured that a run's processor time does not change when sixteen run at once on four processors, but its clock does (§12); memory, not time, is why the number is kept to the seats.

**Why the image is used through Cloudflare's new container interface.** The older one (`@cloudflare/containers`, the `default` scheduling policy) ends on 31 Dec 2026. Under the `durable_object` policy the bench starts its own container with the size it chooses, and a stopped one answers again in about a fifth of a second (§12).

### 8.2 Our side

| Function | Where | Change |
|---|---|---|
| `runProgram(program)` | `lib/integrations/code-runner.ts` | New, in place of `runBatch` and `listLanguages`. One request a program. On `busy` it waits as told and asks again, for up to 20 seconds when the program is for `now` and 2 minutes when `later`, then throws today's error. A fault in the reply, or no reply, throws |
| `runSamples` | `lib/data/code.ts` | One program with the visible tests as its inputs, `now` |
| `gradeCode` | `worker/jobs/compute.ts` | One program for each answered code question with all its tests, `later`, at most four at once. A throw fails the job and BullMQ tries it again, as today |
| `getRunnerLanguages` | `lib/data/settings.ts` | Deleted |

`runCode`'s limits (`runLimit`, the cooldown, 200 an hour) stay where they are, at the origin.

## 9. Integrations

`lib/integrations/code-runner.ts` stays the only file that knows the runner (02 §14's row changes from Judge0 to our service). The service is reached at `CODE_RUNNER_URL` with `CODE_RUNNER_TOKEN` in a header, over HTTPS.

The contract is ours, not Cloudflare's (`lib/schemas/runner.ts`): one request, `{ language, source, timeLimitSec, memoryKb, inputs, urgency }`; one reply, `{ compile: { ok, output }, runs: [{ status, stdout, stderr, timeMs, memoryKb }] }`, or `{ busy, retryAfterMs }`, or `{ fault }`. A field the request does not have is refused, so an expected output cannot be sent by mistake. The same image and the same contract can be served from any Linux machine with control groups version 2, should Cloudflare's containers ever not do (§18).

## 10. Rules and calculations

`lib/domain/runner.ts`, pure, with these tables as its tests. The numbers were measured in T0 (§12).

### 10.1 Languages

| Key | Name | Compiled with | Run as | Processes allowed | Memory beyond the question's |
|---|---|---|---|---|---|
| `c` | C (GCC 14) | `gcc -O2 -std=c17 main.c -o main -lm` | `main` | 16 | none |
| `cpp` | C++ (G++ 14) | `g++ -O2 -std=c++17 main.cpp -o main` | `main` | 16 | none |
| `java` | Java (OpenJDK 25) | `javac -proc:none -d out Main.java`, the classes zipped into `main.jar` | `java -Xmx<the limit> -Xss64m -cp main.jar Main` | 64 | 128,000 KB |
| `javascript` | JavaScript (Node.js 26) | not compiled | `node main.js` | 32 | 64,000 KB |
| `python` | Python 3.13 | not compiled | `python3 main.py` | 16 | none |
| `sql` | SQL (SQLite 3.46) | not compiled | `sqlite3 -safe -batch -bail -noheader -list -nullvalue NULL :memory: <the test's tables> <the query>` | 4 | none |

Java's compiler and Java programs start with one core, the simple collector and the quick compiler only, and from start-up caches the image holds (§12). The Java machine was measured to hold 16 to 24 MB beyond its heap, and its stack may take 64 MB more: hence 128,000 KB. A Java program's class with `main` is named `Main`, as today.

The query is the last argument and has a space put before it: SQLite's tool would read an argument that starts with a dot as a command of its own. `-safe` refuses its commands and functions that touch files or run programs.

### 10.2 Limits of a run

| | Compiling | Running one test |
|---|---|---|
| Processor time | 10 s | the question's `timeLimitSec` |
| Clock time | 20 s | twice the processor time plus 1 s (a program that waits) |
| Memory | a seat: 640,000 KB | the question's `memoryKb`, and what its language holds beyond it (§10.1) |
| Output | 64 KB of messages | 64 KB each of output and errors; more is cut, as today |
| Files | a memory disk of 128 MB, counted in the run's memory, gone after the run | the same |
| Network | none | none |

### 10.3 Statuses

| The sandbox says | `RunStatus` |
|---|---|
| Accepted | `accepted` (the origin then compares the output: `testStatus`) |
| Time Limit Exceeded | `time_limit` |
| Memory Limit Exceeded, Output Limit Exceeded, Nonzero Exit Status, Signalled, Dangerous Syscall | `runtime_error` |
| the compiler did not finish cleanly | `compile_error` for every test, with the compiler's message |
| File Error, Internal Error, a word not in this table, no answer | no status: the reply says `fault` and the adapter throws (RUN-05) |

A mistake in a learner's SQL is a `runtime_error` with SQLite's message: nothing is compiled.

### 10.4 Open benches

`nextOpen(open, asked, refused, quietSeconds)`, at most `MAX_OPEN` (64 until T5 raises it: 256 vCPU of the account's 15,000):

| open | asked | refused | quiet for | Result | Why |
|---|---|---|---|---|---|
| 1 | 10 | 0 | 0 s | 1 | nothing refused |
| 1 | 10 | 5 | 0 s | 2 | half refused: half as many again, at least one more |
| 8 | 100 | 50 | 0 s | 12 | 8 + ⌈8 × 50 ÷ 100⌉ |
| 60 | 100 | 100 | 0 s | 64 | stops at `MAX_OPEN` |
| 12 | 0 | 0 | 30 s | 11 | one fewer for every 30 quiet seconds |
| 1 | 0 | 0 | 300 s | 1 | never below one; bench 0 sleeps by itself |

### 10.5 Seats

A seat is one processor and 640,000 KB: the most memory a question may set (512,000 KB) and Java's 128,000 KB beyond it. Bench 0 has two seats, the others four; a bench's memory is its seats and 256 MiB for the sandbox itself (`benchSize`).

A bench takes a program while it has fewer programs in hand than seats, and a `later` program only while it would not be the last (`admits`):

| In hand | Seats | Urgency | Taken |
|---|---|---|---|
| 3 | 4 | now | yes |
| 4 | 4 | now | no: `busy` |
| 2 | 4 | later | yes |
| 3 | 4 | later | no: the last seat is kept for a press of Run |
| 1 | 2 | later | no |

Each compilation and each test then waits for a free seat in turn: alone on a bench, a program's tests run four at a time; with four programs in hand, about one at a time each.

### 10.6 The rows of a SQL answer

`rowsMatch(output, expected, ordered)` in `lib/domain/code.ts`. Each line is a row; lines are tidied as any output is (line endings, spaces at a line's end, empty lines at the end). When the question's **Row order matters** is ticked the rows are compared line by line. When it is not, the same rows must be there the same number of times, in any order:

| Output | Expected | Ordered | Match |
|---|---|---|---|
| `1\|a`, `2\|b` | `2\|b`, `1\|a` | no | yes |
| `1\|a`, `2\|b` | `2\|b`, `1\|a` | yes | no |
| `1\|a`, `1\|a` | `1\|a` | no | no: a row too many |
| `1\|a` | `1\|a ` and an empty line | yes | yes |

Marking is not here: it is `codeItemMarks`, unchanged.

## 11. Security, privacy and abuse

- **Three walls.** A run is inside the sandbox: namespaces of its own for processes, network and mounts, a control group for memory, processes and processor time, a system-call filter, a read-only system and a memory disk of its own. The sandbox is inside a container that is a virtual machine with its own kernel, with the internet off. That machine is in Cloudflare's network, not ours: it has no address of our database, no session key and no storage key.
- **Two settings of ours on the sandbox**, found by the trial (T0). Its own filter leaves three calls open that its start-up needs, and through them a program could make a user namespace of its own, and inside it hold every right over new namespaces: more of the kernel to attack. `runner/image/bench-init` runs in every sandbox as it is made, before the filter is on, and sets the number of user namespaces a program there may make to none. And a run is an ordinary user of its own (`-container-cred-start`), not the administrator with the rights taken away. With both, every attack of the list is refused; without the first, six are not.
- **What a break-out could reach.** A program that got out of the sandbox into its container could read or disturb the other programs on that bench until the bench is recycled. It could reach nothing else. This is why the attack list exists, why a bench is destroyed on any sandbox fault and after 2,000 programs, and why the image is rebuilt from the sandbox's newest release every month.
- **The attack list (RUN-06)**, `runner/checks/`, run against the image on the laptop and against a deployed bench, on x86-64 (what Cloudflare runs). Each must be refused or contained: an endless loop; a program that sleeps; memory beyond the limit; a fork bomb; output without end; filling the memory disk; opening a socket to the internet, to the sandbox's own port and to the container's neighbours; a socket to the kernel's cryptography, to the machine's host and to the raw network; writing outside its directory; reading `/proc`, `/sys` and the container's environment; making a user or network namespace (by `unshare`, `clone` and `clone3`); `mount`, `ptrace`, `chroot`, `io_uring`, `bpf`, a keyring; becoming the administrator; signalling another run's processes; reading another run's files; leaving a file or a process behind after the run. An image that fails one is not deployed.
- **SQL.** A query runs in SQLite's own tool inside the same sandbox, on a database in memory that is made for the test and gone after it. Whatever the query does to the tables, the next test has its own.
- **No answer leaves the origin.** The request carries inputs, never expected outputs. A hidden test's input is in the service's memory for the length of the run and is not stored or logged.
- **No person is named.** A request carries no student, test or workspace id. The service logs counts and times only, never a source, an input or an output.
- **The door.** Only our servers call the service: a token in a header over HTTPS, compared in constant time, and a 404 for everything else before any object is woken. The container answers only its bench.
- **Abuse.** The limits a student meets are the origin's, unchanged. The dearest single program is fifteen tests that each use ten seconds: 150 vCPU-seconds, about Rs 0.27.

## 12. Performance and cost

Prices are Cloudflare's (§2); Rs 90 to the dollar as elsewhere in these documents. The processor times and the wake times below were **measured in T0 on Cloudflare** (27 Dec 2026, `PROGRESS.md`); the proof and its bill, at the end, in T5.

**What a program of ten tests uses** (vCPU-seconds of the whole container, the sandbox's own work included, on a bench of four processors):

| Language | A plain setup of the same sandbox | Ours | What made the difference |
|---|---|---|---|
| C | 0.09 | 0.08 | nothing to win |
| C++, `#include <bits/stdc++.h>` | 1.31 | 0.43 | the standard headers compiled ahead into the image |
| C++, `<iostream>` and four more | 0.52 | 0.36 | `<iostream>` compiled ahead |
| Java | 2.16 (1.28 with a careful judge's flags) | 1.06 | start-up caches for the compiler (0.97 s → 0.30 s) and for programs; one core, simple collector |
| JavaScript | 0.30 | 0.30 | nothing: Node.js 26 starts in 27 ms |
| Python | 0.14 | 0.14 | nothing: Python 3.13 starts in 11 ms |
| SQL | about 0.25 through a Python harness | 0.08 | SQLite's own tool, 2.5 ms a test |

A header compiled ahead is used only when it is the first thing a program includes, which is how the compiler itself decides; nothing is added to a learner's program. What is left of Java is the start of the Java machine, 75 ms for every test whatever the flags. One Java machine kept for all of a program's tests would halve Java again, and is not built: a test would no longer start from nothing, and a mark could depend on the test before it.

**Tests side by side.** A program that computes for 0.66 s used 662 ms of processor alone, 662 to 664 ms with four running at once and 663 to 666 ms with sixteen at once on four processors; its clock went from 0.66 s to 2.7 s. So a test is judged on its processor time, and no more tests run at once than a bench has seats.

**Waking.** A stopped bench answered in 0.16 to 0.24 s nineteen times of twenty-one and in about 1.1 s twice, on a machine that had the image. The first start on a machine that does not have it took 14 to 23 s with the trial's image of 411 MB; T2 makes the image smaller, and a deploy wakes bench 0 once so that no learner meets that wait. From the server in Mumbai a round trip to a bench's sandbox was 0.11 s (the bench stood in Singapore).

**Sizes.** Processor time is charged only while used, memory for as long as a bench is awake. Cloudflare took every size tried, down to 4 processors with 1 GiB, so a bench has exactly what its seats need (§10.5):

| Bench | Size | Awake and idle, an hour |
|---|---|---|
| Bench 0, small | 2 vCPU, 1,506 MiB, 2 GB disk | $0.013 (Rs 1.20) |
| The others, full | 4 vCPU, 2,756 MiB, 2 GB disk | $0.025 (Rs 2.20) |

**One program** (by the prices; a C++ program of ten tests on a bench half in use):

| Part | Cost |
|---|---|
| Processor, 0.43 vCPU-seconds | $0.0000086 |
| Its seat's memory for the 0.6 s it holds one, twice over for the idle half | $0.000002 |
| The Worker and two objects: 3 requests, under a second in memory | $0.000002 |
| **Together** | **about $0.000013: Rs 0.0011**. C about Rs 0.0004, Java about Rs 0.0026 |

A lone press that wakes bench 0 also pays for the minute the bench then stays awake: about Rs 0.02.

**A month** (estimates from the same prices and 1 vCPU-second a program):

| Use | Programs | Benches | Bill |
|---|---|---|---|
| Nobody codes | 0 | none awake | nothing |
| A class practising, scattered over the month | 3,000 | bench 0, on and off | under $1: the processor time is inside the plan's 375 vCPU-minutes; what is paid is bench 0's memory for the minute it stays awake after each press |
| A lab of 60 for two hours, 30 runs each | 1,800 | bench 0, a second at times | about $0.07 (Rs 6) |
| A coding test for 5,000: 20 runs each and three questions marked on 15 tests | 115,000 | about 20 for three hours | about $4 (Rs 360); under Rs 0.08 a student |
| The same for 50,000 | 1,150,000 | about 200 | about $40 (Rs 3,600); 800 vCPU of the account's 15,000 |

The fixed cost is the $5 Workers Paid plan, which the edge service (M20c) needs at load too; 02 §15.3 already counts it.

**Against the plan until 19 Dec.** A Judge0 server of two to four cores is $24 to $48 every month, used or not, and on the morning of that test for 5,000 it has four seats where about sixty are needed. Bought as a service, the same test is about 525,000 submissions (three visible tests a press, fifteen a marked question), some $600 at the listed price.

**The proof (T5, 27 Dec 2026).** 1,000 programs in a minute and then 10,000 in five, in the six languages with three tests each, sent from the laptop: 11,002 answered rightly, none lost, none wrong; half within 0.24 s, 95 in 100 within 0.49 s, the slowest 4.5 s; 94 answers of `busy`, each asked again unseen. Five benches opened, and three of them were replaced after 2,000 programs while it ran. By Cloudflare's own figures the six minutes cost $0.051 (Rs 4.60): **Rs 0.0004 a program**, of which the processors are two thirds. With 200 marking programs waiting, a program for someone pressing Run was answered in 0.7 to 1.1 s. Ten minutes after the last run no machine was running.

## 13. Migration and rollout

1. T0's trial decided to build (its numbers: §12, `PROGRESS.md`).
2. No customer has data, and no record is rewritten: a `codeRunner` setting stored before M20d (a list of `{ key, label, runnerId }`) is read by the keys the runner has, and is stored in the new form the next time it is saved.
3. The service is deployed to the Cloudflare account. `CODE_RUNNER_URL` is changed on the server and the seeded code questions are run: every status must equal what Judge0 gave for the same code, or the difference is explained in `PROGRESS.md` (a newer compiler; a time limit measured differently).
4. Judge0's code is deleted in the adapter's commit: there is one path, not two.
5. Back out: revert the adapter's commit and point `CODE_RUNNER_URL` at Judge0 again.

## 14. Tasks

The order approved by the owner on 27 Dec 2026.

| # | Task | Files | Done when | Commit |
|---|---|---|---|---|
| T0 | Trial | a throwaway Worker and image outside the repository; numbers into `PROGRESS.md` | Done 27 Dec 2026: the sandbox starts with its limits enforced; the sizes of §12 are taken; processor time a program is measured for each language, plain and ours; waking and side-by-side timing are measured; every attack is refused after the two settings of §11 | `M20d(trial): measured` |
| T1 | Schemas and rules | `lib/schemas/runner.ts`, `lib/domain/runner.ts`, `lib/domain/code.ts` and their tests | §10's tables pass | `M20d(domain): six languages, limits, statuses, seats, open benches` |
| T2 | The image and the attack list | `runner/image/**`, `runner/checks/**` | the image builds from pinned versions and is under 300 MB packed; an accepted, a wrong, a slow and a broken program in each language give the statuses expected; the attack list passes on a deployed bench | `M20d(image): a sandbox and six languages` |
| T3 | The service | `runner/src/**`, `runner/wrangler.jsonc`, `runner/tsconfig.json`, `package.json`, `03-ENGINEERING.md` §1.2, `02-ARCHITECTURE.md` §3 | its own tests on Cloudflare's local runtime with a stand-in for the sandbox: a seat taken and freed, `busy`, `later` refused on the last seat, tests side by side, a compiled program used again, a fault destroys the container, recycling at 2,000 | `M20d(runner): benches and a desk` |
| T4 | Our side | `lib/integrations/code-runner.ts`, `lib/env.ts`, `.env.example`, `lib/data/code.ts`, the attempt segment's `actions.ts`, `worker/jobs/compute.ts`, `lib/schemas/settings.ts`, `lib/schemas/assessment.ts`, `lib/data/settings.ts`, the Settings form, the question builder, the editor, their tests, `03-ENGINEERING.md` §1.1, §4.7, §8.2, §8.4, `02-ARCHITECTURE.md` §1, §2, §12.6, §14 | a program's reply becomes today's results; `busy` is waited for; a fault throws and the hand-in is not marked; Judge0's code is gone; J6 and J7 | `M20d(lab): our own runner, six languages` |
| T5 | Deploy and proof | `tests/load/code-run.js`, `infra/README.md`, the server's settings | the README's commands deploy the image from the laptop and run the checks (the server neither builds images nor holds Cloudflare's key, so `infra/deploy.sh` is not changed); the server names the runner and runs the seeded code questions through it (§13 step 3); RUN-07 with its numbers and the bill in `PROGRESS.md` | `M20d(load): a thousand programs a minute` |

## 15. Tests

- Unit: §10's tables; the request and reply schemas refuse an expected output, an unknown language and a source over 64,000 characters.
- The service: on Cloudflare's local runtime, the sandbox replaced by a stand-in that speaks its HTTP interface.
- The image: the attack list; one accepted, one wrong, one slow and one broken program in each language.
- Integration: the adapter against a stand-in for the service (accepted, compile error, `busy` then accepted, `busy` past the wait, a fault); `gradeCode` leaves an attempt unmarked on a fault and marks it on the next try; isolation unchanged.
- Browser: `tests/e2e/code.spec.ts` against a stand-in that speaks the new contract; Settings → Coding and a SQL question in the builder.
- Load: §14 T5.

## 16. Acceptance criteria

| Id | Criterion |
|---|---|
| AC-M20d-01 | A seeded C, C++ and Java question gives the same statuses as before for an accepted, a wrong, a slow and a broken program; a JavaScript, a Python and a SQL question give the statuses their programs deserve |
| AC-M20d-02 | A program with fifteen tests is compiled once: the sandbox's count of compilations for it is one |
| AC-M20d-03 | No request to the service contains an expected output; a test proves it for `runSamples` and `gradeCode` |
| AC-M20d-04 | Ten minutes after the last run no container is running, and Cloudflare's usage for an hour with no runs is nothing |
| AC-M20d-05 | A run on a sleeping runner is answered in under 5 seconds |
| AC-M20d-06 | Every attack of §11 is refused on a deployed bench |
| AC-M20d-07 | With the sandbox made to fault, no test of the hand-in is stored as failed, and the hand-in is marked after the fault is removed |
| AC-M20d-08 | While 200 `later` programs wait, a `now` program is answered in under 5 seconds |
| AC-M20d-09 | 1,000 programs in a minute, then 10,000 in five: 95 in 100 answered within 5 seconds, none lost, none answered wrongly |
| AC-M20d-10 | Cloudflare's bill for the proof, divided by its programs, is under Rs 0.01 (the aim: Rs 0.003) |
| AC-M20d-11 | A request without the token gets 404, and no object is woken by it |
| AC-M20d-12 | A SQL answer with the right rows in another order passes where the order does not matter and fails where it does |

## 17. Validation checklist

1. As a student, run a correct C program, then one with a mistake, one that never ends and one that does not compile; read the four results.
2. Do the same in C++, Java, JavaScript and Python.
3. Answer a SQL question with a right query, a query with the rows in another order, and a query with a mistake in it.
4. Wait two minutes, run again, and count the seconds.
5. Hand in a test with a coding question; see its marks.
6. In Settings → Coding, untick Java; a new question no longer offers it.
7. In Cloudflare's dashboard, see no container running ten minutes after the last run.
8. Read the attack list's result, the load proof's numbers and the bill in `PROGRESS.md`.

## 18. Risks

| Risk | Cover |
|---|---|
| The scheduling policy the design uses is in public beta; the older one ends on 31 Dec 2026 | T0 ran the whole design on it. The contract of §9 is ours: the same image behind the same adapter runs on any Linux machine, and that is the fallback |
| A fault in the sandbox lets a program out | Three walls and two settings of ours (§11); the attack list on the real processor type before every image; a monthly rebuild; a bench recycled on any fault. What is reachable from inside is other runs on one bench, not our systems |
| A newer release of the sandbox changes what its filter leaves open | The attack list is run against every image; the version is pinned with its checksum |
| The first start on a machine that has not the image takes many seconds | A smaller image (T2); a deploy wakes bench 0 once; if T5 shows waiting when a large test begins, benches are woken a minute before it (§3) |
| Benches land far from India | T0: Singapore for a call from Mumbai, 0.11 s there and back. A run is a second or two of work |
| A compiler newer than Judge0's gives a different result for the same code | No customer has marks from the old one. §13 step 3 compares the seeded questions and records every difference |
| A question written for MySQL does not run on SQLite | The builder's **Run** shows SQLite's message before the test is given; the dialect is named in Settings |
| Cloudflare is down or refuses new containers | A run says "busy"; hand-ins wait in the queue and are marked later; no mark is invented (RUN-05) |
| Someone finds the service's address | It answers 404 without the token, and has no page |
| A second thing to deploy and watch | One Worker; `infra/deploy.sh` deploys it; its errors go to the alert M19b sets up |

## 19. Open questions

| Id | Question | For | Recommendation | Blocks |
|---|---|---|---|---|
| Q1 | The Workers Paid plan ($5 a month) on the Cloudflare account, and a token that may deploy Workers and containers there | @owner | Settled: the plan is on, and the laptop's token deployed the trial (27 Dec 2026) | — |
| Q2 | A Docker-compatible engine on the laptop (Colima is free), to build the image | @owner | Settled 27 Dec 2026: yes; Colima and Docker's command are installed | — |
| Q3 | Python and JavaScript beside C, C++ and Java? | @owner | Settled 27 Dec 2026: "Add python and other all languages aswell": six, with SQL (RUN-08) | — |
| Q4 | When two tests of a program have run out of time, are the rest marked "time limit" without being run? | @owner | Settled 27 Dec 2026: no, every test runs | — |
| Q5 | Show "memory limit" as a result of its own? | @owner | Later, with the wording on the three screens that show a status | — |
| Q6 | Is a size of 1 GiB a vCPU accepted? | @dev | Settled in T0: every size tried was taken, down to 4 processors with 1 GiB | — |
| Q7 | How much memory the JVM needs beyond a question's limit | @dev | Settled in T0: 16 to 24 MB measured, and a 64 MB stack: 128,000 KB (§10.1) | — |
| Q8 | Wake benches a minute before a booked coding test opens? | @dev | Only if T5 shows waiting at its start (§3) | — |
