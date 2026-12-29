import { Types } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCoupon, endCoupon, restartCoupon } from '@/app/(app)/earnings/coupons/actions';
import { checkCoupon, placeOrder, saveBuyer } from '@/app/(public)/school/[workspace]/c/[slug]/buy/actions';
import { sharePhone } from '@/app/(app)/profile/actions';
import { GET as go } from '@/app/(public)/(site)/explore/go/[listingId]/route';
import { arrivalCookie, keepArrival, readArrival, sealArrival } from '@/lib/auth/arrival';
import { openPayLink, sealPayLink } from '@/lib/auth/pay-link';
import { signIn } from '@/lib/auth/session';
import { getCheckout, learnerOf } from '@/lib/data/checkout';
import { getMember } from '@/lib/data/people';
import { getMyPurchase } from '@/lib/data/purchases';
import { getPhoneSharing } from '@/lib/data/users';
import { COUPONS_PAGE, findCoupon, listCoupons } from '@/lib/data/coupons';
import { fulfilOrder } from '@/lib/data/orders';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { couponEnd } from '@/lib/domain/store';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { AppError } from '@/lib/errors';
import { createGatewayOrder } from '@/lib/integrations/payments';
import { AuditLog } from '@/lib/models/audit-log';
import { Coupon } from '@/lib/models/coupon';
import { Earning } from '@/lib/models/earning';
import { Enrollment } from '@/lib/models/enrollment';
import { Listing } from '@/lib/models/listing';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Order } from '@/lib/models/order';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { Role } from '@/lib/models/role';
import { TestGrant } from '@/lib/models/test-grant';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';
import { withWorkspace } from '@/lib/tenancy';
import {
  addressHost,
  fillRun,
  form,
  makeCourse,
  makeIdStudent,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';
import { browser, MAIN_HOST, switchBrowser } from '../next-request';

// M21 T8 (STO-04, STO-07; J2 to J4): coupons, the marketplace's link, the checkout and the order it places. The
// gateway is a stand-in: only its order call is replaced, so the store's gate still reads whether its keys are set.

vi.mock('@/lib/integrations/payments', async (original) => ({
  ...(await original<typeof import('@/lib/integrations/payments')>()),
  createGatewayOrder: vi.fn(),
}));
const gateway = vi.mocked(createGatewayOrder);

const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const MODULES = ['core', 'courses', 'assessments', 'tests', 'store'];
const DAY = 24 * 60 * 60_000;
const written = (text: string) => ({
  doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
  version: 3,
  updatedAt: new Date(),
});

let owner: Awaited<ReturnType<typeof makeUser>>;
let slug = '';
let n = 0;
// Each run of this file is its own network, so an hour's limits of one run do not meet the next.
const NETWORK = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

async function openStore() {
  const by = newId();
  const at = new Date();
  const person = { email: 'help@example.test', phone: '+91 674 123 4567', address: 'Bhubaneswar' };
  await PlatformSetting.create([
    {
      _id: 'seller',
      value: { ...person, legalName: 'A Company', state: 'OD', gstin: '21ABCDE1234F1Z5' },
      updatedBy: by,
      updatedAt: at,
    },
    { _id: 'grievance', value: { ...person, name: 'A Person', designation: 'Officer' }, updatedBy: by, updatedAt: at },
    { _id: 'tax', value: { sac: '999293', confirmed: true, confirmedOn: '2027-01-10' }, updatedBy: by, updatedAt: at },
    {
      _id: 'policies',
      value: { terms: written('a'), teachers: written('b'), refunds: written('c'), privacy: written('d') },
      updatedBy: by,
      updatedAt: at,
    },
  ]);
}

type Access = { kind: 'always' } | { kind: 'days'; days: number } | { kind: 'until'; until: string };

// A course on sale: one course, one run that is open, and its page.
async function onSale(
  over: { price?: number; status?: 'draft' | 'published' | 'removed'; access?: Access; active?: boolean } = {},
) {
  const i = ++n;
  const made = await makeCourse({ title: `Physics ${i}` });
  const run = await makeOffering({ courseId: made._id, title: made.title, status: 'active' });
  const price = over.price ?? 49_900;
  const page = await Listing.create({
    item: 'course',
    itemId: made._id,
    courseId: made._id,
    offeringId: run._id,
    slug: `physics-${i}`,
    title: made.title,
    pricing: price === 0 ? 'free' : 'paid',
    price,
    status: over.status ?? 'published',
    publishedAt: new Date(),
    workspaceActive: over.active ?? true,
    ...(over.access && { access: over.access }),
  });
  return { id: String(page._id), slug: page.slug, title: made.title, offeringId: run._id, runId: String(run._id) };
}

// A test or a series on sale, by its id alone: the checkout never opens the thing itself.
async function testOnSale(item: 'test' | 'series') {
  const itemId = newId();
  const page = await Listing.create({
    item,
    itemId,
    slug: `${item}-${++n}`,
    title: `A ${item} ${n}`,
    pricing: 'paid',
    price: 9_900,
    status: 'published',
  });
  return { id: String(page._id), slug: page.slug, itemId };
}

// A new person at the workspace's address, signed in there, with what the checkout asks for, on a network of their own.
async function buyer(details: { phone?: string; state?: string } | null = { phone: '919876543210', state: 'OD' }) {
  const person = await makeUser();
  if (details) await User.updateOne({ _id: person._id }, { $set: details });
  await signInAtAddress(person, slug);
  browser.ip = `${NETWORK}.${++n % 250}`;
  return person;
}

const pay = (page: { slug: string }, over: Record<string, string> = {}) =>
  placeOrder(form({ slug: page.slug, consent: 'true', adult: 'true', ...over }));
const orderOf = (buyerId: Types.ObjectId, listingId: string) =>
  Order.find({ buyerId, listingId }).sort({ _id: 1 }).lean();
const audits = async (entityId: Types.ObjectId | string | undefined) =>
  (await AuditLog.find({ entityId }).sort({ at: 1, _id: 1 }).lean()).map((entry) => entry.action);
const sealOf = (next: string) => decodeURIComponent(new URL(next).pathname.replace('/pay/', ''));
// The marketplace brought this browser here `ago` milliseconds back.
async function broughtHere(ago: number, workspaceId = TEST_WORKSPACE_ID) {
  const kept = await keepArrival(await sealArrival(workspaceId, Date.now() - ago));
  browser.cookies.set(arrivalCookie().name, kept ?? '');
}

beforeAll(async () => {
  await db();
  await Promise.all([Listing, Order, Coupon, Earning, AuditLog].map((model) => model.createIndexes()));
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
  slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
  owner = await makeUser({ presets: ['owner'] });
});

afterAll(async () => {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { status: 'active', modules: MODULES } });
});

// Live classes hold a run at a thousand students: set until the test ends.
const atMostAThousand = () =>
  Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: [...MODULES, 'live'] } });

afterEach(async () => {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
});

beforeEach(() => {
  gateway.mockReset();
  gateway.mockImplementation(async ({ ref }) => ({ id: `order_For${ref.replace('-', '')}` }));
});

describe('while the store is closed', () => {
  it('places nothing, and the checkout says so', async () => {
    const page = await onSale();
    const person = await buyer();
    expect(await pay(page)).toEqual({ ok: false, code: 'CLOSED', message: 'Selling opens soon.' });
    expect(await orderOf(person._id, page.id)).toEqual([]);
    expect((await getCheckout(slug, page.slug)).state).toBe('closed');
    await openStore();
    expect((await getCheckout(slug, page.slug)).state).toBe('open');
  });
});

describe('coupons (STO-07)', () => {
  it('makes one, upper-case, ending with the last moment of its day in India, and writes who made it', async () => {
    await signInAs(owner);
    const page = await onSale();
    const made = await createCoupon(
      form({ code: ' launch20 ', percent: '20', listingId: page.id, maxUses: '100', endsOn: '2099-12-31' }),
    );
    expect(made).toMatchObject({ ok: true });
    const coupon = await Coupon.findOne({ code: 'LAUNCH20' }).lean();
    expect(coupon).toMatchObject({ percent: 20, maxUses: 100, uses: 0, active: true, createdBy: owner._id });
    expect(String(coupon?.listingId)).toBe(page.id);
    expect(coupon?.endsAt).toEqual(couponEnd('2099-12-31'));
    expect(coupon?.endsAt?.toISOString()).toBe('2099-12-31T18:29:59.999Z');
    expect(await audits(coupon?._id)).toEqual(['coupon.created']);
  });

  it('makes one for everything the workspace sells, with no end and no limit', async () => {
    await signInAs(owner);
    expect(await createCoupon(form({ code: 'FRIENDS', percent: '10' }))).toMatchObject({ ok: true });
    expect(await Coupon.findOne({ code: 'FRIENDS' }).lean()).toMatchObject({ listingId: null, maxUses: null });
    expect((await Coupon.findOne({ code: 'FRIENDS' }).lean())?.endsAt).toBeUndefined();
  });

  it('refuses a code already used here, a day gone by, a page that is not the workspace’s, and bad numbers', async () => {
    await signInAs(owner);
    expect(await createCoupon(form({ code: 'FRIENDS', percent: '15' }))).toMatchObject({
      code: 'CONFLICT',
      fieldErrors: { code: ['That code is already used in your workspace.'] },
    });
    const yesterday = istDayKey(new Date(Date.now() - DAY));
    expect(await createCoupon(form({ code: 'OLDDAY', percent: '15', endsOn: yesterday }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { endsOn: ['Choose today or a later day.'] },
    });
    expect(await createCoupon(form({ code: 'TODAY1', percent: '15', endsOn: istDayKey(new Date()) }))).toMatchObject({
      ok: true,
    });
    expect(await createCoupon(form({ code: 'NOPAGE', percent: '15', listingId: String(newId()) }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { listingId: ['Choose a page.'] },
    });
    const bads: Record<string, string>[] = [
      { code: 'ab', percent: '10' },
      { code: 'TWENTYONE-LETTERS-LONG', percent: '10' },
      { code: 'ZERO', percent: '0' },
      { code: 'OVER', percent: '101' },
      { code: 'HALF', percent: '12.5' },
      { code: 'USES', percent: '10', maxUses: '0' },
    ];
    for (const bad of bads) {
      expect(await createCoupon(form(bad)), bad.code).toMatchObject({ code: 'VALIDATION' });
    }
    expect(await Coupon.countDocuments({ code: { $in: ['OLDDAY', 'NOPAGE', 'ZERO', 'OVER', 'HALF', 'USES'] } })).toBe(
      0,
    );
  });

  it('ends one and starts it again, each once, each written down', async () => {
    await signInAs(owner);
    await createCoupon(form({ code: 'DIWALI50', percent: '50' }));
    const coupon = await Coupon.findOne({ code: 'DIWALI50' }, { _id: 1 }).lean();
    const ref = () => form({ couponId: String(coupon?._id) });
    expect(await endCoupon(ref())).toEqual({ ok: true, data: undefined });
    expect(await endCoupon(ref())).toEqual({ ok: true, data: undefined });
    expect((await Coupon.findById(coupon?._id).lean())?.active).toBe(false);
    expect(await restartCoupon(ref())).toEqual({ ok: true, data: undefined });
    expect((await Coupon.findById(coupon?._id).lean())?.active).toBe(true);
    expect(await audits(coupon?._id)).toEqual(['coupon.created', 'coupon.ended', 'coupon.restarted']);
    await expect(endCoupon(form({ couponId: String(newId()) }))).rejects.toMatchObject(NOT_FOUND);
  });

  it('is for whoever may manage selling, in a workspace that sells', async () => {
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await createCoupon(form({ code: 'TEACHER', percent: '10' }))).toMatchObject({ code: 'FORBIDDEN' });
    await expect(listCoupons(1)).rejects.toThrow();
    await signInAs(owner);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES.filter((m) => m !== 'store') } });
    try {
      expect(await createCoupon(form({ code: 'NOSTORE', percent: '10' }))).toMatchObject({ code: 'NOT_FOUND' });
      await expect(listCoupons(1)).rejects.toMatchObject(NOT_FOUND);
    } finally {
      await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
    }
  });

  it('lists the newest first, ten a page, each with what it is for and whether it still runs', async () => {
    await signInAs(owner);
    await Coupon.deleteMany({});
    const page = await onSale();
    const by = owner._id;
    await Coupon.create([
      { code: 'RUNNING', percent: 10, createdBy: by },
      { code: 'ENDED', percent: 10, active: false, createdBy: by },
      { code: 'EXPIRED', percent: 10, endsAt: new Date(Date.now() - 1_000), createdBy: by },
      { code: 'USEDUP', percent: 10, maxUses: 3, uses: 3, createdBy: by },
      { code: 'ONEPAGE', percent: 25, listingId: page.id, maxUses: 100, uses: 12, createdBy: by },
    ]);
    const first = await listCoupons(1);
    expect(first.total).toBe(5);
    expect(first.rows.map((row) => [row.code, row.state])).toEqual([
      ['ONEPAGE', 'running'],
      ['USEDUP', 'used_up'],
      ['EXPIRED', 'expired'],
      ['ENDED', 'ended'],
      ['RUNNING', 'running'],
    ]);
    expect(first.rows[0]).toMatchObject({
      percent: 25,
      uses: 12,
      maxUses: 100,
      listing: { id: page.id, title: page.title },
    });
    expect(first.rows[4]).toMatchObject({ listing: null, maxUses: null, endsAt: null });
    await Coupon.create(Array.from({ length: 7 }, (_, i) => ({ code: `MORE${i}`, percent: 5, createdBy: by })));
    expect(COUPONS_PAGE).toBe(10);
    expect((await listCoupons(1)).rows).toHaveLength(10);
    expect((await listCoupons(2)).rows.map((row) => row.code)).toEqual(['ENDED', 'RUNNING']);
    expect((await listCoupons(3)).rows).toEqual([]);
  });

  it('counts at the checkout only while it runs, and only for its own page', async () => {
    const [page, other] = [await onSale(), await onSale()];
    const now = new Date();
    const by = owner._id;
    await Coupon.create([
      { code: 'ANYPAGE', percent: 10, createdBy: by },
      { code: 'THISPAGE', percent: 20, listingId: page.id, createdBy: by },
      { code: 'STOPPED', percent: 10, active: false, createdBy: by },
      { code: 'PASTDAY', percent: 10, endsAt: new Date(now.getTime() - 1), createdBy: by },
      { code: 'LASTMOMENT', percent: 10, endsAt: now, createdBy: by },
      { code: 'ALLUSED', percent: 10, maxUses: 1, uses: 1, createdBy: by },
    ]);
    expect(await findCoupon('ANYPAGE', page.id, now)).toMatchObject({ code: 'ANYPAGE', percent: 10 });
    expect(await findCoupon('ANYPAGE', other.id, now)).toMatchObject({ percent: 10 });
    expect(await findCoupon('THISPAGE', page.id, now)).toMatchObject({ percent: 20 });
    expect(await findCoupon('THISPAGE', other.id, now)).toBeNull();
    expect(await findCoupon('LASTMOMENT', page.id, now)).toMatchObject({ percent: 10 });
    for (const code of ['STOPPED', 'PASTDAY', 'ALLUSED', 'NOSUCHCODE']) {
      expect(await findCoupon(code, page.id, now), code).toBeNull();
    }
  });

  it('is its workspace’s alone', async () => {
    const other = await createWorkspaceFor(
      { id: String(owner._id), name: owner.name, email: owner.email },
      'Another shop',
    );
    await Coupon.create({ code: 'OURSONLY', percent: 10, createdBy: owner._id });
    await withWorkspace(other.id, async () => {
      expect(await Coupon.countDocuments({})).toBe(0);
      expect(await findCoupon('OURSONLY', String(newId()), new Date())).toBeNull();
      // The same code may be another workspace's too.
      await Coupon.create({ code: 'OURSONLY', percent: 40, createdBy: owner._id });
    });
    expect(await findCoupon('OURSONLY', String(newId()), new Date())).toMatchObject({ percent: 10 });
  });
});

describe('where a marketplace card leads (STO-07, J3)', () => {
  const ask = (id: unknown) =>
    go(new Request(`http://${MAIN_HOST}/explore/go/${String(id)}`), {
      params: Promise.resolve({ listingId: String(id) }),
    });

  it('opens the page on its workspace’s address with a sealed note of the arrival', async () => {
    const page = await onSale();
    switchBrowser(new Map());
    const before = Date.now();
    const res = await ask(page.id);
    expect(res.status).toBe(302);
    const to = new URL(res.headers.get('location') ?? '');
    expect(to.host).toBe(addressHost(slug));
    expect(to.pathname).toBe(`/c/${page.slug}`);
    const kept = await keepArrival(to.searchParams.get('m') ?? '');
    const at = await readArrival(kept ?? undefined, TEST_WORKSPACE_ID);
    expect(at?.getTime()).toBeGreaterThanOrEqual(before);
    expect(at?.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('takes someone signed in on the main site through the hop, so they arrive signed in', async () => {
    const page = await onSale();
    switchBrowser(new Map());
    await signIn({ id: String(owner._id), sessionVersion: owner.sessionVersion });
    const to = new URL((await ask(page.id)).headers.get('location') ?? '');
    expect(to.host).toBe(addressHost(slug));
    expect(to.pathname).toBe('/hop');
    const next = to.searchParams.get('next') ?? '';
    expect(next.startsWith(`/c/${page.slug}?m=`)).toBe(true);
    expect(next.length).toBeLessThanOrEqual(500);
  });

  it('leads back to the marketplace for a page that is not on sale, or not a page', async () => {
    switchBrowser(new Map());
    const pages = [
      (await onSale({ status: 'draft' })).id,
      (await onSale({ status: 'removed' })).id,
      (await onSale({ active: false })).id,
      String(newId()),
      'nonsense',
    ];
    for (const id of pages) {
      const res = await ask(id);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(`http://${MAIN_HOST}/explore`);
    }
    const page = await onSale();
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { status: 'suspended' } });
    expect((await ask(page.id)).headers.get('location')).toBe(`http://${MAIN_HOST}/explore`);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { status: 'active' } });
  });
});

describe('the checkout’s read', () => {
  it('gives the live price with the GST inside it, and nothing about a buyer signed out', async () => {
    const page = await onSale();
    switchBrowser(new Map(), undefined, addressHost(slug));
    const checkout = await getCheckout(slug, page.slug);
    expect(checkout).toMatchObject({
      state: 'open',
      workspace: { id: TEST_WORKSPACE_ID, slug },
      page: {
        id: page.id,
        item: 'course',
        title: page.title,
        pricing: 'paid',
        price: 49_900,
        access: { kind: 'always' },
      },
      gst: 7_612,
      buyer: null,
      opens: `/courses/${page.runId}`,
    });
    await Listing.updateOne({ _id: page.id }, { $set: { price: 59_900 } });
    expect((await getCheckout(slug, page.slug)).page.price).toBe(59_900);
  });

  it('fills in what the account already has, for whoever is signed in at this address', async () => {
    const page = await onSale();
    const person = await buyer({ phone: '919876543210', state: 'KA' });
    await Membership.updateOne({ userId: person._id }, { $set: { phoneShared: true } });
    expect((await getCheckout(slug, page.slug)).buyer).toEqual({
      name: person.name,
      email: person.email,
      phone: '919876543210',
      state: 'KA',
      phoneShared: true,
    });
    await buyer(null);
    expect((await getCheckout(slug, page.slug)).buyer).toMatchObject({ phone: null, state: null, phoneShared: false });
  });

  it('says when it is already theirs, when its last day has passed, and when the run is full', async () => {
    const page = await onSale();
    const person = await buyer();
    await Enrollment.create({ offeringId: page.offeringId, studentId: person._id, status: 'active' });
    expect((await getCheckout(slug, page.slug)).state).toBe('owned');
    // Their time with it over, it can be bought again.
    await Enrollment.updateOne({ studentId: person._id }, { $set: { accessUntil: new Date(Date.now() - 1_000) } });
    expect((await getCheckout(slug, page.slug)).state).toBe('open');
    // Taken out of it, or refunded, too.
    await Enrollment.updateOne({ studentId: person._id }, { $set: { status: 'dropped' }, $unset: { accessUntil: '' } });
    expect((await getCheckout(slug, page.slug)).state).toBe('open');

    const today = istDayKey(new Date());
    const last = await onSale({ access: { kind: 'until', until: today } });
    expect((await getCheckout(slug, last.slug)).state).toBe('open');
    const past = await onSale({ access: { kind: 'until', until: istDayKey(new Date(Date.now() - DAY)) } });
    expect((await getCheckout(slug, past.slug)).state).toBe('ended');

    const full = await onSale();
    await fillRun(full.offeringId, MAX_ENROLLMENTS);
    // A workspace that only sells holds many more (M23); with live classes on, that is the most.
    expect((await getCheckout(slug, full.slug)).state).toBe('open');
    await atMostAThousand();
    expect((await getCheckout(slug, full.slug)).state).toBe('full');
    // Whoever has a row there holds their place, and may buy it again.
    await Enrollment.updateOne({ offeringId: full.offeringId }, { $set: { studentId: person._id, status: 'dropped' } });
    expect((await getCheckout(slug, full.slug)).state).toBe('open');

    // M23: the run's last day is over, whatever the page says.
    const over = await onSale();
    await Offering.updateOne({ _id: over.offeringId }, { $set: { endsOn: istDateToDate(today) } });
    expect((await getCheckout(slug, over.slug)).state).toBe('open');
    await Offering.updateOne(
      { _id: over.offeringId },
      { $set: { endsOn: new Date(istDateToDate(today).getTime() - DAY) } },
    );
    expect((await getCheckout(slug, over.slug)).state).toBe('ended');
  });

  it('is not found for a draft, a page out of sight, another workspace’s page, or an address nobody has', async () => {
    switchBrowser(new Map(), undefined, addressHost(slug));
    for (const page of [
      await onSale({ status: 'draft' }),
      await onSale({ status: 'removed' }),
      await onSale({ active: false }),
    ]) {
      await expect(getCheckout(slug, page.slug)).rejects.toMatchObject(NOT_FOUND);
    }
    const page = await onSale();
    const other = await createWorkspaceFor(
      { id: String(owner._id), name: owner.name, email: owner.email },
      'A third shop',
    );
    await expect(getCheckout(other.slug, page.slug)).rejects.toMatchObject(NOT_FOUND);
    await expect(getCheckout('nobody-here', page.slug)).rejects.toMatchObject(NOT_FOUND);
    await expect(getCheckout(slug, 'Not A Slug')).rejects.toMatchObject(NOT_FOUND);
  });
});

describe('the buyer’s details (J2 step 4)', () => {
  it('keeps the name, the phone with India’s code and the State on the account, and the tick with this workspace', async () => {
    const person = await buyer(null);
    const saved = await saveBuyer(form({ name: ' Riya Das ', phone: '98765 43210', state: 'OD', sharePhone: 'true' }));
    expect(saved).toEqual({ ok: true, data: undefined });
    expect(await User.findById(person._id).lean()).toMatchObject({
      name: 'Riya Das',
      phone: '919876543210',
      state: 'OD',
    });
    expect(await Membership.findOne({ userId: person._id }).lean()).toMatchObject({
      name: 'Riya Das',
      phoneShared: true,
    });
    await signInAtAddress(person, slug);
    await saveBuyer(form({ name: 'Riya Das', phone: '9876543210', state: 'KA' }));
    expect(await User.findById(person._id).lean()).toMatchObject({ state: 'KA' });
    expect((await Membership.findOne({ userId: person._id }).lean())?.phoneShared).toBe(false);
  });

  it('refuses a number that is not an Indian mobile, a State that is not one, and a name of one letter', async () => {
    const person = await buyer(null);
    for (const [field, bad] of [
      ['phone', { name: 'Riya', phone: '12345', state: 'OD' }],
      ['phone', { name: 'Riya', phone: '5876543210', state: 'OD' }],
      ['state', { name: 'Riya', phone: '9876543210', state: 'XX' }],
      ['name', { name: 'R', phone: '9876543210', state: 'OD' }],
    ] as const) {
      const answer = await saveBuyer(form(bad));
      expect(answer).toMatchObject({ code: 'VALIDATION' });
      expect(answer.ok === false && answer.fieldErrors?.[field]).toBeTruthy();
    }
    expect((await User.findById(person._id).lean())?.phone).toBeUndefined();
  });

  it('is for someone signed in at the address, not on the main site, not signed out', async () => {
    await signInAs(owner);
    expect(await saveBuyer(form({ name: 'An Owner', phone: '9876543210', state: 'OD' }))).toMatchObject({
      code: 'NOT_FOUND',
    });
    expect((await User.findById(owner._id).lean())?.phone).toBeUndefined();
    switchBrowser(new Map(), undefined, addressHost(slug));
    expect(await saveBuyer(form({ name: 'Nobody', phone: '9876543210', state: 'OD' }))).toMatchObject({
      code: 'UNAUTHENTICATED',
    });
  });
});

describe('the price with a coupon (J2 step 5)', () => {
  it('answers the discount, what is left to pay and the GST inside it, signed in or not', async () => {
    const page = await onSale();
    await Coupon.create({ code: 'LAUNCH20', percent: 20, listingId: page.id, createdBy: owner._id });
    switchBrowser(new Map(), `${NETWORK}.251`, addressHost(slug));
    // Rs 499 less 20 %: 9,980 off, 39,920 to pay, of which 6,089 is GST (M21 §10.1, §10.2).
    expect(await checkCoupon(form({ workspace: slug, course: page.slug, coupon: 'launch20' }))).toEqual({
      ok: true,
      data: { code: 'LAUNCH20', percent: 20, discount: 9_980, amount: 39_920, gst: 6_089 },
    });
  });

  it('says only that a code is not valid, whatever is wrong with it', async () => {
    const [page, other] = [await onSale(), await onSale()];
    await Coupon.create([
      { code: 'OTHERPAGE', percent: 20, listingId: other.id, createdBy: owner._id },
      { code: 'ENDEDONE', percent: 20, active: false, createdBy: owner._id },
    ]);
    switchBrowser(new Map(), `${NETWORK}.252`, addressHost(slug));
    const invalid = {
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { coupon: ['This coupon is not valid for this course.'] },
    };
    for (const [workspace, course, coupon] of [
      [slug, page.slug, 'NOSUCH'],
      [slug, page.slug, 'OTHERPAGE'],
      [slug, page.slug, 'ENDEDONE'],
      [slug, 'no-such-page', 'OTHERPAGE'],
      ['nobody-here', page.slug, 'OTHERPAGE'],
    ]) {
      expect(await checkCoupon(form({ workspace, course, coupon })), `${course} ${coupon}`).toMatchObject(invalid);
    }
    const quiz = await testOnSale('series');
    expect(await checkCoupon(form({ workspace: slug, course: quiz.slug, coupon: 'NOSUCH' }))).toMatchObject({
      fieldErrors: { coupon: ['This coupon is not valid for this test series.'] },
    });
  });

  it('refuses a coupon that leaves less than the gateway can charge, and allows one that makes it free', async () => {
    const page = await onSale({ price: 100 });
    await Coupon.create([
      { code: 'HALFOFF', percent: 50, createdBy: owner._id },
      { code: 'ALLOFF', percent: 100, createdBy: owner._id },
    ]);
    switchBrowser(new Map(), `${NETWORK}.253`, addressHost(slug));
    expect(await checkCoupon(form({ workspace: slug, course: page.slug, coupon: 'HALFOFF' }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { coupon: ['This coupon makes the price too small to charge. Ask for a 100 % coupon instead.'] },
    });
    expect(await checkCoupon(form({ workspace: slug, course: page.slug, coupon: 'ALLOFF' }))).toMatchObject({
      data: { discount: 100, amount: 0, gst: 0 },
    });
  });

  it('lets a network try twenty codes in a quarter of an hour', async () => {
    const page = await onSale();
    switchBrowser(new Map(), `${NETWORK}.254`, addressHost(slug));
    for (let i = 0; i < 20; i++) {
      expect(await checkCoupon(form({ workspace: slug, course: page.slug, coupon: `GUESS${i}` }))).toMatchObject({
        code: 'VALIDATION',
      });
    }
    expect(await checkCoupon(form({ workspace: slug, course: page.slug, coupon: 'GUESS20' }))).toMatchObject({
      code: 'RATE_LIMITED',
    });
  });
});

describe('placing an order to pay (J2)', () => {
  it('writes every amount once, by the money rule, asks the gateway for its order, and answers the payment page', async () => {
    const page = await onSale();
    const person = await buyer();
    const placed = await pay(page);
    expect(placed).toMatchObject({ ok: true });
    const [order, ...more] = await orderOf(person._id, page.id);
    expect(more).toEqual([]);
    // Rs 499 by the workspace's own link (M21 §10.1): GST 7,612, our fee 2,114 (5 %), the workspace's share 40,174.
    expect(order).toMatchObject({
      item: 'course',
      title: page.title,
      learnerId: person._id,
      buyer: { name: person.name, email: person.email, state: 'OD' },
      seller: 'platform',
      source: 'link',
      price: 49_900,
      discount: 0,
      amount: 49_900,
      gstBps: 1_800,
      feeBps: 500,
      taxable: 42_288,
      gst: 7_612,
      fee: 2_114,
      share: 40_174,
      status: 'created',
      access: { kind: 'always' },
      consent: { terms: 3, refunds: 3, privacy: 3 },
    });
    expect(order?.ref).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
    expect(String(order?.listingId)).toBe(page.id);
    expect(String(order?.offeringId)).toBe(page.runId);
    expect(order?.coupon).toBeUndefined();
    expect(order?.viaAt).toBeUndefined();
    expect(order?.paidAt).toBeUndefined();
    expect((order?.gst ?? 0) + (order?.fee ?? 0) + (order?.share ?? 0)).toBe(order?.amount);

    expect(gateway).toHaveBeenCalledTimes(1);
    expect(gateway).toHaveBeenCalledWith({ ref: order?.ref, amount: 49_900, workspaceId: TEST_WORKSPACE_ID });
    expect(order?.gateway).toEqual({ orderId: `order_For${order?.ref.replace('-', '')}` });

    const next = placed.ok ? placed.data.next : '';
    expect(next.startsWith(`http://${MAIN_HOST}/pay/`)).toBe(true);
    expect(await openPayLink(sealOf(next))).toEqual({ orderId: String(order?._id), workspaceId: TEST_WORKSPACE_ID });
    expect(await audits(order?._id)).toEqual(['order.created']);
    // Nothing is given before the payment.
    expect(await Enrollment.countDocuments({ studentId: person._id })).toBe(0);
    expect(await Earning.countDocuments({ orderId: order?._id })).toBe(0);
  });

  it('finds the same order when Pay is pressed again, and does not ask the gateway twice', async () => {
    const page = await onSale();
    const person = await buyer();
    const first = await pay(page);
    const again = await pay(page);
    expect(again).toMatchObject({ ok: true });
    expect(await orderOf(person._id, page.id)).toHaveLength(1);
    expect(gateway).toHaveBeenCalledTimes(1);
    const seal = (answer: typeof first) => openPayLink(sealOf(answer.ok ? answer.data.next : ''));
    expect(await seal(again)).toEqual(await seal(first));
    // A new price is a new order: the old one is never changed.
    await Listing.updateOne({ _id: page.id }, { $set: { price: 59_900 } });
    await pay(page);
    const orders = await orderOf(person._id, page.id);
    expect(orders.map((order) => order.amount)).toEqual([49_900, 59_900]);
    expect(gateway).toHaveBeenCalledTimes(2);
  });

  it('leaves the order waiting when the gateway fails, and the next press asks it again for the same order', async () => {
    const page = await onSale();
    const person = await buyer();
    gateway.mockRejectedValueOnce(new AppError('INTEGRATION', 'Payments are unavailable. Try again in a minute.'));
    expect(await pay(page)).toEqual({
      ok: false,
      code: 'INTEGRATION',
      message: 'Payments are unavailable. Try again in a minute.',
      fieldErrors: undefined,
    });
    const [waiting] = await orderOf(person._id, page.id);
    expect(waiting).toMatchObject({ status: 'created' });
    expect(waiting?.gateway).toBeUndefined();
    expect(await pay(page)).toMatchObject({ ok: true });
    const orders = await orderOf(person._id, page.id);
    expect(orders).toHaveLength(1);
    expect(orders[0]?.gateway?.orderId).toBe(`order_For${waiting?.ref.replace('-', '')}`);
    expect(gateway).toHaveBeenCalledTimes(2);
  });

  it('takes a coupon’s discount, and the sale is the workspace’s own whoever brought the learner', async () => {
    const page = await onSale();
    await Coupon.create({ code: 'TWENTY', percent: 20, listingId: page.id, createdBy: owner._id });
    const person = await buyer();
    await broughtHere(DAY);
    expect(await pay(page, { coupon: 'twenty' })).toMatchObject({ ok: true });
    const [order] = await orderOf(person._id, page.id);
    // Rs 499 with 20 % off (M21 §10.1): pays 39,920; GST 6,089, fee 1,692, share 32,139.
    expect(order).toMatchObject({
      source: 'coupon',
      coupon: { code: 'TWENTY', percent: 20 },
      price: 49_900,
      discount: 9_980,
      amount: 39_920,
      feeBps: 500,
      taxable: 33_831,
      gst: 6_089,
      fee: 1_692,
      share: 32_139,
    });
    expect(order?.viaAt).toBeUndefined();
    expect(gateway).toHaveBeenCalledWith(expect.objectContaining({ amount: 39_920 }));
    // Counted when it is paid, not when it is placed.
    expect((await Coupon.findOne({ code: 'TWENTY' }).lean())?.uses).toBe(0);
    // Without the coupon it is another order.
    await pay(page);
    expect((await orderOf(person._id, page.id)).map((o) => o.amount)).toEqual([39_920, 49_900]);
  });

  it('refuses a code that does not count, and one that leaves too little to charge', async () => {
    const page = await onSale({ price: 100 });
    await Coupon.create({ code: 'FIFTY', percent: 50, createdBy: owner._id });
    const person = await buyer();
    expect(await pay(page, { coupon: 'NOTACODE' })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { coupon: ['This coupon is not valid for this course.'] },
    });
    expect(await pay(page, { coupon: 'FIFTY' })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { coupon: ['This coupon makes the price too small to charge. Ask for a 100 % coupon instead.'] },
    });
    expect(await orderOf(person._id, page.id)).toEqual([]);
    expect(gateway).not.toHaveBeenCalled();
  });

  it('is the marketplace’s sale when the marketplace brought the learner within the window (§10.3)', async () => {
    const page = await onSale();
    const person = await buyer();
    // Yesterday the membership did not exist: the person was no student here before the marketplace brought them.
    await broughtHere(60_000);
    await Membership.collection.updateOne({ userId: person._id }, { $set: { createdAt: new Date() } });
    await pay(page);
    const [order] = await orderOf(person._id, page.id);
    // Rs 499 from the marketplace (M21 §10.1): our fee 8,458 (20 %), the workspace's share 33,830.
    expect(order).toMatchObject({ source: 'marketplace', feeBps: 2_000, gst: 7_612, fee: 8_458, share: 33_830 });
    expect(Date.now() - (order?.viaAt?.getTime() ?? 0)).toBeLessThan(120_000);
  });

  it.each([
    ['brought 6 days ago', 6 * DAY, null, 'marketplace'],
    ['brought 8 days ago', 8 * DAY, null, 'link'],
    ['brought yesterday, a student here for a month', DAY, 30 * DAY, 'link'],
    ['brought 2 days ago, a student here since yesterday', 2 * DAY, DAY, 'marketplace'],
  ] as const)('%s → %s', async (_name, brought, studentFor, source) => {
    const page = await onSale();
    const person = await buyer();
    await broughtHere(brought);
    await Membership.collection.updateOne(
      { userId: person._id },
      { $set: { createdAt: new Date(Date.now() - (studentFor ?? 0)) } },
    );
    await pay(page);
    expect((await orderOf(person._id, page.id))[0]?.source).toBe(source);
  });

  it('ignores a note of an arrival at another workspace, and one that is forged', async () => {
    const page = await onSale();
    const person = await buyer();
    await broughtHere(60_000, String(newId()));
    await pay(page);
    const forger = await buyer();
    browser.cookies.set(arrivalCookie().name, 'nonsense');
    await pay(page);
    expect((await orderOf(person._id, page.id))[0]?.source).toBe('link');
    expect((await orderOf(forger._id, page.id))[0]?.source).toBe('link');
  });

  it('buys a test and a series as it buys a course', async () => {
    for (const item of ['test', 'series'] as const) {
      const page = await testOnSale(item);
      const person = await buyer();
      expect(await pay(page)).toMatchObject({ ok: true });
      const [order] = await orderOf(person._id, page.id);
      expect(order).toMatchObject({ item, itemId: page.itemId, offeringId: null, amount: 9_900, status: 'created' });
    }
  });

  it('refuses what cannot be bought, and places nothing', async () => {
    const person = await buyer();
    const owned = await onSale();
    await Enrollment.create({ offeringId: owned.offeringId, studentId: person._id, status: 'active' });
    expect(await pay(owned)).toEqual({ ok: false, code: 'CONFLICT', message: 'You already have this course.' });
    const past = await onSale({ access: { kind: 'until', until: istDayKey(new Date(Date.now() - DAY)) } });
    expect(await pay(past)).toMatchObject({
      code: 'CLOSED',
      message: 'This course is no longer on sale: its last day has passed.',
    });
    const full = await onSale();
    await atMostAThousand();
    await fillRun(full.offeringId, MAX_ENROLLMENTS);
    expect(await pay(full)).toEqual({ ok: false, code: 'CLOSED', message: 'This course is full.' });
    for (const gone of [
      await onSale({ status: 'draft' }),
      await onSale({ status: 'removed' }),
      await onSale({ active: false }),
    ]) {
      expect(await pay(gone)).toEqual({ ok: false, code: 'CLOSED', message: 'This page is no longer on sale.' });
    }
    expect(await Order.countDocuments({ buyerId: person._id })).toBe(0);
    expect(gateway).not.toHaveBeenCalled();
  });

  it('asks for the tick, the phone and the State first', async () => {
    const page = await onSale();
    await buyer();
    expect(await placeOrder(form({ slug: page.slug }))).toMatchObject({ code: 'VALIDATION' });
    expect(await placeOrder(form({ slug: page.slug, consent: 'false' }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { consent: ['Agree to continue.'] },
    });
    // M26 P6: whoever pays says they are 18 or older; the browser asks it, and the server holds to it.
    for (const adult of [undefined, 'false']) {
      expect(await placeOrder(form({ slug: page.slug, consent: 'true', ...(adult && { adult }) }))).toMatchObject({
        code: 'VALIDATION',
        fieldErrors: { adult: ['Only someone who is 18 or older can buy.'] },
      });
    }
    await buyer(null);
    expect(await pay(page)).toMatchObject({ fieldErrors: { phone: ['Enter your 10-digit mobile number.'] } });
    await buyer({ phone: '919876543210' });
    expect(await pay(page)).toMatchObject({ fieldErrors: { state: ['Choose your State.'] } });
    expect(await Order.countDocuments({ listingId: page.id })).toBe(0);
  });

  it('is for someone signed in at this address', async () => {
    const page = await onSale();
    switchBrowser(new Map(), undefined, addressHost(slug));
    expect(await pay(page)).toMatchObject({ code: 'UNAUTHENTICATED' });
    await signInAs(owner);
    expect(await pay(page)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await Order.countDocuments({ listingId: page.id })).toBe(0);
  });

  it('lets one account place ten orders an hour', async () => {
    const person = await buyer();
    const pages = await Promise.all(Array.from({ length: 11 }, () => onSale()));
    for (const page of pages.slice(0, 10)) expect(await pay(page)).toMatchObject({ ok: true });
    expect(await pay(pages[10] ?? pages[0]!)).toMatchObject({ code: 'RATE_LIMITED' });
    expect(await Order.countDocuments({ buyerId: person._id })).toBe(10);
  });
});

describe('an order of nothing to pay (J4)', () => {
  it('enrols at once in a free course: no gateway, no line in the ledger, and the course itself as the next page', async () => {
    const page = await onSale({ price: 0 });
    const person = await buyer();
    // Nobody is asked how old they are where nothing is sold.
    expect(await pay(page, { adult: 'false' })).toEqual({ ok: true, data: { next: `/courses/${page.runId}` } });
    const [order] = await orderOf(person._id, page.id);
    expect(order).toMatchObject({ amount: 0, price: 0, gst: 0, fee: 0, share: 0, status: 'fulfilled' });
    expect(order?.consent).not.toHaveProperty('adult');
    expect(order?.paidAt).toBeInstanceOf(Date);
    expect(order?.fulfilledAt).toBeInstanceOf(Date);
    expect(order?.gateway).toBeUndefined();
    expect(gateway).not.toHaveBeenCalled();
    const enrolment = await Enrollment.findOne({ offeringId: page.offeringId, studentId: person._id }).lean();
    expect(enrolment).toMatchObject({ status: 'active', source: 'checkout', orderId: order?._id });
    expect(enrolment?.accessUntil).toBeUndefined();
    expect(await Earning.countDocuments({ orderId: order?._id })).toBe(0);
    expect(await audits(order?._id)).toEqual(['order.created', 'order.fulfilled']);
    // Theirs now: a second press is refused.
    expect(await pay(page)).toMatchObject({ code: 'CONFLICT', message: 'You already have this course.' });
  });

  it('gives a paid course free with a 100 % coupon, and counts the coupon’s use', async () => {
    const page = await onSale();
    await Coupon.create({ code: 'GIFT100', percent: 100, maxUses: 1, createdBy: owner._id });
    const person = await buyer();
    expect(await pay(page, { coupon: 'GIFT100' })).toEqual({ ok: true, data: { next: `/courses/${page.runId}` } });
    const [order] = await orderOf(person._id, page.id);
    expect(order).toMatchObject({ price: 49_900, discount: 49_900, amount: 0, source: 'coupon', status: 'fulfilled' });
    expect((await Coupon.findOne({ code: 'GIFT100' }).lean())?.uses).toBe(1);
    expect(gateway).not.toHaveBeenCalled();
    // Its one use is spent.
    await buyer();
    expect(await pay(page, { coupon: 'GIFT100' })).toMatchObject({
      fieldErrors: { coupon: ['This coupon is not valid for this course.'] },
    });
  });
});

describe('fulfilling a paid order (§10.4)', () => {
  // An order paid at `paidAt`, as the gateway's confirmation will leave it (T9).
  async function paid(page: { id: string; slug: string }, over: Record<string, string> = {}, paidAt = new Date()) {
    const person = await buyer();
    await pay(page, over);
    const [order] = await orderOf(person._id, page.id);
    await Order.updateOne({ _id: order?._id }, { $set: { status: 'paid', paidAt } });
    return { person, id: String(order?._id) };
  }

  it('gives the course once: the enrolment, the sale’s line payable when the refund window ends, the coupon’s use', async () => {
    const page = await onSale();
    await Coupon.create({ code: 'PAIDWITH', percent: 20, createdBy: owner._id });
    const paidAt = new Date('2026-12-27T05:00:00Z');
    const { person, id } = await paid(page, { coupon: 'PAIDWITH' }, paidAt);
    const now = new Date('2026-12-27T05:00:05Z');
    expect(await fulfilOrder(id, now)).toBe('fulfilled');
    expect(await Order.findById(id).lean()).toMatchObject({ status: 'fulfilled', fulfilledAt: now });
    expect(await Enrollment.findOne({ offeringId: page.offeringId, studentId: person._id }).lean()).toMatchObject({
      status: 'active',
      source: 'checkout',
    });
    const lines = await Earning.find({ orderId: id }).lean();
    expect(lines).toHaveLength(1);
    // The refund window is 7 days from the payment (the owner's number, 27 Dec 2026).
    expect(lines[0]).toMatchObject({
      kind: 'sale',
      amount: 39_920,
      gst: 6_089,
      taxable: 33_831,
      fee: 1_692,
      share: 32_139,
      source: 'coupon',
      payoutId: null,
      at: now,
      payableAt: new Date('2027-01-03T05:00:00Z'),
    });
    expect((await Coupon.findOne({ code: 'PAIDWITH' }).lean())?.uses).toBe(1);
    expect(await audits(id)).toEqual(['order.created', 'order.fulfilled']);

    // The webhook, the browser and the sweep may all come: the second changes nothing.
    expect(await fulfilOrder(id, new Date())).toBe('unchanged');
    expect(await Earning.countDocuments({ orderId: id })).toBe(1);
    expect((await Coupon.findOne({ code: 'PAIDWITH' }).lean())?.uses).toBe(1);
    expect(await audits(id)).toEqual(['order.created', 'order.fulfilled']);
  });

  it('gives it once when two confirmations arrive together', async () => {
    const page = await onSale();
    const { id } = await paid(page);
    const answers = await Promise.all([fulfilOrder(id, new Date()), fulfilOrder(id, new Date())]);
    expect(answers.sort()).toEqual(['fulfilled', 'unchanged']);
    expect(await Earning.countDocuments({ orderId: id })).toBe(1);
  });

  it('does nothing for an order not paid yet, and for one a person must look at', async () => {
    const page = await onSale();
    const person = await buyer();
    await pay(page);
    const [waiting] = await orderOf(person._id, page.id);
    expect(await fulfilOrder(String(waiting?._id), new Date())).toBe('unchanged');
    await Order.updateOne({ _id: waiting?._id }, { $set: { status: 'paid', paidAt: new Date(), problem: 'amount' } });
    expect(await fulfilOrder(String(waiting?._id), new Date())).toBe('unchanged');
    expect(await Enrollment.countDocuments({ studentId: person._id })).toBe(0);
    expect(await fulfilOrder(String(newId()), new Date())).toBe('unchanged');
  });

  it('keeps the course open for as long as was sold (§10.13)', async () => {
    const days = await onSale({ access: { kind: 'days', days: 365 } });
    // Bought on 16 Dec 2026 at 23:50 in India: open until the end of 16 Dec 2027 there.
    const late = await paid(days, {}, new Date('2026-12-16T18:20:00Z'));
    await fulfilOrder(late.id, new Date());
    expect((await Enrollment.findOne({ studentId: late.person._id }).lean())?.accessUntil).toEqual(
      new Date('2027-12-16T18:29:59.999Z'),
    );
    const until = await onSale({ access: { kind: 'until', until: '2099-05-03' } });
    const dated = await paid(until);
    // Bought before, for a time that is over and was told of: the new end is told afresh.
    await Enrollment.create({
      offeringId: until.offeringId,
      studentId: dated.person._id,
      accessUntil: new Date(Date.now() - DAY),
      accessNoticeAt: new Date(Date.now() - 8 * DAY),
    });
    await fulfilOrder(dated.id, new Date());
    const again = await Enrollment.findOne({ studentId: dated.person._id }).lean();
    expect(again?.accessUntil).toEqual(new Date('2099-05-03T18:29:59.999Z'));
    expect(again?.accessNoticeAt).toBeUndefined();
  });

  it('gives a course back to someone taken out of it, and buying again opens what had ended', async () => {
    const page = await onSale();
    const person = await buyer();
    await Enrollment.create({
      offeringId: page.offeringId,
      studentId: person._id,
      status: 'dropped',
      accessUntil: new Date(Date.now() - DAY),
      // Told a week before that end: the next end is told afresh.
      accessNoticeAt: new Date(Date.now() - 8 * DAY),
    });
    await pay(page);
    const [order] = await orderOf(person._id, page.id);
    await Order.updateOne({ _id: order?._id }, { $set: { status: 'paid', paidAt: new Date() } });
    expect(await fulfilOrder(String(order?._id), new Date())).toBe('fulfilled');
    const enrolment = await Enrollment.findOne({ offeringId: page.offeringId, studentId: person._id }).lean();
    expect(enrolment).toMatchObject({ status: 'active', source: 'checkout', orderId: order?._id });
    expect(enrolment?.accessUntil).toBeUndefined();
    expect(enrolment?.accessNoticeAt).toBeUndefined();
  });

  it('gives a test and a series as a grant', async () => {
    for (const item of ['test', 'series'] as const) {
      const page = await testOnSale(item);
      const { person, id } = await paid(page);
      const now = new Date();
      expect(await fulfilOrder(id, now)).toBe('fulfilled');
      const grant = await TestGrant.findOne({ userId: person._id }).lean();
      expect(grant).toMatchObject({
        assessmentId: item === 'test' ? page.itemId : null,
        seriesId: item === 'series' ? page.itemId : null,
        grantedAt: now,
      });
      expect(String(grant?.orderId)).toBe(id);
      expect(await Earning.countDocuments({ orderId: id })).toBe(1);
    }
  });

  it('gives nothing of a course with no seat left, marks why, and starts the money back', async () => {
    const page = await onSale();
    const { person, id } = await paid(page);
    await atMostAThousand();
    await fillRun(page.offeringId, MAX_ENROLLMENTS);
    expect(await fulfilOrder(id, new Date())).toBe('full');
    // Nothing was given and nothing earned; what was paid goes back without anyone looking first (T11).
    expect(await Order.findById(id).lean()).toMatchObject({
      status: 'refunding',
      problem: 'full',
      refund: { by: 'system', reason: 'The course is full.' },
    });
    expect(await Enrollment.exists({ offeringId: page.offeringId, studentId: person._id })).toBeNull();
    expect(await Earning.countDocuments({ orderId: id })).toBe(0);
    expect(await fulfilOrder(id, new Date())).toBe('unchanged');
  });

  it('gives nothing of a course whose last day passed before the payment came, and starts the money back (M23)', async () => {
    const page = await onSale();
    const { person, id } = await paid(page);
    const yesterday = new Date(istDateToDate(istDayKey(new Date())).getTime() - DAY);
    await Offering.updateOne({ _id: page.offeringId }, { $set: { endsOn: yesterday } });
    expect(await fulfilOrder(id, new Date())).toBe('ended');
    expect(await Order.findById(id).lean()).toMatchObject({
      status: 'refunding',
      problem: 'ended',
      refund: { by: 'system', reason: 'The course has ended.' },
    });
    expect(await Enrollment.exists({ offeringId: page.offeringId, studentId: person._id })).toBeNull();
    expect(await Earning.countDocuments({ orderId: id })).toBe(0);
    expect(await fulfilOrder(id, new Date())).toBe('unchanged');
  });

  it('gives the last place to one of two who paid for it at once, and the other their money back (M23)', async () => {
    const page = await onSale();
    const orders = [await paid(page), await paid(page)];
    await atMostAThousand();
    await fillRun(page.offeringId, MAX_ENROLLMENTS - 1);
    const answers = await Promise.all(orders.map(({ id }) => fulfilOrder(id, new Date())));
    expect(answers.sort()).toEqual(['fulfilled', 'full']);
    expect(await Enrollment.countDocuments({ offeringId: page.offeringId })).toBe(MAX_ENROLLMENTS);
    expect(await Earning.countDocuments({ orderId: { $in: orders.map(({ id }) => id) } })).toBe(1);
  });

  it('makes whoever learns a student of the workspace, when they are not one yet', async () => {
    const page = await onSale();
    const { person, id } = await paid(page);
    await Membership.deleteOne({ userId: person._id });
    expect(await fulfilOrder(id, new Date())).toBe('fulfilled');
    const membership = await Membership.findOne({ userId: person._id }).lean();
    expect(membership).toMatchObject({ name: person.name, email: person.email, status: 'active' });
    expect(membership?.roleIds).toHaveLength(1);
  });
});

describe('one person pays, another learns (J14, STO-22)', () => {
  it('finds who will learn by their ID here or their e-mail, and makes an invited account for a new e-mail', async () => {
    const meera = await buyer();
    const me = { id: String(meera._id), email: meera.email ?? null };
    const known = await makeUser();
    const { user: byId, loginId } = await makeIdStudent();
    const here = <T>(work: () => Promise<T>) => withWorkspace(TEST_WORKSPACE_ID, work);
    expect(await here(() => learnerOf(me, 'me', 'whatever is typed'))).toEqual({ id: me.id, by: 'me' });
    expect(await here(() => learnerOf(me, 'other', ` ${loginId.toLowerCase()} `))).toEqual({
      id: String(byId._id),
      by: 'id',
    });
    expect(await here(() => learnerOf(me, 'other', 'ZZZ9999'))).toBeNull();
    // An ID is one workspace's: asked at another, it is nobody's.
    const other = await createWorkspaceFor(
      { id: String(owner._id), name: owner.name, email: owner.email },
      'A shop with its own IDs',
    );
    expect(await withWorkspace(other.id, () => learnerOf(me, 'other', loginId))).toBeNull();
    expect(await here(() => learnerOf(me, 'other', (known.email ?? '').toUpperCase()))).toEqual({
      id: String(known._id),
      by: 'email',
    });
    // Their own e-mail is themselves; half an e-mail is nobody.
    expect(await here(() => learnerOf(me, 'other', meera.email ?? ''))).toEqual({ id: me.id, by: 'me' });
    expect(await here(() => learnerOf(me, 'other', 'riya@gmail'))).toBeNull();
    const fresh = `gift${Date.now()}@example.test`;
    const made = await here(() => learnerOf(me, 'other', fresh));
    expect(made?.by).toBe('email');
    expect(await User.findById(made?.id).lean()).toMatchObject({
      email: fresh,
      status: 'invited',
      name: fresh.split('@')[0],
    });
    // Asked again, the same account: nothing is made twice.
    expect(await here(() => learnerOf(me, 'other', fresh))).toEqual(made);
    expect(await User.countDocuments({ email: fresh })).toBe(1);
  });

  it('gives what was bought to the other person, who is told, and keeps the receipt with the buyer', async () => {
    const page = await onSale();
    const riya = await makeUser();
    const meera = await buyer();
    expect(await pay(page, { who: 'other' })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { typed: ['Enter their e-mail, or their ID.'] },
    });
    expect(await pay(page, { who: 'other', typed: 'ZZZ9999' })).toMatchObject({
      fieldErrors: { typed: ['No student here has this ID.'] },
    });
    expect(await pay(page, { who: 'other', typed: 'riya@gmail' })).toMatchObject({
      fieldErrors: { typed: ['Enter their e-mail in full, or their ID.'] },
    });
    expect(await orderOf(meera._id, page.id)).toHaveLength(0);

    expect(await pay(page, { who: 'other', typed: riya.email ?? '' })).toMatchObject({ ok: true });
    const [order] = await orderOf(meera._id, page.id);
    expect(order).toMatchObject({
      buyerId: meera._id,
      learnerId: riya._id,
      buyer: { name: meera.name, email: meera.email },
    });
    await Order.updateOne({ _id: order?._id }, { $set: { status: 'paid', paidAt: new Date() } });
    expect(await fulfilOrder(String(order?._id), new Date())).toBe('fulfilled');
    // The course is the other person's; the buyer is in nothing.
    expect(await Enrollment.findOne({ offeringId: page.offeringId, studentId: riya._id }).lean()).toMatchObject({
      status: 'active',
      source: 'checkout',
    });
    expect(await Enrollment.exists({ offeringId: page.offeringId, studentId: meera._id })).toBeNull();
    const notice = await Notification.findOne({ userId: riya._id, kind: 'course.enrolled' }).lean();
    expect(notice).toMatchObject({
      title: `${meera.name} gave you ${order?.title ?? ''}`,
      href: `/courses/${page.offeringId}`,
    });
    const mail = await mailQueue().getJob(`mail-gift-${String(order?._id)}`);
    expect(mail?.data).toMatchObject({
      to: riya.email,
      subject: `${meera.name} gave you ${order?.title ?? ''}`,
      text: expect.stringContaining(`/courses/${page.offeringId}`),
    });
    expect(mail?.data).toMatchObject({ text: expect.stringContaining(`Hello ${riya.name},`) });
    expect(await Notification.exists({ userId: meera._id, kind: 'course.enrolled' })).toBeNull();
    // The receipt is the buyer's, who does not learn from it; the other person's purchases do not hold it.
    expect(await getMyPurchase(String(meera._id), order?.ref ?? '', new Date())).toMatchObject({ learns: false });
    expect(await getMyPurchase(String(riya._id), order?.ref ?? '', new Date())).toBeNull();
    // The checkout tells the buyer it is theirs now, and that it was for someone else.
    const checkout = await getCheckout(slug, page.slug);
    expect(checkout.order).toMatchObject({ status: 'fulfilled', gift: true });
    expect(checkout.state).toBe('open');

    // For whoever already has it: said plainly of an ID, and only hinted at of an e-mail.
    const { user: withId, loginId } = await makeIdStudent();
    await Enrollment.create({ offeringId: page.offeringId, studentId: withId._id });
    expect(await pay(page, { who: 'other', typed: loginId })).toMatchObject({
      fieldErrors: { typed: ['They already have this.'] },
    });
    expect(await pay(page, { who: 'other', typed: riya.email ?? '' })).toMatchObject({
      fieldErrors: { typed: ['Ask them to sign in: it may already be theirs.'] },
    });
    // Whoever has it themselves may still buy it for someone else.
    await Enrollment.create({ offeringId: page.offeringId, studentId: meera._id });
    expect(await pay(page)).toMatchObject({ code: 'CONFLICT' });
    expect(await pay(page, { who: 'other', typed: `new${Date.now()}@example.test` })).toMatchObject({ ok: true });
  });

  it('gives a free one at once and says so at the checkout; a student with no e-mail is told by a notice alone', async () => {
    const page = await onSale({ price: 0 });
    const meera = await buyer();
    const { user: riya, loginId } = await makeIdStudent();
    expect(await pay(page, { who: 'other', typed: loginId })).toEqual({
      ok: true,
      data: { next: `/c/${page.slug}/buy?paid=1` },
    });
    const [order] = await orderOf(meera._id, page.id);
    expect(order).toMatchObject({ learnerId: riya._id, amount: 0, status: 'fulfilled' });
    expect(await Enrollment.exists({ offeringId: page.offeringId, studentId: riya._id })).not.toBeNull();
    expect(await Notification.findOne({ userId: riya._id, kind: 'course.enrolled' }).lean()).toMatchObject({
      title: `${meera.name} gave you ${order?.title ?? ''}`,
    });
    expect(await mailQueue().getJob(`mail-gift-${String(order?._id)}`)).toBeUndefined();
    // An e-mail nobody has signed in with yet: the letter greets no made-up name.
    const fresh = `gift.free${Date.now()}@example.test`;
    expect(await pay(page, { who: 'other', typed: fresh })).toMatchObject({ ok: true });
    const [, second] = await orderOf(meera._id, page.id);
    const letter = await mailQueue().getJob(`mail-gift-${String(second?._id)}`);
    expect(letter?.data).toMatchObject({ to: fresh, text: expect.stringMatching(/^Hello,\n/) });
  });

  it('tells nobody of a gift when someone buys for themselves', async () => {
    const page = await onSale();
    const person = await buyer();
    expect(await pay(page)).toMatchObject({ ok: true });
    const [order] = await orderOf(person._id, page.id);
    expect(String(order?.learnerId)).toBe(String(person._id));
    await Order.updateOne({ _id: order?._id }, { $set: { status: 'paid', paidAt: new Date() } });
    await fulfilOrder(String(order?._id), new Date());
    expect(await mailQueue().getJob(`mail-gift-${String(order?._id)}`)).toBeUndefined();
    expect(await Notification.exists({ userId: person._id, title: /gave you/ })).toBeNull();
    expect((await getCheckout(slug, page.slug)).order).toMatchObject({ status: 'fulfilled', gift: false });
  });
});

describe('sharing the phone number (STO-20, D23)', () => {
  it('is the student’s own tick, off at first, and shows the number only to whoever may see it', async () => {
    const riya = await buyer({ phone: '919876543210', state: 'OD' });
    const read = () => withWorkspace(TEST_WORKSPACE_ID, () => getMember(String(riya._id)));
    const owner = await makeUser({ presets: ['owner'] });
    const teacher = await makeUser({ presets: ['teacher'] });
    await signInAs(owner);
    expect((await read())?.phone).toBeNull();

    await signInAtAddress(riya, slug);
    expect(await getPhoneSharing()).toMatchObject({ ending: '3210', shared: false });
    expect(await sharePhone(form({ share: 'true' }))).toEqual({ ok: true, data: undefined });
    expect(await getPhoneSharing()).toMatchObject({ shared: true });
    expect((await Membership.findOne({ userId: riya._id }).lean())?.phoneShared).toBe(true);
    // Whoever holds `members.contact` sees it; a teacher, who does not, sees none.
    await signInAs(owner);
    expect((await read())?.phone).toBe('+91 98765 43210');
    await signInAs(teacher);
    await expect(read()).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_/) });
    // Someone who sees the people here, but was not given their numbers, sees none either.
    const desk = await makeUser({ presets: ['teacher'] });
    const role = await Role.create({
      name: `Front desk ${Date.now()}`,
      description: 'Sees who is here',
      permissions: ['members.view'],
      createdBy: desk._id,
    });
    await Membership.updateOne({ userId: desk._id }, { $set: { roleIds: [role._id] } });
    await signInAs(desk);
    expect(await read()).toMatchObject({ name: riya.name, phone: null });
    // Unticked, it is hidden again. The tick is a learner's at an address: whoever works here, with a number on
    // their account, is asked nothing.
    await signInAtAddress(riya, slug);
    expect(await sharePhone(form({}))).toMatchObject({ ok: true });
    await User.updateOne({ _id: owner._id }, { $set: { phone: '919812345678' } });
    await signInAs(owner);
    expect((await read())?.phone).toBeNull();
    expect(await getPhoneSharing()).toBeNull();
    expect(await sharePhone(form({ share: 'true' }))).toMatchObject({ code: 'NOT_FOUND' });
    expect((await Membership.findOne({ userId: riya._id }).lean())?.phoneShared).toBe(false);
  });
});

describe('the payment link (J2 step 6)', () => {
  it('names one order of one workspace, and reads as nothing once altered', async () => {
    const [orderId, workspaceId] = [String(newId()), String(newId())];
    const seal = await sealPayLink(orderId, workspaceId);
    expect(await openPayLink(seal)).toEqual({ orderId, workspaceId });
    expect(await openPayLink(`${seal.slice(0, 120)}${seal[120] === 'A' ? 'B' : 'A'}${seal.slice(121)}`)).toBeNull();
    expect(await openPayLink('nonsense')).toBeNull();
    // A note of another kind, sealed with the same password, is not a payment link.
    expect(await openPayLink(await sealArrival(workspaceId, Date.now()))).toBeNull();
    expect(await readArrival(seal, workspaceId)).toBeNull();
  });
});
