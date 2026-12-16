// M19 (WSP-02, WSP-09): the kinds of workspace and the modules a workspace has or does not have (01 §6.2, §6.3).
// A kind is only a starting set of modules and the words on screen; the superadmin changes a workspace's modules.

export const WORKSPACE_KINDS = ['individual', 'institute', 'university'] as const;
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number];

export const MODULE_KEYS = [
  'core',
  'assessments',
  'live',
  'tests',
  'store',
  'batches',
  'structure',
  'evaluation',
  'outcomes',
  'lab',
  'proctoring',
  'projects',
  'engagement',
  'ai',
  'site',
] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

export const MODULE_NAMES: Record<ModuleKey, { name: string; line: string }> = {
  core: {
    name: 'Courses',
    line: 'Courses, lessons (video, PDF, link), students, announcements, notifications, the course checklist',
  },
  assessments: {
    name: 'Quizzes and assignments',
    line: 'Quizzes, assignments, the question bank, grading with a simple score',
  },
  live: {
    name: 'Live classes',
    line: 'Live classes, meetings, attendance from who was present, recordings; broadcast for large classes',
  },
  tests: { name: 'Tests', line: 'Tests shared by link, outside candidates, scorecards and test certificates' },
  store: {
    name: 'Selling',
    line: 'Price, course page, checkout, coupons, own-link tracking, earnings, reviews, course certificates',
  },
  batches: { name: 'Batches', line: 'A course run for a group of students, with dates; bulk invites; test series' },
  structure: {
    name: 'Academic structure',
    line: 'Schools, departments, programmes and their yearly intakes, terms, sections, course codes and credits',
  },
  evaluation: {
    name: 'Internal marks',
    line: 'The marking policy, internal marks, records, locks, grade sheets, marks exchange with the exam section',
  },
  outcomes: { name: 'Outcomes (CO-PO)', line: 'Course outcomes, programme outcomes, their mapping, attainment' },
  lab: { name: 'Coding', line: 'Coding questions and the code runner' },
  proctoring: { name: 'Proctoring', line: 'Full screen, camera snapshots and warnings in tests' },
  projects: { name: 'Projects', line: 'Project groups, a task board, GitHub, reviews' },
  engagement: { name: 'Engagement', line: 'An engagement score and trend for each student' },
  ai: { name: 'AI help', line: 'Drafting questions; suggesting outcomes and levels (a person always confirms)' },
  site: { name: 'Own address', line: 'A sub-address or own domain, and the site builder (paid)' },
};

// A new workspace's modules by kind; the modules marked "on request" start off. `core` is always on.
export const KIND_MODULES: Record<WorkspaceKind, readonly ModuleKey[]> = {
  individual: ['core', 'assessments', 'live', 'tests', 'store'],
  institute: ['core', 'assessments', 'live', 'tests', 'store', 'batches'],
  university: ['core', 'assessments', 'live', 'tests', 'batches', 'structure'],
};
