import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { startAttempt, submitAttempt } from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { GET as hopStart } from '@/app/(auth)/hop/route';
import { GET as hopFinish } from '@/app/(auth)/hop/finish/route';
import { GET as hopIssue } from '@/app/(auth)/hop/issue/route';
import { GET as switchTo } from '@/app/(auth)/switch/route';
import { GET as githubBack } from '@/app/api/auth/github/callback/route';
import { getViewer, requireViewer, session, setWorkspace, signIn } from '@/lib/auth/session';
import { createToken } from '@/lib/auth/tokens';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { Submission } from '@/lib/models/submission';
import { TestGrant } from '@/lib/models/test-grant';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import { addressHost, makeAssessment, makeUser, newId, signInAtAddress, TEST_WORKSPACE_ID } from '../factories';
import { browser, MAIN_HOST, switchBrowser } from '../next-request';

// M19 T7b step 4 (LRN-06, §8.10, J12): the main site hands someone to a school's address in one step, and every link a
// student follows is on that address.

let slug = '';
let network = 0;

beforeAll(async () => {
  await db();
  slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
});

afterAll(async () => {
  await mailQueue().close();
});

afterEach(() => {
  vi.useRealTimers();
});

const get = (route: (request: Request) => Promise<Response>, path: string) =>
  route(new Request(`http://localhost:3000${path}`));
const target = (res: Response) => new URL(res.headers.get('location') ?? 'http://nowhere.test/');
const pathOf = (url: URL) => `${url.pathname}${url.search}`;

// One person's browser: a cookie jar per host, as a real browser keeps them.
function person() {
  const ip = `198.51.100.${++network}`;
  const jars = new Map<string, Map<string, string>>();
  return (host: string) => {
    const jar = jars.get(host) ?? new Map<string, string>();
    jars.set(host, jar);
    switchBrowser(jar, ip, host);
  };
}

// Signed in on the main site, as `signIn` (not the factory, which signs someone who only studies in at the address).
async function onMainSite(user: { _id: unknown; sessionVersion: number }, at: (host: string) => void) {
  at(MAIN_HOST);
  await signIn({ id: String(user._id), sessionVersion: user.sessionVersion });
}

async function studentOnlyAt(workspaceId: string) {
  const user = await makeUser({ presets: ['teacher'] });
  await withWorkspace(workspaceId, async () => {
    const student = await Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
    await Membership.create({
      userId: user._id,
      name: user.name,
      email: user.email,
      roleIds: student ? [student._id] : [],
      addedBy: user._id,
    });
  });
  return user;
}

// The three steps of §8.10; answers the token the main site issued, and where the address finally sent the person.
async function hop(at: (host: string) => void, to: string, next = '/courses') {
  at(addressHost(to));
  const start = await get(hopStart, `/hop?next=${encodeURIComponent(next)}`);
  expect(start.status).toBe(303);
  const issueAt = target(start);
  expect(issueAt.host).toBe(MAIN_HOST);
  at(MAIN_HOST);
  const issued = await get(hopIssue, pathOf(issueAt));
  const finishAt = target(issued);
  at(addressHost(to));
  return { issued, finishAt, finished: await get(hopFinish, pathOf(finishAt)) };
}

describe('the hop (§8.10)', () => {
  it('signs someone of the main site in at the address, as a learner, with nothing typed', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const at = person();
    await onMainSite(teacher, at);
    const { finishAt, finished } = await hop(at, slug);
    expect(finishAt.host).toBe(addressHost(slug));
    expect(finishAt.pathname).toBe('/hop/finish');
    expect(finished.status).toBe(303);
    expect(target(finished).href).toBe(`http://${addressHost(slug)}/courses`);
    expect(await getViewer()).toMatchObject({ id: String(teacher._id), learner: true, workspace: { slug } });
    // Already signed in there: straight on.
    expect(target(await get(hopStart, '/hop?next=%2Ftests')).href).toBe(`http://${addressHost(slug)}/tests`);
  });

  it('sends someone signed out on the main site to sign in there first, then back', async () => {
    const at = person();
    at(addressHost(slug));
    const start = await get(hopStart, '/hop');
    at(MAIN_HOST);
    const issued = await get(hopIssue, pathOf(target(start)));
    expect(pathOf(target(issued))).toMatch(/^\/login\?next=%2Fhop%2Fissue%3Fto%3D/);
  });

  it('refuses a token used twice, another browser’s, one for another address and one over a minute old', async () => {
    const other = await createWorkspaceFor(
      { id: String((await makeUser({ presets: ['owner'] }))._id), name: 'Owner', email: 'owner.hop@example.test' },
      'Hop school',
    );
    const teacher = await makeUser({ presets: ['teacher'] });
    await withWorkspace(other.id, async () => {
      const role = await Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
      await Membership.create({
        userId: teacher._id,
        name: teacher.name,
        email: teacher.email,
        roleIds: role ? [role._id] : [],
        addedBy: teacher._id,
      });
    });
    const toLogin = (res: Response, at: string) => expect(target(res).href).toBe(`http://${addressHost(at)}/login`);

    // Used once already: a second request that still holds the state (two at once) finds the token spent.
    const once = person();
    await onMainSite(teacher, once);
    once(addressHost(slug));
    const begin = await get(hopStart, '/hop');
    once(MAIN_HOST);
    const finishAt = target(await get(hopIssue, pathOf(target(begin))));
    once(addressHost(slug));
    const twin = new Map(browser.cookies);
    expect(target(await get(hopFinish, pathOf(finishAt))).pathname).toBe('/home');
    switchBrowser(twin, browser.ip, addressHost(slug));
    toLogin(await get(hopFinish, pathOf(finishAt)), slug);

    // Another browser: the link reaches someone who never started this hop.
    const mine = person();
    await onMainSite(teacher, mine);
    mine(addressHost(slug));
    const start = await get(hopStart, '/hop');
    mine(MAIN_HOST);
    const sent = target(await get(hopIssue, pathOf(target(start))));
    const victim = person();
    victim(addressHost(slug));
    toLogin(await get(hopFinish, pathOf(sent)), slug);
    expect(await getViewer()).toBeNull();

    // For another address: the token names the school it was issued for.
    const elsewhere = person();
    await onMainSite(teacher, elsewhere);
    elsewhere(addressHost(other.slug));
    const begun = await get(hopStart, '/hop');
    elsewhere(MAIN_HOST);
    const forOther = target(await get(hopIssue, pathOf(target(begun))));
    elsewhere(addressHost(slug));
    toLogin(await get(hopFinish, pathOf(forOther)), slug);

    // Over a minute old.
    const late = person();
    await onMainSite(teacher, late);
    late(addressHost(slug));
    const lateStart = await get(hopStart, '/hop');
    late(MAIN_HOST);
    const lateToken = target(await get(hopIssue, pathOf(target(lateStart))));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 61_000);
    late(addressHost(slug));
    toLogin(await get(hopFinish, pathOf(lateToken)), slug);
  });

  it('never issues for someone who is not a member, nor for an address nobody has', async () => {
    const stranger = await makeUser({ presets: ['teacher'] });
    const school = await createWorkspaceFor(
      { id: String((await makeUser({ presets: ['owner'] }))._id), name: 'Owner', email: 'owner.hop2@example.test' },
      'Closed hop school',
    );
    const at = person();
    await onMainSite(stranger, at);
    at(addressHost(school.slug));
    const start = await get(hopStart, '/hop');
    at(MAIN_HOST);
    const issued = target(await get(hopIssue, pathOf(target(start))));
    expect(issued.host).toBe(MAIN_HOST);
    expect(pathOf(issued)).toBe(`/not-a-member?w=${school.slug}`);

    const nowhere = target(await get(hopIssue, `/hop/issue?to=evil.example.com&state=${'a'.repeat(22)}`));
    expect(nowhere.host).toBe(MAIN_HOST);
    expect(nowhere.pathname).toBe('/not-a-member');
  });
});

describe('the main site is for people who work there', () => {
  it('gives someone who only studies no workspace, whatever their cookie names, and sends them to their schools', async () => {
    const learner = await makeUser();
    const at = person();
    await onMainSite(learner, at);
    await setWorkspace(TEST_WORKSPACE_ID);
    const viewer = await getViewer();
    expect(viewer?.workspace).toBeNull();
    await expect(requireViewer('member')).rejects.toMatchObject({ digest: expect.stringContaining(';/learning;') });
  });

  it('keeps someone who teaches in one school and studies in another where they teach', async () => {
    const school = await createWorkspaceFor(
      { id: String((await makeUser({ presets: ['owner'] }))._id), name: 'Owner', email: 'owner.hop3@example.test' },
      'Studied at',
    );
    const both = await studentOnlyAt(school.id);
    const at = person();
    await onMainSite(both, at);
    await setWorkspace(school.id);
    expect((await getViewer())?.workspace?.id).toBe(TEST_WORKSPACE_ID);
    // /switch to the school where they only study goes on to its address, through the hop.
    const switched = target(await get(switchTo, `/switch?w=${school.slug}&next=%2Fcourses`));
    expect(switched.href).toBe(`http://${addressHost(school.slug)}/hop?next=%2Fcourses`);
  });
});

describe('GitHub, linked from a school’s address', () => {
  it('passes the answer on to the address it was started at, and refuses it at another', async () => {
    const student = await makeUser();
    const state = await createToken({ uid: String(student._id), sv: student.sessionVersion, purpose: 'github', slug });
    switchBrowser(new Map(), '198.51.100.240', MAIN_HOST);
    const passed = target(await get(githubBack, `/api/auth/github/callback?code=abc&state=${state}`));
    expect(passed.host).toBe(addressHost(slug));
    expect(passed.pathname).toBe('/api/auth/github/callback');
    expect(passed.searchParams.get('code')).toBe('abc');
    switchBrowser(new Map(), '198.51.100.240', addressHost('another-school'));
    const refused = target(await get(githubBack, `/api/auth/github/callback?code=abc&state=${state}`));
    expect(refused.href).toBe(`http://${addressHost(slug)}/profile?github=failed`);
  });
});

describe('handing in on a shared computer (J13)', () => {
  it('signs the browser out and opens the sign-in, which says when the answers went in', async () => {
    const student = await makeUser();
    const right = newId();
    const test = await makeAssessment({
      offeringId: null,
      items: [
        {
          _id: newId(),
          type: 'mcq',
          prompt: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Pick B.' }] }] },
          maxMarks: 1,
          coIds: [],
          options: [
            { _id: newId(), text: 'A' },
            { _id: right, text: 'B' },
          ],
          answer: { optionId: right },
        },
      ],
      maxMarks: 1,
    });
    await TestGrant.create({ assessmentId: test._id, userId: student._id, linkId: newId(), grantedAt: new Date() });
    await signInAtAddress(student, slug, { shared: true });
    await expect(startAttempt({ assessmentId: String(test._id), agree: 'true' })).rejects.toMatchObject({
      digest: expect.stringContaining(`;/tests/${String(test._id)}/attempt;`),
    });
    const attempt = await Submission.findOne({ assessmentId: test._id, studentId: student._id }).lean();
    const handed = await submitAttempt({ submissionId: String(attempt?._id) });
    expect(handed).toEqual({ ok: true, data: { next: expect.stringMatching(/^\/login\?handed=\d+$/) } });
    expect(browser.cookies.size).toBe(0);
    expect(await getViewer()).toBeNull();
    expect((await session()).uid).toBeUndefined();
  });
});
