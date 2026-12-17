import { beforeAll, describe, expect, it } from 'vitest';
import { GET as switchTo } from '@/app/(auth)/switch/route';
import { getViewer } from '@/lib/auth/session';
import { createWorkspaceFor, getWorkspaceName } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { Membership } from '@/lib/models/membership';
import { Workspace } from '@/lib/models/workspace';
import { withWorkspace } from '@/lib/tenancy';
import { makeUser, signInAs } from '../factories';
import { switchBrowser } from '../next-request';

// M19 (§7.2, J6): entering a workspace by its address.

beforeAll(async () => {
  await db();
  await Workspace.syncIndexes();
});

const open = (query: string) => switchTo(new Request(`http://localhost:3000/switch?${query}`));
const location = (res: Response) =>
  new URL(res.headers.get('location') ?? '').pathname + new URL(res.headers.get('location') ?? '').search;

describe('/switch', () => {
  it('makes a member work in the workspace named and opens the page asked for', async () => {
    const user = await makeUser({ presets: ['teacher'] });
    const other = await createWorkspaceFor(
      { id: String(user._id), name: user.name, email: user.email },
      'Second place',
    );
    await signInAs(user);
    // The workspace made last is the one used last; the switch brings the test workspace back first.
    const first = await Workspace.findOne({ slug: { $regex: /^test-/ } }, { slug: 1 }).lean();
    const res = await open(`w=${first?.slug}&next=%2Fcourses`);
    expect(res.status).toBe(303);
    expect(location(res)).toBe('/courses');
    expect((await getViewer())?.workspace?.slug).toBe(first?.slug);

    const back = await open(`w=${other.slug}`);
    expect(location(back)).toBe('/home');
    expect((await getViewer())?.workspace?.id).toBe(other.id);
    const used = await withWorkspace(other.id, () =>
      Membership.findOne({ userId: user._id }, { lastUsedAt: 1 }).lean(),
    );
    expect(Date.now() - (used?.lastUsedAt?.getTime() ?? 0)).toBeLessThan(5_000);
  });

  it('tells someone who is not a member, and names only the workspace the link named', async () => {
    const owner = await makeUser();
    const theirs = await createWorkspaceFor(
      { id: String(owner._id), name: owner.name, email: owner.email },
      'Private club',
    );
    const stranger = await makeUser({ presets: ['teacher'] });
    await signInAs(stranger);
    const before = (await getViewer())?.workspace?.id;
    expect(location(await open(`w=${theirs.slug}`))).toBe(`/not-a-member?w=${theirs.slug}`);
    expect((await getViewer())?.workspace?.id).toBe(before);
    expect(await getWorkspaceName(theirs.slug)).toBe('Private club');
    expect(location(await open('w=no-such-place'))).toBe('/not-a-member?w=no-such-place');
    expect(await getWorkspaceName('no-such-place')).toBeNull();
  });

  it('sends a signed-out visitor to sign in first, and never to another site', async () => {
    switchBrowser(new Map());
    expect(location(await open('w=abc&next=%2Fcourses'))).toBe(
      `/login?next=${encodeURIComponent('/switch?w=abc&next=%2Fcourses')}`,
    );
    const user = await makeUser({ presets: ['teacher'] });
    await signInAs(user);
    const slug = (await Workspace.findOne({ slug: { $regex: /^test-/ } }, { slug: 1 }).lean())?.slug;
    expect(location(await open(`w=${slug}&next=%2F%2Fevil.example`))).toBe('/home');
  });

  // T7b: the switch is the main site's; at a workspace's address it hands the request over to it, unchanged.
  it('runs on the main site only', async () => {
    const student = await makeUser();
    await signInAs(student);
    const res = await open('w=elsewhere&next=%2Fcourses');
    expect(res.headers.get('location')).toBe('http://localhost:3000/switch?w=elsewhere&next=%2Fcourses');
  });
});
