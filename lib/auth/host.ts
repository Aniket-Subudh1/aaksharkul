import 'server-only';
import { cache } from 'react';
import { cacheLife, cacheTag } from 'next/cache';
import { headers } from 'next/headers';
import { workspaceUrl, type Place } from '@/lib/auth/address';
import { cacheTags } from '@/lib/cache-tags';
import { db } from '@/lib/db';
import { schoolLook } from '@/lib/domain/email-templates';
import { classifyHost, normalizeHost, ownUrl } from '@/lib/domain/hosts';
import { env } from '@/lib/env';
import { SiteDomain } from '@/lib/models/site-domain';
import { Workspace } from '@/lib/models/workspace';
import type { WorkspaceKind } from '@/lib/schemas/modules';
import { SLUG_PATTERN, type Joining } from '@/lib/schemas/workspace';
import { acrossWorkspaces } from '@/lib/tenancy';

// The main site, or a workspace's address. A workspace's own domain (M25) is its address by another name: `host` is
// the name typed, `slug` the workspace's.
export type RequestHost = { host: string; kind: { at: 'main' } | { at: 'address'; slug: string } };

// M25 (SIT-03): the workspace a name of somebody else's is the connected domain of, and whether it is served there:
// only while the workspace has the add-on. Kept, as every request on such a name asks it; expired when the domain is
// connected or given up, and when its workspace's address or modules change (`expireOwnHost`, lib/data/sites.ts).
export async function ownHost(host: string): Promise<{ slug: string; served: boolean } | null> {
  'use cache';
  cacheLife('facts');
  cacheTag(cacheTags.siteHost(host));
  await db();
  // The one read across workspaces names the workspace only.
  const domain = await acrossWorkspaces(() =>
    SiteDomain.findOne({ host, status: 'active' }, { workspaceId: 1 }).lean(),
  );
  const workspace = domain && (await Workspace.findById(domain.workspaceId, { slug: 1, modules: 1 }).lean());
  return workspace ? { slug: workspace.slug, served: workspace.modules.includes('site') } : null;
}

// M25 (SIT-02): whether a name of somebody else's may have a certificate fetched for it: from the moment its record at
// the domain's provider was seen right. The server asks before it fetches one (`/api/address/known`).
export async function domainKnown(host: string): Promise<boolean> {
  await db();
  const known = await acrossWorkspaces(() => SiteDomain.exists({ host, status: { $in: ['issuing', 'active'] } }));
  return known !== null;
}

// The host the person typed, as a request's headers have it: `x-forwarded-host` first, then `host`, the order Next uses
// to check a Server Action's origin, so the workspace and that check always read the same host. The proxy in front
// overwrites `x-forwarded-host` (03 §8.5).
async function typedHost() {
  const sent = await headers();
  const host = normalizeHost(sent.get('x-forwarded-host')?.split(',')[0] ?? sent.get('host'));
  if (!host) return null;
  const { APP_URL, SITE_DOMAIN } = env();
  const kind = classifyHost(host, new URL(APP_URL).hostname, SITE_DOMAIN);
  return kind && { host, kind };
}

// M19 T7b (02 §8.5): where a request is. Null for a host that is neither the main site, nor an address, nor a
// workspace's own domain that is served.
export const requestHost = cache(async (): Promise<RequestHost | null> => {
  const typed = await typedHost();
  if (typed?.kind.at !== 'own') return typed && { host: typed.host, kind: typed.kind };
  const own = await ownHost(typed.host);
  return own?.served ? { host: typed.host, kind: { at: 'address', slug: own.slug } } : null;
});

// The workspace a public page's path names (`proxy.ts` writes it there): an address's own name, or (M25) the name of the
// workspace whose connected domain it is. Null for anything else, and for a domain that is not served.
export async function slugAt(at: string): Promise<string | null> {
  if (SLUG_PATTERN.test(at)) return at;
  const own = normalizeHost(at) === at ? await ownHost(at) : null;
  return own?.served ? own.slug : null;
}

// A page on the very host of this request: a link that stays where the person is.
export function hereUrl(place: RequestHost, path: string): string {
  return ownUrl(place.host, path, env().APP_URL);
}

// M25 (SIT-03): a connected domain whose workspace no longer has the add-on leads to that workspace's address.
export async function leadsToAddress(): Promise<string | null> {
  const typed = await typedHost();
  const own = typed?.kind.at === 'own' ? await ownHost(typed.host) : null;
  return own && !own.served ? own.slug : null;
}

// A workspace as its address shows it to students.
export type School = {
  id: string;
  slug: string;
  name: string;
  kind: WorkspaceKind;
  joining: Joining;
  // M20 (SMP-11): its own logo, shown on its sign-in page and its e-mails in place of the building, and where to ask.
  logo?: string | null;
  contact?: string | null;
  // M25 (SIT-03, SIT-06): its own domain while one is connected, and whether it shows under its own name alone, as
  // a workspace with the add-on does: no page or e-mail of it names us then.
  domain: string | null;
  ownName: boolean;
  // M21 (STO-17): the workspace is suspended and its students keep what they have. Whoever is a student there still
  // signs in and learns; nobody new comes in.
  studentsOnly?: boolean;
};

// The workspace an address is open for: an active one, or (M21, STO-17) a suspended one whose students keep what they
// have. Read live, so a suspended workspace answers nothing at once. M19b (EDG-10): once for a request, because the
// session at an address and the address's own pages both start from the workspace the host names.
export const openWorkspaceAt = cache(async (slug: string) => {
  await db();
  return Workspace.findOne(
    { slug, $or: [{ status: 'active' }, { status: 'suspended', studentsKeep: true }] },
    { slug: 1, name: 1, kind: 1, modules: 1, status: 1, joining: 1, brand: 1, domain: 1 },
  ).lean();
});

// An active workspace alone: what sells, and what anyone new may come into, asks this.
export async function activeWorkspaceAt(slug: string) {
  const found = await openWorkspaceAt(slug);
  return found?.status === 'active' ? found : null;
}

export async function schoolOf(slug: string): Promise<School | null> {
  const found = await openWorkspaceAt(slug);
  return (
    found && {
      id: String(found._id),
      slug: found.slug,
      joining: found.joining,
      domain: found.domain ?? null,
      ...(found.status !== 'active' && { studentsOnly: true }),
      ...schoolLook(found, workspaceUrl(found, '/api/address/logo')),
      ownName: found.modules.includes('site'),
    }
  );
}

// M20 (SMP-11): an address given up in the last 90 days leads to the one that replaced it; null otherwise.
export async function movedTo(slug: string, now: Date): Promise<Place | null> {
  await db();
  const found = await Workspace.findOne(
    { previousSlug: slug, previousSlugUntil: { $gt: now }, status: 'active' },
    { slug: 1, domain: 1 },
  ).lean();
  return found && { slug: found.slug, domain: found.domain ?? null };
}

// J14: an address whose workspace is suspended says the school is closed, rather than that nobody has it. One whose
// students keep what they have is not closed to them (`openWorkspaceAt`).
export async function addressClosed(slug: string): Promise<boolean> {
  await db();
  return (await Workspace.exists({ slug, status: 'suspended', studentsKeep: { $ne: true } })) !== null;
}

// The workspace this address names, with the host as typed: null on the main site and for an address nobody has.
export const hostSchool = cache(async (): Promise<{ school: School; host: string } | null> => {
  const place = await requestHost();
  if (place?.kind.at !== 'address') return null;
  const school = await schoolOf(place.kind.slug);
  return school && { school, host: place.host };
});
