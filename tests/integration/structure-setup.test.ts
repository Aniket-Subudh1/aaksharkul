import type { Types } from 'mongoose';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  addCourses,
  addDepartments,
  addIntakes,
  addPrograms,
  addProgrammeCourse,
  addSchools,
  addTerms,
  removeBasket,
  removeProgrammeCourse,
  saveBasket,
  saveDepartment,
  saveIntake,
  saveProgram,
  saveProgrammeCourse,
  saveProgramOutcomes,
  saveSchool,
  saveTerm,
} from '@/app/(app)/structure/actions';
import {
  getProgram,
  getSetupDone,
  getSetupState,
  listCurriculum,
  listDepartments,
  listDepartmentsForSelect,
  listIntakes,
  listProgramPlans,
  listPrograms,
  listSchools,
  type SetupState,
} from '@/lib/data/structure';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { SETUP_STEPS, setupDone } from '@/lib/domain/setup';
import { AuditLog } from '@/lib/models/audit-log';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { Intake } from '@/lib/models/intake';
import { MarkingPolicy } from '@/lib/models/marking-policy';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { School } from '@/lib/models/school';
import { Term } from '@/lib/models/term';
import { Workspace } from '@/lib/models/workspace';
import { FIRST_RULES } from '@/lib/schemas/marking';
import type { Permission } from '@/lib/schemas/permissions';
import { withWorkspace, workspaceInScope } from '@/lib/tenancy';
import {
  form,
  makeCourse,
  makeOffering,
  makeProgram,
  makeUser,
  newId,
  rowsForm,
  signInAs,
  TEST_WORKSPACE_ID,
} from '../factories';
import { switchBrowser } from '../next-request';

// M24 (UNI-01, UNI-10): a university set up several records at a time, and who may add to or change which part of it.

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
type Doc = { _id: Types.ObjectId };

// How many sections the students of a year have.
const sectionsOf = (program: Doc, year: number) => `sections_${String(program._id)}_${year}`;
// A course of a semester: the catalogue knows the title and the credits of one it has.
const course = (semester: number, code: string, title = '', theory = '', practice = '', project = '') => ({
  semester: String(semester),
  code,
  title,
  theory,
  practice,
  project,
});

const said = (message: string) => ({ ok: true, data: { message } });
// What is wrong, under the name of the box it stands at.
const refused = (at: Record<string, string>, message = 'Nothing is saved yet. Put the marked boxes right first.') => ({
  ok: false,
  code: 'VALIDATION',
  message,
  fieldErrors: Object.fromEntries(Object.entries(at).map(([box, words]) => [box, [words]])),
});
// Said before anything is looked up, of boxes that hold what they cannot.
const mistyped = (at: Record<string, string>) => refused(at, 'Please correct the highlighted fields.');
const cannot = (doing: string) => ({
  ok: false,
  code: 'FORBIDDEN',
  message: `You look after a part of this workspace, so you cannot ${doing}.`,
});
const notFound = { ok: false, code: 'NOT_FOUND', message: 'Programme not found.' };
const notInUse = { ...notFound, message: 'One of these programmes is no longer in use. Reload the page.' };
const meanwhile = {
  ok: false,
  code: 'CONFLICT',
  message: 'Someone else added one of these just now. Press the button again.',
};

beforeAll(async () => {
  await db();
  await Promise.all(
    [AuditLog, Course, CurriculumEntry, Department, Intake, Offering, Program, School, Term].map((model) =>
      model.createIndexes(),
    ),
  );
});
afterEach(() => vi.restoreAllMocks());

async function asAdmin() {
  const admin = await makeUser({ presets: ['admin'] });
  await signInAs(admin);
  return admin;
}

// Someone who keeps the structure of one department, or of one school.
async function asKeeper(
  place: { departmentId: Types.ObjectId } | { schoolId: Types.ObjectId },
  permissions: Permission[] = ['structure.manage', 'courses.create'],
) {
  const user = await makeUser({ presets: ['schoolId' in place ? 'dean' : 'hod'], ...place });
  const role = await Role.create({
    name: `Keeper ${String(user._id)}`,
    description: 'Keeps a part',
    permissions,
    createdBy: user._id,
  });
  await Membership.updateOne({ userId: user._id }, { $push: { roleIds: role._id } });
  await signInAs(user);
  return user;
}

// A record of another university.
const elsewhere = <T>(make: () => Promise<T>) => withWorkspace(String(newId()), make);

// What a list leaves in the activity log: one line, on the workspace.
const ADDED = { action: 'structure.added', entity: 'workspace', entityId: TEST_WORKSPACE_ID };
const lastAdded = async () => (await AuditLog.findOne(ADDED).sort({ _id: -1 }).lean())?.after;
const additions = () => AuditLog.countDocuments(ADDED);

const listed = async (program: Doc) =>
  (await CurriculumEntry.find({ programId: program._id }).sort({ courseCode: 1 }).lean()).map((e) => [
    e.courseCode,
    e.semester,
    e.basket,
  ]);

describe('schools', () => {
  it('adds them, says what was here already, and goes on to the departments while there are none', async () => {
    const admin = await asAdmin();
    expect(await getSetupState()).toMatchObject({ schools: 0, departments: 0, lastTerm: null });
    const rows = [
      { name: 'School of Engineering', code: 'soe' },
      { name: ' School of Management ', code: 'SOM' },
    ];
    const next = '/structure?new=departments';
    expect(await addSchools(rowsForm(rows))).toEqual({ ok: true, data: { message: '2 schools added.', next } });
    expect(await School.find({}, { _id: 0, code: 1, name: 1, status: 1 }).sort({ code: 1 }).lean()).toEqual([
      { code: 'SOE', name: 'School of Engineering', status: 'active' },
      { code: 'SOM', name: 'School of Management', status: 'active' },
    ]);
    expect(await AuditLog.find(ADDED).lean()).toMatchObject([
      { actorId: admin._id, after: { what: 'schools', added: ['SOE', 'SOM'] } },
    ]);

    // The same name in other letters is the same school, and stays written as it was.
    const more = [{ name: 'school of  engineering', code: 'SOE' }, rows[1], { name: 'School of Law', code: 'SOL' }];
    expect(await addSchools(rowsForm(more))).toEqual({
      ok: true,
      data: { message: '1 school added, 2 here already.', next },
    });
    expect(await lastAdded()).toEqual({ what: 'schools', added: ['SOL'] });
    expect((await School.findOne({ code: 'SOE' }).lean())?.name).toBe('School of Engineering');

    await Department.create({ code: 'FIRST', name: 'First department' });
    expect(await addSchools(rowsForm(more))).toEqual(said('3 schools were here already.'));
    expect([await School.countDocuments(), await additions()]).toEqual([3, 2]);
  });

  it('refuses a code that a school of another name has, which keeps its name', async () => {
    await asAdmin();
    await School.create({ code: 'TAKEN', name: 'School of Design' });
    const rows = [{ name: 'School of Drama', code: 'DRAMA' }, null, { name: 'School of Dance', code: 'taken' }];
    expect(await addSchools(rowsForm(rows))).toEqual(
      refused({ code_2: 'TAKEN is here already: School of Design. Give this one another code.' }),
    );
    expect(await School.countDocuments({ code: 'DRAMA' })).toBe(0);
    expect((await School.findOne({ code: 'TAKEN' }).lean())?.name).toBe('School of Design');
  });

  it('asks for one row at least, and takes up to 200 at a time', async () => {
    await asAdmin();
    const many = (count: number) => Array.from({ length: count }, (_, i) => ({ name: `Many ${i}`, code: `MANY${i}` }));
    expect(await addSchools(rowsForm([null, { name: ' ', code: '' }]))).toEqual(
      refused({}, 'Fill in at least one row.'),
    );
    expect(await addSchools(rowsForm(many(201)))).toEqual(refused({}, 'Add up to 200 at a time.'));
    expect(await School.countDocuments({ code: /^MANY/ })).toBe(0);
    // Rows are numbered on, so once a hundred were taken away the last ones have higher numbers.
    const away = Array.from({ length: 100 }, () => null);
    expect(await addSchools(rowsForm([...away, ...many(200)]))).toMatchObject(said('200 schools added.'));
  });

  it('saves none when someone else adds one of them at that moment, and the others at the next try', async () => {
    await asAdmin();
    const rows = [
      { name: 'School of Arts', code: 'ARTS' },
      { name: 'School of Music', code: 'MUSIC' },
    ];
    const write = School.insertMany.bind(School);
    vi.spyOn(School, 'insertMany').mockImplementationOnce(async (...args) => {
      await School.create({ code: 'MUSIC', name: 'School of Music' });
      return write(...args);
    });
    expect(await addSchools(rowsForm(rows))).toEqual(meanwhile);
    expect(await School.countDocuments({ code: 'ARTS' })).toBe(0);
    expect(await addSchools(rowsForm(rows))).toMatchObject(said('1 school added, 1 here already.'));
  });
});

describe('departments', () => {
  it('adds them, each in its school or in none, and says what was here already', async () => {
    await asAdmin();
    const school = await School.create({ code: 'DS1', name: 'Engineering' });
    const schoolId = String(school._id);
    const rows = [
      { name: 'Computer Science', code: 'cse', schoolId },
      { name: 'Electronics, Communication', code: 'ECE', schoolId },
      { name: 'English', code: 'ENG', schoolId: '' },
    ];
    expect(await addDepartments(rowsForm(rows))).toEqual(said('3 departments added.'));
    expect(await Department.findOne({ code: 'CSE' }).lean()).toMatchObject({
      name: 'Computer Science',
      status: 'active',
      schoolId: school._id,
    });
    expect(await Department.findOne({ code: 'ENG' }).lean()).toMatchObject({ schoolId: null });
    expect(await lastAdded()).toEqual({ what: 'departments', added: ['CSE', 'ECE', 'ENG'] });
    expect(await addDepartments(rowsForm([...rows, { name: 'Physics', code: 'PHY', schoolId: '' }]))).toEqual(
      said('1 department added, 3 here already.'),
    );
    expect(await lastAdded()).toEqual({ what: 'departments', added: ['PHY'] });
  });

  it('marks every box that disagrees with what is here at once, and then adds and changes nothing', async () => {
    await asAdmin();
    const school = await School.create({ code: 'DS2', name: 'Science' });
    const foreign = await elsewhere(() => School.create({ code: 'DS3', name: 'Another university’s' }));
    const schoolId = String(school._id);
    await Department.create([
      { code: 'DW1', name: 'Botany', schoolId: school._id },
      { code: 'DW2', name: 'Zoology', schoolId: null },
    ]);
    const before = await additions();
    const rows = [
      { name: 'New', code: 'DW3', schoolId },
      null,
      { name: 'Plant science', code: 'dw1', schoolId },
      { name: 'Zoology', code: 'DW2', schoolId },
      { name: 'New as well', code: 'DW3', schoolId },
      { name: 'Of a school that has gone', code: 'DW4', schoolId: String(newId()) },
      { name: 'Of another university', code: 'DW5', schoolId: String(foreign._id) },
    ];
    expect(await addDepartments(rowsForm(rows))).toEqual(
      refused({
        code_2: 'DW1 is here already: Botany. Give this one another code, or change that one on its own.',
        code_3: 'DW2 is here already: Zoology. Give this one another code, or change that one on its own.',
        code_4: 'DW3 is on a row above already.',
        schoolId_5: 'Choose the school again.',
        schoolId_6: 'Choose the school again.',
      }),
    );
    expect(await Department.find({ code: /^DW/ }).sort({ code: 1 }).lean()).toMatchObject([
      { code: 'DW1', name: 'Botany', schoolId: school._id },
      { code: 'DW2', name: 'Zoology', schoolId: null },
    ]);
    expect(await additions()).toBe(before);
  });
});

describe('programmes', () => {
  it('names every wrong box at once, by the number of its row, and saves none of them', async () => {
    await asAdmin();
    const department = await Department.create({ code: 'PD1', name: 'One' });
    const departmentId = String(department._id);
    const before = await additions();
    const rows = [
      { name: 'Fine', code: 'PGOK', departmentId, semesters: '8' },
      { name: '', code: 'PG 1', departmentId, semesters: '13' },
      null,
      { name: '', code: '', departmentId: '', semesters: '' },
      { name: 'Half', code: 'PG2', departmentId, semesters: '7.5' },
      { name: 'In letters', code: 'PG3', departmentId, semesters: 'eight' },
    ];
    expect(await addPrograms(rowsForm(rows))).toEqual(
      mistyped({
        name_1: 'Required.',
        code_1: 'Use letters, digits, - or _.',
        semesters_1: 'Write a whole number from 1 to 12.',
        semesters_4: 'Write a whole number from 1 to 12.',
        semesters_5: 'Write a whole number from 1 to 12.',
      }),
    );
    expect(await Program.countDocuments({ code: 'PGOK' })).toBe(0);
    expect(await additions()).toBe(before);
  });

  it('adds them, each with the titles its own outcomes begin with', async () => {
    await asAdmin();
    const department = await Department.create({ code: 'PD2', name: 'Two' });
    const departmentId = String(department._id);
    const rows = [
      { name: 'B.Tech X', code: 'btx', departmentId, semesters: '8' },
      { name: 'M.Tech X', code: 'MTX', departmentId, semesters: '4' },
    ];
    expect(await addPrograms(rowsForm(rows))).toEqual(said('2 programmes added.'));
    expect(await Program.findOne({ code: 'BTX' }).lean()).toMatchObject({
      name: 'B.Tech X',
      departmentId: department._id,
      durationSemesters: 8,
      status: 'active',
      baskets: [],
      outcomeTitles: [
        { code: 'PSO1', title: 'Higher education' },
        { code: 'PSO2', title: 'Entrepreneurship' },
        { code: 'PSO3', title: 'Placement' },
      ],
    });
    expect(await lastAdded()).toEqual({ what: 'programmes', added: ['BTX', 'MTX'] });
    expect(
      await addPrograms(rowsForm([...rows, { name: 'Ph.D. X', code: 'PHDX', departmentId, semesters: '12' }])),
    ).toEqual(said('1 programme added, 2 here already.'));
  });

  it('refuses a department that is not here, and a code that a programme of other facts has', async () => {
    await asAdmin();
    const [one, two] = await Department.create([
      { code: 'PD3', name: 'Three' },
      { code: 'PD4', name: 'Four' },
    ]);
    const foreign = await elsewhere(() => Department.create({ code: 'PD5', name: 'Another university’s' }));
    for (const code of ['PH1', 'PH2', 'PH3']) await makeProgram({ code, name: 'Here', departmentId: one._id });
    const row = (code: string, name: string, department: Doc, semesters = '8') => ({
      name,
      code,
      departmentId: String(department._id),
      semesters,
    });
    const rows = [
      row('PH1', 'Another name', one),
      row('PH2', 'Here', two),
      row('PH3', 'Here', one, '6'),
      row('PNEW', 'New', one),
      row('pnew', 'New', one),
      row('PLOST', 'Lost', { _id: newId() }),
      row('PAWAY', 'Away', foreign),
    ];
    const taken = (code: string) =>
      `${code} is here already: Here. Give this one another code, or change that one on its page.`;
    expect(await addPrograms(rowsForm(rows))).toEqual(
      refused({
        code_0: taken('PH1'),
        code_1: taken('PH2'),
        code_2: taken('PH3'),
        code_4: 'PNEW is on a row above already.',
        departmentId_5: 'Choose the department again.',
        departmentId_6: 'Choose the department again.',
      }),
    );
    expect(await Program.countDocuments({ code: { $in: ['PNEW', 'PLOST', 'PAWAY'] } })).toBe(0);
    expect(
      await Program.countDocuments({ code: /^PH\d$/, name: 'Here', departmentId: one._id, durationSemesters: 8 }),
    ).toBe(3);
  });
});

describe('batches', () => {
  it('calls the sections A, B, C by their number, and leaves a year that has a batch as it is', async () => {
    await asAdmin();
    const program = await makeProgram({ code: 'BB1' });
    const batches = async () =>
      (await Intake.find({ programId: program._id }).sort({ startYear: -1 }).lean()).map((b) => [
        b.name,
        b.sections,
        b.status,
      ]);
    expect(
      await addIntakes(
        form({
          [sectionsOf(program, 2026)]: '2',
          [sectionsOf(program, 2025)]: '3',
          [sectionsOf(program, 2024)]: '1',
          [sectionsOf(program, 2023)]: '',
        }),
      ),
    ).toEqual(said('3 batches added.'));
    const first = [
      ['BB1 2026–30', ['A', 'B'], 'active'],
      ['BB1 2025–29', ['A', 'B', 'C'], 'active'],
      ['BB1 2024–28', [], 'active'],
    ];
    expect(await batches()).toEqual(first);
    expect(await lastAdded()).toEqual({
      what: 'batches',
      added: ['BB1 2026–30 A B', 'BB1 2025–29 A B C', 'BB1 2024–28'],
    });

    expect(await addIntakes(form({ [sectionsOf(program, 2026)]: '4', [sectionsOf(program, 2023)]: '20' }))).toEqual(
      said('1 batch added, 1 here already.'),
    );
    expect(await batches()).toEqual([...first, ['BB1 2023–27', [...'ABCDEFGHIJKLMNOPQRST'], 'active']]);
  });

  it('refuses a programme that is not here, one whose length nobody has said, and more than 20 sections', async () => {
    await asAdmin();
    const good = await makeProgram({ code: 'BB2' });
    const unsaid = await makeProgram({ code: 'BB3', durationSemesters: null });
    const foreign = await elsewhere(() => makeProgram({ code: 'BB4' }));
    const gone = { _id: newId() };
    const before = await additions();
    const number = 'Write a whole number from 1 to 20.';
    expect(
      await addIntakes(
        form({
          [sectionsOf(good, 2026)]: '2',
          [sectionsOf(good, 2025)]: '21',
          [sectionsOf(good, 2024)]: '0',
          [sectionsOf(good, 2023)]: '1.5',
          [sectionsOf(good, 2022)]: 'three',
        }),
      ),
    ).toEqual(
      mistyped({
        [sectionsOf(good, 2025)]: number,
        [sectionsOf(good, 2024)]: number,
        [sectionsOf(good, 2023)]: number,
        [sectionsOf(good, 2022)]: number,
      }),
    );
    const changed = 'Reload the page: this programme has changed.';
    expect(
      await addIntakes(
        form({
          [sectionsOf(good, 2026)]: '2',
          [sectionsOf(unsaid, 2026)]: '2',
          [sectionsOf(foreign, 2026)]: '2',
          [sectionsOf(gone, 2026)]: '2',
        }),
      ),
    ).toEqual(
      refused({
        [sectionsOf(unsaid, 2026)]: changed,
        [sectionsOf(foreign, 2026)]: changed,
        [sectionsOf(gone, 2026)]: changed,
      }),
    );
    expect(await addIntakes(form({ [sectionsOf(good, 2026)]: ' ' }))).toEqual(
      refused({}, 'Say how many sections at least one year has.'),
    );
    expect(await Intake.countDocuments({ programId: { $in: [good._id, unsaid._id, gone._id] } })).toBe(0);
    expect(await additions()).toBe(before);
  });
});

describe('terms', () => {
  it('adds them with their short code and academic year worked out', async () => {
    await asAdmin();
    const rows = [
      { name: 'Odd semester 2026', startsOn: '2026-07-15', endsOn: '2026-12-10' },
      { name: 'Even semester 2027', startsOn: '2027-01-05', endsOn: '2027-05-20' },
    ];
    expect(await addTerms(rowsForm(rows))).toEqual(said('2 terms added.'));
    expect(await Term.findOne({ code: '2027-EVEN' }).lean()).toMatchObject({
      name: 'Even semester 2027',
      academicYear: '2026-27',
      startsOn: new Date('2027-01-04T18:30:00.000Z'),
      endsOn: new Date('2027-05-19T18:30:00.000Z'),
    });
    expect(await lastAdded()).toEqual({ what: 'terms', added: ['2026-ODD', '2027-EVEN'] });
    const third = { name: 'Odd semester 2027', startsOn: '2027-07-15', endsOn: '2027-12-10' };
    expect(await addTerms(rowsForm([...rows, third]))).toEqual(said('1 term added, 2 here already.'));
  });

  it('refuses days that do not follow each other, and a name that is taken, whose term keeps its days', async () => {
    await asAdmin();
    const fine = { name: 'Odd semester 2028', startsOn: '2028-07-15', endsOn: '2028-12-10' };
    const wrong = [
      { name: 'Backwards', startsOn: '2028-12-10', endsOn: '2028-07-15' },
      { name: 'Of one day', startsOn: '2028-07-15', endsOn: '2028-07-15' },
      { name: 'From no day there is', startsOn: '2028-02-30', endsOn: '2028-05-20' },
    ];
    const ends = 'The last day comes after the first.';
    expect(await addTerms(rowsForm([fine, null, ...wrong]))).toEqual(
      mistyped({ endsOn_2: ends, endsOn_3: ends, startsOn_4: 'Enter a real date.' }),
    );

    const days = { startsOn: new Date('2029-07-14T18:30:00.000Z'), endsOn: new Date('2029-12-09T18:30:00.000Z') };
    await Term.create({ code: '2029-ODD', name: 'Odd semester 2029', academicYear: '2029-30', ...days });
    const moved = { name: 'Odd semester 2029', startsOn: '2029-07-15', endsOn: '2029-12-20' };
    expect(await addTerms(rowsForm([moved, null, fine, { ...fine, name: 'odd semester 2028' }]))).toEqual(
      refused({
        name_0: 'Odd semester 2029 is here already, with other days. Change it on its own, or write another name.',
        name_3: 'odd semester 2028 is on a row above already.',
      }),
    );
    expect(await Term.findOne({ code: '2029-ODD' }).lean()).toMatchObject(days);
    expect(await Term.countDocuments({ code: '2028-ODD' })).toBe(0);
  });

  it('knows one by its name, whatever its capitals, its spaces and the code somebody gave it', async () => {
    await asAdmin();
    const days = { startsOn: new Date('2030-07-14T18:30:00.000Z'), endsOn: new Date('2030-12-09T18:30:00.000Z') };
    await Term.create({ code: 'MONSOON', name: 'Odd semester 2030', academicYear: '2030-31', ...days });
    const before = await additions();
    const row = { name: ' odd  SEMESTER 2030', startsOn: '2030-07-15', endsOn: '2030-12-10' };
    expect(await addTerms(rowsForm([row]))).toEqual(said('1 term was here already.'));
    expect(await addTerms(rowsForm([{ ...row, startsOn: '2030-07-16' }]))).toEqual(
      refused({
        name_0: 'Odd semester 2030 is here already, with other days. Change it on its own, or write another name.',
      }),
    );
    expect(await Term.find({ startsOn: { $gte: days.startsOn, $lt: days.endsOn } }).lean()).toMatchObject([
      { code: 'MONSOON', name: 'Odd semester 2030', ...days },
    ]);
    expect(await additions()).toBe(before);
  });

  it('gives each a code of its own: a number where another has it, the month where the name is in another script', async () => {
    await asAdmin();
    const days = { startsOn: new Date('2031-07-14T18:30:00.000Z'), endsOn: new Date('2031-12-09T18:30:00.000Z') };
    await Term.create({ code: '2031-ODD', name: 'Monsoon 2031', academicYear: '2031-32', ...days });
    const names = ['Odd semester 2031', 'Odd term 2031', 'विषम सत्र 2031', 'सम सत्र 2031'];
    expect(
      await addTerms(rowsForm(names.map((name) => ({ name, startsOn: '2031-07-15', endsOn: '2031-12-10' })))),
    ).toEqual(said('4 terms added.'));
    const codes = ['2031-ODD-2', '2031-ODD-3', '2031-07', '2031-07-2'];
    expect(await lastAdded()).toEqual({ what: 'terms', added: codes });
    const added = await Term.find({ code: { $in: codes } })
      .sort({ _id: 1 })
      .lean();
    expect(added.map((term) => [term.name, term.code])).toEqual(names.map((name, i) => [name, codes[i]]));
  });
});

describe('courses', () => {
  it('adds each to its semester, making those the catalogue does not have', async () => {
    await asAdmin();
    const program = await makeProgram({ code: 'CC1' });
    await makeCourse({ code: 'CCX1', title: 'Physics' });
    await makeCourse({ code: 'CCX2', title: 'Chemistry', credits: { theory: 3, practice: 1, project: 0 } });
    const posted = rowsForm(
      [
        course(1, 'ccx1'),
        null,
        course(1, 'CCX2', 'chemistry', '3', '1'),
        course(3, 'ccx 3', 'Data Structures', '3', '0', '1'),
        course(5, 'CCX4', 'Machine Learning', '2.5'),
      ],
      { programId: String(program._id) },
    );
    expect(await addCourses(posted)).toEqual(said('4 courses added.'));
    expect(await listed(program)).toEqual([
      ['CCX1', 1, null],
      ['CCX2', 1, null],
      ['CCX3', 3, null],
      ['CCX4', 5, null],
    ]);
    const catalogue = await Course.find({ code: /^CCX/ }).sort({ code: 1 }).lean();
    expect(catalogue).toMatchObject([
      { title: 'Physics' },
      { title: 'Chemistry' },
      {
        title: 'Data Structures',
        status: 'active',
        coordinatorId: null,
        credits: { theory: 3, practice: 0, project: 1 },
      },
      { title: 'Machine Learning', credits: { theory: 2.5, practice: 0, project: 0 } },
    ]);
    expect(await lastAdded()).toEqual({
      what: 'courses',
      added: ['CCX1 in semester 1', 'CCX2 in semester 1', 'CCX3 in semester 3', 'CCX4 in semester 5'],
      programmes: ['CC1'],
      catalogue: ['CCX3', 'CCX4'],
    });

    const before = await additions();
    expect(await addCourses(posted)).toEqual(said('4 courses were here already.'));
    expect([await additions(), await Course.countDocuments({ code: /^CCX/ })]).toEqual([before, 4]);
  });

  it('adds them to several programmes at once, in the basket students choose from', async () => {
    await asAdmin();
    const one = await makeProgram({ code: 'CC2', baskets: [{ name: 'electives i', scope: 'choice' }] });
    const two = await makeProgram({ code: 'CC3' });
    expect(
      await addCourses(
        rowsForm([course(5, 'CCE1', 'Robotics', '2', '1'), course(6, 'CCE2', 'Vision', '2', '1')], {
          programId: String(one._id),
          'alsoIds[]': [String(two._id)],
          group: 'Electives I',
        }),
      ),
    ).toEqual(said('2 courses added.'));
    // A basket of that name is the one, however it is written, and it keeps its name.
    expect(await listed(one)).toEqual([
      ['CCE1', 5, 'electives i'],
      ['CCE2', 6, 'electives i'],
    ]);
    expect(await listed(two)).toEqual([
      ['CCE1', 5, 'Electives I'],
      ['CCE2', 6, 'Electives I'],
    ]);
    const baskets = async (program: Doc) =>
      (await Program.findById(program._id).lean())?.baskets.map((b) => [b.name, b.scope]);
    expect(await baskets(one)).toEqual([['electives i', 'choice']]);
    expect(await baskets(two)).toEqual([['Electives I', 'choice']]);
    expect(await lastAdded()).toMatchObject({ programmes: ['CC2', 'CC3'], basket: 'Electives I' });
  });

  it('takes for the group no basket but one that students choose from, and says what to do about another', async () => {
    await asAdmin();
    const [core, unsaid, choice] = await Promise.all([
      makeProgram({ code: 'CG1', baskets: [{ name: 'Basket I', scope: 'core' }] }),
      makeProgram({ code: 'CG2', baskets: [{ name: 'Basket I' }] }),
      makeProgram({ code: 'CG3', baskets: [{ name: 'Basket I', scope: 'choice' }] }),
    ]);
    const add = (program: Doc, ...also: Doc[]) =>
      addCourses(
        rowsForm([course(5, 'CGX1', 'Robotics', '3')], {
          programId: String(program._id),
          'alsoIds[]': also.map((one) => String(one._id)),
          group: 'basket  i',
        }),
      );
    expect(await add(core)).toEqual(
      refused({ group: 'Everyone takes every course of Basket I in CG1. Write another name, or none.' }),
    );
    expect(await add(choice, unsaid)).toEqual(
      refused({
        group: 'Say first that students choose from Basket I, under Baskets of CG2, or write another name.',
      }),
    );
    for (const program of [core, unsaid, choice]) expect(await listed(program)).toEqual([]);
    expect(await Course.countDocuments({ code: 'CGX1' })).toBe(0);
    expect(await add(choice)).toEqual(said('1 course added.'));
    expect(await listed(choice)).toEqual([['CGX1', 5, 'Basket I']]);
  });

  it('gives a listed course the semester nobody had said, and leaves one that has it as it is', async () => {
    await asAdmin();
    const { _id: courseId } = await makeCourse({ code: 'CCS1' });
    const unsaid = await makeProgram({ code: 'CS1', baskets: [{ name: 'Core' }] });
    const third = await makeProgram({ code: 'CS2' });
    const without = await makeProgram({ code: 'CS3' });
    await CurriculumEntry.create([
      { programId: unsaid._id, courseId, courseCode: 'CCS1', basket: 'Core' },
      { programId: third._id, courseId, courseCode: 'CCS1', semester: 3 },
    ]);
    const also = [String(third._id), String(without._id)];
    expect(
      await addCourses(rowsForm([course(3, 'CCS1')], { programId: String(unsaid._id), 'alsoIds[]': also })),
    ).toEqual(said('1 course added.'));
    expect([await listed(unsaid), await listed(third), await listed(without)]).toEqual([
      [['CCS1', 3, 'Core']],
      [['CCS1', 3, null]],
      [['CCS1', 3, null]],
    ]);
  });

  it('gives a listed course that has neither a semester nor a basket both, and leaves no basket empty', async () => {
    await asAdmin();
    const program = await makeProgram({ code: 'CC4' });
    const { _id: courseId } = await makeCourse({ code: 'CCB1' });
    await CurriculumEntry.create({ programId: program._id, courseId, courseCode: 'CCB1' });
    const posted = rowsForm([course(5, 'CCB1')], { programId: String(program._id), group: 'Electives I' });
    expect(await addCourses(posted)).toEqual(said('1 course added.'));
    expect(await listed(program)).toEqual([['CCB1', 5, 'Electives I']]);
    expect(await addCourses(posted)).toEqual(said('1 course was here already.'));
    expect((await getProgram(String(program._id))).baskets).toMatchObject([
      { name: 'Electives I', scope: 'choice', courses: 1 },
    ]);
  });

  it('refuses for the group a course that the programme lists elsewhere, and leaves it there', async () => {
    await asAdmin();
    const program = await makeProgram({
      code: 'CE1',
      baskets: [
        { name: 'Electives I', scope: 'choice' },
        { name: 'Open', scope: 'choice' },
      ],
    });
    const programId = String(program._id);
    for (const [code, semester, basket] of [
      ['CEX1', 5, null],
      ['CEX2', 5, 'Open'],
      ['CEX3', null, 'Open'],
      ['CEX4', null, 'Electives I'],
    ] as const) {
      const { _id: courseId } = await makeCourse({ code });
      await CurriculumEntry.create({ programId: program._id, courseId, courseCode: code, semester, basket });
    }
    const before = await listed(program);
    const rows = before.map(([code]) => course(5, String(code)));
    const first = 'Change it on the programme’s page first.';
    expect(await addCourses(rowsForm(rows, { programId, group: 'electives i' }))).toEqual(
      refused({
        code_0: `CEX1 is one that everyone takes in CE1 already. ${first}`,
        code_1: `CEX2 is in Open of CE1 already. ${first}`,
        code_2: `CEX3 is in Open of CE1 already. ${first}`,
      }),
    );
    expect(await listed(program)).toEqual(before);

    // Without a group each of them stays in the basket it is in.
    expect(await addCourses(rowsForm(rows, { programId }))).toEqual(said('2 courses added, 2 here already.'));
    expect(await listed(program)).toEqual([
      ['CEX1', 5, null],
      ['CEX2', 5, 'Open'],
      ['CEX3', 5, 'Open'],
      ['CEX4', 5, 'Electives I'],
    ]);
  });

  it('makes one basket when two people add the first courses of a group at that moment', async () => {
    await asAdmin();
    const program = await makeProgram({ code: 'CT1' });
    const add = (code: string) =>
      addCourses(rowsForm([course(5, code, 'New', '3')], { programId: String(program._id), group: 'Electives I' }));
    const write = Course.insertMany.bind(Course);
    vi.spyOn(Course, 'insertMany').mockImplementationOnce(async (...args) => {
      expect(await add('CTX2')).toEqual(said('1 course added.'));
      return write(...args);
    });
    expect(await add('CTX1')).toEqual(meanwhile);
    expect(await listed(program)).toEqual([['CTX2', 5, 'Electives I']]);
    expect(await Course.countDocuments({ code: 'CTX1' })).toBe(0);

    expect(await add('CTX1')).toEqual(said('1 course added.'));
    expect((await getProgram(String(program._id))).baskets).toMatchObject([{ name: 'Electives I', courses: 2 }]);
  });

  it('leaves a listed course in the semester that someone else gives it at that moment', async () => {
    await asAdmin();
    const program = await makeProgram({ code: 'CT2' });
    const { _id: courseId } = await makeCourse({ code: 'CTX3' });
    const entry = await CurriculumEntry.create({ programId: program._id, courseId, courseCode: 'CTX3' });
    const posted = rowsForm([course(5, 'CTX3')], { programId: String(program._id) });
    const write = CurriculumEntry.bulkWrite.bind(CurriculumEntry);
    vi.spyOn(CurriculumEntry, 'bulkWrite').mockImplementationOnce(async (...args) => {
      await CurriculumEntry.updateOne({ _id: entry._id }, { $set: { semester: 3 } });
      return write(...args);
    });
    expect(await addCourses(posted)).toEqual(meanwhile);
    expect(await addCourses(posted)).toEqual(refused({ semester_0: 'CTX3 is in semester 3 of CT2 already.' }));
    expect(await listed(program)).toEqual([['CTX3', 3, null]]);
  });

  it('refuses what does not agree with the catalogue or the programme, at the box that is wrong', async () => {
    await asAdmin();
    const program = await makeProgram({ code: 'CC5', durationSemesters: 4 });
    const programId = String(program._id);
    const credits = { theory: 4, practice: 0, project: 0 };
    await makeCourse({ code: 'CCY1', title: 'Chemistry', credits });
    await makeCourse({ code: 'CCY2', title: 'Biology', credits, status: 'archived' });
    const { _id: courseId } = await makeCourse({ code: 'CCY3', title: 'Physics', credits });
    await CurriculumEntry.create({ programId: program._id, courseId, courseCode: 'CCY3', semester: 2 });
    const wrong = [
      course(1, 'A+B', 'Plus', '-1'),
      null,
      course(13, 'CCY4', 'Late', '1', '0.3'),
      course(1, 'CCY5', 'Heavy', '20', '10', '0.5'),
      course(1, '- -', 'Dashes', '1'),
    ];
    expect(await addCourses(rowsForm(wrong, { programId }))).toEqual(
      mistyped({
        code_0: 'Use letters and digits, such as CSE2101.',
        theory_0: 'Use 0 to 30.',
        semester_2: 'Write a whole number from 1 to 12.',
        practice_2: 'Credits go in steps of 0.5.',
        project_3: 'A course has at most 30 credits in all.',
        code_4: 'Use letters and digits, such as CSE2101.',
      }),
    );
    const other = [
      course(1, 'CCY1', 'Alchemy', '3', '1', '0'),
      course(1, 'CCY2'),
      null,
      course(3, 'CCY3'),
      course(5, 'CCY4', 'Robotics', '4', '0', '0'),
      course(1, 'CCY5'),
      course(1, 'CCY4', 'Robotics', '4', '0', '0'),
    ];
    expect(await addCourses(rowsForm(other, { programId }))).toEqual(
      refused({
        title_0: 'CCY1 is Chemistry in the catalogue. Leave this empty, or give the course another code.',
        theory_0: 'CCY1 has 4-0-0 in the catalogue. Leave the credits empty to keep that.',
        code_1: 'CCY2 is archived in the catalogue. Put it back there first.',
        semester_3: 'CCY3 is in semester 2 of CC5 already.',
        semester_4: 'CC5 takes 4 semesters.',
        title_5: 'CCY5 is not in the catalogue yet, so write what it is called.',
        theory_5: 'Write how many it has, or 0 if it has none.',
        code_6: 'CCY4 is on a row above already.',
      }),
    );
    expect(await listed(program)).toEqual([['CCY3', 2, null]]);
    expect(await Course.countDocuments({ code: { $in: ['CCY4', 'CCY5'] } })).toBe(0);
  });

  it('adds to the semesters a programme has, once somebody has said how many those are', async () => {
    await asAdmin();
    const unsaid = await makeProgram({ code: 'CL1', durationSemesters: null });
    const short = await makeProgram({ code: 'CL2', durationSemesters: 1 });
    const add = (program: Doc) =>
      addCourses(
        rowsForm([course(1, 'CLX1', 'One', '1'), course(2, 'CLX2', 'Two', '1')], { programId: String(program._id) }),
      );
    const first = 'Say first how many semesters CL1 takes, with Edit on its page.';
    expect(await add(unsaid)).toEqual(refused({ semester_0: first, semester_1: first }));
    expect(await add(short)).toEqual(refused({ semester_1: 'CL2 takes 1 semester.' }));
    expect([await listed(unsaid), await listed(short)]).toEqual([[], []]);
    expect(await Course.countDocuments({ code: /^CLX/ })).toBe(0);
  });

  it('finds no programme that is not here, and then lists nothing in the one that is', async () => {
    await asAdmin();
    const here = await makeProgram({ code: 'CC6' });
    const foreign = await elsewhere(() => makeProgram({ code: 'CC7' }));
    const rows = [course(1, 'CCN1', 'Statistics', '3')];
    for (const other of [String(newId()), String(foreign._id)]) {
      expect(await addCourses(rowsForm(rows, { programId: other }))).toEqual(notInUse);
      expect(await addCourses(rowsForm(rows, { programId: String(here._id), 'alsoIds[]': [other] }))).toEqual(notInUse);
    }
    expect(await listed(here)).toEqual([]);
    expect(await Course.countDocuments({ code: 'CCN1' })).toBe(0);
  });

  it('keeps a programme to 1,000 courses and 12 baskets', async () => {
    await asAdmin();
    const baskets = Array.from({ length: 12 }, (_, i) => ({ name: `Basket ${i + 1}`, scope: 'choice' as const }));
    const program = await makeProgram({ code: 'CC8', baskets });
    const programId = String(program._id);
    await CurriculumEntry.insertMany(
      Array.from({ length: 999 }, (_, i) => ({ programId: program._id, courseId: newId(), courseCode: `F${i}` })),
    );
    const [one, two] = [course(1, 'CCZ1', 'One', '1'), course(1, 'CCZ2', 'Two', '1')];
    expect(await addCourses(rowsForm([one, two], { programId }))).toEqual({
      ok: false,
      code: 'VALIDATION',
      message: 'CC8 lists at most 1000 courses.',
    });
    expect(await addCourses(rowsForm([one], { programId, group: 'Basket 13' }))).toEqual(
      refused({ group: 'Write the name of one it has.' }, 'CC8 has 12 baskets already.'),
    );
    expect(await Course.countDocuments({ code: /^CCZ/ })).toBe(0);
    expect(await addCourses(rowsForm([one], { programId, group: 'basket 12' }))).toEqual(said('1 course added.'));
  });
});

describe('what was archived while a window was open', () => {
  it('gets no department, programme, batch or course any more, and nothing is saved of what stands beside it', async () => {
    const admin = await asAdmin();
    const status = 'archived';
    const school = await School.create({ code: 'AR1', name: 'Closed', status });
    const [closed, open] = await Department.create([
      { code: 'AR2', name: 'Closed', status },
      { code: 'AR3', name: 'Open' },
    ]);
    const [over, here] = [await makeProgram({ code: 'AR4', status }), await makeProgram({ code: 'AR5' })];
    const added = (code: string, box: string, id: string) => ({ name: code, code, semesters: '8', [box]: id });
    expect(
      await addDepartments(rowsForm([added('AR6', 'schoolId', String(school._id)), added('AR7', 'schoolId', '')])),
    ).toEqual(refused({ schoolId_0: 'Choose the school again.' }));
    expect(
      await addPrograms(
        rowsForm([added('AR6', 'departmentId', String(closed._id)), added('AR7', 'departmentId', String(open._id))]),
      ),
    ).toEqual(refused({ departmentId_0: 'Choose the department again.' }));
    expect(await addIntakes(form({ [sectionsOf(over, 2026)]: '1', [sectionsOf(here, 2026)]: '1' }))).toEqual(
      refused({ [sectionsOf(over, 2026)]: 'Reload the page: this programme has changed.' }),
    );
    for (const [one, other] of [
      [over, here],
      [here, over],
    ]) {
      const programmes = { programId: String(one._id), 'alsoIds[]': [String(other._id)] };
      expect(await addCourses(rowsForm([course(1, 'AR8', 'New', '1')], programmes))).toEqual(notInUse);
    }
    expect({
      departments: await Department.countDocuments({ code: { $in: ['AR6', 'AR7'] } }),
      programmes: await Program.countDocuments({ code: { $in: ['AR6', 'AR7'] } }),
      batches: await Intake.countDocuments({ programId: { $in: [over._id, here._id] } }),
      courses: await Course.countDocuments({ code: 'AR8' }),
      lines: await AuditLog.countDocuments({ actorId: admin._id }),
    }).toEqual({ departments: 0, programmes: 0, batches: 0, courses: 0, lines: 0 });
  });
});

describe('who may add to the structure', () => {
  it('is whoever keeps it, and nobody who is not signed in', async () => {
    const adds = [addSchools, addDepartments, addPrograms, addIntakes, addTerms, addCourses];
    const rows = rowsForm([{ name: 'X', code: 'X' }]);
    await signInAs(await makeUser({ presets: ['teacher', 'hod', 'dean', 'support'] }));
    for (const add of adds) expect(await add(rows)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    switchBrowser(new Map());
    for (const add of adds) expect(await add(rows)).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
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
      makeProgram({ code: `OP${tag}`, departmentId: other._id, baskets: [{ name: 'Theirs' }] }),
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
    expect((await listProgramPlans()).map((plan) => plan.code)).toEqual([own.code]);
    expect(await listSchools()).toEqual([]);
    expect([await getSetupState(), await getSetupDone()]).toEqual([null, null]);
    expect((await getProgram(String(own._id))).code).toBe(own.code);
    await expect(getProgram(String(theirs._id))).rejects.toThrow(NOT_FOUND);
    await expect(listIntakes(String(theirs._id), 1)).rejects.toThrow(NOT_FOUND);
    await expect(listCurriculum(String(theirs._id), 1, {})).rejects.toThrow(NOT_FOUND);
  });

  it('adds to and changes nothing of the whole university, and nothing of another department', async () => {
    const { mine, other, own, theirs, intake } = await twoDepartments();
    const school = await School.create({ code: `S${mine.code}`, name: 'School' });
    const days = { startsOn: new Date('2026-06-30T18:30:00.000Z'), endsOn: new Date('2026-11-30T18:30:00.000Z') };
    const term = await Term.create({ code: `T${mine.code}`, name: 'Term', academicYear: '2026-27', ...days });
    const { _id: courseId, code } = await makeCourse();
    await CurriculumEntry.create({ programId: theirs._id, courseId, courseCode: code ?? '', semester: 1 });
    const both = { $in: [own._id, theirs._id] };
    const records = async () => ({
      school: await School.findById(school._id).lean(),
      term: await Term.findById(term._id).lean(),
      departments: await Department.find({ _id: { $in: [mine._id, other._id] } }).lean(),
      programmes: await Program.find({ _id: both }).lean(),
      batches: await Intake.find({ programId: both }).lean(),
      courses: await CurriculumEntry.find({ programId: both }).lean(),
    });
    const before = await records();
    await asKeeper({ departmentId: mine._id });

    const detail = { name: 'X', status: 'active' };
    expect(await addSchools(rowsForm([{ name: 'X', code: 'KX' }]))).toEqual(cannot('add its schools'));
    expect(await addDepartments(rowsForm([{ name: 'X', code: 'KX' }]))).toEqual(cannot('add its departments'));
    expect(await addTerms(rowsForm([{ name: 'X', startsOn: '2026-07-01', endsOn: '2026-12-01' }]))).toEqual(
      cannot('add its terms'),
    );
    expect(await saveSchool(form({ ...detail, id: String(school._id), code: 'KX' }))).toEqual(
      cannot('change its schools'),
    );
    expect(await saveDepartment(form({ ...detail, id: String(mine._id), code: 'KX' }))).toEqual(
      cannot('change its departments'),
    );
    expect(
      await saveTerm(
        form({ id: String(term._id), code: 'KX', name: 'X', startsOn: '2026-07-01', endsOn: '2026-12-01' }),
      ),
    ).toEqual(cannot('change its terms'));

    const programId = String(theirs._id);
    const programme = { ...detail, code: 'KP', durationSemesters: '8' };
    expect(await saveProgram(form({ ...programme, id: programId, departmentId: String(mine._id) }))).toEqual(notFound);
    expect(await saveProgram(form({ ...programme, id: String(own._id), departmentId: String(other._id) }))).toEqual({
      ok: false,
      code: 'VALIDATION',
      message: 'Choose an existing department.',
    });
    const batch = { id: String(intake._id), startYear: '2025', sections: 'A', status: 'active' };
    expect(await saveIntake(form({ ...batch, programId }))).toEqual(notFound);
    // Another programme's batch, sent beside one of their own.
    expect(await saveIntake(form({ ...batch, programId: String(own._id) }))).toEqual({
      ok: false,
      code: 'NOT_FOUND',
      message: 'This batch is no longer here.',
    });
    expect(await saveProgramOutcomes(form({ programId, title_PO1: 'X' }))).toEqual(notFound);
    const basket = { programId, basketId: String(theirs.baskets[0]._id) };
    expect(await saveBasket(form({ programId, name: 'X' }))).toEqual(notFound);
    expect(await saveBasket(form({ ...basket, name: 'X' }))).toEqual(notFound);
    expect(await removeBasket(form(basket))).toEqual(notFound);
    const theirCourse = { programId, courseId: String(courseId) };
    expect(await saveProgrammeCourse(form({ ...theirCourse, semester: '2' }))).toEqual(notFound);
    expect(await addProgrammeCourse(form({ ...theirCourse, semester: '2' }))).toEqual(notFound);
    expect(await removeProgrammeCourse(form(theirCourse))).toEqual(notFound);

    expect(
      await addPrograms(
        rowsForm([
          { name: 'X', code: 'KP', departmentId: String(other._id), semesters: '8' },
          { name: 'X', code: theirs.code, departmentId: String(mine._id), semesters: '8' },
          { name: 'X', code: own.code, departmentId: String(mine._id), semesters: '8' },
        ]),
      ),
    ).toEqual(
      refused({
        departmentId_0: 'Choose the department again.',
        // What another department calls its programme is not theirs to know.
        code_1: `${theirs.code} is taken. Give this one another code.`,
        code_2: `${own.code} is here already: ${own.name}. Give this one another code, or change that one on its page.`,
      }),
    );
    expect(await addIntakes(form({ [sectionsOf(own, 2026)]: '1', [sectionsOf(theirs, 2026)]: '1' }))).toEqual(
      refused({ [sectionsOf(theirs, 2026)]: 'Reload the page: this programme has changed.' }),
    );
    const rows = [course(1, 'KC1', 'X', '1')];
    expect(await addCourses(rowsForm(rows, { programId }))).toEqual(notInUse);
    expect(await addCourses(rowsForm(rows, { programId: String(own._id), 'alsoIds[]': [programId] }))).toEqual(
      notInUse,
    );
    expect(await records()).toEqual(before);
  });

  it('keeps its programmes, batches and courses, and coordinates the courses they add', async () => {
    const { mine, own } = await twoDepartments();
    const keeper = await asKeeper({ departmentId: mine._id });
    const code = `N${mine.code}`;
    expect(
      await addPrograms(rowsForm([{ name: 'New', code, departmentId: String(mine._id), semesters: '4' }])),
    ).toEqual(said('1 programme added.'));
    expect(await addIntakes(form({ [sectionsOf(own, 2026)]: '2' }))).toEqual(said('1 batch added.'));
    expect(await addCourses(rowsForm([course(1, `C${code}`, 'Fresh', '1')], { programId: String(own._id) }))).toEqual(
      said('1 course added.'),
    );
    expect((await Course.findOne({ code: `C${code}` }).lean())?.coordinatorId).toEqual(keeper._id);
    const batch = await Intake.findOne({ programId: own._id }).lean();
    expect(
      await saveIntake(
        form({
          id: String(batch?._id),
          programId: String(own._id),
          startYear: '2026',
          sections: 'A\nB\nC',
          status: 'active',
        }),
      ),
    ).toEqual({ ok: true });
    expect((await Intake.findById(batch?._id).lean())?.sections).toEqual(['A', 'B', 'C']);
  });

  it('adds only courses the catalogue has when they may not make one', async () => {
    const { mine, own } = await twoDepartments();
    await makeCourse({ code: `K${mine.code}`, title: 'Here' });
    await asKeeper({ departmentId: mine._id }, ['structure.manage']);
    const here = course(1, `K${mine.code}`);
    const programId = String(own._id);
    expect(await addCourses(rowsForm([here, course(1, 'KNEW1', 'Not here', '1')], { programId }))).toEqual(
      refused({ code_1: 'KNEW1 is not in the catalogue, and you cannot add courses to it.' }),
    );
    expect(await addCourses(rowsForm([here], { programId }))).toEqual(said('1 course added.'));
  });
});

describe('someone who keeps one school', () => {
  it('changes its departments and no others, and adds programmes to those alone', async () => {
    const tag = newId().toHexString().slice(-5).toUpperCase();
    const [mine, other] = await School.create([
      { code: `SM${tag}`, name: 'Mine' },
      { code: `SO${tag}`, name: 'Other' },
    ]);
    const [inside, outside] = await Department.create([
      { code: `DM${tag}`, name: 'Inside', schoolId: mine._id },
      { code: `DO${tag}`, name: 'Outside', schoolId: other._id },
    ]);
    await asKeeper({ schoolId: mine._id });
    const fields = (one: Doc, code: string, schoolId: string) =>
      form({ id: String(one._id), code, name: 'D', status: 'active', schoolId });
    expect(await saveDepartment(fields(inside, `DN${tag}`, String(mine._id)))).toEqual({ ok: true });
    for (const moved of [
      fields(inside, `DN${tag}`, String(other._id)),
      fields(inside, `DN${tag}`, ''),
      fields(outside, `DO${tag}`, String(mine._id)),
      fields(outside, `DX${tag}`, String(other._id)),
    ]) {
      expect(await saveDepartment(moved)).toEqual(cannot('change its departments'));
    }
    expect((await Department.findById(outside._id).lean())?.schoolId).toEqual(other._id);
    expect((await listDepartments(1)).rows.map((d) => d.code)).toEqual([`DN${tag}`]);
    expect((await listSchools()).map((s) => [s.code, s.departments])).toEqual([[`SM${tag}`, 1]]);
    expect([await getSetupState(), await getSetupDone()]).toEqual([null, null]);

    const row = (code: string, department: Doc) => ({
      name: 'P',
      code,
      departmentId: String(department._id),
      semesters: '8',
    });
    expect(await addPrograms(rowsForm([row(`PM${tag}`, inside), row(`PO${tag}`, outside)]))).toEqual(
      refused({ departmentId_1: 'Choose the department again.' }),
    );
    expect(await addPrograms(rowsForm([row(`PM${tag}`, inside)]))).toEqual(said('1 programme added.'));
  });
});

describe('the activity log and the set-up’s progress', () => {
  it('says who changed which record, and what it was before by the same facts as what it is now', async () => {
    const admin = await asAdmin();
    const school = await School.create({ code: 'AU1', name: 'School' });
    const department = await Department.create({ code: 'AU2', name: 'Department', schoolId: school._id });
    const program = await makeProgram({ code: 'AU3', name: 'Programme', departmentId: department._id });
    const years = { programId: program._id, name: 'AU3 2025–29', startYear: 2025 };
    const batch = await Intake.create({ ...years, sections: ['A'] });
    const days = { startsOn: new Date('2026-07-14T18:30:00.000Z'), endsOn: new Date('2026-12-09T18:30:00.000Z') };
    const term = await Term.create({ code: 'AU4', name: 'Term', academicYear: '2026-27', ...days });
    const [schoolId, departmentId, programId] = [school, department, program].map((one) => String(one._id));

    await saveSchool(form({ id: schoolId, code: 'AU1', name: 'New', status: 'archived' }));
    await saveDepartment(form({ id: departmentId, code: 'AU2', name: 'New', status: 'active', schoolId: '' }));
    await saveProgram(
      form({ id: programId, code: 'AU3', name: 'New', departmentId, durationSemesters: '8', status: 'active' }),
    );
    await saveIntake(
      form({ id: String(batch._id), programId, startYear: '2025', sections: 'A\nB', status: 'graduated' }),
    );
    await saveTerm(
      form({ id: String(term._id), code: 'AU4', name: 'New', startsOn: '2027-01-05', endsOn: '2027-05-20' }),
    );
    const lines = await AuditLog.find({ actorId: admin._id }).sort({ _id: 1 }).lean();
    expect(
      lines.map(({ action, entity, entityId, before, after }) => ({ action, entity, entityId, before, after })),
    ).toEqual([
      {
        action: 'school.updated',
        entity: 'school',
        entityId: school._id,
        before: { code: 'AU1', name: 'School', status: 'active' },
        after: { code: 'AU1', name: 'New', status: 'archived' },
      },
      {
        action: 'department.updated',
        entity: 'department',
        entityId: department._id,
        before: { code: 'AU2', name: 'Department', status: 'active', schoolId: school._id },
        after: { code: 'AU2', name: 'New', status: 'active', schoolId: null },
      },
      {
        action: 'programme.updated',
        entity: 'program',
        entityId: program._id,
        before: {
          code: 'AU3',
          name: 'Programme',
          departmentId: department._id,
          durationSemesters: 8,
          status: 'active',
        },
        after: { code: 'AU3', name: 'New', departmentId: department._id, durationSemesters: 8, status: 'active' },
      },
      {
        action: 'batch.updated',
        entity: 'batch',
        entityId: batch._id,
        before: { ...years, sections: ['A'], status: 'active' },
        after: { ...years, sections: ['A', 'B'], status: 'graduated' },
      },
      {
        action: 'term.updated',
        entity: 'term',
        entityId: term._id,
        before: { code: 'AU4', name: 'Term', academicYear: '2026-27', ...days },
        after: {
          code: 'AU4',
          name: 'New',
          academicYear: '2026-27',
          startsOn: new Date('2027-01-04T18:30:00.000Z'),
          endsOn: new Date('2027-05-19T18:30:00.000Z'),
        },
      },
    ]);
  });

  it('counts what there is and what still waits for something, and gives the first day of the latest term', async () => {
    await asAdmin();
    const before = await getSetupState();
    const school = await School.create({ code: 'GS1', name: 'Counted' });
    const department = await Department.create({ code: 'GS2', name: 'Counted', schoolId: school._id });
    const program = await makeProgram({ departmentId: department._id });
    await makeProgram({ departmentId: null });
    const intake = await Intake.create({ programId: program._id, name: 'n', startYear: 2025 });
    await CurriculumEntry.create([
      { programId: program._id, courseId: newId(), courseCode: 'GS3', semester: 1 },
      { programId: program._id, courseId: newId(), courseCode: 'GS4' },
    ]);
    const term = (code: string, from: string, to: string) => ({
      code,
      name: code,
      academicYear: '2034-35',
      startsOn: new Date(from),
      endsOn: new Date(to),
    });
    await Term.create([
      term('GS5', '2035-01-04T18:30:00.000Z', '2035-05-19T18:30:00.000Z'),
      term('GS6', '2034-07-14T18:30:00.000Z', '2034-12-09T18:30:00.000Z'),
    ]);
    await MarkingPolicy.create({ name: 'Counted', fromYear: 2035, rules: FIRST_RULES, updatedBy: newId() });
    await makeOffering();
    await makeUser({ programId: program._id, intakeId: intake._id });
    await makeUser();
    await makeUser({ presets: ['teacher'] });
    const plus = (what: Exclude<keyof SetupState, 'lastTerm' | 'teachers'>, more: number) =>
      (before?.[what] ?? 0) + more;
    expect(await getSetupState()).toEqual({
      schools: plus('schools', 1),
      departments: plus('departments', 1),
      programs: plus('programs', 2),
      intakes: plus('intakes', 1),
      terms: plus('terms', 2),
      courses: plus('courses', 2),
      noSemester: plus('noSemester', 1),
      noCourses: plus('noCourses', 1),
      noDepartment: plus('noDepartment', 1),
      policies: plus('policies', 1),
      classes: plus('classes', 1),
      students: plus('students', 2),
      unplaced: plus('unplaced', 1),
      teachers: true,
      lastTerm: '2035-01-05',
    });
  });
});

describe('a new university', () => {
  // One of its own, whose owner signs in; `inside` runs what it is given there.
  async function newUniversity() {
    const owner = await makeUser();
    const { id } = await createWorkspaceFor(
      { id: String(owner._id), name: owner.name, email: owner.email },
      'New university',
      'university',
    );
    await signInAs(owner);
    return <T>(run: () => Promise<T>) => withWorkspace(id, run);
  }

  it('is set up step by step, its people once a student has a batch', async () => {
    const inside = await newUniversity();
    expect(await inside(getSetupState)).toEqual({
      ...{ schools: 0, departments: 0, programs: 0, intakes: 0, terms: 0, courses: 0, classes: 0 },
      ...{ noDepartment: 0, noCourses: 0, noSemester: 0, students: 0, unplaced: 0, teachers: false, lastTerm: null },
      policies: null,
    });
    // The first so many steps are done and no other, by the counts and by the short answer. No marks are kept here yet,
    // so a marking policy is none of them.
    const expectDone = async (steps: number) => {
      const asked = SETUP_STEPS.filter((step) => step !== 'marking');
      const done = Object.fromEntries(asked.map((step, i) => [step, i < steps]));
      const state = await inside(getSetupState);
      expect([state && setupDone(state), await inside(getSetupDone)]).toEqual([done, done]);
    };
    await expectDone(0);
    expect(await addDepartments(rowsForm([{ name: 'Physics', code: 'PHY', schoolId: '' }]))).toEqual(
      said('1 department added.'),
    );
    await expectDone(1);
    const [{ id: departmentId }] = await inside(listDepartmentsForSelect);
    const programme = { name: 'Physics', code: 'BPHY', departmentId, semesters: '6' };
    expect(await addPrograms(rowsForm([programme]))).toEqual(said('1 programme added.'));
    await expectDone(2);
    const [{ id: programId }] = await inside(listProgramPlans);
    expect(await addIntakes(form({ [`sections_${programId}_2026`]: '2' }))).toEqual(said('1 batch added.'));
    await expectDone(3);
    const term = { name: 'Odd semester 2026', startsOn: '2026-07-15', endsOn: '2026-12-10' };
    expect(await addTerms(rowsForm([term]))).toEqual(said('1 term added.'));
    await expectDone(4);
    expect(await addCourses(rowsForm([course(1, 'PHY1', 'Mechanics', '4')], { programId }))).toEqual(
      said('1 course added.'),
    );
    await expectDone(5);
    const student = await inside(() => makeUser());
    await expectDone(5);
    await inside(() => Membership.updateOne({ userId: student._id }, { $set: { intakeId: newId() } }));
    await expectDone(6);
    await inside(() => makeOffering());
    await expectDone(7);
    const _id = await inside(workspaceInScope);
    await Workspace.updateOne({ _id }, { $addToSet: { modules: 'evaluation' } });
    expect(await inside(getSetupDone)).toMatchObject({ people: true, marking: false, classes: true });
    await inside(() => MarkingPolicy.create({ name: 'Rules', rules: FIRST_RULES, updatedBy: newId() }));
    expect(await inside(getSetupDone)).toMatchObject({ marking: true });
  });

  it('has teachers once somebody who teaches was added, whoever runs it, keeps a part of it or studies there', async () => {
    const inside = await newUniversity();
    const teachers = async () => (await inside(getSetupState))?.teachers;
    for (const preset of ['admin', 'dean', 'hod', 'support', 'student'] as const) {
      await inside(() => makeUser({ presets: [preset] }));
    }
    expect(await teachers()).toBe(false);
    const teacher = await inside(() => makeUser({ presets: ['teacher'] }));
    expect(await teachers()).toBe(true);
    await inside(() => Membership.updateOne({ userId: teacher._id }, { $set: { status: 'suspended' } }));
    expect(await teachers()).toBe(false);
  });
});
