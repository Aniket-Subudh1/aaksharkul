import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const viewer = vi.fn();
vi.mock('@/lib/auth/session', () => ({ getViewer: () => viewer() }));
const logError = vi.fn();
vi.mock('@/lib/log', () => ({ log: { error: logError } }));
const updateTag = vi.fn();
vi.mock('next/cache', () => ({ refresh: vi.fn(), updateTag }));
vi.mock('@/lib/queue', () => ({ redis: () => ({}), nearRedis: () => ({}) }));
const countFailure = vi.fn(async () => {});
vi.mock('@/lib/failures', () => ({ countFailure }));

const WS = '64b000000000000000000001';
// A viewer as lib/auth/session reads one (M19): the workspace they are in and what their roles let them do there.
const person = (permissions: string[], workspace: string | null = WS) => ({
  id: '7',
  name: 'F',
  email: 'u@x.in',
  workspace: workspace && { id: workspace, slug: 'w', name: 'W', kind: 'individual', modules: ['core'] },
  membership: workspace && { id: '9', candidate: false, scope: { schoolIds: [], departmentIds: [], batchIds: [] } },
  permissions: new Set(permissions),
});

describe('action()', () => {
  it('rejects anonymous, a missing permission and invalid input before running', async () => {
    const { action } = await import('@/lib/action');
    const run = vi.fn(async () => 'ran');
    const act = action({ input: z.object({ title: z.string().min(3) }), can: 'tests.create' }, run);

    viewer.mockResolvedValueOnce(null);
    expect(await act({ title: 'abc' })).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    viewer.mockResolvedValueOnce(person(['meetings.host']));
    expect(await act({ title: 'abc' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    viewer.mockResolvedValueOnce(person(['tests.create']));
    const fd = new FormData();
    fd.set('title', 'x');
    expect(await act(fd)).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { title: [expect.any(String)] },
    });
    expect(run).not.toHaveBeenCalled();
    viewer.mockResolvedValueOnce(person(['tests.create']));
    expect(await act({ title: 'abcd' })).toEqual({ ok: true, data: 'ran' });
  });

  it("runs a member's work in their workspace, and an account's without one", async () => {
    const { action } = await import('@/lib/action');
    const { scopeOrNull } = await import('@/lib/tenancy');
    const member = action({ input: z.object({}), can: 'member' }, async () => scopeOrNull());
    const account = action({ input: z.object({}), can: 'account' }, async () => 'ran');

    viewer.mockResolvedValueOnce(person([]));
    expect(await member({})).toEqual({ ok: true, data: { workspaceId: WS, userId: '7' } });
    // Without a workspace only an account's own actions run.
    viewer.mockResolvedValueOnce(person([], null));
    expect(await member({})).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    viewer.mockResolvedValueOnce(person([], null));
    expect(await account({})).toEqual({ ok: true, data: 'ran' });
  });

  // M19 (J6): the page a form sits in was opened in one workspace; the person has since gone to another.
  it("refuses a form of another workspace's tab, and never hands the tab's workspace to the action", async () => {
    const { action } = await import('@/lib/action');
    const run = vi.fn(async (input: unknown) => input);
    const act = action({ input: z.looseObject({}), can: 'member' }, run);
    const from = (workspace: string) => {
      const fd = new FormData();
      fd.set('title', 'abc');
      fd.set('$ws', workspace);
      return fd;
    };
    viewer.mockResolvedValueOnce(person([]));
    expect(await act(from('64b000000000000000000002'))).toEqual({
      ok: false,
      code: 'CONFLICT',
      message: 'This page belongs to another workspace. Reload it to continue.',
    });
    expect(run).not.toHaveBeenCalled();
    viewer.mockResolvedValueOnce(person([]));
    expect(await act(from(WS))).toEqual({ ok: true, data: { title: 'abc' } });
    // What belongs to the account is the same in every workspace.
    const account = action({ input: z.object({}), can: 'account' }, async () => 'ran');
    viewer.mockResolvedValueOnce(person([]));
    expect(await account(from('64b000000000000000000002'))).toEqual({ ok: true, data: 'ran' });
  });

  it('tells the browser of whoever acts to drop the screens it holds, except from the mobile API', async () => {
    const { action, fromMobileApi } = await import('@/lib/action');
    const act = action({ input: z.object({}), can: 'member' }, async () => 'ran');
    const faculty = person([]);

    updateTag.mockClear();
    viewer.mockResolvedValueOnce(faculty);
    await act({});
    expect(updateTag).toHaveBeenCalledExactlyOnceWith('screens:7');

    updateTag.mockClear();
    viewer.mockResolvedValueOnce(faculty);
    await fromMobileApi.run(true, () => act({}));
    expect(updateTag).not.toHaveBeenCalled();
  });

  // The work may read who the viewer is before it writes, and Next hands that read to the page that comes back with the
  // answer unless its tag was expired later.
  it('does so once the work is done, however it ends', async () => {
    const { action, platformAction } = await import('@/lib/action');
    const { AppError } = await import('@/lib/errors');
    const { redirect } = await import('next/navigation');
    const order: string[] = [];
    updateTag.mockImplementation((tag: string) => void order.push(tag));
    const ends = [
      () => 'done',
      () => {
        throw new AppError('CONFLICT', 'Taken.');
      },
      () => redirect('/home'),
    ];
    for (const end of ends) {
      const run = async () => {
        order.push('work');
        return end();
      };
      for (const act of [action({ input: z.object({}), can: 'member' }, run), platformAction(z.object({}), run)]) {
        order.length = 0;
        viewer.mockResolvedValueOnce({ ...person([]), platformRoles: ['superadmin'] });
        await act({}).catch(() => 'a redirect is thrown');
        expect(order).toEqual(['work', 'screens:7']);
      }
    }
    updateTag.mockReset();
  });

  it('maps thrown errors to results without leaking the exception', async () => {
    const { publicAction } = await import('@/lib/action');
    const { AppError } = await import('@/lib/errors');
    const act = publicAction(z.object({ n: z.coerce.number() }), async ({ n }) => {
      if (n === 1) throw new AppError('RATE_LIMITED', 'Slow down.');
      if (n === 2) throw new Error('database password in message');
      return n;
    });

    expect(await act({ n: 1 })).toEqual({ ok: false, code: 'RATE_LIMITED', message: 'Slow down.' });
    const failed = await act({ n: 2 });
    expect(failed).toMatchObject({ ok: false, code: 'INTERNAL' });
    expect(JSON.stringify(failed)).not.toContain('database password');
    expect(logError).toHaveBeenCalledOnce();
    expect(countFailure).toHaveBeenCalledOnce();
    expect(await act({ n: 3 })).toEqual({ ok: true, data: 3 });
  });
});
