import type { Types } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import { myReports } from '@/app/(app)/reports/mine';
import { addOutcome, editOutcome, removeOutcome, startOutcomes } from '@/app/(app)/structure/actions';
import { getAttainmentFilters, getProgramAttainment } from '@/lib/data/attainment-views';
import { getCatalogCourse, getOutcomeColumns } from '@/lib/data/courses';
import { getProgramOutcomes } from '@/lib/data/structure';
import { db } from '@/lib/db';
import { Attainment } from '@/lib/models/attainment';
import { AuditLog } from '@/lib/models/audit-log';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { Intake } from '@/lib/models/intake';
import { Membership } from '@/lib/models/membership';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { School } from '@/lib/models/school';
import { Workspace } from '@/lib/models/workspace';
import { NBA_ENGINEERING_POS } from '@/lib/schemas/outcomes';
import type { Permission } from '@/lib/schemas/permissions';
import { SETTINGS } from '@/lib/schemas/settings';
import { workspaceInScope } from '@/lib/tenancy';
import { form, makeCourse, makeOffering, makeProgram, makeUser, newId, outcome, signInAs } from '../factories';

// M24 (UNI-03, UNI-04): each programme's own outcomes, the columns they give its courses' maps, and what its attainment
// makes of links to others.

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const HOME = 'NEXT_REDIRECT;replace;/home;307;';

beforeAll(async () => {
  await db();
  await Promise.all([AuditLog, Attainment, CurriculumEntry, Intake, Program].map((model) => model.createIndexes()));
});

const asAdmin = async () => signInAs(await makeUser({ presets: ['admin'] }));
// Someone with these permissions in one department.
async function asKeeper(departmentId: Types.ObjectId, permissions: Permission[]) {
  const user = await makeUser({ presets: ['hod'], departmentId });
  const role = await Role.create({
    name: `Keeper ${String(user._id)}`,
    description: 'Keeps a part',
    permissions,
    createdBy: user._id,
  });
  await Membership.updateOne({ userId: user._id }, { $set: { roleIds: [role._id] } });
  await signInAs(user);
}
type Doc = { _id: Types.ObjectId };
const kept = async (program: Doc) => (await Program.findById(program._id).lean())?.outcomes ?? [];
const codes = async (program: Doc) => (await kept(program)).map((one) => one.code);
const add = (program: Doc, kind: string, name = 'Teamwork', statement = 'Work well in a team.') =>
  addOutcome(form({ programId: String(program._id), kind, name, statement }));
const remove = (program: Doc, code: string) => removeOutcome(form({ programId: String(program._id), code }));
const list = (program: Doc, course: { _id: Types.ObjectId; code?: string | null }) =>
  CurriculumEntry.create({ programId: program._id, courseId: course._id, courseCode: course.code ?? '' });
// A course of two outcomes linked to these.
async function mapped(...links: [co: 0 | 1, code: string][]) {
  const cos = [newId(), newId()];
  return makeCourse({
    credits: { theory: 3, practice: 0, project: 0 },
    cos: cos.map((_id, i) => ({ _id, code: `CO${i + 1}`, statement: 'Do things' })),
    coMap: links.map(([co, code]) => ({ coId: cos[co], outcome: code, level: 2 })),
  });
}

describe('a programme’s outcomes', () => {
  it('are added in their place, 15 POs and 5 PSOs at most (AC-M24-04)', async () => {
    await asAdmin();
    const program = await makeProgram();
    expect(await add(program, 'pso', ' Placement ')).toMatchObject({ ok: true });
    for (let i = 0; i < 15; i++) expect(await add(program, 'po', `Outcome ${i + 1}`)).toMatchObject({ ok: true });
    for (let i = 0; i < 4; i++) expect(await add(program, 'pso')).toMatchObject({ ok: true });
    expect(await codes(program)).toEqual([
      ...Array.from({ length: 15 }, (_, i) => `PO${i + 1}`),
      ...Array.from({ length: 5 }, (_, i) => `PSO${i + 1}`),
    ]);
    expect((await kept(program)).at(15)).toEqual({
      code: 'PSO1',
      kind: 'pso',
      name: 'Placement',
      statement: 'Work well in a team.',
    });
    expect(await add(program, 'po')).toMatchObject({
      code: 'CONFLICT',
      message: 'A programme has at most 15 programme outcomes.',
    });
    expect(await add(program, 'pso')).toMatchObject({
      code: 'CONFLICT',
      message: 'A programme has at most 5 programme-specific outcomes.',
    });
    expect(await kept(program)).toHaveLength(20);
  });

  it('need a kind, a name and a statement, each said at its box', async () => {
    await asAdmin();
    const program = await makeProgram();
    expect(await add(program, '', ' ', 'x'.repeat(501))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: {
        kind: ['Choose one.'],
        name: ['Write a short name, like Problem analysis.'],
        statement: ['Use at most 500 characters.'],
      },
    });
    expect(await kept(program)).toEqual([]);
  });

  it('two people add at once: each gets a code of their own', async () => {
    await asAdmin();
    const program = await makeProgram();
    const both = await Promise.all([add(program, 'po', 'One'), add(program, 'po', 'Two')]);
    expect(both.map((one) => one.ok)).toEqual([true, true]);
    expect(await codes(program)).toEqual(['PO1', 'PO2']);
    expect((await kept(program)).map((one) => one.name).sort()).toEqual(['One', 'Two']);
  });

  it('start from the NBA’s eleven, beside those of its own, once', async () => {
    await asAdmin();
    const program = await makeProgram({ outcomes: [outcome('PSO1', 'Placement', 'Find work.')] });
    const start = () => startOutcomes(form({ programId: String(program._id) }));
    expect(await start()).toEqual({ ok: true, data: { message: '11 outcomes added.' } });
    expect(await kept(program)).toEqual([...NBA_ENGINEERING_POS, outcome('PSO1', 'Placement', 'Find work.')]);
    expect(await start()).toMatchObject({ code: 'CONFLICT', message: 'This programme has outcomes already.' });
  });

  it('are changed under their code, and only the last of a kind goes', async () => {
    await asAdmin();
    const before = [outcome('PO1', 'One', 'First.'), outcome('PO2', 'PO2'), outcome('PSO1', 'Placement', 'Find work.')];
    const program = await makeProgram({ outcomes: before });
    const edit = (code: string, name = 'Problem analysis', statement = 'Take a problem apart.') =>
      editOutcome(form({ programId: String(program._id), code, name, statement }));

    expect(await edit('PO2')).toMatchObject({ ok: true });
    const after = [before[0], outcome('PO2', 'Problem analysis', 'Take a problem apart.'), before[2]];
    expect(await kept(program)).toEqual(after);
    expect(await AuditLog.findOne({ entityId: program._id }).lean()).toMatchObject({
      action: 'programme.outcomes_changed',
      entity: 'program',
      before,
      after,
    });
    // Nothing that is new: no second line.
    expect(await edit('PO2')).toMatchObject({ ok: true });
    expect(await AuditLog.countDocuments({ entityId: program._id })).toBe(1);

    expect(await edit('PO3')).toMatchObject({ code: 'NOT_FOUND', message: 'This programme has no PO3 any more.' });
    expect(await edit('PO16')).toMatchObject({ code: 'VALIDATION' });
    expect(await remove(program, 'PO1')).toMatchObject({
      code: 'CONFLICT',
      message: 'Only the last PO or PSO can be removed.',
    });
    expect(await remove(program, 'PO2')).toMatchObject({ ok: true });
    expect(await remove(program, 'PSO1')).toEqual({ ok: true, data: { message: 'PSO1 removed.' } });
    expect(await remove(program, 'PSO1')).toMatchObject({ code: 'NOT_FOUND' });
    expect(await codes(program)).toEqual(['PO1']);
    expect(await AuditLog.countDocuments({ entityId: program._id })).toBe(3);
  });

  it('say which courses link to each, and which link to one it does not have', async () => {
    await asAdmin();
    const program = await makeProgram({ outcomes: [outcome('PO1', 'One'), outcome('PO2', 'Two')] });
    const [first, second, unmapped, elsewhere] = [
      await mapped([0, 'PO1'], [1, 'PO1'], [1, 'PO12']),
      await mapped([0, 'PO1'], [0, 'PSO2']),
      await mapped(),
      await mapped([0, 'PO2']),
    ];
    for (const course of [first, second, unmapped]) await list(program, course);
    await list(await makeProgram(), elsewhere);
    const of = (...courses: (typeof first)[]) =>
      courses
        .map((one) => ({ id: String(one._id), code: one.code, title: one.title }))
        .sort((a, b) => String(a.code).localeCompare(String(b.code)));
    expect(await getProgramOutcomes(String(program._id))).toEqual({
      program: { id: String(program._id), code: program.code, name: program.name, department: null },
      canEdit: true,
      courses: 3,
      outcomes: [
        { ...outcome('PO1', 'One'), removable: false, courses: of(first, second) },
        { ...outcome('PO2', 'Two'), removable: true, courses: [] },
      ],
      missing: [
        { code: 'PO12', courses: of(first) },
        { code: 'PSO2', courses: of(second) },
      ],
    });
  });
});

describe('who sets and sees them', () => {
  it('whoever sets outcomes changes those of their own departments', async () => {
    const departmentId = newId();
    const [own, other] = [await makeProgram({ departmentId }), await makeProgram()];
    await asKeeper(departmentId, ['outcomes.manage']);
    expect(await add(own, 'po')).toMatchObject({ ok: true });
    expect(await getProgramOutcomes(String(own._id))).toMatchObject({ canEdit: true, outcomes: [{ code: 'PO1' }] });
    const notFound = { ok: false, code: 'NOT_FOUND', message: 'Programme not found.' };
    expect(await add(other, 'po')).toEqual(notFound);
    expect(await startOutcomes(form({ programId: String(other._id) }))).toEqual(notFound);
    expect(await remove(other, 'PO1')).toEqual(notFound);
    expect(await kept(other)).toEqual([]);
    await expect(getProgramOutcomes(String(other._id))).rejects.toThrow(NOT_FOUND);
    await expect(getProgramOutcomes('nope')).rejects.toThrow(NOT_FOUND);
  });

  it.each([['structure.manage'], ['reports.view']] as const)(
    '%s reads them and changes nothing',
    async (permission) => {
      const departmentId = newId();
      const program = await makeProgram({ departmentId, outcomes: [outcome('PO1', 'One')] });
      await asKeeper(departmentId, [permission]);
      expect(await getProgramOutcomes(String(program._id))).toMatchObject({ canEdit: false });
      const forbidden = { ok: false, code: 'FORBIDDEN' };
      expect(await add(program, 'po')).toMatchObject(forbidden);
      expect(await remove(program, 'PO1')).toMatchObject(forbidden);
      expect(await codes(program)).toEqual(['PO1']);
      await expect(getProgramOutcomes(String((await makeProgram())._id))).rejects.toThrow(NOT_FOUND);
    },
  );

  it('Reports holds what somebody may open, and nothing of a module that is off', async () => {
    const reports = async () => (await myReports()).map((one) => one.href);
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await reports()).toEqual([]);
    await asKeeper(newId(), ['outcomes.manage']);
    expect(await reports()).toEqual(['/reports/attainment']);
    await asKeeper(newId(), ['reports.view']);
    expect(await reports()).toEqual(['/reports/ce', '/reports/attainment', '/reports/engagement']);
    const workspaceId = await workspaceInScope();
    await Workspace.updateOne({ _id: workspaceId }, { $pull: { modules: { $in: ['evaluation', 'engagement'] } } });
    try {
      expect(await reports()).toEqual(['/reports/attainment']);
    } finally {
      await Workspace.updateOne(
        { _id: workspaceId },
        { $addToSet: { modules: { $each: ['evaluation', 'engagement'] } } },
      );
    }
  });

  it('a Dean and a Head of department read those of their part, and nobody else’s', async () => {
    const tag = newId().toHexString().slice(-6);
    const [school, other] = await School.create([
      { code: `A${tag}`, name: 'Engineering' },
      { code: `B${tag}`, name: 'Law' },
    ]);
    const [own, elsewhere] = await Department.create([
      { code: `A${tag}`, name: 'Computing', schoolId: school._id },
      { code: `B${tag}`, name: 'Contracts', schoolId: other._id },
    ]);
    const program = await makeProgram({ departmentId: own._id, outcomes: [outcome('PO1', 'One', 'Does one.')] });
    for (const who of [
      await makeUser({ presets: ['dean'], schoolId: school._id }),
      await makeUser({ presets: ['hod'], departmentId: own._id }),
    ]) {
      await signInAs(who);
      expect(await getProgramOutcomes(String(program._id))).toMatchObject({
        program: { name: program.name, department: 'Computing' },
        canEdit: false,
        outcomes: [{ code: 'PO1', statement: 'Does one.' }],
      });
      expect(await add(program, 'po')).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    }
    for (const who of [
      await makeUser({ presets: ['dean'], schoolId: other._id }),
      await makeUser({ presets: ['hod'], departmentId: elsewhere._id }),
    ]) {
      await signInAs(who);
      await expect(getProgramOutcomes(String(program._id))).rejects.toThrow(NOT_FOUND);
    }
  });

  it('a teacher is sent home', async () => {
    const program = await makeProgram();
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(getProgramOutcomes(String(program._id))).rejects.toMatchObject({ digest: HOME });
  });

  it('there are none where the university keeps no outcomes', async () => {
    await asAdmin();
    const program = await makeProgram();
    const workspace = { _id: await workspaceInScope() };
    await Workspace.updateOne(workspace, { $pull: { modules: 'outcomes' } });
    try {
      expect(await add(program, 'po')).toMatchObject({ code: 'NOT_FOUND' });
      await expect(getProgramOutcomes(String(program._id))).rejects.toThrow(NOT_FOUND);
    } finally {
      await Workspace.updateOne(workspace, { $addToSet: { modules: 'outcomes' } });
    }
  });
});

describe('the columns of a course’s map', () => {
  it('are the outcomes of every programme that teaches it, in the words of a class’s own programme first', async () => {
    const course = await mapped([0, 'PO1'], [1, 'PO14']);
    const id = newId().toHexString().slice(-6);
    const [first, own] = [
      await makeProgram({ code: `AA${id}`, outcomes: [outcome('PO1', 'Theirs'), outcome('PO2', 'Two')] }),
      await makeProgram({ code: `ZZ${id}`, outcomes: [outcome('PO1', 'Ours', 'As we say it.'), outcome('PSO1', 'S')] }),
    ];
    for (const program of [first, own]) await list(program, course);
    const teacher = await makeUser({ presets: ['teacher'] });
    const offering = await makeOffering({ courseId: course._id, programId: own._id, facultyIds: [teacher._id] });
    await signInAs(teacher);
    const unknown = { code: 'PO14', name: '', statement: '' };
    expect(await getOutcomeColumns(String(offering._id))).toEqual([
      { code: 'PO1', name: 'Ours', statement: 'As we say it.' },
      { code: 'PO2', name: 'Two', statement: '' },
      unknown,
      { code: 'PSO1', name: 'S', statement: '' },
    ]);
    // In the catalogue it belongs to none of them more than to another.
    await asAdmin();
    expect((await getCatalogCourse(String(course._id))).outcomes.map((one) => one.name)).toEqual([
      'Theirs',
      'Two',
      '',
      'S',
    ]);
  });

  it('are the NBA’s eleven for a course of no programme, and none where its programme has none', async () => {
    await asAdmin();
    const course = await mapped();
    const columns = async () => (await getCatalogCourse(String(course._id))).outcomes.map((one) => one.code);
    expect(await columns()).toEqual(NBA_ENGINEERING_POS.map((one) => one.code));
    await list(await makeProgram(), course);
    expect(await columns()).toEqual([]);
  });
});

describe('a programme’s attainment', () => {
  it('is of its own outcomes, by marks and answers, and says which links count for nothing', async () => {
    const departmentId = newId();
    const program = await makeProgram({
      departmentId,
      outcomes: [outcome('PO1', 'One', 'Does one.'), outcome('PO2', 'Two')],
    });
    const intake = await Intake.create({ programId: program._id, name: 'Batch O', startYear: 2026, sections: [] });
    const stored = async (value: number, indirect: number | null, ...links: Parameters<typeof mapped>) => {
      const course = await mapped(...links);
      const offering = await makeOffering({
        courseId: course._id,
        programId: program._id,
        intakeId: intake._id,
        departmentId,
      });
      await Attainment.create({
        offeringId: offering._id,
        courseId: course._id,
        programId: program._id,
        intakeId: intake._id,
        termId: newId(),
        config: SETTINGS.attainment.schema.parse({}),
        cells: course.coMap.map(({ coId, outcome: to, level }) => ({ coId, outcome: to, level })),
        outcomes: [...new Set(links.map(([, code]) => code))].map((code) => ({ code, value, indirect })),
        computedAt: new Date(),
      });
    };
    await stored(2.21, 2.03, [0, 'PO1'], [0, 'PO12'], [1, 'PO12']);
    await stored(1.79, null, [0, 'PO1']);
    const input = { programId: String(program._id), intakeId: String(intake._id) };
    const expected = {
      outcomes: [
        {
          code: 'PO1',
          name: 'One',
          statement: 'Does one.',
          direct: 2,
          indirect: 2.03,
          overall: 2.01,
          directOnly: false,
        },
        { code: 'PO2', name: 'Two', statement: '', direct: null, indirect: null, overall: null, directOnly: false },
      ],
      warnings: ['2 links go to PO12, which this programme does not have.'],
    };
    // Whoever reads the reports of the department, and whoever sets its outcomes.
    for (const permission of ['reports.view', 'outcomes.manage'] as const) {
      await asKeeper(departmentId, [permission]);
      expect(await getProgramAttainment(input)).toMatchObject({ ...expected, opensClasses: false });
      expect((await getAttainmentFilters({})).programmes.map((one) => one.id)).toEqual([String(program._id)]);
      await asKeeper(newId(), [permission]);
      await expect(getProgramAttainment(input)).rejects.toThrow(NOT_FOUND);
    }
    await asKeeper(departmentId, ['structure.manage']);
    await expect(getProgramAttainment(input)).rejects.toMatchObject({ digest: HOME });
  });
});
