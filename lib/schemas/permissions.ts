import type { ModuleKey, WorkspaceKind } from '@/lib/schemas/modules';

// M19 (WSP-05): what a role may let a person do in a workspace, grouped by module, with the words on screen
// (01 §7.2). A permission of a module that is off has no effect. What a person may do inside one course comes from
// the course (its teachers, assistants and enrolled students), not from these.
export const PERMISSIONS = {
  'workspace.settings': { module: 'core', label: "Change the workspace's name, logo and settings" },
  'members.view': { module: 'core', label: 'See people and their enrolments' },
  'members.manage': { module: 'core', label: 'Invite, remove and change people' },
  'members.reset': { module: 'core', label: 'Send someone a password reset link' },
  'roles.manage': { module: 'core', label: 'Create and change roles' },
  'audit.view': { module: 'core', label: 'See the activity log' },
  'courses.create': { module: 'core', label: 'Create courses and teach them' },
  'courses.manage': { module: 'core', label: 'Run every course: change it, choose its teachers, enrol students' },
  'courses.view': { module: 'core', label: 'See every course and its records without changing them' },
  'reports.view': { module: 'core', label: "See the workspace's reports" },
  'meetings.host': { module: 'live', label: 'Host meetings' },
  'tests.create': { module: 'tests', label: 'Create tests and share them' },
  'store.manage': { module: 'store', label: 'Set prices, coupons and course pages' },
  'store.sales': { module: 'store', label: 'See sales and earnings' },
  'store.payouts': { module: 'store', label: 'Change the bank account that payouts go to' },
  'batches.manage': { module: 'batches', label: 'Create batches and add students to them' },
  'structure.manage': { module: 'structure', label: 'Change schools, departments, programmes and terms' },
  'evaluation.manage': {
    module: 'evaluation',
    label: 'Set the marking policy, lock and unlock marks, exchange marks, publish grade sheets',
  },
  'evaluation.view': { module: 'evaluation', label: 'See internal marks and grade sheets' },
  'outcomes.manage': { module: 'outcomes', label: 'Set programme outcomes and see attainment' },
  'engagement.view': { module: 'engagement', label: 'See engagement scores' },
  'site.manage': { module: 'site', label: "Set the workspace's own address and build its site" },
} as const satisfies Record<string, { module: ModuleKey; label: string }>;
export type Permission = keyof typeof PERMISSIONS;
export const isPermission = (key: string): key is Permission => key in PERMISSIONS;
export const PERMISSION_KEYS: readonly Permission[] = Object.keys(PERMISSIONS).filter(isPermission);

export const PRESET_KEYS = ['owner', 'admin', 'teacher', 'assistant', 'student', 'support', 'dean', 'hod'] as const;
export type PresetKey = (typeof PRESET_KEYS)[number];

// The roles every workspace of a kind starts with (01 §7.3). They cannot be changed; a custom role starts as a copy
// of one. A preset's permissions live here, not in its stored role, so a preset follows the code when it changes.
export const PRESETS: Record<
  PresetKey,
  {
    name: string;
    line: string;
    kinds: readonly WorkspaceKind[];
    permissions: readonly Permission[] | 'all' | 'all-but-payouts';
    // A membership holding this preset is limited to these (01 §7.4).
    scope?: 'school' | 'department';
  }
> = {
  owner: {
    name: 'Owner',
    line: 'The person who created the workspace',
    kinds: ['individual', 'institute', 'university'],
    permissions: 'all',
  },
  admin: {
    name: 'Admin',
    line: 'Someone who runs the workspace with the owner',
    kinds: ['individual', 'institute', 'university'],
    permissions: 'all-but-payouts',
  },
  teacher: {
    name: 'Teacher',
    line: 'Teaches courses',
    kinds: ['individual', 'institute', 'university'],
    permissions: ['courses.create', 'meetings.host', 'tests.create'],
  },
  assistant: {
    name: 'Assistant',
    line: 'Helps in the courses they are added to',
    kinds: ['individual', 'institute', 'university'],
    permissions: [],
  },
  student: { name: 'Student', line: 'Learns', kinds: ['individual', 'institute', 'university'], permissions: [] },
  support: {
    name: 'Support',
    line: "Answers people's questions",
    kinds: ['institute', 'university'],
    permissions: ['members.view', 'members.reset'],
  },
  dean: {
    name: 'Dean',
    line: 'Oversees a school',
    kinds: ['university'],
    permissions: ['courses.view', 'reports.view', 'evaluation.view', 'engagement.view'],
    scope: 'school',
  },
  hod: {
    name: 'Head of department',
    line: 'Runs a department',
    kinds: ['university'],
    permissions: ['courses.manage', 'reports.view', 'evaluation.view', 'engagement.view'],
    scope: 'department',
  },
};
