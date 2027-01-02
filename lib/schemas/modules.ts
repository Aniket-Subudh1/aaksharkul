import type { JobName } from '@/lib/schemas/jobs';
import type { SettingsKey } from '@/lib/schemas/settings';

// M19 (WSP-02, WSP-09): the kinds of workspace and the modules a workspace has or does not have (01 §6.2, §6.3).
// A kind is only a starting set of modules and the words on screen; the superadmin changes a workspace's modules.
// M20 (SMP-01): what each module owns, so that one list decides a workspace's menu, course tabs, settings and jobs.

export const WORKSPACE_KINDS = ['individual', 'institute', 'university'] as const;
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number];

export const MODULE_KEYS = [
  'core',
  'courses',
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
    name: 'The workspace',
    line: 'People and groups, roles, the brand, settings, notices, notifications, the activity log',
  },
  courses: {
    name: 'Courses',
    line: 'Courses, lessons (video, PDF, link), students in a course, join links, announcements, the course checklist',
  },
  assessments: {
    name: 'Quizzes and assignments',
    line: 'Quizzes, assignments, the question bank, grading with a simple score',
  },
  live: {
    name: 'Live classes',
    line: 'Live classes, meetings, attendance from who was present, recordings; broadcast for large classes (paid)',
  },
  tests: {
    name: 'Tests',
    line: 'Tests for chosen people or anyone with a link; the shared question bank; test series; scorecards',
  },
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
  site: { name: 'Own site', line: 'Its own domain, a landing page it designs, and our name removed (paid)' },
};

// A new workspace's modules by kind; the modules marked "on request" start off, and live classes are a paid extra in
// no kind's set (D27). `core` is always on.
export const KIND_MODULES: Record<WorkspaceKind, readonly ModuleKey[]> = {
  individual: ['core', 'courses', 'assessments', 'tests', 'store'],
  institute: ['core', 'courses', 'assessments', 'tests', 'store', 'batches'],
  university: ['core', 'courses', 'assessments', 'tests', 'batches', 'structure'],
};

// M20b (TST-01, D20): what a workspace is for, chosen when it is made and changed by its Owner: `courses` and `tests`
// both on, or one of them.
export const WORKSPACE_USES = ['both', 'courses', 'tests'] as const;
export type WorkspaceUses = (typeof WORKSPACE_USES)[number];

// These mean nothing without courses: while `courses` is off they have no effect, and come back with it (01 §6.3).
export const NEEDS_COURSES: readonly ModuleKey[] = [
  'assessments',
  'batches',
  'structure',
  'evaluation',
  'outcomes',
  'projects',
  'engagement',
];

export const COURSE_TABS = [
  'overview',
  'content',
  'people',
  'live',
  'assessments',
  'bank',
  'outcomes',
  'marks',
  'records',
  'projects',
  'syllabus',
  'plan',
  'selling',
] as const;
export type CourseTab = (typeof COURSE_TABS)[number];

// What a module owns: the menu's links (hrefs of components/app-nav.tsx), the tabs of a course, the sections of
// Settings and the jobs it runs. A link or a job several modules list is on when any of them is; one no module lists
// (`/profile`, `/notifications`) is always on. Permissions name their module themselves (lib/schemas/permissions.ts).
export type ModuleParts = {
  menu: readonly string[];
  tabs: readonly CourseTab[];
  settings: readonly SettingsKey[];
  jobs: readonly JobName[];
};

const none = { menu: [], tabs: [], settings: [], jobs: [] } as const;

export const MODULE_PARTS: Record<ModuleKey, ModuleParts> = {
  core: {
    menu: ['/home', '/learning', '/people', '/settings', '/admin/audit'],
    tabs: [],
    settings: [],
    // Snapshots are deleted on time whatever the modules (03 §5.10); the console's daily counts cover every workspace, and
    // so does the one queue of hand-ins from the edge. M21: an order that was paid is given, whatever the workspace sells
    // by now. M22b: and what no lesson holds or plays is cleared away, as storage is paid for whatever the modules; so are
    // the files taken out a week ago (M24).
    jobs: [
      'send',
      'fanout',
      'push',
      'pushSend',
      'moveRecords',
      'proctorRetention',
      'activityDay',
      'platformDay',
      'ingestSittings',
      'storeFulfil',
      'storeSweep',
      'storeInvoice',
      'storeRefund',
      'storePayouts',
      'accessNotice',
      'refundWorkspace',
      'uploadSweep',
      'releaseFiles',
      'deletePackage',
    ],
  },
  courses: {
    menu: ['/courses'],
    tabs: ['overview', 'content', 'people'],
    settings: ['lessons', 'video'],
    jobs: ['packageLesson', 'packageSweep', 'expireTags', 'courseCompletion', 'runInvite'],
  },
  assessments: {
    menu: [],
    tabs: ['assessments', 'bank'],
    settings: [],
    jobs: [
      'assessmentSweep',
      'testStats',
      'makeTestFile',
      'remark',
      'decideLate',
      'packPaper',
      'takenOut',
      'reminderCheck',
      'reminderDigest',
    ],
  },
  live: {
    menu: ['/meetings'],
    tabs: ['live'],
    settings: ['attendance'],
    jobs: ['finalizeLiveSession', 'liveSweep', 'liveControl', 'reminderCheck', 'reminderDigest'],
  },
  tests: {
    menu: ['/tests'],
    tabs: [],
    settings: [],
    jobs: [
      'assessmentSweep',
      'testStats',
      'makeTestFile',
      'remark',
      'decideLate',
      'packPaper',
      'takenOut',
      'seriesSummary',
      'reminderCheck',
      'reminderDigest',
    ],
  },
  // M21 (STO-12): a finished course earns a certificate only where the workspace sells.
  store: { ...none, menu: ['/earnings', '/purchases'], tabs: ['selling'], jobs: ['courseCertificate'] },
  batches: { ...none, menu: ['/batches'] },
  // Syllabus and Course plan come from a university's course records (M20 §19 Q2).
  structure: {
    menu: ['/catalog', '/structure', '/classes'],
    tabs: ['syllabus', 'plan'],
    settings: ['attendanceRule'],
    jobs: ['termClasses', 'seatStudents', 'makeExport'],
  },
  evaluation: {
    menu: ['/exams', '/results', '/reports'],
    tabs: ['marks', 'records'],
    settings: ['ceTrend'],
    jobs: ['internalMarks', 'internalMarksNightly', 'lockOffering', 'gradeSheets', 'makeExport'],
  },
  outcomes: {
    menu: ['/reports'],
    tabs: ['outcomes'],
    settings: ['attainment'],
    jobs: ['attainment', 'makeExport'],
  },
  lab: { menu: [], tabs: [], settings: ['codeRunner'], jobs: ['gradeCode'] },
  proctoring: { menu: [], tabs: [], settings: ['proctoring'], jobs: [] },
  projects: { menu: [], tabs: ['projects'], settings: ['projects'], jobs: ['githubProject', 'githubNightly'] },
  engagement: {
    menu: ['/reports'],
    tabs: [],
    settings: ['engagement'],
    jobs: ['engagementSnapshot', 'engagementNightly'],
  },
  ai: { menu: [], tabs: [], settings: [], jobs: ['draftQuestions'] },
  site: { ...none, jobs: ['checkDomain', 'siteNightly'] },
};
