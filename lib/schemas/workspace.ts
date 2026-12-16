import { z } from 'zod';

// M19 (WSP-02, WSP-04, WSP-05): the limits of a workspace, its memberships and its roles.

export const WORKSPACE_STATUSES = ['active', 'suspended'] as const;
export const MEMBERSHIP_STATUSES = ['active', 'suspended'] as const;

export const WORKSPACE_LIMITS = {
  nameMin: 2,
  nameMax: 80,
  slugMin: 3,
  slugMax: 40,
  suspendedReason: 500,
  // Roles one person holds in a workspace.
  rolesPerMember: 5,
  // Custom roles a workspace may write, beside its presets (01 §7.3; GitHub caps them at 20 too).
  customRoles: 20,
  roleNameMin: 2,
  roleNameMax: 40,
  roleLine: 120,
  // Schools, departments or batches one membership is limited to (01 §7.4).
  scopeIds: 20,
} as const;

// Lowercase letters and digits, single hyphens inside: `asha-physics`, never `-asha` or `asha-`.
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Words a workspace's address may not be: the platform's own pages and names (M19 §10.1).
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'about',
  'admin',
  'api',
  'app',
  'assets',
  'auth',
  'blog',
  'cdn',
  'dashboard',
  'docs',
  'help',
  'home',
  'learning',
  'login',
  'mail',
  'platform',
  'pricing',
  'privacy',
  'people',
  'settings',
  'signup',
  'static',
  'status',
  'support',
  'switch',
  'terms',
  'www',
  'aaksharkul',
  'devsomeware',
]);

// M19 (WSP-02): a workspace is made with one field, its name.
export const CreateWorkspaceInput = z.object({
  name: z
    .string()
    .trim()
    .min(WORKSPACE_LIMITS.nameMin, `Use at least ${WORKSPACE_LIMITS.nameMin} characters.`)
    .max(WORKSPACE_LIMITS.nameMax, `Use at most ${WORKSPACE_LIMITS.nameMax} characters.`),
});
