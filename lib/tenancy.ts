import { AsyncLocalStorage } from 'node:async_hooks';

// M19 (WSP-07): the workspace every query runs in (02 §7.3). A worker job, a script, a cached read and a Server
// Action name it with `withWorkspace`; a page finds it through the resolver the session registers. With none, a query
// on a tenant-owned collection throws: nothing ever falls back to every workspace.

// `entryId` marks a visit of the superadmin, `support` what they do to a workspace from their console (02 §9.5).
type Who = { userId?: string; entryId?: string; support?: true };
export type TenantScope = { workspaceId: string } & Who;
type Store = TenantScope | { across: true };

// One state for the process. Next bundles this module once per layer (pages, route handlers, cached functions), while
// the models it guards are registered once; every copy must share the store, the request's resolver and the tests'
// fallback, or a model reads a store its caller never set.
type State = {
  store: AsyncLocalStorage<Store>;
  resolveRequest: (() => Promise<TenantScope | null>) | null;
  fallback: TenantScope | null;
};
const globalForTenancy = globalThis as typeof globalThis & { tenancy?: State };
const state: State = (globalForTenancy.tenancy ??= {
  store: new AsyncLocalStorage<Store>(),
  resolveRequest: null,
  fallback: null,
});
const { store } = state;

export class NoWorkspace extends Error {
  constructor(cause?: unknown) {
    super('A query ran with no workspace in scope.', cause === undefined ? undefined : { cause });
    this.name = 'NoWorkspace';
  }
}

const ID = /^[a-f\d]{24}$/i;

export function withWorkspace<T>(workspaceId: string, fn: () => Promise<T>, extra: Who = {}): Promise<T> {
  if (!ID.test(workspaceId)) throw new NoWorkspace(new Error(`Not a workspace id: ${workspaceId}`));
  // Awaited inside, so a query returned unexecuted (Mongoose runs one when it is awaited) still runs in the scope.
  return store.run({ workspaceId, ...extra }, async () => await fn());
}

// The one escape (02 §7.4): no workspace filter. Allowed only in the files `lib/tenancy.test.ts` lists.
export function acrossWorkspaces<T>(fn: () => Promise<T>): Promise<T> {
  return store.run({ across: true }, async () => await fn());
}

// The session registers how a request finds its workspace (the signed-in person's), once, when it loads.
export function onRequestScope(resolve: () => Promise<TenantScope | null>): void {
  state.resolveRequest = resolve;
}

// Tests only (`tests/setup.ts`): the workspace a test runs in when it names none.
export function setFallbackWorkspace(workspaceId: string | null): void {
  state.fallback = workspaceId ? { workspaceId } : null;
}

// The scope in force: an explicit one, else the request's, else none (null).
export async function scopeOrNull(): Promise<TenantScope | 'across' | null> {
  const current = store.getStore();
  if (current) return 'across' in current ? 'across' : current;
  if (state.fallback) return state.fallback;
  if (!state.resolveRequest) return null;
  try {
    return await state.resolveRequest();
  } catch (error) {
    // Outside a request (a worker or a script) the session cannot be read: that is no scope, said plainly.
    throw new NoWorkspace(error);
  }
}

export async function currentScope(): Promise<TenantScope | 'across'> {
  const scope = await scopeOrNull();
  if (!scope) throw new NoWorkspace();
  return scope;
}

// The workspace in scope, for code that must name it (a cached read's key, a storage key).
export async function workspaceInScope(): Promise<string> {
  const scope = await currentScope();
  if (scope === 'across') throw new NoWorkspace(new Error('Inside acrossWorkspaces there is no single workspace.'));
  return scope.workspaceId;
}

// The workspace a job's payload names (lib/queue.ts stamps it on every job added in one), or null.
export const jobWorkspace = (data: unknown): string | null =>
  typeof data === 'object' && data !== null && 'workspaceId' in data && typeof data.workspaceId === 'string'
    ? data.workspaceId
    : null;

// A background job runs in the workspace its payload names; one without (a sign-in code) runs in none.
export function inJobWorkspace<T>(data: unknown, fn: () => Promise<T>): Promise<T> {
  const workspaceId = jobWorkspace(data);
  return workspaceId ? withWorkspace(workspaceId, fn) : fn();
}
