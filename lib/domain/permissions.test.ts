import { describe, expect, it } from 'vitest';
import { KIND_MODULES, MODULE_KEYS } from '@/lib/schemas/modules';
import { PERMISSION_KEYS, PERMISSIONS, PRESET_KEYS, PRESETS, type PresetKey } from '@/lib/schemas/permissions';
import {
  covers,
  grantsOf,
  inScope,
  permissionGroups,
  permissionsOf,
  presetsOf,
  roleLine,
  visibleInSwitcher,
  type Holding,
} from './permissions';

const sorted = (set: ReadonlySet<string>) => [...set].sort();

describe('the permission and module lists', () => {
  it('has the 28 permissions of 01 §7.2, each in a module that exists', () => {
    expect(PERMISSION_KEYS).toHaveLength(28);
    for (const key of PERMISSION_KEYS) expect(MODULE_KEYS).toContain(PERMISSIONS[key].module);
  });

  it('starts every kind with core, and presets list only real permissions', () => {
    for (const modules of Object.values(KIND_MODULES)) expect(modules).toContain('core');
    for (const preset of Object.values(PRESETS)) {
      if (Array.isArray(preset.permissions)) for (const p of preset.permissions) expect(PERMISSION_KEYS).toContain(p);
    }
  });

  it('gives each kind its presets (01 §7.3)', () => {
    expect(presetsOf('individual')).toEqual(['owner', 'admin', 'teacher', 'assistant', 'student']);
    expect(presetsOf('institute')).toEqual([
      'owner',
      'admin',
      'teacher',
      'assistant',
      'student',
      'support',
      'content',
      'frontdesk',
      'accounts',
    ]);
    expect(presetsOf('university')).toEqual([
      'owner',
      'admin',
      'teacher',
      'assistant',
      'student',
      'support',
      'content',
      'frontdesk',
      'dean',
      'hod',
    ]);
  });
});

// M19 §10.2.
// M20b (AC-M20b-01): a workspace with only tests reads no role as teaching courses.
describe('roleLine', () => {
  const both = KIND_MODULES.individual;
  const testsOnly = both.filter((m) => m !== 'courses');
  it('says what a ready-made role does in the words of the workspace', () => {
    expect(roleLine({ preset: 'teacher', description: 'Teaches courses' }, both)).toBe('Teaches courses');
    expect(roleLine({ preset: 'teacher', description: 'Teaches courses' }, testsOnly)).toBe('Makes and runs tests');
    expect(roleLine({ preset: 'assistant', description: '' }, testsOnly)).toBe(
      'Helps with the tests they are added to',
    );
    expect(roleLine({ preset: 'student', description: 'Learns' }, testsOnly)).toBe('Learns');
  });
  it('follows the code for a preset and keeps a custom role’s own line', () => {
    expect(roleLine({ preset: 'admin', description: 'An old line' }, both)).toBe(PRESETS.admin.line);
    expect(roleLine({ description: 'Checks the papers' }, testsOnly)).toBe('Checks the papers');
  });
  it('speaks of courses in no line where there are none', () => {
    for (const preset of PRESET_KEYS)
      expect(roleLine({ preset, description: '' }, testsOnly)).not.toMatch(/\bcourses?\b/i);
  });
});

describe('permissionsOf', () => {
  const individual = KIND_MODULES.individual;

  // M20: courses are a module of their own, and live classes are in no kind's starting set (D27).
  it('gives an Individual workspace’s Owner the 20 permissions of core, courses, tests and store', () => {
    const owner = permissionsOf([{ preset: 'owner', permissions: [] }], individual);
    expect(owner.size).toBe(20);
    expect(sorted(owner)).toEqual(
      PERMISSION_KEYS.filter((p) => ['core', 'courses', 'tests', 'store'].includes(PERMISSIONS[p].module)).sort(),
    );
  });

  it('gives a University’s Admin all of its modules’ permissions, and no store at all there', () => {
    const admin = permissionsOf([{ preset: 'admin', permissions: [] }], KIND_MODULES.university);
    expect(admin.has('structure.manage')).toBe(true);
    expect(admin.has('batches.manage')).toBe(true);
    expect([...admin].some((p) => p.startsWith('store.'))).toBe(false);
    expect(admin.has('evaluation.manage')).toBe(false);
    // With store on, the Admin still lacks the payout account.
    const withStore = permissionsOf([{ preset: 'admin', permissions: [] }], ['core', 'store']);
    expect(withStore.has('store.sales')).toBe(true);
    expect(withStore.has('store.payouts')).toBe(false);
  });

  it('gives a Teacher its permissions of the modules that are on, and a custom role adds to them', () => {
    const teacher = { preset: 'teacher' as const, permissions: [] };
    expect(sorted(permissionsOf([teacher], individual))).toEqual(['courses.create', 'tests.create']);
    expect(sorted(permissionsOf([teacher], [...individual, 'live']))).toEqual([
      'courses.create',
      'meetings.host',
      'tests.create',
    ]);
    const accounts = { preset: null, permissions: ['store.sales'] };
    expect(sorted(permissionsOf([teacher, accounts], individual))).toEqual([
      'courses.create',
      'store.sales',
      'tests.create',
    ]);
  });

  it('drops what belongs to a module that is off, ignores unknown names, and gives nothing to a student', () => {
    expect(permissionsOf([{ preset: null, permissions: ['evaluation.view'] }], individual).size).toBe(0);
    expect(permissionsOf([{ preset: null, permissions: ['students.delete', 'members.view'] }], []).size).toBe(1);
    expect(permissionsOf([{ preset: 'student', permissions: ['members.manage'] }], individual).size).toBe(0);
    // A candidate holds no roles.
    expect(permissionsOf([], individual).size).toBe(0);
  });
});

describe('inScope', () => {
  const none = { schoolIds: [], departmentIds: [], batchIds: [] };

  it('lets an unscoped membership reach everything', () => {
    expect(inScope(none, {})).toBe(true);
    expect(inScope(none, { departmentId: 'd1' })).toBe(true);
  });

  it('reaches a record in a named department, in a department of a named school, or in a named batch', () => {
    expect(inScope({ ...none, departmentIds: ['d1'] }, { departmentId: 'd1', schoolId: 's1' })).toBe(true);
    expect(inScope({ ...none, departmentIds: ['d1'] }, { departmentId: 'd2', schoolId: 's1' })).toBe(false);
    expect(inScope({ ...none, schoolIds: ['s1'] }, { departmentId: 'd2', schoolId: 's1' })).toBe(true);
    expect(inScope({ ...none, schoolIds: ['s1'] }, { departmentId: 'd3', schoolId: 's2' })).toBe(false);
    expect(inScope({ ...none, batchIds: ['b1'] }, { batchId: 'b1' })).toBe(true);
    expect(inScope({ ...none, batchIds: ['b1'] }, { batchId: null })).toBe(false);
  });
});

// M19 §10.3.
describe('visibleInSwitcher', () => {
  const presets = new Map([
    ['r-student', 'student' as const],
    ['r-teacher', 'teacher' as const],
    ['r-custom', null],
  ]);
  const presetOf = (id: string) => presets.get(id);

  it('hides a workspace where the person only learns or is a candidate', () => {
    expect(visibleInSwitcher({ candidate: false, roleIds: ['r-student'] }, presetOf)).toBe(false);
    expect(visibleInSwitcher({ candidate: true, roleIds: [] }, presetOf)).toBe(false);
    expect(visibleInSwitcher({ candidate: false, roleIds: [] }, presetOf)).toBe(false);
  });

  it('shows it when any role is not the Student preset', () => {
    expect(visibleInSwitcher({ candidate: false, roleIds: ['r-student', 'r-teacher'] }, presetOf)).toBe(true);
    expect(visibleInSwitcher({ candidate: false, roleIds: ['r-custom'] }, presetOf)).toBe(true);
  });
});

// M19 §10.2: giving, changing or taking away (WSP-14).
describe('covers', () => {
  const none = { schoolIds: [], departmentIds: [], batchIds: [] };
  const holding = (presets: PresetKey[], scope: Partial<Holding['scope']> = {}, extra: string[] = []): Holding => ({
    permissions: grantsOf([...presets.map((preset) => ({ preset, permissions: [] })), { permissions: extra }]),
    scope: { ...none, ...scope },
    owner: presets.includes('owner'),
  });
  const schoolOf = (departmentId: string) => ({ cse: 'soet', math: 'soet', law: 'sol' })[departmentId];

  it.each([
    ['an Admin', holding(['admin']), 'a Teacher', holding(['teacher']), true],
    ['an Admin', holding(['admin']), 'Support', holding(['support']), true],
    ['an Admin', holding(['admin']), 'another Admin', holding(['admin']), true],
    ['an Admin', holding(['admin']), 'a role with store.payouts', holding([], {}, ['store.payouts']), false],
    ['the Owner', holding(['owner']), 'a role with store.payouts', holding([], {}, ['store.payouts']), true],
    ['the Owner', holding(['owner']), 'an Admin', holding(['admin']), true],
    ['the Owner', holding(['owner']), 'the Owner preset', holding(['owner']), false],
    ['a Front desk', holding(['frontdesk']), 'a Student', holding(['student']), true],
    ['a Front desk', holding(['frontdesk']), 'an Assistant', holding(['assistant']), true],
    ['a Front desk', holding(['frontdesk']), 'a Teacher', holding(['teacher']), false],
    [
      'an Admin of the school S',
      holding(['admin'], { schoolIds: ['soet'] }),
      'a Head of department of a department of S',
      holding(['hod'], { departmentIds: ['cse'] }),
      true,
    ],
    [
      'an Admin of the school S',
      holding(['admin'], { schoolIds: ['soet'] }),
      'a Head of department of another school',
      holding(['hod'], { departmentIds: ['law'] }),
      false,
    ],
    ['an Admin of the school S', holding(['admin'], { schoolIds: ['soet'] }), 'a Teacher', holding(['teacher']), false],
  ])('%s, giving %s: %s', (_giver, giver, _needed, needed, allowed) => {
    expect(covers(giver, needed, schoolOf)).toBe(allowed);
  });

  it('counts a permission of a module that is off', () => {
    const custom = holding([], {}, ['evaluation.view']);
    expect(covers(holding(['teacher']), custom, schoolOf)).toBe(false);
    expect(covers(holding(['admin']), custom, schoolOf)).toBe(true);
  });
});

describe('permissionGroups', () => {
  it('groups what is on under its module, the workspace and its courses apart', () => {
    const groups = permissionGroups(['core', 'courses', 'live', 'store']);
    expect(groups.map((g) => g.title)).toEqual(['The workspace', 'Courses', 'Live classes', 'Selling']);
    expect(groups[1]?.permissions.map((p) => p.key)).toEqual([
      'courses.create',
      'courses.build',
      'courses.manage',
      'courses.view',
    ]);
  });

  it('lists every permission once when everything is on', () => {
    const keys = permissionGroups(MODULE_KEYS).flatMap((g) => g.permissions.map((p) => p.key));
    expect(keys.sort()).toEqual([...PERMISSION_KEYS].sort());
  });
});
