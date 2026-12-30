import type { Types } from 'mongoose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createOfferings,
  deleteOffering,
  refreshEvaluation,
  setOfferingStatus,
  updateOfferingFaculty,
} from '@/app/(app)/classes/actions';
import { saveModule } from '@/app/(app)/courses/[offeringId]/content/actions';
import { publishResults } from '@/app/(app)/courses/[offeringId]/assessments/actions';
import {
  addStudents,
  changeEnrollments,
  setEnrollmentStatus,
  setOfferingAssistants,
} from '@/app/(app)/courses/actions';
import { db } from '@/lib/db';
import {
  getOfferingFacts,
  getTermStanding,
  listClassTerms,
  listCurriculumForSelect,
  listIntakesForSelect,
  listOfferings,
  type OfferingFilter,
} from '@/lib/data/offerings';
import { listMyOfferings, listRoster } from '@/lib/data/classroom';
import type { Credits } from '@/lib/domain/catalog';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { Attendance } from '@/lib/models/attendance';
import { AuditLog } from '@/lib/models/audit-log';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { InternalMark } from '@/lib/models/internal-mark';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { RubricMark } from '@/lib/models/rubric-mark';
import { Setting } from '@/lib/models/setting';
import { Term } from '@/lib/models/term';
import { SETTINGS } from '@/lib/schemas/settings';
import { MAX_ENROLLMENTS, type ClassState, type OFFERING_STATUSES } from '@/lib/schemas/structure';
import { withWorkspace } from '@/lib/tenancy';
import {
  enroll,
  form,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeProgram,
  makeUser,
  newId,
  signInAs,
} from '../factories';

const { deleteObjects } = vi.hoisted(() => ({ deleteObjects: vi.fn(async (keys: string[]) => void keys) }));
vi.mock('@/lib/integrations/storage', () => ({ deleteObjects }));

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';

beforeAll(async () => {
  await db();
  await Promise.all(
    [
      AuditLog,
      Intake,
      Course,
      CurriculumEntry,
      Department,
      Enrollment,
      InternalMark,
      Offering,
      Program,
      Setting,
      Term,
    ].map((m) => m.createCollection()),
  );
  await Offering.createIndexes();
});

let seq = 0;
const next = () => ++seq;

// A programme with a department, its 2025 batch (sections A and B), a current term, a faculty member of the
// department and a course in the programme's curriculum.
async function setup(opts: { credits?: Credits; listed?: boolean; withDepartment?: boolean } = {}) {
  const n = next();
  const department = await Department.create({ code: `D${n}`, name: `Dept ${n}` });
  const program = await Program.create({
    code: `PR${n}`,
    name: `Programme ${n}`,
    departmentId: opts.withDepartment === false ? null : department._id,
    durationSemesters: 8,
  });
  const intake = await Intake.create({
    programId: program._id,
    name: `PR${n} 2025–29`,
    startYear: 2025,
    sections: ['A', 'B'],
  });
  const term = await Term.create({
    code: `T${n}`,
    name: 'Term',
    academicYear: '2026-27',
    startsOn: new Date(),
    endsOn: new Date(),
    status: 'current',
  });
  const course = await makeCourse({
    credits: opts.credits ?? { theory: 3, practice: 0, project: 0 },
    modules: [{ title: 'Residues' }, { title: 'Harmonic functions' }],
  });
  if (opts.listed !== false) {
    await CurriculumEntry.create({ programId: program._id, courseId: course._id, courseCode: course.code ?? '' });
  }
  const faculty = await makeUser({
    presets: ['teacher'],
    email: `faculty${n}@example.test`,
    departmentId: department._id,
  });
  const student = (section: string, over: Record<string, unknown> = {}) =>
    makeUser({
      presets: ['student'],
      status: 'active',
      intakeId: intake._id,
      section,
      rollNo: `R${n}-${next()}`,
      ...over,
    });
  const fields = (over: Record<string, string | string[]> = {}) =>
    form({
      intakeId: String(intake._id),
      courseId: String(course._id),
      termId: String(term._id),
      'sections[]': ['A'],
      'faculty[]': [String(faculty._id)],
      ...over,
    });
  return { department, program, intake, term, course, faculty, student, fields };
}

const asAdmin = async () => signInAs(await makeUser({ presets: ['admin'] }));
const said = (message: string) => ({ ok: true, data: { message } });
// A person's id, or a class's, as a form carries it.
const idOf = ({ _id }: { _id: Types.ObjectId }) => String(_id);

describe('createOfferings (AC-M01b-06)', () => {
  it('is for admins only', async () => {
    const s = await setup();
    await signInAs(s.faculty);
    expect(await createOfferings(s.fields())).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });

  it('creates one offering per section with its students, copying the credits and the evaluation policy', async () => {
    await asAdmin();
    const s = await setup();
    const [a1, a2, suspended, b1] = await Promise.all([
      s.student('A'),
      s.student('A', { status: 'invited' }),
      s.student('A'),
      s.student('B'),
    ]);
    // M19: someone suspended in this workspace is not enrolled.
    await Membership.updateOne({ userId: suspended._id }, { status: 'suspended' });
    expect(await createOfferings(s.fields({ 'sections[]': ['A', 'B'] }))).toEqual({
      ok: true,
      data: { created: 2, message: '2 classes made.' },
    });

    const offerings = await Offering.find({ courseId: s.course._id }).sort({ section: 1 }).lean();
    expect(offerings.map((o) => o.title)).toEqual([
      `${s.course.code} · ${s.course.title} · ${s.term.code} · ${s.intake.name} A`,
      `${s.course.code} · ${s.course.title} · ${s.term.code} · ${s.intake.name} B`,
    ]);
    for (const offering of offerings) {
      expect(offering).toMatchObject({
        programId: s.program._id,
        departmentId: s.department._id,
        category: 'ugc',
        credits: { theory: 3, practice: 0, project: 0 },
        evaluation: SETTINGS.evaluation.schema.parse({}),
        projectMode: null,
        status: 'draft',
      });
      expect(offering.modules.map((m) => [m.title, m.order])).toEqual([
        ['Residues', 0],
        ['Harmonic functions', 1],
      ]);
    }
    const enrolled = async (i: number) =>
      (await Enrollment.find({ offeringId: offerings[i]._id }).lean()).map((e) => String(e.studentId)).sort();
    expect(await enrolled(0)).toEqual([a1._id, a2._id].map(String).sort());
    expect(await enrolled(1)).toEqual([String(b1._id)]);
    const entries = await AuditLog.find({ offeringId: { $in: offerings.map((o) => o._id) } }).lean();
    expect(entries.map(({ action, after }) => ({ action, after }))).toEqual(
      expect.arrayContaining([
        { action: 'offering.created', after: { title: offerings[0].title, students: 2 } },
        { action: 'offering.created', after: { title: offerings[1].title, students: 1 } },
      ]),
    );
    expect(entries).toHaveLength(2);
  });

  it('keeps each offering on the policy it was created with', async () => {
    await asAdmin();
    const s = await setup();
    expect(await createOfferings(s.fields())).toMatchObject({ ok: true });
    const policy = { ...SETTINGS.evaluation.schema.parse({}), theoryMidTerm1: 10, theoryEndSem: 65 };
    await Setting.updateOne({ key: 'evaluation' }, { $set: { value: policy, updatedBy: newId() } }, { upsert: true });
    expect(await createOfferings(s.fields({ 'sections[]': ['B'] }))).toMatchObject({ ok: true });
    const [first, second] = await Offering.find({ courseId: s.course._id }).sort({ section: 1 }).lean();
    expect(first.evaluation).toMatchObject({ theoryMidTerm1: 15, theoryEndSem: 60 });
    expect(second.evaluation).toMatchObject({ theoryMidTerm1: 10, theoryEndSem: 65 });
    await Setting.deleteOne({ key: 'evaluation' });
  });

  it('offers to the whole batch, and refuses a section already offered without writing anything', async () => {
    await asAdmin();
    const s = await setup();
    await Promise.all([s.student('A'), s.student('B')]);
    expect(await createOfferings(s.fields({ 'sections[]': ['A'] }))).toMatchObject({ ok: true });
    expect(await createOfferings(s.fields({ 'sections[]': ['A', 'B'] }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    });
    expect(await Offering.countDocuments({ courseId: s.course._id })).toBe(1);

    const whole = await setup();
    await Promise.all([whole.student('A'), whole.student('B')]);
    expect(await createOfferings(whole.fields({ 'sections[]': ['*'] }))).toMatchObject({ ok: true });
    const offering = await Offering.findOne({ courseId: whole.course._id }).lean();
    expect(offering?.section).toBeNull();
    expect(await Enrollment.countDocuments({ offeringId: offering?._id })).toBe(2);
  });

  it('adds nobody to a class its students choose (UNI-10)', async () => {
    await asAdmin();
    const s = await setup();
    await s.student('A');
    expect(await createOfferings(s.fields({ elective: 'true' }))).toMatchObject({ ok: true });
    const offering = await Offering.findOne({ courseId: s.course._id }).lean();
    expect(offering).toMatchObject({ elective: true, section: 'A' });
    expect(await Enrollment.countDocuments({ offeringId: offering?._id })).toBe(0);
  });

  it('asks how projects are tracked exactly when the course has project credits', async () => {
    await asAdmin();
    const project = await setup({ credits: { theory: 3, practice: 0, project: 1 } });
    expect(await createOfferings(project.fields())).toMatchObject({
      ok: false,
      fieldErrors: { projectMode: ['Choose GitHub or Tracker.'] },
    });
    expect(await createOfferings(project.fields({ projectMode: 'github' }))).toMatchObject({ ok: true });
    expect((await Offering.findOne({ courseId: project.course._id }).lean())?.projectMode).toBe('github');

    const theory = await setup();
    expect(await createOfferings(theory.fields({ projectMode: 'tracker' }))).toMatchObject({ ok: true });
    expect((await Offering.findOne({ courseId: theory.course._id }).lean())?.projectMode).toBeNull();
  });

  it('makes a 0-0-0 course a non-credit offering with no evaluation policy (AC-M01b-07)', async () => {
    await asAdmin();
    const s = await setup({ credits: { theory: 0, practice: 0, project: 0 } });
    expect(await createOfferings(s.fields())).toMatchObject({ ok: true });
    expect(await Offering.findOne({ courseId: s.course._id }).lean()).toMatchObject({
      category: 'skill',
      evaluation: null,
    });
  });

  it('names whoever was chosen and no longer teaches here, and makes nothing', async () => {
    await asAdmin();
    const s = await setup();
    await Membership.updateOne({ userId: s.faculty._id }, { status: 'suspended' });
    const gone = (message: string) => ({
      ok: false,
      code: 'VALIDATION',
      message,
      fieldErrors: { otherFaculty: [message] },
    });
    expect(await createOfferings(s.fields())).toEqual(gone(`${s.faculty.name} no longer teaches here.`));
    expect(await createOfferings(s.fields({ 'faculty[]': [String(newId())] }))).toEqual(
      gone('Someone you chose no longer teaches here.'),
    );
    expect(await Offering.countDocuments({ courseId: s.course._id })).toBe(0);
  });

  it('needs the course in the programme, a department, real sections and faculty accounts', async () => {
    await asAdmin();
    const unlisted = await setup({ listed: false });
    expect(await createOfferings(unlisted.fields())).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      message: expect.stringContaining('curriculum'),
    });
    const homeless = await setup({ withDepartment: false });
    expect(await createOfferings(homeless.fields())).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      message: expect.stringContaining('department'),
    });
    const s = await setup();
    expect(await createOfferings(s.fields({ 'sections[]': ['C'] }))).toMatchObject({
      ok: false,
      fieldErrors: { 'sections[]': ['C is not a section of that batch.'] },
    });
    expect(await createOfferings(s.fields({ otherFaculty: 'nobody@example.test' }))).toMatchObject({
      ok: false,
      fieldErrors: { otherFaculty: ['No teacher in this workspace has the e-mail nobody@example.test.'] },
    });
    expect(await createOfferings(s.fields({ intakeId: String(newId()) }))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
    });
    expect(
      await Offering.countDocuments({ courseId: { $in: [unlisted.course._id, homeless.course._id, s.course._id] } }),
    ).toBe(0);
  });
});

describe('updateOfferingFaculty and setOfferingStatus', () => {
  const teach = (offeringId: string, ...people: { _id: Types.ObjectId }[]) =>
    updateOfferingFaculty(form({ offeringId, 'faculty[]': people.map(idOf) }));

  it('replaces the faculty list', async () => {
    await asAdmin();
    const [one, two] = await Promise.all([makeUser({ presets: ['teacher'] }), makeUser({ presets: ['teacher'] })]);
    const offering = await makeOffering({ facultyIds: [one._id] });
    const id = String(offering._id);
    expect(
      await updateOfferingFaculty(form({ offeringId: id, 'faculty[]': String(two._id), otherFaculty: one.email })),
    ).toMatchObject({ ok: true });
    expect((await Offering.findById(id))?.facultyIds.map(String).sort()).toEqual([one._id, two._id].map(String).sort());
    expect(await updateOfferingFaculty(form({ offeringId: id, otherFaculty: '' }))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
    });
    expect(await updateOfferingFaculty(form({ offeringId: String(newId()), otherFaculty: one.email }))).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
    await signInAs(one);
    expect(await updateOfferingFaculty(form({ offeringId: id, otherFaculty: one.email }))).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
  });

  it('lets whoever is on the class stay while they are suspended here, and takes on nobody else who is', async () => {
    await asAdmin();
    const teachers = await Promise.all(Array.from({ length: 4 }, () => makeUser({ presets: ['teacher'] })));
    const [there, leaving, suspended, coming] = teachers;
    const offering = await makeOffering({ facultyIds: [there._id, leaving._id] });
    const id = String(offering._id);
    await Membership.updateMany({ userId: { $in: [there._id, suspended._id] } }, { status: 'suspended' });
    const gone = (name: string) => {
      const message = `${name} no longer teaches here.`;
      return { ok: false, code: 'VALIDATION', message, fieldErrors: { otherFaculty: [message] } };
    };
    const taught = async () => (await Offering.findById(id).lean())?.facultyIds;
    expect(await teach(id, there, suspended)).toEqual(gone(suspended.name));
    expect(await taught()).toEqual([there._id, leaving._id]);

    expect(await teach(id, coming, there)).toEqual({ ok: true });
    expect(await taught()).toEqual([there._id, coming._id]);
    expect(await AuditLog.find({ action: 'offering.faculty_changed', entityId: id }).lean()).toMatchObject([
      { before: { facultyIds: [there, leaving].map(idOf) }, after: { facultyIds: [there, coming].map(idOf) } },
    ]);
    // Once off it they cannot be put back.
    expect(await teach(id, coming)).toEqual({ ok: true });
    expect(await teach(id, coming, there)).toEqual(gone(there.name));
    expect(await taught()).toEqual([coming._id]);
  });

  it('moves draft to active to completed and no other way', async () => {
    await asAdmin();
    const offering = await makeOffering({ status: 'draft' });
    const id = String(offering._id);
    const set = (status: string) => setOfferingStatus(form({ offeringId: id, status }));
    const refused = (message: string) => ({ ok: false, code: 'CONFLICT', message });
    const openedBefore = refused('Only a class that was not opened yet can be opened.');
    const notOpen = refused('Only an open class can be closed.');
    expect(await set('completed')).toMatchObject(notOpen);
    expect(await set('active')).toEqual(said('Its students can see it now.'));
    expect(await set('active')).toMatchObject(openedBefore);
    expect(await set('completed')).toEqual(said('The class is closed.'));
    expect(await set('completed')).toMatchObject(notOpen);
    expect(await set('active')).toMatchObject(openedBefore);
    expect((await Offering.findById(id))?.status).toBe('completed');
    expect(await set('draft')).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await setOfferingStatus(form({ offeringId: String(newId()), status: 'active' }))).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
  });

  it('does not open a class that has no teacher yet', async () => {
    await asAdmin();
    const { _id } = await makeOffering({ status: 'draft', facultyIds: [] });
    const open = () => setOfferingStatus(form({ offeringId: String(_id), status: 'active' }));
    expect(await open()).toEqual({
      ok: false,
      code: 'CONFLICT',
      message: 'Say who teaches it. Then it can be opened.',
    });
    expect((await Offering.findById(_id))?.status).toBe('draft');
    expect(await teach(String(_id), await makeUser({ presets: ['teacher'] }))).toEqual({ ok: true });
    expect(await open()).toEqual(said('Its students can see it now.'));
  });
});

describe('deleteOffering', () => {
  it('removes a draft with its enrolments and internal marks, deletes its cover and audits it', async () => {
    const admin = await makeUser({ presets: ['admin'] });
    await signInAs(admin);
    const offering = await makeOffering({ status: 'draft', coverKey: 'offering-cover/a/b/c.png' });
    const [one, two] = await Promise.all([makeUser({ presets: ['student'] }), makeUser({ presets: ['student'] })]);
    await Promise.all([enroll(offering._id, one._id), enroll(offering._id, two._id, 'dropped')]);
    await InternalMark.create({
      offeringId: offering._id,
      studentId: one._id,
      components: { theory: 30 },
      complete: false,
      trend: 'insufficient',
      computedAt: new Date(),
    });
    const id = String(offering._id);

    expect(await deleteOffering(form({ offeringId: id }))).toEqual(said('The class is deleted.'));
    expect(await Offering.exists({ _id: id })).toBeNull();
    expect(await Enrollment.countDocuments({ offeringId: id })).toBe(0);
    expect(await InternalMark.countDocuments({ offeringId: id })).toBe(0);
    expect(deleteObjects).toHaveBeenLastCalledWith(['offering-cover/a/b/c.png']);
    expect(await AuditLog.findOne({ action: 'offering.deleted', entityId: id }).lean()).toMatchObject({
      actorId: admin._id,
      entity: 'offering',
      before: { title: offering.title, enrolments: 2 },
    });
    expect(await deleteOffering(form({ offeringId: id }))).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('keeps an offering that has started or holds anything, and is for admins only', async () => {
    await asAdmin();
    const del = (offering: { _id: unknown }) => deleteOffering(form({ offeringId: String(offering._id) }));
    const active = await makeOffering({ status: 'active' });
    expect(await del(active)).toMatchObject({ ok: false, code: 'CLOSED' });

    const draft = await makeOffering({ status: 'draft' });
    await makeAssessment({ offeringId: draft._id, status: 'draft' });
    await RubricMark.create({ offeringId: draft._id, studentId: newId(), component: 'practice', updatedBy: newId() });
    expect(await del(draft)).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: 'It already has assessments and marks, so it is kept.',
    });

    const empty = await makeOffering({ status: 'draft' });
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await del(empty)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await Offering.countDocuments({ _id: { $in: [active._id, draft._id, empty._id] } })).toBe(3);
  });
});

describe('changeEnrollments', () => {
  const upload = (offeringId: string, csv: string) => {
    const fd = form({ offeringId });
    fd.set('file', new File([csv], 'people.csv', { type: 'text/csv' }));
    return fd;
  };

  async function teaching() {
    const faculty = await makeUser({ presets: ['teacher'] });
    const offering = await makeOffering({ facultyIds: [faculty._id] });
    const students = await Promise.all(
      [1, 2, 3].map((i) => makeUser({ presets: ['student'], rollNo: `E${next()}-${i}` })),
    );
    return { faculty, offering, id: String(offering._id), students };
  }

  it('adds, re-adds and drops students and audits the counts', async () => {
    const { faculty, offering, id, students } = await teaching();
    const [a, b, c] = students;
    await Enrollment.create({ offeringId: offering._id, studentId: b._id, status: 'dropped' });
    await Enrollment.create({ offeringId: offering._id, studentId: c._id, status: 'active' });
    await signInAs(faculty);
    // The column's name may be the people file's, and so may the way the numbers are written.
    const csv = `Roll number,Action\n${a.rollNo?.toLowerCase()},add\n${b.rollNo},add\n${c.rollNo},drop\n`;
    expect(await changeEnrollments(upload(id, csv))).toEqual({ ok: true, data: { added: 2, dropped: 1 } });
    const statuses = Object.fromEntries(
      (await Enrollment.find({ offeringId: offering._id })).map((e) => [String(e.studentId), e.status]),
    );
    expect(statuses).toEqual({ [String(a._id)]: 'active', [String(b._id)]: 'active', [String(c._id)]: 'dropped' });
    const audit = await AuditLog.find({ action: 'enrollment.changed', offeringId: offering._id });
    expect(audit.map((e) => e.after)).toEqual([{ added: 2, dropped: 1, source: 'csv' }]);
  });

  it('goes by the roll number alone, and first by one that is just as it is written', async () => {
    const { faculty, offering, id, students } = await teaching();
    const [numbered, small, big] = students;
    const other = await makeUser({ presets: ['student'], rollNo: `E${next()}-9` });
    await Membership.updateOne({ userId: other._id }, { loginId: numbered.rollNo });
    await Membership.updateOne({ userId: small._id }, { rollNo: big.rollNo?.toLowerCase() });
    await signInAs(faculty);
    const add = (rollNo?: string | null) => changeEnrollments(upload(id, `rollno,action\n${rollNo},add\n`));
    expect(await add(numbered.rollNo)).toMatchObject({ ok: true, data: { added: 1 } });
    expect(await add(big.rollNo?.toLowerCase())).toMatchObject({ ok: true, data: { added: 1 } });
    expect((await Enrollment.distinct('studentId', { offeringId: offering._id })).map(String).sort()).toEqual(
      [numbered, small].map(idOf).sort(),
    );
  });

  it('treats adding an enrolled student as no change and writes no audit entry', async () => {
    const { faculty, offering, id, students } = await teaching();
    await Enrollment.create({ offeringId: offering._id, studentId: students[0]._id, status: 'active' });
    await signInAs(faculty);
    expect(await changeEnrollments(upload(id, `rollno,action\n${students[0].rollNo},add\n`))).toEqual({
      ok: true,
      data: { added: 0, dropped: 0 },
    });
    expect(await AuditLog.countDocuments({ offeringId: offering._id })).toBe(0);
  });

  it('writes nothing when any row is wrong and lists every wrong row', async () => {
    const { faculty, offering, id, students } = await teaching();
    await signInAs(faculty);
    const csv = `rollno,action\n${students[0].rollNo},add\nNOPE-1,add\n${students[1].rollNo},drop\n${students[2].rollNo},remove\n`;
    const result = await changeEnrollments(upload(id, csv));
    expect(result).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { file: ['Row 5: Action must be add or drop.'] },
    });
    const second = await changeEnrollments(
      upload(id, `rollno,action\n${students[0].rollNo},add\nNOPE-1,add\n${students[1].rollNo},drop\n`),
    );
    expect(second).toMatchObject({
      ok: false,
      fieldErrors: {
        file: ['Row 3: No student has roll number NOPE-1.', `Row 4: ${students[1].rollNo} is not in this course.`],
      },
    });
    expect(await Enrollment.countDocuments({ offeringId: offering._id })).toBe(0);
  });

  it('rejects a file with the wrong columns or no rows', async () => {
    const { faculty, id } = await teaching();
    await signInAs(faculty);
    expect(await changeEnrollments(upload(id, 'roll,what\nx,y\n'))).toMatchObject({
      ok: false,
      fieldErrors: { file: ['Missing column "Roll number".', 'Missing column "action".'] },
    });
    expect(await changeEnrollments(upload(id, 'rollno,action\n'))).toMatchObject({
      ok: false,
      fieldErrors: { file: ['The file has no data rows.'] },
    });
    expect(await changeEnrollments(upload(id, ''))).toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('is limited to the offering faculty and admins, and stops once marks are locked', async () => {
    const { faculty, offering, id, students } = await teaching();
    const csv = `rollno,action\n${students[0].rollNo},add\n`;

    // M19: a student and one who only oversees the class are members the class itself refuses, as not found.
    for (const who of [students[0], await makeUser({ presets: ['teacher'] }), await makeUser({ presets: ['dean'] })]) {
      await signInAs(who);
      await expect(changeEnrollments(upload(id, csv))).rejects.toThrow(NOT_FOUND);
    }
    expect(await Enrollment.countDocuments({ offeringId: offering._id })).toBe(0);

    await asAdmin();
    expect(await changeEnrollments(upload(id, csv))).toMatchObject({ ok: true, data: { added: 1 } });

    await Offering.updateOne({ _id: offering._id }, { $set: { lockedAt: new Date() } });
    await signInAs(faculty);
    expect(await changeEnrollments(upload(id, `rollno,action\n${students[1].rollNo},add\n`))).toMatchObject({
      ok: false,
      code: 'LOCKED',
    });
    expect(await Enrollment.countDocuments({ offeringId: offering._id })).toBe(1);
  });

  it(`holds at most ${MAX_ENROLLMENTS} students, dropped ones included (A-83)`, async () => {
    const { faculty, offering, id, students } = await teaching();
    await Enrollment.insertMany(
      Array.from({ length: MAX_ENROLLMENTS - 1 }, () => ({
        offeringId: offering._id,
        studentId: newId(),
        status: 'dropped',
      })),
    );
    await signInAs(faculty);
    const csv = `rollno,action\n${students[0].rollNo},add\n${students[1].rollNo},add\n`;
    expect(await changeEnrollments(upload(id, csv))).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await addStudents({ offeringId: id, people: students[0].rollNo ?? '' })).toMatchObject({ ok: true });
    expect(await addStudents({ offeringId: id, people: students[1].rollNo ?? '' })).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    });
  });
});

describe('the roster (M03b T7)', () => {
  async function roster() {
    const faculty = await makeUser({ presets: ['teacher'] });
    const offering = await makeOffering({ facultyIds: [faculty._id] });
    const n = next();
    const [c, a, b] = await Promise.all(
      ['C', 'A', 'B'].map((x) =>
        makeUser({
          presets: ['student'],
          rollNo: `RS${n}${x}`,
          name: `Student ${x}${n}`,
          email: `s${x.toLowerCase()}${n}@uni.test`,
        }),
      ),
    );
    return { faculty, offering, id: String(offering._id), a, b, c };
  }

  it('adds students by roll number or email, leaves one already in, refuses an unknown one, and audits each', async () => {
    const { faculty, offering, id, a, b } = await roster();
    await signInAs(faculty);
    const add = (people: string) => addStudents({ offeringId: id, people });
    expect(await add((a.rollNo ?? '').toLowerCase())).toMatchObject({ ok: true, data: { added: 1 } });
    expect(await add(b.email.toUpperCase())).toMatchObject({ ok: true, data: { added: 1 } });
    expect(await add(a.email)).toMatchObject({ ok: true, data: { added: 0, already: 1 } });
    expect(await add('NOBODY-1')).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { people: ['No student here has the ID NOBODY-1.'] },
    });
    expect(await add(faculty.email)).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(
      (await AuditLog.find({ action: 'enrollment.changed', offeringId: offering._id }).sort({ _id: 1 }).lean()).map(
        (e) => e.after,
      ),
    ).toEqual([
      { added: 1, again: 0, already: 0, source: 'list' },
      { added: 1, again: 0, already: 0, source: 'list' },
    ]);
  });

  it('drops a student and adds them again from the roster, never once marks are locked', async () => {
    const { faculty, offering, id, a } = await roster();
    const enrolment = await Enrollment.create({ offeringId: offering._id, studentId: a._id, status: 'active' });
    const set = (status: 'active' | 'dropped') =>
      setEnrollmentStatus({ offeringId: id, enrollmentId: String(enrolment._id), status });
    await signInAs(await makeUser({ presets: ['student'] }));
    await expect(set('dropped')).rejects.toThrow(NOT_FOUND);
    await signInAs(faculty);
    expect(await set('dropped')).toMatchObject({ ok: true });
    expect((await Enrollment.findById(enrolment._id).lean())?.status).toBe('dropped');
    expect(await set('active')).toMatchObject({ ok: true });
    expect((await Enrollment.findById(enrolment._id).lean())?.status).toBe('active');
    expect(
      (await AuditLog.find({ action: 'enrollment.changed', offeringId: offering._id }).sort({ _id: 1 }).lean()).map(
        (e) => e.after,
      ),
    ).toEqual([
      { added: 0, dropped: 1, source: 'roster', rollNo: a.rollNo },
      { added: 1, dropped: 0, source: 'roster', rollNo: a.rollNo },
    ]);
    await Offering.updateOne({ _id: offering._id }, { $set: { lockedAt: new Date() } });
    expect(await set('dropped')).toMatchObject({ ok: false, code: 'LOCKED' });
    expect(await addStudents({ offeringId: id, people: a.email })).toMatchObject({ ok: false, code: 'LOCKED' });
  });

  it('lists by roll number, searches and filters, and counts the class with those under the minimum', async () => {
    const { faculty, offering, id, a, b, c } = await roster();
    for (const [student, status] of [
      [c, 'active'],
      [a, 'active'],
      [b, 'dropped'],
    ] as const) {
      await Enrollment.create({ offeringId: offering._id, studentId: student._id, status });
    }
    // a attended 3 of 4 classes (75 %, enough); c 1 of 4 (short).
    const mark = (studentId: unknown, present: number, absent: number) =>
      Attendance.insertMany(
        [...Array(present).fill('present'), ...Array(absent).fill('absent')].map((status) => ({
          sessionId: newId(),
          offeringId: offering._id,
          studentId,
          status,
          source: 'manual',
        })),
      );
    await mark(a._id, 3, 1);
    await mark(c._id, 1, 3);
    await signInAs(faculty);
    // Nobody is short until the university sets a minimum (UNI-05).
    expect(await listRoster(id, 1)).toMatchObject({ counts: { short: null }, minPct: null });
    await Setting.create({ key: 'attendanceRule', value: { minPct: 75 }, updatedBy: newId() });
    const all = await listRoster(id, 1);
    expect(all.rows.map((r) => [r.rollNo, r.status])).toEqual([
      [a.rollNo, 'active'],
      [b.rollNo, 'dropped'],
      [c.rollNo, 'active'],
    ]);
    expect(all).toMatchObject({ total: 3, counts: { active: 2, finished: 0, dropped: 1, short: 1 }, minPct: 75 });
    expect(all.rows[0].live).toEqual({ attended: 3, held: 4, pct: 75 });
    expect((await listRoster(id, 1, { status: 'dropped' })).rows.map((r) => r.rollNo)).toEqual([b.rollNo]);
    expect((await listRoster(id, 1, { q: (c.rollNo ?? '').toLowerCase() })).rows.map((r) => r.rollNo)).toEqual([
      c.rollNo,
    ]);
    expect((await listRoster(id, 1, { q: 'student b' })).rows.map((r) => r.rollNo)).toEqual([b.rollNo]);
    expect((await listRoster(id, 1, { q: a.email.slice(0, 4) })).total).toBe(1);
    // A search is text, never a pattern.
    expect((await listRoster(id, 1, { q: '.*' })).total).toBe(0);
  });
});

// The titles on a page of a term's classes for what the page asks for, and how many there are in all.
const listed = async (termId: Types.ObjectId, filters: OfferingFilter = {}, page = 1) => {
  const { rows, total } = await listOfferings(String(termId), page, filters);
  return { titles: rows.map((row) => row.title), total };
};
const only = (...titles: string[]) => ({ titles, total: titles.length });

describe('listOfferings', () => {
  it('shows each class of the term with its batch, section, course, teachers, active students and state', async () => {
    await asAdmin();
    const [s, whole] = [await setup(), await setup()];
    await Promise.all([s.student('A'), s.student('A')]);
    const termId = String(s.term._id);
    expect(await createOfferings(s.fields())).toMatchObject({ ok: true });
    const chosen = whole.fields({ termId, 'sections[]': ['*'], elective: 'true' });
    expect(await createOfferings(chosen)).toMatchObject({ ok: true });
    const offering = await Offering.findOne({ courseId: s.course._id });
    await Enrollment.updateOne({ offeringId: offering?._id }, { $set: { status: 'dropped' } });

    expect(await listOfferings(termId, 1, {})).toEqual({
      total: 2,
      rows: [
        {
          id: String(offering?._id),
          title: offering?.title,
          course: { code: s.course.code, title: s.course.title },
          batch: s.intake.name,
          section: 'A',
          elective: false,
          status: 'draft',
          state: 'draft',
          faculty: [{ id: String(s.faculty._id), name: s.faculty.name, email: s.faculty.email }],
          students: 1,
        },
        expect.objectContaining({ batch: whole.intake.name, section: null, elective: true, students: 0 }),
      ],
    });
  });

  it('lists ten a page in the order of their titles, all of them and those of one state', async () => {
    await asAdmin();
    const termId = newId();
    const titles = Array.from({ length: 12 }, (_, i) => `Class ${String.fromCharCode(65 + i)}`);
    const made = [...titles.slice(6), ...titles.slice(0, 6)];
    await Promise.all(made.map((title) => makeOffering({ termId, title })));
    await makeOffering({ title: 'Class of another term' });
    for (const filters of [{}, { state: 'no_students' as const }]) {
      expect(await listed(termId, filters)).toEqual({ titles: titles.slice(0, 10), total: 12 });
      expect(await listed(termId, filters, 2)).toEqual({ titles: titles.slice(10), total: 12 });
    }
  });

  it('says the first thing a class still needs, and of a closed one that it is closed, whatever it lacks', async () => {
    await asAdmin();
    const [termId, student] = [newId(), await makeUser()];
    const classes: [ClassState, (typeof OFFERING_STATUSES)[number], string[]][] = [
      ['closed', 'completed', []],
      ['closed', 'completed', ['teacher', 'student', 'plan']],
      ['no_teacher', 'draft', []],
      ['no_teacher', 'active', ['student', 'plan']],
      ['draft', 'draft', ['teacher']],
      ['draft', 'draft', ['teacher', 'student', 'plan']],
      ['no_students', 'active', ['teacher']],
      ['no_students', 'active', ['teacher', 'dropped student', 'plan']],
      ['no_plan', 'active', ['teacher', 'student']],
      ['ready', 'active', ['teacher', 'student', 'plan']],
    ];
    for (const [i, [, status, has]] of classes.entries()) {
      const { _id } = await makeOffering({
        termId,
        title: `Class ${i}`,
        status,
        facultyIds: has.includes('teacher') ? [newId()] : [],
        plan: has.includes('plan') ? { version: 1, publishedAt: new Date() } : { version: 0 },
      });
      if (has.includes('student')) await enroll(_id, student._id);
      if (has.includes('dropped student')) await enroll(_id, student._id, 'dropped');
    }
    const { rows } = await listOfferings(String(termId), 1, {});
    expect(rows.map((row) => row.state)).toEqual(classes.map(([state]) => state));
  });

  it('finds them by department, batch and state, alone and together', async () => {
    await asAdmin();
    const [termId, science, arts, first, second] = Array.from({ length: 5 }, newId);
    const waiting = { termId, facultyIds: [] };
    await Promise.all([
      makeOffering({ ...waiting, title: 'A', departmentId: science, intakeId: first }),
      makeOffering({ termId, title: 'B', departmentId: science, intakeId: first, status: 'draft' }),
      makeOffering({ ...waiting, title: 'C', departmentId: science, intakeId: second }),
      makeOffering({ ...waiting, title: 'D', departmentId: arts }),
      makeOffering({ facultyIds: [], title: 'Another term', departmentId: science, intakeId: first }),
    ]);
    const [departmentId, intakeId, state] = [String(science), String(first), 'no_teacher' as const];
    const nothing = { q: undefined, departmentId: undefined, intakeId: undefined, state: undefined };
    expect(await listed(termId, nothing)).toEqual(only('A', 'B', 'C', 'D'));
    expect(await listed(termId, { departmentId })).toEqual(only('A', 'B', 'C'));
    expect(await listed(termId, { intakeId })).toEqual(only('A', 'B'));
    expect(await listed(termId, { state })).toEqual(only('A', 'C', 'D'));
    expect(await listed(termId, { departmentId, state })).toEqual(only('A', 'C'));
    expect(await listed(termId, { departmentId, intakeId, state })).toEqual(only('A'));
    expect(await listed(termId, { departmentId: String(arts), intakeId })).toEqual(only());
  });

  it('finds them by a word of their title, the closest first, alone and with the other filters', async () => {
    await asAdmin();
    const [termId, departmentId, intakeId] = Array.from({ length: 3 }, newId);
    const water = 'ZZQB1001 · Hydroponic Gardening · T · A';
    const desert = 'ZZQB1002 · Desert Gardening · T · A';
    const roof = 'ZZQB1003 · Rooftop Gardening · T · A';
    await makeOffering({ termId, title: water, departmentId, intakeId, facultyIds: [] });
    await makeOffering({ termId, title: desert, status: 'draft' });
    await makeOffering({ termId, title: roof });
    await makeOffering({ title: 'ZZQB1001 · Hydroponic Gardening · U · A' });
    // Another workspace's class of that name, though it named our term.
    await withWorkspace(String(newId()), () => makeOffering({ termId, title: water }));
    expect(await listed(termId, { q: 'hydroponic' })).toEqual(only(water));
    expect(await listed(termId, { q: 'ZZQB1002' })).toEqual(only(desert));
    const closest = await listed(termId, { q: 'desert gardening' });
    expect([closest.titles[0], closest.total]).toEqual([desert, 3]);
    for (const place of [{ departmentId: String(departmentId) }, { intakeId: String(intakeId) }]) {
      expect(await listed(termId, { q: 'gardening', ...place })).toEqual(only(water));
    }
    expect(await listed(termId, { q: 'gardening', state: 'draft' })).toEqual(only(desert));
    expect(await listed(termId, { q: 'gardening', state: 'closed' })).toEqual(only());
    await signInAs(await makeUser({ presets: ['hod'], departmentId }));
    expect(await listed(termId, { q: 'gardening' })).toEqual(only(water));
  });

  it('is read from indexes that begin with the workspace, a page of a term without sorting it', async () => {
    await asAdmin();
    const termId = newId();
    await Promise.all(Array.from({ length: 12 }, () => makeOffering({ termId, title: 'Bonsai' })));
    const read = vi.spyOn(Offering, 'aggregate');
    const planOf = async (filters: OfferingFilter) => {
      read.mockClear();
      await listOfferings(String(termId), 1, filters);
      const [stages] = read.mock.calls[0];
      const [chosen] = JSON.stringify(await Offering.aggregate(stages).explain('executionStats')).split(
        '"rejectedPlans"',
      );
      return chosen;
    };
    const page = await planOf({});
    expect(page).toContain('"indexName":"workspaceId_1_termId_1_title_1__id_1"');
    expect(page).not.toContain('"stage":"SORT"');
    expect(await planOf({ q: 'bonsai' })).toContain('"indexName":"workspaceId_1_title_text"');
    read.mockRestore();
  });
});

describe('getTermStanding', () => {
  it('counts a term’s classes: with a teacher, open, closed, not opened yet, and those ready to be', async () => {
    await asAdmin();
    const termId = newId();
    const make = (n: number, status: (typeof OFFERING_STATUSES)[number], facultyIds = [newId()]) =>
      Array.from({ length: n }, () => makeOffering({ termId, status, facultyIds }));
    await Promise.all([
      ...make(1, 'draft', []),
      ...make(2, 'draft'),
      ...make(1, 'active', []),
      ...make(4, 'active'),
      ...make(1, 'completed', []),
      makeOffering({ status: 'active' }),
    ]);
    expect(await getTermStanding(String(termId))).toEqual({
      classes: 9,
      staffed: 6,
      open: 5,
      closed: 1,
      drafts: 3,
      toOpen: 2,
      whole: true,
      batches: [],
      departments: [],
    });
  });

  it('names the batches and departments the term has classes of, once each and in order', async () => {
    await asAdmin();
    const [one, two, other] = [await setup(), await setup(), await setup()];
    // It is over, and may still be looked at.
    await Intake.updateOne({ _id: one.intake._id }, { $set: { name: 'ZZ 2021–25', status: 'graduated' } });
    await Department.updateOne({ _id: one.department._id }, { $set: { code: 'ZZ' } });
    const termId = newId();
    for (const [place, term] of [
      [one, termId],
      [two, termId],
      [two, termId],
      [other, newId()],
    ] as const) {
      await makeOffering({ termId: term, departmentId: place.department._id, intakeId: place.intake._id });
    }
    expect(await getTermStanding(String(termId))).toMatchObject({
      classes: 3,
      batches: [
        { id: idOf(two.intake), label: two.intake.name },
        { id: idOf(one.intake), label: 'ZZ 2021–25' },
      ],
      departments: [
        { id: idOf(two.department), label: `${two.department.code} · ${two.department.name}` },
        { id: idOf(one.department), label: `ZZ · ${one.department.name}` },
      ],
    });
  });
});

describe('what a class is made from', () => {
  it('is a course of the programme that is still taught, by code, chosen by its students or not', async () => {
    await asAdmin();
    const program = await makeProgram({
      baskets: [
        { name: 'Electives', scope: 'choice' },
        { name: 'Foundation', scope: 'core' },
      ],
    });
    const list = async (code: string, basket: string | null, over: Parameters<typeof makeCourse>[0] = {}) => {
      const course = await makeCourse({ code, credits: { theory: 3, practice: 0, project: 0 }, ...over });
      await CurriculumEntry.create({ programId: program._id, courseId: course._id, courseCode: code, basket });
      return course;
    };
    const project = await list('ZZC3', null, { credits: { theory: 2, practice: 0, project: 1 } });
    const elective = await list('ZZC1', 'Electives');
    const foundation = await list('ZZC2', 'Foundation');
    await list('ZZC4', null, { status: 'archived' });
    const offered = [
      { id: idOf(elective), label: `ZZC1 · ${elective.title} · 3-0-0`, elective: true, project: false },
      { id: idOf(foundation), label: `ZZC2 · ${foundation.title} · 3-0-0`, elective: false, project: false },
      { id: idOf(project), label: `ZZC3 · ${project.title} · 2-0-1`, elective: false, project: true },
    ];
    expect(await listCurriculumForSelect(idOf(program))).toEqual(offered);
    // To a head of department, the courses of their own programmes alone.
    await signInAs(await makeUser({ presets: ['hod'], departmentId: program.departmentId }));
    expect(await listCurriculumForSelect(idOf(program))).toEqual(offered);
    expect(await listCurriculumForSelect(idOf(await makeProgram()))).toEqual([]);
  });

  it('is for a batch that studies now, the latest to start first', async () => {
    const departmentId = newId();
    const [first, second] = [await makeProgram({ departmentId }), await makeProgram({ departmentId })];
    await Intake.create([
      { programId: first._id, name: 'M 2024', startYear: 2024 },
      { programId: first._id, name: 'M 2026', startYear: 2026 },
      { programId: first._id, name: 'M 2025', startYear: 2025, status: 'graduated' },
      { programId: second._id, name: 'A 2026', startYear: 2026 },
      { programId: second._id, name: 'Z 2025', startYear: 2025 },
    ]);
    await signInAs(await makeUser({ presets: ['hod'], departmentId }));
    expect((await listIntakesForSelect()).map((batch) => batch.label)).toEqual([
      'A 2026',
      'M 2026',
      'Z 2025',
      'M 2024',
    ]);
  });
});

describe('listClassTerms', () => {
  const dayFromNow = (days: number) => istDateToDate(istDayKey(new Date(Date.now() + days * 86_400_000)));
  const term = (code: string, name: string, first: number, last: number) =>
    Term.create({ code, name, academicYear: '2026-27', startsOn: dayFromNow(first), endsOn: dayFromNow(last) });

  // A university with these terms alone.
  beforeEach(async () => {
    await Term.deleteMany({});
    await asAdmin();
  });

  it('offers them by name, the newest first, with the code beside two of one name', async () => {
    const before = await term('ODD-25', 'Odd semester', -400, -250);
    const summer = await term('SUMMER', 'Summer term', -90, -60);
    const now = await term('ODD-26', 'Odd semester', -30, 100);
    expect((await listClassTerms()).options).toEqual([
      { id: String(now._id), label: 'ODD-26 · Odd semester' },
      { id: String(summer._id), label: 'Summer term' },
      { id: String(before._id), label: 'ODD-25 · Odd semester' },
    ]);
  });

  it('shows the one asked for, else the one running, between two the one to come, and none where there is none', async () => {
    const shown = async (asked?: string) => (await listClassTerms(asked)).term?.label;
    expect(await listClassTerms()).toEqual({ options: [], term: null });
    const last = await term('T1', 'The last', -200, -20);
    expect(await shown()).toBe('The last');
    await term('T3', 'The one after', 100, 200);
    const next = await term('T2', 'The next', 10, 90);
    expect((await listClassTerms()).term).toEqual({
      id: String(next._id),
      label: 'The next',
      startsOn: istDayKey(next.startsOn),
      endsOn: istDayKey(next.endsOn),
    });
    await term('T4', 'Running', -5, 5);
    expect(await shown()).toBe('Running');
    expect(await shown(String(last._id))).toBe('The last');
    expect(await shown(String(newId()))).toBe('Running');
  });
});

describe('getOfferingFacts', () => {
  it('tells of one class what its panel shows', async () => {
    await asAdmin();
    const s = await setup();
    const { _id, title } = await makeOffering({
      termId: s.term._id,
      courseId: s.course._id,
      intakeId: s.intake._id,
      section: 'B',
      facultyIds: [s.faculty._id],
      credits: { theory: 3, practice: 0, project: 1 },
      elective: true,
      plan: { version: 1, publishedAt: new Date() },
    });
    await enroll(_id, newId());
    expect(await getOfferingFacts(String(_id))).toEqual({
      id: String(_id),
      title,
      course: { code: s.course.code, title: s.course.title },
      batch: s.intake.name,
      section: 'B',
      status: 'active',
      state: 'ready',
      faculty: [{ id: String(s.faculty._id), name: s.faculty.name, email: s.faculty.email }],
      students: 1,
      term: s.term.name,
      credits: '3-0-1',
      elective: true,
      planPublished: true,
      runs: true,
      refreshable: true,
    });
  });

  it('offers today’s marking policy for a class with credits that is not locked, to whoever keeps the policy', async () => {
    const departmentId = newId();
    const plain = await makeOffering({ departmentId });
    const locked = await makeOffering({ departmentId, lockedAt: new Date() });
    const skill = await makeOffering({ departmentId, category: 'skill' });
    const facts = async ({ _id }: { _id: Types.ObjectId }) => getOfferingFacts(String(_id));
    await asAdmin();
    expect(await facts(plain)).toMatchObject({ refreshable: true });
    expect(await facts(locked)).toMatchObject({ refreshable: false });
    expect(await facts(skill)).toMatchObject({ refreshable: false });
    expect(await refreshEvaluation(form({ offeringId: String(skill._id) }))).toMatchObject({
      ok: false,
      message: 'A course without credits has no marking policy.',
    });
    // A head of department runs it and does not keep the policy; a dean only looks at it.
    await signInAs(await makeUser({ presets: ['hod'], departmentId }));
    expect(await facts(plain)).toMatchObject({ runs: true, refreshable: false });
    await signInAs(await makeUser({ presets: ['dean'] }));
    expect(await facts(plain)).toMatchObject({ runs: false, refreshable: false });
  });

  it('is given today’s marking policy by whoever keeps the policy of its department, and no other class is', async () => {
    const departmentId = newId();
    const role = await Role.create({
      name: 'Keeps the policy',
      description: 'x',
      permissions: ['evaluation.manage'],
      createdBy: newId(),
    });
    const keeper = await makeUser({ presets: ['hod'], departmentId });
    await Membership.updateOne({ userId: keeper._id }, { $push: { roleIds: role._id } });
    const now = SETTINGS.evaluation.schema.parse({});
    const evaluation = { ...now, theoryMidTerm1: 10, theoryEndSem: 65 };
    const [theirs, other] = [await makeOffering({ departmentId, evaluation }), await makeOffering({ evaluation })];
    await signInAs(keeper);
    expect(await getOfferingFacts(idOf(theirs))).toMatchObject({ refreshable: true });
    expect(await refreshEvaluation(form({ offeringId: idOf(theirs) }))).toEqual(
      said('This class has today’s marking policy now.'),
    );
    expect(await refreshEvaluation(form({ offeringId: idOf(other) }))).toEqual({
      ok: false,
      code: 'NOT_FOUND',
      message: 'Class not found.',
    });
    const policyOf = async ({ _id }: { _id: Types.ObjectId }) => (await Offering.findById(_id).lean())?.evaluation;
    expect(await Promise.all([theirs, other].map(policyOf))).toEqual([now, evaluation]);
    const entries = await AuditLog.find({ action: 'offering.evaluation_refreshed', actorId: keeper._id }).lean();
    expect(entries).toMatchObject([{ entityId: theirs._id, before: evaluation, after: now }]);
  });

  it('has nothing of another workspace’s class, nor of one that is not here', async () => {
    const theirs = await withWorkspace(String(newId()), () => makeOffering());
    await asAdmin();
    for (const id of [String(theirs._id), String(newId()), 'not-an-id']) expect(await getOfferingFacts(id)).toBeNull();
  });
});

// M14 (ROL-02): a head of department sets up their own department's offerings.
describe('heads of department on Offerings (M14)', () => {
  const hodOf = (department: { _id: Types.ObjectId }) =>
    makeUser({ presets: ['teacher', 'hod'], departmentId: department._id });

  it('creates offerings for their own department and is refused another department', async () => {
    const own = await setup();
    await signInAs(await hodOf(own.department));
    expect(await createOfferings(own.fields())).toEqual({
      ok: true,
      data: { created: 1, message: '1 class made.' },
    });
    const other = await setup();
    expect(await createOfferings(other.fields())).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await Offering.exists({ courseId: other.course._id })).toBeNull();
  });

  it('changes the teachers of their department’s offerings, audited, and not another department’s', async () => {
    const own = await setup();
    const hod = await hodOf(own.department);
    const offering = await makeOffering({ departmentId: own.department._id, facultyIds: [hod._id] });
    await signInAs(hod);
    const result = await updateOfferingFaculty(
      form({ offeringId: String(offering._id), 'faculty[]': [String(own.faculty._id)] }),
    );
    expect(result).toEqual({ ok: true });
    expect((await Offering.findById(offering._id, { facultyIds: 1 }).lean())?.facultyIds).toEqual([own.faculty._id]);
    expect(
      await AuditLog.exists({ action: 'offering.faculty_changed', entityId: String(offering._id), actorId: hod._id }),
    ).not.toBeNull();

    const foreign = await makeOffering({ facultyIds: [own.faculty._id] });
    expect(
      await updateOfferingFaculty(form({ offeringId: String(foreign._id), 'faculty[]': [String(hod._id)] })),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await setOfferingStatus(form({ offeringId: String(foreign._id), status: 'active' }))).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(await deleteOffering(form({ offeringId: String(foreign._id) }))).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
  });

  type Place = Awaited<ReturnType<typeof setup>>;
  // Someone who oversees the school that these departments make up.
  const deanOf = async (...places: Place[]) => {
    const schoolId = newId();
    const ids = places.map(({ department }) => department._id);
    await Department.updateMany({ _id: { $in: ids } }, { $set: { schoolId } });
    return makeUser({ presets: ['dean'], schoolId });
  };
  // One term with a class for the batch of each: A, B and C.
  const classesOf = async (...places: Place[]) => {
    const termId = newId();
    const titles = ['A', 'B', 'C'];
    const made = await Promise.all(
      places.map(({ department, intake }, i) =>
        makeOffering({ termId, departmentId: department._id, intakeId: intake._id, title: titles[i] }),
      ),
    );
    return { termId, ids: made.map(({ _id }) => String(_id)) };
  };

  it('shows them only their department’s part of a term, whatever the address asks for', async () => {
    const [own, other] = [await setup(), await setup()];
    const { termId, ids } = await classesOf(own, other);
    await signInAs(await hodOf(own.department));
    expect(await listed(termId)).toEqual(only('A'));
    const [departmentId, intakeId] = [String(other.department._id), String(other.intake._id)];
    for (const asked of [{ departmentId }, { intakeId }, { departmentId, state: 'no_students' as const }]) {
      expect(await listed(termId, asked)).toEqual(only());
    }
    expect(await getTermStanding(String(termId))).toMatchObject({
      classes: 1,
      open: 1,
      whole: true,
      batches: [{ id: idOf(own.intake) }],
      departments: [{ id: idOf(own.department) }],
    });
    expect(await Promise.all(ids.map(getOfferingFacts))).toMatchObject([{ title: 'A' }, null]);
    expect(await listIntakesForSelect()).toMatchObject([
      {
        id: String(own.intake._id),
        label: own.intake.name,
        department: { id: String(own.department._id), label: `${own.department.code} · ${own.department.name}` },
      },
    ]);
  });

  it('shows a dean only their school’s part of it, whatever the address asks for', async () => {
    const [one, two, outside] = [await setup(), await setup(), await setup()];
    const { termId, ids } = await classesOf(one, two, outside);
    await signInAs(await deanOf(one, two));
    expect(await listed(termId)).toEqual(only('A', 'B'));
    const [departmentId, intakeId] = [String(outside.department._id), String(outside.intake._id)];
    for (const asked of [{ departmentId }, { intakeId }, { departmentId, state: 'no_students' as const }]) {
      expect(await listed(termId, asked)).toEqual(only());
    }
    const standing = await getTermStanding(String(termId));
    expect(standing).toMatchObject({ classes: 2, open: 2, whole: true });
    expect(standing.departments.map(({ id }) => id).sort()).toEqual([one, two].map((s) => idOf(s.department)).sort());
    expect(await Promise.all(ids.map(getOfferingFacts))).toMatchObject([{ title: 'A' }, { title: 'B' }, null]);
    expect((await listIntakesForSelect()).map((batch) => batch.id).sort()).toEqual(
      [one, two].map(({ intake }) => String(intake._id)).sort(),
    );
  });

  it('shows whoever runs single classes those alone, and does not call the term’s theirs', async () => {
    const [own, other] = [await setup(), await setup()];
    const { termId, ids } = await classesOf(own, own, other);
    const role = await Role.create({
      name: 'Runs some classes',
      description: 'x',
      permissions: ['courses.manage'],
      createdBy: newId(),
    });
    const keeper = await makeUser();
    const limited = { roleIds: [role._id], 'scope.batchIds': [ids[0]] };
    await Membership.updateOne({ userId: keeper._id }, { $set: limited });
    await signInAs(keeper);
    expect(await listed(termId)).toEqual(only('A'));
    expect(await getTermStanding(String(termId))).toMatchObject({
      classes: 1,
      whole: false,
      batches: [{ id: idOf(own.intake) }],
      departments: [{ id: idOf(own.department) }],
    });
  });

  it('finds a dean the classes of one department of their school', async () => {
    const [one, two] = [await setup(), await setup()];
    const { termId } = await classesOf(one, two);
    await signInAs(await deanOf(one, two));
    expect(await listed(termId, { departmentId: String(two.department._id) })).toEqual(only('B'));
  });

  it('sends whoever neither runs classes nor oversees them Home', async () => {
    await signInAs(await makeUser({ presets: ['teacher'] }));
    const id = String(newId());
    const reads = [
      () => listClassTerms(),
      () => listIntakesForSelect(),
      () => listOfferings(id, 1, {}),
      () => getTermStanding(id),
      () => getOfferingFacts(id),
    ];
    for (const read of reads) await expect(read()).rejects.toMatchObject({ digest: expect.stringMatching(/;\/home;/) });
  });

  it('is refused for a dean, who oversees but does not set up offerings', async () => {
    const own = await setup();
    await signInAs(await makeUser({ presets: ['dean'], schoolId: newId() }));
    expect(await createOfferings(own.fields())).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });
});

// M14 (ROL-04): teaching assistants per offering.
describe('teaching assistants (M14)', () => {
  it('lets a teacher choose faculty assistants, audited, and refuses others', async () => {
    const s = await setup();
    const teacher = s.faculty;
    const offering = await makeOffering({ departmentId: s.department._id, facultyIds: [teacher._id] });
    const ta = await makeUser({ presets: ['teacher'] });
    await signInAs(teacher);
    const set = (ids: string[]) =>
      setOfferingAssistants(form({ offeringId: String(offering._id), 'assistants[]': ids }));
    expect(await set([String(ta._id)])).toEqual({ ok: true });
    expect((await Offering.findById(offering._id, { assistantIds: 1 }).lean())?.assistantIds).toEqual([ta._id]);
    expect(
      await AuditLog.exists({
        action: 'offering.assistants_changed',
        entityId: String(offering._id),
        actorId: teacher._id,
      }),
    ).not.toBeNull();
    // A student, a teacher of the class and more than ten are refused.
    const student = await makeUser({ presets: ['student'] });
    expect(await set([String(student._id)])).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await set([String(teacher._id)])).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await set(Array.from({ length: 11 }, () => String(newId())))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
    });
    // Clearing the list takes everyone off.
    expect(await set([])).toEqual({ ok: true });
    expect((await Offering.findById(offering._id, { assistantIds: 1 }).lean())?.assistantIds).toEqual([]);
  });

  it('lets the department’s head choose them, and refuses a teaching assistant or a stranger', async () => {
    const s = await setup();
    const ta = await makeUser({ presets: ['teacher'] });
    const offering = await makeOffering({ departmentId: s.department._id, assistantIds: [ta._id] });
    await signInAs(await makeUser({ presets: ['teacher', 'hod'], departmentId: s.department._id }));
    expect(await setOfferingAssistants(form({ offeringId: String(offering._id), 'assistants[]': [] }))).toEqual({
      ok: true,
    });
    await Offering.updateOne({ _id: offering._id }, { $set: { assistantIds: [ta._id] } });
    await signInAs(ta);
    await expect(setOfferingAssistants(form({ offeringId: String(offering._id), 'assistants[]': [] }))).rejects.toThrow(
      NOT_FOUND,
    );
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(setOfferingAssistants(form({ offeringId: String(offering._id), 'assistants[]': [] }))).rejects.toThrow(
      NOT_FOUND,
    );
  });

  it('lets an assistant add a module but not change enrolment or publish results', async () => {
    const s = await setup();
    const ta = await makeUser({ presets: ['teacher'] });
    const offering = await makeOffering({ departmentId: s.department._id, assistantIds: [ta._id] });
    await signInAs(ta);
    expect(await saveModule(form({ offeringId: String(offering._id), title: 'Week 1' }))).toMatchObject({ ok: true });
    await expect(
      addStudents(form({ offeringId: String(offering._id), people: 'someone@example.test' })),
    ).rejects.toThrow(NOT_FOUND);
    const assessment = await makeAssessment({ offeringId: offering._id });
    await expect(publishResults(form({ assessmentId: String(assessment._id) }))).rejects.toThrow(NOT_FOUND);
  });

  it('lists the class under the assistant’s courses as one they teach', async () => {
    const s = await setup();
    const ta = await makeUser({ presets: ['teacher'] });
    const offering = await makeOffering({ departmentId: s.department._id, assistantIds: [ta._id], status: 'active' });
    await signInAs(ta);
    const { rows } = await listMyOfferings(1, {});
    expect(rows.find((r) => r.id === String(offering._id))?.view.as).toBe('teacher');
  });
});
