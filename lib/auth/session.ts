import 'server-only';
import { cache } from 'react';
import { cacheLife, cacheTag } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getIronSession, type SessionOptions } from 'iron-session';
import { isValidObjectId, type Types } from 'mongoose';
import { openWorkspaceAt, requestHost } from '@/lib/auth/host';
import { cacheTags } from '@/lib/cache-tags';
import { db } from '@/lib/db';
import { sessionCookie } from '@/lib/domain/hosts';
import { accessOf, activeOn } from '@/lib/domain/membership';
import { effectiveModules } from '@/lib/domain/modules';
import { permissionsOf, visibleInSwitcher, type Scope } from '@/lib/domain/permissions';
import { ADDRESS_SESSION_SEC, sessionAge } from '@/lib/domain/session-age';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { User } from '@/lib/models/user';
import { Workspace, type WorkspaceDoc } from '@/lib/models/workspace';
import type { ModuleKey, WorkspaceKind } from '@/lib/schemas/modules';
import type { Permission, PresetKey } from '@/lib/schemas/permissions';
import type { PlatformRole } from '@/lib/schemas/workspace';
import { acrossWorkspaces, onRequestScope, withWorkspace, workspaceInScope, type TenantScope } from '@/lib/tenancy';

// M19 (§8.2): `ws` is the workspace the person works in; without it, or once its membership is gone, the one they
// used last. T7b: a session made on a workspace's address names the host it was made for (`h`), when it was made or last
// renewed (`at`, ms) and whether the person said the computer is shared; it holds no `ws`, as the host names the
// workspace.
// T9: `entry` is the superadmin's visit to the workspace `ws` (its audit row, and when it began).
type Entry = { id: string; ws: string; at: number };
export type SessionData = {
  uid: string;
  sv: number;
  ws?: string;
  h?: string;
  at?: number;
  shared?: true;
  entry?: Entry;
};

// WSP-10: a visit lasts an hour.
export const ENTRY_MS = 60 * 60_000;

// M19 (WSP-05, WSP-06): who is signed in, the workspace they are working in, and what they may do there. What a
// person may do inside one course comes from the course (lib/auth/access), not from these permissions.
export type Viewer = {
  id: string;
  name: string;
  // T7b (LRN-07): null for a student who signs in with an ID and a PIN.
  email: string | null;
  // T7b (02 §8.5): signed in on a workspace's address, or through the student app. Such a viewer holds no permission,
  // and `staffId`, the id every check looks for among a record's teachers, assistants, owners and hosts, is one no
  // account has: whoever they are elsewhere, here they are a learner.
  learner: boolean;
  staffId: string;
  // `logoKey` is the workspace's own logo, null while it shows its building.
  workspace: {
    id: string;
    slug: string;
    name: string;
    kind: WorkspaceKind;
    modules: ModuleKey[];
    logoKey: string | null;
    // M25: its own domain while one is connected; links to it are built from this (`workspaceUrl`).
    domain: string | null;
  } | null;
  membership: {
    id: string;
    // Let in by a test's share link: no roles, only the tests granted to them.
    candidate: boolean;
    scope: Scope;
    roleNames: string[];
    // The presets among the roles, for what follows the kind of person rather than a permission (the mobile app).
    presets: PresetKey[];
    // T7b: the ID the person signs in with here, if they have one.
    loginId: string | null;
    // M20b (TST-02): the groups they are in here, by which a test or a series is given to them.
    groupIds: string[];
  } | null;
  permissions: ReadonlySet<Permission>;
  // T9 (02 §9.5): the account's roles on the platform itself; none at a workspace's address or in the app.
  platformRoles: PlatformRole[];
  // Inside a workspace as the superadmin: the visit's audit row, and when it ends.
  entry?: { id: string; endsAt: Date };
  // The workspace they would be working in is suspended.
  suspended?: { name: string };
};

// What a page or an action asks of the viewer: a permission in the workspace, membership of it (the record checks
// inside decide the rest), or only an account (the profile).
export type Gate = Permission | 'member' | 'account';

// No account has this id (02 §8.5).
const NOBODY = '000000000000000000000000';

// The main site's session lives 12 hours. One on a workspace's address lives as long as `sessionAge` allows, and on a
// shared computer it ends when the browser closes. Each seal carries its own expiry, so one reader reads them all.
function options(kind: 'main' | 'address' | 'shared' = 'main'): SessionOptions {
  const { APP_URL, SESSION_PASSWORD } = env();
  const cookie = {
    secure: new URL(APP_URL).protocol === 'https:',
    sameSite: 'lax',
    httpOnly: true,
    path: '/',
  } as const;
  return {
    cookieName: sessionCookie(APP_URL),
    password: SESSION_PASSWORD,
    ttl: kind === 'address' ? ADDRESS_SESSION_SEC : 60 * 60 * 12,
    cookieOptions: kind === 'shared' ? { ...cookie, maxAge: undefined } : cookie,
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
      Membership.findOne({ userId: user.id, ...activeOn(new Date()) }, { workspaceId: 1 })
        .sort({ lastUsedAt: -1 })
        .lean(),
    );
    if (last) s.ws = String(last.workspaceId);
    else delete s.ws;
  }
  s.uid = user.id;
  s.sv = user.sessionVersion;
  await s.save();
}

// T7b: signs someone in on a workspace's address. The session is for that host alone and names no workspace.
export async function signInAt(
  user: { id: string; sessionVersion: number },
  place: { host: string; shared: boolean },
  now = Date.now(),
): Promise<void> {
  const s = await session();
  s.updateConfig(options(place.shared ? 'shared' : 'address'));
  delete s.ws;
  s.uid = user.id;
  s.sv = user.sessionVersion;
  s.h = place.host;
  s.at = now;
  if (place.shared) s.shared = true;
  else delete s.shared;
  await s.save();
}

// T7b (J11, S16): someone whose session at this address still holds, but who has been paused here or taken out. They
// are no viewer, so the page that tells them reads the session itself.
export async function lostAccess(school: { id: string }): Promise<'paused' | 'removed' | null> {
  const [place, s] = await Promise.all([requestHost(), session()]);
  if (!s.uid || !s.h || s.h !== place?.host) return null;
  const uid = s.uid;
  const member = await withWorkspace(school.id, () =>
    Membership.findOne({ userId: uid }, { status: 1, endsAt: 1 }).lean(),
  );
  if (!member) return 'removed';
  return accessOf(member, new Date()) === 'active' ? null : 'paused';
}

// T7b: an action on a workspace's address keeps its session going once it is old enough (`sessionAge`).
export async function renewAddressSession(now: number): Promise<void> {
  const s = await session();
  if (!s.h || s.at === undefined || sessionAge(s.at, now, s.shared === true) !== 'renew') return;
  s.updateConfig(options(s.shared ? 'shared' : 'address'));
  s.at = now;
  await s.save();
}

// After a change that ends every session of the account (a new e-mail): this browser goes on, on its own host.
export async function keepSession(sessionVersion: number): Promise<void> {
  const s = await session();
  if (s.h) s.updateConfig(options(s.shared ? 'shared' : 'address'));
  s.sv = sessionVersion;
  await s.save();
}

// M19: the workspace this browser works in from now on.
export async function setWorkspace(workspaceId: string): Promise<void> {
  const s = await session();
  s.ws = workspaceId;
  delete s.entry;
  await s.save();
}

// T9 (WSP-10): the superadmin enters a workspace, after the row that says so is written, and leaves it.
export async function enterAsSupport(workspaceId: string, entryId: string, now: number): Promise<void> {
  const s = await session();
  s.ws = workspaceId;
  s.entry = { id: entryId, ws: workspaceId, at: now };
  await s.save();
}

export async function leaveAsSupport(): Promise<void> {
  const s = await session();
  delete s.entry;
  delete s.ws;
  await s.save();
}

export async function signOut(): Promise<void> {
  (await session()).destroy();
}

// M18: the session read has a lifetime in the browser only, as the bundled guide to authentication
// with Cache Components sets out. The server stores nothing and reads the cookie and the user again on every request,
// so a disabled user or a raised session version is refused at once; what the lifetime allows is for a browser to load
// a page ahead of a click and to show again, for five minutes, a screen it already has. Within one request Next reads it
// once: the tag, which every action expires when its work is done (`lib/action.ts`), has the page that comes back with
// the answer read it again, so the menu shows a name or a module as that action left it.
async function readViewer(): Promise<Viewer | null> {
  'use cache: private';
  cacheLife({ stale: 300 });
  const [s, place] = await Promise.all([session(), requestHost()]);
  if (s.uid && s.sv !== undefined) {
    cacheTag(cacheTags.screens(s.uid));
    // T7b: a session counts only on the host it was made for, and one of an address only while young enough.
    if (!place) return null;
    if (place.kind.at === 'main') return s.h ? null : loadViewer(s.uid, s.sv, { ws: s.ws, entry: s.entry });
    if (s.h !== place.host || s.at === undefined || sessionAge(s.at, Date.now(), s.shared === true) === 'over') {
      return null;
    }
    return loadViewer(s.uid, s.sv, { slug: place.kind.slug });
  }
  // M16 (MOB-04): no cookie, but the student app's bearer token, so its routes run
  // the same DAL reads and actions as the pages. A browser never sends this header on its own.
  const authorization = (await headers()).get('authorization');
  if (!authorization) return null;
  const { readMobileToken } = await import('@/lib/mobile/session');
  return (await readMobileToken(authorization))?.viewer ?? null;
}

export const getViewer = cache(readViewer);

const MEMBER_FIELDS = { workspaceId: 1, roleIds: 1, candidate: 1, scope: 1, loginId: 1, groupIds: 1 } as const;
const WORKSPACE_FIELDS = {
  slug: 1,
  name: 1,
  kind: 1,
  modules: 1,
  status: 1,
  brand: 1,
  studentsKeep: 1,
  domain: 1,
} as const;

const rolesOf = (workspaceId: string, roleIds: readonly Types.ObjectId[]) =>
  withWorkspace(workspaceId, () => Role.find({ _id: { $in: roleIds } }, { preset: 1, name: 1, permissions: 1 }).lean());

// A membership with its workspace and roles; nothing in a suspended workspace. M21 (STO-17): but whoever only learns
// (the student app's token) keeps a suspended workspace whose students keep what they have.
async function placeOf<M extends { workspaceId: Types.ObjectId; roleIds: Types.ObjectId[] }>(
  membership: M,
  learner = false,
) {
  const id = String(membership.workspaceId);
  const [workspace, roles] = await Promise.all([
    Workspace.findById(id, WORKSPACE_FIELDS).lean(),
    rolesOf(id, membership.roleIds),
  ]);
  const open =
    workspace?.status === 'active' || (learner && workspace?.status === 'suspended' && workspace.studentsKeep);
  return workspace && open ? { workspace, membership, roles } : null;
}

// Does more there than study or take a test: the main site is for such a membership.
const works = (
  membership: { candidate: boolean; roleIds: Types.ObjectId[] },
  presetOf: ReadonlyMap<string, PresetKey | null | undefined>,
) =>
  visibleInSwitcher({ candidate: membership.candidate, roleIds: membership.roleIds.map(String) }, (id) =>
    presetOf.get(id),
  );

// On the main site: the membership `ws` names, else the one used last; nothing in a suspended workspace. T7b: the main
// site is where people work, so a workspace where someone only studies or only takes a test is never theirs there, whatever
// `ws` says: the next one where they do more, or none (they study at the address). The student app's token (`learner`)
// is exactly such a membership, and keeps it.
async function mainPlace(uid: string, ws: string | undefined, learner: boolean) {
  const own = { userId: uid, ...activeOn(new Date()) };
  const pick = (filter: typeof own & { workspaceId?: string }) =>
    acrossWorkspaces(() => Membership.findOne(filter, MEMBER_FIELDS).sort({ lastUsedAt: -1 }).lean());
  const named = ws && isValidObjectId(ws) ? await pick({ ...own, workspaceId: ws }) : null;
  const membership = named ?? (await pick(own));
  if (!membership) return null;
  const place = await placeOf(membership, learner);
  if (learner || (place && works(membership, new Map(place.roles.map((r) => [String(r._id), r.preset]))))) return place;
  // T9: the workspace they were working in was suspended, so they are told, rather than moved to another without a word.
  if (!place && named) return closedPlace(named.workspaceId);
  const others = await acrossWorkspaces(() =>
    Membership.find({ ...own, _id: { $ne: membership._id } }, MEMBER_FIELDS)
      .sort({ lastUsedAt: -1 })
      .limit(100)
      .lean(),
  );
  const [roles, open] = await Promise.all([
    acrossWorkspaces(() => Role.find({ _id: { $in: others.flatMap((m) => m.roleIds) } }, { preset: 1 }).lean()),
    Workspace.distinct('_id', { _id: { $in: others.map((m) => m.workspaceId) }, status: 'active' }),
  ]);
  const presetOf = new Map(roles.map((r) => [String(r._id), r.preset]));
  const active = new Set(open.map(String));
  const staff = others.find((m) => active.has(String(m.workspaceId)) && works(m, presetOf));
  if (staff) return placeOf(staff);
  return place ? null : closedPlace(membership.workspaceId);
}

async function closedPlace(workspaceId: Types.ObjectId) {
  const closed = await Workspace.findById(workspaceId, { name: 1 }).lean();
  return closed && { suspended: { name: closed.name } };
}

// T7b: on a workspace's address, that workspace, and only while it is active and the person is an active member of it.
async function addressPlace(uid: string, slug: string) {
  const workspace = await openWorkspaceAt(slug);
  if (!workspace) return null;
  const id = String(workspace._id);
  const membership = await withWorkspace(id, () =>
    Membership.findOne({ userId: uid, ...activeOn(new Date()) }, MEMBER_FIELDS).lean(),
  );
  return membership && { workspace, membership, roles: await rolesOf(id, membership.roleIds) };
}

// Where a session counts: the main site (`ws`, and `learner` for the student app's token) or a workspace's address.
export type ViewerPlace = { ws?: string; learner?: true; entry?: Entry } | { slug: string };

// The check every session passes, a browser's cookie or (M16, MOB-01) the mobile app's token: an active account whose
// sessionVersion still matches, so signing out everywhere and changing the password end both. M19: with it, the
// workspace, the membership there and the permissions of its roles. T7b: on an address, no membership means no viewer.
export async function loadViewer(uid: string, sv: number, where: ViewerPlace = {}): Promise<Viewer | null> {
  await db();
  const onAddress = 'slug' in where;
  const learner = onAddress || where.learner === true;
  const entry = !learner && where.entry?.ws === where.ws ? where.entry : undefined;
  const visit = entry && Date.now() - entry.at < ENTRY_MS ? entry : undefined;
  const [user, found, visited] = await Promise.all([
    User.findById(uid, { name: 1, email: 1, sessionVersion: 1, status: 1, platformRoles: 1 }).lean(),
    onAddress ? addressPlace(uid, where.slug) : mainPlace(uid, where.ws, learner),
    visit && Workspace.findById(visit.ws, WORKSPACE_FIELDS).lean(),
  ]);
  if (!user || user.status !== 'active' || user.sessionVersion !== sv) return null;
  const account = {
    id: String(user._id),
    name: user.name,
    email: user.email ?? null,
    learner,
    staffId: learner ? NOBODY : String(user._id),
    // Accounts made before T9 have no list.
    platformRoles: learner ? [] : [...(user.platformRoles ?? [])],
  };
  // T9 (02 §9.5): during a visit the superadmin holds every permission there, whatever else they are, and the workspace
  // may be suspended: that is when someone has to look.
  if (visit && visited && account.platformRoles.includes('superadmin')) {
    return {
      ...account,
      workspace: workspaceOf(visited),
      membership: {
        id: visit.id,
        candidate: false,
        scope: { schoolIds: [], departmentIds: [], batchIds: [] },
        roleNames: ['Platform support'],
        presets: [],
        loginId: null,
        groupIds: [],
      },
      permissions: permissionsOf([{ preset: 'owner', permissions: [] }], effectiveModules(visited.modules)),
      entry: { id: visit.id, endsAt: new Date(visit.at + ENTRY_MS) },
    };
  }
  const place = found && 'workspace' in found ? found : null;
  if (!place) {
    if (onAddress) return null;
    return {
      ...account,
      workspace: null,
      membership: null,
      permissions: new Set<Permission>(),
      ...(found && 'suspended' in found && { suspended: found.suspended }),
    };
  }
  const { workspace, membership, roles } = place;
  return {
    ...account,
    workspace: workspaceOf(workspace),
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
      loginId: membership.loginId ?? null,
      groupIds: (membership.groupIds ?? []).map(String),
    },
    permissions: learner ? new Set<Permission>() : permissionsOf(roles, effectiveModules(workspace.modules)),
  };
}

const workspaceOf = (
  w: Pick<WorkspaceDoc, 'slug' | 'name' | 'kind' | 'modules' | 'brand' | 'domain'> & { _id: Types.ObjectId },
) => ({
  id: String(w._id),
  slug: w.slug,
  name: w.name,
  kind: w.kind,
  // M20 (§6.2): only the modules that have effect; the stored list keeps the rest.
  modules: effectiveModules(w.modules),
  logoKey: w.brand?.logoKey ?? null,
  domain: w.domain ?? null,
});

// M19 T4 (02 §7.3): a request runs in the viewer's workspace. Registered with lib/tenancy, so a page's queries stay
// in it.
const requestScope = cache(async (): Promise<TenantScope | null> => {
  const viewer = await getViewer();
  return viewer?.workspace
    ? { workspaceId: viewer.workspace.id, userId: viewer.id, ...(viewer.entry && { entryId: viewer.entry.id }) }
    : null;
});
onRequestScope(requestScope);

// For an action or a route handler: everything `fn` reads and writes stays in the viewer's workspace, without
// finding it again for each query.
export async function inViewerWorkspace<T>(fn: () => Promise<T>): Promise<T> {
  const { entry } = (await getViewer()) ?? {};
  return withWorkspace(await workspaceInScope(), fn, entry && { entryId: entry.id });
}

// T9 (WSP-09): the superadmin's console. Anyone else finds nothing there.
export async function requirePlatform(): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect('/login');
  if (!viewer.platformRoles.includes('superadmin')) notFound();
  return viewer;
}

// Pages and DAL reads start here. Signed out: to sign in. Without a workspace, a page that needs one offers to create
// it (sign-up's last step, M19 §7.1); T7b: someone who is a member somewhere, so only studies, goes to their schools
// instead. Without the permission: home.
export async function requireViewer(can: Gate): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect('/login');
  if (can === 'account') return viewer;
  if (!viewer.workspace) {
    // T9: a suspended workspace says so, and the superadmin of none works in the console.
    if (viewer.suspended) redirect('/not-a-member');
    if (viewer.platformRoles.length > 0) redirect('/platform');
    const studies = await acrossWorkspaces(() => Membership.exists({ userId: viewer.id, ...activeOn(new Date()) }));
    redirect(studies ? '/learning' : '/signup?step=workspace');
  }
  if (can !== 'member' && !viewer.permissions.has(can)) redirect('/home');
  return viewer;
}
