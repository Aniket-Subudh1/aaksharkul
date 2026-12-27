<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Aaksharkul · Rules for AI agents

This file is the canonical instruction set for every coding agent (Claude Code, Codex, Cursor, Copilot, Gemini, Jules) and every person who writes code here. `CLAUDE.md` imports it. If any tool-specific rule file disagrees with this one, this one wins.

Aaksharkul is a learning platform for teachers who sell courses, coaching institutes and universities, each in its own workspace (`docs/01-PRODUCT.md`). Its outputs are marks, attendance, grade sheets, certificates, invoices and payouts. A defect here is not a bad user experience: it is a wrong mark on a student's record, a rupee in the wrong account, or one customer's data shown to another.

## Before you write a single line

1. Read `docs/00-START-HERE.md` (reading order, milestone map, definition of done).
2. Read `docs/01-PRODUCT.md` (what the owner decided and what is in scope) and `docs/02-ARCHITECTURE.md`.
3. Read `docs/03-ENGINEERING.md` §2 (the laws in detail) and `docs/04-UX.md` in full. Both are enforced in review.
4. Read the milestone file you were assigned in `docs/milestones/` and every section it cites.
5. Check `docs/PROGRESS.md`: the milestone's prerequisites are done and no open question blocks your task.

If you were handed only a milestone file, stop and read the rest first. Building from a task list without the architecture produces exactly the confident, wrong code these documents exist to prevent.

---

## The nine laws that are never bent

### 1 · Never invent scope
Build only the requirement ids listed in your milestone (`docs/01-PRODUCT.md` §12). **Must** and **Should** items are built; **Could** items wait for the owner's written approval in `docs/PROGRESS.md`. The out-of-scope list in `docs/01-PRODUCT.md` §10.2 holds until the owner changes it. No feature is built "just in case", and nothing is built for one customer only: a customer's need becomes a setting or a module any workspace can have.

### 2 · Never invent an API
Every library call must match the installed version. Versions are pinned in `docs/03-ENGINEERING.md` §1. Before using a library API you have not used in this repo, read its types or README in `node_modules/<pkg>/`. For Next.js read `node_modules/next/dist/docs/`. If the docs and your memory disagree, the installed docs win. A vendor's behaviour or price you cannot check is marked unverified, never assumed.

### 3 · Write the least code that fully works
The best code is the code not written. Use the platform (HTML forms, Server Components, Server Actions, native `<dialog>`/`<details>`, `Intl`) before a library; use an installed library before writing your own. No speculative abstraction, no wrapper that only forwards, no "utils" file, no barrel `index.ts`. Details: `docs/03-ENGINEERING.md` §2.1–§2.2.

### 4 · A shared component must already be shared
The UI is built from **shadcn/ui** primitives vendored in `components/ui/` at a pinned version (`docs/03-ENGINEERING.md` §6.3); a primitive is added only in the commit that first uses it, never restyled per page, and never replaced by a hand-made look-alike. An app component lives in `components/` only if it is in the inventory (`docs/03-ENGINEERING.md` §6.4) **and** is used by two or more routes, or it is a required client boundary listed there. Everything else is written inline in the page that uses it.

### 5 · Build for a million learners from the first line
Every tenant-owned record carries `workspaceId`, and every query runs inside a workspace; a query with no workspace in scope fails (`docs/02-ARCHITECTURE.md` §7). Every list is paginated (at most 100 a page) and backed by a declared index. No unbounded array in a document. No file bytes pass through Next.js: uploads and downloads use presigned URLs. Anything slower than about a second, or that fans out over many people, runs in the worker. The web process is stateless. Records are never cached, and nothing about one person is ever served from the CDN; the rendering rules of `docs/02-ARCHITECTURE.md` §6 apply to every screen.

### 6 · Authorize at the data, never at the screen
Every Server Action, route handler and DAL function checks the session, the viewer's permission in the active workspace and their right to the specific record (`docs/02-ARCHITECTURE.md` §9). Hiding a button is not authorization. Secrets live only in server environment variables; nothing sensitive is ever `NEXT_PUBLIC_`. Answer keys and hidden test cases never reach the browser. Details: `docs/03-ENGINEERING.md` §5.

### 7 · Marks and money are sacred
- Every calculation that produces a mark, percentage, grade, attendance status, attainment level, completion or amount of money is a **pure function** in `lib/domain/`, with hand-worked test vectors in the test file beside it.
- AI may **suggest** (outcome tags, thinking levels, explanations, draft questions). AI never writes a mark, an attendance record or a grade, and a suggestion is applied only by a person's explicit action.
- Every change to a mark, attendance record, scheme, lock, order, earning or payout is written to the audit log.
- Locked marks are immutable; unlocking needs a reason. Money is integer paise, and the earnings ledger is append-only: a correction is a new line.

### 8 · Vendors stay behind adapters
Only `lib/integrations/<name>.ts` may import a vendor SDK or call a vendor API (storage, mail, push, LiveKit, the code runner, GitHub, AI, payments, the CDN, the edge service). The service in `edge/` runs on Cloudflare by design and is reached only through `lib/integrations/edge.ts`. The code runner in `runner/` (M20d) runs there too and is reached only through `lib/integrations/code-runner.ts`. If a vendor quirk forces a change anywhere else, the adapter's interface is wrong: **stop and report it** rather than special-casing.

### 9 · Every screen follows the UX rules
`docs/04-UX.md` is binding: details are read-only until **Edit** is pressed; new and edit open a modal, not a page; a row opens its details in a side panel; the control fits the data and pills are never controls; the main information and button are visible without scrolling. A milestone names each screen's pattern and each field's control; a screen that breaks a rule is not merged. New looks are shown to the owner as a mock-up before they are built, and the menu and header are not restyled without his word.

---

## Do not generate filler

This codebase is handed over to other teams. Every file must earn its place.

**Never produce:**
- A `TODO`, a `FIXME`, a stub, or a function that returns placeholder data
- A file the milestone did not ask for
- A wrapper that only forwards to another function or component
- A comment restating what the next line does, or citing a document section that may change
- A `try/catch` that swallows an error and continues
- An `any`, a non-null `!`, `@ts-ignore`, `@ts-expect-error`, or an `as` cast outside the boundaries in `docs/03-ENGINEERING.md` §2.4
- A dependency not in `docs/03-ENGINEERING.md` §1 (to add one, record the reason there in the same commit)
- Seed or mock data presented as real output, or anything naming a real customer
- A claim of verification you did not perform

**If you cannot complete something, leave it out and say so in your report.** An honest gap is fixable in ten minutes; a plausible-looking stub survives to production.

---

## Build order, always

**Database → backend → frontend.** Within a milestone, follow the task order in the milestone file. It is a dependency order, not a preference. The frontend is written last, against DAL functions and actions that already exist and already pass their tests.

## Layer rules (enforced in review)

| Layer | Path | May import | Must not |
|---|---|---|---|
| Schemas | `lib/schemas/` | `zod` only | anything else |
| Domain (pure) | `lib/domain/` | `lib/schemas` types | I/O, `Date.now()`, `Math.random()`, `process.env` |
| Tenancy | `lib/tenancy.ts` | `node:async_hooks` | anything else |
| Models | `lib/models/` | `mongoose`, `lib/schemas`, `lib/tenancy` | business logic |
| Integrations | `lib/integrations/<name>.ts` | its vendor SDK, `lib/env`, `lib/log` | models, DAL |
| DAL | `lib/data/` | models, domain, integrations, auth, tenancy | `next/navigation` redirects other than `notFound`/`redirect('/login')` |
| Actions | `app/**/actions.ts` | `lib/action`, DAL, models, domain, queue | rendering |
| Routes/UI | `app/**`, `components/**` | DAL, actions, components | models, integrations (but `lib/integrations/payments-browser.ts`, from `components/pay-button.tsx` alone), vendor SDKs |
| Worker | `worker/` | models, domain, integrations, DAL internals, tenancy, `lib/queue`, `lib/auth/tokens`, `lib/auth/address`, `lib/auth/meeting-link` | `app/`, `components/`, `next/*` |
| Edge (M20c) | `edge/` | `lib/schemas`, `lib/domain`, Cloudflare's Workers runtime | everything else of ours, Node-only modules, an answer key |
| Runner (M20d) | `runner/` | `lib/schemas`, `lib/domain`, Cloudflare's Workers runtime | everything else of ours, Node-only modules, an expected output |

## Contracts

`lib/schemas/` and `lib/models/` are the truth; `docs/02-ARCHITECTURE.md` and `docs/03-ENGINEERING.md` §4 describe them. To change one: edit the schema or model, update every caller and test, update the document that describes it **in the same commit**, and note the change in `docs/PROGRESS.md`. The document and the code must never disagree: the next agent reads the document.

## Reporting

Every task ends with an entry in `docs/PROGRESS.md` under its headings: **Created · Not done · Assumptions · Open questions · Verification**. List every file created or changed, every assumption the documents did not settle, and the exact commands you ran with their results. A person then walks the milestone's validation checklist. Your report is a claim; their walkthrough is the verification. Write it to help them, not to look complete.

## Commits

One commit per task, on `main`. No co-author or tool attribution lines. Format:

```
<milestone>(<area>): <what changed>

<why, if not obvious>

Refs: WSP-07, WSP-08
```

Example:

```
M19(tenancy): run every query inside a workspace

One plugin adds workspaceId to every query and fails when no workspace is
in scope; the two $lookup stages and the counts without a filter are fixed
by hand.

Refs: WSP-07, WSP-08
```

Never commit `.env*`, a secret, `node_modules`, uploaded files, or a fixture with real people's data. Nothing is pushed until the owner asks: a push to `main` redeploys the test server.

## Deploying

When the owner says "deploy", follow `infra/README.md` → Deploying: the checks, `git push origin main`, then the
server's deploy log until it says `deployed <commit>`. The servers and how to reach them are in `infra/servers.local.md`
(on the owner's laptop only). Live classes and their relay run on a server of their own (`--live`).

## When you are unsure

**Ask. Do not guess.** Record the question in the Open questions table in `docs/PROGRESS.md`, tag it `@owner` (the owner decides) or `@dev`, and continue with the parts that are not blocked. A question raised early costs a message; a wrong assumption costs a customer's marks or money.
