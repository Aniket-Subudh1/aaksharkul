# Multi-tenant architecture, roles and entitlements

Researched 16 Dec 2026. Opinion is marked as opinion; counts marked measured came from this repository on that date.

"From memory" means the claim was not re-fetched during the research session. Measured counts come from grepping `lib`, `app` and `worker`, tests excluded.

**Bottom line:** the evidence supports reshaping, not rewriting. Keep MongoDB with shared collections and a `workspaceId`, enforce the tenant filter centrally, use in-database roles and memberships, and keep a workspace-to-deployment map so a large university can later get its own database. Neither a Zanzibar-style engine nor a PostgreSQL migration is justified at this stage.

## 1. Tenant isolation models

- **Definitions:** silo is dedicated resources per tenant, pool is shared, and bridge mixes them per service. Even a silo "still relies on a shared identity, onboarding, and operational experience". [AWS SaaS Lens, undated, fetched 16 Dec 2026](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/silo-pool-and-bridge-models.html)
- **Design principles:** "Bind user identity to tenant identity", "Limit developer awareness of multi-tenant concepts", "Create tenant-aware operational views" and "Measure the cost impact of individual tenants". [SaaS Lens, undated, fetched 16 Dec 2026](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/general-design-principles.html)
- **Azure on cost versus isolation:** isolation is a spectrum. Fully shared is cheapest, but isolation then rests on application code and a tenant id, and a large tenant's heavy query "might affect other tenants". [Microsoft Learn, updated 16 Nov 2026](https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/tenancy-models)
- **Azure on hybrids:** "vertically partitioned" means mostly shared plus dedicated deployments for some tenants; "your codebase needs to be designed to support both". Keep a tenant-to-deployment map and "test your isolation model". [Microsoft Learn, updated 16 Nov 2026](https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/tenancy-models)
- **MongoDB's own guidance:** one database per tenant suits "a small and stable number (up to a few hundred) tenants". For "an indefinitely growing number of tenants" use shared collections with `tenantId`. "Avoid putting all tenants with their own collections into a single database." [Atlas docs, undated, © 2026](https://www.mongodb.com/docs/atlas/build-multi-tenant-arch/)
- **Notion:** partitioned by workspace ID because "users typically query data within a single workspace"; 480 logical shards on 32 databases. Their regret: "we waited until our existing database was heavily strained". [Notion, 6 Oct 2021](https://www.notion.com/blog/sharding-postgres-at-notion)
- **Noisy neighbours:** per-customer quotas mean overload "only delivers error responses to misbehaving customers", and criticality levels let batch work be shed first. [Google SRE Book, ch. 21](https://sre.google/sre-book/handling-overload/)
- **Golding (O'Reilly, 2024):** splits a control plane (onboarding, identity, tenant management, billing, metrics) from the application plane, with a tiering section. Only the table of contents was verified (ch. 4 "Onboarding and Identity", ch. 7 "Building Multi-Tenant Services"). [O'Reilly, 2024](https://www.oreilly.com/library/view/building-multi-tenant-saas/9781098140632/)
- **DDIA 2nd edition (Feb 2026):** ch. 7 "Sharding" reportedly adds "Sharding for Multitenancy"; this is confirmed only by third-party notes. [O'Reilly, Feb 2026](https://www.oreilly.com/library/view/designing-data-intensive-applications/9781098119058/ch07.html)
- **Inference:** thousands of small workspaces plus a few 30,000-student ones is the pool-with-tiering case.

## 2. MongoDB specifics

- **Collection limits:** "Cluster performance might degrade once the combined number of collections and indexes reaches beyond 100,000." [MongoDB FAQ, 9.0 docs, fetched 16 Dec 2026](https://www.mongodb.com/docs/manual/faq/storage/) A MongoDB developer article says 10,000 collections per replica set (search snippet only; the direct fetch returned 404). [MongoDB, undated](https://www.mongodb.com/developer/products/mongodb/schema-design-anti-pattern-massive-number-collections/)
- **What that means here (inference):** 38 collections per workspace passes 10,000 at about 263 workspaces. So database-per-tenant cannot be the default; it can be the exception for a few universities.
- **Mongoose and tenancy:** its only multi-tenant guidance assumes a database per tenant (`useDb`, or a pool per tenant limited by connection caps). There is no built-in shared-collection filter. [Mongoose docs v9.13.6, fetched 16 Dec 2026](https://mongoosejs.com/docs/connections.html)
- **Hooks exist for central enforcement:** query middleware covers `find`, `findOne`, `countDocuments`, `distinct`, `estimatedDocumentCount`, `findOneAndUpdate`, `updateMany` and `deleteMany`. There is also `aggregate` middleware, and model middleware for `bulkWrite` and `insertMany`. `doc.deleteOne()` does not fire the query hook. [Mongoose docs v9.13.6; installed 9.11.1, fetched 16 Dec 2026](https://mongoosejs.com/docs/middleware.html)
- **Pitfalls sized against this repo (measured):**

  | Call | Sites | Concern |
  |---|---|---|
  | `findById` | 206 | Covered by the `findOne` hook (from memory) |
  | `countDocuments` | 87 | Covered by query hook |
  | `.aggregate` | 56 | Hook can prepend `$match` |
  | `connection.transaction` | 54 | Context must survive the callback |
  | `distinct` | 31 | Covered by query hook |
  | `updateMany` | 19 | Covered by query hook |
  | `bulkWrite` | 17 | Each operation must be rewritten |
  | `estimatedDocumentCount` | 16 | Takes no filter (from memory); replace |
  | `insertMany` | 7 | Must stamp `workspaceId` |
  | `$lookup` | 2 | Foreign collection is not filtered; fix by hand |
  | Raw collection access | 0 | None to fix |

- **Existing precedent:** `AsyncLocalStorage` is already used in `lib/action.ts`.
- **Sharding later:** zone ranges need the zone field as the shard-key prefix. A hashed field loses predictable routing, and documents matching no zone can land on any shard. [MongoDB manual, fetched 16 Dec 2026](https://www.mongodb.com/docs/manual/core/zone-sharding/) Inference: use `{workspaceId, _id}`, unhashed.
- **PostgreSQL row-level security, honestly:** it gives a database-enforced backstop, which MongoDB lacks ("You must manage security at the application level", Atlas page above). It also has 16 documented footguns, among them:
  - table owners bypass it without `FORCE`;
  - poolers share one role, so context must be set per transaction;
  - non-`LEAKPROOF` functions block index use;
  - global unique constraints leak existence across tenants;
  - blocked writes "quietly affect 0" rows.

  [Bytebase, 5 Sep 2025](https://www.bytebase.com/blog/postgres-row-level-security-footguns/)
- **Verdict (opinion):** a migration rewrites about 1,150 call sites and still needs the same per-request tenant context. It is not justified now.

## 3. Authorization for custom roles

- **Zanzibar's scale:** "trillions of access control lists", "millions of authorization requests per second", p95 under 10 ms. [USENIX ATC 2019](https://research.google/pubs/zanzibar-googles-consistent-global-authorization-system/) That is orders of magnitude beyond this product.
- **OpenFGA running cost:** it needs its own datastore, "used exclusively for OpenFGA" and co-located. Caching "will increase the staleness". [OpenFGA docs, fetched 16 Dec 2026](https://openfga.dev/docs/best-practices/running-in-production) Inference: one more service, one more database and dual-written tuples.
- **OpenFGA custom roles:** user-defined roles are modelled as their own `role` type with assignees, then tied to permissions on objects. [OpenFGA docs, fetched 16 Dec 2026](https://openfga.dev/docs/modeling/custom-roles)
- **Figma:** evaluated Zanzibar, OPA and Oso; "none really got to the core". They built policies-as-data over their own database. Permission checks had been about 20% of database load. [Figma, 13 Mar 2024](https://www.figma.com/blog/how-we-rolled-out-our-own-permissions-dsl-at-figma/)
- **GitHub:** a custom role is an inherited base role plus additional fine-grained permissions. The cap is 20 per organisation, "roles and permissions are additive", and it is Enterprise-only. [GitHub Docs, fetched 16 Dec 2026](https://docs.github.com/en/enterprise-cloud@latest/organizations/managing-user-access-to-your-organizations-repositories/managing-repository-roles/about-custom-repository-roles)
- **Linear:** fixed roles (owner, admin, team owner, member, guest). Guests see only teams they are added to; there are no custom roles. [Linear docs, fetched 16 Dec 2026](https://linear.app/docs/members-roles)
- **Canvas:** account-level and course-level roles; custom roles inherit from a base role and sub-accounts inherit downward. [Instructure, via search summary, 16 Dec 2026](https://developerdocs.instructure.com/services/canvas/resources/roles)
- **Moodle:** capabilities crossed with a context hierarchy, with overrides and a non-overridable PROHIBIT. [Moodle docs, via search summary, 16 Dec 2026](https://docs.moodle.org/en/Override_roles) Opinion: this is the complexity to avoid.
- **Next.js (installed 16.4.6):** recommends a data access layer for authorization. "Always verify authentication and authorization inside each Server Function rather than relying on Proxy alone." React `cache()` dedupes only within a render pass. See `node_modules/next/dist/docs/01-app/02-guides/data-security.md`, `node_modules/next/dist/docs/01-app/02-guides/authentication.md` and `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md`.
- **Recommended model (opinion):**
  - Permissions are `resource.action` strings fixed in code, grouped by module.
  - `Role` is `{workspaceId, name, baseRole, permissions[]}`.
  - `Membership` is `{userId, workspaceId, roleIds[], scope}`, where scope is the whole workspace or named units or courses. A department head is a scoped membership, not a new role.
  - Grants are additive with no deny rules, and custom roles are capped. This follows GitHub and avoids role explosion.
  - One `can(viewer, permission, record)` replaces the `viewer.roles.includes(...)` checks in `lib/auth/access.ts`.

## 4. Identity across tenants

- **Slack's lesson:** it began with "each user belonged to a single workspace" and workspace ids in session tokens. It later re-architected to an org-wide view, with explicit workspace selection per API and cross-workspace queries capped at 50 workspaces. [Slack Engineering, 31 Jul 2024](https://slack.engineering/unified-grid-how-we-re-architected-slack-for-our-largest-customers/) Inference: start with one global account plus memberships, and take the active workspace from the URL, not the session.
- **Moodle Workplace:** users have a main tenant plus secondary tenants, and a "Shared space" for cross-tenant courses. [Moodle docs, via search summary, 16 Dec 2026](https://docs.moodle.org/en/Multi-tenancy)
- **Tenant resolution in Next.js:** the official guide only links to the Platforms starter. [Next.js guide, 15 Apr 2025](https://nextjs.org/docs/app/guides/multi-tenant) The starter uses Next.js 16 and `proxy.ts` subdomain detection with wildcard DNS. [vercel/platforms, fetched 16 Dec 2026](https://github.com/vercel/platforms) Proxy runs on the Node runtime and should read only the cookie, with no database checks (`node_modules/next/dist/docs/01-app/02-guides/authentication.md`).
- **Cookies (opinion, from memory):** one cookie spans subdomains via the `Domain` attribute but cannot span custom domains. Path-based `/w/[slug]` first keeps today's iron-session cookie unchanged; subdomains and custom domains can come later as an entitlement.
- **Impersonation:** keep the actor distinct from the subject (RFC 8693 `act`). Log a start event with admin, target, tenant and reason; use short sessions with no refresh; show a banner; suppress user-facing notifications. [WorkOS, via search summary, 16 Dec 2026](https://workos.com/blog/support-impersonation-delegated-sessions) Inference: add an actor id to the session and to every audit row.

## 5. Entitlements

- **Stripe:** features carry a `lookup_key` and attach to products. Changes arrive as `entitlements.active_entitlement_summary.updated`. "We recommend you persist these entitlements internally for faster resolution." [Stripe docs, fetched 16 Dec 2026](https://docs.stripe.com/billing/entitlements)
- **AWS:** "Support one-off requirements through global customization", meaning configuration options available to any customer rather than forks. [SaaS Lens, undated, fetched 16 Dec 2026](https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/general-design-principles.html)
- **Moodle Workplace:** tenant-aware settings are either the site value, admin-only override, or tenant-admin override. [Moodle docs, via search summary, 16 Dec 2026](https://docs.moodle.org/en/Multi-tenancy_Configuration)
- **Opinion:** a plan is a set of module keys, and workspace entitlements are the plan plus overrides, stored on the workspace. One `requireModule()` gates the data layer, and the same key filters navigation and worker processors. Keep entitlements, permissions and release flags as three separate things.

## 6. Scale and cost

- **Queues:** the open-source BullMQ limiter "is global"; group keys were removed in 3.0. [BullMQ docs, fetched 16 Dec 2026](https://docs.bullmq.io/guide/rate-limiting) Round-robin groups per tenant are in the Pro package. [BullMQ Pro, fetched 16 Dec 2026](https://docs.bullmq.io/bullmq-pro/groups) Opinion: without Pro, use per-tier queues plus per-workspace counters at enqueue.
- **Search:** co-located Atlas Search is positioned for under 2M documents and 10 GB; production wants at least two dedicated Search Nodes. On Community Edition "you install, configure, and operate mongot yourself". [Atlas docs, fetched 16 Dec 2026](https://www.mongodb.com/docs/atlas/atlas-search/about/deployment-options/) The repo runs self-hosted `mongo:8.0` (`docs/03-ENGINEERING.md` §1).
- **Meilisearch:** tenant tokens embed filters, but "only restrict the search endpoint". [Meilisearch docs, fetched 16 Dec 2026](https://www.meilisearch.com/docs/learn/security/multitenancy_tenant_tokens) Opinion: a public catalogue is small, so one Meilisearch or Typesense node is enough.
- **Zero-downtime migration:** dual write, switch reads, switch writes, remove old data. [Stripe, 2 Feb 2017](https://stripe.com/blog/online-migrations)

## 7. Target architecture and ordered migration (opinion)

1. **Control plane:** add `Workspace` (type, plan, entitlements, deployment id), `Role` and `Membership` collections and a platform-admin flag. Backfill one default workspace.
2. **Tenant key:** add `workspaceId` to every tenant-owned model, backfill, then make it required. Rebuild the 33 unique indexes and list indexes with `workspaceId` leading.
3. **Central enforcement:** carry `{userId, workspaceId, actorId}` in `AsyncLocalStorage`, set in `lib/action.ts`, the data-layer entry and the worker job wrapper. Add a global Mongoose plugin that fails closed with no context, plus an explicit, audited platform escape.
4. **Hand fixes:** 56 aggregates, 2 `$lookup`, 16 `estimatedDocumentCount`, 17 `bulkWrite`, 7 `insertMany`. Add a two-workspace leak test for every data-layer function.
5. **Permissions:** move the fixed roles to `can()` over system-role templates, with scopes replacing `departmentId` and `schoolId`.
6. **Entitlements and navigation,** then workspace in the URL.
7. **Platform-level collections:** enrolments for "My learning" and marketplace listings, keyed by user and outside the tenant filter.
8. **Later:** shard on `workspaceId`, a dedicated database for a large university, SSO.

**Main risks:**

- A code path the plugin does not see leaks across tenants.
- Cache tags and cached functions that lack `workspaceId` in their key.
- The unique-index rebuild on live data.
- Request context lost inside transactions or worker jobs.

## Conflicts and gaps

- **Conflicting MongoDB limits:** 10,000 collections (developer article), 100,000 collections plus indexes (FAQ), and "less than 1000 data files … per node" (Atlas multi-tenant page). The last looks out of line; verify before quoting.
- **Moodle Workplace:** older pages say one tenant per user; newer pages describe secondary tenants.
- **Not researched:** Google Cloud guidance, Shopify and Atlassian plan models, SAML/OIDC, read/write separation, observability pricing, Notion's guest model, and Cedar, Oso, Casbin, Permify and Keto beyond vendor comparisons.
- **CASL:** the docs page would not load, so nothing here is verified. From memory, it converts rules into Mongo query conditions.
- **Books:** Golding and DDIA were verified only at table-of-contents level, with no chapter text.
- **Missing sources:** the AWS RLS guidance page returned 404. No primary source was found for AsyncLocalStorage-based tenant scoping in Mongoose; that design is inference from the hook list.
