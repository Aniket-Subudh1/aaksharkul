import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { acrossWorkspaces, currentScope, NoWorkspace, scopeOrNull, withWorkspace } from './tenancy';

const A = '6b22cfebb9ae413251542c9a';
const B = '6b22cfebb9ae413251542c9b';

describe('the workspace in scope', () => {
  it('is the innermost withWorkspace, and acrossWorkspaces turns filtering off', async () => {
    await withWorkspace(A, async () => {
      expect(await currentScope()).toEqual({ workspaceId: A });
      await withWorkspace(B, async () => expect(await currentScope()).toEqual({ workspaceId: B }));
      await acrossWorkspaces(async () => expect(await currentScope()).toBe('across'));
      expect(await currentScope()).toEqual({ workspaceId: A });
    });
  });

  it('is nothing outside one: a query there fails', async () => {
    expect(await scopeOrNull()).toBeNull();
    await expect(currentScope()).rejects.toBeInstanceOf(NoWorkspace);
  });

  it('refuses something that is not a workspace id', () => {
    expect(() => withWorkspace('not-an-id', async () => null)).toThrow(NoWorkspace);
  });

  // M19 T5: Next bundles the module once per layer (a page, a route handler, a cached function) while the models are
  // registered once; a model must see the scope any copy sets, or it asks the request again from inside its own read.
  it('is one for every copy of the module', async () => {
    vi.resetModules();
    const copy = await import('./tenancy');
    expect(copy.withWorkspace).not.toBe(withWorkspace);
    await withWorkspace(A, async () => expect(await copy.currentScope()).toEqual({ workspaceId: A }));
    await copy.acrossWorkspaces(async () => expect(await currentScope()).toBe('across'));
  });
});

// 02 §7.4: the escape is used only where the architecture allows it. A new place needs a line here and in 02 §7.4.
const ALLOWED: Record<string, readonly string[]> = {
  acrossWorkspaces: [
    'app/(auth)/t/[token]/actions.ts',
    'app/api/webhooks/github/route.ts',
    'app/api/webhooks/live/route.ts',
    'lib/auth/host.ts',
    'lib/auth/move.ts',
    'lib/data/activity.ts',
    'lib/data/bounces.ts',
    'lib/auth/session.ts',
    'lib/auth/sign-in.ts',
    'lib/data/join.ts',
    'lib/data/learning.ts',
    'lib/data/meetings.ts',
    'lib/data/notifications.ts',
    'lib/data/orders.ts',
    'lib/data/payouts.ts',
    'lib/data/platform-store.ts',
    'lib/data/platform.ts',
    'lib/data/purchases.ts',
    'lib/data/results.ts',
    'lib/data/store-public.ts',
    'lib/data/test-links.ts',
    'lib/data/workspaces.ts',
    'tests/factories.ts',
    'tests/integration/activity.test.ts',
    'tests/integration/run-models.test.ts',
    'tests/integration/store-models.test.ts',
    'tests/integration/tenancy.test.ts',
    'worker/jobs/ingest-sittings.ts',
    'worker/jobs/reminders.ts',
    'worker/jobs/store.ts',
  ],
  setFallbackWorkspace: [
    'tests/integration/isolation-routes.test.ts',
    'tests/integration/isolation.test.ts',
    'tests/setup.ts',
    'tests/integration/tenancy.test.ts',
  ],
};

describe('the one escape', () => {
  it.each(Object.keys(ALLOWED))('%s is called only in the allowed files', (name) => {
    const found = execFileSync('git', [
      'grep',
      '--untracked',
      '-l',
      '-F',
      `${name}(`,
      '--',
      'app',
      'lib',
      'worker',
      'scripts',
      'tests',
    ])
      .toString()
      .split('\n')
      .filter((f) => f && f !== 'lib/tenancy.ts' && f !== 'lib/tenancy.test.ts');
    expect(found.sort()).toEqual([...(ALLOWED[name] ?? [])].sort());
  });
});
