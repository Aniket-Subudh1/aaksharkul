import 'server-only';
import { notFound } from 'next/navigation';
import { getViewer, requireViewer, type Viewer } from '@/lib/auth/session';
import { moduleOn } from '@/lib/domain/modules';
import { AppError } from '@/lib/errors';
import type { ModuleKey } from '@/lib/schemas/modules';
import type { Permission } from '@/lib/schemas/permissions';

// M20 (SMP-01): the gates of a module. They read the viewer, which carries the workspace's modules and is read once a
// request; they never query. A page, a data function or an action of a module that is off behaves as if what it names
// did not exist.

// For a viewer already in hand, as the access checks of lib/auth/access.ts have.
export function viewerHas(viewer: Pick<Viewer, 'workspace'>, key: ModuleKey): boolean {
  return viewer.workspace !== null && moduleOn(viewer.workspace.modules, key);
}

// A form shows a module's fields only where the module is on. One that arrives anyway (a page left open, a request made
// by hand) is refused at the field.
export function requireOption(viewer: Pick<Viewer, 'workspace'>, key: ModuleKey, field: string): void {
  if (viewerHas(viewer, key)) return;
  const message = 'This option is not available in this workspace.';
  throw new AppError('VALIDATION', message, { [field]: [message] });
}

export async function hasModule(key: ModuleKey): Promise<boolean> {
  const viewer = await getViewer();
  return viewer !== null && viewerHas(viewer, key);
}

export async function requireModule(key: ModuleKey): Promise<void> {
  if (!(await hasModule(key))) notFound();
}

// Where one function serves two modules, as an assessment does a course's quizzes (`assessments`) and tests (`tests`).
export async function requireAnyModule(keys: readonly ModuleKey[]): Promise<void> {
  for (const key of keys) if (await hasModule(key)) return;
  notFound();
}

// M24: what several permissions open. The answer names the first of them the viewer has, for asking how far theirs
// reaches; someone with none is sent home, as by `requireViewer`.
export async function requireOneOf<P extends Permission>(
  permissions: readonly [P, ...P[]],
): Promise<{ viewer: Viewer; permission: P }> {
  const held = (await requireViewer('member')).permissions;
  const permission = permissions.find((one) => held.has(one)) ?? permissions[0];
  return { viewer: await requireViewer(permission), permission };
}

// The exam section and the marking policies, which `evaluation.view` sees and `evaluation.manage` changes.
export async function requireMarks(): Promise<{ viewer: Viewer; permission: Permission; canManage: boolean }> {
  const { viewer, permission } = await requireOneOf(['evaluation.manage', 'evaluation.view']);
  await requireModule('evaluation');
  return { viewer, permission, canManage: permission === 'evaluation.manage' };
}
