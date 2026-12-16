import { z } from 'zod';

// M19 (WSP-02, WSP-04, WSP-05): the limits of a workspace, its memberships and its roles.

export const WORKSPACE_STATUSES = ['active', 'suspended'] as const;
export const MEMBERSHIP_STATUSES = ['active', 'suspended'] as const;
// M19 T7b (LRN-05): who becomes a student by signing in at the workspace's address: anyone, or only people it added.
export const JOINING = ['anyone', 'added'] as const;
export type Joining = (typeof JOINING)[number];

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

// Words a workspace's address may not be (M19 §10.1): the platform's own pages and names; from T7b, as the address is a
// web address, names the platform's own services may need, and bodies a student might take a page for. Only the whole
// address counts: `neet-physics` is free.
export const RESERVED_SLUGS: ReadonlySet<string> = new Set(
  [
    'about admin api app assets auth blog cdn dashboard docs help home learning login mail platform pricing privacy',
    'people settings signup static status support switch terms www aaksharkul devsomeware',
    'account accounts beta billing checkout customers demo dev edge files hop id imap live livekit marketplace media mx',
    'ns1 ns2 origin pay payments pop ftp sandbox secure sign-in site sites smtp sso staging stun test turn video',
    'aiims bank cbse cisce gate gov iit india jee nata neet nit nta razorpay rbi sbi ssc ugc uidai upi upsc',
  ].flatMap((words) => words.split(' ')),
);

// M19 (WSP-02): a workspace is made with one field, its name.
export const CreateWorkspaceInput = z.object({
  name: z
    .string()
    .trim()
    .min(WORKSPACE_LIMITS.nameMin, `Use at least ${WORKSPACE_LIMITS.nameMin} characters.`)
    .max(WORKSPACE_LIMITS.nameMax, `Use at most ${WORKSPACE_LIMITS.nameMax} characters.`),
});
