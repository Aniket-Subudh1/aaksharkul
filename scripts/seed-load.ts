import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { sealData } from 'iron-session';
import mongoose, { Types } from 'mongoose';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { Attendance } from '@/lib/models/attendance';
import { AuditLog } from '@/lib/models/audit-log';
import { Enrollment } from '@/lib/models/enrollment';
import { InternalMark } from '@/lib/models/internal-mark';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { LiveSession } from '@/lib/models/live-session';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { User } from '@/lib/models/user';

// M18 T6 (M11 T2.1, 10 §1): the volume the capacity targets name, for query plans and the k6 scripts in tests/load.
// Run it after `scripts/seed.ts --e2e`, on a local database whose name ends in `_load`, and nowhere else: it adds
// 30,000 students, 300 classes of the seeded courses with eight lessons each, five enrolments a student, and the rows
// that grow with students (internal marks, notifications, lesson progress, attendance at four finished classes, an
// audit trail). With `--sessions <n>` it also writes the session cookies of the first n students to
// tests/load/.sessions.json, which the k6 scripts sign in with. None of this is real data.
const { values } = parseArgs({ options: { students: { type: 'string' }, sessions: { type: 'string' } } });
const STUDENTS = Number(values.students ?? 30_000);
const SESSIONS = Number(values.sessions ?? 0);
const PER_STUDENT = 5;
const CLASS_SIZE = 500;
const LESSONS = 8;
const CLASSES_HELD = 4;
const CHUNK = 5_000;

const target = new URL(env().MONGODB_URI);
const name = target.pathname.replace(/^\//, '');
if (!['localhost', '127.0.0.1'].includes(target.hostname) || !name.endsWith('_load')) {
  console.error(`Refusing to add load data to ${target.hostname}/${name}: it must be a local database named *_load.`);
  process.exit(1);
}

type Row = Record<string, unknown>;
// What every model offers that this script uses, so one function serves them all.
type Target = {
  validate(doc: Row): Promise<unknown>;
  collection: { collectionName: string; insertMany(docs: Row[], options: { ordered: boolean }): Promise<unknown> };
};

// One document of each kind is checked against its schema before the rest go in unvalidated.
async function insert(model: Target, total: number, make: (i: number) => Row): Promise<void> {
  await model.validate(make(0));
  for (let from = 0; from < total; from += CHUNK) {
    const docs = Array.from({ length: Math.min(CHUNK, total - from) }, (_, k) => make(from + k));
    await model.collection.insertMany(docs, { ordered: false });
  }
  console.log(`${model.collection.collectionName}: ${total}`);
}

await db();
const seeded = Boolean(await User.exists({ email: 'load0@load.test' }));
if (seeded && SESSIONS === 0) {
  console.error('This database already has the load data. Pass --sessions <n> to write session cookies again.');
  process.exit(1);
}
async function seed(): Promise<void> {
  const now = new Date();
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
  const [student, offerings, mark] = await Promise.all([
    User.findOne({ roles: 'student', status: 'active' }).lean(),
    Offering.find({ status: 'active' }).lean(),
    InternalMark.findOne({}).lean(),
  ]);
  if (!student || offerings.length === 0 || !mark) {
    console.error(
      'Run scripts/seed.ts --e2e on this database first: a student, an active offering and a marks row are needed.',
    );
    process.exit(1);
  }

  const studentIds = Array.from({ length: STUDENTS }, () => new Types.ObjectId());
  await insert(User, STUDENTS, (i) => ({
    ...student,
    _id: studentIds[i],
    name: `Load Student ${i}`,
    email: `load${i}@load.test`,
    rollNo: `LOAD${String(i).padStart(6, '0')}`,
    createdAt: now,
    updatedAt: now,
  }));

  const classCount = Math.ceil((STUDENTS * PER_STUDENT) / CLASS_SIZE);
  const classes = Array.from({ length: classCount }, (_, n) => {
    const fields = offerings[n % offerings.length];
    const modules = (fields.modules.length > 0 ? fields.modules : [{ title: 'Unit 1', order: 0 }]).map((m) => ({
      ...m,
      _id: new Types.ObjectId(),
    }));
    return { ...fields, _id: new Types.ObjectId(), section: `L${n}`, title: `${fields.title} · L${n}`, modules };
  });
  await insert(Offering, classCount, (n) => classes[n]);

  const lessonIds = classes.map(() => Array.from({ length: LESSONS }, () => new Types.ObjectId()));
  await insert(Lesson, classCount * LESSONS, (i) => {
    const n = Math.floor(i / LESSONS);
    const order = i % LESSONS;
    return {
      _id: lessonIds[n][order],
      offeringId: classes[n]._id,
      moduleId: classes[n].modules[0]._id,
      order,
      kind: 'video',
      title: `Lesson ${order + 1}`,
      published: true,
      durationSec: 600,
      createdAt: now,
      updatedAt: now,
    };
  });

  // Student i is in classes i, i+1, … (mod the count), so every class has the same number of students.
  const classOf = (i: number, k: number) => (i + k) % classCount;
  await insert(Enrollment, STUDENTS * PER_STUDENT, (j) => {
    const i = Math.floor(j / PER_STUDENT);
    return {
      offeringId: classes[classOf(i, j % PER_STUDENT)]._id,
      studentId: studentIds[i],
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
  });

  await insert(InternalMark, STUDENTS * PER_STUDENT, (j) => {
    const i = Math.floor(j / PER_STUDENT);
    return {
      ...mark,
      _id: new Types.ObjectId(),
      offeringId: classes[classOf(i, j % PER_STUDENT)]._id,
      studentId: studentIds[i],
    };
  });

  await insert(Notification, STUDENTS * 10, (j) => ({
    userId: studentIds[Math.floor(j / 10)],
    kind: 'live.scheduled',
    title: `Class ${j % 10} is scheduled`,
    href: '/home',
    readAt: j % 10 < 7 ? daysAgo(j % 10) : null,
    expiresAt: new Date(now.getTime() + 90 * 86_400_000),
    createdAt: daysAgo(j % 30),
    updatedAt: now,
  }));

  await insert(LessonProgress, STUDENTS * PER_STUDENT * 4, (j) => {
    const i = Math.floor(j / (PER_STUDENT * 4));
    const n = classOf(i, Math.floor(j / 4) % PER_STUDENT);
    const done = j % 4 < 2;
    return {
      lessonId: lessonIds[n][j % 4],
      offeringId: classes[n]._id,
      studentId: studentIds[i],
      watchedSec: done ? 600 : 240,
      progressPct: done ? 100 : 40,
      completedAt: done ? daysAgo(j % 20) : null,
      lastBeaconAt: daysAgo(j % 20),
      createdAt: now,
      updatedAt: now,
    };
  });

  const sessionIds = classes.map(() => Array.from({ length: CLASSES_HELD }, () => new Types.ObjectId()));
  await insert(LiveSession, classCount * CLASSES_HELD, (i) => {
    const n = Math.floor(i / CLASSES_HELD);
    const held = daysAgo(7 * ((i % CLASSES_HELD) + 1));
    return {
      _id: sessionIds[n][i % CLASSES_HELD],
      offeringId: classes[n]._id,
      kind: 'class',
      title: `Class ${(i % CLASSES_HELD) + 1}`,
      scheduledStart: held,
      scheduledEnd: new Date(held.getTime() + 3_600_000),
      startedAt: held,
      endedAt: new Date(held.getTime() + 3_600_000),
      finalizedAt: new Date(held.getTime() + 3_700_000),
      status: 'ended',
      roomName: `load-${n}-${i % CLASSES_HELD}`,
      attendanceMode: 'derived',
      createdBy: classes[n].facultyIds[0] ?? studentIds[0],
      createdAt: now,
      updatedAt: now,
    };
  });

  await insert(Attendance, STUDENTS * PER_STUDENT * CLASSES_HELD, (j) => {
    const i = Math.floor(j / (PER_STUDENT * CLASSES_HELD));
    const n = classOf(i, Math.floor(j / CLASSES_HELD) % PER_STUDENT);
    const present = (i + j) % 5 !== 0;
    return {
      sessionId: sessionIds[n][j % CLASSES_HELD],
      offeringId: classes[n]._id,
      studentId: studentIds[i],
      status: present ? 'present' : 'absent',
      source: 'derived',
      presenceSec: present ? 3_300 : 0,
      focusedSec: present ? 3_000 : 0,
      presence: [],
      createdAt: now,
      updatedAt: now,
    };
  });

  await insert(AuditLog, 200_000, (j) => ({
    at: daysAgo(j % 60),
    actorId: classes[j % classCount].facultyIds[0] ?? studentIds[0],
    action: 'lesson.updated',
    entity: 'offering',
    entityId: classes[j % classCount]._id,
    offeringId: classes[j % classCount]._id,
  }));
}
if (!seeded) await seed();

if (SESSIONS > 0) {
  // Read back, not carried over from the inserts, so the cookies can be written again when they have run out.
  const students = await User.find({ email: /^load\d+@load\.test$/ }, { sessionVersion: 1 })
    .sort({ rollNo: 1 })
    .limit(SESSIONS)
    .lean();
  const enrolments = await Enrollment.find(
    { studentId: { $in: students.map((u) => u._id) }, status: 'active' },
    { studentId: 1, offeringId: 1 },
  ).lean();
  const offeringsOf = Map.groupBy(enrolments, (e) => String(e.studentId));
  const videos = await Lesson.find(
    { offeringId: { $in: enrolments.map((e) => e.offeringId) }, order: 3 },
    { offeringId: 1 },
  ).lean();
  const videoOf = new Map(videos.map((l) => [String(l.offeringId), String(l._id)]));
  const sessions = await Promise.all(
    students.map(async (u) => {
      const offeringIds = (offeringsOf.get(String(u._id)) ?? []).map((e) => String(e.offeringId));
      return {
        cookie: await sealData(
          { uid: String(u._id), sv: u.sessionVersion },
          { password: env().SESSION_PASSWORD, ttl: 60 * 60 * 12 },
        ),
        offeringIds,
        lessonId: videoOf.get(offeringIds[0]) ?? null,
      };
    }),
  );
  writeFileSync('tests/load/.sessions.json', JSON.stringify(sessions));
  console.log(`tests/load/.sessions.json: ${sessions.length} sessions, good for 12 hours`);
}
await mongoose.disconnect();
