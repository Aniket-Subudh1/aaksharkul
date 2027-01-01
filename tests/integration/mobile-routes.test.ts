// M16b–M16e (MOB-04…07): the student app's course, live, assessment and account
// routes, called as the app calls them, with a bearer token and no cookie.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { POST as startAttempt } from '@/app/api/mobile/v1/assessments/[assessmentId]/attempts/route';
import { GET as attemptOf } from '@/app/api/mobile/v1/assessments/[assessmentId]/attempt/route';
import { GET as results } from '@/app/api/mobile/v1/assessments/[assessmentId]/results/route';
import { GET as assessmentPage } from '@/app/api/mobile/v1/assessments/[assessmentId]/route';
import { POST as signIn } from '@/app/api/mobile/v1/auth/sign-in/route';
import { GET as courseAssessments } from '@/app/api/mobile/v1/courses/[offeringId]/assessments/route';
import { POST as complete } from '@/app/api/mobile/v1/courses/[offeringId]/content/[lessonId]/complete/route';
import { GET as lessonOf } from '@/app/api/mobile/v1/courses/[offeringId]/content/[lessonId]/route';
import { GET as streamOf } from '@/app/api/mobile/v1/courses/[offeringId]/content/[lessonId]/stream/route';
import { GET as contentOf } from '@/app/api/mobile/v1/courses/[offeringId]/content/route';
import { GET as classPage } from '@/app/api/mobile/v1/courses/[offeringId]/live/[sessionId]/route';
import { GET as liveTab } from '@/app/api/mobile/v1/courses/[offeringId]/live/route';
import { GET as marks } from '@/app/api/mobile/v1/courses/[offeringId]/marks/route';
import { GET as plan } from '@/app/api/mobile/v1/courses/[offeringId]/plan/route';
import { GET as course } from '@/app/api/mobile/v1/courses/[offeringId]/route';
import { GET as courses } from '@/app/api/mobile/v1/courses/route';
import { GET as fileUrl } from '@/app/api/mobile/v1/files/url/route';
import { GET as home } from '@/app/api/mobile/v1/home/route';
import { POST as join } from '@/app/api/mobile/v1/live/[sessionId]/join/route';
import { POST as readOne } from '@/app/api/mobile/v1/notifications/[id]/read/route';
import { POST as readAll } from '@/app/api/mobile/v1/notifications/read-all/route';
import { GET as notifications } from '@/app/api/mobile/v1/notifications/route';
import { GET as unread } from '@/app/api/mobile/v1/notifications/unread-count/route';
import { GET as gradeSheets } from '@/app/api/mobile/v1/results/route';
import { PUT as saveAnswer } from '@/app/api/mobile/v1/submissions/[submissionId]/answers/[itemId]/route';
import { POST as submit } from '@/app/api/mobile/v1/submissions/[submissionId]/submit/route';
import { POST as upload } from '@/app/api/mobile/v1/uploads/route';
import { listMyOfferings } from '@/lib/data/classroom';
import { hashPassword } from '@/lib/auth/password';
import { openVideoTicket } from '@/lib/auth/tokens';
import { db } from '@/lib/db';
import { buildKey } from '@/lib/domain/uploads';
import { Assessment } from '@/lib/models/assessment';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { GradeSheet } from '@/lib/models/grade-sheet';
import { InternalMark } from '@/lib/models/internal-mark';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { LiveSession } from '@/lib/models/live-session';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Submission } from '@/lib/models/submission';
import { Term } from '@/lib/models/term';
import { mailQueue, redis } from '@/lib/queue';
import {
  enroll,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  TEST_WORKSPACE_ID,
} from '../factories';
import { browser, switchBrowser } from '../next-request';

const { presignUpload, presignDownload } = vi.hoisted(() => ({
  presignUpload: vi.fn(async (key: string) => `https://storage.test/put/${key}`),
  presignDownload: vi.fn(
    async (key: string, fileName: string) =>
      `https://storage.test/get/${key}?response-content-disposition=${encodeURIComponent(`attachment; filename="${fileName}"`)}`,
  ),
}));
vi.mock('@/lib/integrations/storage', () => ({ presignUpload, presignDownload, deleteObjects: vi.fn() }));
vi.mock('@/lib/integrations/live', () => ({
  joinToken: vi.fn(async ({ userId }: { userId: string }) => ({ serverUrl: 'wss://live.test', token: `t-${userId}` })),
  setHand: vi.fn(),
  tell: vi.fn(),
  recordingEnabled: () => false,
}));

const PASSWORD = 'correct-horse-1';
const MIN = 60_000;
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

let token = '';
const w = {
  studentId: new Types.ObjectId(),
  outsiderToken: '',
  offeringId: '',
  moduleId: newId(),
  docLessonId: '',
  videoKey: '',
  noteKey: '',
  videoLessonId: '',
  sessionId: '',
  aid: '',
  pickId: newId(),
  right: newId(),
};

// The app's call: a bearer token on the request, which the DAL's getViewer() reads through headers().
function call(as: string, path = '/', init: RequestInit = {}): Request {
  switchBrowser(new Map());
  browser.authorization = as ? `Bearer ${as}` : null;
  return new Request(`http://localhost/api/mobile/v1${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(as ? { authorization: `Bearer ${as}` } : {}) },
  });
}
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });
const json = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) });

async function tokenOf(email: string): Promise<string> {
  switchBrowser(new Map(), `192.0.2.${Math.floor(Math.random() * 200) + 1}`);
  const res = await signIn(new Request('http://localhost', json({ email, password: PASSWORD })));
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

beforeAll(async () => {
  await db();
  await Promise.all(
    [Assessment, Course, Enrollment, Lesson, LessonProgress, LiveSession, Notification, Offering, Submission].map(
      async (m) => {
        await m.createCollection();
        await m.createIndexes();
      },
    ),
  );
  const passwordHash = await hashPassword(PASSWORD);
  const [student, outsider, faculty] = await Promise.all([
    makeUser({ email: 'app.student@example.test', passwordHash }),
    makeUser({ email: 'app.outsider@example.test', passwordHash }),
    makeUser({ presets: ['teacher'] }),
  ]);
  w.studentId = student._id;
  const c = await makeCourse({ objectives: ['Write C programs'] });
  const offering = await makeOffering({
    courseId: c._id,
    facultyIds: [faculty._id],
    credits: { theory: 3, practice: 0, project: 0 },
  });
  w.offeringId = String(offering._id);
  await Offering.updateOne(
    { _id: offering._id },
    { $push: { modules: { _id: w.moduleId, title: 'Unit 1', order: 1 } } },
  );
  await enroll(offering._id, student._id);
  w.videoKey = buildKey(
    TEST_WORKSPACE_ID,
    'lesson-video',
    w.offeringId,
    String(faculty._id),
    crypto.randomUUID(),
    'video/mp4',
  );
  w.noteKey = w.videoKey.replace('lesson-video', 'lesson-doc').replace('.mp4', '.pdf');
  const [video, reading] = await Lesson.create([
    {
      offeringId: offering._id,
      moduleId: w.moduleId,
      order: 1,
      kind: 'video',
      title: 'Lecture',
      fileKey: w.videoKey,
      fileName: 'lecture.mp4',
      contentType: 'video/mp4',
      size: 1_000,
      durationSec: 100,
      stream: { ladder: 'v1', status: 'ready', heights: [240, 360, 480] },
      attachments: [{ key: w.noteKey, fileName: 'notes.pdf', size: 5 }],
      published: true,
    },
    {
      offeringId: offering._id,
      moduleId: w.moduleId,
      order: 2,
      kind: 'link',
      title: 'Reading',
      url: 'https://example.test',
      published: true,
    },
  ]);
  w.videoLessonId = String(video._id);
  w.docLessonId = String(reading._id);
  const start = new Date(Date.now() - 10 * MIN);
  const sessionId = newId();
  await LiveSession.create({
    _id: sessionId,
    offeringId: offering._id,
    title: 'Pointers',
    scheduledStart: start,
    scheduledEnd: new Date(start.getTime() + 60 * MIN),
    status: 'live',
    startedAt: start,
    roomName: `ls-${sessionId}`,
    attendanceMode: 'derived',
    createdBy: faculty._id,
  });
  w.sessionId = String(sessionId);
  const a = await makeAssessment({
    offeringId: offering._id,
    maxMarks: 2,
    items: [
      {
        _id: w.pickId,
        type: 'mcq',
        prompt: doc('Pick one'),
        maxMarks: 2,
        options: [
          { _id: newId(), text: 'Wrong' },
          { _id: w.right, text: 'Right' },
        ],
        answer: { optionId: w.right },
        second: {
          first: 'en',
          language: 'hi',
          prompt: doc('एक चुनिए'),
          options: [{ optionId: w.right, text: 'सही' }],
        },
      },
    ],
  });
  w.aid = String(a._id);
  const expiresAt = new Date(Date.now() + 86_400_000);
  await Notification.create([
    {
      userId: student._id,
      kind: 'plan.published',
      title: 'Plan out',
      href: `/courses/${w.offeringId}/plan`,
      expiresAt,
    },
    { userId: student._id, kind: 'live.started', title: 'Live now', href: `/courses/${w.offeringId}/live`, expiresAt },
  ]);
  token = await tokenOf(student.email);
  w.outsiderToken = await tokenOf(outsider.email);
});

afterAll(async () => {
  await mailQueue().close();
  await redis().quit();
});

describe('without a token', () => {
  it('answers 401 in the app’s error shape', async () => {
    const res = await home(call(''));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ code: 'UNAUTHENTICATED', message: 'Please sign in again.' });
  });
});

describe('home and courses (M16b)', () => {
  it('gives the student their Home', async () => {
    const res = await home(call(token));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.summary.courses).toBe(1);
    expect(body.unread).toBe(2);
    expect(body.dueSoon.map((r: { id: string }) => r.id)).toContain(w.aid);
  });

  it('lists the student’s courses as the web does, with the status filter', async () => {
    const res = await courses(call(token, '/courses?page=1'));
    const body = await res.json();
    expect(body).toMatchObject({ page: 1, pageSize: 10, total: 1 });
    expect(body.items[0]).toMatchObject({
      id: w.offeringId,
      category: 'ugc',
      progress: { completed: 0, published: 2 },
    });
    expect((await (await courses(call(token, '/courses?status=completed'))).json()).total).toBe(0);
    // The filter is new and optional: the web's call without it is unchanged.
    await signInAs({ _id: w.studentId, sessionVersion: 1 });
    expect((await listMyOfferings(1, {})).total).toBe(1);
  });

  it('opens the course, with the web’s tabs, and hides it from a student not enrolled', async () => {
    const res = await course(call(token), params({ offeringId: w.offeringId }));
    expect(await res.json()).toMatchObject({
      id: w.offeringId,
      tabs: ['overview', 'content', 'plan', 'live', 'syllabus', 'outcomes', 'assessments', 'records', 'marks'],
    });
    const other = await course(call(w.outsiderToken), params({ offeringId: w.offeringId }));
    expect(other.status).toBe(404);
    expect((await course(call(token), params({ offeringId: 'not-an-id' }))).status).toBe(404);
  });

  it('answers 404 for a plan that is not published', async () => {
    expect((await plan(call(token), params({ offeringId: w.offeringId }))).status).toBe(404);
  });

  it('lists the lessons, opens one, and completes a link through the web’s action', async () => {
    const content = await (await contentOf(call(token), params({ offeringId: w.offeringId }))).json();
    expect(content.modules[0].lessons.map((l: { id: string }) => l.id)).toEqual([w.videoLessonId, w.docLessonId]);
    const lesson = await (
      await lessonOf(call(token), params({ offeringId: w.offeringId, lessonId: w.videoLessonId }))
    ).json();
    expect(lesson).toMatchObject({
      file: null,
      stream: { status: 'ready', heights: [240, 360, 480] },
      prev: null,
      next: { id: w.docLessonId, title: 'Reading' },
    });
    const done = await complete(
      call(token, '', { method: 'POST' }),
      params({ offeringId: w.offeringId, lessonId: w.docLessonId }),
    );
    expect(done.status).toBe(204);
    expect(
      await LessonProgress.exists({ lessonId: w.docLessonId, studentId: w.studentId, progressPct: 100 }),
    ).not.toBeNull();
    const video = await complete(
      call(token, '', { method: 'POST' }),
      params({ offeringId: w.offeringId, lessonId: w.videoLessonId }),
    );
    expect(video.status).toBe(400);
  });

  it('gives a video as an address that opens for this student alone, while it is ready (M22)', async () => {
    const at = params({ offeringId: w.offeringId, lessonId: w.videoLessonId });
    const answer = await (await streamOf(call(token), at)).json();
    expect(answer).toMatchObject({ heights: [240, 360, 480], devicesAtOnce: 2, playbackId: expect.any(String) });
    expect(answer.watermark).toContain(' · ');
    const url = new URL(answer.url);
    expect([url.origin, url.pathname]).toEqual(['http://localhost:3000', `/api/video/${w.videoLessonId}/master.m3u8`]);
    const ticket = await openVideoTicket(url.searchParams.get('t') ?? '');
    expect(ticket).toMatchObject({ purpose: 'video-start', lessonId: w.videoLessonId, pid: answer.playbackId });
    expect(ticket?.session).toMatchObject({ uid: String(w.studentId), ws: TEST_WORKSPACE_ID });

    expect((await streamOf(call(w.outsiderToken), at)).status).toBe(404);
    const reading = params({ offeringId: w.offeringId, lessonId: w.docLessonId });
    expect((await streamOf(call(token), reading)).status).toBe(404);
    await Lesson.updateOne({ _id: w.videoLessonId }, { $set: { 'stream.status': 'pending' } });
    expect((await streamOf(call(token), at)).status).toBe(404);
    await Lesson.updateOne({ _id: w.videoLessonId }, { $set: { 'stream.status': 'ready' } });
  });

  it('gives a file’s URL through the web’s download check, none to an outsider and none of a video', async () => {
    const ask = (from: string, key: string) => fileUrl(call(from, `/files/url?key=${encodeURIComponent(key)}`));
    const res = await ask(token, w.noteKey);
    expect(await res.json()).toMatchObject({ contentType: 'application/pdf', fileName: 'notes.pdf' });
    expect((await ask(w.outsiderToken, w.noteKey)).status).toBe(404);
    expect((await ask(token, w.videoKey)).status).toBe(404);
  });
});

describe('live (M16c)', () => {
  it('lists the class and joins it through the web’s room token', async () => {
    const tab = await (await liveTab(call(token, '/live'), params({ offeringId: w.offeringId }))).json();
    expect(tab.live.map((s: { id: string }) => s.id)).toEqual([w.sessionId]);
    const page = await (
      await classPage(call(token), params({ offeringId: w.offeringId, sessionId: w.sessionId }))
    ).json();
    expect(page).toMatchObject({ canJoin: true, removed: false, session: { id: w.sessionId, status: 'live' } });
    const res = await join(call(token, '', json({})), params({ sessionId: w.sessionId }));
    expect(await res.json()).toEqual({ serverUrl: 'wss://live.test', token: `t-${String(w.studentId)}` });
    expect((await join(call(w.outsiderToken, '', json({})), params({ sessionId: w.sessionId }))).status).toBe(404);
  });
});

describe('an assessment (M16d)', () => {
  it('lists it, starts, saves, hands in, and keeps the result back until it is published', async () => {
    const list = await (await courseAssessments(call(token, '/a'), params({ offeringId: w.offeringId }))).json();
    expect(list.items[0]).toMatchObject({ id: w.aid, offeringId: w.offeringId, mine: { status: 'not_started' } });
    // M23 (INS-05): a test on its own, given to the run, is among them without a course, as in the list of tests:
    // those not over yet, the first to open first.
    const own = await makeAssessment({
      offeringId: null,
      mode: 'written_test',
      opensAt: new Date(Date.now() + 3_600_000),
      closesAt: new Date(Date.now() + 86_400_000),
      givenTo: { batchIds: [new Types.ObjectId(w.offeringId)] },
    });
    const both = await (await courseAssessments(call(token, '/a'), params({ offeringId: w.offeringId }))).json();
    expect(both.items.map((item: { id: string; offeringId: string | null }) => [item.id, item.offeringId])).toEqual([
      [w.aid, w.offeringId],
      [String(own._id), null],
    ]);
    await Assessment.deleteOne({ _id: own._id });
    const lobby = await (await assessmentPage(call(token), params({ assessmentId: w.aid }))).json();
    expect(lobby).toMatchObject({ check: { action: 'start', reason: null }, hasResult: false });

    const started = await startAttempt(call(token, '', json({ agree: true })), params({ assessmentId: w.aid }));
    expect(started.status).toBe(200);
    const { submissionId } = (await started.json()) as { submissionId: string };
    const attempt = await (await attemptOf(call(token), params({ assessmentId: w.aid }))).json();
    expect(attempt).toMatchObject({ submissionId, offeringId: w.offeringId, serverNow: expect.any(String) });
    expect(JSON.stringify(attempt)).not.toContain('"answer"');
    const inHindi = { first: 'en', language: 'hi', template: null, texts: { [String(w.right)]: 'सही' } };
    expect(attempt.items[0].second).toEqual({ ...inHindi, prompt: doc('एक चुनिए') });

    const saved = await saveAnswer(
      call(token, '', {
        method: 'PUT',
        body: JSON.stringify({ answer: { type: 'mcq', optionId: String(w.right) }, spentSec: 5 }),
      }),
      params({ submissionId, itemId: String(w.pickId) }),
    );
    expect(await saved.json()).toEqual({ savedAt: expect.any(String) });

    const handedIn = await submit(call(token, '', { method: 'POST' }), params({ submissionId }));
    expect(await handedIn.json()).toEqual({ submittedAt: expect.any(String) });
    const again = await submit(call(token, '', { method: 'POST' }), params({ submissionId }));
    expect(again.status).toBe(409);
    expect((await results(call(token), params({ assessmentId: w.aid }))).status).toBe(404);
    expect((await Submission.findById(submissionId).lean())?.status).not.toBe('in_progress');
  });

  it('gives the result once it is out, with the code of a certificate that was earned (RES-06)', async () => {
    const attempt = await Submission.findOne({ assessmentId: w.aid, studentId: w.studentId }).lean();
    if (!attempt) throw new Error('The test before this one handed nothing in.');
    await Assessment.updateOne(
      { _id: w.aid },
      { $set: { status: 'results_published', results: { release: 'manual', certificateFromPct: 60, bands: [] } } },
    );
    const resultNow = async (total: number, certificateCode: string | null) => {
      await Submission.updateOne({ _id: attempt._id }, { $set: { status: 'graded', total, certificateCode } });
      return (await results(call(token), params({ assessmentId: w.aid }))).json();
    };
    // Earned and not made yet: the app asks for it, and then has its code.
    expect(await resultNow(2, null)).toMatchObject({
      pct: 100,
      certificateCode: null,
      files: { certificate: { state: 'ask' } },
    });
    expect(await resultNow(2, 'ABCDE-FGHJK')).toMatchObject({ certificateCode: 'ABCDE-FGHJK' });
    // A later change of marks took it below the threshold: no certificate, and no code to show.
    expect(await resultNow(1, 'ABCDE-FGHJK')).toMatchObject({
      pct: 50,
      certificateCode: null,
      files: { certificate: null },
    });
  });

  it('asks for an answer-file upload by attempt, and refuses another person’s attempt', async () => {
    const other = await makeAssessment({
      offeringId: new Types.ObjectId(w.offeringId),
      mode: 'assignment',
      maxMarks: 5,
    });
    const started = await startAttempt(
      call(token, '', json({ agree: true })),
      params({ assessmentId: String(other._id) }),
    );
    const { submissionId } = (await started.json()) as { submissionId: string };
    const body = {
      purpose: 'submission',
      contextId: submissionId,
      fileName: 'answer.pdf',
      contentType: 'application/pdf',
      size: 1000,
    };
    const res = await upload(call(token, '', json(body)));
    expect(await res.json()).toMatchObject({
      method: 'PUT',
      key: expect.stringContaining(`submission/${String(other._id)}/`),
    });
    expect((await upload(call(w.outsiderToken, '', json(body)))).status).toBe(404);
  });
});

describe('marks and grade sheets (M16e, M24)', () => {
  it('gives the parts of theory by the names the class has for them, and nothing before it has any', async () => {
    const marksNow = async () => (await marks(call(token, ''), params({ offeringId: w.offeringId }))).json();
    await InternalMark.create({
      ...{ offeringId: w.offeringId, studentId: w.studentId, computedAt: new Date(), trend: 'insufficient' },
      parts: [{ component: 'theory', key: 'internal', marks: 28, max: 40, count: 2 }],
      ...{ components: { theory: 28 }, complete: true, internalPct: 70 },
    });
    expect(await marksNow()).toMatchObject({
      components: [{ key: 'theory', marks: 28, max: 40 }],
      parts: [{ key: 'internal', label: 'Internal assessment', marks: 28, max: 40, assessments: [] }],
      ...{ rubrics: [], internalPct: 70, complete: true },
    });
    const { policy } = (await Offering.findById(w.offeringId).lean()) ?? {};
    await Offering.updateOne({ _id: w.offeringId }, { $set: { policy: null } });
    expect(await marksNow()).toMatchObject({ components: [], parts: [], rubrics: [], internalPct: null, points: [] });
    await Offering.updateOne({ _id: w.offeringId }, { $set: { policy } });
  });

  it('says of nobody that they were absent who were not: an exam not held, or one they may not sit, gives 0', async () => {
    const component = (name: string, external: number | null, externalMax: number, absent = false) => ({
      ...{ component: name, internal: 40, internalMax: 100 - externalMax, external, externalMax, absent },
      marks: 40 + (external ?? 0),
    });
    const term = await Term.create({
      ...{ code: 'APP-1', name: 'Odd semester', academicYear: '2026-27' },
      ...{ startsOn: new Date('2026-07-01'), endsOn: new Date('2026-12-15') },
    });
    await GradeSheet.create({
      ...{ termId: term._id, studentId: w.studentId, programId: newId(), intakeId: newId(), computedAt: new Date() },
      ...{ status: 'published', publishedAt: new Date(), credits: 4, sgpa: 5 },
      rows: [
        {
          ...{
            offeringId: newId(),
            courseCode: 'CS101',
            courseTitle: 'C',
            credits: { theory: 3, practice: 1, project: 1 },
          },
          ...{ pct: 40, grade: 'P', gradePoint: 4 },
          components: [
            component('theory', null, 60, true),
            component('practice', null, 0),
            component('project', null, 50),
          ],
          below: [{ component: 'theory', on: 'exam', least: 21 }],
        },
      ],
    });
    const [sheet] = await (await gradeSheets(call(token, ''))).json();
    expect(sheet.rows).toHaveLength(1);
    // Its contract has no word for these two.
    expect(Object.keys(sheet)).not.toContain('university');
    expect(Object.keys(sheet.rows[0])).not.toContain('below');
    expect(sheet.rows[0].components).toMatchObject([
      { component: 'theory', external: null, externalMax: 60, absent: true },
      { component: 'practice', external: 0, externalMax: 0, absent: false },
      { component: 'project', external: 0, externalMax: 50, absent: false },
    ]);
  });
});

describe('notifications (M16e)', () => {
  it('lists, counts and marks them read, the student’s own only', async () => {
    const list = await (await notifications(call(token, '/n'))).json();
    expect(list.total).toBe(2);
    expect(await (await unread(call(token))).json()).toEqual({ count: 2 });
    const first = list.items[0].id as string;
    expect((await readOne(call(w.outsiderToken, '', { method: 'POST' }), params({ id: first }))).status).toBe(404);
    expect((await readOne(call(token, '', { method: 'POST' }), params({ id: first }))).status).toBe(204);
    expect(await (await unread(call(token))).json()).toEqual({ count: 1 });
    expect((await readAll(call(token, '', { method: 'POST' }))).status).toBe(204);
    expect(await (await unread(call(token))).json()).toEqual({ count: 0 });
  });
});
