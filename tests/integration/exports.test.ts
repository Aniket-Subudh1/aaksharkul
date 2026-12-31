import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import type { Types } from 'mongoose';
import Papa from 'papaparse';
import { readSheet } from 'read-excel-file/node';
import { requestExport } from '@/app/(app)/exports/actions';
import { GET as download } from '@/app/api/files/[...key]/route';
import { getProgramAttainment } from '@/lib/data/attainment-views';
import { listMyExports, offeredExports } from '@/lib/data/exports';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { Attainment } from '@/lib/models/attainment';
import { Attendance } from '@/lib/models/attendance';
import { AuditLog } from '@/lib/models/audit-log';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { ExportFile } from '@/lib/models/export-file';
import { GradeSheet } from '@/lib/models/grade-sheet';
import { Intake } from '@/lib/models/intake';
import { InternalMark } from '@/lib/models/internal-mark';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { School } from '@/lib/models/school';
import { Setting } from '@/lib/models/setting';
import { Term } from '@/lib/models/term';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue, redis } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import { EXPORT_KINDS, EXPORT_LIMITS, type ExportFormat, type ExportKind } from '@/lib/schemas/exports';
import { startComputeWorker } from '@/worker/jobs/compute';
import { makeExport } from '@/worker/jobs/exports';
import {
  enroll,
  form,
  makeCourse,
  makeOffering,
  makeProgram,
  makeUser,
  markedBy,
  newId,
  outcome,
  RULES,
  signInAs,
  TEST_WORKSPACE_ID,
} from '../factories';

// M24 (UNI-07): the files a university takes out, from the request to the download.

// The worker's files land here instead of storage.
const { objects, deleted, limits } = vi.hoisted(() => ({
  objects: new Map<string, Buffer>(),
  deleted: [] as string[],
  limits: { rows: 100_000 },
}));
vi.mock('@/lib/integrations/storage', () => ({
  uploadFromFile: async (key: string, path: string) => {
    const { readFile } = await import('node:fs/promises');
    objects.set(key, await readFile(path));
  },
  deleteObjects: async (keys: string[]) => {
    deleted.push(...keys);
  },
  presignDownload: async (key: string, name: string, shown: string) =>
    `https://storage.test/${shown}/${key}?name=${name}`,
}));
// A file of a hundred thousand rows takes a while to fill.
vi.mock('@/lib/schemas/exports', async (original) => {
  const real = await original<typeof import('@/lib/schemas/exports')>();
  return {
    ...real,
    EXPORT_LIMITS: {
      ...real.EXPORT_LIMITS,
      get rows() {
        return limits.rows;
      },
    },
  };
});

let worker: ReturnType<typeof startComputeWorker>;
let events: QueueEvents;
let n = 0;

beforeAll(async () => {
  await db();
  await Promise.all([ExportFile, Notification, AuditLog].map((model) => model.createIndexes()));
  worker = startComputeWorker(env().REDIS_URL);
  events = new QueueEvents('compute', { connection: new Redis(env().REDIS_URL, { maxRetriesPerRequest: null }) });
  await events.waitUntilReady();
});
afterAll(async () => {
  await Promise.all([worker.close(), events.close(), computeQueue().close(), mailQueue().close()]);
  await redis().quit();
});

// A programme's batch in one term, with a class of two students in section A: its marks, attendance, attainment and grade
// sheets as they were worked out. The other school has nothing to do with it.
async function world() {
  const i = ++n;
  const now = new Date();
  const [school, other] = await School.create([
    { code: `S${i}A`, name: 'Engineering' },
    { code: `S${i}B`, name: 'Law' },
  ]);
  const [department, elsewhere] = await Department.create([
    { code: `D${i}A`, name: 'Computing', schoolId: school._id },
    { code: `D${i}B`, name: 'Contracts', schoolId: other._id },
  ]);
  const [co1, co2] = [newId(), newId()];
  const [program, course, term] = await Promise.all([
    makeProgram({
      code: `BTCSE${i}`,
      departmentId: department._id,
      outcomes: [outcome('PO1', 'Knowledge', 'Apply mathematics.'), outcome('PO2', 'Analysis')],
    }),
    makeCourse({
      title: 'Data Structures',
      credits: { theory: 3, practice: 0, project: 0 },
      cos: [
        { _id: co1, code: 'CO1', statement: 'Use lists.' },
        { _id: co2, code: 'CO2', statement: 'Use trees.' },
      ],
      coMap: [
        { coId: co2, outcome: 'PO1', level: 2 },
        { coId: co1, outcome: 'PO1', level: 3 },
      ],
    }),
    Term.create({
      code: `T${i}-ODD`,
      name: 'Odd semester',
      academicYear: '2026-27',
      startsOn: new Date(Date.UTC(2026, 6, i)),
      endsOn: new Date(Date.UTC(2026, 11, 15)),
    }),
  ]);
  const programId = program._id;
  const intake = await Intake.create({ programId, name: `BTCSE${i} 2026–30`, startYear: 2026, sections: ['A'] });
  await CurriculumEntry.create({ programId, courseId: course._id, courseCode: course.code ?? '' });
  const teacher = await makeUser({ presets: ['teacher'] });
  const offering = await makeOffering({
    courseId: course._id,
    programId,
    termId: term._id,
    intakeId: intake._id,
    departmentId: department._id,
    section: 'A',
    credits: { theory: 3, practice: 0, project: 0 },
    policy: markedBy(RULES),
    facultyIds: [teacher._id],
  });
  // By number, 9 comes before 10.
  const students = await Promise.all(
    [`${i}CSE10`, `${i}CSE9`].map((rollNo, at) => makeUser({ rollNo, name: at === 0 ? '=1+1' : 'Asha Rao' })),
  );
  const [ten, nine] = students;
  await Promise.all(students.map((student) => enroll(offering._id, student._id)));
  await Membership.updateOne({ userId: nine._id }, { $set: { apaarId: String(123456780000 + i) } });
  // One who left is in no file.
  const gone = await makeUser({ rollNo: `${i}CSE1`, name: 'Who Left' });
  await enroll(offering._id, gone._id, 'dropped');
  const of = { offeringId: offering._id };
  const part = (key: string, marks: number | null, max: number) => ({ component: 'theory', key, marks, max, count: 1 });
  await InternalMark.create({
    ...of,
    studentId: nine._id,
    parts: [part('midTerm1', 12.345, 15), part('midTerm2', 10, 15), part('assignment', 4, 5), part('attendance', 3, 5)],
    components: { theory: 29.345 },
    internalPct: 73.3625,
    complete: true,
    trend: 'steady',
    computedAt: now,
  });
  await Attendance.insertMany(
    (['present', 'present', 'absent'] as const).map((status) => ({
      ...of,
      sessionId: newId(),
      studentId: nine._id,
      status,
    })),
  );
  await Attainment.create({
    ...of,
    courseId: course._id,
    programId,
    intakeId: intake._id,
    termId: term._id,
    config: {
      ...{ targetPct: 60, level3Pct: 70, level2Pct: 60, level1Pct: 50 },
      ...{ internalPct: 50, defaultTargetLevel: 2, directPct: 80 },
    },
    cos: [
      {
        ...{ coId: co1, code: 'CO1', statement: 'Use lists.' },
        ...{ cie: { assessed: 3, attained: 2, pct: 66.67, level: 2 }, value: 2.5, met: true, indirect: 2.2 },
      },
      { coId: co2, code: 'CO2', statement: 'Use trees.' },
    ],
    see: { considered: 3, attained: 3, pct: 100, level: 3, withoutMarks: 0 },
    cells: [{ coId: co1, outcome: 'PO1', level: 3 }],
    outcomes: [{ code: 'PO1', value: 2.5, indirect: 2.2 }],
    survey: { responses: 5, enrolled: 6, closedAt: now },
    computedAt: now,
  });
  const row = (over: object) => ({
    offeringId: offering._id,
    courseCode: course.code,
    courseTitle: 'Data Structures',
    credits: { theory: 3, practice: 0, project: 0 },
    components: [],
    pct: 72.345,
    grade: 'A',
    gradePoint: 8,
    ...over,
  });
  const sheet = { termId: term._id, programId, intakeId: intake._id, credits: 3, computedAt: now };
  await GradeSheet.create([
    {
      ...sheet,
      studentId: nine._id,
      rows: [row({})],
      sgpa: 8,
      status: 'published',
      publishedAt: new Date('2026-12-20T20:00:00Z'),
    },
    { ...sheet, studentId: ten._id, rows: [row({ grade: 'B' })], sgpa: 7, status: 'draft' },
  ]);
  const [admin, dean, head, otherDean, otherHead] = await Promise.all([
    makeUser({ presets: ['admin'] }),
    makeUser({ presets: ['dean'], schoolId: school._id }),
    makeUser({ presets: ['hod'], departmentId: department._id }),
    makeUser({ presets: ['dean'], schoolId: other._id }),
    makeUser({ presets: ['hod'], departmentId: elsewhere._id }),
  ]);
  const programme = { programId: String(programId) };
  const batch = { intakeId: String(intake._id), termId: String(term._id) };
  const one = { offeringId: String(offering._id) };
  const asks = { programme, batch, one };
  return { program, course, term, intake, offering, teacher, students, asks, admin, dean, head, otherDean, otherHead };
}
type World = Awaited<ReturnType<typeof world>>;
type Someone = World['admin'];

const ask = async (who: Someone, kind: ExportKind, params: Record<string, string>, format: ExportFormat = 'csv') => {
  await signInAs(who);
  return requestExport(form({ kind, format, ...params }));
};
const fileOf = async (exportId: string) => {
  const file = await ExportFile.findById(exportId).lean();
  if (!file) throw new Error('The request was not kept.');
  return file;
};
// Asked for, and made by the worker.
async function take(who: Someone, kind: ExportKind, params: Record<string, string>, format: ExportFormat = 'csv') {
  const asked = await ask(who, kind, params, format);
  if (!asked.ok) throw new Error(`${kind}: ${asked.message}`);
  const job = await computeQueue().getJob(`export-${asked.data.exportId}`);
  await job?.waitUntilFinished(events);
  return fileOf(asked.data.exportId);
}
const bytes = (key: string | null | undefined) => objects.get(key ?? '') ?? Buffer.from('');
const linesOf = (file: { key?: string | null }) => Papa.parse<string[]>(bytes(file.key).toString()).data;
const byName = (file: { key?: string | null }) =>
  Papa.parse<Record<string, string>>(bytes(file.key).toString(), { header: true }).data;
const get = async (key: string | null | undefined) => {
  const parts = (key ?? '').split('/');
  return download(new Request(`http://localhost/api/files/${key}`), { params: Promise.resolve({ key: parts }) });
};
const paramsFor = (w: World, kind: ExportKind) =>
  kind === 'outcomes' || kind === 'coMap' ? w.asks.programme : w.asks.batch;

describe('each file', () => {
  it('says the same as CSV and as Excel, where a number is a number', async () => {
    const w = await world();
    for (const kind of EXPORT_KINDS.filter((one) => one !== 'examExchange')) {
      const [csv, excel] = [
        await take(w.admin, kind, paramsFor(w, kind)),
        await take(w.admin, kind, paramsFor(w, kind), 'xlsx'),
      ];
      expect([csv.status, excel.status], `${kind}: ${csv.failure ?? excel.failure}`).toEqual(['ready', 'ready']);
      const sheet = await readSheet(bytes(excel.key));
      const cells = sheet.map((row) => row.map((cell) => (cell === null ? '' : String(cell))));
      // What would run as a formula is escaped in the one, and is no formula in the other.
      expect(linesOf(csv).map((row) => row.map((cell) => (cell === "'=1+1" ? '=1+1' : cell)))).toEqual(cells);
      expect(sheet).toHaveLength((excel.rows ?? 0) + 1);
      expect(csv.fileName).toMatch(/^[\w ]+ - BTCSE\d+( 2026-30 - T\d+-ODD)?\.csv$/);
      expect(excel.fileName).toBe(csv.fileName?.replace(/csv$/, 'xlsx'));
    }
    const marks = await take(w.admin, 'internalMarks', w.asks.batch, 'xlsx');
    const [head, first] = await readSheet(bytes(marks.key));
    const at = (name: string) => first[head.indexOf(name)];
    expect([at('Internal marks'), at('Out of'), at('Internal % of the course')]).toEqual([29.35, 40, 73.36]);
    // The national id is text: a spreadsheet would cut a number so long.
    expect(typeof at('APAAR id')).toBe('string');
  });

  it('has marks, parts and attendance of whoever is in the class now, by roll number', async () => {
    const w = await world();
    const cells = { 'Course code': w.course.code, Course: 'Data Structures', Term: w.term.code, Section: 'A' };
    const marks = byName(await take(w.admin, 'internalMarks', w.asks.batch));
    expect(marks).toMatchObject([
      {
        ...cells,
        Name: 'Asha Rao',
        'Kind of teaching': 'Theory',
        'Internal marks': '29.35',
        'Out of': '40',
        Complete: 'yes',
        Locked: 'no',
      },
      { ...cells, Name: "'=1+1", 'Internal marks': '', 'Out of': '40', Complete: 'no' },
    ]);
    expect(marks.map((row) => row['Roll no.'])).toEqual([w.students[1].rollNo, w.students[0].rollNo]);
    const parts = byName(await take(w.admin, 'markParts', w.asks.one));
    expect(parts).toHaveLength(8);
    expect(parts.slice(0, 2)).toMatchObject([
      { Name: 'Asha Rao', Part: 'Mid-term I', Marks: '12.35', 'Out of': '15' },
      { Name: 'Asha Rao', Part: 'Mid-term II', Marks: '10', 'Out of': '15' },
    ]);
    expect(Object.keys(parts[0])).not.toContain('APAAR id');
    const held = { 'Classes held': '3', Attended: '2', 'Attendance %': '66.67' };
    const never = { 'Classes held': '0', Attended: '0', 'Attendance %': '', 'Below the minimum': '' };
    expect(byName(await take(w.admin, 'attendance', w.asks.batch))).toMatchObject([
      { ...cells, ...held, 'Below the minimum': '' },
      never,
    ]);
    await Setting.updateOne({ key: 'attendanceRule' }, { $set: { value: { minPct: 75 } } }, { upsert: true });
    expect(byName(await take(w.admin, 'attendance', w.asks.one))).toMatchObject([
      { ...cells, ...held, 'Below the minimum': 'yes' },
      never,
    ]);
    await Setting.deleteOne({ key: 'attendanceRule' });
  });

  it('has the outcomes, the map and the attainment as the screens do', async () => {
    const w = await world();
    const { code } = w.program;
    expect(byName(await take(w.admin, 'outcomes', w.asks.programme))).toEqual([
      { Programme: code, Kind: 'PO', Code: 'PO1', Name: 'Knowledge', Statement: 'Apply mathematics.' },
      { Programme: code, Kind: 'PO', Code: 'PO2', Name: 'Analysis', Statement: '' },
    ]);
    const map = byName(await take(w.admin, 'coMap', w.asks.programme));
    expect(map.map((row) => [row['Course outcome'], row['Programme outcome'], row.Level])).toEqual([
      ['CO1', 'PO1', '3'],
      ['CO2', 'PO1', '2'],
    ]);
    // 0.8 × 2.5 + 0.2 × 2.2.
    const values = { Direct: '2.5', Indirect: '2.2', Overall: '2.44', 'Direct only': 'no' };
    const none = { Direct: '', Indirect: '', Overall: '', 'Direct only': '' };
    const { intakeId, termId } = w.asks.batch;
    const every = await take(w.admin, 'attainmentProgramme', { intakeId });
    expect(every.fileName).toMatch(/ - All terms\.csv$/);
    expect(byName(every)).toMatchObject([
      { Programme: code, Batch: w.intake.name, Term: 'All terms', Outcome: 'PO1', Name: 'Knowledge', ...values },
      { Outcome: 'PO2', ...none },
    ]);
    const report = await getProgramAttainment({ programId: w.asks.programme.programId, intakeId, termId });
    expect(report.outcomes[0]).toMatchObject({ code: 'PO1', direct: 2.5, indirect: 2.2, overall: 2.44 });
    // A course has a line for each outcome it says something of.
    expect(byName(await take(w.admin, 'attainmentCourses', w.asks.batch))).toMatchObject([
      { Term: w.term.code, 'Course code': w.course.code, Classes: '1', Outcome: 'PO1', ...values },
    ]);
    expect(byName(await take(w.teacher, 'attainmentCos', w.asks.one))).toMatchObject([
      {
        'Course outcome': 'CO1',
        'Students assessed': '3',
        'Reached the target': '2',
        'Reached %': '66.67',
        'Level of the tests': '2',
        'Level of the exam': '3',
        Direct: '2.5',
        'Survey answers': '5',
        Indirect: '2.2',
      },
      { 'Course outcome': 'CO2', 'Students assessed': '', Direct: '', Indirect: '' },
    ]);
  });

  it('has the grade sheets that are published, and no other', async () => {
    const w = await world();
    const sheets = byName(await take(w.admin, 'gradeSheets', w.asks.batch));
    expect(sheets).toMatchObject([
      {
        'Roll no.': w.students[1].rollNo,
        'APAAR id': String(123456780000 + n),
        'Course code': w.course.code,
        Credits: '3',
        'Marks %': '72.35',
        Grade: 'A',
        'Grade point': '8',
        SGPA: '8',
        // Half past one at night in India.
        'Published on': '2026-12-21',
      },
    ]);
    await GradeSheet.updateMany({ intakeId: w.intake._id }, { $set: { status: 'draft' } });
    expect(await take(w.admin, 'gradeSheets', w.asks.batch)).toMatchObject({
      status: 'failed',
      key: null,
      failure: 'No grade sheet of this batch is published yet. Publish them first.',
    });
  });
});

describe('who asks', () => {
  const refused = { ok: false, code: 'FORBIDDEN', message: 'You cannot take this out.' };

  it('takes out what they see on the screen, in their part of the university', async () => {
    const w = await world();
    const { programme, batch, one } = w.asks;
    const [student] = w.students;
    // A Dean and a Head of department take out their own, and nobody else's.
    for (const kind of EXPORT_KINDS.filter((kind) => kind !== 'examExchange')) {
      for (const who of [w.dean, w.head])
        expect(await ask(who, kind, paramsFor(w, kind)), kind).toMatchObject({ ok: true });
      for (const who of [w.otherDean, w.otherHead, student]) {
        expect(await ask(who, kind, paramsFor(w, kind)), kind).toMatchObject(refused);
      }
    }
    // A teacher what is of their class; the batch is not theirs, and neither is another's class.
    const colleague = await makeUser({ presets: ['teacher'] });
    for (const kind of ['internalMarks', 'markParts', 'attendance', 'attainmentCos'] as const) {
      expect(await ask(w.teacher, kind, one)).toMatchObject({ ok: true });
      expect(await ask(w.teacher, kind, batch)).toMatchObject(refused);
      for (const who of [colleague, student]) expect(await ask(who, kind, one)).toMatchObject(refused);
    }
    // The exam section's file is for whoever keeps the marks, and a batch that is not here is nobody's.
    expect(await ask(w.dean, 'examExchange', batch)).toMatchObject(refused);
    expect(await ask(w.admin, 'examExchange', batch)).toMatchObject({ ok: true });
    expect(await ask(w.admin, 'internalMarks', { ...batch, intakeId: String(newId()) })).toMatchObject(refused);
    expect(await ask(w.admin, 'coMap', { programId: String(newId()) })).toMatchObject(refused);
    // Without the module there is no file of it.
    const without = (key: string) => Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: key } });
    await without('outcomes');
    expect(await ask(w.admin, 'outcomes', programme)).toMatchObject(refused);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $addToSet: { modules: 'outcomes' } });
  });

  it('is offered on each screen what they may ask for, and no more', async () => {
    const w = await world();
    const { programme, batch, one } = w.asks;
    const [student] = w.students;
    const offered = async (who: Someone, kinds: readonly ExportKind[], of: Record<string, string>) => {
      await signInAs(who);
      return offeredExports(kinds, of);
    };
    const marks = ['gradeSheets', 'internalMarks', 'markParts', 'attendance'] as const;
    for (const who of [w.admin, w.dean, w.head]) {
      expect(await offered(who, marks, batch)).toEqual(marks);
      expect(await offered(who, ['outcomes', 'coMap'], programme)).toEqual(['outcomes', 'coMap']);
    }
    // The exam section's own file stands in its step, and is not a Dean's.
    expect(await offered(w.dean, ['examExchange', 'gradeSheets'], batch)).toEqual(['gradeSheets']);
    expect(await offered(w.teacher, ['internalMarks', 'attendance', 'attainmentCos'], one)).toHaveLength(3);
    for (const who of [w.otherDean, w.otherHead, student]) {
      expect(await offered(who, marks, batch)).toEqual([]);
      expect(await offered(who, marks, one)).toEqual([]);
    }
    // Where the marks are not kept here, attendance is still to be had.
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'evaluation' } });
    try {
      expect(await offered(w.head, marks, batch)).toEqual(['attendance']);
    } finally {
      await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $addToSet: { modules: 'evaluation' } });
    }
  });

  it('gets the national ids only when they keep all the people here', async () => {
    const w = await world();
    for (const kind of ['internalMarks', 'attendance', 'gradeSheets'] as const) {
      expect(byName(await take(w.admin, kind, w.asks.batch))[0]['APAAR id']).toBe(String(123456780000 + n));
      expect(linesOf(await take(w.head, kind, w.asks.batch))[0]).not.toContain('APAAR id');
    }
  });

  it('is written down, with what was asked for and none of what is in it', async () => {
    const w = await world();
    const { _id } = await take(w.admin, 'internalMarks', w.asks.one, 'xlsx');
    expect(await AuditLog.find({ action: 'export.requested', entityId: _id }).lean()).toMatchObject([
      { actorId: w.admin._id, after: { kind: 'internalMarks', format: 'xlsx', ...w.asks.one, apaar: true } },
    ]);
  });

  it('asks 20 times an hour at most', async () => {
    const w = await world();
    for (let i = 0; i < 20; i++) await limit('export', String(w.admin._id), 20, 60 * 60_000);
    expect(await ask(w.admin, 'outcomes', w.asks.programme)).toMatchObject({ code: 'RATE_LIMITED' });
  });
});

describe('the download', () => {
  it('is for whoever asked, while they may still see what is in it', async () => {
    const w = await world();
    const file = await take(w.head, 'internalMarks', w.asks.batch);
    const opened = await get(file.key);
    expect(opened.status).toBe(302);
    expect(opened.headers.get('Location')).toBe(
      `https://storage.test/attachment/${file.key}?name=Internal marks - BTCSE${n} 2026-30 - T${n}-ODD.csv`,
    );
    const status = async (who: Someone, key = file.key) => {
      await signInAs(who);
      return (await get(key)).status;
    };
    expect(await status(w.admin)).toBe(404);
    // A key made up from a real one's parts opens nothing.
    expect(await status(w.head, file.key?.replace(/[^/]+$/, 'other.csv'))).toBe(404);
    // Moved to another department.
    const scope = { schoolIds: [], departmentIds: [newId()], batchIds: [] };
    await Membership.updateOne({ userId: w.head._id }, { $set: { scope } });
    expect(await status(w.head)).toBe(404);
  });

  it('of a file with the national ids ends with the right to see them', async () => {
    const w = await world();
    const file = await take(w.admin, 'gradeSheets', w.asks.batch);
    expect((await get(file.key)).status).toBe(302);
    // Still the whole university's marks, but no longer its people.
    const dean = await makeUser({ presets: ['dean'] });
    const roleIds = (await Membership.findOne({ userId: dean._id }).lean())?.roleIds;
    await Membership.updateOne({ userId: w.admin._id }, { $set: { roleIds } });
    await signInAs(w.admin);
    expect((await get(file.key)).status).toBe(404);
    const without = await take(w.admin, 'gradeSheets', w.asks.batch);
    expect(linesOf(without)[0]).not.toContain('APAAR id');
    expect((await get(without.key)).status).toBe(302);
  });
});

describe('making a file', () => {
  const told = (who: Someone) =>
    Notification.find({ userId: who._id, kind: 'export.finished' }).sort({ _id: -1 }).lean();

  it('tells whoever asked, and stands in their last five', async () => {
    const w = await world();
    await take(w.teacher, 'attendance', w.asks.one);
    expect(await told(w.teacher)).toMatchObject([
      {
        title: `Your file is ready: Attendance - ${w.course.code} - Section A - ${w.term.code}.csv`,
        href: `/courses/${w.asks.one.offeringId}/marks?new=export`,
      },
    ]);
    await take(w.admin, 'attainmentCourses', w.asks.batch);
    const { intakeId, termId } = w.asks.batch;
    expect((await told(w.admin))[0].href).toBe(
      `/reports/attainment?program=${w.asks.programme.programId}&batch=${intakeId}&term=${termId}&new=export`,
    );
    for (let i = 0; i < 5; i++) await take(w.admin, 'outcomes', w.asks.programme);
    const mine = await listMyExports();
    expect(mine).toHaveLength(EXPORT_LIMITS.recent);
    expect(new Set(mine.map((one) => one.name))).toEqual(new Set([`Programme outcomes - ${w.program.code}.csv`]));
    expect(mine[0].state).toEqual({ is: 'ready', href: expect.stringMatching(/^\/api\/files\/.+\.csv$/), rows: 2 });
    expect(await listMyExports({ kind: 'attainmentCourses', intakeId, termId })).toHaveLength(1);
    expect(await listMyExports({ kind: 'examExchange' })).toEqual([]);
    await signInAs(w.teacher);
    expect(await listMyExports()).toHaveLength(1);
  });

  it('says why there is none', async () => {
    const w = await world();
    limits.rows = 7;
    const many = await take(w.admin, 'markParts', w.asks.batch);
    limits.rows = 100_000;
    expect(many).toMatchObject({
      status: 'failed',
      key: null,
      failure: 'Too many rows: one file holds up to 7. Choose one term, or one class.',
    });
    expect(await told(w.admin)).toMatchObject([
      {
        title: 'Marks by part: the file could not be made',
        href: `/exams/${w.asks.batch.intakeId}?term=${w.asks.batch.termId}&new=export`,
      },
    ]);
    // A batch's attainment has its programme in the address too, or it would be another batch's window.
    limits.rows = 0;
    await take(w.admin, 'attainmentCourses', w.asks.batch);
    limits.rows = 100_000;
    expect((await told(w.admin))[0]).toMatchObject({
      title: 'Attainment by course: the file could not be made',
      href: `/reports/attainment?program=${w.asks.programme.programId}&batch=${w.asks.batch.intakeId}&term=${w.asks.batch.termId}&new=export`,
    });
    const empty = await makeProgram({ outcomes: [] });
    const file = await take(w.admin, 'outcomes', { programId: String(empty._id) });
    expect(file.failure).toBe('There is nothing to put in this file yet.');
    expect((await listMyExports())[0]).toMatchObject({
      name: 'Programme outcomes',
      state: { is: 'failed', why: 'There is nothing to put in this file yet.' },
    });
  });

  it('can be asked for again when nothing came of it in ten minutes', async () => {
    const w = await world();
    const ask = (minutes: number) =>
      ExportFile.create({
        kind: 'outcomes',
        params: w.asks.programme,
        format: 'csv',
        apaar: false,
        requestedBy: w.admin._id,
        requestedAt: new Date(Date.now() - minutes * 60_000),
      });
    await signInAs(w.admin);
    await ask(11);
    expect((await listMyExports())[0].state).toEqual({
      is: 'failed',
      why: 'The file could not be made. Make it again.',
    });
    await ask(9);
    expect((await listMyExports())[0].state).toEqual({ is: 'making' });
  });

  it('is tried again after a mistake of ours, which is said once there is no other try', async () => {
    const w = await world();
    const made = await ExportFile.create({
      kind: 'outcomes',
      params: w.asks.programme,
      format: 'csv',
      apaar: false,
      requestedBy: w.admin._id,
      requestedAt: new Date(),
    });
    const exportId = String(made._id);
    const broken = vi.spyOn(objects, 'set').mockImplementation(() => {
      throw new Error('no storage');
    });
    await expect(makeExport({ exportId }, false)).rejects.toThrow('no storage');
    expect((await fileOf(exportId)).status).toBe('making');
    await expect(makeExport({ exportId }, true)).rejects.toThrow('no storage');
    expect(await fileOf(exportId)).toMatchObject({
      status: 'failed',
      failure: 'Something went wrong. Make the file again.',
    });
    broken.mockRestore();
    // A job that comes back to a file that is done does nothing.
    await makeExport({ exportId }, true);
    expect((await fileOf(exportId)).status).toBe('failed');
  });
});

describe('after a week', () => {
  it('a file goes with its record', async () => {
    const w = await world();
    const old = await take(w.admin, 'outcomes', w.asks.programme);
    const recent = await take(w.admin, 'coMap', w.asks.programme);
    const ago = (days: number) => new Date(Date.now() - days * 24 * 60 * 60_000);
    const age = (id: Types.ObjectId, days: number) =>
      ExportFile.updateOne({ _id: id }, { $set: { requestedAt: ago(days) } });
    await age(old._id, 7.1);
    await age(recent._id, 6.9);
    await (await computeQueue().add('uploadSweep', {})).waitUntilFinished(events);
    expect(deleted).toEqual([old.key]);
    expect(await ExportFile.findById(old._id).lean()).toBeNull();
    expect((await fileOf(String(recent._id))).status).toBe('ready');
    await signInAs(w.admin);
    expect((await get(old.key)).status).toBe(404);
  });
});
