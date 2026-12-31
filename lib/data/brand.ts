import 'server-only';
import { workspaceUrl } from '@/lib/auth/address';
import { activeWorkspaceAt, requestHost } from '@/lib/auth/host';
import { requireViewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { brandOf, type Brand } from '@/lib/domain/brand';
import { env } from '@/lib/env';
import { presignDownload } from '@/lib/integrations/storage';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { workspaceInScope } from '@/lib/tenancy';

// M20 (SMP-11): Settings' "Your brand": what students see of the workspace, and the address it had before the last
// change while that still leads here.
export type BrandSection = Brand & {
  // The e-mail set for questions; null while the Owner's stands in for it.
  ownEmail: string | null;
  previous: { address: string; until: Date } | null;
};

// The free address, whatever else the workspace is reached by.
const hostOf = (slug: string) => new URL(workspaceUrl({ slug }, '/')).host;

export async function getBrand(): Promise<BrandSection> {
  await requireViewer('workspace.settings');
  await db();
  const workspace = await Workspace.findById(await workspaceInScope(), {
    name: 1,
    kind: 1,
    slug: 1,
    brand: 1,
    ownerId: 1,
    previousSlug: 1,
    previousSlugUntil: 1,
  }).lean();
  if (!workspace) throw new Error('The workspace in scope is missing.');
  const owner = await User.findById(workspace.ownerId, { email: 1 }).lean();
  const now = new Date();
  return {
    ...brandOf({ ...workspace, ownerEmail: owner?.email ?? null }, hostOf(workspace.slug)),
    ownEmail: workspace.brand?.email ?? null,
    previous:
      workspace.previousSlug && workspace.previousSlugUntil && workspace.previousSlugUntil > now
        ? { address: hostOf(workspace.previousSlug), until: workspace.previousSlugUntil }
        : null,
  };
}

// The logo at the address in the request, for its sign-in page: the workspace's own picture from storage by a link of a
// few minutes (no bytes pass through us), else its kind's building; ours anywhere else.
export async function logoUrlHere(): Promise<string> {
  const place = await requestHost();
  const workspace = place?.kind.at === 'address' ? await activeWorkspaceAt(place.kind.slug) : null;
  if (!workspace) return String(new URL('/icon.png', env().APP_URL));
  if (workspace.brand?.logoKey) return presignDownload(workspace.brand.logoKey, 'logo');
  return workspaceUrl(workspace, `/art/tile-${workspace.kind}.webp`);
}

// M20 (§4.8): where a member of the workspace asks for help: its e-mail for questions, else the Owner's, and its
// WhatsApp number.
export async function getHelp(): Promise<{ name: string; email: string | null; whatsapp: string | null }> {
  await requireViewer('member');
  await db();
  const workspace = await Workspace.findById(await workspaceInScope(), { name: 1, brand: 1, ownerId: 1 }).lean();
  if (!workspace) throw new Error('The workspace in scope is missing.');
  const email = workspace.brand?.email ?? (await User.findById(workspace.ownerId, { email: 1 }).lean())?.email ?? null;
  return { name: workspace.name, email, whatsapp: workspace.brand?.whatsapp ?? null };
}
