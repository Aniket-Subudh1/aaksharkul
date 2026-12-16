import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const viewer = vi.fn();
const inWorkspace = vi.fn((fn: () => Promise<unknown>) => fn());
vi.mock('@/lib/auth/session', () => ({ getViewer: () => viewer(), inViewerWorkspace: inWorkspace }));
const logError = vi.fn();
vi.mock('@/lib/log', () => ({ log: { error: logError } }));
const updateTag = vi.fn();
vi.mock('next/cache', () => ({ refresh: vi.fn(), updateTag }));
vi.mock('@/lib/queue', () => ({ redis: () => ({}) }));

describe('action()', () => {
  it('rejects anonymous, wrong role and invalid input before running', async () => {
    const { action } = await import('@/lib/action');
    const run = vi.fn(async () => 'ran');
    const act = action({ input: z.object({ title: z.string().min(3) }), roles: ['faculty'] }, run);

    viewer.mockResolvedValueOnce(null);
    expect(await act({ title: 'abc' })).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    viewer.mockResolvedValueOnce({ id: '1', name: 'S', email: 'u@x.in', roles: ['student'] });
    expect(await act({ title: 'abc' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    viewer.mockResolvedValueOnce({ id: '1', name: 'F', email: 'u@x.in', roles: ['faculty'] });
    const fd = new FormData();
    fd.set('title', 'x');
    expect(await act(fd)).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { title: [expect.any(String)] },
    });
    expect(run).not.toHaveBeenCalled();
    viewer.mockResolvedValueOnce({ id: '1', name: 'F', email: 'u@x.in', roles: ['faculty'] });
    expect(await act({ title: 'abcd' })).toEqual({ ok: true, data: 'ran' });
    // M19: the work runs in the viewer's workspace, never before the checks.
    expect(inWorkspace).toHaveBeenCalledOnce();
  });

  it('tells the browser of whoever acts to drop the screens it holds, except from the mobile API', async () => {
    const { action, fromMobileApi } = await import('@/lib/action');
    const act = action({ input: z.object({}), roles: ['faculty'] }, async () => 'ran');
    const faculty = { id: '7', name: 'F', email: 'u@x.in', roles: ['faculty'] };

    updateTag.mockClear();
    viewer.mockResolvedValueOnce(faculty);
    await act({});
    expect(updateTag).toHaveBeenCalledExactlyOnceWith('screens:7');

    updateTag.mockClear();
    viewer.mockResolvedValueOnce(faculty);
    await fromMobileApi.run(true, () => act({}));
    expect(updateTag).not.toHaveBeenCalled();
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
    expect(await act({ n: 3 })).toEqual({ ok: true, data: 3 });
  });
});
