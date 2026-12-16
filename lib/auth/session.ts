import 'server-only';
import { cache } from 'react';
import { cacheLife } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getIronSession, type SessionOptions } from 'iron-session';
import { isValidObjectId } from 'mongoose';
import { db } from '@/lib/db';
import { permissionsOf, type Scope } from '@/lib/domain/permissions';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import type { ModuleKey, WorkspaceKind } from '@/lib/schemas/modules';
import type { Permission, PresetKey } from '@/lib/schemas/permissions';
import { acrossWorkspaces, onRequestScope, withWorkspace, workspaceInScope, type TenantScope } from '@/lib/tenancy';

// M19 (§8.2): `ws` is the workspace the person works in; without it, or once its membership is gone, the one they
// used last.
export type SessionData = { uid: string; sv: number; ws?: string };

// M19 (WSP-05, WSP-06): who is signed in, the workspace they are working in, and what they may do there. What a
// person may do inside one course comes from the course (lib/auth/access), not from these permissions.
export type Viewer = {
  id: string;
  name: string;
  email: string;
  workspace: { id: string; slug: string; name: string; kind: WorkspaceKind; modules: ModuleKey[] } | null;
  membership: {
    id: string;
    // Let in by a test's share link: no roles, only the tests granted to them.
    candidate: boolean;
    scope: Scope;
    roleNames: string[];
    // The presets among the roles, for what follows the kind of person rather than a permission (the mobile app).
    presets: PresetKey[];
  } | null;
  permissions: ReadonlySet<Permission>;
};

// What a page or an action asks of the viewer: a permission in the workspace, membership of it (the record checks
// inside decide the rest), or only an account (the profile).
export type Gate = Permission | 'member' | 'account';

export const SESSION_COOKIE = 'lms_session';

function options(): SessionOptions {
  return {
    cookieName: SESSION_COOKIE,
    password: env().SESSION_PASSWORD,
    ttl: 60 * 60 * 12,
    cookieOptions: { secure: env().NODE_ENV === 'production', sameSite: 'lax', httpOnly: true, path: '/' },
    onUnsealError: (reason, error) => {
      if (reason !== 'expired') log.warn('session cookie rejected', { reason, error });
    },
  };
}

export async function session() {
  return getIronSession<SessionData>(await cookies(), options());
}

export async function signIn(user: { id: string; sessionVersion: number }): Promise<void> {
  const s = await session();
  // M19: they start in the workspace they used last. Named in the cookie, so switching in one browser never moves
  // another; kept when the same person signs in again here (a changed password).
  if (s.uid !== user.id || !s.ws) {
    await db();
    const last = await acrossWorkspaces(() =>
      Membership.findOne({ userId: user.id, status: 'active' }, { workspaceId: 1 }).sort({ lastUsedAt: -1 }).lean(),
    );
    if (last) s.ws = String(last.workspaceId);
    else delete s.ws;
  }
  s.uid = user.id;
  s.sv = user.sessionVersion;
  await s.save();
}

// M19: the workspace this browser works in from now on.
export async function setWorkspace(workspaceId: string): Promise<void> {
  const s = await session();
  s.ws = workspaceId;
  await s.save();
}

export async function signOut(): Promise<void> {
  (await session()).destroy();
}

// M18: the session read has a lifetime in the browser only, as the bundled guide to authentication
// with Cache Components sets out. The server stores nothing and reads the cookie and the user again on every request,
// so a disabled user or a raised session version is refused at once; what the lifetime allows is for a browser to load
// a page ahead of a click and to show again, for five minutes, a screen it already has.
async function readViewer(): Promise<Viewer | null> {
  'use cache: private';
  cacheLife({ stale: 300 });
  const s = await session();
  if (s.uid && s.sv !== undefined) return loadViewer(s.uid, s.sv, s.ws);
  // M16 (MOB-04): no cookie, but the student app's bearer token, so its routes run
  // the same DAL reads and actions as the pages. A browser never sends this header on its own.
  const authorization = (await headers()).get('authorization');
  if (!authorization) return null;
  const { readMobileToken } = await import('@/lib/mobile/session');
  return (await readMobileToken(authorization))?.viewer ?? null;
}

export const getViewer = cache(readViewer);

// The check every session passes, a browser's cookie or (M16, MOB-01) the mobile app's token: an active account whose
// sessionVersion still matches, so signing out everywhere and changing the password end both. M19: with it, the
// workspace `ws` names (else the one used last), the membership there and the permissions of its roles.
export async function loadViewer(uid: string, sv: number, ws?: string): Promise<Viewer | null> {
  await db();
  const own = { userId: uid, status: 'active' as const };
  const pick = (filter: typeof own & { workspaceId?: string }) =>
    Membership.findOne(filter, { workspaceId: 1, roleIds: 1, candidate: 1, scope: 1 }).sort({ lastUsedAt: -1 }).lean();
  const [user, membership] = await Promise.all([
    User.findById(uid, { name: 1, email: 1, sessionVersion: 1, status: 1 }).lean(),
    acrossWorkspaces(
      async () => (ws && isValidObjectId(ws) ? await pick({ ...own, workspaceId: ws }) : null) ?? pick(own),
    ),
  ]);
  if (!user || user.status !== 'active' || user.sessionVersion !== sv) return null;
  const account = { id: String(user._id), name: user.name, email: user.email };
  const none = { ...account, workspace: null, membership: null, permissions: new Set<Permission>() };
  if (!membership) return none;
  const workspaceId = String(membership.workspaceId);
  const [workspace, roles] = await Promise.all([
    Workspace.findById(workspaceId, { slug: 1, name: 1, kind: 1, modules: 1, status: 1 }).lean(),
    withWorkspace(workspaceId, () =>
      Role.find({ _id: { $in: membership.roleIds } }, { preset: 1, name: 1, permissions: 1 }).lean(),
    ),
  ]);
  // A suspended workspace lets nobody in.
  if (!workspace || workspace.status !== 'active') return none;
  return {
    ...account,
    workspace: {
      id: workspaceId,
      slug: workspace.slug,
      name: workspace.name,
      kind: workspace.kind,
      modules: workspace.modules,
    },
    membership: {
      id: String(membership._id),
      candidate: membership.candidate,
      scope: {
        schoolIds: membership.scope.schoolIds.map(String),
        departmentIds: membership.scope.departmentIds.map(String),
        batchIds: membership.scope.batchIds.map(String),
      },
      roleNames: roles.map((r) => r.name),
      presets: roles.flatMap((r) => (r.preset ? [r.preset] : [])),
    },
    permissions: permissionsOf(roles, workspace.modules),
  };
}

// M19 T4 (02 §7.3): a request runs in the viewer's workspace. Registered with lib/tenancy, so a page's queries stay
// in it.
const requestScope = cache(async (): Promise<TenantScope | null> => {
  const viewer = await getViewer();
  return viewer?.workspace ? { workspaceId: viewer.workspace.id, userId: viewer.id } : null;
});
onRequestScope(requestScope);

// For an action or a route handler: everything `fn` reads and writes stays in the viewer's workspace, without
// finding it again for each query.
export async function inViewerWorkspace<T>(fn: () => Promise<T>): Promise<T> {
  return withWorkspace(await workspaceInScope(), fn);
}

// Pages and DAL reads start here. Signed out: to sign in. Without a workspace, a page that needs one offers to create
// it (sign-up's last step, M19 §7.1). Without the permission: home.
export async function requireViewer(can: Gate): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect('/login');
  if (can === 'account') return viewer;
  if (!viewer.workspace) redirect('/signup?step=workspace');
  if (can !== 'member' && !viewer.permissions.has(can)) redirect('/home');
  return viewer;
}
