import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose, { type ClientSession, type Types } from 'mongoose';
import writeXlsxFile from 'write-excel-file/node';
import { writeAudit } from '@/lib/audit';
import { programmeAttainment } from '@/lib/data/attainment';
import { classesOf as attendanceOf } from '@/lib/data/internal-marks';
import { notify } from '@/lib/data/notify';
import { componentsOf, creditTotal } from '@/lib/domain/catalog';
import { buildInternalMarksCsv } from '@/lib/domain/csv';
import {
  ATTENDANCE,
  CO_ATTAINMENT,
  CO_MAP,
  COURSE_ATTAINMENT,
  csvOf,
  exportName,
  exportPage,
  GRADES,
  INTERNAL_MARKS,
  MARK_PARTS,
  OUTCOMES,
  PROGRAMME_ATTAINMENT,
  tableOf,
  type ClassCells,
  type Column,
  type StudentCells,
  type Table,
} from '@/lib/domain/exports';
import { internalMaxima } from '@/lib/domain/grades';
import { examCredits, markingOf, partsOf } from '@/lib/domain/marking';
import { byOutcomeCode } from '@/lib/domain/outcomes';
import { istDayKey } from '@/lib/domain/time';
import { buildKey } from '@/lib/domain/uploads';
import { AppError } from '@/lib/errors';
import { COMPONENT_LABEL } from '@/lib/format';
import { deleteObjects, uploadFromFile } from '@/lib/integrations/storage';
import { log } from '@/lib/log';
import { Attainment } from '@/lib/models/attainment';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Enrollment } from '@/lib/models/enrollment';
import { ExportFile, type ExportFileDoc } from '@/lib/models/export-file';
import { GradeSheet } from '@/lib/models/grade-sheet';
import { Intake } from '@/lib/models/intake';
import { InternalMark } from '@/lib/models/internal-mark';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Setting } from '@/lib/models/setting';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { XLSX_TYPE } from '@/lib/schemas/assessment';
import { EXAM_LIMITS } from '@/lib/schemas/exams';
import { EXPORT_LIMITS, EXPORTS, type ExportKind } from '@/lib/schemas/exports';
import type { MakeExportJob } from '@/lib/schemas/jobs';
import { SETTINGS } from '@/lib/schemas/settings';
import { workspaceInScope } from '@/lib/tenancy';

// UNI-07: the files a university takes out. One is built on disk from the records as they are now, put in storage under
// `export/…`, and its record points at it; whoever asked is told. What they may see was checked when they asked, and is
// again each time they download it.

type Asked = Pick<ExportFileDoc, 'params' | 'apaar' | 'requestedBy'>;
type Id = Types.ObjectId | null | undefined;
type Made = {
  labels: string[];
  rows: number;
  content: Table | string;
  // What else is written as the file is given out.
  record?: (session: ClientSession) => Promise<void>;
};

// Why there is no file, in words for whoever asked for it.
const refuse = (why: string) => new AppError('CONFLICT', why);
const NOTHING = 'There is nothing to put in this file yet.';
const count = (n: number) => n.toLocaleString('en-IN');

function room(rows: number): void {
  if (rows > EXPORT_LIMITS.rows) {
    throw refuse(`Too many rows: one file holds up to ${count(EXPORT_LIMITS.rows)}. Choose one term, or one class.`);
  }
}

function made<Row>(
  { apaar }: Pick<Asked, 'apaar'>,
  { labels }: Pick<Made, 'labels'>,
  columns: readonly Column<Row>[],
  rows: readonly Row[],
): Made {
  if (rows.length === 0) throw refuse(NOTHING);
  room(rows.length);
  return { labels, rows: rows.length, content: tableOf(columns, rows, apaar) };
}

const byRoll = (a: StudentCells, b: StudentCells) =>
  (a.rollNo ?? '').localeCompare(b.rollNo ?? '', 'en', { numeric: true }) || a.name.localeCompare(b.name);

// The people of a file, by account. Someone who is no longer a member keeps their line, without a name.
async function peopleOf(ids: readonly Types.ObjectId[]): Promise<(id: Types.ObjectId) => StudentCells> {
  const people = new Map<string, StudentCells>();
  const unique = [...new Set(ids.map(String))];
  for (let at = 0; at < unique.length; at += 1000) {
    const found = await Membership.find(
      { userId: { $in: unique.slice(at, at + 1000) } },
      { userId: 1, name: 1, rollNo: 1, apaarId: 1 },
    ).lean();
    for (const { userId, name, rollNo = null, apaarId = null } of found) {
      people.set(String(userId), { rollNo, name, apaarId });
    }
  }
  return (id) => people.get(String(id)) ?? { rollNo: null, name: 'Unknown', apaarId: null };
}

async function programOf(programId: Id) {
  const program = await Program.findById(programId, { code: 1, outcomes: 1 }).lean();
  if (!program) throw refuse('This programme is no longer here.');
  return program;
}

async function batchOf({ intakeId, termId }: Asked['params']) {
  const [intake, term] = await Promise.all([
    Intake.findById(intakeId, { name: 1, programId: 1 }).lean(),
    termId ? Term.findById(termId, { code: 1 }).lean() : null,
  ]);
  if (!intake || (termId && !term)) throw refuse('This batch or term is no longer here.');
  return { intake, term, labels: [intake.name, term?.code ?? 'All terms'] };
}

// --- Classes ---

// One class, or a batch's in one term: those with credits that are open to their students, by the course's code.
async function classesFor({ params }: Asked) {
  const batch = params.offeringId ? null : await batchOf(params);
  const offerings = await Offering.find(
    {
      ...(params.offeringId
        ? { _id: params.offeringId }
        : { intakeId: params.intakeId, termId: params.termId, status: { $ne: 'draft' } }),
      category: 'ugc',
    },
    { courseId: 1, termId: 1, section: 1, credits: 1, policy: 1, lockedAt: 1 },
  ).lean();
  if (offerings.length === 0) throw refuse(NOTHING);
  const [courses, terms] = await Promise.all([
    Course.find({ _id: { $in: offerings.map((one) => one.courseId) } }, { code: 1, title: 1 }).lean(),
    Term.find({ _id: { $in: offerings.map((one) => one.termId) } }, { code: 1 }).lean(),
  ]);
  const courseOf = new Map(courses.map((course) => [String(course._id), course]));
  const termOf = new Map(terms.map((term) => [String(term._id), term.code]));
  const classes = offerings
    .map((offering) => {
      const course = courseOf.get(String(offering.courseId));
      const cells: ClassCells = {
        courseCode: course?.code ?? null,
        course: course?.title ?? '',
        term: termOf.get(String(offering.termId)) ?? '',
        section: offering.section ?? null,
      };
      return { offering, cells };
    })
    .sort(
      ({ cells: a }, { cells: b }) =>
        (a.courseCode ?? a.course).localeCompare(b.courseCode ?? b.course) ||
        (a.section ?? '').localeCompare(b.section ?? '', 'en', { numeric: true }),
    );
  const [{ cells }] = classes;
  const own = [cells.courseCode ?? cells.course, ...(cells.section ? [`Section ${cells.section}`] : []), cells.term];
  return { classes, labels: batch?.labels ?? own };
}
type OneClass = Awaited<ReturnType<typeof classesFor>>['classes'][number];

// A line or more for each student who is in each class now, by roll number.
async function perStudent<Row>(
  asked: Asked,
  columns: readonly Column<Row>[],
  read: (one: OneClass) => Promise<((student: StudentCells, id: string) => Row[]) | null>,
): Promise<Made> {
  const { classes, ...of } = await classesFor(asked);
  const seats = await Enrollment.find(
    { offeringId: { $in: classes.map(({ offering }) => offering._id) }, status: 'active' },
    { offeringId: 1, studentId: 1 },
  ).lean();
  const people = await peopleOf(seats.map((seat) => seat.studentId));
  const seated = Map.groupBy(seats, (seat) => String(seat.offeringId));
  const rows: Row[] = [];
  for (const one of classes) {
    const linesOf = await read(one);
    if (!linesOf) continue;
    const students = (seated.get(String(one.offering._id)) ?? [])
      .map(({ studentId }) => ({ student: people(studentId), id: String(studentId) }))
      .sort((a, b) => byRoll(a.student, b.student));
    for (const { student, id } of students) rows.push(...linesOf(student, id));
    room(rows.length);
  }
  return made(asked, of, columns, rows);
}

// A class's marks as they were last worked out, by student.
const marksOf = async (offeringId: Types.ObjectId) =>
  new Map((await InternalMark.find({ offeringId }).lean()).map((mark) => [String(mark.studentId), mark]));

const internalMarks = (asked: Asked) =>
  perStudent(asked, INTERNAL_MARKS, async ({ offering, cells }) => {
    const rules = markingOf(offering);
    if (!rules) return null;
    const [marks, maxima] = [await marksOf(offering._id), internalMaxima(rules)];
    return (student, id) => {
      const mine = marks.get(id);
      return componentsOf(offering.credits).map((component) => ({
        ...student,
        ...cells,
        component: COMPONENT_LABEL[component],
        marks: mine?.components[component] ?? null,
        max: maxima[component],
        pct: mine?.internalPct ?? null,
        complete: mine?.complete ?? false,
        locked: Boolean(offering.lockedAt),
      }));
    };
  });

const markParts = (asked: Asked) =>
  perStudent(asked, MARK_PARTS, async ({ offering, cells }) => {
    const rules = markingOf(offering);
    if (!rules) return null;
    const [marks, parts] = [await marksOf(offering._id), partsOf(rules, offering.credits)];
    return (student, id) =>
      parts.map(({ key, name, max, component }) => ({
        ...student,
        ...cells,
        component: COMPONENT_LABEL[component],
        part: name,
        marks:
          // A class locked before M24 has the parts of its theory, which it does not say.
          marks.get(id)?.parts.find((part) => part.key === key && (part.component ?? 'theory') === component)?.marks ??
          null,
        max,
      }));
  });

async function attendance(asked: Asked): Promise<Made> {
  const rule = await Setting.findOne({ key: 'attendanceRule' }, { value: 1 }).lean();
  const { minPct } = SETTINGS.attendanceRule.schema.parse(rule?.value ?? {});
  return perStudent(asked, ATTENDANCE, async ({ offering, cells }) => {
    const classes = await attendanceOf(offering._id);
    return (student, id) => {
      const { held, attended } = classes.get(id) ?? { held: 0, attended: 0 };
      return [{ ...student, ...cells, held, attended, minPct }];
    };
  });
}

async function attainmentCos(asked: Asked): Promise<Made> {
  const { classes, ...of } = await classesFor(asked);
  const records = await Attainment.find(
    { offeringId: { $in: classes.map(({ offering }) => offering._id) } },
    { offeringId: 1, cos: 1, see: 1, survey: 1 },
  ).lean();
  const recordOf = new Map(records.map((record) => [String(record.offeringId), record]));
  const rows = classes.flatMap(({ offering, cells }) => {
    const record = recordOf.get(String(offering._id));
    return (record?.cos ?? []).map((co) => ({
      ...cells,
      co: co.code,
      statement: co.statement,
      internal: co.cie ?? null,
      examLevel: record?.see?.level ?? null,
      direct: co.value ?? null,
      answers: record?.survey?.responses ?? null,
      indirect: co.indirect ?? null,
    }));
  });
  return made(asked, of, CO_ATTAINMENT, rows);
}

// --- Programmes and batches ---

async function outcomes(asked: Asked): Promise<Made> {
  const { code: programme, outcomes: list } = await programOf(asked.params.programId);
  const rows = (list ?? []).map((one) => ({ ...one, programme, kind: one.kind.toUpperCase() }));
  return made(asked, { labels: [programme] }, OUTCOMES, rows);
}

async function coMap(asked: Asked): Promise<Made> {
  const { _id: programId, code: programme } = await programOf(asked.params.programId);
  // A programme lists at most 1,000 courses.
  const taught = await CurriculumEntry.distinct('courseId', { programId });
  const courses = await Course.find(
    { _id: { $in: taught }, 'coMap.0': { $exists: true } },
    { code: 1, title: 1, 'cos._id': 1, 'cos.code': 1, 'cos.statement': 1, coMap: 1 },
  )
    .sort({ code: 1 })
    .lean();
  const rows = courses.flatMap((course) =>
    course.cos.flatMap((co) =>
      course.coMap
        .filter((cell) => cell.coId.equals(co._id))
        .sort((a, b) => byOutcomeCode(a.outcome, b.outcome))
        .map(({ outcome, level }) => ({
          programme,
          courseCode: course.code ?? null,
          course: course.title,
          co: co.code,
          statement: co.statement,
          outcome,
          level,
        })),
    ),
  );
  return made(asked, { labels: [programme] }, CO_MAP, rows);
}

// The report of a batch as the screen has it.
async function reportOf({ params }: Asked) {
  const { intake, term, ...of } = await batchOf(params);
  const program = await programOf(intake.programId);
  const report = await programmeAttainment(program, intake._id, term?._id);
  if (report.tooMany) throw refuse('This batch has more than 200 classes. Choose one term.');
  return { of, report, cells: { programme: program.code, batch: intake.name, term: term?.code ?? 'All terms' } };
}

async function attainmentProgramme(asked: Asked): Promise<Made> {
  const { of, report, cells } = await reportOf(asked);
  const rows = report.courses.length > 0 ? report.outcomes.map((one) => ({ ...cells, ...one })) : [];
  return made(asked, of, PROGRAMME_ATTAINMENT, rows);
}

async function attainmentCourses(asked: Asked): Promise<Made> {
  const { of, report, cells } = await reportOf(asked);
  const rows = report.courses.flatMap(({ code: courseCode, title: course, terms: term, sections, outcomes: values }) =>
    (values ?? [])
      .filter((one) => one.direct !== null || one.indirect !== null)
      .map((one) => ({ ...cells, ...one, term, courseCode, course, sections })),
  );
  return made(asked, of, COURSE_ATTAINMENT, rows);
}

async function gradeSheets(asked: Asked): Promise<Made> {
  const { intake, term, ...of } = await batchOf(asked.params);
  const [sheets, program] = await Promise.all([
    GradeSheet.find(
      { termId: term?._id, intakeId: intake._id, status: 'published' },
      { studentId: 1, rows: 1, sgpa: 1, publishedAt: 1 },
    ).lean(),
    programOf(intake.programId),
  ]);
  if (sheets.length === 0) throw refuse('No grade sheet of this batch is published yet. Publish them first.');
  const people = await peopleOf(sheets.map((sheet) => sheet.studentId));
  const cells = { programme: program.code, batch: intake.name, term: term?.code ?? '' };
  const rows = sheets
    .map((sheet) => ({ sheet, student: people(sheet.studentId) }))
    .sort((a, b) => byRoll(a.student, b.student))
    .flatMap(({ sheet, student }) =>
      sheet.rows.map((row) => ({
        ...student,
        ...cells,
        courseCode: row.courseCode,
        course: row.courseTitle,
        credits: creditTotal(row.credits),
        pct: row.pct,
        grade: row.grade,
        gradePoint: row.gradePoint,
        sgpa: sheet.sgpa ?? null,
        publishedOn: sheet.publishedAt ? istDayKey(sheet.publishedAt) : null,
      })),
    );
  return made(asked, of, GRADES, rows);
}

// M08 (CE-11): the internal marks of a batch's locked classes this term that have an exam, a line for each student who is
// in them, for the exam section to fill in and send back. The run, the classes' `lastPushedAt` and the audit entry are
// written as the file is given out.
async function examExchange(asked: Asked): Promise<Made> {
  const { intake, term, ...of } = await batchOf(asked.params);
  // A class locked again after this moment is not in the file.
  const now = new Date();
  const locked = await Offering.find(
    { intakeId: intake._id, termId: term?._id, category: 'ugc', lockedAt: { $ne: null } },
    { courseId: 1, credits: 1, policy: 1 },
  ).lean();
  if (locked.length === 0) throw refuse('No course of this batch is locked yet. Lock the courses first.');
  // One without an exam has nothing to ask the exam section for.
  const offerings = locked.filter((one) => creditTotal(examCredits(one.credits, markingOf(one))) > 0);
  if (offerings.length === 0) throw refuse('None of the locked courses has an exam, so there is nothing to send.');
  const offeringId = { $in: offerings.map((one) => one._id) };
  const seats = await Enrollment.find({ offeringId, status: 'active' }, { offeringId: 1, studentId: 1 }).lean();
  // The exam section's file is read back whole, with as many lines at most.
  if (seats.length > EXAM_LIMITS.endSemRows) {
    throw refuse(`This batch has more than ${count(EXAM_LIMITS.endSemRows)} marks to send.`);
  }
  const [courses, people, marks] = await Promise.all([
    Course.find({ _id: { $in: offerings.map((one) => one.courseId) } }, { code: 1 }).lean(),
    peopleOf(seats.map((seat) => seat.studentId)),
    InternalMark.find({ offeringId }, { offeringId: 1, studentId: 1, components: 1 }).lean(),
  ]);
  const codeOf = new Map(courses.map((course) => [String(course._id), course.code]));
  const courseOf = new Map(offerings.map((one) => [String(one._id), codeOf.get(String(one.courseId)) ?? '']));
  const markOf = new Map(
    marks.map((mark) => [`${String(mark.offeringId)}:${String(mark.studentId)}`, mark.components]),
  );
  const rows = seats
    .map((seat) => {
      const { rollNo, name } = people(seat.studentId);
      return {
        rollNo: rollNo ?? '',
        name,
        courseCode: courseOf.get(String(seat.offeringId)) ?? '',
        termCode: term?.code ?? '',
        internals: markOf.get(`${String(seat.offeringId)}:${String(seat.studentId)}`) ?? {},
      };
    })
    .sort((a, b) => a.courseCode.localeCompare(b.courseCode) || a.rollNo.localeCompare(b.rollNo));
  if (rows.length === 0) throw refuse(NOTHING);
  const record = async (session: ClientSession) => {
    const [run] = await SyncRun.create(
      [
        {
          kind: 'exam_push_csv',
          termId: term?._id,
          intakeId: intake._id,
          status: 'succeeded',
          actorId: asked.requestedBy,
          startedAt: now,
          finishedAt: now,
          stats: { rows: rows.length, applied: rows.length },
        },
      ],
      { session },
    );
    await Offering.updateMany({ _id: offeringId }, { $set: { lastPushedAt: now } }, { session });
    await writeAudit(
      {
        actorId: String(asked.requestedBy),
        action: 'ce.exported',
        entity: 'batch',
        entityId: String(intake._id),
        after: { termId: term?._id, offerings: offerings.length, rows: rows.length, syncRunId: String(run._id) },
      },
      session,
    );
  };
  return { ...of, rows: rows.length, content: buildInternalMarksCsv(rows), record };
}

const MAKE: Record<ExportKind, (asked: Asked) => Promise<Made>> = {
  outcomes,
  coMap,
  attainmentProgramme,
  attainmentCourses,
  attainmentCos,
  internalMarks,
  markParts,
  attendance,
  gradeSheets,
  examExchange,
};

// --- The jobs ---

async function write(path: string, content: Made['content'], excel: boolean): Promise<void> {
  if (typeof content === 'string') return writeFile(path, content);
  if (!excel) return writeFile(path, csvOf(content));
  const head = content.columns.map(({ name }) => ({ value: name, fontWeight: 'bold' }) as const);
  await writeXlsxFile([
    {
      sheet: 'Sheet1',
      data: [head, ...content.data],
      stickyRowsCount: 1,
      columns: content.columns.map(({ width }) => ({ width })),
    },
  ]).toFile(path);
}

// `compute/makeExport`: one file by its record. What keeps it from being made is said in its window and told to whoever
// asked; a mistake of ours is tried again, and said on the last try. A try after one that stopped halfway writes the same
// object again.
export async function makeExport({ exportId }: MakeExportJob, lastTry: boolean): Promise<void> {
  const file = await ExportFile.findById(exportId).lean();
  if (file?.status !== 'making') return;
  const { kind, format, params } = file;
  const requestedBy = String(file.requestedBy);
  const id = (value: Id) => (value ? String(value) : null);
  const tell = async (title: string) => {
    // The screen of a batch's attainment is asked for by its programme too.
    const intake = params.programId ? null : await Intake.findById(params.intakeId, { programId: 1 }).lean();
    await notify([requestedBy], {
      kind: 'export.finished',
      title,
      href: exportPage(kind, {
        programId: id(params.programId ?? intake?.programId),
        intakeId: id(params.intakeId),
        termId: id(params.termId),
        offeringId: id(params.offeringId),
      }),
    });
  };
  const mine = { _id: file._id, status: 'making' } as const;
  const fail = async (failure: string) => {
    await ExportFile.updateOne(mine, { $set: { status: 'failed', failure } });
    await tell(`${EXPORTS[kind].name}: the file could not be made`);
  };
  const dir = await mkdtemp(join(tmpdir(), 'lms-export-'));
  try {
    const { labels, rows, content, record } = await MAKE[kind](file);
    const path = join(dir, 'file');
    await write(path, content, format === 'xlsx');
    const contentType = format === 'xlsx' ? XLSX_TYPE : 'text/csv';
    const key = buildKey(await workspaceInScope(), 'export', exportId, requestedBy, exportId, contentType);
    await uploadFromFile(key, path, contentType);
    const fileName = exportName(kind, labels, format);
    const ready = { status: 'ready', key, fileName, rows, madeAt: new Date() } as const;
    await mongoose.connection.transaction(async (session) => {
      await ExportFile.updateOne(mine, { $set: ready }, { session });
      await record?.(session);
    });
    log.info('export made', { exportId, kind, format, rows });
    await tell(`Your file is ready: ${fileName}`);
  } catch (error) {
    if (error instanceof AppError && error.code === 'CONFLICT') return fail(error.message);
    if (lastTry) await fail('Something went wrong. Make the file again.');
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Daily, with the videos no lesson took: a file goes a week after it was asked for, and its record with it.
export async function clearExports(now: Date): Promise<void> {
  const old = { requestedAt: { $lt: new Date(now.getTime() - EXPORT_LIMITS.days * 24 * 60 * 60_000) } };
  for (;;) {
    const files = await ExportFile.find(old, { key: 1 }).limit(1000).lean();
    if (files.length === 0) return;
    await deleteObjects(files.flatMap(({ key }) => key ?? []));
    await ExportFile.deleteMany({ _id: { $in: files.map((file) => file._id) } });
  }
}
