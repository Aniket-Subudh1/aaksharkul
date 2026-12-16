import { beforeAll, describe, expect, it } from 'vitest';
import { assessmentAccess, offeringAccess } from '@/lib/auth/access';
import { getViewer, renewAddressSession, session } from '@/lib/auth/session';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Workspace } from '@/lib/models/workspace';
import { withWorkspace } from '@/lib/tenancy';
import {
  addressHost,
  makeAssessment,
  makeOffering,
  makeUser,
  signInAs,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';
import { browser, MAIN_HOST } from '../next-request';

// M19 T7b (02 §8.5): a workspace's address names its workspace, and a session made there is a learner's, for that
// host alone.

const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };

async function signedIn() {
  const viewer = await getViewer();
  if (!viewer) throw new Error('nobody is signed in on this host');
  return viewer;
}
const HOUR = 3_600_000;
let slug = '';

beforeAll(async () => {
  await db();
  slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
});

describe('a session made on a workspace address', () => {
  it('is a learner of that workspace, holding no permission, whoever the person is', async () => {
    const owner = await makeUser({ presets: ['owner'] });
    await signInAtAddress(owner, slug);
    const viewer = await getViewer();
    expect(viewer?.workspace?.id).toBe(TEST_WORKSPACE_ID);
    expect(viewer?.learner).toBe(true);
    expect(viewer?.permissions.size).toBe(0);
    expect(viewer?.staffId).not.toBe(String(owner._id));
    expect(viewer?.membership?.roleNames).toEqual(['Owner']);
  });

  it('counts on no other host: neither the main site nor another address', async () => {
    const person = await makeUser();
    const theirs = await createWorkspaceFor(
      { id: String(person._id), name: person.name, email: person.email },
      'Another school',
    );
    await signInAtAddress(person, slug);
    expect(await getViewer()).not.toBeNull();
    browser.host = MAIN_HOST;
    expect(await getViewer()).toBeNull();
    browser.host = addressHost(theirs.slug);
    expect(await getViewer()).toBeNull();
  });

  it('is not made by the main site: a main-site session counts on no address', async () => {
    const person = await makeUser();
    await signInAs(person);
    expect(await getViewer()).not.toBeNull();
    browser.host = addressHost(slug);
    expect(await getViewer()).toBeNull();
  });

  it('needs an active membership of the workspace the address names', async () => {
    const owner = await makeUser();
    const theirs = await createWorkspaceFor(
      { id: String(owner._id), name: owner.name, email: owner.email },
      'Only mine',
    );
    await signInAtAddress(owner, slug);
    await withWorkspace(TEST_WORKSPACE_ID, () => Membership.deleteOne({ userId: owner._id }));
    expect(await getViewer()).toBeNull();
    await signInAtAddress(owner, theirs.slug);
    expect((await getViewer())?.workspace?.id).toBe(theirs.id);
    await Workspace.updateOne({ _id: theirs.id }, { $set: { status: 'suspended' } });
    expect(await getViewer()).toBeNull();
  });

  it('ends after 30 days, or 3 hours on a shared computer', async () => {
    const person = await makeUser();
    await signInAtAddress(person, slug, { at: Date.now() - 29 * 24 * HOUR });
    expect(await getViewer()).not.toBeNull();
    await signInAtAddress(person, slug, { at: Date.now() - 30 * 24 * HOUR - 1000 });
    expect(await getViewer()).toBeNull();
    await signInAtAddress(person, slug, { shared: true, at: Date.now() - 2 * HOUR });
    expect(await getViewer()).not.toBeNull();
    await signInAtAddress(person, slug, { shared: true, at: Date.now() - 3 * HOUR - 1000 });
    expect(await getViewer()).toBeNull();
  });

  it('is renewed when it is due, and not before', async () => {
    const person = await makeUser();
    const twoDays = Date.now() - 48 * HOUR;
    await signInAtAddress(person, slug, { at: twoDays });
    await renewAddressSession(Date.now());
    expect((await session()).at).toBeGreaterThan(Date.now() - 5_000);
    const fresh = (await session()).at;
    await renewAddressSession(Date.now());
    expect((await session()).at).toBe(fresh);
  });
});

describe('on their own students’ address, a teacher is a student', () => {
  it('teaches the course on the main site, and only learns it there', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const run = await makeOffering({ facultyIds: [teacher._id] });
    await signInAs(teacher);
    expect(await offeringAccess(await signedIn(), String(run._id))).toBe('teach');

    await signInAtAddress(teacher, slug);
    const there = await signedIn();
    await expect(offeringAccess(there, String(run._id))).rejects.toMatchObject(NOT_FOUND);
    await Enrollment.create({ offeringId: run._id, studentId: teacher._id, status: 'active' });
    expect(await offeringAccess(there, String(run._id))).toBe('learn');
  });

  it('does not own their standalone test there', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const test = await makeAssessment({ offeringId: null, ownerIds: [teacher._id] });
    await signInAs(teacher);
    expect((await assessmentAccess(await signedIn(), String(test._id))).access).toBe('manage');
    await signInAtAddress(teacher, slug);
    await expect(assessmentAccess(await signedIn(), String(test._id))).rejects.toMatchObject(NOT_FOUND);
  });
});
