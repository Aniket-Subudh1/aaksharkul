import { readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadViewer, setWorkspace, signIn } from '@/lib/auth/session';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { buildKey } from '@/lib/domain/uploads';
import { startMobileSession } from '@/lib/mobile/session';
import { Intake } from '@/lib/models/intake';
import { Lesson } from '@/lib/models/lesson';
import { LiveSession } from '@/lib/models/live-session';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Project } from '@/lib/models/project';
import { ProjectTask } from '@/lib/models/project-task';
import { Role } from '@/lib/models/role';
import { Submission } from '@/lib/models/submission';
import { Term } from '@/lib/models/term';
import { User } from '@/lib/models/user';
import { VideoPackage } from '@/lib/models/video-package';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue, redis } from '@/lib/queue';
import { MODULE_KEYS } from '@/lib/schemas/modules';
import { setFallbackWorkspace, withWorkspace } from '@/lib/tenancy';
import {
  enroll,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeProgram,
  makeUser,
  newId,
  paperFields,
  recordsOf,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';
import { browser, switchBrowser } from '../next-request';

// M26 P5 (LCH-01): every handler under app/api keeps two workspaces apart, as isolation.test.ts proves of every function
// of lib/data. The caller is the hardest one: a student of both, signed in at A, who asks for what is theirs in B by its
// true id. Each call is made with A's records too, so an answer of "not found" says something.

vi.mock('@/lib/integrations/storage', () => ({
  presignUpload: vi.fn(async (key: string) => `https://storage.test/put/${key}`),
  presignDownload: vi.fn(async (key: string) => `https://storage.test/get/${key}`),
  presignMany: vi.fn(async (keys: string[]) => keys.map((key) => `https://storage.test/get/${key}`)),
  startParts: vi.fn(async () => 'an-upload'),
}));
vi.mock('@/lib/integrations/live', () => ({
  joinToken: vi.fn(async ({ userId }: { userId: string }) => ({ serverUrl: 'wss://live.test', token: `t-${userId}` })),
  setHand: vi.fn(),
  tell: vi.fn(),
  recordingEnabled: () => false,
}));

const run = Date.now();
const HOUR = 3_600_000;
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
type Id = { _id: Types.ObjectId };

async function school(name: string, pupil: Id & { name: string; email: string }) {
  const email = `owner.${name}.${run}@example.test`;
  const owner = await User.create({ name: `${name} Owner`, email, status: 'active' });
  const made = await createWorkspaceFor(
    { id: String(owner._id), name: owner.name, email },
    `${name} ${run}`,
    'university',
  );
  await Workspace.updateOne({ _id: made.id }, { $set: { modules: [...MODULE_KEYS] } });
  return withWorkspace(made.id, async () => {
    const student = await Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
    await Membership.create({
      ...{ userId: pupil._id, name: pupil.name, email: pupil.email, rollNo: 'R001', addedBy: owner._id },
      roleIds: student ? [student._id] : [],
    });
    const teacher = await makeUser({ presets: ['teacher'] });
    const program = await makeProgram({ code: 'BTECH' });
    const intake = await Intake.create({ programId: program._id, name: '2025', startYear: 2025, status: 'active' });
    const term = await Term.create({
      ...{ code: '2026-ODD', name: 'Odd 2026', academicYear: '2026-27', status: 'current' },
      ...{ startsOn: new Date('2026-07-01'), endsOn: new Date('2027-06-30') },
    });
    const course = await makeCourse({ code: 'CS101', title: 'Programming' });
    const moduleId = newId();
    const offering = await makeOffering({
      ...{ courseId: course._id, termId: term._id, intakeId: intake._id, programId: program._id },
      ...{ facultyIds: [teacher._id], title: `CS101 of ${name}`, status: 'active' as const },
      ...{
        credits: { theory: 3, practice: 0, project: 1 },
        projectMode: 'tracker' as const,
        plan: { version: 1, publishedAt: new Date() },
      },
    });
    await Offering.updateOne(
      { _id: offering._id },
      { $push: { modules: { _id: moduleId, title: 'Unit 1', order: 1 } } },
    );
    await enroll(offering._id, pupil._id);
    const keyOf = (purpose: 'lesson-doc' | 'lesson-video', type: string) =>
      buildKey(made.id, purpose, String(offering._id), String(teacher._id), crypto.randomUUID(), type);
    const lesson = { offeringId: offering._id, moduleId, published: true, size: 1 };
    const fileKey = keyOf('lesson-doc', 'application/pdf');
    const notes = await Lesson.create({
      ...{ ...lesson, order: 1, kind: 'document', title: `Notes of ${name}`, fileKey, fileName: 'n.pdf' },
      contentType: 'application/pdf',
    });
    const videoKey = keyOf('lesson-video', 'video/mp4');
    const video = await Lesson.create({
      ...{ ...lesson, order: 2, kind: 'video', title: `Lecture of ${name}`, fileKey: videoKey, fileName: 'l.mp4' },
      ...{ contentType: 'video/mp4', durationSec: 60, stream: { ladder: 'v1', status: 'ready', heights: [240] } },
    });
    const rungs = [{ height: 240, init: 0, segments: [6] }];
    await VideoPackage.collection.insertOne({
      ...{
        workspaceId: offering.workspaceId,
        fileKey: videoKey,
        ladder: 'v1',
        prefix: `${videoKey.slice(0, -4)}-hls-v1/`,
      },
      ...{ master: '#EXTM3U', rungs, bytes: 1, createdAt: new Date(), updatedAt: new Date() },
    });
    const right = newId();
    const item = { _id: newId(), type: 'mcq', prompt: doc('Pick one.'), maxMarks: 2 };
    const items = [
      {
        ...item,
        options: [
          { _id: right, text: 'Yes' },
          { _id: newId(), text: 'No' },
        ],
        answer: { optionId: right },
      },
    ];
    const quiz = await makeAssessment({
      offeringId: offering._id,
      title: `Quiz of ${name}`,
      items,
      maxMarks: 2,
      createdBy: teacher._id,
    });
    const attempt = await Submission.create({
      ...{
        assessmentId: quiz._id,
        offeringId: offering._id,
        studentId: pupil._id,
        attemptNo: 1,
        status: 'in_progress',
      },
      ...{ startedAt: new Date(), deadlineAt: new Date(Date.now() + HOUR) },
      ...(await paperFields(quiz._id, items)),
    });
    // A test that is over, with this student's marks.
    const over = await makeAssessment({
      ...{ offeringId: offering._id, title: `Old quiz of ${name}`, items, maxMarks: 2, createdBy: teacher._id },
      ...{ status: 'results_published', resultsPublishedAt: new Date(), closesAt: new Date(Date.now() - HOUR) },
    });
    await Submission.create({
      ...{ assessmentId: over._id, offeringId: offering._id, studentId: pupil._id, attemptNo: 1, status: 'graded' },
      ...{ startedAt: new Date(), deadlineAt: new Date(), submittedAt: new Date(), total: 2 },
      ...(await paperFields(over._id, items)),
    });
    const sessionId = newId();
    const optionId = newId();
    const poll = {
      ...{
        _id: newId(),
        question: 'Clear?',
        options: [
          { _id: optionId, text: 'Yes' },
          { _id: newId(), text: 'No' },
        ],
      },
      ...{ showResults: true, status: 'open' as const, by: teacher._id, startedAt: new Date() },
    };
    const live = {
      ...{
        status: 'live' as const,
        attendanceMode: 'derived' as const,
        createdBy: teacher._id,
        startedAt: new Date(Date.now() - 60_000),
      },
      ...{ scheduledStart: new Date(Date.now() - 60_000), scheduledEnd: new Date(Date.now() + HOUR) },
    };
    const session = await LiveSession.create({
      ...{ ...live, _id: sessionId, offeringId: offering._id, title: `Class of ${name}`, polls: [poll] },
      roomName: `ls-${String(sessionId)}`,
    });
    const meetingId = newId();
    const meeting = await LiveSession.create({
      ...{
        ...live,
        _id: meetingId,
        kind: 'meeting' as const,
        title: `Meeting of ${name}`,
        roomName: `ls-${String(meetingId)}`,
      },
      meeting: { hostIds: [teacher._id], memberIds: [pupil._id] },
    });
    const project = await Project.create({
      ...{ offeringId: offering._id, title: `Bridge of ${name}`, mode: 'tracker', memberIds: [pupil._id] },
      ...{ guideId: teacher._id, startsOn: new Date(), dueOn: new Date(Date.now() + 24 * HOUR) },
    });
    const task = await ProjectTask.create({
      ...{ projectId: project._id, offeringId: offering._id, title: 'Draw it', assigneeId: pupil._id },
      ...{ dueAt: new Date(Date.now() + 24 * HOUR), createdBy: teacher._id },
    });
    return {
      ...{ id: made.id, slug: made.slug, name, owner, teacher, fileKey, optionId: String(optionId) },
      ...{ termId: String(term._id), intakeId: String(intake._id), offeringId: String(offering._id) },
      ...{
        docId: String(notes._id),
        videoId: String(video._id),
        assessmentId: String(quiz._id),
        overId: String(over._id),
      },
      ...{ submissionId: String(attempt._id), itemId: String(items[0]._id), sessionId: String(session._id) },
      ...{ pollId: String(poll._id), meetingId: String(meeting._id), projectId: String(project._id) },
      ...{ taskId: String(task._id) },
    };
  });
}
type School = Awaited<ReturnType<typeof school>>;

// What a call names: the parts of its path that are not the same for every route, its query and its body. `a` is what A
// answers with its own records; B's answer 404. `at` is who calls: the student with the app's token, the student or A's
// owner in a browser.
type Call = {
  at?: 'app' | 'student' | 'owner';
  a: number;
  path?: (s: School) => Record<string, string | string[]>;
  query?: (s: School) => Record<string, string>;
  body?: (s: School) => unknown;
  // Names no record: its answer is A's own, and holds nothing of B.
  list?: true;
};
const over = (s: School) => ({ assessmentId: s.overId });
type Entry = Call | { skip: string };
const list: Entry = { a: 200, list: true };
const own = 'the account’s own, in whatever workspace it is (mobile-api.test.ts, mobile-routes.test.ts)';
const doorway = 'before anyone is signed in: it opens a door and shows no record (mobile-api.test.ts, door.test.ts)';
const link = 'the link names its own workspace, whoever opens it (tests.test.ts, meetings.test.ts)';

const ROUTES: Record<string, Entry> = {
  'GET address/icon': { skip: 'the look of the workspace whose address asks, for anyone (workspace-brand.test.ts)' },
  'GET address/known': { skip: 'whether an address is some workspace’s, for the certificate (door.test.ts)' },
  'GET address/logo': { skip: 'the look of the workspace whose address asks, for anyone (workspace-brand.test.ts)' },
  'GET auth/github/callback': { skip: 'GitHub’s answer, for the account its sealed state names (profile.test.ts)' },
  'POST beacon': {
    at: 'student',
    a: 204,
    body: (s) => ({ kind: 'video', lessonId: s.videoId, ranges: [[0, 5]] }),
  },
  'GET covers/[listingId]': { skip: 'the picture of a page on sale, for anyone (store-public.test.ts)' },
  'GET exports/course-progress': { at: 'owner', a: 200, query: (s) => ({ offeringId: s.offeringId }) },
  // No course of the batch is locked, which is said only of a batch that is there.
  'GET exports/internal-marks': { at: 'owner', a: 400, query: (s) => ({ termId: s.termId, intakeId: s.intakeId }) },
  'GET files/[...key]': { at: 'student', a: 302, path: (s) => ({ key: s.fileKey.split('/') }) },
  'GET health': { skip: 'no record: whether the stores answer' },
  'GET health/platform': { skip: 'the platform’s own, with a key, and names no workspace (platform-health.test.ts)' },
  'GET mobile/v1/assessments/[assessmentId]': { a: 200 },
  'GET mobile/v1/assessments/[assessmentId]/attempt': { a: 200 },
  'POST mobile/v1/assessments/[assessmentId]/attempts': { a: 200, body: () => ({ agree: true }) },
  'GET mobile/v1/assessments/[assessmentId]/files': { a: 200, path: over },
  'POST mobile/v1/assessments/[assessmentId]/files': { a: 200, path: over, body: () => ({ kind: 'scorecard' }) },
  'GET mobile/v1/assessments/[assessmentId]/results': { a: 200, path: over },
  // Found, and not taken at the edge.
  'POST mobile/v1/assessments/[assessmentId]/ticket': { a: 409 },
  'POST mobile/v1/auth/code': { skip: doorway },
  'POST mobile/v1/auth/confirm': { skip: doorway },
  'POST mobile/v1/auth/forgot-password': { skip: doorway },
  'POST mobile/v1/auth/pin': { skip: doorway },
  'POST mobile/v1/auth/reset-password': { skip: doorway },
  'POST mobile/v1/auth/sign-in': { skip: doorway },
  'POST mobile/v1/auth/sign-out': { skip: own },
  'POST mobile/v1/beacon': { a: 204, body: (s) => ({ kind: 'video', lessonId: s.videoId, ranges: [[0, 5]] }) },
  'GET mobile/v1/courses': list,
  'GET mobile/v1/courses/[offeringId]': { a: 200 },
  'GET mobile/v1/courses/[offeringId]/assessments': { a: 200 },
  'GET mobile/v1/courses/[offeringId]/content': { a: 200 },
  'GET mobile/v1/courses/[offeringId]/content/[lessonId]': { a: 200 },
  'POST mobile/v1/courses/[offeringId]/content/[lessonId]/complete': { a: 204 },
  'GET mobile/v1/courses/[offeringId]/content/[lessonId]/stream': {
    a: 200,
    path: (s) => ({ lessonId: s.videoId }),
  },
  'GET mobile/v1/courses/[offeringId]/live': { a: 200 },
  'GET mobile/v1/courses/[offeringId]/live/[sessionId]': { a: 200 },
  'GET mobile/v1/courses/[offeringId]/marks': { a: 200 },
  'GET mobile/v1/courses/[offeringId]/outcomes': { a: 200 },
  'GET mobile/v1/courses/[offeringId]/overview': { a: 200 },
  'GET mobile/v1/courses/[offeringId]/plan': { a: 200 },
  'GET mobile/v1/courses/[offeringId]/projects': { a: 200 },
  'GET mobile/v1/courses/[offeringId]/projects/[projectId]': { a: 200 },
  'GET mobile/v1/courses/[offeringId]/syllabus': { a: 200 },
  'GET mobile/v1/files/url': { a: 200, query: (s) => ({ key: s.fileKey }) },
  'GET mobile/v1/home': list,
  'POST mobile/v1/live/[sessionId]/hand': { a: 204, body: () => ({ raised: true }) },
  'POST mobile/v1/live/[sessionId]/join': { a: 200 },
  'POST mobile/v1/live/[sessionId]/polls/[pollId]/answer': { a: 204, body: (s) => ({ optionId: s.optionId }) },
  'GET mobile/v1/live/[sessionId]/room': { a: 200 },
  'GET mobile/v1/me': { skip: own },
  'POST mobile/v1/me/devices': { skip: own },
  'DELETE mobile/v1/me/github': { skip: own },
  'POST mobile/v1/me/github/link': { skip: own },
  'POST mobile/v1/me/password': { skip: own },
  'POST mobile/v1/me/sign-out-everywhere': { skip: own },
  'POST mobile/v1/me/workspace': { skip: 'goes to another workspace the account learns in: its purpose' },
  'GET mobile/v1/meeting-links/[token]': { skip: link },
  'POST mobile/v1/meeting-links/[token]/join': { skip: link },
  'GET mobile/v1/meetings': list,
  'GET mobile/v1/meetings/[meetingId]': { a: 200 },
  'GET mobile/v1/notifications': { skip: own },
  'POST mobile/v1/notifications/[id]/read': { skip: own },
  'POST mobile/v1/notifications/read-all': { skip: own },
  'GET mobile/v1/notifications/unread-count': { skip: own },
  // Found, and a project that is not on GitHub.
  'POST mobile/v1/projects/[projectId]/repository': { a: 400, body: () => ({ fullName: 'riya/bridge' }) },
  'POST mobile/v1/projects/[projectId]/tasks/[taskId]/move': { a: 200, body: () => ({ status: 'in_progress' }) },
  'GET mobile/v1/results': list,
  'PUT mobile/v1/submissions/[submissionId]/answers/[itemId]': {
    a: 200,
    body: () => ({ answer: { type: 'mcq', optionId: null } }),
  },
  'PUT mobile/v1/submissions/[submissionId]/flags/[itemId]': { a: 204, body: () => ({ flagged: true }) },
  'POST mobile/v1/submissions/[submissionId]/proctor': {
    a: 200,
    body: () => ({ sessionId: crypto.randomUUID(), events: [] }),
  },
  // The attempt is found; its question is not one of code, it has no sections, and the file is not its photo.
  'POST mobile/v1/submissions/[submissionId]/run': {
    a: 400,
    body: (s) => ({ itemId: s.itemId, language: 'c', source: 'int main(){}' }),
  },
  'POST mobile/v1/submissions/[submissionId]/sections/[sectionId]/enter': {
    a: 409,
    path: () => ({ sectionId: String(newId()) }),
  },
  'POST mobile/v1/submissions/[submissionId]/snapshots': { a: 400, body: (s) => ({ key: s.fileKey }) },
  'GET mobile/v1/test-links/[token]': { skip: link },
  'POST mobile/v1/test-links/[token]/enter': { skip: link },
  'GET mobile/v1/tests': list,
  'POST mobile/v1/uploads': {
    a: 200,
    body: (s) => ({
      purpose: 'submission',
      contextId: s.submissionId,
      fileName: 'a.pdf',
      contentType: 'application/pdf',
      size: 9,
    }),
  },
  'GET reminders/[token]': { skip: 'the link of one membership’s own e-mail (reminders.test.ts)' },
  'POST reminders/[token]': { skip: 'the link of one membership’s own e-mail (reminders.test.ts)' },
  'POST uploads': {
    at: 'owner',
    a: 200,
    body: (s) => ({
      ...{ step: 'start', offeringId: s.offeringId, fileName: 'l.mp4', contentType: 'video/mp4', size: 9 },
      mark: 'a'.repeat(64),
    }),
  },
  'GET video/[lessonId]/[playlist]': {
    at: 'student',
    a: 200,
    path: (s) => ({ lessonId: s.videoId, playlist: 'master.m3u8' }),
    query: () => ({ p: crypto.randomUUID() }),
  },
  'GET video/[lessonId]/picture': { skip: 'the picture of a free preview, for anyone (store-public.test.ts)' },
  'POST video/playing': { skip: 'a playback by its own random id, and only whether it goes on (video-routes.test.ts)' },
  'POST webhooks/github': { skip: 'signed by GitHub, for the project whose repository it names (projects.test.ts)' },
  'POST webhooks/live': { skip: 'signed by the live engine, for the room it names (live.test.ts)' },
  'POST webhooks/mail': { skip: 'signed by the mail service, for an address wherever it is (mail-events.test.ts)' },
  'POST webhooks/payments': { skip: 'signed by the gateway, for the order it names (store-orders.test.ts)' },
  // Last: once it is handed in, nothing else of the attempt is open.
  'POST mobile/v1/submissions/[submissionId]/submit': { a: 200 },
};

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
type Handler = (request: Request, context: { params: Promise<Record<string, string | string[]>> }) => Promise<Response>;
const handlers = new Map<string, Handler>();
const routeFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? routeFiles(join(dir, entry.name))
      : entry.name === 'route.ts'
        ? [relative(resolve('app/api'), dir)]
        : [],
  );
const isHandler = (value: unknown): value is Handler => typeof value === 'function';

let A: School;
let B: School;
let pupil: Id & { name: string; email: string };
let token = '';
let before: Map<string, string>;

beforeAll(async () => {
  await db();
  for (const path of routeFiles(resolve('app/api'))) {
    const mod: Record<string, unknown> = await import(resolve('app/api', path, 'route.ts'));
    for (const method of METHODS) if (isHandler(mod[method])) handlers.set(`${method} ${path}`, mod[method]);
  }
  const email = `riya.${run}@example.test`;
  const account = await User.create({ name: 'Riya Both', email, status: 'active' });
  pupil = { _id: account._id, name: account.name, email };
  A = await school('Alpha', pupil);
  B = await school('Beta', pupil);
  setFallbackWorkspace(null);
  const viewer = await loadViewer(String(pupil._id), account.sessionVersion, { ws: A.id, learner: true });
  if (!viewer) throw new Error('no viewer');
  ({ token } = await startMobileSession({ id: String(pupil._id), sessionVersion: account.sessionVersion }, viewer));
  before = await recordsOf(B.id);
});

afterAll(async () => {
  setFallbackWorkspace(TEST_WORKSPACE_ID);
  await Promise.all([mailQueue().close(), computeQueue().close()]);
  await redis().quit();
});

async function ask(key: string, call: Call, of: School): Promise<{ status: number; body: string }> {
  const [method = '', path = ''] = key.split(' ');
  const handler = handlers.get(key);
  if (!handler) throw new Error(`${key} is gone`);
  switchBrowser(new Map());
  if ((call.at ?? 'app') === 'app') browser.authorization = `Bearer ${token}`;
  else if (call.at === 'student') await signInAtAddress({ _id: pupil._id, sessionVersion: 1 }, A.slug);
  else {
    await signIn({ id: String(A.owner._id), sessionVersion: 1 });
    await setWorkspace(A.id);
  }
  const url = new URL(`http://localhost/api/${path}`);
  for (const [name, value] of Object.entries(call.query?.(of) ?? {})) url.searchParams.set(name, value);
  const request = new Request(url, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(browser.authorization && { authorization: browser.authorization }),
    },
    ...(method !== 'GET' && { body: JSON.stringify(call.body?.(of) ?? {}) }),
  });
  const { offeringId, assessmentId, sessionId, submissionId, itemId, pollId, meetingId, projectId, taskId } = of;
  const named = { offeringId, assessmentId, sessionId, submissionId, itemId, pollId, meetingId, projectId, taskId };
  const params = Promise.resolve({ ...named, lessonId: of.docId, ...call.path?.(of) });
  // A browser's route may refuse as a page does, with notFound(), which Next answers as a 404.
  const answer = await handler(request, { params }).catch((error: unknown) => {
    if (error instanceof Error && 'digest' in error && error.digest === 'NEXT_HTTP_ERROR_FALLBACK;404')
      return new Response(null, { status: 404 });
    throw error;
  });
  return { status: answer.status, body: `${answer.headers.get('location') ?? ''} ${await answer.text()}` };
}

const calls = Object.entries(ROUTES).flatMap(([key, entry]) => ('skip' in entry ? [] : [{ key, call: entry }]));

describe('every handler under app/api stays in the caller’s workspace', () => {
  it('has an entry for each handler, and none for one that is gone', () => {
    expect([...handlers.keys()].filter((key) => !(key in ROUTES))).toEqual([]);
    expect(Object.keys(ROUTES).filter((key) => !handlers.has(key))).toEqual([]);
  });

  it('answers a student of both, at A, with nothing of B, though they ask for their own there by its id', async () => {
    const faults: string[] = [];
    for (const { key, call } of calls) {
      const { status, body } = await ask(key, call, B);
      const expected = call.list ? call.a : 404;
      if (status !== expected) faults.push(`${key}: ${status} ${body.slice(0, 160)}`);
      const shown = [...before.keys(), B.id].filter((ref) => body.includes(ref));
      if (shown.length > 0 || body.includes('Beta')) faults.push(`${key} showed ${shown.join(', ') || 'a name'} of B`);
    }
    expect(faults).toEqual([]);
  });

  it('answers the same calls with A’s records, so that not finding B’s means something', async () => {
    const faults: string[] = [];
    for (const { key, call } of calls) {
      const { status, body } = await ask(key, call, A);
      if (status !== call.a) faults.push(`${key}: ${status} ${body.slice(0, 200)}`);
    }
    expect(faults).toEqual([]);
  });

  it('changed nothing of B', async () => {
    const after = await recordsOf(B.id);
    expect(
      [...before].filter(([key, value]) => after.get(key) !== value).map(([, value]) => value.slice(0, 200)),
    ).toEqual([]);
    expect([...after.keys()].filter((key) => !before.has(key))).toEqual([]);
  });
});
