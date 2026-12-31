import 'server-only';
import { notFound } from 'next/navigation';
import { workspaceUrl } from '@/lib/auth/address';
import { activeWorkspaceAt, slugAt } from '@/lib/auth/host';
import { openPayLink } from '@/lib/auth/pay-link';
import { getViewer } from '@/lib/auth/session';
import { roomFor } from '@/lib/data/enrolment';
import { getStoreState } from '@/lib/data/platform-settings';
import { db } from '@/lib/db';
import { openOn } from '@/lib/domain/membership';
import { splitSale } from '@/lib/domain/money';
import { accessFrom, opensAt } from '@/lib/domain/store';
import { cleanLoginId } from '@/lib/domain/student-id';
import { istDayKey } from '@/lib/domain/time';
import { checkoutOptions } from '@/lib/integrations/payments';
import type { CheckoutOptions } from '@/lib/integrations/payments-browser';
import { Enrollment } from '@/lib/models/enrollment';
import { Listing } from '@/lib/models/listing';
import { Membership } from '@/lib/models/membership';
import { Order } from '@/lib/models/order';
import { TestGrant } from '@/lib/models/test-grant';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { Email } from '@/lib/schemas/auth';
import type { Access, OrderStatus, Pricing, SaleItem, StateCode } from '@/lib/schemas/store';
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

// Why a page cannot be bought by this person now, or null when it can: its last day or its run's has passed, they have
// it and it is still open to them, or its run has no seat left.
export type Refusal = 'ended' | 'owned' | 'full';
export async function refusalFor(page: OnSale, learnerId: string, now: Date): Promise<Refusal | null> {
  if (page.access.kind === 'until' && page.access.until < istDayKey(now)) return 'ended';
  const open = openOn(now);
  const theirs =
    page.item === 'course'
      ? await Enrollment.exists({ offeringId: page.offeringId, studentId: learnerId, status: 'active', ...open })
      : await TestGrant.exists({
          ...(page.item === 'series' ? { seriesId: page.itemId } : { assessmentId: page.itemId }),
          userId: learnerId,
          ...open,
        });
  if (theirs) return 'owned';
  if (page.item !== 'course' || !page.offeringId) return null;
  const { state } = await roomFor(page.offeringId, { known: [learnerId], now });
  return state === 'open' ? null : state;
}

// STO-22 (§10.12): who will learn from what is bought. `me`: the buyer. For someone else, what was typed is an ID, and
// then the member of this workspace who signs in with it, or an e-mail, and then that account, made as an invited one
// if nobody has it yet (the purchase makes them a student here when it is given). Nothing tells the buyer whether an
// e-mail had an account. Null for an ID nobody here has, and for what is neither.
export async function learnerOf(
  buyer: { id: string; email: string | null },
  who: 'me' | 'other',
  typed: string,
): Promise<{ id: string; by: 'me' | 'id' | 'email' } | null> {
  if (who === 'me') return { id: buyer.id, by: 'me' };
  await db();
  if (typed.includes('@')) {
    const email = Email.safeParse(typed);
    if (!email.success) return null;
    if (email.data === buyer.email) return { id: buyer.id, by: 'me' };
    const account =
      (await User.findOne({ email: email.data }, { _id: 1 }).lean()) ??
      (await User.create({ name: email.data.split('@')[0], email: email.data, status: 'invited' }));
    return { id: String(account._id), by: 'email' };
  }
  const loginId = cleanLoginId(typed);
  const member = loginId ? await Membership.findOne({ loginId }, { userId: 1 }).lean() : null;
  return member && { id: String(member.userId), by: 'id' };
}

export type Checkout = {
  state: 'open' | 'closed' | Refusal;
  workspace: { id: string; slug: string; domain: string | null; name: string };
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
  // Their newest order of this page, if any: a return from paying reads how it stands (J2 step 7).
  // `gift`: bought for someone else to learn from (STO-22).
  order: { ref: string; status: OrderStatus; problem: string | null; gift: boolean } | null;
  opens: string;
};

// The checkout of the page `pageSlug` at the address `workspaceSlug`. Not found unless the page is on sale.
export async function getCheckout(at: string, pageSlug: string): Promise<Checkout> {
  // `at` is the address's name or, on the workspace's own domain, the domain (`proxy.ts`).
  const workspaceSlug = await slugAt(at);
  if (!workspaceSlug || !SLUG_PATTERN.test(pageSlug)) notFound();
  const workspace = await activeWorkspaceAt(workspaceSlug);
  if (!workspace) notFound();
  const id = String(workspace._id);
  const [store, viewer] = await Promise.all([getStoreState(), getViewer()]);
  const here = viewer?.workspace?.id === id ? viewer : null;
  return withWorkspace(id, async () => {
    const page = await pageOnSale(pageSlug);
    if (!page) notFound();
    const [account, membership, refusal, order] = await Promise.all([
      here && User.findById(here.id, { phone: 1, state: 1 }).lean(),
      here && Membership.findOne({ userId: here.id }, { phoneShared: 1 }).lean(),
      here && refusalFor(page, here.id, new Date()),
      here &&
        Order.findOne({ buyerId: here.id, listingId: page.id }, { ref: 1, status: 1, problem: 1, learnerId: 1 })
          .sort({ _id: -1 })
          .lean(),
    ]);
    return {
      state: !store.open ? 'closed' : (refusal ?? 'open'),
      workspace: { id, slug: workspace.slug, domain: workspace.domain ?? null, name: workspace.name },
      page,
      gst: splitSale({ amount: page.price, feeBps: 0 }).gst,
      buyer: here && {
        name: here.name,
        email: here.email,
        phone: account?.phone ?? null,
        state: account?.state ?? null,
        phoneShared: membership?.phoneShared ?? false,
      },
      order: order && {
        ref: order.ref,
        status: order.status,
        problem: order.problem ?? null,
        gift: here !== null && String(order.learnerId) !== here.id,
      },
      opens: opensAt(page),
    };
  });
}

// The payment page of one order (J2 step 6). `pay`: what is bought, from whom, for how much, and what the gateway's
// window needs; `done`: the order is no longer waiting to be paid, and `back` is where its buyer sees how it stands;
// `ended`: the link is altered or over half an hour old.
export type PayPage =
  | { state: 'ended' }
  | { state: 'done'; back: string }
  | {
      state: 'pay';
      listing: { id: string; title: string; cover: boolean };
      school: string;
      amount: number;
      gst: number;
      options: CheckoutOptions;
      back: string;
      // The workspace's own page, for someone who decides not to pay.
      home: string;
    };

// Nobody is signed in on the payment page: the sealed link names the one order it may show.
export async function getPayPage(seal: string): Promise<PayPage> {
  const link = await openPayLink(seal);
  if (!link) return { state: 'ended' };
  await db();
  return withWorkspace(link.workspaceId, async () => {
    const order = await Order.findById(link.orderId, {
      title: 1,
      amount: 1,
      gst: 1,
      status: 1,
      listingId: 1,
      buyerId: 1,
      'buyer.name': 1,
      'buyer.email': 1,
      'gateway.orderId': 1,
    }).lean();
    if (!order) return { state: 'ended' };
    const [workspace, listing, account] = await Promise.all([
      Workspace.findById(link.workspaceId, { name: 1, slug: 1, domain: 1 }).lean(),
      Listing.findById(order.listingId, { slug: 1, coverKey: 1 }).lean(),
      User.findById(order.buyerId, { phone: 1 }).lean(),
    ]);
    if (!workspace || !listing) return { state: 'ended' };
    const back = workspaceUrl(workspace, `/c/${listing.slug}/buy?paid=1`);
    if (order.status !== 'created') return { state: 'done', back };
    if (!order.gateway?.orderId) return { state: 'ended' };
    return {
      state: 'pay',
      listing: { id: String(listing._id), title: order.title, cover: Boolean(listing.coverKey) },
      school: workspace.name,
      amount: order.amount,
      gst: order.gst,
      options: checkoutOptions({
        gatewayOrderId: order.gateway.orderId,
        amount: order.amount,
        title: order.title,
        prefill: { name: order.buyer.name, email: order.buyer.email, phone: account?.phone ? `+${account.phone}` : '' },
      }),
      back,
      home: workspaceUrl(workspace, `/c/${listing.slug}`),
    };
  });
}
