import 'server-only';
import { cache } from 'react';
import { cacheLife } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getIronSession, type SessionOptions } from 'iron-session';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import { Membership } from '@/lib/models/membership';
import { User } from '@/lib/models/user';
import type { Role } from '@/lib/schemas/common';
import { acrossWorkspaces, onRequestScope, withWorkspace, workspaceInScope, type TenantScope } from '@/lib/tenancy';

export type SessionData = { uid: string; sv: number };
export type Viewer = {
  id: string;
  name: string;
  email: string;
  roles: Role[];
  departmentId: string | null;
  // M14 (ROL-01): a dean's school.
  schoolId: string | null;
};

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
  s.uid = user.id;
  s.sv = user.sessionVersion;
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
  if (s.uid && s.sv !== undefined) return loadViewer(s.uid, s.sv);
  // M16 (MOB-04): no cookie, but the student app's bearer token, so its routes run
  // the same DAL reads and actions as the pages. A browser never sends this header on its own.
  const authorization = (await headers()).get('authorization');
  if (!authorization) return null;
  const { readMobileToken } = await import('@/lib/mobile/session');
  return (await readMobileToken(authorization))?.viewer ?? null;
}

export const getViewer = cache(readViewer);

// The check every session passes, a browser's cookie or (M16, MOB-01) the mobile app's token: an active account whose
// sessionVersion still matches, so signing out everywhere and changing the password end both.
export async function loadViewer(uid: string, sv: number): Promise<Viewer | null> {
  await db();
  const user = await User.findById(uid, {
    name: 1,
    email: 1,
    roles: 1,
    departmentId: 1,
    schoolId: 1,
    sessionVersion: 1,
    status: 1,
  }).lean();
  if (!user || user.status !== 'active' || user.sessionVersion !== sv) return null;
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    roles: user.roles,
    departmentId: user.departmentId ? String(user.departmentId) : null,
    schoolId: user.schoolId ? String(user.schoolId) : null,
  };
}

// M19 T4 (02 §7.3): a request runs in the signed-in person's most recently used workspace. Read once per request
// (React cache) and registered with lib/tenancy, so a page's queries stay in it; switching between workspaces comes
// in T7.
const requestScope = cache(async (): Promise<TenantScope | null> => {
  const viewer = await getViewer();
  if (!viewer) return null;
  const membership = await acrossWorkspaces(() =>
    Membership.findOne({ userId: viewer.id, status: 'active' }, { workspaceId: 1 }).sort({ lastUsedAt: -1 }).lean(),
  );
  return membership ? { workspaceId: String(membership.workspaceId), userId: viewer.id } : null;
});
onRequestScope(requestScope);

// For an action or a route handler: everything `fn` reads and writes stays in the viewer's workspace, without
// finding it again for each query.
export async function inViewerWorkspace<T>(fn: () => Promise<T>): Promise<T> {
  return withWorkspace(await workspaceInScope(), fn);
}

export async function requireViewer(roles?: readonly Role[]): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect('/login');
  if (roles && !viewer.roles.some((r) => roles.includes(r))) redirect('/home');
  return viewer;
}
