import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Types } from 'mongoose';
import { openLink } from '@/app/(auth)/t/[token]/actions';
import { login } from '@/app/(auth)/actions';
import { POST as openElsewhere } from '@/app/(app)/notifications/open/route';
import { POST as signInApp } from '@/app/api/mobile/v1/auth/sign-in/route';
import { GET as me } from '@/app/api/mobile/v1/me/route';
import { POST as moveApp } from '@/app/api/mobile/v1/me/workspace/route';
import { GET as appNotifications } from '@/app/api/mobile/v1/notifications/route';
import { hashPassword } from '@/lib/auth/password';
import { getViewer } from '@/lib/auth/session';
import { learnsAnywhere, listMySchools } from '@/lib/data/learning';
import {
  listMyNotifications,
  listRecentNotifications,
  readAllNotifications,
  unreadCount,
} from '@/lib/data/notifications';
import { createWorkspaceFor, enterWorkspace, landingOf, workspacesOf } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Role } from '@/lib/models/role';
import { TestGrant } from '@/lib/models/test-grant';
import { TestLink } from '@/lib/models/test-link';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue, redis } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import {
  enroll,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';
import { browser, switchBrowser } from '../next-request';

// M19 T7 (WSP-03, WSP-11, J6, J7): one account in two workspaces, A (the test workspace) and B.

const PASSWORD = 'correct-horse-1';
let b: { id: string; slug: string };
let aSlug: string;

// Adds an account to B with a preset, last used there before A unless the test says otherwise.
async function joinB(user: { _id: Types.ObjectId; name: string; email: string }, preset: 'student' | 'teacher') {
  await withWorkspace(b.id, async () => {
    const roles = await Role.find({ preset }, { _id: 1 }).lean();
    await Membership.create({
      userId: user._id,
      name: user.name,
      email: user.email,
      roleIds: roles.map((role) => role._id),
      addedBy: user._id,
      lastUsedAt: new Date(Date.now() - 60_000),
    });
  });
}

async function courseWith(userId: Types.ObjectId, title: string, lessons: number, completed: number) {
  const course = await makeCourse({ title });
  const offering = await makeOffering({ courseId: course._id, title });
  await enroll(offering._id, userId);
  const made = await Lesson.insertMany(
    Array.from({ length: lessons }, (_, i) => ({
      offeringId: offering._id,
      moduleId: newId(),
      title: `${title} ${i + 1}`,
      kind: 'link',
      order: i,
      published: true,
    })),
  );
  for (const lesson of made.slice(0, completed)) {
    await LessonProgress.create({
      lessonId: lesson._id,
      offeringId: offering._id,
      studentId: userId,
      progressPct: 100,
      completedAt: new Date(),
    });
  }
  return offering;
}

const notify = (userId: Types.ObjectId, title: string) =>
  Notification.create({
    userId,
    kind: 'plan.published',
    title,
    href: '/courses',
    expiresAt: new Date(Date.now() + 3_600_000),
  });

beforeAll(async () => {
  await db();
  await Promise.all([Workspace.syncIndexes(), Membership.syncIndexes()]);
  const owner = await makeUser({ presets: ['owner'] });
  b = await createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, 'Workspace B');
  aSlug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
});

beforeEach(() => switchBrowser(new Map(), `198.51.100.${Math.ceil(Math.random() * 250)}`));

afterAll(async () => {
  await mailQueue().close();
  await redis().quit();
});

describe('the workspaces of an account', () => {
  it('lists the one used last first, and leaves out of the switcher those it only learns in', async () => {
    const user = await makeUser({ presets: ['teacher'] });
    await joinB(user, 'student');
    const mine = await workspacesOf(String(user._id));
    expect(mine.map((w) => [w.slug, w.listed, w.learns, w.roles])).toEqual([
      [aSlug, true, false, ['Teacher']],
      [b.slug, false, true, ['Student']],
    ]);
    await enterWorkspace(String(user._id), b.slug);
    expect((await workspacesOf(String(user._id)))[0]?.slug).toBe(b.slug);
    await Workspace.updateOne({ _id: b.id }, { $set: { status: 'suspended' } });
    expect(await workspacesOf(String(user._id))).toHaveLength(1);
    await Workspace.updateOne({ _id: b.id }, { $set: { status: 'active' } });
  });

  it('starts sign-in in the one used last, which a switch in another browser does not move', async () => {
    const user = await makeUser({ presets: ['teacher'] });
    await joinB(user, 'teacher');
    await signInAs(user);
    expect((await getViewer())?.workspace?.slug).toBe(aSlug);
    await enterWorkspace(String(user._id), b.slug);
    expect((await getViewer())?.workspace?.slug).toBe(aSlug);
    await signInAs(user);
    expect((await getViewer())?.workspace?.slug).toBe(b.slug);
  });

  it('lands someone who only learns on My learning, and anyone else on Home', async () => {
    const student = await makeUser();
    await joinB(student, 'student');
    const both = await makeUser({ presets: ['teacher', 'student'] });
    expect(await landingOf(String(student._id))).toBe('/learning');
    expect(await landingOf(String(both._id))).toBe('/home');
    expect(await landingOf(String((await makeUser({ candidate: true }))._id))).toBe('/home');
    expect(await landingOf(String(newId()))).toBe('/home');
  });

  it('opens a page of a named workspace after sign-in as a page load', async () => {
    const user = await makeUser({ passwordHash: await hashPassword(PASSWORD) });
    const next = `/courses?w=${b.slug}`;
    expect(await login({ email: user.email, password: PASSWORD, next })).toEqual({ ok: true, data: { next } });
    await expect(login({ email: user.email, password: PASSWORD, next: '/courses' })).rejects.toMatchObject({
      digest: expect.stringContaining(';/courses;'),
    });
  });
});

// T7b (§7.5, J7): one card for each school, opening at its own address through the hop.
describe('My learning', () => {
  it('lists the schools a person studies at, the one used last first, with their first courses', async () => {
    const user = await makeUser();
    await joinB(user, 'student');
    await signInAs(user);
    expect(await learnsAnywhere()).toBe(false);
    expect(await listMySchools()).toEqual({
      onlyStudies: true,
      schools: [
        expect.objectContaining({ slug: aSlug, courses: [], more: 0 }),
        expect.objectContaining({ slug: b.slug, courses: [], more: 0 }),
      ],
    });

    await courseWith(user._id, 'Algebra', 2, 0);
    for (const title of ['Optics', 'Waves', 'Heat', 'Sound']) {
      await withWorkspace(b.id, () => courseWith(user._id, title, 1, 0));
    }
    // Not shown: a draft, a course dropped, and somebody else's.
    const draft = await courseWith(user._id, 'Draft', 1, 0);
    await draft.updateOne({ $set: { status: 'draft' } });
    const dropped = await courseWith(user._id, 'Dropped', 1, 0);
    await Enrollment.updateOne({ offeringId: dropped._id, studentId: user._id }, { $set: { status: 'dropped' } });
    await courseWith((await makeUser())._id, 'Not mine', 1, 0);

    expect(await learnsAnywhere()).toBe(true);
    const { schools } = await listMySchools();
    expect(schools).toEqual([
      expect.objectContaining({
        slug: aSlug,
        courses: ['Algebra'],
        more: 0,
        host: `${aSlug}.localhost:3000`,
        href: `http://${aSlug}.localhost:3000/hop`,
      }),
      expect.objectContaining({ slug: b.slug, courses: ['Sound', 'Heat', 'Waves'], more: 1 }),
    ]);

    // Removed from B: it goes from the list.
    await withWorkspace(b.id, () => Membership.updateOne({ userId: user._id }, { $set: { status: 'suspended' } }));
    expect((await listMySchools()).schools.map((s) => s.slug)).toEqual([aSlug]);
  });
});

describe('notifications', () => {
  it('come from every workspace, each opening in its own; the app sees only the one it is in', async () => {
    // T7b: the main site is for someone who works there; they teach and study in A.
    const user = await makeUser({ presets: ['teacher', 'student'], passwordHash: await hashPassword(PASSWORD) });
    await joinB(user, 'student');
    const here = await notify(user._id, 'In A');
    const there = await withWorkspace(b.id, () => notify(user._id, 'In B'));
    await signInAs(user);
    expect(await unreadCount()).toBe(2);
    const { rows, total } = await listMyNotifications(1);
    expect(total).toBe(2);
    expect(new Map(rows.map((r) => [r.title, r.workspace?.slug]))).toEqual(
      new Map([
        ['In A', undefined],
        ['In B', b.slug],
      ]),
    );

    const open = async (id: unknown) => {
      const body = new FormData();
      body.set('id', String(id));
      const res = await openElsewhere(
        new Request('http://localhost:3000/notifications/open', { method: 'POST', body }),
      );
      expect(res.status).toBe(303);
      return new URL(res.headers.get('location') ?? '').href.replace(/^https?:\/\/[^/]+/, '');
    };
    expect(await open(there._id)).toBe(`/switch?w=${b.slug}&next=%2Fcourses`);
    expect(await unreadCount()).toBe(1);
    // Somebody else's, or nothing: back to the list, and theirs stays unread.
    const other = await notify((await makeUser())._id, 'Not mine');
    expect(await open(other._id)).toBe('/notifications');
    expect((await Notification.findById(other._id).lean())?.readAt).toBeUndefined();

    const { token } = await (
      await signInApp(
        new Request('http://localhost', {
          method: 'POST',
          body: JSON.stringify({ email: user.email, password: PASSWORD }),
        }),
      )
    ).json();
    switchBrowser(new Map());
    browser.authorization = `Bearer ${token}`;
    const app = await appNotifications(
      new Request('http://localhost/n', { headers: { authorization: `Bearer ${token}` } }),
    );
    expect((await app.json()).items.map((n: { id: string }) => n.id)).toEqual([String(here._id)]);

    await signInAs(user);
    await readAllNotifications();
    expect(await unreadCount()).toBe(0);
  });

  // M20 (T18): the bell.
  it('show the newest eight in the bell with the number unread, and a ready video with its lesson', async () => {
    const user = await makeUser({ presets: ['teacher'] });
    await signInAs(user);
    expect(await listRecentNotifications()).toEqual({ rows: [], unread: 0 });
    const offering = await courseWith(user._id, 'Waves', 1, 0);
    const lesson = await Lesson.findOneAndUpdate(
      { offeringId: offering._id },
      { $set: { published: false } },
      { returnDocument: 'after' },
    ).lean();
    const ready = await notify(user._id, 'Past tense is ready to watch on phones.');
    await Notification.updateOne({ _id: ready._id }, { $set: { kind: 'video.ready', lessonId: lesson?._id } });
    const few = await listRecentNotifications();
    expect(few.unread).toBe(1);
    expect(few.rows[0].lesson).toEqual({
      id: String(lesson?._id),
      offeringId: String(offering._id),
      published: false,
    });
    // Each a second after the one before: two made in the same millisecond have no order.
    for (let i = 0; i < 9; i += 1) {
      const { _id } = await notify(user._id, `Plan ${i}`);
      await Notification.collection.updateOne({ _id }, { $set: { createdAt: new Date(Date.now() + i * 1_000) } });
    }
    const many = await listRecentNotifications();
    expect(many.rows.map((row) => row.title)).toEqual([8, 7, 6, 5, 4, 3, 2, 1].map((i) => `Plan ${i}`));
    expect(many.unread).toBe(10);

    expect((await listMyNotifications(1, { q: 'PAST tense' })).rows.map((row) => row.id)).toEqual([String(ready._id)]);
    expect((await listMyNotifications(1, { q: '.*' })).total).toBe(0);
    expect((await listMyNotifications(1, { kind: 'video.ready' })).total).toBe(1);
  });

  // T7b (LRN-03): a workspace's address shows nothing of another workspace.
  it('at a workspace’s address are that workspace’s only', async () => {
    const user = await makeUser();
    await joinB(user, 'student');
    const here = await notify(user._id, 'In A');
    await withWorkspace(b.id, () => notify(user._id, 'In B'));
    await signInAtAddress(user, aSlug);
    expect(await unreadCount()).toBe(1);
    expect((await listMyNotifications(1)).rows).toEqual([
      expect.objectContaining({ id: String(here._id), workspace: null }),
    ]);
    await readAllNotifications();
    expect(await withWorkspace(b.id, () => Notification.countDocuments({ userId: user._id, readAt: null }))).toBe(1);
  });
});

describe('a test link of another workspace', () => {
  // T7b: a link is answered at its test's workspace's address, never in the workspace someone is signed in to.
  it('is answered only at the address of the test’s workspace', async () => {
    const user = await makeUser({ presets: ['teacher'] });
    const token = `link-${String(newId())}`;
    const test = await withWorkspace(b.id, async () => {
      const made = await makeAssessment({ offeringId: null, title: 'Open test' });
      await TestLink.create({
        assessmentId: made._id,
        token,
        label: 'Everyone',
        audience: 'guests',
        createdBy: newId(),
        active: true,
      });
      return made;
    });
    await signInAs(user);
    expect((await getViewer())?.workspace?.slug).toBe(aSlug);
    expect(await openLink({ token })).toMatchObject({ code: 'NOT_FOUND' });
    await joinB(user, 'student');
    await signInAtAddress(user, b.slug);
    await expect(openLink({ token })).rejects.toMatchObject({
      digest: expect.stringContaining(`;/tests/${String(test._id)};`),
    });
    expect(
      await withWorkspace(b.id, () => TestGrant.exists({ assessmentId: test._id, userId: user._id })),
    ).not.toBeNull();
  });
});

describe('the app', () => {
  const call = (token: string, body?: unknown) =>
    new Request('http://localhost/api/mobile/v1', {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    });

  it('works in one workspace its token names, and moves to another with a new token', async () => {
    const user = await makeUser({ passwordHash: await hashPassword(PASSWORD) });
    await joinB(user, 'student');
    const signedIn = await (
      await signInApp(
        new Request('http://localhost', {
          method: 'POST',
          body: JSON.stringify({ email: user.email, password: PASSWORD }),
        }),
      )
    ).json();
    const names = [
      { slug: aSlug, name: expect.any(String) },
      { slug: b.slug, name: 'Workspace B' },
    ];
    expect(signedIn.user).toMatchObject({ workspace: { slug: aSlug }, workspaces: names });

    // A switch on the web leaves the app where it is.
    await enterWorkspace(String(user._id), b.slug);
    expect(await (await me(call(signedIn.token))).json()).toMatchObject({ workspace: { slug: aSlug } });

    browser.authorization = `Bearer ${signedIn.token}`;
    const refused = await moveApp(call(signedIn.token, { slug: 'no-such-place' }));
    expect(refused.status).toBe(404);
    const moved = await (await moveApp(call(signedIn.token, { slug: b.slug }))).json();
    expect(moved.user).toMatchObject({ workspace: { slug: b.slug } });
    expect((await me(call(signedIn.token))).status).toBe(401);
    browser.authorization = `Bearer ${moved.token}`;
    expect(await (await me(call(moved.token))).json()).toMatchObject({ workspace: { slug: b.slug } });

    // Out of B: the token for B ends with the membership.
    await withWorkspace(b.id, () => Membership.updateOne({ userId: user._id }, { $set: { status: 'suspended' } }));
    expect((await me(call(moved.token))).status).toBe(401);
  });

  it('signs a teacher in only where they learn', async () => {
    const user = await makeUser({ presets: ['teacher'], passwordHash: await hashPassword(PASSWORD) });
    await joinB(user, 'student');
    const { user: profile } = await (
      await signInApp(
        new Request('http://localhost', {
          method: 'POST',
          body: JSON.stringify({ email: user.email, password: PASSWORD }),
        }),
      )
    ).json();
    expect(profile).toMatchObject({ workspace: { slug: b.slug }, workspaces: [{ slug: b.slug }] });
  });
});
