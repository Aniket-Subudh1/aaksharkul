import { describe, expect, it } from 'vitest';
import {
  aboutCourses,
  assessmentModule,
  effectiveModules,
  hrefOn,
  jobModules,
  jobRuns,
  modeOn,
  moduleOn,
  permissionOn,
  settingsOn,
  tabOn,
  usesOf,
  withUses,
} from '@/lib/domain/modules';
import { ASSESSMENT_MODES } from '@/lib/schemas/assessment';
import { JOB_NAMES } from '@/lib/schemas/jobs';
import { COURSE_TABS, KIND_MODULES, MODULE_KEYS, MODULE_PARTS } from '@/lib/schemas/modules';
import { settingsKey } from '@/lib/schemas/settings';

// M20 §10.1's table.
describe('the module rules', () => {
  it.each([
    ['moduleOn([], core)', moduleOn([], 'core'), true],
    ['moduleOn([core], live)', moduleOn(['core'], 'live'), false],
    ['hrefOn(/tests, individual)', hrefOn('/tests', KIND_MODULES.individual), true],
    ['hrefOn(/catalog, individual)', hrefOn('/catalog', KIND_MODULES.individual), false],
    ['hrefOn(/reports, core+outcomes)', hrefOn('/reports', ['core', 'outcomes']), true],
    ['hrefOn(/reports, individual)', hrefOn('/reports', KIND_MODULES.individual), false],
    ['hrefOn(/profile, []), listed by no module', hrefOn('/profile', []), true],
    ['hrefOn(/meetings, individual), live is in no starting set', hrefOn('/meetings', KIND_MODULES.individual), false],
    ['tabOn(marks, university), evaluation is on request', tabOn('marks', KIND_MODULES.university), false],
    ['tabOn(content, [core])', tabOn('content', ['core']), false],
    ['tabOn(content, [core, courses])', tabOn('content', ['core', 'courses']), true],
    ['tabOn(live, university)', tabOn('live', KIND_MODULES.university), false],
    ['settingsOn(lessons, individual)', settingsOn('lessons', KIND_MODULES.individual), true],
    ['settingsOn(attainment, individual)', settingsOn('attainment', KIND_MODULES.individual), false],
    ['jobRuns(testStats, [core, tests])', jobRuns('testStats', ['core', 'tests']), true],
    ['jobRuns(testStats, [core])', jobRuns('testStats', ['core']), false],
    ['jobRuns(proctorRetention, [core]), M20 §6.4', jobRuns('proctorRetention', ['core']), true],
    ['jobRuns(attainment, [core, evaluation])', jobRuns('attainment', ['core', 'evaluation']), false],
    ['permissionOn(outcomes.manage, individual)', permissionOn('outcomes.manage', KIND_MODULES.individual), false],
    ['permissionOn(courses.create, [core])', permissionOn('courses.create', ['core']), false],
    ['permissionOn(courses.create, [core, courses])', permissionOn('courses.create', ['core', 'courses']), true],
    ['permissionOn(members.view, [])', permissionOn('members.view', []), true],
  ])('%s', (_case, got, expected) => {
    expect(got).toBe(expected);
  });

  it('drops what needs courses while courses is off, and keeps the list as it is otherwise', () => {
    expect(effectiveModules(['core', 'assessments', 'batches', 'live', 'tests', 'store'])).toEqual([
      'core',
      'live',
      'tests',
      'store',
    ]);
    expect(effectiveModules(['core', 'courses', 'assessments', 'tests'])).toEqual([
      'core',
      'courses',
      'assessments',
      'tests',
    ]);
  });
});

// M20b (TST-01): "Courses and tests", "Only courses", "Only tests".
describe('what a workspace is for', () => {
  const individual = ['core', 'courses', 'assessments', 'tests', 'store'] as const;
  it.each([
    ['both', individual, ['core', 'courses', 'assessments', 'tests', 'store']],
    ['courses', individual, ['core', 'courses', 'assessments', 'store']],
    ['tests', individual, ['core', 'assessments', 'tests', 'store']],
    ['both', ['core', 'assessments', 'tests', 'store'], ['core', 'courses', 'assessments', 'tests', 'store']],
    ['tests', ['core', 'courses', 'live', 'structure'], ['core', 'live', 'tests', 'structure']],
    ['courses', ['core'], ['core', 'courses']],
  ] as const)('withUses(%s) of %j → %j', (uses, stored, expected) => {
    expect(withUses(stored, uses)).toEqual(expected);
  });

  it.each([
    [['core', 'courses', 'tests'], 'both'],
    [['core', 'courses', 'assessments'], 'courses'],
    [['core', 'assessments', 'tests'], 'tests'],
    [['core', 'live'], null],
  ] as const)('usesOf(%j) → %s', (stored, expected) => {
    expect(usesOf(stored)).toBe(expected);
  });

  it('keeps a course’s quiz with `assessments` and a test on its own with `tests`', () => {
    expect(assessmentModule(true)).toBe('assessments');
    expect(assessmentModule(false)).toBe('tests');
    // Only courses: the quiz is on and the test off. Only tests: the other way round.
    const onlyCourses = effectiveModules(withUses(['core', 'courses', 'assessments', 'tests'], 'courses'));
    const onlyTests = effectiveModules(withUses(['core', 'courses', 'assessments', 'tests'], 'tests'));
    expect([true, false].map((inCourse) => moduleOn(onlyCourses, assessmentModule(inCourse)))).toEqual([true, false]);
    expect([true, false].map((inCourse) => moduleOn(onlyTests, assessmentModule(inCourse)))).toEqual([false, true]);
  });

  it('keeps what needs courses in the list while they are off, without effect', () => {
    const onlyTests = withUses(['core', 'courses', 'assessments', 'tests', 'batches'], 'tests');
    expect(onlyTests).toEqual(['core', 'assessments', 'tests', 'batches']);
    expect(effectiveModules(onlyTests)).toEqual(['core', 'tests']);
    expect(effectiveModules(withUses(onlyTests, 'both'))).toEqual([
      'core',
      'courses',
      'assessments',
      'tests',
      'batches',
    ]);
  });
});

// M20b (Q8): where a workspace has no courses, a notice is hidden when every module it comes from needs courses.
describe('aboutCourses', () => {
  it.each([
    ['a course enrolment', ['courses'], true],
    ['a new course assessment', ['assessments'], true],
    ['a grade sheet', ['evaluation'], true],
    ['results, of a quiz or of a test', ['assessments', 'tests'], false],
    ['a test given', ['tests'], false],
    ['a live class or meeting', ['live'], false],
    ['a workspace notice', ['core'], false],
  ] as const)('%s → %s', (_, from, hidden) => {
    expect(aboutCourses(from)).toBe(hidden);
  });
});

describe('the registry', () => {
  // M20 T4: a sweep visits the workspaces that store one of these.
  it('names the modules that list a job', () => {
    expect(jobModules('assessmentSweep')).toEqual(['assessments', 'tests']);
    expect(jobModules('send')).toEqual(['core']);
    expect(jobModules('engagementNightly')).toEqual(['engagement']);
  });

  const listing = (pick: (key: (typeof MODULE_KEYS)[number]) => readonly string[], item: string) =>
    MODULE_KEYS.filter((key) => pick(key).includes(item));

  it('runs every job for at least one module', () => {
    for (const job of Object.values(JOB_NAMES).flat()) {
      expect(
        listing((key) => MODULE_PARTS[key].jobs, job),
        job,
      ).not.toEqual([]);
    }
  });

  it('gives every course tab and every settings section to exactly one module', () => {
    for (const tab of COURSE_TABS)
      expect(
        listing((key) => MODULE_PARTS[key].tabs, tab),
        tab,
      ).toHaveLength(1);
    for (const section of settingsKey.options) {
      expect(
        listing((key) => MODULE_PARTS[key].settings, section),
        section,
      ).toHaveLength(1);
    }
  });

  it('starts no kind with live classes, a paid extra (D27), and every kind with core and courses', () => {
    for (const modules of Object.values(KIND_MODULES)) {
      expect(modules).not.toContain('live');
      expect(modules).toEqual(expect.arrayContaining(['core', 'courses']));
    }
  });

  it('offers the kinds of assessment of the workspace’s modules', () => {
    const modes = (modules: Parameters<typeof modeOn>[1]) => ASSESSMENT_MODES.filter((m) => modeOn(m, modules));
    expect(modes(KIND_MODULES.individual)).toEqual(['quiz', 'written_test', 'assignment']);
    expect(modes(['core', 'evaluation'])).toEqual([
      'quiz',
      'written_test',
      'assignment',
      'learning_record',
      'lab_record',
    ]);
    expect(modes(['core', 'evaluation', 'lab'])).toEqual([...ASSESSMENT_MODES]);
  });
});
