'use server';

import { refresh } from 'next/cache';
import { cookies } from 'next/headers';
import { action, publicAction } from '@/lib/action';
import { arrivalCookie, readArrival } from '@/lib/auth/arrival';
import { activeWorkspaceAt, hostSchool } from '@/lib/auth/host';
import { sealPayLink } from '@/lib/auth/pay-link';
import type { Viewer } from '@/lib/auth/session';
import { copyToMemberships } from '@/lib/auth/sign-in';
import { learnerOf, pageOnSale, refusalFor, type Refusal } from '@/lib/data/checkout';
import { findCoupon } from '@/lib/data/coupons';
import { createOrder, gatewayOrderFor } from '@/lib/data/orders';
import { getPlatformSetting, getStoreState } from '@/lib/data/platform-settings';
import { db } from '@/lib/db';
import { chargeable, couponDiscount, splitSale } from '@/lib/domain/money';
import { opensAt } from '@/lib/domain/store';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { Membership } from '@/lib/models/membership';
import { User } from '@/lib/models/user';
import { clientIp, limit } from '@/lib/rate-limit';
import { CheckCoupon, PlaceOrder, SaveBuyer, type SaleItem } from '@/lib/schemas/store';
import { withWorkspace } from '@/lib/tenancy';

// M21 (STO-04; J2 to J4): the checkout of a page on a workspace's address. The buyer is signed in there, as any of
// its students is; the browser never sends an amount.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const WORDS: Record<SaleItem, string> = { course: 'course', test: 'test', series: 'test series' };
const fieldError = (field: string, message: string) =>
  new AppError('VALIDATION', 'Please correct the highlighted fields.', { [field]: [message] });
const notValid = (item: SaleItem) => fieldError('coupon', `This coupon is not valid for this ${WORDS[item]}.`);
const REFUSED: Record<Refusal, (item: SaleItem) => AppError> = {
  ended: (item) => new AppError('CLOSED', `This ${WORDS[item]} is no longer on sale: its last day has passed.`),
  owned: (item) => new AppError('CONFLICT', `You already have this ${WORDS[item]}.`),
  full: () => new AppError('CLOSED', 'This course is full.'),
};

// The workspace whose address this is, for someone signed in at it.
async function atAddress(viewer: Viewer): Promise<{ id: string; slug: string }> {
  const here = await hostSchool();
  if (!here || viewer.workspace?.id !== here.school.id)
    throw new AppError('NOT_FOUND', 'This page is not on sale here.');
  return { id: here.school.id, slug: here.school.slug };
}

// What the checkout asks of a buyer, kept on the account for the next time; whether this workspace may see the
// phone number is kept with the membership here.
export const saveBuyer = action({ input: SaveBuyer, can: 'account' }, async ({ sharePhone, ...details }, viewer) => {
  await atAddress(viewer);
  await db();
  await User.updateOne({ _id: viewer.id }, { $set: details });
  if (details.name !== viewer.name) await copyToMemberships(viewer.id, { name: details.name });
  await Membership.updateOne({ userId: viewer.id }, { $set: { phoneShared: sharePhone } });
  refresh();
});

// The price with a coupon, before anything is placed. Nothing says why a code does not count.
export const checkCoupon = publicAction(CheckCoupon, async ({ workspace, course, coupon }) => {
  await limit('coupon-ip', await clientIp(), 20, 15 * MINUTE);
  const found = await activeWorkspaceAt(workspace);
  if (!found) throw notValid('course');
  return withWorkspace(String(found._id), async () => {
    const page = await pageOnSale(course);
    if (!page) throw notValid('course');
    const counted = await findCoupon(coupon, page.id, new Date());
    if (!counted) throw notValid(page.item);
    const discount = couponDiscount(page.price, counted.percent);
    const amount = page.price - discount;
    if (!chargeable(amount)) {
      throw fieldError('coupon', 'This coupon makes the price too small to charge. Ask for a 100 % coupon instead.');
    }
    return {
      code: counted.code,
      percent: counted.percent,
      discount,
      amount,
      gst: splitSale({ amount, feeBps: 0 }).gst,
    };
  });
});

// Places the order and says where to go next: the payment page on the main site, by a sealed link that names this
// order for half an hour; or, with nothing to pay, the thing itself, already theirs.
export const placeOrder = action({ input: PlaceOrder, can: 'account' }, async (input, viewer) => {
  const { slug, coupon: code, adult, who, typed } = input;
  const workspace = await atAddress(viewer);
  await limit('order', viewer.id, 10, HOUR);
  await limit('order-ip', await clientIp(), 30, HOUR);
  if (!(await getStoreState()).open) throw new AppError('CLOSED', 'Selling opens soon.');
  await db();
  const page = await pageOnSale(slug);
  if (!page) throw new AppError('CLOSED', 'This page is no longer on sale.');
  if (page.price > 0 && !adult) throw fieldError('adult', 'Only someone who is 18 or older can buy.');
  if (!viewer.email) throw new AppError('CONFLICT', 'Sign in with your e-mail to buy.');
  const now = new Date();
  // STO-22 (J14): whoever pays may buy it for someone else, by their e-mail or their ID here.
  const learner = await learnerOf({ id: viewer.id, email: viewer.email }, who, typed);
  if (!learner) {
    throw fieldError(
      'typed',
      typed.includes('@') ? 'Enter their e-mail in full, or their ID.' : 'No student here has this ID.',
    );
  }
  const refusal = await refusalFor(page, learner.id, now);
  // Whether an e-mail already has the thing is its owner's to know: they are asked to sign in and see.
  if (refusal === 'owned' && learner.by !== 'me') {
    throw fieldError(
      'typed',
      learner.by === 'id' ? 'They already have this.' : 'Ask them to sign in: it may already be theirs.',
    );
  }
  if (refusal) throw REFUSED[refusal](page.item);
  const [account, membership, policies, counted, jar] = await Promise.all([
    User.findById(viewer.id, { phone: 1, state: 1 }).lean(),
    Membership.findOne({ userId: viewer.id }, { createdAt: 1 }).lean(),
    getPlatformSetting('policies'),
    code ? findCoupon(code, page.id, now) : null,
    cookies(),
  ]);
  if (!account?.phone) throw fieldError('phone', 'Enter your 10-digit mobile number.');
  if (!account.state) throw fieldError('state', 'Choose your State.');
  if (code && !counted) throw notValid(page.item);
  const order = await createOrder({
    page,
    buyer: { id: viewer.id, name: viewer.name, email: viewer.email, state: account.state },
    learnerId: learner.id,
    coupon: counted,
    consent: {
      terms: policies.terms.version,
      refunds: policies.refunds.version,
      privacy: policies.privacy.version,
      ...(adult && { adult }),
    },
    broughtAt: await readArrival(jar.get(arrivalCookie().name)?.value, workspace.id),
    studentSince: membership?.createdAt ?? null,
    now,
  });
  // With nothing to pay it is theirs already: the buyer's own opens; a gift goes back to the checkout, which says so.
  if (order.status !== 'created') return { next: learner.by === 'me' ? opensAt(page) : `/c/${page.slug}/buy?paid=1` };
  await gatewayOrderFor(order);
  return { next: new URL(`/pay/${await sealPayLink(order.id, workspace.id)}`, env().APP_URL).href };
});
