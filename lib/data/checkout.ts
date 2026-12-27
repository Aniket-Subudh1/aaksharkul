import 'server-only';
import { notFound } from 'next/navigation';
import { activeWorkspaceAt } from '@/lib/auth/host';
import { getViewer } from '@/lib/auth/session';
import { getStoreState } from '@/lib/data/platform-settings';
import { splitSale } from '@/lib/domain/money';
import { accessFrom } from '@/lib/domain/store';
import { istDayKey } from '@/lib/domain/time';
import { Enrollment } from '@/lib/models/enrollment';
import { Listing } from '@/lib/models/listing';
import { Membership } from '@/lib/models/membership';
import { TestGrant } from '@/lib/models/test-grant';
import { User } from '@/lib/models/user';
import type { Access, Pricing, SaleItem, StateCode } from '@/lib/schemas/store';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';
import { SLUG_PATTERN } from '@/lib/schemas/workspace';
import { withWorkspace } from '@/lib/tenancy';

// M21 (STO-04; J2 to J4): what the checkout of one page needs. Live, never cached: the price charged is the price
// read here, and the rest is about the person buying.

export type OnSale = {
  id: string;
  item: SaleItem;
  itemId: string;
  offeringId: string | null;
  slug: string;
  title: string;
  pricing: Pricing;
  price: number;
  access: Access;
};

// A page on sale, by its address, inside its workspace. Null for a draft, a page taken off sale, and while the
// workspace is suspended or does not sell.
export async function pageOnSale(slug: string): Promise<OnSale | null> {
  const listing = await Listing.findOne(
    { slug, status: 'published', workspaceActive: true },
    { item: 1, itemId: 1, offeringId: 1, slug: 1, title: 1, pricing: 1, price: 1, access: 1 },
  ).lean();
  return (
    listing && {
      id: String(listing._id),
      item: listing.item,
      itemId: String(listing.itemId),
      offeringId: listing.offeringId ? String(listing.offeringId) : null,
      slug: listing.slug,
      title: listing.title,
      pricing: listing.pricing,
      price: listing.pricing === 'free' ? 0 : listing.price,
      access: accessFrom(listing.access),
    }
  );
}

// Where what was bought opens for its learner.
export function opensAt(page: Pick<OnSale, 'item' | 'itemId' | 'offeringId'>): string {
  if (page.item === 'course') return `/courses/${page.offeringId ?? ''}`;
  return page.item === 'series' ? `/tests/series/${page.itemId}` : `/tests/${page.itemId}`;
}

// Why a page cannot be bought by this person now, or null when it can: its last day has passed, they have it and it
// is still open to them, or its run has no seat left.
export type Refusal = 'ended' | 'owned' | 'full';
export async function refusalFor(page: OnSale, learnerId: string, now: Date): Promise<Refusal | null> {
  if (page.access.kind === 'until' && page.access.until < istDayKey(now)) return 'ended';
  const open = { $or: [{ accessUntil: null }, { accessUntil: { $gt: now } }] };
  const theirs =
    page.item === 'course'
      ? await Enrollment.exists({ offeringId: page.offeringId, studentId: learnerId, status: 'active', ...open })
      : await TestGrant.exists({
          ...(page.item === 'series' ? { seriesId: page.itemId } : { assessmentId: page.itemId }),
          userId: learnerId,
          ...open,
        });
  if (theirs) return 'owned';
  if (page.item === 'course' && (await Enrollment.countDocuments({ offeringId: page.offeringId })) >= MAX_ENROLLMENTS) {
    return 'full';
  }
  return null;
}

export type Checkout = {
  state: 'open' | 'closed' | Refusal;
  workspace: { id: string; slug: string; name: string };
  page: OnSale;
  // The GST inside the price, for the summary line.
  gst: number;
  // Whoever is signed in at this address, with what the checkout asks for and already has; null signed out.
  buyer: {
    name: string;
    email: string | null;
    phone: string | null;
    state: StateCode | null;
    phoneShared: boolean;
  } | null;
  opens: string;
};

// The checkout of the page `pageSlug` at the address `workspaceSlug`. Not found unless the page is on sale.
export async function getCheckout(workspaceSlug: string, pageSlug: string): Promise<Checkout> {
  if (!SLUG_PATTERN.test(workspaceSlug) || !SLUG_PATTERN.test(pageSlug)) notFound();
  const workspace = await activeWorkspaceAt(workspaceSlug);
  if (!workspace) notFound();
  const id = String(workspace._id);
  const [store, viewer] = await Promise.all([getStoreState(), getViewer()]);
  const here = viewer?.workspace?.id === id ? viewer : null;
  return withWorkspace(id, async () => {
    const page = await pageOnSale(pageSlug);
    if (!page) notFound();
    const [account, membership, refusal] = await Promise.all([
      here && User.findById(here.id, { phone: 1, state: 1 }).lean(),
      here && Membership.findOne({ userId: here.id }, { phoneShared: 1 }).lean(),
      here && refusalFor(page, here.id, new Date()),
    ]);
    return {
      state: !store.open ? 'closed' : (refusal ?? 'open'),
      workspace: { id, slug: workspace.slug, name: workspace.name },
      page,
      gst: splitSale({ amount: page.price, feeBps: 0 }).gst,
      buyer: here && {
        name: here.name,
        email: here.email,
        phone: account?.phone ?? null,
        state: account?.state ?? null,
        phoneShared: membership?.phoneShared ?? false,
      },
      opens: opensAt(page),
    };
  });
}
