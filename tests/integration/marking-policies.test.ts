import mongoose, { type Types } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOfferings, makeTermClasses } from '@/app/(app)/classes/actions';
import { deleteMarkingPolicy, giveMarkingPolicy, saveMarkingPolicy } from '@/app/(app)/settings/marking-policy/actions';
import { recomputeInternalMarks } from '@/lib/data/internal-marks';
import { getMarkingPolicies, getPolicyChoices, getPolicyClasses } from '@/lib/data/marking-policies';
import { getTermPlan } from '@/lib/data/offerings';
import { db } from '@/lib/db';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { AuditLog } from '@/lib/models/audit-log';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { EndSemMark } from '@/lib/models/end-sem-mark';
import { Intake } from '@/lib/models/intake';
import { InternalMark } from '@/lib/models/internal-mark';
import { MarkingPolicy } from '@/lib/models/marking-policy';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Offering, type OfferingDoc } from '@/lib/models/offering';
import { ProjectReview } from '@/lib/models/project-review';
import { RubricMark } from '@/lib/models/rubric-mark';
import { Submission } from '@/lib/models/submission';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue } from '@/lib/queue';
import { TermClassesJob } from '@/lib/schemas/jobs';
import { FIRST_RULES, type MarkingRules } from '@/lib/schemas/marking';
import type { ModuleKey } from '@/lib/schemas/modules';
import { COMPONENTS } from '@/lib/schemas/exams';
import { withWorkspace } from '@/lib/tenancy';
import { termClasses } from '@/worker/jobs/classes';
import {
  enroll,
  form,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeProgram,
  makeUser,
  markedBy,
  newId,
  signInAs,
  TEST_WORKSPACE_ID,
} from '../factories';

// M24 T6 (UNI-09): a university's marking policies, and the copy each class takes of the one that counts for it.

type Doc = { _id: Types.ObjectId };
const id = (doc: Doc) => String(doc._id);
let keeper: Awaited<ReturnType<typeof makeUser>>;
let modules: ModuleKey[];
const modulesAre = (now: readonly ModuleKey[]) =>
  Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: now } });

beforeAll(async () => {
  await db();
  await Promise.all([MarkingPolicy, Offering, Intake].map((model) => model.createIndexes()));
  keeper = await makeUser({ presets: ['admin'], name: 'Meera Nair' });
  modules = (await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1 }).lean())?.modules ?? [];
});
beforeEach(async () => {
  await Promise.all([MarkingPolicy.deleteMany({}), modulesAre(modules)]);
  await signInAs(keeper);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => computeQueue().close());

// The editor's boxes for these rules.
const cap = (word: string) => word[0].toUpperCase() + word.slice(1);
const boxes = (rules: MarkingRules, over: Record<string, string | string[]> = {}) => {
  const out: Record<string, string | string[]> = {
    rounding: rules.rounding,
    grades: String(rules.grades.scale.length),
  };
  for (const kind of COMPONENTS) {
    const { parts, externalMax, paperMax, pass } = rules[kind];
    out[`${kind}Rows`] = String(parts.length);
    parts.forEach((part, i) => {
      for (const field of ['key', 'name', 'max', 'source', 'best'] as const) {
        out[`${kind}${cap(field)}_${i}`] = String(part[field] ?? '');
      }
      if (part.source === 'attendance') out[`${kind}Steps`] = String(part.bands.length);
      part.bands.forEach((band, n) => {
        out[`${kind}StepPct_${n}`] = String(band.minPct);
        out[`${kind}StepMarks_${n}`] = String(band.marks);
      });
    });
    out[`${kind}Exam`] = String(externalMax);
    out[`${kind}Paper`] = String(paperMax ?? '');
    for (const on of ['internal', 'exam', 'together'] as const) out[`${kind}Least${cap(on)}`] = String(pass[on] ?? '');
  }
  rules.grades.scale.forEach((one, i) => {
    out[`grade_${i}`] = one.grade;
    out[`gradeFrom_${i}`] = String(one.minPct);
    out[`gradePoints_${i}`] = String(one.points);
  });
  return form({
    ...out,
    name: 'Rules of 2026',
    absentGrade: rules.grades.absentGrade,
    absentPoints: String(rules.grades.absentPoints),
    showSgpa: ['no', ...(rules.grades.showSgpa ? ['yes'] : [])],
    ...over,
  });
};
const save = (over: Record<string, string | string[]> = {}, rules = FIRST_RULES) =>
  saveMarkingPolicy(boxes(rules, over));
const saved = async (name = 'Rules of 2026') => {
  const policy = (await getMarkingPolicies()).find((one) => one.name === name);
  if (!policy) throw new Error(`no policy ${name}`);
  return policy;
};
// What the editor posts of a policy that is opened now.
const opened = async (name?: string) => {
  const { id: policyId, updated } = await saved(name);
  return { policyId, updatedAt: updated.at.toISOString() };
};
const wrong = (fieldErrors: Record<string, string>) => ({
  ok: false,
  code: 'VALIDATION',
  fieldErrors: Object.fromEntries(Object.entries(fieldErrors).map(([box, words]) => [box, [words]])),
});
const withRules = (change: (rules: MarkingRules) => void) => {
  const rules = structuredClone(FIRST_RULES);
  change(rules);
  return rules;
};

describe('marking policies', () => {
  it('are kept as they were filled in, and each change is in the activity log', async () => {
    const program = await makeProgram({ code: 'BTMARK1' });
    expect(await save({ fromYear: '2026', 'programIds[]': [id(program)] })).toMatchObject({ ok: true });
    const first = await saved();
    expect(first).toMatchObject({
      fromYear: 2026,
      programmes: [{ id: id(program), label: 'BTMARK1' }],
      courses: [],
      rules: FIRST_RULES,
      updated: { by: 'Meera Nair' },
    });

    // Another name is no other way of marking; another least mark is.
    const [name, version] = [
      'Rules for B.Tech',
      async () => (await MarkingPolicy.findById(first.id, { version: 1 }).lean())?.version,
    ];
    const theirs = { name, fromYear: '2026', 'programIds[]': [id(program)] };
    expect(await save({ ...theirs, ...(await opened()) })).toMatchObject({ ok: true });
    expect(await version()).toBe(1);
    const stricter = withRules((rules) => (rules.theory.pass.internal = 40));
    expect(await save({ ...theirs, ...(await opened(name)) }, stricter)).toMatchObject({ ok: true });
    expect(await saved(name)).toMatchObject({ id: first.id, rules: stricter });
    expect(await version()).toBe(2);
    expect(await save({ ...theirs, ...(await opened(name)) }, stricter)).toEqual({
      ok: true,
      data: { message: 'Nothing has changed.' },
    });

    const log = await AuditLog.find({ entity: 'marking_policy', entityId: first.id }).sort({ _id: 1 }).lean();
    expect(log.map(({ action, before, after }) => ({ action, before, after }))).toEqual([
      {
        action: 'policy.added',
        before: undefined,
        after: {
          name: 'Rules of 2026',
          fromYear: 2026,
          programIds: [id(program)],
          courseIds: [],
          rules: FIRST_RULES,
        },
      },
      { action: 'policy.changed', before: { name: 'Rules of 2026' }, after: { name: 'Rules for B.Tech' } },
      { action: 'policy.changed', before: { rules: FIRST_RULES }, after: { rules: stricter } },
    ]);

    expect(await deleteMarkingPolicy(form({ policyId: first.id }))).toMatchObject({ ok: true });
    expect(await getMarkingPolicies()).toEqual([]);
    expect(await deleteMarkingPolicy(form({ policyId: first.id }))).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await AuditLog.findOne({ action: 'policy.removed', entityId: first.id }).lean()).toMatchObject({
      before: { name: 'Rules for B.Tech', rules: stricter },
    });
  });

  it('are not saved over what somebody else has changed since they were opened, be it whom they are for', async () => {
    const program = await makeProgram();
    await save({ fromYear: '2026' });
    const page = await opened();
    // The way of marking stays the same: another name, a later year, one programme.
    const [name, theirs] = ['MBA from 2027', { fromYear: '2027', 'programIds[]': [id(program)] }];
    expect(await save({ ...page, ...theirs, name })).toMatchObject({ ok: true });
    const stricter = withRules((rules) => (rules.theory.pass.internal = 40));
    const refused = {
      ok: false,
      code: 'CONFLICT',
      message: 'Someone else changed this policy just now. Reload the page to see it.',
    };
    expect(await save({ ...page, fromYear: '2026' }, stricter)).toMatchObject(refused);
    // Nor in the moment before it is written.
    const now = await opened(name);
    const inOne = mongoose.connection.transaction.bind(mongoose.connection);
    vi.spyOn(mongoose.connection, 'transaction').mockImplementationOnce(async (...args) => {
      await MarkingPolicy.updateOne({ _id: now.policyId }, { $set: { fromYear: 2028 } });
      return inOne(...args);
    });
    expect(await save({ ...now, ...theirs, name }, stricter)).toMatchObject(refused);
    expect(await saved(name)).toMatchObject({ fromYear: 2028, programmes: [{ id: id(program) }], rules: FIRST_RULES });
  });

  it('are refused at the box that is wrong: a name twice, the same batches twice, someone else’s programme', async () => {
    const program = await makeProgram();
    await save({ fromYear: '2026' });
    expect(await save({ name: 'RULES OF 2026' })).toMatchObject(
      wrong({ name: 'Another policy has this name already.' }),
    );
    expect(await save({ name: 'Again', fromYear: '2026' })).toMatchObject(
      wrong({ fromYear: '“Rules of 2026” is for the same batches already. Choose another year or programme.' }),
    );
    expect(await save({ name: 'Theirs', 'programIds[]': [id(program), String(newId())] })).toMatchObject(
      wrong({ 'programIds[]': 'A programme you chose is gone. Choose again.' }),
    );
    expect(await save({ name: 'Theirs', 'courseIds[]': [String(newId())] })).toMatchObject(
      wrong({ 'courseIds[]': 'A course you chose is gone. Choose again.' }),
    );
    expect(await save({ name: 'Short', theoryExam: '55' })).toMatchObject(
      wrong({ theoryExam: 'The theory parts and the exam add up to 95; they must add up to 100.' }),
    );
    expect(await getMarkingPolicies()).toHaveLength(1);
    // For other batches, or for a programme it names, there may be another.
    expect(await save({ name: 'Rules of 2022', fromYear: '2022' })).toMatchObject({ ok: true });
    expect(await save({ name: 'MBA', fromYear: '2026', 'programIds[]': [id(program)] })).toMatchObject({ ok: true });
    expect((await getMarkingPolicies()).map((one) => [one.name, one.fromYear, one.toYear])).toEqual([
      ['MBA', 2026, null],
      ['Rules of 2026', 2026, null],
      ['Rules of 2022', 2022, 2025],
    ]);
  });

  it('take marks only from what the workspace has', async () => {
    const reviewed = withRules((rules) => (rules.project.parts[0].source = 'reviews'));
    const attended = withRules((rules) => {
      const [internal] = rules.theory.parts;
      const bands = [{ minPct: 75, marks: 5 }];
      rules.theory.parts = [
        { ...internal, max: 35 },
        { ...internal, key: 'attendance', name: 'Attendance', max: 5, source: 'attendance', bands },
      ];
    });
    const [without, noReviews] = [
      modules.filter((key) => key !== 'projects' && key !== 'live'),
      wrong({ projectSource_0: 'This workspace keeps no projects, so there are no reviews.' }),
    ];
    await modulesAre(without);
    expect((await getPolicyChoices())?.sources).toEqual(['assessments', 'entered']);
    expect(await save({}, reviewed)).toMatchObject(noReviews);
    expect(await save({}, attended)).toMatchObject(
      wrong({ theorySource_1: 'Attendance comes from live classes, which this workspace does not have.' }),
    );
    await modulesAre(modules);
    expect(await save({}, attended)).toMatchObject({ ok: true });
    expect((await saved()).rules).toEqual(attended);
    // Once live classes are off, a part that has its marks from them keeps them, and no other begins to.
    await modulesAre(without);
    expect(await save({ ...(await opened()), name: 'Renamed' }, attended)).toMatchObject({ ok: true });
    const page = { ...(await opened('Renamed')), name: 'Renamed' };
    expect(await save(page, { ...attended, project: reviewed.project })).toMatchObject(noReviews);
    const twice = structuredClone(attended);
    twice.practice.parts = [{ ...twice.theory.parts[1], key: 'present', name: 'Present', max: 50 }];
    expect(await save(page, twice)).toMatchObject(
      wrong({ practiceSource_0: 'Attendance comes from live classes, which this workspace does not have.' }),
    );
  });

  it('offer the years there are batches of, the programmes and the courses with credits', async () => {
    const [program, course] = await Promise.all([
      makeProgram({ code: 'CHOICE' }),
      makeCourse({ title: 'Optics laboratory', credits: { theory: 0, practice: 1, project: 0 } }),
    ]);
    const skill = await makeCourse({ title: 'Pottery', credits: { theory: 0, practice: 0, project: 0 } });
    await Intake.create({ programId: program._id, name: 'CHOICE 2009', startYear: 2009, sections: ['A'] });
    const choices = await getPolicyChoices();
    const next = Number(istDayKey(new Date()).slice(0, 4)) + 1;
    expect(choices?.years.at(0)).toEqual({ value: String(next), label: `${next} or later` });
    expect(choices?.years).toHaveLength(next - 2009 + 1);
    expect(choices?.years.at(-1)?.value).toBe('2009');
    expect(choices?.programmes).toContainEqual({ value: id(program), label: 'CHOICE', detail: program.name });
    expect(choices?.courses).toContainEqual({ value: id(course), label: course.title, detail: course.code });
    expect(choices?.courses.map((one) => one.value)).not.toContain(id(skill));
    expect(choices?.sources).toEqual(['assessments', 'entered', 'attendance', 'reviews']);
    // A policy from another year keeps it to choose.
    await save({ fromYear: '2005' });
    expect((await getPolicyChoices())?.years.at(-1)?.value).toBe('2005');
    // Where there is one for next year, the one after it is offered.
    await save({ name: 'Ahead', fromYear: String(next) });
    expect((await getPolicyChoices())?.years.at(0)?.value).toBe(String(next + 1));
  });

  it('are seen by whoever sees marks, changed by whoever keeps them for the whole university', async () => {
    await save();
    const { id: policyId } = await saved();
    const department = await Department.create({ code: 'DPM', name: 'Department of marks' });
    const head = await makeUser({ presets: ['hod'], departmentId: department._id });
    // Keeps the marks of one department.
    const limited = await makeUser({ presets: ['admin'] });
    await Membership.updateOne({ userId: limited._id }, { $set: { 'scope.departmentIds': [department._id] } });
    for (const person of [head, limited]) {
      await signInAs(person);
      expect(await getMarkingPolicies()).toHaveLength(1);
      expect(await getPolicyChoices()).toBeNull();
      expect(await save({ name: 'Mine' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
      expect(await deleteMarkingPolicy(form({ policyId }))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    }
    expect(await MarkingPolicy.countDocuments({})).toBe(1);
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(getMarkingPolicies()).rejects.toThrow('NEXT_REDIRECT');
    await modulesAre(modules.filter((key) => key !== 'evaluation'));
    await signInAs(keeper);
    expect(await save({ name: 'Mine' })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });
});

let n = 0;
// Two batches of one programme in one term, and a course with credits for each, in the semester they are in.
async function term() {
  n += 1;
  const department = await Department.create({ code: `MP${n}`, name: `Department ${n}` });
  const program = await makeProgram({ code: `MP${n}`, departmentId: department._id });
  const [older, newer] = await Promise.all(
    [2023, 2026].map((startYear) =>
      Intake.create({ programId: program._id, name: `MP${n} ${startYear}`, startYear, sections: ['A'] }),
    ),
  );
  const odd = await Term.create({
    code: `MARK-${n}`,
    name: `Odd ${n}`,
    academicYear: '2026-27',
    startsOn: istDateToDate('2026-07-15'),
    endsOn: istDateToDate('2099-12-20'),
  });
  const teaches = async (semester: number, credits = { theory: 3, practice: 0, project: 0 }) => {
    const course = await makeCourse({ credits });
    const listed = { programId: program._id, courseId: course._id, courseCode: course.code ?? '' };
    await CurriculumEntry.create({ ...listed, semester });
    return course;
  };
  const make = () => makeTermClasses(form({ termId: id(odd), 'batches[]': [`${id(older)}:7`, `${id(newer)}:1`] }));
  const work = async () => {
    const run = await SyncRun.findOne({ termId: odd._id }).sort({ _id: -1 }).lean();
    const job = await computeQueue().getJob(`classes-${String(run?._id)}`);
    if (!job) throw new Error('no job');
    await withWorkspace(TEST_WORKSPACE_ID, () => termClasses(TermClassesJob.parse(job.data), false));
  };
  const policyOf = async (course: Doc) => (await Offering.findOne({ courseId: course._id }).lean())?.policy;
  // What the page says would be made for each batch, the newer one first.
  const plan = async () =>
    (await getTermPlan(id(odd)))?.batches.flatMap(({ id: batch, semester, classes, noPolicy }) => {
      const now = (semester ?? 0) - 1;
      return [older, newer].map(id).includes(batch) ? [{ classes: classes[now], noPolicy: noPolicy[now] }] : [];
    });
  return { program, older, newer, odd, teaches, make, work, policyOf, plan };
}

describe('a class made now', () => {
  it('is marked by the policy of its own batch, or of its course, two of them in one term', async () => {
    const t = await term();
    const [algebra, circuits, internship] = await Promise.all([t.teaches(7), t.teaches(1), t.teaches(1)]);
    const best = withRules((rules) => (rules.theory.parts[0].best = 2));
    const noExam = withRules((rules) => {
      rules.theory = { ...rules.theory, externalMax: 0, pass: { internal: null, exam: null, together: 50 } };
      rules.theory.parts[0].max = 100;
    });
    await save({ name: 'Every batch' });
    await save({ name: 'From 2026', fromYear: '2026' }, best);
    await save({ name: 'Internship', 'courseIds[]': [id(internship)] }, noExam);
    expect(await t.make()).toMatchObject({ ok: true });
    await t.work();
    const [everyBatch, from2026, forCourse] = await Promise.all(['Every batch', 'From 2026', 'Internship'].map(saved));
    expect(await t.policyOf(algebra)).toMatchObject({ name: 'Every batch', version: 1, rules: FIRST_RULES });
    expect(String((await t.policyOf(algebra))?.policyId)).toBe(everyBatch.id);
    expect(await t.policyOf(circuits)).toMatchObject({ name: 'From 2026', rules: best });
    expect(String((await t.policyOf(circuits))?.policyId)).toBe(from2026.id);
    expect(await t.policyOf(internship)).toMatchObject({ name: 'Internship', rules: noExam });
    expect(String((await t.policyOf(internship))?.policyId)).toBe(forCourse.id);

    // It keeps its copy whatever becomes of the policy.
    await save({ name: 'Every batch', ...(await opened('Every batch')) }, best);
    await deleteMarkingPolicy(form({ policyId: from2026.id }));
    expect(await t.policyOf(algebra)).toMatchObject({ version: 1, rules: FIRST_RULES });
    expect(await t.policyOf(circuits)).toMatchObject({ name: 'From 2026', rules: best });
  });

  it('is refused while no policy counts for its batch, before anything is made, and names the batch', async () => {
    const t = await term();
    const course = await t.teaches(7);
    await t.teaches(1);
    await save({ fromYear: '2026' });
    // The page says so first: none of that batch's classes is among those to make.
    expect(await t.plan()).toEqual([
      { classes: 1, noPolicy: false },
      { classes: 0, noPolicy: true },
    ]);
    const refused = {
      ok: false,
      code: 'CONFLICT',
      message: `No marking policy counts for ${t.older.name} yet, so its classes would have no marks. Add one in Settings first.`,
    };
    expect(await t.make()).toMatchObject(refused);
    const teacher = await makeUser({ presets: ['teacher'] });
    const byHand = (what: Doc) => {
      const place = { intakeId: id(t.older), termId: id(t.odd), 'sections[]': ['A'], 'faculty[]': [id(teacher)] };
      return createOfferings(form({ ...place, courseId: id(what) }));
    };
    expect(await byHand(course)).toMatchObject(refused);
    expect(await Offering.countDocuments({ termId: t.odd._id })).toBe(0);

    // A course without credits has no marks to work out, and a university that keeps none here needs no policy.
    const skill = await t.teaches(7, { theory: 0, practice: 0, project: 0 });
    expect(await byHand(skill)).toMatchObject({ ok: true });
    await modulesAre(modules.filter((key) => key !== 'evaluation'));
    expect(await t.plan()).toMatchObject([{ classes: 1 }, { classes: 1, noPolicy: false }]);
    expect(await byHand(course)).toMatchObject({ ok: true });
    expect(await t.make()).toMatchObject({ ok: true });
    await t.work();
    const classes = await Offering.find({ termId: t.odd._id }, { policy: 1, intakeId: 1, courseId: 1 }).lean();
    expect(classes).toHaveLength(3);
    for (const { policy, intakeId } of classes) expect(Boolean(policy)).toBe(t.newer._id.equals(intakeId));
  });
});

describe('a term whose courses have no credits', () => {
  it('is made without a policy', async () => {
    const t = await term();
    await t.teaches(7, { theory: 0, practice: 0, project: 0 });
    expect(await t.plan()).toEqual([
      { classes: 0, noPolicy: false },
      { classes: 1, noPolicy: false },
    ]);
    expect(await t.make()).toMatchObject({ ok: true });
  });
});

describe('a policy given to classes that are there', () => {
  // Each university here has the terms of its own test alone.
  beforeEach(() => Term.deleteMany({}));
  const give = (policyId: string, one: Doc) => giveMarkingPolicy(form({ policyId, termId: id(one) }));
  const runOf = (one: Doc) => SyncRun.findOne({ termId: one._id, kind: 'policy_give' }).sort({ _id: -1 }).lean();
  const waits = (one: Doc) => computeQueue().getJob(`ce-${id(one)}`);

  it('reaches each that has other rules, whose marks are worked out again; both are in the activity log', async () => {
    const t = await term();
    const [algebra, circuits] = await Promise.all([t.teaches(7), t.teaches(1)]);
    await save({ name: 'Every batch' });
    await t.make();
    await t.work();
    const { id: policyId } = await saved('Every batch');
    const nobodyElse = { ok: false, code: 'CONFLICT', message: expect.stringMatching(/^Every class of this term/) };
    expect(await give(policyId, t.odd)).toMatchObject(nobodyElse);

    // Two tests of ten, with 8 and 3: 22 of 40, and 32 by the best of them.
    const offeringId = (await Offering.findOne({ courseId: algebra._id }).lean())?._id ?? newId();
    const student = await makeUser();
    await enroll(offeringId, student._id);
    for (const total of [8, 3]) {
      const over = { offeringId, status: 'results_published' as const, maxMarks: 10, countsToward: 'internal' };
      const { _id: assessmentId } = await makeAssessment(over);
      const at = new Date();
      const attempt = { assessmentId, offeringId, studentId: student._id, attemptNo: 1, startedAt: at, deadlineAt: at };
      await Submission.create({ ...attempt, status: 'graded', total });
    }
    const theirs = async () => {
      await recomputeInternalMarks(String(offeringId), new Date());
      return (await InternalMark.findOne({ offeringId, studentId: student._id }).lean())?.components.theory;
    };
    expect(await theirs()).toBeCloseTo(22, 10);
    const best = withRules((rules) => (rules.theory.parts[0].best = 1));
    await save({ name: 'Every batch', ...(await opened('Every batch')) }, best);
    expect(await theirs()).toBeCloseTo(22, 10);

    const reach = { id: id(t.odd), name: t.odd.name, classes: 2, locked: 0 };
    expect(await getPolicyClasses(policyId)).toEqual({ terms: [{ ...reach, waiting: 2 }], run: null });
    const queued = await waits({ _id: offeringId });
    await queued?.remove();
    expect(await give(policyId, t.odd)).toEqual({
      ok: true,
      data: { message: 'Giving it to 2 classes. You can leave this page: it goes on by itself.' },
    });
    expect(await getPolicyClasses(policyId)).toMatchObject({ run: { kind: 'policy_give', status: 'running' } });
    await t.work();
    for (const course of [algebra, circuits]) {
      const has = await t.policyOf(course);
      expect(has).toMatchObject({ name: 'Every batch', version: 2, rules: best });
      expect(String(has?.policyId)).toBe(policyId);
    }
    expect(await waits({ _id: offeringId })).toBeDefined();
    expect(await computeQueue().getJob(`att-${String(offeringId)}`)).toBeDefined();
    expect(await theirs()).toBeCloseTo(32, 10);
    expect(await getPolicyClasses(policyId)).toMatchObject({
      terms: [{ ...reach, waiting: 0 }],
      run: { status: 'succeeded', rows: 2, applied: 2, failed: 0, failures: [] },
    });
    expect(await give(policyId, t.odd)).toMatchObject(nobodyElse);
    const log = await AuditLog.find({ action: 'offering.policy_given', offeringId }).lean();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      before: { policy: { version: 1, rules: FIRST_RULES } },
      after: { policy: { version: 2, rules: best } },
    });
    expect(String(log[0].actorId)).toBe(id(keeper));
    expect(await Notification.findOne({ userId: keeper._id }).sort({ _id: -1 }).lean()).toMatchObject({
      kind: 'classes.done',
      title: `2 classes of ${t.odd.name} have the marking policy now.`,
      href: `/settings/marking-policy?policy=${policyId}`,
    });
  });

  // The policy: internal assessment of 40 and a paper of 100; lab work of 40 and a viva of 10, both typed; a project
  // marked by its reviews, a panel of 50.
  const NEW = withRules((rules) => {
    rules.theory.paperMax = 100;
    const [lab] = rules.practice.parts;
    rules.practice.parts = [
      { ...lab, max: 40 },
      { ...lab, key: 'viva', name: 'Viva', max: 10 },
    ];
    rules.project.parts = [{ ...rules.project.parts[0], key: 'panel', name: 'Panel', source: 'reviews' }];
  });
  // Classes that hold something the policy has no place for, some that do not, one that is locked, and a course without
  // credits.
  async function classes() {
    const t = await term();
    await save({ name: 'Every batch' }, NEW);
    const { id: policyId } = await saved('Every batch');
    const old = withRules((rules) => {
      const [internal] = rules.theory.parts;
      rules.theory.parts = [
        { ...internal, name: 'Mid-term', max: 25 },
        { ...internal, key: 'quiz', name: 'Quizzes', max: 15 },
      ];
    });
    const place = { termId: t.odd._id, intakeId: t.newer._id, programId: t.program._id };
    const one = (title: string, over: Partial<OfferingDoc> = {}) =>
      makeOffering({ ...place, title, policy: markedBy(old), ...over });
    const [practical, project] = [
      { theory: 0, practice: 2, project: 0 },
      { theory: 0, practice: 0, project: 2 },
    ];
    const skill = { theory: 0, practice: 0, project: 0 };
    const [quizzes, lab, exam, panel, free, empty, locked, another] = await Promise.all([
      one('A quizzes'),
      one('B lab', { credits: practical }),
      one('C exam'),
      one('D panel', { credits: project, policy: null }),
      one('E free'),
      one('F new here', { policy: null }),
      one('G locked', { lockedAt: new Date() }),
      one('H another’s', { policy: { ...markedBy(old), policyId: newId() } }),
      one('I no credits', { category: 'skill', credits: skill, policy: null }),
    ]);
    const [studentId, by] = [newId(), keeper._id];
    await Promise.all([
      makeAssessment({ offeringId: quizzes._id, countsToward: 'quiz', status: 'draft' }),
      makeAssessment({ offeringId: free._id, countsToward: 'internal' }),
      makeAssessment({ offeringId: free._id, countsToward: null }),
      makeAssessment({ offeringId: another._id, countsToward: 'internal' }),
      RubricMark.create({
        ...{ offeringId: lab._id, studentId, component: 'practice', updatedBy: by },
        criteria: { lab: 40.5 },
      }),
      EndSemMark.create({
        ...{ offeringId: exam._id, studentId, source: 'csv', syncRunId: newId(), importedAt: new Date() },
        externals: [{ component: 'theory', marks: 41, max: 60, absent: false }],
      }),
      ProjectReview.create({
        ...{ offeringId: panel._id, projectId: newId(), title: 'First review', heldOn: new Date() },
        ...{ marks: [{ studentId, criteria: { projectReport: 8 } }], createdBy: by, updatedBy: by },
      }),
    ]);
    const policyIn = async (which: Doc) => (await Offering.findById(which._id).lean())?.policy;
    return { t, policyId, quizzes, lab, exam, panel, free, empty, locked, another, policyIn };
  }

  it('is not given where a test, a mark, a review or an exam would lose its place, which is said, nor where marks are locked', async () => {
    const w = await classes();
    expect(await getPolicyClasses(w.policyId)).toMatchObject({ terms: [{ classes: 8, waiting: 7, locked: 1 }] });
    expect(await give(w.policyId, w.t.odd)).toMatchObject({
      ok: true,
      data: { message: expect.stringMatching(/^Giving it to 7 classes\./) },
    });
    const kept = [w.quizzes, w.lab, w.exam, w.panel, w.locked, w.another];
    const before = await Promise.all(kept.map(w.policyIn));
    await w.t.work();
    expect(await Promise.all(kept.map(w.policyIn))).toEqual(before);
    for (const given of [w.free, w.empty]) expect(await w.policyIn(given)).toMatchObject({ version: 1, rules: NEW });
    expect(await runOf(w.t.odd)).toMatchObject({
      status: 'partial',
      stats: { rows: 7, applied: 2, failed: 5 },
      failures: [
        { key: 'A quizzes', message: 'Its tests or marks for Quizzes have no place in this policy.' },
        { key: 'B lab', message: 'Its marks for Lab work are out of 50; in this policy they are out of 40.' },
        {
          key: 'C exam',
          message: 'Its theory exam was marked out of 60; in this policy it is out of 100.',
        },
        { key: 'D panel', message: 'Its tests or marks for Report have no place in this policy.' },
        // A part of the same policy may have another name by now; one of another policy is another part.
        { key: 'H another’s', message: 'Its tests or marks for Mid-term have no place in this policy.' },
      ],
    });
    expect(await AuditLog.countDocuments({ action: 'offering.policy_given', offeringId: w.quizzes._id })).toBe(0);
    expect(await Notification.findOne({ userId: keeper._id }).sort({ _id: -1 }).lean()).toMatchObject({
      title: `2 classes of ${w.t.odd.name} have the marking policy now. 5 kept their own: open to see why.`,
    });
    // Once nothing is in the way, the next time gives it.
    await RubricMark.updateOne({ offeringId: w.lab._id }, { $set: { criteria: {} } });
    await give(w.policyId, w.t.odd);
    await w.t.work();
    expect(await w.policyIn(w.lab)).toMatchObject({ rules: NEW });
    expect(await runOf(w.t.odd)).toMatchObject({ stats: { rows: 5, applied: 1, failed: 4 } });
  });

  it('is not given to a class whose marks are locked meanwhile', async () => {
    const w = await classes();
    await give(w.policyId, w.t.odd);
    const inOne = mongoose.connection.transaction.bind(mongoose.connection);
    // The first four are refused before anything is written: this is the class in which nothing is in the way.
    vi.spyOn(mongoose.connection, 'transaction').mockImplementationOnce(async (...args) => {
      await Offering.updateOne({ _id: w.free._id }, { $set: { lockedAt: new Date() } });
      return inOne(...args);
    });
    await w.t.work();
    expect((await w.policyIn(w.free))?.name).toBe('Rules of the class');
    expect((await runOf(w.t.odd))?.failures).toContainEqual(
      expect.objectContaining({
        key: 'E free',
        message: 'Its marks were locked meanwhile, so it keeps its own rules.',
      }),
    );
  });

  it('is given to those it counts for alone, in the term asked for', async () => {
    const t = await term();
    const [algebra, circuits, internship] = await Promise.all([t.teaches(7), t.teaches(1), t.teaches(1)]);
    await save({ name: 'Every batch' });
    await t.make();
    await t.work();
    const first = await saved('Every batch');
    const next = await Term.create({
      ...{ code: `NEXT-${n}`, name: `Even ${n}`, academicYear: '2026-27' },
      ...{ startsOn: istDateToDate('2027-01-05'), endsOn: istDateToDate('2099-12-20') },
    });
    const later = await makeOffering({ termId: next._id, intakeId: t.newer._id, programId: t.program._id });
    // Another begins with 2026 and a third is for one course: theirs, though all three were made by the first.
    await save({ name: 'From 2026', fromYear: '2026' });
    await save({ name: 'Internship', 'courseIds[]': [id(internship)] });
    const [from2026, forCourse] = await Promise.all(['From 2026', 'Internship'].map(saved));
    expect(await getPolicyClasses(first.id)).toMatchObject({ terms: [{ classes: 1, waiting: 0 }] });
    expect(await getPolicyClasses(from2026.id)).toMatchObject({
      terms: [
        { name: next.name, classes: 1, waiting: 1 },
        { name: t.odd.name, classes: 1, waiting: 1 },
      ],
    });
    expect(await getPolicyClasses(forCourse.id)).toMatchObject({ terms: [{ classes: 1, waiting: 1 }] });
    await give(from2026.id, t.odd);
    await t.work();
    const names = await Promise.all([algebra, circuits, internship].map(async (one) => (await t.policyOf(one))?.name));
    expect(names).toEqual(['Every batch', 'From 2026', 'Every batch']);
    expect((await Offering.findById(later._id).lean())?.policy?.name).toBe('Rules of the class');
    // A term that ended more than a year ago is over for good.
    await Term.updateOne({ _id: next._id }, { $set: { endsOn: new Date(Date.now() - 366 * 86_400_000) } });
    expect((await getPolicyClasses(from2026.id))?.terms.map((one) => one.name)).toEqual([t.odd.name]);
  });

  it('goes on where the worker stopped, and gives nobody a policy that is gone', async () => {
    const w = await classes();
    await give(w.policyId, w.t.odd);
    const write = AuditLog.insertMany.bind(AuditLog);
    let calls = 0;
    vi.spyOn(AuditLog, 'insertMany').mockImplementation((...args) => {
      calls += 1;
      return calls === 2 ? Promise.reject(new Error('the database went away')) : write(...args);
    });
    await expect(w.t.work()).rejects.toThrow('the database went away');
    expect(await w.policyIn(w.free)).toMatchObject({ rules: NEW });
    expect(await w.policyIn(w.empty)).toBeNull();
    expect(await runOf(w.t.odd)).toMatchObject({ status: 'running', stats: { applied: 1, failed: 4 } });
    await w.t.work();
    expect(await w.policyIn(w.empty)).toMatchObject({ rules: NEW });
    expect(await runOf(w.t.odd)).toMatchObject({ status: 'partial', stats: { rows: 7, applied: 2, failed: 5 } });
    expect(await AuditLog.countDocuments({ action: 'offering.policy_given', offeringId: w.free._id })).toBe(1);

    await save({ name: 'Every batch', ...(await opened('Every batch')), rounding: 'up' }, NEW);
    await give(w.policyId, w.t.odd);
    await deleteMarkingPolicy(form({ policyId: w.policyId }));
    await w.t.work();
    expect(await w.policyIn(w.free)).toMatchObject({ version: 1 });
    expect(await runOf(w.t.odd)).toMatchObject({ status: 'succeeded', stats: { rows: 0, applied: 0 } });
    expect(await give(w.policyId, w.t.odd)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('is given by whoever keeps the marks of the whole university, one run a term', async () => {
    const w = await classes();
    const limited = await makeUser({ presets: ['admin'] });
    await Membership.updateOne({ userId: limited._id }, { $set: { 'scope.departmentIds': [newId()] } });
    const dean = await makeUser({ presets: ['dean'], schoolId: newId() });
    for (const person of [limited, dean]) {
      await signInAs(person);
      expect(await getPolicyClasses(w.policyId)).toBeNull();
      expect(await give(w.policyId, w.t.odd)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    }
    await signInAs(keeper);
    // It is for the batches of a term, which come with the academic structure.
    await modulesAre(modules.filter((key) => key !== 'structure'));
    expect(await getPolicyClasses(w.policyId)).toBeNull();
    expect(await give(w.policyId, w.t.odd)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    await modulesAre(modules);
    expect(await give(w.policyId, w.t.odd)).toMatchObject({ ok: true });
    const busy = { ok: false, code: 'CONFLICT', message: expect.stringContaining('right now') };
    expect(await give(w.policyId, w.t.odd)).toMatchObject(busy);
    await w.t.teaches(1);
    expect(await w.t.make()).toMatchObject(busy);
    expect(await SyncRun.countDocuments({ termId: w.t.odd._id })).toBe(1);
  });
});
