import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { sealData } from 'iron-session';
import mongoose, { Types } from 'mongoose';
import { recomputeAttainment } from '@/lib/data/attainment';
import { recomputeInternalMarks } from '@/lib/data/internal-marks';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { ADDRESS_SESSION_SEC, MOBILE_SESSION_SEC } from '@/lib/domain/session-age';
import { defaultSiteConfig } from '@/lib/domain/sites';
import { intakeName } from '@/lib/domain/setup';
import { istDayKey } from '@/lib/domain/time';
import { env } from '@/lib/env';
import type { MobileToken } from '@/lib/mobile/session';
import { Assessment } from '@/lib/models/assessment';
import { Attendance } from '@/lib/models/attendance';
import { AuditLog } from '@/lib/models/audit-log';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { EngagementDaily } from '@/lib/models/engagement-daily';
import { Enrollment } from '@/lib/models/enrollment';
import { Group } from '@/lib/models/group';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { Review } from '@/lib/models/review';
import { Site } from '@/lib/models/site';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { LiveSession } from '@/lib/models/live-session';
import { MarkingPolicy } from '@/lib/models/marking-policy';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { Survey } from '@/lib/models/survey';
import { SurveyResponse } from '@/lib/models/survey-response';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { User } from '@/lib/models/user';
import { VideoPackage } from '@/lib/models/video-package';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, nearRedis, redis } from '@/lib/queue';
import { BRAND } from '@/lib/schemas/common';
import { FIRST_RULES } from '@/lib/schemas/marking';
import type { TermClassesJob } from '@/lib/schemas/jobs';
import type { WorkspaceKind } from '@/lib/schemas/modules';
import { NBA_ENGINEERING_POS } from '@/lib/schemas/outcomes';
import { withWorkspace } from '@/lib/tenancy';
import { termClasses } from '@/worker/jobs/classes';
import { packPaper } from '@/worker/jobs/pack-paper';

// M19 T10 (§15.4; M18 T6, M11 T2.1): the volume the capacity targets name, for query plans and the k6 scripts in
// tests/load. 30,000 students over 221 workspaces: one University of 20,000, 20 Institutes of 400 and 200 Individual
// teachers with 10 each. Each student is in five classes of their workspace, each class has eight lessons and four
// finished live classes, and the rows that grow with students follow (notifications, lesson progress, attendance, a
// fortnight of daily engagement, an audit trail). With `--sessions <n>` it also writes the session cookies of n students
// spread over every workspace, each for its workspace's address, to tests/load/.sessions.json, which the k6 scripts sign
// in with. Run it on an empty local database whose name ends in `_load`. None of this is real data.
//
// M26 P10 (§15.4): `--allow-host <host>` lets it fill such a database on another machine, when that is the very host of
// MONGODB_URI and the database holds nobody yet: the night the live server's own capacity is measured.
//
// M20c T8 (EXM-07): `--exam <n>` gives a new test of 200 questions to a group of n students of the University, packs it
// for the edge, and writes to tests/load/.exam.json what tests/load/exam-start.js needs: the test, its questions, and the
// students with their student-app tokens. It opens in `--opens` minutes (3), by when every student has their ticket, and
// gives each 10 minutes. Each run makes a test of its own, so no run meets the attempts of the one before.
//
// M21 T21 (§12.6): `--store` puts ten courses on sale in each of the 200 teachers' workspaces, each with eight lessons
// and three reviews, opens the store (the platform's settings; the gateway's keys are the server's), and writes their
// addresses to tests/load/.store.json for tests/load/store.js. M25: every second of them has the own-domain add-on and
// a landing page published as a workspace starts with one, which its address then shows.
//
// M23 T14 (§15.4): `--batch <n>` gives the first Institute a course with one batch of n students: 40 lessons, of which
// each student has begun four, and three tests given to the batch. It writes tests/load/.batch.json for
// tests/load/big-batch.js: the batch, its owner's session on the main site, and the sessions of 2,000 of its students.
//
// M24 T13 (§15): `--college` adds a University of 2,400 students that keeps marks and outcomes: 48 sections, whose 336
// classes of the term the worker's own job makes, each with a survey open that half its students have answered. With
// `--sessions` the cookies are those of its students alone.
//
// M22 (§12.5): the lessons of a class play one video of an hour, whose lists are there for tests/load/video.js; its
// pieces are not in any storage, and nothing asks for them.
const { values } = parseArgs({
  options: {
    sessions: { type: 'string' },
    exam: { type: 'string' },
    opens: { type: 'string' },
    store: { type: 'boolean' },
    batch: { type: 'string' },
    college: { type: 'boolean' },
    'allow-host': { type: 'string' },
  },
});
const SESSIONS = Number(values.sessions ?? 0);
const EXAM = Number(values.exam ?? 0);
const STORE = values.store === true;
const BATCH = Number(values.batch ?? 0);
const COLLEGE = values.college === true;
const COLLEGE_NAME = 'Load college';
const BATCH_LESSONS = 40;
const BATCH_SESSIONS = 2_000;
const EXAM_OPENS_MIN = Number(values.opens ?? 3);
const EXAM_MIN = 10;
const EXAM_QUESTIONS = 200;
const SHAPE: { kind: WorkspaceKind; count: number; students: number }[] = [
  { kind: 'university', count: 1, students: 20_000 },
  { kind: 'institute', count: 20, students: 400 },
  { kind: 'individual', count: 200, students: 10 },
];
const PER_STUDENT = 5;
const CLASS_SIZE = 500;
const LESSONS = 8;
const LESSON_SEC = 3_600;
const QUALITIES = [240, 360, 480];
const CLASSES_HELD = 4;
const ENGAGED_DAYS = 14;
const AUDIT_PER_STUDENT = 6;
const CHUNK = 5_000;
const ON_SALE = 10;
const REVIEWS = 3;

const target = new URL(env().MONGODB_URI);
const name = target.pathname.replace(/^\//, '');
const local = ['localhost', '127.0.0.1'].includes(target.hostname);
if (!(local || values['allow-host'] === target.hostname) || !name.endsWith('_load')) {
  console.error(
    `Refusing to add load data to ${target.hostname}/${name}: it must be a database named *_load, on this machine or on the host that --allow-host names.`,
  );
  process.exit(1);
}

type Row = Record<string, unknown>;
// What every model offers that this script uses, so one function serves them all.
type Target = {
  validate(doc: Row): Promise<unknown>;
  collection: { insertMany(docs: Row[], options: { ordered: boolean }): Promise<unknown> };
};

// The first document of each kind is checked against its schema; the rest go in as they are, in chunks, with their
// workspace written in (the tenant plugin is not in this path).
async function insert(model: Target, workspaceId: Types.ObjectId | null, total: number, make: (i: number) => Row) {
  const stamped = (i: number) => (workspaceId ? { workspaceId, ...make(i) } : make(i));
  if (total === 0) return;
  await model.validate(stamped(0));
  for (let from = 0; from < total; from += CHUNK) {
    const docs = Array.from({ length: Math.min(CHUNK, total - from) }, (_, k) => stamped(from + k));
    await model.collection.insertMany(docs, { ordered: false });
  }
}

const now = new Date();
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
const later = new Date(now.getTime() + 90 * 86_400_000);
// The lists of an hour-long video, as the video tool writes them: 600 pieces of 6 seconds in each quality.
const videoLists = {
  master: `#EXTM3U\n#EXT-X-VERSION:7\n${QUALITIES.map((h) => `#EXT-X-STREAM-INF:BANDWIDTH=${h * 1_500}\n${h}p.m3u8\n`).join('')}`,
  rungs: QUALITIES.map((h, i) => ({
    name: `${h}p`,
    text: [
      ...['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:6', '#EXT-X-PLAYLIST-TYPE:VOD'],
      `#EXT-X-MAP:URI="init_${i}.mp4"`,
      ...Array.from({ length: LESSON_SEC / 6 }, (_, n) => `#EXTINF:6.000000,\n${h}p-${n}.m4s`),
      ...['#EXT-X-ENDLIST', ''],
    ].join('\n'),
  })),
};
const ids = (n: number) => Array.from({ length: n }, () => new Types.ObjectId());

// Students' accounts and memberships in one workspace, and their ids. `tag` tells them from every other's.
async function insertStudents(
  workspaceId: Types.ObjectId,
  {
    roleId,
    addedBy,
    tag,
    roll,
    count,
  }: { roleId: Types.ObjectId; addedBy: unknown; tag: string; roll: string; count: number },
): Promise<Types.ObjectId[]> {
  const studentIds = ids(count);
  const person = (i: number) => ({
    name: `Load Student ${tag}-${i}`,
    email: `load-${tag.replace(' ', '-')}-${i}@load.test`,
  });
  await insert(User, null, count, (i) => ({
    _id: studentIds[i],
    ...person(i),
    status: 'active',
    sessionVersion: 1,
    platformRoles: [],
    createdAt: now,
    updatedAt: now,
  }));
  await insert(Membership, workspaceId, count, (i) => ({
    userId: studentIds[i],
    ...person(i),
    roleIds: [roleId],
    candidate: false,
    phoneShared: false,
    reminderEmails: true,
    status: 'active',
    rollNo: `${roll}${String(i).padStart(6, '0')}`,
    scope: { schoolIds: [], departmentIds: [], batchIds: [] },
    addedBy,
    lastUsedAt: now,
    createdAt: now,
    updatedAt: now,
  }));
  return studentIds;
}

// What the classes of a workspace hold and what its students did there: lessons, live classes held, and the rows that grow
// with students. `classAt(i, k)` is the k-th class, of `each`, that student i is in.
async function fillClasses(
  workspaceId: Types.ObjectId,
  {
    ownerId,
    classIds,
    moduleIds,
    studentIds,
    each,
    classAt,
  }: {
    ownerId: Types.ObjectId;
    classIds: Types.ObjectId[];
    moduleIds: Types.ObjectId[];
    studentIds: Types.ObjectId[];
    each: number;
    classAt: (i: number, k: number) => number;
  },
) {
  const id = String(workspaceId);
  const [classCount, students] = [classIds.length, studentIds.length];
  const lessonIds = classIds.map(() => ids(LESSONS));
  await insert(Lesson, workspaceId, classCount * LESSONS, (i) => {
    const c = Math.floor(i / LESSONS);
    return {
      _id: lessonIds[c]?.[i % LESSONS],
      offeringId: classIds[c],
      moduleId: moduleIds[c],
      order: i % LESSONS,
      kind: 'video',
      title: `Lesson ${(i % LESSONS) + 1}`,
      published: true,
      preview: false,
      fileKey: `${id}/lesson-video/load/${c}.mp4`,
      stream: { ladder: 'v1', status: 'ready', heights: QUALITIES },
      durationSec: LESSON_SEC,
      createdAt: now,
      updatedAt: now,
    };
  });
  await insert(VideoPackage, workspaceId, classCount, (c) => ({
    fileKey: `${id}/lesson-video/load/${c}.mp4`,
    ladder: 'v1',
    prefix: `${id}/lesson-video/load/${c}-hls-v1/`,
    ...videoLists,
    bytes: 200_000_000,
    createdAt: now,
  }));
  await insert(Notification, workspaceId, students * 10, (j) => ({
    userId: studentIds[Math.floor(j / 10)],
    kind: 'live.scheduled',
    title: `Class ${j % 10} is scheduled`,
    href: '/home',
    readAt: j % 10 < 7 ? daysAgo(j % 10) : null,
    expiresAt: later,
    createdAt: daysAgo(j % 30),
    updatedAt: now,
  }));
  await insert(LessonProgress, workspaceId, students * each * 4, (j) => {
    const c = classAt(Math.floor(j / (each * 4)), Math.floor(j / 4) % each);
    const done = j % 4 < 2;
    return {
      lessonId: lessonIds[c]?.[j % 4],
      offeringId: classIds[c],
      studentId: studentIds[Math.floor(j / (each * 4))],
      watchedSec: LESSON_SEC * (done ? 1 : 0.4),
      progressPct: done ? 100 : 40,
      completedAt: done ? daysAgo(j % 20) : null,
      lastBeaconAt: daysAgo(j % 20),
      createdAt: now,
      updatedAt: now,
    };
  });
  const sessionIds = classIds.map(() => ids(CLASSES_HELD));
  await insert(LiveSession, workspaceId, classCount * CLASSES_HELD, (i) => {
    const c = Math.floor(i / CLASSES_HELD);
    const held = daysAgo(7 * ((i % CLASSES_HELD) + 1));
    return {
      _id: sessionIds[c]?.[i % CLASSES_HELD],
      offeringId: classIds[c],
      kind: 'class',
      title: `Class ${(i % CLASSES_HELD) + 1}`,
      scheduledStart: held,
      scheduledEnd: new Date(held.getTime() + 3_600_000),
      startedAt: held,
      endedAt: new Date(held.getTime() + 3_600_000),
      finalizedAt: new Date(held.getTime() + 3_700_000),
      status: 'ended',
      roomName: `load-${id}-${c}-${i % CLASSES_HELD}`,
      attendanceMode: 'derived',
      createdBy: ownerId,
      createdAt: now,
      updatedAt: now,
    };
  });
  await insert(Attendance, workspaceId, students * each * CLASSES_HELD, (j) => {
    const i = Math.floor(j / (each * CLASSES_HELD));
    const c = classAt(i, Math.floor(j / CLASSES_HELD) % each);
    const present = (i + j) % 5 !== 0;
    return {
      sessionId: sessionIds[c]?.[j % CLASSES_HELD],
      offeringId: classIds[c],
      studentId: studentIds[i],
      status: present ? 'present' : 'absent',
      source: 'derived',
      sid: `load-${j}`,
      joinedAt: daysAgo(7),
      presenceSec: present ? 3_300 : 0,
      focusedSec: present ? 3_000 : 0,
      presence: [],
      createdAt: now,
      updatedAt: now,
    };
  });
  // The homes read a student's year and a teacher's weeks from these.
  await insert(EngagementDaily, workspaceId, students * ENGAGED_DAYS, (j) => {
    const i = Math.floor(j / ENGAGED_DAYS);
    return {
      offeringId: classIds[classAt(i, 0)],
      studentId: studentIds[i],
      day: istDayKey(daysAgo(j % ENGAGED_DAYS)),
      videoSec: 600,
      liveSec: 0,
      focusedSec: 600,
      quizAttempts: 0,
      codeRuns: 0,
      submissions: j % 7 === 0 ? 1 : 0,
      onTimeSubmissions: 0,
      lessonsCompleted: 1,
      expiresAt: later,
    };
  });
  await insert(AuditLog, workspaceId, students * AUDIT_PER_STUDENT, (j) => ({
    at: daysAgo(j % 60),
    actorId: ownerId,
    action: 'lesson.updated',
    entity: 'offering',
    entityId: classIds[j % classCount],
    offeringId: classIds[j % classCount],
  }));
}

// One workspace: its owner (who teaches every class), a programme, a term, a course, the classes and their students.
async function seedWorkspace(kind: WorkspaceKind, n: number, students: number) {
  const ownerEmail = `load-owner-${kind}-${n}@load.test`;
  const owner = await User.create({ name: `Load ${kind} ${n}`, email: ownerEmail, status: 'active' });
  const { id } = await createWorkspaceFor(
    { id: String(owner._id), name: owner.name, email: ownerEmail },
    `Load ${kind} ${n}`,
    kind,
  );
  const workspaceId = new Types.ObjectId(id);
  const size = Math.min(CLASS_SIZE, students);
  const classCount = Math.ceil((students * PER_STUDENT) / size);
  await withWorkspace(id, async () => {
    const studentRole = await Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
    if (!studentRole) throw new Error(`${id} has no Student role`);
    const department = await Department.create({ code: 'LOAD', name: 'Load department', status: 'active' });
    const program = await Program.create({
      code: 'LOAD',
      name: 'Load programme',
      departmentId: department._id,
      durationSemesters: 8,
    });
    const name = intakeName(program.code, 2026, 8);
    const intake = await Intake.create({ programId: program._id, name, startYear: 2026, status: 'active' });
    const term = await Term.create({
      code: '2026-LOAD',
      name: 'Load term',
      academicYear: '2026-27',
      startsOn: daysAgo(120),
      endsOn: later,
    });
    const course = await Course.create({
      code: 'LOAD101',
      title: 'Load course',
      credits: { theory: 3, practice: 0, project: 0 },
      status: 'active',
    });

    const classIds = ids(classCount);
    const moduleIds = ids(classCount);
    await insert(Offering, workspaceId, classCount, (c) => ({
      _id: classIds[c],
      courseId: course._id,
      termId: term._id,
      intakeId: intake._id,
      programId: program._id,
      departmentId: department._id,
      category: 'ugc',
      credits: { theory: 3, practice: 0, project: 0 },
      title: `LOAD101 · Load course · L${c}`,
      section: `L${c}`,
      policy: { policyId: null, name: 'Load rules', version: 1, rules: FIRST_RULES },
      facultyIds: [owner._id],
      modules: [{ _id: moduleIds[c], title: 'Unit 1', order: 0 }],
      status: 'active',
      createdAt: now,
      updatedAt: now,
    }));
    const studentIds = await insertStudents(workspaceId, {
      roleId: studentRole._id,
      addedBy: owner._id,
      tag: `${kind} ${n}`,
      roll: 'L',
      count: students,
    });
    // Student i is in classes i, i+1, … (mod the count), so every class has the same number of students.
    const classOf = (i: number, k: number) => (i + k) % classCount;
    await insert(Enrollment, workspaceId, students * PER_STUDENT, (j) => ({
      offeringId: classIds[classOf(Math.floor(j / PER_STUDENT), j % PER_STUDENT)],
      studentId: studentIds[Math.floor(j / PER_STUDENT)],
      status: 'active',
      createdAt: now,
      updatedAt: now,
    }));
    await fillClasses(workspaceId, {
      ownerId: owner._id,
      classIds,
      moduleIds,
      studentIds,
      each: PER_STUDENT,
      classAt: classOf,
    });
  });
  console.log(`${kind} ${n}: ${students} students, ${classCount} classes`);
}

// The college of 2,400 (`--college`): four programmes of four years, each year three sections of 50, and seven courses with
// four outcomes each in every semester that runs now.
const SECTIONS = ['A', 'B', 'C'];
const SECTION_SIZE = 50;
const COURSES_A_SEMESTER = 7;
async function seedCollege() {
  const email = 'load-owner-college@load.test';
  const owner = await User.create({ name: COLLEGE_NAME, email, status: 'active' });
  const { id } = await createWorkspaceFor(
    { id: String(owner._id), name: COLLEGE_NAME, email },
    COLLEGE_NAME,
    'university',
  );
  await Workspace.updateOne({ _id: id }, { $addToSet: { modules: { $each: ['evaluation', 'outcomes'] } } });
  const workspaceId = new Types.ObjectId(id);
  await withWorkspace(id, async () => {
    const studentRole = await Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
    if (!studentRole) throw new Error(`${COLLEGE_NAME} has no Student role`);
    const department = await Department.create({ code: 'LOAD', name: 'Load department', status: 'active' });
    const term = await Term.create({
      code: '2026-LOAD',
      name: 'Load term',
      academicYear: '2026-27',
      startsOn: daysAgo(120),
      endsOn: later,
    });
    await MarkingPolicy.create({ name: 'Load rules', rules: FIRST_RULES, updatedBy: owner._id });
    const batches: TermClassesJob['batches'] = [];
    for (const p of [0, 1, 2, 3]) {
      const program = await Program.create({
        code: `LOAD${p}`,
        name: `Load programme ${p}`,
        departmentId: department._id,
        durationSemesters: 8,
        outcomes: [...NBA_ENGINEERING_POS],
      });
      for (const year of [0, 1, 2, 3]) {
        const [startYear, semester] = [2026 - year, 2 * year + 1];
        const name = intakeName(program.code, startYear, 8);
        const intake = await Intake.create({ programId: program._id, name, startYear, sections: SECTIONS });
        batches.push({ intakeId: String(intake._id), semester });
        for (let n = 0; n < COURSES_A_SEMESTER; n += 1) {
          const code = `L${p}${semester}0${n}`;
          const cos = ids(4).map((_id, i) => ({
            _id,
            code: `CO${i + 1}`,
            statement: `Do what part ${i + 1} teaches.`,
          }));
          const course = await Course.create({
            code,
            title: `Load course ${code}`,
            credits: { theory: 3, practice: 0, project: 0 },
            status: 'active',
            cos,
            coSeq: cos.length,
            coMap: cos.map((co, i) => ({ coId: co._id, outcome: `PO${((n + i) % 11) + 1}`, level: (i % 3) + 1 })),
            modules: [{ title: 'Unit 1' }],
          });
          await CurriculumEntry.create({ programId: program._id, courseId: course._id, courseCode: code, semester });
        }
        for (const section of SECTIONS) {
          const tag = `college ${p}${year}${section}`;
          const roll = `L${p}${year}${section}`;
          const people = { roleId: studentRole._id, addedBy: owner._id, tag, roll, count: SECTION_SIZE };
          const userId = { $in: await insertStudents(workspaceId, people) };
          await Membership.updateMany({ userId }, { $set: { intakeId: intake._id, section } });
        }
      }
    }

    const took = async (what: string, work: () => Promise<unknown>) => {
      const from = performance.now();
      await work();
      console.log(`${COLLEGE_NAME}: ${what} in ${((performance.now() - from) / 1000).toFixed(1)} s`);
    };
    const run = await SyncRun.create({
      kind: 'classes_make',
      termId: term._id,
      actorId: owner._id,
      startedAt: new Date(),
    });
    await took('the classes of the term', () =>
      termClasses({ runId: String(run._id), departments: null, batches }, true),
    );
    await Offering.updateMany({ termId: term._id }, { $set: { status: 'active', facultyIds: [owner._id] } });
    const classes = await Offering.find({ termId: term._id }, { courseId: 1, modules: 1 }).lean();
    // Everyone is in the classes of their section, as many as it has courses.
    const seats = await Enrollment.find({}, { offeringId: 1, studentId: 1 }).sort({ studentId: 1 }).lean();
    const place = new Map(classes.map((one, c) => [String(one._id), c]));
    const classAt = (i: number, k: number) => place.get(String(seats[i * COURSES_A_SEMESTER + k]?.offeringId)) ?? 0;
    const studentIds = seats.filter((_, j) => j % COURSES_A_SEMESTER === 0).map((seat) => seat.studentId);
    const classIds = classes.map((one) => one._id);
    await fillClasses(workspaceId, {
      ownerId: owner._id,
      classIds,
      moduleIds: classes.flatMap((one) => one.modules.map((module) => module._id)),
      studentIds,
      each: COURSES_A_SEMESTER,
      classAt,
    });

    const courses = await Course.find({}, { cos: 1 }).lean();
    const cosOf = new Map(courses.map((course) => [String(course._id), course.cos]));
    const asked = classes.map((one) =>
      (cosOf.get(String(one.courseId)) ?? []).map(({ _id, code, statement }) => ({ coId: _id, code, statement })),
    );
    const surveyIds = ids(classes.length);
    await insert(Survey, workspaceId, classes.length, (c) => ({
      _id: surveyIds[c],
      offeringId: classIds[c],
      cos: asked[c],
      closesAt: later,
      openedBy: owner._id,
      closedBy: null,
      createdAt: now,
      updatedAt: now,
    }));
    const answered = seats.filter((_, j) => j % 2 === 0);
    await insert(SurveyResponse, workspaceId, answered.length, (j) => {
      const c = place.get(String(answered[j]?.offeringId)) ?? 0;
      return {
        surveyId: surveyIds[c],
        offeringId: classIds[c],
        studentId: answered[j]?.studentId,
        ratings: asked[c]?.map(({ coId }, i) => ({ coId, rating: (i + j) % 4 })),
        answeredAt: now,
      };
    });
    await took('every class’s internal marks and attainment', async () => {
      for (const offeringId of classIds) {
        await recomputeInternalMarks(String(offeringId), now);
        await recomputeAttainment(String(offeringId), now);
      }
    });
    console.log(`${COLLEGE_NAME}: ${studentIds.length} students, ${classes.length} classes, ${seats.length} seats`);
  });
}

await db();
// On another machine it fills an empty database and never adds to one.
if (!local && (await User.estimatedDocumentCount()) > 0) {
  console.error(`Refusing to add load data to ${name}: it already holds people.`);
  process.exit(1);
}
const seeded = Boolean(await User.exists({ email: /^load-owner-/ }));
if (seeded && SESSIONS === 0 && EXAM === 0 && BATCH === 0 && !STORE && !COLLEGE) {
  console.error(
    'This database already has the load data. Pass --sessions <n>, --exam <n>, --batch <n>, --store or --college.',
  );
  process.exit(1);
}
if (!seeded) {
  for (const { kind, count, students } of SHAPE) {
    for (let n = 0; n < count; n += 1) await seedWorkspace(kind, n, students);
  }
}

if (COLLEGE && !(await Workspace.exists({ name: COLLEGE_NAME }))) await seedCollege();

// The sealed sessions of some students of a workspace, each for its address, with the runs they are in, and whether it
// keeps marks and outcomes.
async function sessionsOf(
  place: { _id: Types.ObjectId; slug: string; modules?: readonly string[] },
  rollNo: Row,
  count: number,
) {
  const { members, enrolments, lessons } = await withWorkspace(String(place._id), async () => {
    const members = await Membership.find({ candidate: false, rollNo }, { userId: 1 })
      .sort({ _id: 1 })
      .limit(count)
      .lean();
    const enrolments = await Enrollment.find(
      { studentId: { $in: members.map((m) => m.userId) }, status: 'active' },
      { studentId: 1, offeringId: 1 },
    ).lean();
    const lessons = await Lesson.find(
      { offeringId: { $in: enrolments.map((e) => e.offeringId) }, order: 0 },
      { offeringId: 1 },
    ).lean();
    return { members, enrolments, lessons };
  });
  const accounts = await User.find({ _id: { $in: members.map((m) => m.userId) } }, { sessionVersion: 1 }).lean();
  const host = `${place.slug}.${new URL(env().APP_URL).hostname}`;
  const runsOf = Map.groupBy(enrolments, (e) => String(e.studentId));
  const firstOf = new Map(lessons.map((l) => [String(l.offeringId), String(l._id)]));
  return Promise.all(
    accounts.map(async (account) => {
      const offeringIds = (runsOf.get(String(account._id)) ?? []).map((e) => String(e.offeringId));
      return {
        host,
        cookie: await sealData(
          { uid: String(account._id), sv: account.sessionVersion, h: host, at: Date.now() },
          { password: env().SESSION_PASSWORD, ttl: ADDRESS_SESSION_SEC },
        ),
        offeringIds,
        lessonId: firstOf.get(offeringIds[0] ?? ''),
        records: place.modules?.includes('evaluation') ?? false,
      };
    }),
  );
}

if (SESSIONS > 0) {
  // Round the workspaces, so the k6 run signs in as students of many of them.
  const places = await Workspace.find({ name: COLLEGE ? COLLEGE_NAME : /^Load / }, { slug: 1, modules: 1 })
    .sort({ _id: 1 })
    .lean();
  const perPlace = Math.max(1, Math.ceil(SESSIONS / places.length));
  const sessions = [];
  for (const place of places) {
    sessions.push(...(await sessionsOf(place, { $regex: '^L' }, perPlace)));
    if (sessions.length >= SESSIONS) break;
  }
  writeFileSync('tests/load/.sessions.json', JSON.stringify(sessions.slice(0, SESSIONS)));
  console.log(
    `tests/load/.sessions.json: ${Math.min(SESSIONS, sessions.length)} sessions over ${places.length} workspaces`,
  );
}
if (BATCH > 0) {
  const place = await Workspace.findOne({ name: 'Load institute 0' }, { slug: 1, ownerId: 1 }).lean();
  if (!place) throw new Error('The load data has no Institute: run this script without --batch first.');
  const title = `Load batch of ${BATCH}`;
  const roll = `B${BATCH}-`;
  const offeringId = await withWorkspace(String(place._id), async () => {
    const made = await Offering.findOne({ title }, { _id: 1 }).lean();
    if (made) return made._id;
    const role = await Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
    if (!role) throw new Error('Load institute 0 has no Student role');
    const nothing = { theory: 0, practice: 0, project: 0 };
    const course = await Course.create({ title: 'Load course in batches', credits: nothing, status: 'active' });
    const [run, moduleId, lessonIds] = [new Types.ObjectId(), new Types.ObjectId(), ids(BATCH_LESSONS)];
    await insert(Lesson, place._id, BATCH_LESSONS, (i) => ({
      _id: lessonIds[i],
      offeringId: run,
      moduleId,
      order: i,
      kind: 'link',
      title: `Lesson ${i + 1}`,
      url: 'https://example.org/lesson',
      published: true,
      preview: false,
      createdAt: now,
      updatedAt: now,
    }));
    const studentIds = await insertStudents(place._id, {
      roleId: role._id,
      addedBy: place.ownerId,
      tag: `batch ${BATCH}`,
      roll,
      count: BATCH,
    });
    await insert(Enrollment, place._id, BATCH, (i) => ({
      offeringId: run,
      studentId: studentIds[i],
      status: 'active',
      createdAt: daysAgo(i % 100),
      updatedAt: now,
    }));
    await insert(LessonProgress, place._id, BATCH * 4, (j) => ({
      lessonId: lessonIds[j % 4],
      offeringId: run,
      studentId: studentIds[Math.floor(j / 4)],
      watchedSec: 0,
      progressPct: 100,
      completedAt: daysAgo(j % 20),
      lastBeaconAt: daysAgo(j % 20),
      createdAt: now,
      updatedAt: now,
    }));
    for (const n of [1, 2, 3]) {
      await Assessment.create({
        offeringId: null,
        ownerIds: [place.ownerId],
        mode: 'written_test',
        title: `Batch test ${n}`,
        opensAt: daysAgo(3 - 2 * n),
        closesAt: later,
        durationMin: 60,
        status: 'published',
        maxMarks: 1,
        items: [
          { type: 'numeric', prompt: { type: 'doc', content: [] }, maxMarks: 1, answer: { value: 8, tolerance: 0 } },
        ],
        givenTo: { batchIds: [run] },
        createdBy: place.ownerId,
      });
    }
    // Last, so that a run of this script that stopped part-way is seen to have made no batch.
    await Offering.create({
      _id: run,
      courseId: course._id,
      title,
      category: 'skill',
      facultyIds: [place.ownerId],
      credits: nothing,
      modules: [{ _id: moduleId, title: 'Module 1', order: 0 }],
      startsOn: daysAgo(100),
      endsOn: later,
      status: 'active',
    });
    return run;
  });
  const owner = await User.findById(place.ownerId, { sessionVersion: 1 }).lean();
  if (!owner) throw new Error('Load institute 0 has no owner');
  const cookie = await sealData(
    { uid: String(owner._id), sv: owner.sessionVersion, ws: String(place._id) },
    { password: env().SESSION_PASSWORD, ttl: ADDRESS_SESSION_SEC },
  );
  const students = await sessionsOf(place, { $regex: `^${roll}` }, BATCH_SESSIONS);
  writeFileSync('tests/load/.batch.json', JSON.stringify({ offeringId, title, owner: cookie, students }));
  console.log(`tests/load/.batch.json: ${title}, its owner and ${students.length} of its students`);
}
if (EXAM > 0) {
  const university = await Workspace.findOne({ name: 'Load university 0' }, { _id: 1 }).lean();
  const owner = await User.findOne({ email: 'load-owner-university-0@load.test' }, { _id: 1 }).lean();
  if (!university || !owner) throw new Error('The load data has no University: run this script without --exam first.');
  const workspace = String(university._id);
  // A question as long as a real one, with four options of which the first is right.
  const question = (n: number) => {
    const options = [0, 1, 2, 3].map((k) => ({ _id: new Types.ObjectId(), text: `Option ${k + 1} of question ${n}` }));
    const text = `Question ${n}: a block of mass m rests on a rough incline of angle θ. Which of these is the least force, along the incline, that starts it moving up the slope?`;
    return {
      _id: new Types.ObjectId(),
      type: 'mcq',
      prompt: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
      maxMarks: 4,
      negativeMarks: 1,
      options,
      answer: { optionId: options[0]._id },
    };
  };
  const exam = await withWorkspace(workspace, async () => {
    const members = await Membership.find({ candidate: false, rollNo: { $exists: true } }, { userId: 1 })
      .sort({ _id: 1 })
      .limit(EXAM)
      .lean();
    const group =
      (await Group.findOne({ name: 'Load exam batch' }, { _id: 1 }).lean()) ??
      (await Group.create({ name: 'Load exam batch', createdBy: owner._id }));
    await Membership.updateMany({ _id: { $in: members.map((m) => m._id) } }, { $addToSet: { groupIds: group._id } });
    const opensAt = new Date(Date.now() + EXAM_OPENS_MIN * 60_000);
    const test = await Assessment.create({
      offeringId: null,
      ownerIds: [owner._id],
      mode: 'written_test',
      title: `Load exam ${opensAt.toISOString()}`,
      opensAt,
      closesAt: new Date(opensAt.getTime() + 3 * EXAM_MIN * 60_000),
      durationMin: EXAM_MIN,
      status: 'published',
      maxMarks: EXAM_QUESTIONS * 4,
      items: Array.from({ length: EXAM_QUESTIONS }, (_, n) => question(n + 1)),
      givenTo: { groupIds: [group._id] },
      createdBy: owner._id,
    });
    await packPaper({ assessmentId: String(test._id) });
    const packed = await Assessment.exists({ _id: test._id, 'pack.sha256': { $gt: '' } });
    if (!packed) throw new Error('The test was not packed: the edge service is not set up (EDGE_*, CLOUDFLARE_*).');
    return {
      assessmentId: String(test._id),
      opensAt: opensAt.getTime(),
      // The options with the right one first.
      questions: test.items.map(({ _id, options }) => ({ id: _id, options: options?.map((option) => option._id) })),
      userIds: members.map((m) => m.userId),
    };
  });
  // Each token sealed as signing in to the app seals it (lib/mobile/session.ts), as the cookies above are.
  const accounts = await User.find({ _id: { $in: exam.userIds } }, { sessionVersion: 1 }).lean();
  const students = await Promise.all(
    accounts.map(async (account) => {
      const token: MobileToken = {
        purpose: 'mobile',
        uid: String(account._id),
        sv: account.sessionVersion,
        ws: workspace,
        jti: crypto.randomUUID(),
        exp: Date.now() + MOBILE_SESSION_SEC * 1000,
      };
      const sealed = await sealData(token, { password: env().SESSION_PASSWORD, ttl: MOBILE_SESSION_SEC });
      return { id: token.uid, token: sealed };
    }),
  );
  const { assessmentId, opensAt, questions } = exam;
  writeFileSync(
    'tests/load/.exam.json',
    JSON.stringify({ workspaceId: workspace, assessmentId, opensAt, questions, students }),
  );
  console.log(
    `tests/load/.exam.json: test ${assessmentId}, ${questions.length} questions, ${students.length} students`,
  );
}
if (STORE) {
  const text = (words: string) => ({
    doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] },
    version: 1,
    updatedAt: now,
  });
  const office = { email: 'help@load.test', phone: '+91 674 000 0000', address: 'Bhubaneswar 751024' };
  const by = new Types.ObjectId();
  for (const [key, value] of [
    ['seller', { ...office, legalName: BRAND.legal, state: 'OD', gstin: '21ABCDE1234F1Z5' }],
    ['grievance', { ...office, name: 'A Person', designation: 'Grievance officer' }],
    ['tax', { sac: '999293', confirmed: true, confirmedOn: '2026-12-01' }],
    ['policies', { terms: text('a'), teachers: text('b'), refunds: text('c'), privacy: text('d') }],
  ] as const) {
    await PlatformSetting.updateOne({ _id: key }, { $set: { value, updatedBy: by, updatedAt: now } }, { upsert: true });
  }
  const SUBJECTS = ['Physics', 'Organic chemistry', 'Biology', 'Maths', 'English', 'Economics', 'Python', 'History'];
  const pages: { host: string; slug: string; site: boolean }[] = [];
  const places = await Workspace.find({ kind: 'individual', name: /^Load / }, { slug: 1, ownerId: 1 })
    .sort({ _id: 1 })
    .lean();
  for (const [w, place] of places.entries()) {
    const id = String(place._id);
    await Workspace.updateOne(
      { _id: id },
      { $addToSet: { modules: { $each: w % 2 === 0 ? ['store', 'site'] : ['store'] } } },
    );
    await withWorkspace(id, async () => {
      const slugs = Array.from({ length: ON_SALE }, (_, i) => `course-${i + 1}`);
      if (!(await Listing.exists({}))) {
        const [courses, runs, modules, listings] = [ids(ON_SALE), ids(ON_SALE), ids(ON_SALE), ids(ON_SALE)];
        const at = <T>(list: T[], i: number): T => {
          const one = list[i];
          if (one === undefined) throw new Error('seed: a row has no parent');
          return one;
        };
        const title = (i: number) =>
          `${at(SUBJECTS, (w + i) % SUBJECTS.length)} for class ${9 + (i % 4)}, set ${w + 1}`;
        await insert(Course, place._id, ON_SALE, (i) => ({
          _id: at(courses, i),
          title: title(i),
          credits: { theory: 0, practice: 0, project: 0 },
          status: 'active',
          createdAt: now,
          updatedAt: now,
        }));
        await insert(Offering, place._id, ON_SALE, (i) => ({
          _id: at(runs, i),
          courseId: at(courses, i),
          title: title(i),
          category: 'skill',
          facultyIds: [place.ownerId],
          credits: { theory: 0, practice: 0, project: 0 },
          modules: [{ _id: at(modules, i), title: 'Module 1', order: 0 }],
          status: 'active',
          createdAt: now,
          updatedAt: now,
        }));
        await insert(Lesson, place._id, ON_SALE * LESSONS, (n) => ({
          offeringId: at(runs, Math.floor(n / LESSONS)),
          moduleId: at(modules, Math.floor(n / LESSONS)),
          order: n % LESSONS,
          kind: 'link',
          title: `Lesson ${(n % LESSONS) + 1}`,
          url: 'https://example.org/lesson',
          published: true,
          preview: false,
          createdAt: now,
          updatedAt: now,
        }));
        await insert(Listing, place._id, ON_SALE, (i) => ({
          _id: at(listings, i),
          item: 'course',
          itemId: at(courses, i),
          courseId: at(courses, i),
          offeringId: at(runs, i),
          slug: at(slugs, i),
          title: title(i),
          summary: 'Short lessons with solved problems, one idea at a time.',
          pricing: i === 0 ? 'free' : 'paid',
          price: i === 0 ? 0 : 19_900 + i * 10_000,
          access: { kind: 'always' },
          status: 'published',
          publishedAt: daysAgo((w * ON_SALE + i) % 300),
          workspaceActive: true,
          ratingCount: REVIEWS,
          ratingSum: REVIEWS * 4,
          ratingAvg: 4,
          createdAt: now,
          updatedAt: now,
        }));
        await insert(Review, place._id, ON_SALE * REVIEWS, (n) => ({
          listingId: at(listings, Math.floor(n / REVIEWS)),
          userId: new Types.ObjectId(),
          orderId: new Types.ObjectId(),
          name: `Load learner ${n + 1}`,
          rating: 4,
          text: 'Clear lessons, and the solved problems helped.',
          status: 'published',
          reports: 0,
          postedAt: daysAgo(n % 60),
          createdAt: now,
          updatedAt: now,
        }));
      }
      const site = w % 2 === 0;
      if (site && !(await Site.exists({}))) {
        const newest = await Listing.find({}, { _id: 1 }).sort({ publishedAt: -1, _id: -1 }).lean();
        const config = defaultSiteConfig(
          `Load teacher ${w + 1}`,
          newest.map(({ _id }) => String(_id)),
        );
        await Site.create({ draft: config, published: config, on: true, publishedAt: now, updatedBy: place.ownerId });
      }
      for (const slug of slugs) {
        pages.push({ host: `${place.slug}.${new URL(env().APP_URL).hostname}`, slug, site });
      }
    });
  }
  writeFileSync('tests/load/.store.json', JSON.stringify(pages));
  console.log(`tests/load/.store.json: ${pages.length} pages on sale over ${places.length} workspaces`);
}
if (COLLEGE) {
  // Making classes queues work and marks screens as changed: these connections are let go, or this script would never end.
  await computeQueue().close();
  await Promise.all([redis().quit(), nearRedis().quit()]);
}
await mongoose.disconnect();
