import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { workspaceUrl } from '@/lib/auth/address';
import { db } from '@/lib/db';
import { schoolLook } from '@/lib/domain/email-templates';
import { classifyHost, normalizeHost, type HostKind } from '@/lib/domain/hosts';
import { env } from '@/lib/env';
import { Workspace } from '@/lib/models/workspace';
import type { WorkspaceKind } from '@/lib/schemas/modules';
import type { Joining } from '@/lib/schemas/workspace';

export type RequestHost = { host: string; kind: HostKind };

// M19 T7b (02 §8.5): the host the person typed. `x-forwarded-host` first, then `host`: the order Next uses to check a
// Server Action's origin, so the workspace and that check always read the same host. The proxy in front overwrites
// `x-forwarded-host` (03 §8.5). Null for a host that is neither the main site nor one of the addresses.
export const requestHost = cache(async (): Promise<RequestHost | null> => {
  const sent = await headers();
  const host = normalizeHost(sent.get('x-forwarded-host')?.split(',')[0] ?? sent.get('host'));
  if (!host) return null;
  const { APP_URL, SITE_DOMAIN } = env();
  const kind = classifyHost(host, new URL(APP_URL).hostname, SITE_DOMAIN);
  return kind && { host, kind };
});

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
    { slug: 1, name: 1, kind: 1, modules: 1, status: 1, joining: 1, brand: 1 },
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
      ...(found.status !== 'active' && { studentsOnly: true }),
      ...schoolLook(found, workspaceUrl(found.slug, '/api/address/logo')),
    }
  );
}

// M20 (SMP-11): an address given up in the last 90 days leads to the one that replaced it; null otherwise.
export async function movedTo(slug: string, now: Date): Promise<string | null> {
  await db();
  const found = await Workspace.findOne(
    { previousSlug: slug, previousSlugUntil: { $gt: now }, status: 'active' },
    { slug: 1 },
  ).lean();
  return found?.slug ?? null;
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
