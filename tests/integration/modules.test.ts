import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { addLessonNotes } from '@/app/(app)/courses/[offeringId]/content/actions';
import { scheduleSession } from '@/app/(app)/courses/[offeringId]/live/actions';
import { requestRecompute } from '@/app/(app)/courses/[offeringId]/marks/actions';
import { requestAttainment } from '@/app/(app)/courses/[offeringId]/outcomes/actions';
import { requestEngagement } from '@/app/(app)/courses/[offeringId]/people/actions';
import { savePlan } from '@/app/(app)/courses/[offeringId]/plan/actions';
import { saveProject } from '@/app/(app)/courses/[offeringId]/projects/actions';
import { suggestMarks } from '@/app/(app)/courses/[offeringId]/assessments/actions';
import { setEnrollmentStatus } from '@/app/(app)/courses/actions';
import { saveObjectives } from '@/app/(app)/catalog/actions';
import { findPeople, saveMeeting } from '@/app/(app)/meetings/actions';
import { openLink } from '@/app/(auth)/t/[token]/actions';
import { assessmentAccess, offeringAccess, roomAccess } from '@/lib/auth/access';
import { listOfferingAssessments, listTests } from '@/lib/data/assessments';
import { attainmentSettings } from '@/lib/data/attainment';
import { getOfferingAttainment } from '@/lib/data/attainment-views';
import { getCourseSetup, getPlanView, listMyOfferings } from '@/lib/data/classroom';
import { listContinueLearning } from '@/lib/data/content';
import { listCatalog } from '@/lib/data/courses';
import { getEngagementReport, getHomeEngagement } from '@/lib/data/engagement-views';
import { listSessions, listTodaysLiveSessions } from '@/lib/data/live';
import { getMarksSheet } from '@/lib/data/marks';
import { listMeetings, meetingWorkspaceOf } from '@/lib/data/meetings';
import { listProjects } from '@/lib/data/projects';
import { getSettingsPage } from '@/lib/data/settings';
import { getLinkLanding } from '@/lib/data/test-links';
import { db } from '@/lib/db';
import { LiveSession } from '@/lib/models/live-session';
import { TestLink } from '@/lib/models/test-link';
import { Workspace } from '@/lib/models/workspace';
import { forEachWorkspace } from '@/lib/queue';
import type { ModuleKey } from '@/lib/schemas/modules';
import { runInWorkspace } from '@/worker/gate';
import {
  enroll,
  form,
  makeAssessment,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  TEST_WORKSPACE_ID,
  viewerOf,
} from '../factories';

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const OFF = { ok: false, code: 'NOT_FOUND', message: 'This is not available in this workspace.' };

let stored: ModuleKey[] = [];

beforeAll(async () => {
  await db();
  stored = (await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1 }).lean())?.modules ?? [];
});

afterEach(async () => {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
});

const turnOff = (...keys: ModuleKey[]) =>
  Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored.filter((k) => !keys.includes(k)) } });

// A course with a teacher who is signed in and a student, and a test of the teacher's own.
async function world() {
  const teacher = await makeUser({ presets: ['teacher'] });
  const student = await makeUser({ presets: ['student'] });
  const offering = await makeOffering({ facultyIds: [teacher._id], status: 'active' });
  await enroll(offering._id, student._id);
  const quiz = await makeAssessment({ offeringId: offering._id, status: 'published', createdBy: teacher._id });
  const test = await makeAssessment({ offeringId: null, ownerIds: [teacher._id], createdBy: teacher._id });
  await signInAs(teacher);
  return { teacher, student, offering, offeringId: String(offering._id), quiz, test };
}

// M20 T4 (SMP-01): with a module off, its data functions answer "not found" (or nothing, where Home reads them), its
// actions say so before reading their input, and its jobs are skipped. Back on, everything returns.
describe('a workspace without a module', () => {
  it("keeps a teacher's courses on Home without engagement, with no one in the low band", async () => {
    const w = await world();
    await turnOff('engagement');
    expect(await getHomeEngagement()).toEqual({
      teaching: [{ id: w.offeringId, title: w.offering.title, students: 1, scored: 0, low: 0 }],
      department: [],
    });
  });

  it('has no courses: no run, no list, no course action, and none of the modules that need courses', async () => {
    const w = await world();
    await turnOff('courses');
    await expect(offeringAccess(await viewerOf(w.teacher), w.offeringId)).rejects.toThrow(NOT_FOUND);
    await expect(listMyOfferings(1, {})).rejects.toThrow(NOT_FOUND);
    // `assessments` is stored but has no effect without courses.
    await expect(listOfferingAssessments(w.offeringId, {}, 1)).rejects.toThrow(NOT_FOUND);
    expect(await setEnrollmentStatus(form({}))).toEqual(OFF);
    expect(await addLessonNotes(form({}))).toEqual(OFF);
    await signInAs(w.student);
    expect(await listContinueLearning()).toEqual([]);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
    expect(await offeringAccess(await viewerOf(w.student), w.offeringId)).toBe('learn');
  });

  it('has no live classes or meetings, and no link of a meeting leads anywhere', async () => {
    const w = await world();
    const session = await LiveSession.create({
      offeringId: w.offering._id,
      title: 'Pointers',
      scheduledStart: new Date(),
      scheduledEnd: new Date(Date.now() + 3_600_000),
      roomName: `ls-${String(newId())}`,
      attendanceMode: 'derived',
      createdBy: w.teacher._id,
    });
    expect(await meetingWorkspaceOf({ sessionId: String(session._id) })).toBe(TEST_WORKSPACE_ID);
    await turnOff('live');
    await expect(listSessions(w.offeringId, 1)).rejects.toThrow(NOT_FOUND);
    await expect(listMeetings(1, 1)).rejects.toThrow(NOT_FOUND);
    await expect(roomAccess(await viewerOf(w.teacher), String(session._id))).rejects.toThrow(NOT_FOUND);
    expect(await listTodaysLiveSessions()).toEqual([]);
    expect(await meetingWorkspaceOf({ sessionId: String(session._id) })).toBeNull();
    expect(await scheduleSession(form({}))).toEqual(OFF);
    expect(await saveMeeting(form({}))).toEqual(OFF);
    // The teaching assistants of a course are still found; whom to invite to a meeting is not.
    await signInAs(w.teacher);
    expect(await findPeople({ q: w.teacher.email, scope: 'faculty' })).toMatchObject({
      ok: true,
      data: [{ id: String(w.teacher._id) }],
    });
    expect(await findPeople({ q: w.teacher.email, scope: 'staff' })).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('keeps a course’s quizzes apart from tests on their own', async () => {
    const w = await world();
    await turnOff('assessments');
    // A viewer carries the modules read when it was made, once a request.
    const teacher = await viewerOf(w.teacher);
    await expect(assessmentAccess(teacher, String(w.quiz._id))).rejects.toThrow(NOT_FOUND);
    expect((await assessmentAccess(await viewerOf(w.teacher), String(w.test._id))).access).toBe('manage');
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
    await turnOff('tests');
    await expect(assessmentAccess(await viewerOf(w.teacher), String(w.test._id))).rejects.toThrow(NOT_FOUND);
    await expect(listTests('own', {}, 1)).rejects.toThrow(NOT_FOUND);
    expect((await assessmentAccess(await viewerOf(w.teacher), String(w.quiz._id))).access).toBe('manage');
  });

  it('opens no share link of a test without tests', async () => {
    const w = await world();
    const token = `tok${newId().toHexString()}`;
    await TestLink.create({
      assessmentId: w.test._id,
      token,
      label: 'Round 1',
      audience: 'guests',
      createdBy: newId(),
    });
    await turnOff('tests');
    await expect(getLinkLanding(token, undefined)).rejects.toThrow(NOT_FOUND);
  });

  // M20b: a class link of a course's quiz is of the course, not of tests.
  it('keeps a course’s class link where there are only courses, and loses it with quizzes', async () => {
    const w = await world();
    const [ofQuiz, ofTest] = [`tok${newId().toHexString()}`, `tok${newId().toHexString()}`];
    await TestLink.create([
      { assessmentId: w.quiz._id, token: ofQuiz, label: 'This class', audience: 'class', createdBy: newId() },
      { assessmentId: w.test._id, token: ofTest, label: 'Round 1', audience: 'guests', createdBy: newId() },
    ]);
    await turnOff('tests');
    expect((await getLinkLanding(ofQuiz, undefined)).test.title).toBe(w.quiz.title);
    await expect(getLinkLanding(ofTest, undefined)).rejects.toThrow(NOT_FOUND);
    // The student of the class goes through it to the quiz; the test's link is not valid.
    await signInAs(w.student);
    await expect(openLink({ token: ofQuiz })).rejects.toMatchObject({
      digest: expect.stringContaining(`/courses/${w.offeringId}/assessments/${String(w.quiz._id)}`),
    });
    expect(await openLink({ token: ofTest })).toMatchObject({ code: 'NOT_FOUND', message: 'This link is not valid.' });
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
    await turnOff('assessments');
    await expect(getLinkLanding(ofQuiz, undefined)).rejects.toThrow(NOT_FOUND);
    expect((await getLinkLanding(ofTest, undefined)).test.title).toBe(w.test.title);
    expect(await openLink({ token: ofQuiz })).toMatchObject({ code: 'NOT_FOUND', message: 'This link is not valid.' });
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
    await turnOff('courses');
    await expect(getLinkLanding(ofQuiz, undefined)).rejects.toThrow(NOT_FOUND);
  });

  it.each([
    ['evaluation', (w: World) => getMarksSheet(w.offeringId, {}, 1), requestRecompute],
    ['outcomes', (w: World) => getOfferingAttainment(w.offeringId), requestAttainment],
    ['projects', (w: World) => listProjects(w.offeringId), saveProject],
    [
      'engagement',
      // The report is for whoever reads reports; a teacher without that is sent home whatever the modules.
      async () => {
        await signInAs(await makeUser({ presets: ['admin'] }));
        return getEngagementReport({}, 1);
      },
      requestEngagement,
    ],
    ['structure', (w: World) => getPlanView(w.offeringId), savePlan],
  ] as const)('has no %s: its tab and its actions are not found', async (key, read, act) => {
    const w = await world();
    await turnOff(key);
    await expect(read(w)).rejects.toThrow(NOT_FOUND);
    expect(await act(form({}))).toEqual(OFF);
  });

  it('shows no catalogue or university checklist without the academic structure', async () => {
    const w = await world();
    await signInAs(await makeUser({ presets: ['admin'] }));
    await turnOff('structure');
    await expect(listCatalog(1, {})).rejects.toThrow(NOT_FOUND);
    expect(await saveObjectives(form({}))).toEqual(OFF);
    expect(await getCourseSetup(w.offeringId)).toBeNull();
  });

  it('leaves engagement off Home, and a settings section of a module that is off', async () => {
    await signInAs(await makeUser({ presets: ['admin'] }));
    await turnOff('engagement', 'outcomes');
    expect(await getHomeEngagement()).toEqual({ teaching: [], department: [] });
    await expect(getSettingsPage('attainment')).rejects.toThrow(NOT_FOUND);
    expect((await getSettingsPage('lessons')).key).toBe('lessons');
  });

  it('asks AI for nothing without AI help, whatever else is on', async () => {
    await world();
    await turnOff('ai');
    expect(await suggestMarks(form({}))).toEqual(OFF);
  });
});

type World = Awaited<ReturnType<typeof world>>;

describe('jobs of a module that is off', () => {
  const inTheWorkspace = { workspaceId: TEST_WORKSPACE_ID };

  it('are skipped without running, and run again once it is back', async () => {
    const work = vi.fn(async () => {
      await attainmentSettings();
    });
    await turnOff('outcomes');
    await runInWorkspace('attainment', inTheWorkspace, work);
    expect(work).not.toHaveBeenCalled();
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
    await runInWorkspace('attainment', inTheWorkspace, work);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('never stop the workspace’s own: mail goes out and snapshots are deleted on time', async () => {
    const work = vi.fn(async () => undefined);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: ['core'] } });
    await runInWorkspace('send', inTheWorkspace, work);
    await runInWorkspace('proctorRetention', inTheWorkspace, work);
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('send a sweep only to the workspaces that store its module', async () => {
    const visited = async (job: 'engagementNightly' | 'activityDay') => {
      const ids: string[] = [];
      await forEachWorkspace(job, async (id) => ids.push(id));
      return ids;
    };
    expect(await visited('engagementNightly')).toContain(TEST_WORKSPACE_ID);
    await turnOff('engagement');
    expect(await visited('engagementNightly')).not.toContain(TEST_WORKSPACE_ID);
    expect(await visited('activityDay')).toContain(TEST_WORKSPACE_ID);
  });
});
