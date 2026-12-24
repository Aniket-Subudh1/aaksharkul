# Aaksharkul

A learning platform for three kinds of customer, each in its own workspace: a teacher who teaches and sells courses, a coaching or training institute, and a university or college. Courses, video lessons, live classes, quizzes, assignments and tests for everyone; selling, batches, academic structure, internal marks, outcomes and the rest as modules a workspace has or does not have. Published by Devsomeware Private Limited.

**Status:** the first build (October to December 2026) served one university. Since 16 Dec 2026 it is being reshaped into the product, milestones M19 to M26. See `docs/PROGRESS.md`.

## Stack

Next.js 16.4 (App Router, Cache Components) · React 19.3 · TypeScript · Tailwind CSS 4 with shadcn/ui · MongoDB 8 (Mongoose 9) · Redis 8 with BullMQ · Cloudflare R2 through the S3 API · self-hosted LiveKit · Judge0 CE · Vitest · Playwright · k6. Exact versions and reasons: `docs/03-ENGINEERING.md` §1.

## For AI coding agents and developers

Start with **`AGENTS.md`**, then **`docs/00-START-HERE.md`**.

| Document | What it holds |
|---|---|
| `docs/01-PRODUCT.md` | What the product is, the owner's requests and decisions, customers, modules, roles, selling, scope, roadmap, requirement register |
| `docs/02-ARCHITECTURE.md` | Processes, layout, request flows, rendering and caching, tenancy, identity, authorization, modules, jobs, video and live, money, integrations, hosting and cost, decisions |
| `docs/03-ENGINEERING.md` | Stack, laws, patterns to copy, contracts, security, UI, testing, operations |
| `docs/04-UX.md` | The UX rules every screen follows |
| `docs/milestones/` | M19 to M26: goal, grounding, data, screens, server, tasks, tests, acceptance criteria |
| `docs/research/` | The research of 16 Dec 2026 behind the product: six notes and a report |
| `docs/PROGRESS.md` | Status, open questions, assumptions and the log of every task |

## Local development

Requires Node.js 24 (at least 22.13) and Docker.

```bash
npm ci
docker compose up -d            # MongoDB (replica set), Redis, RustFS (S3), Mailpit, LiveKit
cp .env.example .env.local      # set SESSION_PASSWORD: openssl rand -base64 32
npm run db:indexes
npm run dev                     # web on http://localhost:3000
npm run worker:dev              # background jobs (second terminal)
npm run admin:create -- --email you@example.com --name "Your Name"   # an admin of the only workspace (or --workspace <address>); prints a set-password link
```

Open the printed link (the same invitation arrives in Mailpit) to set your password. `/api/health` reports MongoDB and Redis.

Checks: `npm run check` (lint, types, unit) · `npm run test:integration` (Redis on 6379) · `npm run test:edge` · `npm run build:e2e && npm run test:e2e` (needs `.env.e2e`; `docs/03-ENGINEERING.md` §7).

Mail: http://localhost:8025 · Object storage console: http://localhost:9001
