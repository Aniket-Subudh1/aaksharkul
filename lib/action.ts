import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import { refresh, updateTag } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { z } from 'zod';
import { viewerHas } from '@/lib/auth/modules';
import { getViewer, renewAddressSession, type Gate, type Viewer } from '@/lib/auth/session';
import { cacheTags } from '@/lib/cache-tags';
import { AppError, TAB_WORKSPACE, type ActionResult } from '@/lib/errors';
import { countFailure } from '@/lib/failures';
import { log } from '@/lib/log';
import type { ModuleKey } from '@/lib/schemas/modules';
import { withWorkspace } from '@/lib/tenancy';

function formDataToObject(fd: FormData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of new Set(fd.keys())) {
    if (key === TAB_WORKSPACE) continue;
    const values = fd.getAll(key);
    out[key] = key.endsWith('[]') || values.length > 1 ? values : values[0];
  }
  return out;
}

// M19 (J6): the workspace a page was opened in, as its caller sent it: ActionForm in its form and, for a call made with
// an object (M25: an editor that saves by itself), the same name among its values.
function tabOf(raw: unknown): unknown {
  if (raw instanceof FormData) return raw.get(TAB_WORKSPACE);
  return typeof raw === 'object' && raw !== null && TAB_WORKSPACE in raw ? raw[TAB_WORKSPACE] : null;
}

// What an action takes as an object: its input, and with it the workspace the page was opened in. An input of no
// values at all is an object that may hold that one.
type Tabbed<T> = T extends Record<string, never> ? { [TAB_WORKSPACE]?: string } : T & { [TAB_WORKSPACE]?: string };

async function settle<R>(work: () => Promise<ActionResult<R>>): Promise<ActionResult<R>> {
  try {
    return await work();
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof AppError) {
      return { ok: false, code: error.code, message: error.message, fieldErrors: error.fieldErrors };
    }
    const errorId = crypto.randomUUID();
    log.error('action failed', { errorId, error });
    await countFailure();
    return { ok: false, code: 'INTERNAL', message: `Something went wrong. Reference: ${errorId}` };
  }
}

async function validated<S extends z.ZodType, R>(
  schema: S,
  raw: unknown,
  run: (input: z.infer<S>) => Promise<R>,
): Promise<ActionResult<R>> {
  const parsed = schema.safeParse(raw instanceof FormData ? formDataToObject(raw) : raw);
  if (!parsed.success) {
    const { fieldErrors, formErrors } = z.flattenError(parsed.error);
    return {
      ok: false,
      code: 'VALIDATION',
      message: formErrors[0] ?? 'Please correct the highlighted fields.',
      fieldErrors,
    };
  }
  return { ok: true, data: await run(parsed.data) };
}

// M19 (WSP-05): every action names what it needs (lib/auth/session `Gate`). A permission or 'member' needs a
// workspace, and the work runs in it; 'account' needs only a signed-in person (the profile). M20 (SMP-01): an action
// of a module names it, and is not found where the workspace does not have it; with several, it needs every one.
export function action<S extends z.ZodType, R>(
  config: { input: S; can: Gate; module?: ModuleKey | readonly ModuleKey[] },
  run: (input: z.infer<S>, viewer: Viewer) => Promise<R>,
) {
  return async (raw: Tabbed<z.input<S>> | FormData): Promise<ActionResult<R>> =>
    settle(async () => {
      const viewer = await getViewer();
      if (!viewer) return { ok: false, code: 'UNAUTHENTICATED', message: 'Please sign in again.' };
      const workspace = viewer.workspace;
      if (config.can !== 'account' && !workspace) {
        return { ok: false, code: 'FORBIDDEN', message: 'You are not a member of this workspace.' };
      }
      // M19 (J6): a page sends the workspace it was opened in. After a switch in another tab that page must not write
      // into the workspace the person went to.
      const tab = tabOf(raw);
      if (config.can !== 'account' && tab !== null && tab !== workspace?.id) {
        return {
          ok: false,
          code: 'CONFLICT',
          message: 'This page belongs to another workspace. Reload it to continue.',
        };
      }
      // A module that is off is answered first: what it names does not exist here, so no permission is asked for.
      const modules =
        config.module === undefined ? [] : typeof config.module === 'string' ? [config.module] : config.module;
      if (!modules.every((key) => viewerHas(viewer, key))) {
        return { ok: false, code: 'NOT_FOUND', message: 'This is not available in this workspace.' };
      }
      if (config.can !== 'account' && config.can !== 'member' && !viewer.permissions.has(config.can)) {
        return { ok: false, code: 'FORBIDDEN', message: 'You do not have access to this action.' };
      }
      const work = () =>
        validated(config.input, raw, (input) =>
          workspace
            ? withWorkspace(workspace.id, () => run(input, viewer), {
                userId: viewer.id,
                ...(viewer.entry && { entryId: viewer.entry.id }),
              })
            : run(input, viewer),
        );
      if (fromMobileApi.getStore()) return work();
      // T7b: a session on a workspace's address lasts from the last action, renewed at most once a day.
      if (viewer.learner) await renewAddressSession(Date.now());
      return seenAtOnce(viewer, work);
    });
}

// M18: a browser keeps the pre-loadable regions it has loaded for up to a minute, and `refresh()` does not replace them.
// Expiring a tag from a Server Action makes the browser drop everything it holds, so whoever acts sees the result at once
// on every page. M24: it is also the tag of the read of who acts (`readViewer`), so the page that comes back with the
// answer shows the workspace and their roles as the work left them. After the work, which may make that read once more
// before it writes; also where it ends in a redirect, which is thrown.
async function seenAtOnce<T>(viewer: Viewer, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } finally {
    updateTag(cacheTags.screens(viewer.id));
  }
}

// T9 (WSP-09): the superadmin's console. It runs in no workspace of its own: each action names the one it changes
// (`withWorkspace`), whose activity log says that the platform's support did it.
export function platformAction<S extends z.ZodType, R>(
  input: S,
  run: (input: z.infer<S>, viewer: Viewer) => Promise<R>,
) {
  return async (raw: z.input<S> | FormData): Promise<ActionResult<R>> =>
    settle(async () => {
      const viewer = await getViewer();
      if (!viewer) return { ok: false, code: 'UNAUTHENTICATED', message: 'Please sign in again.' };
      if (!viewer.platformRoles.includes('superadmin')) {
        return { ok: false, code: 'FORBIDDEN', message: 'You do not have access to this action.' };
      }
      return seenAtOnce(viewer, () => validated(input, raw, (parsed) => run(parsed, viewer)));
    });
}

// Only for actions that run before sign-in (login, password reset).
export function publicAction<S extends z.ZodType, R>(input: S, run: (input: z.infer<S>) => Promise<R>) {
  return async (raw: z.input<S> | FormData): Promise<ActionResult<R>> => settle(() => validated(input, raw, run));
}

// M16 (MOB-04…07): the mobile API runs some student actions from its route
// handlers, where Next has no page to refresh (refresh() throws there, after the write). Those actions call this.
export const fromMobileApi = new AsyncLocalStorage<true>();
export function refreshPage(): void {
  if (!fromMobileApi.getStore()) refresh();
}
