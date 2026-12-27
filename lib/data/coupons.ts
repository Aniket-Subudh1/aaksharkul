import 'server-only';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { couponState, type CouponState } from '@/lib/domain/store';
import { Coupon } from '@/lib/models/coupon';
import { Listing } from '@/lib/models/listing';

// M21 (STO-07): a workspace's coupons. A sale with one is the workspace's own, whoever brought the learner (D13).

export const COUPONS_PAGE = 10;

export type CouponRow = {
  id: string;
  code: string;
  percent: number;
  // Null: every thing the workspace sells.
  listing: { id: string; title: string } | null;
  uses: number;
  maxUses: number | null;
  endsAt: Date | null;
  state: CouponState;
};

// The Coupons tab: the newest first.
export async function listCoupons(page: number): Promise<{ rows: CouponRow[]; total: number }> {
  // Where the workspace does not sell there is no such list, whoever asks; where it does, it is for who manages selling.
  await requireViewer('member');
  await requireModule('store');
  await requireViewer('store.manage');
  await db();
  const [coupons, total] = await Promise.all([
    Coupon.find({}, { code: 1, percent: 1, listingId: 1, uses: 1, maxUses: 1, endsAt: 1, active: 1 })
      .sort({ _id: -1 })
      .skip((Math.max(page, 1) - 1) * COUPONS_PAGE)
      .limit(COUPONS_PAGE)
      .lean(),
    Coupon.countDocuments({}),
  ]);
  const ids = coupons.flatMap((coupon) => (coupon.listingId ? [coupon.listingId] : []));
  const listings = ids.length > 0 ? await Listing.find({ _id: { $in: ids } }, { title: 1 }).lean() : [];
  const titles = new Map(listings.map((listing) => [String(listing._id), listing.title]));
  const now = new Date();
  return {
    total,
    rows: coupons.map((coupon) => {
      const listingId = coupon.listingId ? String(coupon.listingId) : null;
      return {
        id: String(coupon._id),
        code: coupon.code,
        percent: coupon.percent,
        listing: listingId ? { id: listingId, title: titles.get(listingId) ?? 'A page no longer there' } : null,
        uses: coupon.uses,
        maxUses: coupon.maxUses ?? null,
        endsAt: coupon.endsAt ?? null,
        state: couponState(coupon, now),
      };
    }),
  };
}

// What a new coupon can be for: every page of the workspace that the platform has not taken off sale, newest first.
export async function listCouponPages(): Promise<{ id: string; title: string }[]> {
  await requireViewer('member');
  await requireModule('store');
  await requireViewer('store.manage');
  await db();
  const pages = await Listing.find({ status: { $in: ['draft', 'published'] } }, { title: 1 })
    .sort({ _id: -1 })
    .limit(100)
    .lean();
  return pages.map((page) => ({ id: String(page._id), title: page.title }));
}

// The coupon a code names, if it gives its discount on this page now. For the checkout, which runs in the page's
// workspace; nothing says why a code does not count.
export async function findCoupon(
  code: string,
  listingId: string,
  now: Date,
): Promise<{ id: string; code: string; percent: number } | null> {
  await db();
  const coupon = await Coupon.findOne(
    { code },
    { code: 1, percent: 1, listingId: 1, uses: 1, maxUses: 1, endsAt: 1, active: 1 },
  ).lean();
  if (!coupon || couponState(coupon, now) !== 'running') return null;
  if (coupon.listingId && String(coupon.listingId) !== listingId) return null;
  return { id: String(coupon._id), code: coupon.code, percent: coupon.percent };
}
