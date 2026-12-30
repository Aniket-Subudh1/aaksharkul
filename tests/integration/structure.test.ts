import { beforeAll, describe, expect, it } from 'vitest';
import {
  addProgrammeCourse,
  removeProgrammeCourse,
  saveBaskets,
  saveIntake,
  saveDepartment,
  saveProgram,
  saveProgramOutcomes,
  saveSchool,
  saveTerm,
} from '@/app/(app)/structure/actions';
import { db } from '@/lib/db';
import {
  getProgram,
  getStructureCounts,
  listCurriculum,
  listDepartments,
  listPrograms,
  listTerms,
} from '@/lib/data/structure';
import { AuditLog } from '@/lib/models/audit-log';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { School } from '@/lib/models/school';
import { Term } from '@/lib/models/term';
import { form, makeCourse, makeOffering, makeProgram, makeUser, newId, signInAs } from '../factories';
import { switchBrowser } from '../next-request';

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
// `path` is a regular expression source: redirect() puts the target between semicolons in the error digest.
const redirectsTo = (path: string) => ({ digest: expect.stringMatching(new RegExp(`;${path};`)) });
const PROGRAM_PAGE = { ok: true, data: { next: expect.stringMatching(/^\/admin\/programs\/[a-f\d]{24}$/) } };
const SAVED = { ok: true };

beforeAll(async () => {
  await db();
  await Promise.all(
    [AuditLog, Department, Program, Intake, Course, CurriculumEntry, Offering, Term].map((m) => m.createCollection()),
  );
  await Program.createIndexes();
});

async function asAdmin() {
  await signInAs(await makeUser({ presets: ['admin'] }));
}

async function makeDepartment(code: string) {
  return Department.create({ code, name: `${code} department` });
}

describe('who may change the structure', () => {
  it('needs a session and the admin role', async () => {
    const fields = form({ code: 'X', name: 'X', status: 'active' });
    switchBrowser(new Map());
    expect(await saveDepartment(fields)).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    for (const presets of [['teacher'], ['hod'], ['support'], ['student']] as const) {
      await signInAs(await makeUser({ presets: [...presets] }));
      expect(await saveDepartment(fields)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    }
    expect(await Department.countDocuments({ code: 'X' })).toBe(0);
  });

  it('keeps every read behind the admin role', async () => {
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(listDepartments(1)).rejects.toMatchObject(redirectsTo('/home'));
    await expect(listPrograms(1, {})).rejects.toMatchObject(redirectsTo('/home'));
    await expect(getStructureCounts()).rejects.toMatchObject(redirectsTo('/home'));
    switchBrowser(new Map());
    await expect(listPrograms(1, {})).rejects.toMatchObject(redirectsTo('/login'));
  });
});

describe('getStructureCounts', () => {
  it('counts each thing, the courses without a semester and the programmes without a department', async () => {
    await asAdmin();
    await makeDepartment('CNT');
    const program = await makeProgram({ departmentId: null });
    await CurriculumEntry.create([
      { programId: program._id, courseId: newId(), courseCode: 'CNT1', semester: 3 },
      { programId: program._id, courseId: newId(), courseCode: 'CNT2' },
    ]);
    expect(await getStructureCounts()).toEqual({
      departments: await Department.countDocuments(),
      programs: await Program.countDocuments(),
      terms: await Term.countDocuments(),
      intakes: await Intake.countDocuments(),
      courses: 2,
      noSemester: 1,
      noDepartment: await Program.countDocuments({ departmentId: null }),
    });
  });
});

describe('saveDepartment', () => {
  it('creates with an upper-cased code, then rejects a repeat', async () => {
    await asAdmin();
    expect(await saveDepartment(form({ code: ' cse ', name: 'Computer Science', status: 'active' }))).toMatchObject({
      ok: true,
    });
    expect(await Department.findOne({ code: 'CSE' })).toMatchObject({ name: 'Computer Science' });
    expect(await saveDepartment(form({ code: 'Cse', name: 'Again', status: 'active' }))).toEqual({
      ok: false,
      code: 'CONFLICT',
      message: 'A department with code CSE already exists.',
    });
  });

  it('explains what is wrong with the fields', async () => {
    await asAdmin();
    const result = await saveDepartment(form({ code: 'A B', name: '', status: 'bogus' }));
    expect(result).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { code: ['Use letters, digits, - or _.'], name: ['Required.'] },
    });
  });

  it('updates in place and answers 404 for an unknown id', async () => {
    await asAdmin();
    const dept = await makeDepartment('ECE');
    expect(
      await saveDepartment(form({ id: String(dept._id), code: 'ECE', name: 'Electronics', status: 'archived' })),
    ).toEqual(SAVED);
    expect(await Department.findById(dept._id)).toMatchObject({ name: 'Electronics', status: 'archived' });
    expect(
      await saveDepartment(form({ id: String(newId()), code: 'GHOST', name: 'G', status: 'active' })),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });
});

describe('saveProgram', () => {
  it('gives a new programme the default PSO titles', async () => {
    await asAdmin();
    const dept = await makeDepartment('PRG1');
    const base = { departmentId: String(dept._id), durationSemesters: '8', status: 'active' };
    expect(await saveProgram(form({ ...base, code: 'btech-x', name: 'B.Tech X' }))).toMatchObject(PROGRAM_PAGE);
    expect((await Program.findOne({ code: 'BTECH-X' }).lean())?.outcomeTitles).toEqual([
      { code: 'PSO1', title: 'Higher education' },
      { code: 'PSO2', title: 'Entrepreneurship' },
      { code: 'PSO3', title: 'Placement' },
    ]);
  });

  it('rejects a repeated code and an unknown department', async () => {
    await asAdmin();
    const dept = await makeDepartment('PRG2');
    const fields = {
      code: 'DUP-P',
      name: 'P',
      departmentId: String(dept._id),
      durationSemesters: '8',
      status: 'active',
    };
    expect(await saveProgram(form(fields))).toMatchObject(PROGRAM_PAGE);
    expect(await saveProgram(form(fields))).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await saveProgram(form({ ...fields, code: 'NO-D', departmentId: String(newId()) }))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
    });
  });

  it('sets the department of a programme the course list created, and refuses to move one that has offerings', async () => {
    await asAdmin();
    const [from, to] = await Promise.all([makeDepartment('PRG3'), makeDepartment('PRG4')]);
    const program = await Program.create({ code: 'MOVE-P', name: 'Move' });
    const edit = (departmentId: string) =>
      form({
        id: String(program._id),
        code: 'MOVE-P',
        name: 'Moved',
        departmentId,
        durationSemesters: '6',
        status: 'active',
      });
    expect(await saveProgram(edit(String(from._id)))).toEqual(SAVED);
    expect(await Program.findById(program._id).lean()).toMatchObject({
      name: 'Moved',
      departmentId: from._id,
      durationSemesters: 6,
    });

    await makeOffering({ programId: program._id, departmentId: from._id });
    expect(await saveProgram(edit(String(to._id)))).toMatchObject({ ok: false, code: 'CONFLICT' });
  });
});

describe('saveProgramOutcomes', () => {
  it('titles the fixed codes and audits the change', async () => {
    await asAdmin();
    const program = await makeProgram();
    expect(
      await saveProgramOutcomes(
        form({ programId: String(program._id), title_PO1: 'Engineering knowledge', title_PSO1: 'Higher education' }),
      ),
    ).toMatchObject({ ok: true });
    expect((await Program.findById(program._id).lean())?.outcomeTitles).toEqual([
      { code: 'PO1', title: 'Engineering knowledge' },
      { code: 'PSO1', title: 'Higher education' },
    ]);
    expect(await AuditLog.countDocuments({ action: 'programme.outcomes_changed', entityId: program._id })).toBe(1);
  });
});

describe('saveBaskets', () => {
  it('renames a basket with its courses and refuses to remove one that lists courses', async () => {
    await asAdmin();
    const program = await makeProgram({ baskets: [{ name: 'Basket I' }, { name: 'Basket II' }] });
    const [one, two] = program.baskets;
    const course = await makeCourse();
    await CurriculumEntry.create({
      programId: program._id,
      courseId: course._id,
      courseCode: course.code ?? '',
      basket: 'Basket I',
    });
    const rows = (over: Record<string, string>) =>
      form({
        programId: String(program._id),
        rows: '2',
        basketId_0: String(one._id),
        name_0: 'Basket I',
        basketId_1: String(two._id),
        name_1: 'Basket II',
        ...over,
      });

    expect(await saveBaskets(rows({ remove_0: 'true' }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: 'Basket I lists 1 course. Move them first.',
    });
    // Swapping two names moves each basket's courses with it.
    expect(
      await saveBaskets(rows({ name_0: 'Basket II', name_1: 'Basket I', scope_0: 'core', minCredits_0: '16' })),
    ).toMatchObject({ ok: true });
    expect(await CurriculumEntry.findOne({ courseId: course._id }).lean()).toMatchObject({ basket: 'Basket II' });
    expect(
      (await Program.findById(program._id).lean())?.baskets.map((b) => [String(b._id), b.name, b.scope, b.minCredits]),
    ).toEqual([
      [String(one._id), 'Basket II', 'core', 16],
      [String(two._id), 'Basket I', null, null],
    ]);
    expect(await saveBaskets(rows({ name_0: 'Basket II', name_1: 'Basket I', remove_1: 'true' }))).toMatchObject({
      ok: true,
    });
    expect((await Program.findById(program._id).lean())?.baskets.map((b) => b.name)).toEqual(['Basket II']);
  });
});

describe('the curriculum', () => {
  it('adds a catalogue course by code into a basket, and removes it', async () => {
    await asAdmin();
    const program = await makeProgram({ baskets: [{ name: 'Basket I' }] });
    const course = await makeCourse({ code: 'DEMO7001', credits: { theory: 3, practice: 0, project: 1 } });
    const programId = String(program._id);
    expect(await addProgrammeCourse(form({ programId, code: 'demo 7001', basket: 'Basket I' }))).toMatchObject({
      ok: true,
    });
    expect(await addProgrammeCourse(form({ programId, code: 'DEMO7999' }))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
    });
    expect(await addProgrammeCourse(form({ programId, code: 'DEMO7001', basket: 'Basket IX' }))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
    });

    expect(await getProgram(programId)).toMatchObject({
      baskets: [{ name: 'Basket I', courses: 1, credits: 4 }],
      unbasketed: { courses: 0, credits: 0 },
    });
    expect((await listCurriculum(programId, 1, undefined)).rows).toEqual([
      {
        courseId: String(course._id),
        code: 'DEMO7001',
        title: course.title,
        credits: { theory: 3, practice: 0, project: 1 },
        semester: null,
        basket: 'Basket I',
      },
    ]);
    expect((await listCurriculum(programId, 1, '')).total).toBe(0);

    expect(await removeProgrammeCourse(form({ programId, courseId: String(course._id) }))).toMatchObject({ ok: true });
    expect(await CurriculumEntry.countDocuments({ programId })).toBe(0);
    expect(await AuditLog.countDocuments({ action: 'programme.curriculum_changed', entityId: program._id })).toBe(2);
  });
});

describe('saveIntake', () => {
  it('names a batch after its programme and years, splits its sections, and keeps one for each start year', async () => {
    await asAdmin();
    const program = await makeProgram({ code: 'BAT-1' });
    const fields = { programId: String(program._id), startYear: '2026', status: 'active' };
    expect(await saveIntake(form({ ...fields, sections: 'a, B  C' }))).toEqual(SAVED);
    expect(await Intake.findOne({ programId: program._id })).toMatchObject({
      name: 'BAT-1 2026–30',
      sections: ['A', 'B', 'C'],
    });
    expect(await saveIntake(form({ ...fields, sections: '' }))).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await saveIntake(form({ ...fields, sections: 'A, A' }))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { sections: ['Each section can appear once.'] },
    });
  });

  it('asks how long the programme takes first', async () => {
    await asAdmin();
    const program = await makeProgram({ durationSemesters: null });
    expect(
      await saveIntake(form({ programId: String(program._id), startYear: '2026', sections: '', status: 'active' })),
    ).toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('only edits a batch of the programme named in the form', async () => {
    await asAdmin();
    const [one, two] = await Promise.all([makeProgram({ code: 'BAT-2' }), makeProgram()]);
    const intake = await Intake.create({ programId: one._id, name: 'n', startYear: 2025 });
    const edit = (programId: string) =>
      form({ id: String(intake._id), programId, startYear: '2025', sections: 'A', status: 'active' });
    expect(await saveIntake(edit(String(two._id)))).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await saveIntake(edit(String(one._id)))).toEqual(SAVED);
    expect(await Intake.findById(intake._id)).toMatchObject({ name: 'BAT-2 2025–29', sections: ['A'] });
  });

  it('keeps a section that has students or classes', async () => {
    await asAdmin();
    const program = await makeProgram();
    const intake = await Intake.create({
      programId: program._id,
      name: 'n',
      startYear: 2024,
      sections: ['A', 'B', 'C', 'D'],
    });
    await makeUser({ programId: program._id, intakeId: intake._id, section: 'B' });
    await makeOffering({ programId: program._id, intakeId: intake._id, section: 'C' });
    const edit = (sections: string) =>
      form({ id: String(intake._id), programId: String(program._id), startYear: '2024', sections, status: 'active' });
    expect(await saveIntake(edit('A'))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      fieldErrors: { sections: ['B, C have students or classes. Move them first.'] },
    });
    expect(await saveIntake(edit('A B C'))).toEqual(SAVED);
    expect((await Intake.findById(intake._id).lean())?.sections).toEqual(['A', 'B', 'C']);
  });

  it('calls the batches of a programme by its new code and length', async () => {
    await asAdmin();
    const department = await makeDepartment('REN');
    const program = await makeProgram({ code: 'REN-1', departmentId: department._id });
    const intake = await Intake.create({ programId: program._id, name: 'n', startYear: 2025 });
    const fields = { id: String(program._id), name: 'Renamed', departmentId: String(department._id), status: 'active' };
    expect(await saveProgram(form({ ...fields, code: 'REN-2', durationSemesters: '6' }))).toEqual(SAVED);
    expect((await Intake.findById(intake._id).lean())?.name).toBe('REN-2 2025–28');
  });
});

describe('saveTerm', () => {
  const term = (code: string, extra: Record<string, string> = {}) =>
    form({ code, name: code, startsOn: '2026-07-20', endsOn: '2026-12-20', ...extra });

  it('stores calendar dates as midnight IST and works out the academic year', async () => {
    await asAdmin();
    expect(await saveTerm(term('T-DATES'))).toEqual(SAVED);
    const saved = await Term.findOne({ code: 'T-DATES' });
    expect(saved?.startsOn.toISOString()).toBe('2026-07-19T18:30:00.000Z');
    expect(saved?.endsOn.toISOString()).toBe('2026-12-19T18:30:00.000Z');
    expect(saved?.academicYear).toBe('2026-27');
    expect(await saveTerm(term('T-DATES', { id: String(saved?._id), startsOn: '2026-01-05' }))).toEqual(SAVED);
    expect((await Term.findOne({ code: 'T-DATES' }))?.academicYear).toBe('2025-26');
  });

  it('refuses a code that is taken and a term that ends before it starts', async () => {
    await asAdmin();
    await saveTerm(term('T-D'));
    expect(await saveTerm(term('T-D'))).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await saveTerm(term('T-E', { startsOn: '2026-12-20', endsOn: '2026-07-20' }))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { endsOn: ['The term must start before it ends.'] },
    });
  });

  it('says which terms are to come, running and over from their days', async () => {
    await asAdmin();
    const day = (days: number) => new Date(Date.now() + days * 86_400_000);
    const at = (code: string, from: number, to: number) => ({
      ...{ code, name: code, academicYear: '2026-27', startsOn: day(from), endsOn: day(to) },
    });
    await Term.create([at('S-OVER', -90, -10), at('S-NOW', -9, 90), at('S-NEXT', 120, 200)]);
    const rows = (await listTerms(1)).rows.filter((row) => row.code.startsWith('S-'));
    expect(rows.map((row) => [row.code, row.status])).toEqual([
      ['S-NEXT', 'upcoming'],
      ['S-NOW', 'current'],
      ['S-OVER', 'closed'],
    ]);
  });
});

describe('reads', () => {
  it('pages departments and joins the department code onto programmes', async () => {
    await asAdmin();
    const dept = await makeDepartment('RD-1');
    await Program.create({ code: 'RD-PROG', name: 'Reads', departmentId: dept._id, durationSemesters: 8 });
    const { rows, total } = await listPrograms(1, {});
    expect(rows.length).toBeLessThanOrEqual(10);
    expect(total).toBe(await Program.countDocuments());
    const placed = (await listPrograms(1, { departmentId: String(dept._id) })).rows;
    expect(placed.map((r) => [r.code, r.departmentCode])).toEqual([['RD-PROG', 'RD-1']]);
    expect((await listDepartments(1)).rows.length).toBeLessThanOrEqual(10);
  });

  it('searches programmes by code or name and filters them by department and status', async () => {
    await asAdmin();
    const dept = await makeDepartment('SRCH-D');
    await Program.create([
      { code: 'SRCH-ALPHA', name: 'Quillwork Studies', departmentId: dept._id },
      { code: 'SRCH-BETA', name: 'Other Things', departmentId: dept._id, status: 'archived' },
    ]);
    const codes = async (filters: Parameters<typeof listPrograms>[1]) =>
      (await listPrograms(1, filters)).rows.map((r) => r.code);
    expect(await codes({ q: 'quillwork' })).toEqual(['SRCH-ALPHA']);
    expect(await codes({ departmentId: String(dept._id) })).toEqual(['SRCH-ALPHA', 'SRCH-BETA']);
    expect(await codes({ departmentId: String(dept._id), status: 'archived' })).toEqual(['SRCH-BETA']);
    expect((await listPrograms(1, { q: 'quillwork' })).total).toBe(1);
  });

  it('answers 404 for a programme id that is invalid or unknown', async () => {
    await asAdmin();
    await expect(getProgram('nope')).rejects.toThrow(NOT_FOUND);
    await expect(getProgram(String(newId()))).rejects.toThrow(NOT_FOUND);
  });
});

// M14 (ROL-01): schools group departments.
describe('schools', () => {
  it('lets an admin add a school, refuses a duplicate code, and puts a department in it or takes it out', async () => {
    await asAdmin();
    const code = `S${newId().toHexString().slice(-6)}`.toUpperCase();
    expect(await saveSchool(form({ code, name: 'School of Engineering', status: 'active' }))).toMatchObject({
      ok: true,
    });
    expect(await saveSchool(form({ code, name: 'Again', status: 'active' }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    });
    const school = await School.findOne({ code }).lean();
    const dcode = `D${newId().toHexString().slice(-6)}`.toUpperCase();
    expect(
      await saveDepartment(form({ code: dcode, name: 'Physics', status: 'active', schoolId: String(school?._id) })),
    ).toMatchObject({ ok: true });
    const department = await Department.findOne({ code: dcode }).lean();
    expect(department?.schoolId).toEqual(school?._id);
    expect(
      await saveDepartment(
        form({ id: String(department?._id), code: dcode, name: 'Physics', status: 'active', schoolId: '' }),
      ),
    ).toMatchObject({ ok: true });
    expect((await Department.findById(department?._id).lean())?.schoolId).toBeNull();
    expect(
      await saveDepartment(form({ code: `${dcode}X`, name: 'X', status: 'active', schoolId: String(newId()) })),
    ).toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('is for admins only', async () => {
    await signInAs(await makeUser({ presets: ['teacher', 'hod'] }));
    expect(await saveSchool(form({ code: 'NOPE', name: 'Nope', status: 'active' }))).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
  });
});
