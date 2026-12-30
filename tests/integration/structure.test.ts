import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  addProgrammeCourse,
  removeBasket,
  removeProgrammeCourse,
  saveBasket,
  saveIntake,
  saveDepartment,
  saveProgram,
  saveProgrammeCourse,
  saveProgramOutcomes,
  saveSchool,
  saveTerm,
} from '@/app/(app)/structure/actions';
import { db } from '@/lib/db';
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
  listTerms,
} from '@/lib/data/structure';
import { classTitle } from '@/lib/domain/classes';
import { AuditLog } from '@/lib/models/audit-log';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { School } from '@/lib/models/school';
import { Term } from '@/lib/models/term';
import { form, makeCourse, makeOffering, makeProgram, makeUser, newId, signInAs } from '../factories';
import { switchBrowser } from '../next-request';

// One record of the academic structure changed in its own window, and the lists (several at a time: structure-setup).

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
// `path` is a regular expression source: redirect() puts the target between semicolons in the error digest.
const redirectsTo = (path: string) => ({ digest: expect.stringMatching(new RegExp(`;${path};`)) });
const SAVED = { ok: true };
const refused = (code: string, message: string) => ({ ok: false, code, message });
// The same words at the box they are about.
const refusedAt = (box: string, code: string, message: string) => ({
  ...refused(code, message),
  fieldErrors: { [box]: [message] },
});

beforeAll(async () => {
  await db();
  await Promise.all(
    [AuditLog, Course, CurriculumEntry, Department, Intake, Offering, Program, School, Term].map((m) =>
      m.createIndexes(),
    ),
  );
});
afterEach(() => vi.useRealTimers());

async function asAdmin() {
  await signInAs(await makeUser({ presets: ['admin'] }));
}

async function makeDepartment(code: string) {
  return Department.create({ code, name: `${code} department` });
}

// What each change to a programme's courses and baskets left in the activity log, the first one first.
const changesOf = async (programId: string) =>
  (
    await AuditLog.find({ action: 'programme.curriculum_changed', entity: 'program', entityId: programId })
      .sort({ _id: 1 })
      .lean()
  ).map(({ before, after }) => ({ before, after }));

describe('who may change the structure', () => {
  it('needs a session and the admin role', async () => {
    const department = await makeDepartment('X');
    const fields = form({ id: String(department._id), code: 'X', name: 'Changed', status: 'active' });
    const changes = [saveSchool, saveDepartment, saveProgram, saveProgramOutcomes, saveIntake, saveTerm];
    const teaches = [saveBasket, removeBasket, saveProgrammeCourse, addProgrammeCourse, removeProgrammeCourse];
    const all = [...changes, ...teaches];
    switchBrowser(new Map());
    for (const change of all) expect(await change(fields)).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    for (const presets of [['teacher'], ['hod'], ['support'], ['student']] as const) {
      await signInAs(await makeUser({ presets: [...presets] }));
      for (const change of all) expect(await change(fields)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    }
    expect((await Department.findById(department._id).lean())?.name).toBe('X department');
  });

  it('keeps every read behind the admin role', async () => {
    const id = String(newId());
    const reads = [
      () => getSetupDone(),
      () => getSetupState(),
      () => listDepartments(1),
      () => listDepartmentsForSelect(),
      () => listSchools(),
      () => listPrograms(1, {}),
      () => listProgramPlans(),
      () => getProgram(id),
      () => listCurriculum(id, 1, {}),
      () => listIntakes(id, 1),
      () => listTerms(1),
    ];
    await signInAs(await makeUser({ presets: ['teacher'] }));
    for (const read of reads) await expect(read()).rejects.toMatchObject(redirectsTo('/home'));
    switchBrowser(new Map());
    for (const read of reads) await expect(read()).rejects.toMatchObject(redirectsTo('/login'));
  });
});

describe('getSetupState', () => {
  it('counts each thing, the courses without a semester, and the programmes without a department or a course', async () => {
    await asAdmin();
    const before = await getSetupState();
    await makeDepartment('CNT');
    const program = await makeProgram({ departmentId: null });
    await CurriculumEntry.create([
      { programId: program._id, courseId: newId(), courseCode: 'CNT1', semester: 3 },
      { programId: program._id, courseId: newId(), courseCode: 'CNT2' },
    ]);
    // Of the two without a course, only the one in use still waits for some.
    await makeProgram();
    await makeProgram({ status: 'archived' });
    expect(await getSetupState()).toMatchObject({
      schools: await School.countDocuments(),
      departments: await Department.countDocuments(),
      programs: await Program.countDocuments(),
      terms: await Term.countDocuments(),
      intakes: await Intake.countDocuments(),
      courses: 2,
      noSemester: 1,
      noCourses: (before?.noCourses ?? 0) + 1,
      noDepartment: await Program.countDocuments({ departmentId: null }),
    });
  });
});

describe('a record’s own window', () => {
  it('makes no new one, and says of one that has gone that it is no longer here', async () => {
    await asAdmin();
    const [department, program] = [await makeDepartment('OWN'), await makeProgram()];
    const fields = {
      code: 'GHOST',
      name: 'Ghost',
      status: 'active',
      departmentId: String(department._id),
      durationSemesters: '8',
      programId: String(program._id),
      startYear: '2026',
      sections: 'A',
      startsOn: '2026-07-20',
      endsOn: '2026-12-20',
    };
    for (const [save, message] of [
      [saveSchool, 'This school is no longer here.'],
      [saveDepartment, 'Department not found.'],
      [saveProgram, 'Programme not found.'],
      [saveIntake, 'This batch is no longer here.'],
      [saveTerm, 'This term is no longer here.'],
    ] as const) {
      expect(await save(form({ ...fields, id: String(newId()) }))).toEqual(refused('NOT_FOUND', message));
      expect(await save(form(fields))).toMatchObject({
        ok: false,
        code: 'VALIDATION',
        fieldErrors: { id: [expect.any(String)] },
      });
    }
    expect({
      schools: await School.countDocuments({ code: 'GHOST' }),
      departments: await Department.countDocuments({ code: 'GHOST' }),
      programmes: await Program.countDocuments({ code: 'GHOST' }),
      batches: await Intake.countDocuments({ programId: program._id }),
      terms: await Term.countDocuments({ code: 'GHOST' }),
    }).toEqual({ schools: 0, departments: 0, programmes: 0, batches: 0, terms: 0 });
  });
});

describe('saveDepartment', () => {
  it('keeps the code in capitals, and refuses one that another department has', async () => {
    await asAdmin();
    const department = await makeDepartment('CSC');
    await makeDepartment('ECE');
    const id = String(department._id);
    expect(await saveDepartment(form({ id, code: ' cse ', name: 'Computer Science', status: 'archived' }))).toEqual(
      SAVED,
    );
    const changed = { code: 'CSE', name: 'Computer Science', status: 'archived' };
    expect(await Department.findById(id)).toMatchObject(changed);
    expect(await saveDepartment(form({ id, code: 'Ece', name: 'Again', status: 'active' }))).toEqual(
      refused('CONFLICT', 'A department with code ECE already exists.'),
    );
    expect(await Department.findById(id)).toMatchObject(changed);
  });

  it('explains what is wrong with the fields', async () => {
    await asAdmin();
    const { _id } = await makeDepartment('WRONG');
    const result = await saveDepartment(form({ id: String(_id), code: 'A B', name: '', status: 'active' }));
    expect(result).toEqual({
      ...refused('VALIDATION', 'Please correct the highlighted fields.'),
      fieldErrors: { code: ['Use letters, digits, - or _.'], name: ['Required.'] },
    });
  });
});

describe('saveProgram', () => {
  it('rejects a repeated code and an unknown department', async () => {
    await asAdmin();
    const dept = await makeDepartment('PRG2');
    const program = await makeProgram({ code: 'ONE-P', name: 'One', departmentId: dept._id });
    await makeProgram({ code: 'DUP-P', departmentId: dept._id });
    const fields = {
      id: String(program._id),
      code: 'dup-p',
      name: 'Changed',
      departmentId: String(dept._id),
      durationSemesters: '8',
      status: 'active',
    };
    expect(await saveProgram(form(fields))).toEqual(refused('CONFLICT', 'A programme with code DUP-P already exists.'));
    expect(await saveProgram(form({ ...fields, code: 'ONE-P', departmentId: String(newId()) }))).toEqual(
      refused('VALIDATION', 'Choose an existing department.'),
    );
    expect(await Program.findById(program._id).lean()).toMatchObject({ code: 'ONE-P', name: 'One' });
  });

  it('sets the department of a programme the course list created, and refuses to move one that has offerings', async () => {
    await asAdmin();
    const [from, to] = await Promise.all([makeDepartment('PRG3'), makeDepartment('PRG4')]);
    const program = await Program.create({ code: 'MOVE-P', name: 'Move' });
    const edit = (departmentId: string, name = 'Moved') =>
      form({
        id: String(program._id),
        code: 'MOVE-P',
        name,
        departmentId,
        durationSemesters: '6',
        status: 'active',
      });
    expect(await saveProgram(edit(String(from._id)))).toEqual(SAVED);
    const moved = { name: 'Moved', departmentId: from._id, durationSemesters: 6 };
    expect(await Program.findById(program._id).lean()).toMatchObject(moved);

    await makeOffering({ programId: program._id, departmentId: from._id });
    expect(await saveProgram(edit(String(to._id), 'Moved again'))).toEqual(
      refused('CONFLICT', 'This programme has classes, so it cannot move to another department.'),
    );
    expect(await Program.findById(program._id).lean()).toMatchObject(moved);
  });

  it('keeps a programme in its department when that is archived', async () => {
    await asAdmin();
    const department = await Department.create({ code: 'PRG5', name: 'Closed', status: 'archived' });
    const program = await makeProgram({ code: 'KEEP-P', departmentId: department._id });
    const fields = { id: String(program._id), code: 'KEEP-P', name: 'Kept', departmentId: String(department._id) };
    expect(await saveProgram(form({ ...fields, durationSemesters: '8', status: 'active' }))).toEqual(SAVED);
    const kept = { name: 'Kept', departmentId: department._id };
    expect(await Program.findById(program._id).lean()).toMatchObject(kept);
  });

  it('gives a programme no fewer semesters than its courses are in, and says so at the box', async () => {
    await asAdmin();
    const department = await makeDepartment('PRG6');
    const program = await makeProgram({ code: 'LAST-P', name: 'As it was', departmentId: department._id });
    const intake = await Intake.create({ programId: program._id, name: 'LAST-P 2025–29', startYear: 2025 });
    await CurriculumEntry.create(
      [6, 7, 8, null].map((semester, i) => ({
        programId: program._id,
        courseId: newId(),
        courseCode: `LAST${i}`,
        semester,
      })),
    );
    const last = (durationSemesters: string) =>
      saveProgram(
        form({
          id: String(program._id),
          code: 'LAST-P',
          name: 'Shorter',
          departmentId: String(department._id),
          durationSemesters,
          status: 'active',
        }),
      );
    expect(await last('6')).toEqual(
      refusedAt('durationSemesters', 'CONFLICT', '2 courses are in a later semester. Move them first.'),
    );
    expect(await last('7')).toEqual(
      refusedAt('durationSemesters', 'CONFLICT', '1 course is in a later semester. Move it first.'),
    );
    expect(await Program.findById(program._id).lean()).toMatchObject({ name: 'As it was', durationSemesters: 8 });
    expect((await Intake.findById(intake._id).lean())?.name).toBe('LAST-P 2025–29');
    expect(await AuditLog.countDocuments({ entityId: program._id })).toBe(0);

    await CurriculumEntry.updateMany({ programId: program._id, semester: { $gt: 6 } }, { $set: { semester: 6 } });
    expect(await last('6')).toEqual(SAVED);
    expect(await Program.findById(program._id).lean()).toMatchObject({ name: 'Shorter', durationSemesters: 6 });
    expect((await Intake.findById(intake._id).lean())?.name).toBe('LAST-P 2025–28');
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

describe('saveBasket', () => {
  it('makes one, changes it, and empties what is cleared', async () => {
    await asAdmin();
    const program = await makeProgram({ baskets: [{ name: 'Basket I', scope: 'core', minCredits: 16 }] });
    const programId = String(program._id);
    const baskets = async () => (await getProgram(programId)).baskets;
    const first = { name: 'Basket I', title: null, scope: 'core', minCredits: 16 };
    const made = { name: 'Electives I', title: 'Professional electives', scope: 'choice', minCredits: 12.5 };
    expect(await saveBasket(form({ ...made, programId, minCredits: '12.5' }))).toEqual(SAVED);
    expect(await baskets()).toMatchObject([first, made]);

    const basketId = (await baskets())[1].id;
    const cleared = { title: '', scope: '', minCredits: '' };
    expect(await saveBasket(form({ ...cleared, programId, basketId, name: 'Electives II' }))).toEqual(SAVED);
    const changed = { name: 'Electives II', title: null, scope: null, minCredits: null };
    expect(await baskets()).toMatchObject([first, { ...changed, id: basketId }]);
    expect(await changesOf(programId)).toEqual([
      { after: { basket: made } },
      { before: { basket: made }, after: { basket: changed } },
    ]);
  });

  it('takes its courses along when it is renamed, and leaves the other baskets and theirs as they are', async () => {
    await asAdmin();
    const program = await makeProgram({ baskets: [{ name: 'Basket I' }, { name: 'Basket II' }] });
    const programId = String(program._id);
    const [one, two] = program.baskets.map((basket) => String(basket._id));
    for (const [code, basket] of [
      ['BSK1', 'Basket I'],
      ['BSK2', 'Basket II'],
      ['BSK3', null],
    ] as const) {
      const { _id: courseId } = await makeCourse({ code });
      await CurriculumEntry.create({ programId, courseId, courseCode: code, basket });
    }
    // Its own name in other letters is no other basket's.
    for (const name of ['BASKET I', 'Core']) {
      expect(await saveBasket(form({ programId, basketId: one, name }))).toEqual(SAVED);
    }
    expect((await getProgram(programId)).baskets).toMatchObject([
      { id: one, name: 'Core', courses: 1 },
      { id: two, name: 'Basket II', courses: 1 },
    ]);
    const { rows } = await listCurriculum(programId, 1, {});
    expect(rows.map((row) => [row.code, row.basket])).toEqual([
      ['BSK1', 'Core'],
      ['BSK2', 'Basket II'],
      ['BSK3', null],
    ]);
  });

  it('refuses a name that another basket has, whatever its capitals and spaces, and a thirteenth basket', async () => {
    await asAdmin();
    const twelve = Array.from({ length: 12 }, (_, i) => ({ name: `Basket ${i + 1}` }));
    const program = await makeProgram({ baskets: twelve });
    const programId = String(program._id);
    const basketId = String(program.baskets[0]._id);
    const taken = 'basket  2 is here already. Give this one another name.';
    const windows: Record<string, string>[] = [{}, { basketId }];
    for (const its of windows) {
      expect(await saveBasket(form({ ...its, programId, name: ' basket  2 ' }))).toEqual(
        refusedAt('name', 'CONFLICT', taken),
      );
    }
    expect(await saveBasket(form({ programId, name: 'Basket 13' }))).toEqual(
      refused('VALIDATION', 'A programme has at most 12 baskets.'),
    );
    expect((await getProgram(programId)).baskets.map((basket) => basket.name)).toEqual(twelve.map(({ name }) => name));
    expect(await changesOf(programId)).toEqual([]);
    expect(await saveBasket(form({ programId, basketId, name: 'Basket 13' }))).toEqual(SAVED);
  });

  it('says of one that has gone, or that another programme has, that it is no longer here', async () => {
    await asAdmin();
    const [program, other] = await Promise.all([
      makeProgram({ baskets: [{ name: 'Basket I' }] }),
      makeProgram({ baskets: [{ name: 'Theirs' }] }),
    ]);
    const programId = String(program._id);
    for (const basketId of [String(newId()), String(other.baskets[0]._id)]) {
      expect(await saveBasket(form({ programId, basketId, name: 'Basket II' }))).toEqual(
        refused('NOT_FOUND', 'This basket is no longer here.'),
      );
    }
    for (const [one, name] of [
      [program, 'Basket I'],
      [other, 'Theirs'],
    ] as const) {
      expect((await Program.findById(one._id).lean())?.baskets.map((basket) => basket.name)).toEqual([name]);
    }
    expect(await changesOf(programId)).toEqual([]);
  });

  it('keeps both when two people make one each at the same moment', async () => {
    await asAdmin();
    const programId = String((await makeProgram())._id);
    const make = (name: string) => saveBasket(form({ programId, name }));
    expect(await Promise.all([make('Basket I'), make('Basket II')])).toEqual([SAVED, SAVED]);
    const names = (await getProgram(programId)).baskets.map((basket) => basket.name);
    expect(names.toSorted()).toEqual(['Basket I', 'Basket II']);
  });
});

describe('removeBasket', () => {
  it('removes one once it lists no course, and leaves one line of it in the activity log', async () => {
    await asAdmin();
    const program = await makeProgram({ baskets: [{ name: 'Basket I', scope: 'core' }, { name: 'Basket II' }] });
    const programId = String(program._id);
    const courses = [await makeCourse(), await makeCourse()].map(({ _id, code }) => ({ id: String(_id), code }));
    await CurriculumEntry.create(
      courses.map(({ id, code }) => ({ programId, courseId: id, courseCode: code ?? '', basket: 'Basket I' })),
    );
    const names = async () => (await getProgram(programId)).baskets.map((basket) => basket.name);
    const remove = () => removeBasket(form({ programId, basketId: String(program.baskets[0]._id) }));
    expect(await remove()).toEqual(refused('CONFLICT', 'Basket I lists 2 courses. Move them first.'));
    await saveProgrammeCourse(form({ programId, courseId: courses[0].id, basket: 'Basket II' }));
    expect(await remove()).toEqual(refused('CONFLICT', 'Basket I lists 1 course. Move it first.'));
    expect(await names()).toEqual(['Basket I', 'Basket II']);

    await removeProgrammeCourse(form({ programId, courseId: courses[1].id }));
    const before = await changesOf(programId);
    for (const again of [remove, remove]) expect(await again()).toEqual(SAVED);
    expect(await names()).toEqual(['Basket II']);
    const basket = { name: 'Basket I', title: null, scope: 'core', minCredits: null };
    expect(await changesOf(programId)).toEqual([...before, { before: { basket }, after: { removed: 'Basket I' } }]);
  });

  it('leaves the basket of another programme where it is', async () => {
    await asAdmin();
    const [program, other] = await Promise.all([makeProgram(), makeProgram({ baskets: [{ name: 'Theirs' }] })]);
    const theirs = String(other.baskets[0]._id);
    expect(await removeBasket(form({ programId: String(program._id), basketId: theirs }))).toEqual(SAVED);
    expect((await getProgram(String(other._id))).baskets).toMatchObject([{ id: theirs, name: 'Theirs' }]);
  });
});

describe('the curriculum', () => {
  it('moves a course to a semester and a basket, takes it out, and puts it back where it was', async () => {
    await asAdmin();
    const program = await makeProgram({ baskets: [{ name: 'Basket I' }] });
    const course = await makeCourse({ code: 'DEMO7001', credits: { theory: 3, practice: 0, project: 1 } });
    const programId = String(program._id);
    await CurriculumEntry.create({ programId, courseId: course._id, courseCode: 'DEMO7001' });
    const place = { programId, courseId: String(course._id), semester: '3', basket: 'Basket I' };
    expect(await saveProgrammeCourse(form(place))).toEqual(SAVED);
    expect(await getProgram(programId)).toMatchObject({
      baskets: [{ name: 'Basket I', courses: 1, credits: 4 }],
      unbasketed: { courses: 0, credits: 0 },
    });
    const listed = {
      courseId: String(course._id),
      code: 'DEMO7001',
      title: course.title,
      credits: { theory: 3, practice: 0, project: 1 },
      semester: 3,
      basket: 'Basket I',
    };
    expect(await listCurriculum(programId, 1, {})).toEqual({ rows: [listed], total: 1 });

    expect(await saveProgrammeCourse(form({ ...place, semester: '', basket: '' }))).toEqual(SAVED);
    expect(await listCurriculum(programId, 1, {})).toEqual({
      rows: [{ ...listed, semester: null, basket: null }],
      total: 1,
    });

    // Pressed twice, it takes out one course and leaves one line.
    const taken = { programId, courseId: place.courseId };
    for (const out of [taken, taken]) expect(await removeProgrammeCourse(form(out))).toEqual(SAVED);
    expect(await CurriculumEntry.countDocuments({ programId })).toBe(0);
    expect(await addProgrammeCourse(form(place))).toEqual(SAVED);
    expect(await listCurriculum(programId, 1, {})).toEqual({ rows: [listed], total: 1 });

    const nowhere = { courseCode: 'DEMO7001', semester: null, basket: null };
    const there = { courseCode: 'DEMO7001', semester: 3, basket: 'Basket I' };
    expect(await changesOf(programId)).toEqual([
      { before: nowhere, after: there },
      { before: there, after: nowhere },
      { after: { removed: 'DEMO7001' } },
      { after: { added: 'DEMO7001', semester: 3, basket: 'Basket I' } },
    ]);
  });

  it('does not put back a course that was taken out while its window was open', async () => {
    await asAdmin();
    const programId = String((await makeProgram())._id);
    const { _id: courseId, code } = await makeCourse();
    await CurriculumEntry.create({ programId, courseId, courseCode: code ?? '' });
    const fields = { programId, courseId: String(courseId) };
    await removeProgrammeCourse(form(fields));
    const before = await changesOf(programId);
    expect(await saveProgrammeCourse(form({ ...fields, semester: '2' }))).toEqual(
      refused('NOT_FOUND', 'This course is no longer in the programme.'),
    );
    expect(await CurriculumEntry.countDocuments({ programId })).toBe(0);
    expect(await changesOf(programId)).toEqual(before);
  });

  it('refuses a semester and a basket the programme does not have, and a course the catalogue does not', async () => {
    await asAdmin();
    const program = await makeProgram({ code: 'FOUR-P', durationSemesters: 4 });
    const unsaid = await makeProgram({ code: 'UNSAID-P', durationSemesters: null });
    const { _id: courseId, code } = await makeCourse();
    const listed = { courseId, courseCode: code ?? '' };
    await CurriculumEntry.create([
      { ...listed, programId: program._id, semester: 4 },
      { ...listed, programId: unsaid._id },
    ]);
    const fields = { programId: String(program._id), courseId: String(courseId) };
    for (const save of [saveProgrammeCourse, addProgrammeCourse]) {
      expect(await save(form({ ...fields, semester: '5' }))).toEqual(
        refusedAt('semester', 'VALIDATION', 'FOUR-P has no semester 5.'),
      );
      expect(await save(form({ ...fields, programId: String(unsaid._id), semester: '1' }))).toEqual(
        refusedAt('semester', 'VALIDATION', 'UNSAID-P has no semester 1.'),
      );
      expect(await save(form({ ...fields, basket: 'Basket IX' }))).toEqual(
        refused('VALIDATION', 'Basket IX is not a basket of this programme.'),
      );
    }
    expect(await addProgrammeCourse(form({ ...fields, courseId: String(newId()) }))).toEqual(
      refused('NOT_FOUND', 'This course is no longer in the catalogue.'),
    );
    const entries = await CurriculumEntry.find({ programId: { $in: [program._id, unsaid._id] } })
      .sort({ _id: 1 })
      .lean();
    expect(entries.map((entry) => [entry.semester, entry.basket])).toEqual([
      [4, null],
      [null, null],
    ]);
    expect([...(await changesOf(fields.programId)), ...(await changesOf(String(unsaid._id)))]).toEqual([]);
  });

  it('lists the courses of a semester or of a basket, or those of none', async () => {
    await asAdmin();
    const program = await makeProgram();
    for (const [code, semester, basket] of [
      ['LIST5', 1, null],
      ['LIST1', 2, 'Electives'],
      ['LIST2', 2, null],
      ['LIST3', null, 'Electives'],
      ['LIST4', null, null],
    ] as const) {
      const { _id: courseId } = await makeCourse({ code });
      await CurriculumEntry.create({ programId: program._id, courseId, courseCode: code, semester, basket });
    }
    const codes = async (asked: Parameters<typeof listCurriculum>[2]) =>
      (await listCurriculum(String(program._id), 1, asked)).rows.map((row) => row.code);
    expect(await codes({})).toEqual(['LIST3', 'LIST4', 'LIST5', 'LIST1', 'LIST2']);
    expect(await codes({ semester: 2 })).toEqual(['LIST1', 'LIST2']);
    expect(await codes({ semester: null })).toEqual(['LIST3', 'LIST4']);
    expect(await codes({ basket: 'Electives' })).toEqual(['LIST3', 'LIST1']);
    expect(await codes({ basket: null })).toEqual(['LIST4', 'LIST5', 'LIST2']);
    expect(await codes({ semester: 2, basket: null })).toEqual(['LIST2']);
  });

  it('adds up what each semester holds, and counts the courses still without one', async () => {
    await asAdmin();
    const department = await makeDepartment('SEM');
    const program = await makeProgram({ departmentId: department._id, durationSemesters: 3 });
    for (const [semester, practice] of [
      [1, 0],
      [1, 0.5],
      [3, 1],
      [null, 1],
    ]) {
      const { _id: courseId, code } = await makeCourse({ credits: { theory: 3, practice, project: 0 } });
      await CurriculumEntry.create({ programId: program._id, courseId, courseCode: code ?? '', semester });
    }
    await Intake.create({ programId: program._id, name: 'n', startYear: 2025 });
    expect(await getProgram(String(program._id))).toMatchObject({
      department: 'SEM department',
      semesters: [
        { semester: 1, courses: 2, credits: 6.5 },
        { semester: 2, courses: 0, credits: 0 },
        { semester: 3, courses: 1, credits: 4 },
      ],
      noSemester: 1,
      intakes: 1,
    });
    const unsaid = await makeProgram({ departmentId: null, durationSemesters: null });
    expect(await getProgram(String(unsaid._id))).toMatchObject({ department: null, semesters: [], intakes: 0 });
  });
});

describe('saveIntake', () => {
  it('names a batch after its programme and years, splits its sections, and keeps one for each start year', async () => {
    await asAdmin();
    const program = await makeProgram({ code: 'BAT-1' });
    const [intake] = await Intake.create([
      { programId: program._id, name: 'n', startYear: 2024 },
      { programId: program._id, name: 'n', startYear: 2025 },
    ]);
    const edit = (startYear: string, sections: string) =>
      form({ id: String(intake._id), programId: String(program._id), startYear, sections, status: 'active' });
    expect(await saveIntake(edit('2026', 'a\n B1 \n\nC'))).toEqual(SAVED);
    const saved = { name: 'BAT-1 2026–30', startYear: 2026, sections: ['A', 'B1', 'C'] };
    expect(await Intake.findById(intake._id)).toMatchObject(saved);
    expect(await saveIntake(edit('2025', 'A'))).toEqual(
      refused('CONFLICT', 'A batch starting in 2025 already exists.'),
    );
    for (const [sections, words] of [
      ['A\na', 'Each section can appear once.'],
      ['A B', 'A section’s name has no spaces, like A or A1.'],
      ['ENGINEERING', 'A section’s name uses at most 10 characters.'],
      [Array.from({ length: 21 }, (_, i) => `S${i}`).join('\n'), 'A batch has at most 20 sections.'],
    ]) {
      expect(await saveIntake(edit('2026', sections))).toMatchObject({
        ok: false,
        code: 'VALIDATION',
        fieldErrors: { sections: [words] },
      });
    }
    expect(await Intake.findById(intake._id)).toMatchObject(saved);
  });

  it('asks how long the programme takes first', async () => {
    await asAdmin();
    const program = await makeProgram({ durationSemesters: null });
    const intake = await Intake.create({ programId: program._id, name: 'n', startYear: 2025 });
    const fields = { id: String(intake._id), programId: String(program._id), sections: '', status: 'active' };
    expect(await saveIntake(form({ ...fields, startYear: '2026' }))).toEqual(
      refused('VALIDATION', 'Say first how many semesters the programme takes, with Edit on its page.'),
    );
    expect(await Intake.findById(intake._id)).toMatchObject({ name: 'n', startYear: 2025 });
  });

  it('only edits a batch of the programme named in the form, and says nothing of what is in another', async () => {
    await asAdmin();
    const [one, two] = await Promise.all([makeProgram({ code: 'BAT-2' }), makeProgram()]);
    const intake = await Intake.create({ programId: one._id, name: 'n', startYear: 2025, sections: ['A', 'B'] });
    const student = await makeUser({ programId: one._id, intakeId: intake._id, section: 'B' });
    const edit = (programId: string) =>
      form({ id: String(intake._id), programId, startYear: '2025', sections: 'A', status: 'active' });
    expect(await saveIntake(edit(String(two._id)))).toEqual(refused('NOT_FOUND', 'This batch is no longer here.'));
    await Membership.updateOne({ userId: student._id }, { $set: { section: 'A' } });
    expect(await saveIntake(edit(String(one._id)))).toEqual(SAVED);
    expect(await Intake.findById(intake._id)).toMatchObject({ name: 'BAT-2 2025–29', sections: ['A'] });
  });

  it('keeps a section that has students, or classes that are not closed', async () => {
    await asAdmin();
    const program = await makeProgram();
    const intake = await Intake.create({
      programId: program._id,
      name: 'n',
      startYear: 2024,
      sections: ['A', 'B', 'C', 'D'],
    });
    await makeUser({ programId: program._id, intakeId: intake._id, section: 'B' });
    const place = { programId: program._id, intakeId: intake._id };
    await makeOffering({ ...place, section: 'C', status: 'draft' });
    await makeOffering({ ...place, section: 'D', status: 'completed' });
    const edit = (...sections: string[]) =>
      form({
        id: String(intake._id),
        programId: String(program._id),
        startYear: '2024',
        sections: sections.join('\n'),
        status: 'active',
      });
    expect(await saveIntake(edit('A'))).toEqual(
      refusedAt('sections', 'CONFLICT', 'B, C have students or classes. Move them first.'),
    );
    expect(await saveIntake(edit('A', 'B', 'D'))).toEqual(
      refusedAt('sections', 'CONFLICT', 'C has students or classes. Move them first.'),
    );
    expect((await Intake.findById(intake._id).lean())?.sections).toEqual(['A', 'B', 'C', 'D']);
    expect(await saveIntake(edit('A', 'B', 'C'))).toEqual(SAVED);
    expect((await Intake.findById(intake._id).lean())?.sections).toEqual(['A', 'B', 'C']);
  });

  it('calls its classes that are not closed by the years of a batch that starts in another one', async () => {
    await asAdmin();
    const program = await makeProgram({ code: 'YEAR-P' });
    const intake = await Intake.create({ programId: program._id, name: 'YEAR-P 2026–30', startYear: 2026 });
    const titleIn = (batch: string) =>
      classTitle({ code: 'YEAR1', title: 'Physics' }, { code: '2026-ODD' }, { name: batch }, null);
    const [open, closed] = await Promise.all(
      (['active', 'completed'] as const).map((status) =>
        makeOffering({ programId: program._id, intakeId: intake._id, title: titleIn(intake.name), status }),
      ),
    );
    const fields = { id: String(intake._id), programId: String(program._id), sections: '', status: 'active' };
    expect(await saveIntake(form({ ...fields, startYear: '2025' }))).toEqual(SAVED);
    expect((await Intake.findById(intake._id).lean())?.name).toBe('YEAR-P 2025–29');
    expect((await Offering.findById(closed._id).lean())?.title).toBe(titleIn('YEAR-P 2026–30'));
    expect((await Offering.findById(open._id).lean())?.title).toBe(titleIn('YEAR-P 2025–29'));
  });

  it('leaves a finished batch the years it ran, whatever its programme takes by now', async () => {
    await asAdmin();
    const program = await makeProgram({ code: 'RAN-P', durationSemesters: 6 });
    const intake = await Intake.create({
      programId: program._id,
      name: 'RAN-P 2020–24',
      startYear: 2020,
      sections: ['A'],
      status: 'graduated',
    });
    const fields = { id: String(intake._id), programId: String(program._id), startYear: '2020', status: 'graduated' };
    expect(await saveIntake(form({ ...fields, sections: 'A\nB' }))).toEqual(SAVED);
    expect(await Intake.findById(intake._id).lean()).toMatchObject({ name: 'RAN-P 2020–24', sections: ['A', 'B'] });
  });
});

describe('the batches and classes of a programme that changes', () => {
  it('are called by its new code and length, but for the years of a finished batch and a class that is closed', async () => {
    await asAdmin();
    const department = await makeDepartment('REN');
    const program = await makeProgram({ code: 'REN-1', departmentId: department._id });
    const [studies, finished, before] = await Intake.create([
      { programId: program._id, name: 'REN-1 2025–29', startYear: 2025, sections: ['A'] },
      { programId: program._id, name: 'REN-1 2020–24', startYear: 2020, status: 'graduated' },
      // As it was called before batches were named by their programme.
      { programId: program._id, name: '2024–28', startYear: 2024 },
    ]);
    const titleIn = (batch: string, section: string | null = null) =>
      classTitle({ code: 'REN101', title: 'Physics' }, { code: '2026-ODD' }, { name: batch }, section);
    const ofBatch = (intake: typeof studies, status: 'draft' | 'active' | 'completed', section: string | null = null) =>
      makeOffering({
        programId: program._id,
        departmentId: department._id,
        intakeId: intake._id,
        section,
        status,
        title: titleIn(intake.name, section),
      });
    const classes = [
      await ofBatch(studies, 'draft', 'A'),
      await ofBatch(studies, 'active'),
      await ofBatch(studies, 'completed'),
      await ofBatch(finished, 'active'),
      await ofBatch(finished, 'completed'),
      await ofBatch(before, 'active'),
      // Of another programme, whatever it is called.
      await makeOffering({ title: titleIn('REN-1 2025–29') }),
    ];
    const names = async () =>
      Promise.all([studies, finished, before].map(async ({ _id }) => (await Intake.findById(_id).lean())?.name));
    const titles = async () =>
      Promise.all(classes.map(async ({ _id }) => (await Offering.findById(_id).lean())?.title));
    const save = (code: string, durationSemesters: string) =>
      saveProgram(
        form({
          id: String(program._id),
          code,
          name: 'Renamed',
          departmentId: String(department._id),
          durationSemesters,
          status: 'active',
        }),
      );

    expect(await save('ren-2', '6')).toEqual(SAVED);
    expect(await names()).toEqual(['REN-2 2025–28', 'REN-2 2020–24', 'REN-2 2024–27']);
    const closed = [titleIn('REN-1 2025–29'), titleIn('REN-1 2020–24'), titleIn('REN-1 2025–29')];
    expect(await titles()).toEqual([
      titleIn('REN-2 2025–28', 'A'),
      titleIn('REN-2 2025–28'),
      closed[0],
      titleIn('REN-2 2020–24'),
      closed[1],
      titleIn('REN-2 2024–27'),
      closed[2],
    ]);

    expect(await save('REN-2', '8')).toEqual(SAVED);
    expect(await names()).toEqual(['REN-2 2025–29', 'REN-2 2020–24', 'REN-2 2024–28']);
    expect((await titles()).slice(0, 4)).toEqual([
      titleIn('REN-2 2025–29', 'A'),
      titleIn('REN-2 2025–29'),
      closed[0],
      titleIn('REN-2 2020–24'),
    ]);
  });
});

describe('saveTerm', () => {
  const makeTerm = (code: string) =>
    Term.create({
      code,
      name: code,
      academicYear: '2020-21',
      startsOn: new Date('2020-07-19T18:30:00.000Z'),
      endsOn: new Date('2020-12-19T18:30:00.000Z'),
    });
  const term = (code: string, extra: Record<string, string>) =>
    form({ code, name: code, startsOn: '2026-07-20', endsOn: '2026-12-20', ...extra });

  it('stores calendar dates as midnight IST and works out the academic year', async () => {
    await asAdmin();
    const id = String((await makeTerm('T-DATES'))._id);
    expect(await saveTerm(term('T-DATES', { id }))).toEqual(SAVED);
    const saved = await Term.findById(id);
    expect(saved?.startsOn.toISOString()).toBe('2026-07-19T18:30:00.000Z');
    expect(saved?.endsOn.toISOString()).toBe('2026-12-19T18:30:00.000Z');
    expect(saved?.academicYear).toBe('2026-27');
    expect(await saveTerm(term('T-DATES', { id, startsOn: '2026-01-05' }))).toEqual(SAVED);
    expect((await Term.findById(id))?.academicYear).toBe('2025-26');
  });

  it('refuses a code that is taken and a term that ends before it starts', async () => {
    await asAdmin();
    const id = String((await makeTerm('T-D'))._id);
    await makeTerm('T-E');
    expect(await saveTerm(term('t-e', { id }))).toEqual(refused('CONFLICT', 'A term with code T-E already exists.'));
    expect(await saveTerm(term('T-D', { id, startsOn: '2026-12-20', endsOn: '2026-07-20' }))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { endsOn: ['The last day comes after the first.'] },
    });
    expect((await Term.findById(id))?.academicYear).toBe('2020-21');
  });

  it('says which terms are to come, running and over from their days, and how many classes each has', async () => {
    await asAdmin();
    const day = (days: number) => new Date(Date.now() + days * 86_400_000);
    const at = (code: string, from: number, to: number) => ({
      code,
      name: code,
      academicYear: '2026-27',
      startsOn: day(from),
      endsOn: day(to),
    });
    const [over, now] = await Term.create([at('S-OVER', -90, -10), at('S-NOW', -9, 90), at('S-NEXT', 120, 200)]);
    for (const { _id } of [over, now, now]) await makeOffering({ termId: _id });
    const rows = (await listTerms(1)).rows.filter((row) => row.code.startsWith('S-'));
    expect(rows.map((row) => [row.code, row.status, row.classes])).toEqual([
      ['S-NEXT', 'upcoming', 0],
      ['S-NOW', 'current', 2],
      ['S-OVER', 'closed', 1],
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

  it('counts what hangs from a school, from each of its departments, and from their programmes', async () => {
    await asAdmin();
    const school = await School.create({ code: 'HNG', name: 'Hanging', status: 'archived' });
    const [full] = await Department.create([
      { code: 'HNG-1', name: 'Full', schoolId: school._id },
      { code: 'HNG-2', name: 'Empty', schoolId: school._id },
    ]);
    const program = await makeProgram({ code: 'HNG-3', departmentId: full._id });
    await makeProgram({ code: 'HNG-4', departmentId: full._id });
    await Intake.create([
      { programId: program._id, name: 'n', startYear: 2025 },
      { programId: program._id, name: 'n', startYear: 2026 },
    ]);
    await CurriculumEntry.create({ programId: program._id, courseId: newId(), courseCode: 'HNG5' });
    const schoolId = String(school._id);
    expect(await listSchools()).toContainEqual({
      id: schoolId,
      code: 'HNG',
      name: 'Hanging',
      status: 'archived',
      departments: 2,
    });
    const departments = await listDepartments(1, schoolId);
    expect(departments.rows.map((one) => [one.code, one.schoolCode, one.programs])).toEqual([
      ['HNG-1', 'HNG', 2],
      ['HNG-2', 'HNG', 0],
    ]);
    expect(departments.total).toBe(2);
    const programmes = (await listPrograms(1, { departmentId: String(full._id) })).rows;
    expect(programmes.map((one) => [one.code, one.intakes, one.courses])).toEqual([
      ['HNG-3', 2, 1],
      ['HNG-4', 0, 0],
    ]);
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

  it('offers the departments in use, each by its code, its name and the two together', async () => {
    await asAdmin();
    const [open] = await Department.create([
      { code: 'SEL-1', name: 'Physics' },
      { code: 'SEL-2', name: 'Alchemy', status: 'archived' },
    ]);
    expect((await listDepartmentsForSelect()).filter((one) => one.code.startsWith('SEL-'))).toEqual([
      { id: String(open._id), code: 'SEL-1', name: 'Physics', label: 'SEL-1 · Physics' },
    ]);
  });

  it('gives the plan of each programme in use to the windows that add to it', async () => {
    await asAdmin();
    const program = await makeProgram({
      code: 'PLAN-1',
      name: 'Planned',
      durationSemesters: 4,
      // Courses are added to one that students choose from, and to no other.
      baskets: [{ name: 'Core', scope: 'core' }, { name: 'Electives I', scope: 'choice' }, { name: 'Unsaid' }],
    });
    const unsaid = await makeProgram({ code: 'PLAN-2', name: 'Not yet', durationSemesters: null });
    await makeProgram({ code: 'PLAN-3', status: 'archived' });
    // One that has not begun is in no semester yet.
    await Intake.create({ programId: program._id, name: 'n', startYear: 2099, sections: ['A', 'B'] });
    await CurriculumEntry.create(
      [3, 1, 1, null].map((semester, i) => ({
        programId: program._id,
        courseId: newId(),
        courseCode: `PLAN${i}`,
        semester,
      })),
    );
    expect((await listProgramPlans()).filter((plan) => plan.code.startsWith('PLAN-'))).toEqual([
      {
        id: String(program._id),
        code: 'PLAN-1',
        name: 'Planned',
        semesters: 4,
        batches: [{ startYear: 2099, sections: ['A', 'B'] }],
        next: 2,
        baskets: ['Electives I'],
      },
      {
        id: String(unsaid._id),
        code: 'PLAN-2',
        name: 'Not yet',
        semesters: null,
        batches: [],
        next: 1,
        baskets: [],
      },
    ]);
  });

  it('names the semester to add courses to first: one without any that a batch is in, else the first', async () => {
    // Between two terms the classes to make are those of the one to come, whose first day tells the semesters.
    vi.useFakeTimers({ now: new Date('2060-12-20T06:00:00.000Z'), toFake: ['Date'] });
    await asAdmin();
    const days = (first: string, last: string) => ({ startsOn: new Date(first), endsOn: new Date(last) });
    await Term.create([
      { code: 'NEXT-1', name: 'Odd', academicYear: '2060-61', ...days('2060-07-14T18:30Z', '2060-12-09T18:30Z') },
      { code: 'NEXT-2', name: 'Even', academicYear: '2060-61', ...days('2061-01-04T18:30Z', '2061-05-19T18:30Z') },
    ]);
    const plan = async (code: string, startYears: number[], taught: number[], durationSemesters = 6) => {
      const { _id: programId } = await makeProgram({ code, durationSemesters });
      await Intake.create(startYears.map((startYear) => ({ programId, name: 'n', startYear })));
      await CurriculumEntry.create(
        taught.map((semester, i) => ({ programId, courseId: newId(), courseCode: `${code}${i}`, semester })),
      );
    };
    // The batches of 2060, 2059 and 2058 are in semesters 2, 4 and 6 of that term.
    await plan('NEXT-A', [2058, 2059, 2060], []);
    await plan('NEXT-B', [2058, 2059, 2060], [2, 1]);
    await plan('NEXT-C', [2059, 2060], [2, 4]);
    await plan('NEXT-D', [2061, 2050], [1]);
    await plan('NEXT-E', [2060], [1, 2], 2);
    const plans = (await listProgramPlans()).filter((one) => one.code.startsWith('NEXT-'));
    expect(plans.map((one) => [one.code, one.next])).toEqual([
      ['NEXT-A', 2],
      ['NEXT-B', 4],
      ['NEXT-C', 1],
      ['NEXT-D', 2],
      ['NEXT-E', 1],
    ]);
  });

  it('reads the batches that study now from an index in their order, the latest to start first', async () => {
    const batches = Intake.find({ status: 'active' }).sort({ startYear: -1, name: 1 }).limit(300);
    const [plan] = JSON.stringify(await batches.explain('queryPlanner')).split('"rejectedPlans"');
    expect(plan).toContain('workspaceId_1_status_1_startYear_-1_name_1');
    expect(plan).not.toContain('"SORT"');
  });

  it('says which semester each batch is in today, and how many students it has', async () => {
    vi.useFakeTimers({ now: new Date('2026-09-15T06:00:00.000Z'), toFake: ['Date'] });
    await asAdmin();
    const program = await makeProgram({ durationSemesters: 8 });
    const unsaid = await makeProgram({ durationSemesters: null });
    const [second] = await Intake.create([
      { programId: program._id, name: 'n', startYear: 2025 },
      { programId: program._id, name: 'n', startYear: 2022 },
      { programId: program._id, name: 'n', startYear: 2023 },
      { programId: program._id, name: 'n', startYear: 2024, status: 'graduated' },
      { programId: program._id, name: 'n', startYear: 2026 },
      { programId: program._id, name: 'n', startYear: 2027 },
      { programId: unsaid._id, name: 'n', startYear: 2026 },
    ]);
    for (const status of ['active', 'active', 'suspended']) {
      const student = await makeUser({ programId: program._id, intakeId: second._id });
      await Membership.updateOne({ userId: student._id }, { $set: { status } });
    }
    expect((await listIntakes(String(program._id), 1)).rows.map((b) => [b.startYear, b.semester, b.students])).toEqual([
      [2027, null, 0],
      [2026, 1, 0],
      [2025, 3, 2],
      [2024, null, 0],
      [2023, 7, 0],
      [2022, null, 0],
    ]);
    expect((await listIntakes(String(unsaid._id), 1)).rows.map((b) => b.semester)).toEqual([null]);
  });
});

// M14 (ROL-01): schools group departments.
describe('schools', () => {
  it('lets an admin change a school, refuses a duplicate code, and puts a department in it or takes it out', async () => {
    await asAdmin();
    const [school] = await School.create([
      { code: 'SCH-1', name: 'Engineering' },
      { code: 'SCH-2', name: 'Law' },
    ]);
    const fields = { id: String(school._id), code: 'sch-3', name: 'School of Engineering', status: 'active' };
    expect(await saveSchool(form(fields))).toEqual(SAVED);
    expect(await saveSchool(form({ ...fields, code: 'SCH-2', name: 'Again' }))).toEqual(
      refused('CONFLICT', 'A school with code SCH-2 already exists.'),
    );
    expect(await School.findById(school._id).lean()).toMatchObject({ code: 'SCH-3', name: 'School of Engineering' });

    const department = await makeDepartment('SCH-D');
    const edit = (schoolId: string) =>
      form({ id: String(department._id), code: 'SCH-D', name: 'Physics', status: 'active', schoolId });
    const schoolOf = async () => (await Department.findById(department._id).lean())?.schoolId;
    expect(await saveDepartment(edit(String(school._id)))).toEqual(SAVED);
    expect(await schoolOf()).toEqual(school._id);
    expect(await saveDepartment(edit(String(newId())))).toEqual(refused('VALIDATION', 'Choose an existing school.'));
    expect(await schoolOf()).toEqual(school._id);
    expect(await saveDepartment(edit(''))).toEqual(SAVED);
    expect(await schoolOf()).toBeNull();
  });
});
