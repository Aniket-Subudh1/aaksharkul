import type { Types } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  addCourses,
  addDepartments,
  addIntakes,
  addPrograms,
  addProgrammeCourse,
  addTerms,
  removeProgrammeCourse,
  saveBaskets,
  saveDepartment,
  saveIntake,
  saveProgram,
  saveProgramOutcomes,
  saveSchool,
  saveTerm,
} from '@/app/(app)/structure/actions';
import {
  getProgram,
  getSetupState,
  getStructureCounts,
  listCurriculum,
  listDepartments,
  listDepartmentsForSelect,
  listIntakes,
  listPrograms,
  listSchools,
} from '@/lib/data/structure';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { Intake } from '@/lib/models/intake';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { School } from '@/lib/models/school';
import { Term } from '@/lib/models/term';
import type { Permission } from '@/lib/schemas/permissions';
import { form, makeCourse, makeOffering, makeProgram, makeUser, newId, signInAs } from '../factories';

// M24 (UNI-01, UNI-10): a university set up from the lists it already has, and who may change which part of it.

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const lines = (...rows: string[]) => form({ text: rows.join('\n') });
const said = (message: string) => ({ ok: true, data: { message } });
const refused = (...errors: string[]) => ({
  ok: false,
  code: 'VALIDATION',
  message: 'Nothing was added. Put these lines right, then add them again.',
  fieldErrors: { text: errors },
});

beforeAll(async () => {
  await db();
  await Promise.all(
    [AuditLog, Course, CurriculumEntry, Department, Intake, Offering, Program, School, Term].map((model) =>
      model.createIndexes(),
    ),
  );
});

const asAdmin = async () => signInAs(await makeUser({ presets: ['admin'] }));

// Someone who keeps the structure of one department, or of one school.
async function asKeeper(
  place: { departmentId: Types.ObjectId } | { schoolId: Types.ObjectId },
  permissions: Permission[] = ['structure.manage', 'courses.create'],
) {
  const user = await makeUser({ presets: ['schoolId' in place ? 'dean' : 'hod'], ...place });
  const role = await Role.create({
    ...{ name: `Keeper ${String(user._id)}`, description: 'Keeps a part', permissions },
    createdBy: user._id,
  });
  await Membership.updateOne({ userId: user._id }, { $push: { roleIds: role._id } });
  await signInAs(user);
  return user;
}

const lastImport = async () =>
  (await AuditLog.findOne({ action: 'structure.imported' }).sort({ _id: -1 }).lean())?.after;
const imports = () => AuditLog.countDocuments({ action: 'structure.imported' });

describe('departments, and their schools', () => {
  it('adds them, changes them by code, and says what was here already', async () => {
    await asAdmin();
    expect(
      await addDepartments(
        lines(
          'code, name, school code, school name',
          'cse, Computer Science, SOET, School of Engineering',
          'ECE, "Electronics, Communication", soet',
          'ENG, English',
        ),
      ),
    ).toEqual(said('3 departments added. 1 school added.'));
    const school = await School.findOne({ code: 'SOET' }).lean();
    expect(school).toMatchObject({ name: 'School of Engineering', status: 'active' });
    expect(await Department.findOne({ code: 'ECE' }).lean()).toMatchObject({
      ...{ name: 'Electronics, Communication', status: 'active', schoolId: school?._id },
    });
    expect(await Department.findOne({ code: 'ENG' }).lean()).toMatchObject({ schoolId: null });
    expect(await lastImport()).toEqual({
      ...{ step: 'departments', added: ['CSE', 'ECE', 'ENG'], changed: [], same: 0 },
      schools: { added: ['SOET'], changed: [], same: 0 },
    });

    // A line without a school leaves the one the department has.
    const again = [
      'CSE\tComputer Science and Engineering',
      'ECE\tElectronics, Communication\tSOET\tEngineering School',
    ];
    expect(await addDepartments(lines(...again))).toEqual(
      said('1 department changed, 1 already here. 1 school changed.'),
    );
    expect(await Department.findOne({ code: 'CSE' }).lean()).toMatchObject({
      ...{ name: 'Computer Science and Engineering', schoolId: school?._id },
    });
    expect(await lastImport()).toMatchObject({
      changed: [
        {
          code: 'CSE',
          from: { name: 'Computer Science', school: 'SOET' },
          to: { name: 'Computer Science and Engineering', school: 'SOET' },
        },
      ],
      schools: {
        changed: [{ code: 'SOET', from: { name: 'School of Engineering' }, to: { name: 'Engineering School' } }],
      },
    });

    // AC-M24-02: the same lines once more change nothing, and the log says so.
    expect(await addDepartments(lines(...again))).toEqual(said('2 departments already here.'));
    expect(await lastImport()).toMatchObject({ added: [], changed: [], same: 2 });
    expect(await Department.countDocuments({ code: { $in: ['CSE', 'ECE', 'ENG'] } })).toBe(3);
  });

  it('asks the name of a school that is new', async () => {
    await asAdmin();
    expect(await addDepartments(lines('MGT, Management, SOM', 'FIN, Finance, SOM'))).toEqual(
      refused('Line 1: SOM is a new school. Write its name after its code.'),
    );
    expect(await School.countDocuments({ code: 'SOM' })).toBe(0);
  });
});

describe('programmes', () => {
  it('names every wrong line at once and saves none of them', async () => {
    await asAdmin();
    await Department.create({ code: 'PD1', name: 'One' });
    const before = await imports();
    expect(
      await addPrograms(lines('PGOK, Fine, PD1, 8', 'PGNO, Nowhere, NOPE, 8', '', 'PGXL, Long, PD1, forty', 'PGSH')),
    ).toEqual(
      refused(
        'Line 2: There is no department NOPE. Add it under Departments first.',
        'Line 4: Write how long it takes in semesters, from 1 to 12.',
        'Line 5: This line has 1 value; it needs 4. If a name has a comma, put it in quotes.',
      ),
    );
    expect(await Program.countDocuments({ code: 'PGOK' })).toBe(0);
    expect(await imports()).toBe(before);
  });

  it('adds them, and a changed length renames their batches', async () => {
    await asAdmin();
    await Department.create({ code: 'PD2', name: 'Two' });
    expect(await addPrograms(lines('btx, B.Tech X, pd2, 8', 'MTX, M.Tech X, PD2, 4'))).toEqual(
      said('2 programmes added.'),
    );
    const program = await Program.findOne({ code: 'BTX' }).lean();
    expect(program).toMatchObject({ name: 'B.Tech X', durationSemesters: 8, status: 'active', baskets: [] });
    expect(program?.outcomeTitles.map((o) => o.code)).toEqual(['PSO1', 'PSO2', 'PSO3']);
    await addIntakes(lines('BTX, 2026'));
    expect(await addPrograms(lines('BTX, B.Tech X, PD2, 6', 'MTX, M.Tech X, PD2, 4'))).toEqual(
      said('1 programme changed, 1 already here.'),
    );
    expect(await Intake.findOne({ programId: program?._id }).lean()).toMatchObject({ name: 'BTX 2026–29' });
  });

  it('keeps a programme with classes in its department', async () => {
    await asAdmin();
    const [from] = await Department.create([
      { code: 'PD3', name: 'Three' },
      { code: 'PD4', name: 'Four' },
    ]);
    const program = await makeProgram({ code: 'STAY', name: 'Stay', departmentId: from._id });
    expect(await addPrograms(lines('STAY, Stay, PD4, 8'))).toEqual(said('1 programme changed.'));
    await addPrograms(lines('STAY, Stay, PD3, 8'));
    await makeOffering({ programId: program._id, departmentId: from._id });
    expect(await addPrograms(lines('STAY, Stay, PD4, 8'))).toEqual(
      refused('Line 1: STAY has classes, so it cannot move to another department.'),
    );
  });
});

describe('batches', () => {
  it('names each after its programme and years, and only ever gains sections', async () => {
    await asAdmin();
    const program = await makeProgram({ code: 'BB1' });
    expect(await addIntakes(lines('BB1, 2026-30, A B', 'BB1, 2025, a, b, c', 'BB1, 2024'))).toEqual(
      said('3 batches added.'),
    );
    const batches = async () =>
      (await Intake.find({ programId: program._id }).sort({ startYear: -1 }).lean()).map((b) => [
        b.name,
        b.sections,
        b.status,
      ]);
    expect(await batches()).toEqual([
      ['BB1 2026–30', ['A', 'B'], 'active'],
      ['BB1 2025–29', ['A', 'B', 'C'], 'active'],
      ['BB1 2024–28', [], 'active'],
    ]);
    expect(await addIntakes(lines('BB1, 2026, B C', 'BB1, 2025, A'))).toEqual(said('1 batch changed, 1 already here.'));
    expect((await batches()).slice(0, 2).map(([, sections]) => sections)).toEqual([
      ['A', 'B', 'C'],
      ['A', 'B', 'C'],
    ]);
  });

  it('refuses a programme that is not here, one whose length nobody has said, and more than 20 sections', async () => {
    await asAdmin();
    await makeProgram({ code: 'BB2', durationSemesters: null });
    const full = await makeProgram({ code: 'BB3' });
    const sections = Array.from({ length: 20 }, (_, i) => `S${i}`);
    await Intake.create({ programId: full._id, name: 'n', startYear: 2026, sections });
    expect(await addIntakes(lines('BB0, 2026', 'BB2, 2026', 'BB3, 2026, T'))).toEqual(
      refused(
        'Line 1: There is no programme BB0. Add it under Programmes first.',
        'Line 2: Say how many semesters BB2 takes first: add it again under Programmes.',
        'Line 3: A batch has at most 20 sections.',
      ),
    );
  });
});

describe('terms', () => {
  it('adds them with the academic year worked out, and moves the days of one that is here', async () => {
    await asAdmin();
    expect(
      await addTerms(
        lines('T26-ODD, Odd semester 2026, 15-07-2026, 10-12-2026', 'T26-EVEN, Even semester, 2027-01-05, 20/05/2027'),
      ),
    ).toEqual(said('2 terms added.'));
    expect(await Term.findOne({ code: 'T26-EVEN' }).lean()).toMatchObject({
      ...{ name: 'Even semester', academicYear: '2026-27', startsOn: new Date('2027-01-04T18:30:00.000Z') },
    });
    expect(await addTerms(lines('T26-ODD, Odd semester 2026, 15-07-2026, 20-12-2026'))).toEqual(
      said('1 term changed.'),
    );
    expect((await Term.findOne({ code: 'T26-ODD' }).lean())?.endsOn).toEqual(new Date('2026-12-19T18:30:00.000Z'));
  });
});

describe('courses', () => {
  it('adds each to its programme’s semester, making those the catalogue does not have', async () => {
    await asAdmin();
    const one = await makeProgram({ code: 'CC1', baskets: [{ name: 'Core', scope: 'core' }] });
    const two = await makeProgram({ code: 'CC2' });
    const kept = await makeCourse({ code: 'CCX1', title: 'Physics', credits: { theory: 3, practice: 1, project: 0 } });
    const rows = [
      'CCX1, physics, 3-1-0, CC1, 1, core',
      'ccx 2, Data Structures, 3-0-1, CC1, 3',
      'CCX2, Data Structures, 3-0-1, CC2, 4, Open electives',
      'CCX3, Machine Learning, 2-1-0, CC1, 5, Electives I',
      'CCX4, Robotics, 2-1-0, CC1, 5, electives i',
    ];
    expect(await addCourses(lines(...rows))).toEqual(said('5 courses added.'));
    expect(await Course.findById(kept._id).lean()).toMatchObject({ title: 'Physics' });
    expect(await Course.findOne({ code: 'CCX2' }).lean()).toMatchObject({
      ...{ title: 'Data Structures', status: 'active', coordinatorId: null },
      credits: { theory: 3, practice: 0, project: 1 },
    });
    const listed = async (programId: Types.ObjectId) =>
      (await CurriculumEntry.find({ programId }).sort({ courseCode: 1 }).lean()).map((e) => [
        e.courseCode,
        e.semester,
        e.basket,
      ]);
    expect(await listed(one._id)).toEqual([
      ['CCX1', 1, 'Core'],
      ['CCX2', 3, null],
      ['CCX3', 5, 'Electives I'],
      ['CCX4', 5, 'Electives I'],
    ]);
    expect(await listed(two._id)).toEqual([['CCX2', 4, 'Open electives']]);
    // Students choose from a basket a line brings.
    expect((await Program.findById(one._id).lean())?.baskets.map((b) => [b.name, b.scope])).toEqual([
      ['Core', 'core'],
      ['Electives I', 'choice'],
    ]);
    expect(await lastImport()).toEqual({
      step: 'courses',
      added: ['CCX1 in CC1', 'CCX2 in CC1', 'CCX2 in CC2', 'CCX3 in CC1', 'CCX4 in CC1'],
      ...{ changed: [], same: 0, catalogue: ['CCX2', 'CCX3', 'CCX4'] },
      baskets: [
        { code: 'CC1', names: ['Electives I'] },
        { code: 'CC2', names: ['Open electives'] },
      ],
    });

    expect(await addCourses(lines(...rows))).toEqual(said('5 courses already here.'));
    // Another semester moves it; no basket on the line leaves the one it has.
    expect(await addCourses(lines('CCX3, Machine Learning, 2-1-0, CC1, 6'))).toEqual(said('1 course changed.'));
    expect(await listed(one._id)).toContainEqual(['CCX3', 6, 'Electives I']);
    expect(await Course.countDocuments({ code: 'CCX2' })).toBe(1);
  });

  it('refuses what does not agree with the catalogue or the programme', async () => {
    await asAdmin();
    await makeProgram({ code: 'CC3', durationSemesters: 4 });
    const credits = { theory: 4, practice: 0, project: 0 };
    await makeCourse({ code: 'CCY1', title: 'Chemistry', credits });
    await makeCourse({ code: 'CCY2', title: 'Biology', credits, status: 'archived' });
    expect(
      await addCourses(
        lines(
          'CCY1, Physics, 4-0-0, CC3, 1',
          'CCY2, Biology, 4-0-0, CC3, 1',
          'CCY3, New, 4-0-0, CC3, 5',
          'CCY4, New, 4-0-0, CC9, 1',
          'CCY5, New, four, CC3, 1',
        ),
      ),
    ).toEqual(
      refused(
        'Line 1: CCY1 is called Chemistry in the catalogue. Write that, or change it there first.',
        'Line 2: CCY2 is archived in the catalogue. Put it back there first.',
        'Line 3: CC3 takes 4 semesters.',
        'Line 4: There is no programme CC9. Add it under Programmes first.',
        'Line 5: Write the credits as theory-practical-project, like 3-1-0.',
      ),
    );
    expect(await addCourses(lines('CCY1, Chemistry, 3-1-0, CC3, 1'))).toEqual(
      refused('Line 1: CCY1 has 4-0-0 credits in the catalogue. Write those, or change them there first.'),
    );
    expect(await Course.countDocuments({ code: { $in: ['CCY3', 'CCY4', 'CCY5'] } })).toBe(0);
  });

  it('keeps a programme to 1,000 courses and 12 baskets', async () => {
    await asAdmin();
    const baskets = Array.from({ length: 12 }, (_, i) => ({ name: `Basket ${i + 1}` }));
    const program = await makeProgram({ code: 'CC4', baskets });
    await CurriculumEntry.insertMany(
      Array.from({ length: 999 }, (_, i) => ({ programId: program._id, courseId: newId(), courseCode: `F${i}` })),
    );
    expect(await addCourses(lines('CCZ1, One, 1-0-0, CC4, 1', 'CCZ2, Two, 1-0-0, CC4, 1, Basket 13'))).toEqual(
      refused(
        'CC4 would list 1001 courses; a programme lists at most 1000.',
        'CC4 would have 13 baskets; a programme has at most 12.',
      ),
    );
    expect(await addCourses(lines('CCZ1, One, 1-0-0, CC4, 1, basket 12'))).toEqual(said('1 course added.'));
  });
});

describe('someone who keeps one department', () => {
  async function twoDepartments() {
    const tag = newId().toHexString().slice(-5).toUpperCase();
    const [mine, other] = await Department.create([
      { code: `M${tag}`, name: 'Mine' },
      { code: `O${tag}`, name: 'Other' },
    ]);
    const [own, theirs] = await Promise.all([
      makeProgram({ code: `MP${tag}`, departmentId: mine._id }),
      makeProgram({ code: `OP${tag}`, departmentId: other._id }),
    ]);
    const intake = await Intake.create({ programId: theirs._id, name: 'n', startYear: 2025 });
    return { mine, other, own, theirs, intake };
  }

  it('reads that department, its programmes and what hangs from them, and nothing of another', async () => {
    const { mine, other, own, theirs } = await twoDepartments();
    await asKeeper({ departmentId: mine._id });
    expect((await listDepartments(1)).rows.map((d) => d.code)).toEqual([mine.code]);
    expect((await listDepartmentsForSelect()).map((d) => d.id)).toEqual([String(mine._id)]);
    expect((await listPrograms(1, {})).rows.map((p) => p.code)).toEqual([own.code]);
    expect((await listPrograms(1, { departmentId: String(other._id) })).rows.map((p) => p.code)).toEqual([own.code]);
    expect(await getStructureCounts()).toMatchObject({ departments: 1, programs: 1, intakes: 0, noDepartment: 0 });
    expect(await listSchools()).toEqual([]);
    expect(await getSetupState()).toBeNull();
    expect((await getProgram(String(own._id))).code).toBe(own.code);
    await expect(getProgram(String(theirs._id))).rejects.toThrow(NOT_FOUND);
    await expect(listIntakes(String(theirs._id), 1)).rejects.toThrow(NOT_FOUND);
    await expect(listCurriculum(String(theirs._id), 1, undefined)).rejects.toThrow(NOT_FOUND);
  });

  it('changes nothing of the whole university, and nothing of another department', async () => {
    const { mine, other, own, theirs, intake } = await twoDepartments();
    await asKeeper({ departmentId: mine._id });
    const forbidden = { ok: false, code: 'FORBIDDEN' };
    const detail = { name: 'X', status: 'active' };
    expect(await saveSchool(form({ ...detail, code: 'KS' }))).toMatchObject(forbidden);
    expect(await saveTerm(form({ code: 'KT', name: 'X', startsOn: '2026-07-01', endsOn: '2026-12-01' }))).toMatchObject(
      forbidden,
    );
    expect(await saveDepartment(form({ ...detail, code: 'KD' }))).toMatchObject(forbidden);
    expect(await saveDepartment(form({ ...detail, id: String(mine._id), code: 'KD' }))).toMatchObject(forbidden);
    expect(await addDepartments(lines('KD, Mine'))).toMatchObject(forbidden);
    expect(await addTerms(lines('KT, Term, 01-07-2026, 01-12-2026'))).toMatchObject(forbidden);

    const notFound = { ok: false, code: 'NOT_FOUND' };
    const programId = String(theirs._id);
    const programme = { code: 'KP', name: 'X', durationSemesters: '8', status: 'active' };
    expect(await saveProgram(form({ ...programme, id: programId, departmentId: String(mine._id) }))).toMatchObject(
      notFound,
    );
    expect(await saveProgram(form({ ...programme, departmentId: String(other._id) }))).toMatchObject({
      code: 'VALIDATION',
    });
    expect(
      await saveProgram(form({ ...programme, id: String(own._id), departmentId: String(other._id) })),
    ).toMatchObject({ code: 'VALIDATION' });
    const batch = { startYear: '2025', sections: 'A', status: 'active' };
    expect(await saveIntake(form({ ...batch, programId }))).toMatchObject(notFound);
    // Another programme's batch, sent beside one of their own.
    expect(await saveIntake(form({ ...batch, id: String(intake._id), programId: String(own._id) }))).toMatchObject(
      notFound,
    );
    expect(await saveProgramOutcomes(form({ programId, title_PO1: 'X' }))).toMatchObject(notFound);
    expect(await saveBaskets(form({ programId, rows: '1', name_0: 'X' }))).toMatchObject(notFound);
    const course = await makeCourse();
    expect(await addProgrammeCourse(form({ programId, code: course.code ?? '' }))).toMatchObject(notFound);
    expect(await removeProgrammeCourse(form({ programId, courseId: String(course._id) }))).toMatchObject(notFound);

    const away = (code: string) => `${code} is a programme of a department you do not look after.`;
    expect(await addPrograms(lines(`KP, X, ${other.code}, 8`, `${theirs.code}, X, ${mine.code}, 8`))).toEqual(
      refused(`Line 1: ${other.code} is a department you do not look after.`, `Line 2: ${away(theirs.code)}`),
    );
    expect(await addIntakes(lines(`${own.code}, 2026`, `${theirs.code}, 2026`))).toEqual(
      refused(`Line 2: ${away(theirs.code)}`),
    );
    expect(await addCourses(lines(`KC1, X, 1-0-0, ${theirs.code}, 1`))).toEqual(
      refused(`Line 1: ${away(theirs.code)}`),
    );
    expect(await Program.findById(theirs._id).lean()).toMatchObject({ code: theirs.code, name: theirs.name });
    expect((await Intake.findById(intake._id).lean())?.sections).toEqual([]);
  });

  it('keeps its programmes, batches and courses, and coordinates the courses they add', async () => {
    const { mine, own } = await twoDepartments();
    const keeper = await asKeeper({ departmentId: mine._id });
    const code = `N${mine.code}`;
    expect(await addPrograms(lines(`${code}, New, ${mine.code}, 4`))).toEqual(said('1 programme added.'));
    expect(await addIntakes(lines(`${code}, 2026, A B`))).toEqual(said('1 batch added.'));
    expect(await addCourses(lines(`C${code}, Fresh, 1-0-0, ${code}, 1`))).toEqual(said('1 course added.'));
    expect((await Course.findOne({ code: `C${code}` }).lean())?.coordinatorId).toEqual(keeper._id);
    expect(
      await saveIntake(form({ programId: String(own._id), startYear: '2026', sections: 'A', status: 'active' })),
    ).toEqual({ ok: true });
  });

  it('adds only courses the catalogue has when they may not make one', async () => {
    const { mine, own } = await twoDepartments();
    const course = await makeCourse({ title: 'Here', credits: { theory: 1, practice: 0, project: 0 } });
    await asKeeper({ departmentId: mine._id }, ['structure.manage']);
    const row = (code: string | null | undefined, title: string) => `${code}, ${title}, 1-0-0, ${own.code}, 1`;
    expect(await addCourses(lines(row(course.code, 'Here'), row('KNEW1', 'Not here')))).toEqual(
      refused('Line 2: KNEW1 is not in the catalogue, and you cannot add courses to it.'),
    );
    expect(await addCourses(lines(row(course.code, 'Here')))).toEqual(said('1 course added.'));
  });
});

describe('someone who keeps one school', () => {
  it('changes its departments and no others', async () => {
    const tag = newId().toHexString().slice(-5).toUpperCase();
    const [mine, other] = await School.create([
      { code: `SM${tag}`, name: 'Mine' },
      { code: `SO${tag}`, name: 'Other' },
    ]);
    const outside = await Department.create({ code: `DO${tag}`, name: 'Outside', schoolId: other._id });
    await asKeeper({ schoolId: mine._id });
    const fields = (code: string, schoolId: string) => ({ code, name: 'D', status: 'active', schoolId });
    expect(await saveDepartment(form(fields(`DM${tag}`, String(mine._id))))).toEqual({ ok: true });
    const made = await Department.findOne({ code: `DM${tag}` }).lean();
    const id = String(made?._id);
    expect(await saveDepartment(form({ ...fields(`DN${tag}`, String(mine._id)), id }))).toEqual({ ok: true });
    for (const refusedTo of [
      { ...fields(`DN${tag}`, String(other._id)), id },
      { ...fields(`DN${tag}`, ''), id },
      { ...fields(`DO${tag}`, String(mine._id)), id: String(outside._id) },
      fields(`DX${tag}`, ''),
    ]) {
      expect(await saveDepartment(form(refusedTo))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    }
    expect((await listDepartments(1)).rows.map((d) => d.code)).toEqual([`DN${tag}`]);
    expect((await listSchools()).map((s) => [s.code, s.departments])).toEqual([[`SM${tag}`, 1]]);
  });
});

describe('the activity log and the set-up’s progress', () => {
  it('says who made or changed what, and what it was before', async () => {
    await asAdmin();
    const fields = { code: 'AUD', name: 'Audited', status: 'active' };
    await saveSchool(form(fields));
    const school = await School.findOne({ code: 'AUD' }).lean();
    await saveSchool(form({ ...fields, id: String(school?._id), name: 'Renamed' }));
    const entries = await AuditLog.find({ entity: 'school', entityId: String(school?._id) })
      .sort({ _id: 1 })
      .lean();
    expect(entries.map(({ action, before, after }) => ({ action, before, after }))).toEqual([
      { action: 'school.created', before: undefined, after: fields },
      { action: 'school.updated', before: fields, after: { ...fields, name: 'Renamed' } },
    ]);
  });

  it('counts what there is, and the students in no batch', async () => {
    await asAdmin();
    const before = await getSetupState();
    const program = await makeProgram();
    await makeUser({ programId: program._id, intakeId: newId() });
    await makeUser();
    await makeUser({ presets: ['teacher'] });
    const after = await getSetupState();
    expect(after).toMatchObject({
      students: (before?.students ?? 0) + 2,
      unplaced: (before?.unplaced ?? 0) + 1,
    });
  });
});
