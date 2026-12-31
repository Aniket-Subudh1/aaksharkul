import type { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOfferings, makeTermClasses } from '@/app/(app)/classes/actions';
import { deleteMarkingPolicy, saveMarkingPolicy } from '@/app/(app)/settings/marking-policy/actions';
import { getMarkingPolicies, getMarkingPolicy } from '@/lib/data/marking-policies';
import { db } from '@/lib/db';
import { istDateToDate } from '@/lib/domain/time';
import { AuditLog } from '@/lib/models/audit-log';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { Intake } from '@/lib/models/intake';
import { MarkingPolicy } from '@/lib/models/marking-policy';
import { Offering } from '@/lib/models/offering';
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
import { form, makeCourse, makeProgram, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';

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
      version: 1,
      updated: { by: 'Meera Nair' },
    });

    // Another name is no other way of marking; another least mark is.
    const open = { policyId: first.id, version: '1', fromYear: '2026', 'programIds[]': [id(program)] };
    expect(await save({ ...open, name: 'Rules for B.Tech' })).toMatchObject({ ok: true });
    expect((await getMarkingPolicy(first.id)).version).toBe(1);
    const stricter = withRules((rules) => (rules.theory.pass.internal = 40));
    expect(await save({ ...open, name: 'Rules for B.Tech' }, stricter)).toMatchObject({ ok: true });
    expect(await getMarkingPolicy(first.id)).toMatchObject({ version: 2, rules: stricter });
    expect(await save({ ...open, name: 'Rules for B.Tech', version: '2' }, stricter)).toEqual({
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

    // Whoever still has the first version open does not save over the second.
    expect(await save({ ...open, name: 'Mine' })).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await deleteMarkingPolicy(form({ policyId: first.id }))).toMatchObject({ ok: true });
    expect(await getMarkingPolicies()).toEqual([]);
    expect(await deleteMarkingPolicy(form({ policyId: first.id }))).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await AuditLog.findOne({ action: 'policy.removed', entityId: first.id }).lean()).toMatchObject({
      before: { name: 'Rules for B.Tech', rules: stricter },
    });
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
    expect((await getMarkingPolicies()).map((one) => one.name)).toEqual(['MBA', 'Rules of 2026', 'Rules of 2022']);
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
    await modulesAre(modules.filter((key) => key !== 'projects' && key !== 'live'));
    expect(await save({}, reviewed)).toMatchObject(
      wrong({ projectSource_0: 'This workspace keeps no projects, so there are no reviews.' }),
    );
    expect(await save({}, attended)).toMatchObject(
      wrong({ theorySource_1: 'Attendance comes from live classes, which this workspace does not have.' }),
    );
    await modulesAre(modules);
    expect(await save({}, attended)).toMatchObject({ ok: true });
    expect((await saved()).rules).toEqual(attended);
  });

  it('are seen by whoever sees marks, changed by whoever keeps them for the whole university', async () => {
    await save();
    const { id: policyId } = await saved();
    const department = await Department.create({ code: 'DPM', name: 'Department of marks' });
    const head = await makeUser({ presets: ['hod'], departmentId: department._id });
    await signInAs(head);
    expect(await getMarkingPolicies()).toHaveLength(1);
    expect(await save({ name: 'Mine' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await deleteMarkingPolicy(form({ policyId }))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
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
  return { program, older, newer, odd, teaches, make, work, policyOf };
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
    await save({ name: 'Every batch', policyId: everyBatch.id, version: '1' }, best);
    await deleteMarkingPolicy(form({ policyId: from2026.id }));
    expect(await t.policyOf(algebra)).toMatchObject({ version: 1, rules: FIRST_RULES });
    expect(await t.policyOf(circuits)).toMatchObject({ name: 'From 2026', rules: best });
  });

  it('is refused while no policy counts for its batch, before anything is made, and names the batch', async () => {
    const t = await term();
    const course = await t.teaches(7);
    await t.teaches(1);
    await save({ fromYear: '2026' });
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
    expect(await byHand(course)).toMatchObject({ ok: true });
    expect(await t.make()).toMatchObject({ ok: true });
    await t.work();
    const classes = await Offering.find({ termId: t.odd._id }, { policy: 1, intakeId: 1, courseId: 1 }).lean();
    expect(classes).toHaveLength(3);
    for (const { policy, intakeId } of classes) expect(Boolean(policy)).toBe(t.newer._id.equals(intakeId));
  });
});
