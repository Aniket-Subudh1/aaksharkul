import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canAtRun } from '@/lib/auth/access';
import { requireViewer } from '@/lib/auth/session';
import { getCourseSetup } from '@/lib/data/classroom';
import { db } from '@/lib/db';
import { Department } from '@/lib/models/department';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { PERMISSION_KEYS, type Permission } from '@/lib/schemas/permissions';
import { makeOffering, makeUser, signInAs, TEST_WORKSPACE_ID } from '../factories';

// M19 T10 (§15.2, WSP-05): every action names the permission it needs, and the gate holds. For each permission an
// action uses, a member whose only role gives exactly that one gets past exactly the actions gated by it; a role with
// only `store.sales`, which no action uses yet, and a test's candidate get past none. A head of department may manage
// courses in their department and not in another.

const GATE_REFUSED = 'You do not have access to this action.';

type Declared = { key: string; gate: string };

function actionFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    // `actions.ts`, and a section's own beside a page's (`site-actions.ts`).
    return entry.isDirectory() ? actionFiles(path) : /(?:^|-)actions\.ts$/.test(entry.name) ? [path] : [];
  });
}

// Each exported action and what it is wrapped in: `action({ … can: '<gate>' })`, `platformAction`, `publicAction`.
function declared(): Declared[] {
  return actionFiles(resolve('app')).flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    const starts = [...source.matchAll(/^export const (\w+) = (action|platformAction|publicAction)\(/gm)];
    return starts.map((match, i) => {
      const body = source.slice(match.index, starts[i + 1]?.index ?? source.length);
      const gate = match[2] === 'action' ? (/can:\s*'([a-z.]+)'/.exec(body)?.[1] ?? '?') : match[2];
      return { key: `${relative(resolve('app'), file)}#${match[1]}`, gate };
    });
  });
}

const actions = declared();
let modules: Map<string, Record<string, unknown>>;

beforeAll(async () => {
  await db();
  // The add-on is of no kind of workspace, so the tests' own has it here: a module that is off answers before a gate.
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $addToSet: { modules: 'site' } });
  modules = new Map(
    await Promise.all(
      [...new Set(actions.map((a) => a.key.split('#')[0] ?? ''))].map(
        async (file): Promise<[string, Record<string, unknown>]> => [file, await import(resolve('app', file))],
      ),
    ),
  );
});

afterAll(async () => {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'site' } });
  await mailQueue().close();
});

async function call(key: string): Promise<unknown> {
  const [file = '', name = ''] = key.split('#');
  const fn = modules.get(file)?.[name];
  if (typeof fn !== 'function') throw new Error(`${key} is not exported`);
  try {
    return await fn(new FormData());
  } catch (error) {
    return error;
  }
}

const refusedAtGate = (result: unknown) =>
  typeof result === 'object' &&
  result !== null &&
  'code' in result &&
  result.code === 'FORBIDDEN' &&
  'message' in result &&
  result.message === GATE_REFUSED;

async function memberWith(permission: Permission) {
  const person = await makeUser({ presets: [] });
  const role = await Role.create({
    name: `Only ${permission} ${person.id.slice(-6)}`,
    description: `Holds ${permission} alone`,
    permissions: [permission],
    createdBy: person._id,
  });
  await Membership.updateOne({ userId: person._id }, { $set: { roleIds: [role._id] } });
  return person;
}

// The actions behind a permission gate, and whether this viewer got past each one.
async function gates(): Promise<{ key: string; gate: string; passed: boolean }[]> {
  const gated = actions.filter(
    (a) => (PERMISSION_KEYS as readonly string[]).includes(a.gate) || a.gate === 'platformAction',
  );
  const out = [];
  for (const a of gated) out.push({ ...a, passed: !refusedAtGate(await call(a.key)) });
  return out;
}

describe('the gates of the actions', () => {
  it('reads a gate for every action', () => {
    expect(actions.length).toBeGreaterThan(100);
    expect(actions.filter((a) => a.gate === '?')).toEqual([]);
  });

  const used = [...new Set(actions.map((a) => a.gate))].filter((g): g is Permission =>
    (PERMISSION_KEYS as readonly string[]).includes(g),
  );
  for (const permission of [...used, 'store.sales' as const]) {
    it(`lets a member holding only ${permission} past exactly the actions gated by it`, async () => {
      await signInAs(await memberWith(permission));
      const results = await gates();
      expect(results.filter((r) => r.passed !== (r.gate === permission)).map((r) => `${r.key} (${r.gate})`)).toEqual(
        [],
      );
    });
  }

  it('lets a test’s candidate past none of them', async () => {
    await signInAs(await makeUser({ candidate: true }));
    expect((await requireViewer('member')).membership?.candidate).toBe(true);
    expect((await gates()).filter((r) => r.passed).map((r) => r.key)).toEqual([]);
  });
});

describe('a head of department', () => {
  it('manages the courses of their department and no other', async () => {
    const [own, other] = await Department.create([
      { code: 'HODOWN', name: 'Own department', status: 'active' },
      { code: 'HODOTHER', name: 'Another department', status: 'active' },
    ]);
    const mine = await makeOffering({ departmentId: own._id });
    const theirs = await makeOffering({ departmentId: other._id });
    await signInAs(await makeUser({ presets: ['hod'], departmentId: own._id }));
    const viewer = await requireViewer('member');
    expect(await canAtRun(viewer, 'courses.manage', mine)).toBe(true);
    expect(await canAtRun(viewer, 'courses.manage', theirs)).toBe(false);
    expect(await getCourseSetup(String(mine._id))).not.toBeNull();
    await expect(getCourseSetup(String(theirs._id))).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_HTTP_ERROR_FALLBACK;404$/),
    });
  });
});
