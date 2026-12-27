import { describe, expect, it } from 'vitest';
import { ORDER_STATUSES, PLATFORM_SETTINGS, type PlatformSettings } from '@/lib/schemas/store';
import {
  accessFrom,
  accessUntil,
  documentAmounts,
  financialYearStart,
  nextPayoutDay,
  payoutBlock,
  payoutReference,
  payoutTaxBps,
  ratingShift,
  shareSources,
  shareWeeks,
  saleDescription,
  couponEnd,
  couponState,
  canRefund,
  documentNumber,
  feeBpsOf,
  financialYear,
  needsCheck,
  needsReview,
  nextStatus,
  ORDER_MOVES,
  placedAs,
  refundableUntil,
  refundBy,
  refundLine,
  resolveBy,
  saleSource,
  storeMissing,
  taxSplit,
  type OrderEvent,
} from './store';

const ist = (local: string) => new Date(`${local}+05:30`);
const DAY = 86_400_000;

describe('saleSource (STO-07, D13)', () => {
  const now = ist('2026-12-27T10:00:00');
  const ago = (ms: number) => new Date(now.getTime() - ms);
  // couponUsed, brought by the marketplace, a student there since → where the sale came from.
  it.each([
    ['never brought', false, null, null, 'link'],
    ['brought 6 days ago', false, ago(6 * DAY), null, 'marketplace'],
    ['brought exactly 7 days ago', false, ago(7 * DAY), null, 'marketplace'],
    ['brought 7 days and 1 ms ago', false, ago(7 * DAY + 1), null, 'link'],
    ['brought a day ago, a student for a month', false, ago(DAY), ago(30 * DAY), 'link'],
    ['brought 2 days ago, a student since yesterday', false, ago(2 * DAY), ago(DAY), 'marketplace'],
    ['a coupon, brought a day ago', true, ago(DAY), null, 'coupon'],
    ['a coupon, never brought', true, null, null, 'coupon'],
  ] as const)('%s → %s', (_case, couponUsed, broughtAt, studentSince, source) => {
    expect(saleSource({ couponUsed, broughtAt, studentSince, now, days: 7 })).toBe(source);
  });

  it.each([
    ['link', 500],
    ['coupon', 500],
    ['marketplace', 2000],
  ] as const)('a sale by %s costs %d basis points', (source, bps) => {
    expect(feeBpsOf(source, { ownPct: 5, marketPct: 20 })).toBe(bps);
  });

  it('reads a fee typed with decimals as whole basis points', () => {
    expect(feeBpsOf('link', { ownPct: 7.25, marketPct: 18.5 })).toBe(725);
    expect(feeBpsOf('marketplace', { ownPct: 7.25, marketPct: 18.5 })).toBe(1850);
    expect(feeBpsOf('link', { ownPct: 0.07, marketPct: 0.57 })).toBe(7);
    expect(feeBpsOf('marketplace', { ownPct: 0.07, marketPct: 0.57 })).toBe(57);
  });
});

describe('nextStatus (STO-05)', () => {
  // Every arrow of M21 §10.4, then the refusals.
  it.each([
    ['created', 'captured', 'paid'],
    ['failed', 'captured', 'paid'],
    ['created', 'expired', 'failed'],
    ['paid', 'fulfil', 'fulfilled'],
    ['paid', 'full', 'paid'],
    ['paid', 'refund', 'refunding'],
    ['fulfilled', 'refund', 'refunding'],
    ['refunding', 'refunded', 'refunded'],
    ['refunding', 'refundFailed', 'refunding'],
    ['paid', 'captured', null],
    ['fulfilled', 'captured', null],
    ['refunding', 'captured', null],
    ['refunded', 'captured', null],
    ['fulfilled', 'fulfil', null],
    ['refunded', 'fulfil', null],
    ['created', 'fulfil', null],
    ['created', 'refund', null],
    ['failed', 'refund', null],
    ['refunding', 'refund', null],
    ['refunded', 'refund', null],
    ['paid', 'expired', null],
    ['fulfilled', 'expired', null],
    ['failed', 'expired', null],
    ['fulfilled', 'full', null],
    ['paid', 'refunded', null],
    ['refunded', 'refunded', null],
    ['refunded', 'refundFailed', null],
  ] as const)('%s + %s → %s', (from, event, to) => {
    expect(nextStatus(from, event)).toBe(to);
  });

  it('never moves an order back, and a refunded one nowhere', () => {
    const rank = ['failed', 'created', 'paid', 'fulfilled', 'refunding', 'refunded'];
    const events: OrderEvent[] = ['captured', 'expired', 'fulfil', 'full', 'refund', 'refunded', 'refundFailed'];
    expect(Object.keys(ORDER_MOVES).sort()).toEqual([...events].sort());
    for (const from of ORDER_STATUSES) {
      for (const event of events) {
        const to = nextStatus(from, event);
        if (to === null) continue;
        expect(from).not.toBe('refunded');
        if (event !== 'expired') expect(rank.indexOf(to)).toBeGreaterThanOrEqual(rank.indexOf(from));
      }
    }
  });

  it('places a paid order as created and a free one as paid', () => {
    expect(placedAs(49_900)).toBe('created');
    expect(placedAs(100)).toBe('created');
    expect(placedAs(0)).toBe('paid');
    expect(nextStatus(placedAs(0), 'fulfil')).toBe('fulfilled');
  });
});

describe('invoices and credit notes (STO-06)', () => {
  it.each([
    ['2027-03-31T18:29:59Z', '26-27'],
    ['2027-03-31T18:30:00Z', '27-28'],
    ['2026-12-16T05:00:00Z', '26-27'],
    ['2026-03-31T18:29:59Z', '25-26'],
    ['2099-12-31T00:00:00Z', '99-00'],
    ['2100-01-01T00:00:00Z', '99-00'],
  ])('the financial year of %s is %s', (at, year) => {
    expect(financialYear(new Date(at))).toBe(year);
  });

  it.each([
    ['invoice', '26-27', 1, 'INV/26-27/000001'],
    ['credit_note', '26-27', 42, 'CRN/26-27/000042'],
    ['credit_note', '26-27', 999_999, 'CRN/26-27/999999'],
  ] as const)('%s %s number %d is %s', (kind, year, seq, number) => {
    expect(documentNumber(kind, year, seq)).toBe(number);
    expect(number).toMatch(/^[A-Z0-9/-]{16}$/);
  });

  it.each([1_000_000, 0, -1, 1.5])('has no number %d', (seq) => {
    expect(() => documentNumber('invoice', '26-27', seq)).toThrow(RangeError);
  });

  // gst, the seller's State, the buyer's → CGST, SGST, IGST.
  it.each([
    [7_612, 'OD', 'OD', 3_806, 3_806, 0],
    [747, 'OD', 'OD', 374, 373, 0],
    [15, 'OD', 'OD', 8, 7, 0],
    [6_089, 'OD', 'OD', 3_045, 3_044, 0],
    [7_612, 'OD', 'KA', 0, 0, 7_612],
    [0, 'OD', 'OD', 0, 0, 0],
    [1, 'OD', 'OD', 1, 0, 0],
  ] as const)('%d paise of GST from %s to %s → %d / %d / %d', (gst, seller, buyer, cgst, sgst, igst) => {
    expect(taxSplit(gst, seller, buyer)).toEqual({ cgst, sgst, igst });
    expect(cgst + sgst + igst).toBe(gst);
  });
});

describe('refunds (STO-09, STO-18)', () => {
  const paidAt = ist('2026-12-16T10:30:00');

  it('gives the learner seven days to the second', () => {
    expect(refundableUntil(paidAt, 7)).toEqual(ist('2026-12-23T10:30:00'));
    expect(canRefund(ist('2026-12-23T10:29:59'), paidAt, 7)).toBe(true);
    expect(canRefund(ist('2026-12-23T10:30:00'), paidAt, 7)).toBe(false);
  });

  const sale = { paidAt, days: 7, item: 'series', started: false, inPayout: false } as const;
  const day = (n: number) => new Date(paidAt.getTime() + n * DAY);
  it.each([
    ['the learner, day 3, no test started', 'buyer', { now: day(3) }, null],
    ['the learner, day 3, a test started', 'buyer', { now: day(3), started: true }, 'started'],
    [
      'the learner of a course, day 3, whatever was started',
      'buyer',
      { now: day(3), item: 'course', started: true },
      null,
    ],
    ['the learner, day 8', 'buyer', { now: day(8) }, 'window'],
    ['the learner, day 8, a test started', 'buyer', { now: day(8), started: true }, 'window'],
    ['the workspace, day 12, in no payout', 'workspace', { now: day(12) }, null],
    ['the workspace, in a payout', 'workspace', { now: day(12), inPayout: true }, 'paid_out'],
    ['the workspace, a test started', 'workspace', { now: day(3), started: true }, null],
    ['the superadmin, month 5', 'superadmin', { now: day(150), inPayout: true, started: true }, null],
    ['the superadmin, day 180', 'superadmin', { now: day(180) }, null],
    ['the superadmin, month 7', 'superadmin', { now: day(210) }, 'old'],
    ['the workspace, month 7', 'workspace', { now: day(210) }, 'old'],
    ['the system, the minute it was paid', 'system', { now: day(0) }, null],
  ] as const)('%s → %s', (_case, who, facts, refusal) => {
    expect(refundBy(who, { ...sale, ...facts })).toBe(refusal);
  });

  it('sends a third refund in 90 days to a person', () => {
    expect(needsReview(2)).toBe(false);
    expect(needsReview(3)).toBe(true);
  });

  it('writes a refund as the sale below zero, so the two lines sum to nothing', () => {
    const line = { amount: 49_900, gst: 7_612, taxable: 42_288, fee: 2_114, share: 40_174 };
    const back = refundLine(line);
    expect(back).toEqual({ amount: -49_900, gst: -7_612, taxable: -42_288, fee: -2_114, share: -40_174 });
    expect(line.amount + back.amount).toBe(0);
    expect(line.share + back.share).toBe(0);
    expect(refundLine({ amount: 0, gst: 0, taxable: 0, fee: 0, share: 0 })).toEqual({
      amount: 0,
      gst: 0,
      taxable: 0,
      fee: 0,
      share: 0,
    });
  });
});

describe('needsCheck (STO-11)', () => {
  it.each([
    ['Great course', false],
    ['see www.example.com', true],
    ['mail me at a@b.co', true],
    ['call 98765 43210', true],
    ['Chapter 10 of 12', false],
    ['join https://t.me/group', true],
    ['more on example.in today', true],
    ['call 98765-43210 now', true],
    ['I scored 95.5 in 2026', false],
    ['Learnt a lot. Worth it.', false],
    ['', false],
  ])('"%s" → %s', (text, held) => {
    expect(needsCheck(text)).toBe(held);
  });
});

describe('resolveBy (STO-13, STO-21)', () => {
  it.each([
    ['private', '2026-12-24T23:30:00', '2026-12-25T01:30:00'],
    ['order', '2026-12-24T10:00:00', '2026-12-24T13:00:00'],
    ['unlawful', '2026-12-24T10:00:00', '2026-12-25T22:00:00'],
    ['pretends', '2026-12-24T10:00:00', '2026-12-25T22:00:00'],
    ['copied', '2026-12-24T10:00:00', '2026-12-31T10:00:00'],
    ['other', '2026-12-24T10:00:00', '2026-12-31T10:00:00'],
    ['sale', '2027-01-15T09:10:00', '2027-02-15T23:59:00'],
    ['sale', '2027-01-31T09:10:00', '2027-02-28T23:59:00'],
    ['sale', '2027-03-31T09:10:00', '2027-04-30T23:59:00'],
    ['sale', '2026-12-31T09:10:00', '2027-01-31T23:59:00'],
    ['sale', '2028-01-31T09:10:00', '2028-02-29T23:59:00'],
    ['sale', '2027-01-15T00:10:00', '2027-02-15T23:59:00'],
    ['sale', '2027-01-15T23:50:00', '2027-02-15T23:59:00'],
  ] as const)('%s received %s IST → by %s IST', (kind, received, by) => {
    expect(resolveBy(kind, ist(received))).toEqual(ist(by));
  });
});

describe('storeMissing (STO-13, D12)', () => {
  const doc = { type: 'doc' as const, content: [{ type: 'paragraph' as const }] };
  const written = { doc, version: 1, updatedAt: new Date('2026-12-27T00:00:00Z') };
  const full: PlatformSettings = {
    seller: {
      legalName: 'Devsomeware Private Limited',
      address: 'Bhubaneswar',
      state: 'OD',
      gstin: '21ABCDE1234F1Z5',
      email: 'help@example.com',
      phone: '+91 674 123 4567',
    },
    grievance: {
      name: 'A Person',
      designation: 'Grievance officer',
      email: 'grievance@example.com',
      phone: '+91 674 123 4567',
      address: 'Bhubaneswar',
    },
    tax: { sac: '999293', confirmed: true, confirmedOn: '2027-01-10' },
    rules: PLATFORM_SETTINGS.rules.parse({}),
    fees: PLATFORM_SETTINGS.fees.parse({}),
    payoutTax: PLATFORM_SETTINGS.payoutTax.parse({}),
    policies: { terms: written, teachers: written, refunds: written, privacy: written },
  };
  const nothing: PlatformSettings = {
    seller: PLATFORM_SETTINGS.seller.parse({}),
    grievance: PLATFORM_SETTINGS.grievance.parse({}),
    tax: PLATFORM_SETTINGS.tax.parse({}),
    rules: PLATFORM_SETTINGS.rules.parse({}),
    fees: PLATFORM_SETTINGS.fees.parse({}),
    payoutTax: PLATFORM_SETTINGS.payoutTax.parse({}),
    policies: PLATFORM_SETTINGS.policies.parse({}),
  };

  it('is open when everything is there, without a rate of tax on payouts', () => {
    expect(storeMissing(full, true)).toEqual([]);
  });

  it('names the one thing missing', () => {
    expect(storeMissing({ ...full, seller: { ...full.seller, gstin: '' } }, true)).toEqual(['GSTIN']);
    expect(storeMissing({ ...full, tax: { ...full.tax, confirmedOn: '' } }, true)).toEqual([
      'accountant’s confirmation date',
    ]);
    expect(storeMissing({ ...full, tax: { ...full.tax, confirmed: false } }, true)).toEqual([
      'accountant’s confirmation',
    ]);
    expect(storeMissing({ ...full, policies: { ...full.policies, refunds: { ...written, doc: null } } }, true)).toEqual(
      ['refund policy'],
    );
    expect(storeMissing(full, false)).toEqual(['payment gateway']);
  });

  it('names everything, in the order of the settings page, when nothing is set', () => {
    expect(storeMissing(nothing, false)).toEqual([
      'seller’s legal name',
      'seller’s address',
      'seller’s State',
      'GSTIN',
      'support e-mail',
      'support phone',
      'grievance officer’s name',
      'grievance officer’s designation',
      'grievance officer’s e-mail',
      'grievance officer’s phone',
      'grievance officer’s address',
      'service code',
      'accountant’s confirmation',
      'terms of use',
      'teacher terms',
      'refund policy',
      'privacy notice',
      'payment gateway',
    ]);
  });
});

describe('accessUntil (STO-16)', () => {
  it.each([
    [{ kind: 'always' }, '2026-12-16T10:30:00', null],
    [{ kind: 'days', days: 1 }, '2026-12-16T10:30:00', '2026-12-17T23:59:59.999'],
    [{ kind: 'days', days: 365 }, '2026-12-16T23:50:00', '2027-12-16T23:59:59.999'],
    [{ kind: 'days', days: 1 }, '2026-12-16T00:00:00', '2026-12-17T23:59:59.999'],
    [{ kind: 'days', days: 3_650 }, '2026-12-16T10:30:00', '2036-12-13T23:59:59.999'],
    [{ kind: 'until', until: '2027-05-03' }, '2026-12-16T10:30:00', '2027-05-03T23:59:59.999'],
  ] as const)('%o bought %s IST → %s', (access, bought, until) => {
    expect(accessUntil(access, ist(bought))).toEqual(until === null ? null : ist(until));
  });
});

describe('couponEnd and couponState (STO-07)', () => {
  it('ends a coupon with the last millisecond of its day in India', () => {
    // 31 Dec 2026 23:59:59.999 IST is 18:29:59.999 UTC.
    expect(couponEnd('2026-12-31').toISOString()).toBe('2026-12-31T18:29:59.999Z');
    expect(couponEnd('2027-02-28')).toEqual(ist('2027-02-28T23:59:59.999'));
  });

  const now = ist('2026-12-27T12:00:00');
  const end = couponEnd('2026-12-27');
  it.each([
    ['no end and no limit', { active: true, uses: 0 }, 'running'],
    ['no end and no limit, as stored', { active: true, uses: 4_000, endsAt: null, maxUses: null }, 'running'],
    ['ended by hand', { active: false, uses: 0 }, 'ended'],
    [
      'ended by hand, though past its day and used up',
      { active: false, uses: 9, maxUses: 9, endsAt: ist('2026-12-01T00:00:00') },
      'ended',
    ],
    ['its last day is today', { active: true, uses: 0, endsAt: end }, 'running'],
    ['its last moment is now', { active: true, uses: 0, endsAt: now }, 'running'],
    [
      'its last moment was a millisecond ago',
      { active: true, uses: 0, endsAt: new Date(now.getTime() - 1) },
      'expired',
    ],
    ['its last day was yesterday', { active: true, uses: 0, endsAt: couponEnd('2026-12-26') }, 'expired'],
    ['99 of 100 used', { active: true, uses: 99, maxUses: 100 }, 'running'],
    ['100 of 100 used', { active: true, uses: 100, maxUses: 100 }, 'used_up'],
    ['101 of 100 used, two orders having been paid at once', { active: true, uses: 101, maxUses: 100 }, 'used_up'],
    ['past its day and used up', { active: true, uses: 5, maxUses: 5, endsAt: couponEnd('2026-12-26') }, 'expired'],
  ] as const)('%s → %s', (_name, coupon, state) => {
    expect(couponState(coupon, now)).toBe(state);
  });
});

describe('accessFrom', () => {
  it.each([
    [{ kind: 'always' }, { kind: 'always' }],
    [{ kind: 'always', days: null, until: null }, { kind: 'always' }],
    [
      { kind: 'days', days: 365 },
      { kind: 'days', days: 365 },
    ],
    [
      { kind: 'days', days: 30, until: '2027-05-03' },
      { kind: 'days', days: 30 },
    ],
    [
      { kind: 'until', until: '2027-05-03' },
      { kind: 'until', until: '2027-05-03' },
    ],
  ])('%o → %o', (stored, access) => {
    expect(accessFrom(stored)).toEqual(access);
  });
});

describe('documentAmounts and saleDescription (STO-06)', () => {
  // The sales of M21 §10.1, with the tax split of §10.5: within Odisha halved, an odd paisa to the Centre.
  it.each([
    [
      'Rs 499 within the State',
      { amount: 49_900, taxable: 42_288, gst: 7_612 },
      'OD',
      'OD',
      [42_288, 3_806, 3_806, 0, 49_900],
    ],
    [
      'Rs 499 to another State',
      { amount: 49_900, taxable: 42_288, gst: 7_612 },
      'OD',
      'KA',
      [42_288, 0, 0, 7_612, 49_900],
    ],
    [
      'Rs 399.20 after a coupon',
      { amount: 39_920, taxable: 33_831, gst: 6_089 },
      'OD',
      'OD',
      [33_831, 3_045, 3_044, 0, 39_920],
    ],
    ['Rs 49', { amount: 4_900, taxable: 4_153, gst: 747 }, 'OD', 'OD', [4_153, 374, 373, 0, 4_900]],
    ['Rs 1', { amount: 100, taxable: 85, gst: 15 }, 'KA', 'KA', [85, 8, 7, 0, 100]],
    ['Rs 1 to another State', { amount: 100, taxable: 85, gst: 15 }, 'KA', 'OD', [85, 0, 0, 15, 100]],
  ] as const)('%s', (_name, sale, seller, buyer, [taxable, cgst, sgst, igst, total]) => {
    const amounts = documentAmounts(sale, seller, buyer);
    expect(amounts).toEqual({ taxable, cgst, sgst, igst, total });
    expect(amounts.taxable + amounts.cgst + amounts.sgst + amounts.igst).toBe(amounts.total);
  });

  it('refuses a sale whose value and tax do not make its amount', () => {
    expect(() => documentAmounts({ amount: 49_900, taxable: 42_288, gst: 7_611 }, 'OD', 'OD')).toThrow(RangeError);
  });

  it('says what was sold and by whom', () => {
    expect(saleDescription('course', 'Physics Basics', 'Asha’s Physics Classes')).toBe(
      'Online course: Physics Basics, by Asha’s Physics Classes',
    );
    expect(saleDescription('test', 'Electrostatics', 'Asha’s')).toBe('Online test: Electrostatics, by Asha’s');
    expect(saleDescription('series', 'NEET 2027', 'Meera’s')).toBe('Online test series: NEET 2027, by Meera’s');
  });
});

describe('payoutBlock, payoutTaxBps and payoutReference (STO-10)', () => {
  const now = ist('2026-12-28T09:00:00');
  it.each([
    ['Rs 1,205.22 due, an account of long standing', { due: 120_522, holdUntil: ist('2026-11-05T10:00:00') }, null],
    ['its hold ends this very moment', { due: 120_522, holdUntil: now }, null],
    ['its account changed 71 hours ago', { due: 120_522, holdUntil: new Date(now.getTime() + 3_600_000) }, 'held'],
    ['no bank account given', { due: 120_522, holdUntil: null }, 'no_account'],
    ['nothing due', { due: 0, holdUntil: ist('2026-11-05T10:00:00') }, 'nothing'],
    ['a refund left it owing', { due: -40_174, holdUntil: ist('2026-11-05T10:00:00') }, 'nothing'],
    ['one paisa due', { due: 1, holdUntil: ist('2026-11-05T10:00:00') }, null],
    ['nothing due and no account', { due: 0, holdUntil: null }, 'nothing'],
  ] as const)('%s → %s', (_name, workspace, block) => {
    expect(payoutBlock({ ...workspace, now })).toBe(block);
  });

  it.each([
    [{ confirmed: true, ratePct: 1 }, 100],
    [{ confirmed: true, ratePct: 0 }, 0],
    [{ confirmed: true, ratePct: 0.1 }, 10],
    [{ confirmed: true, ratePct: 10 }, 1_000],
    [{ confirmed: false, ratePct: 1 }, null],
    [{ confirmed: true, ratePct: null }, null],
    [{ confirmed: false, ratePct: null }, null],
  ])('the rate of %o is %s basis points', (setting, bps) => {
    expect(payoutTaxBps(setting)).toBe(bps);
  });

  it('names a payout for the bank: the run’s day and the end of its id, 19 characters', () => {
    expect(payoutReference('2026-12-28', '6770a1b2c3d4e5f6a79f3a1c')).toBe('AKP-20261228-9F3A1C');
    expect(payoutReference('2027-01-04', '6770a1b2c3d4e5f6a7000001')).toBe('AKP-20270104-000001');
    expect(payoutReference('2026-12-28', '6770a1b2c3d4e5f6a79f3a1c')).toHaveLength(19);
  });
});

describe('nextPayoutDay and financialYearStart (STO-10, STO-14)', () => {
  // 27 Dec 2026 is a Sunday, 28 Dec a Monday (payouts' day, 1).
  it.each([
    ['2026-12-27T10:00:00', 1, '2026-12-28'],
    ['2026-12-28T00:00:00', 1, '2026-12-28'],
    ['2026-12-28T23:59:59', 1, '2026-12-28'],
    ['2026-12-29T00:00:00', 1, '2027-01-04'],
    ['2026-12-31T12:00:00', 1, '2027-01-04'],
    ['2026-12-27T10:00:00', 0, '2026-12-27'],
    ['2026-12-27T10:00:00', 6, '2027-01-02'],
    ['2027-02-26T10:00:00', 1, '2027-03-01'],
  ])('from %s IST, weekday %i → %s', (at, weekday, day) => {
    expect(nextPayoutDay(ist(at), weekday)).toBe(day);
  });

  it.each([
    ['2026-12-27T10:00:00', '2026-04-01T00:00:00'],
    ['2027-03-31T23:59:59', '2026-04-01T00:00:00'],
    ['2027-04-01T00:00:00', '2027-04-01T00:00:00'],
    ['2026-04-01T00:00:00', '2026-04-01T00:00:00'],
    ['2026-01-15T09:00:00', '2025-04-01T00:00:00'],
  ])('the financial year of %s IST began at %s IST', (at, start) => {
    expect(financialYearStart(ist(at))).toEqual(ist(start));
  });
});

describe('ratingShift (STO-11)', () => {
  const published = (rating: number) => ({ status: 'published' as const, rating });
  // M21 §10.9, in the order it gives them. The page's sum, count and mean after each are checked on the listing
  // itself, where one update keeps them (store-reviews.test.ts).
  it.each([
    ['the first review, of 5', null, published(5), { sum: 5, count: 1 }],
    ['a second, of 3', null, published(3), { sum: 3, count: 1 }],
    ['the second changed from 3 to 4', published(3), published(4), { sum: 1, count: 0 }],
    ['the review of 4 hidden', published(4), { status: 'hidden', rating: 4 }, { sum: -4, count: -1 }],
    ['the last one hidden', published(5), { status: 'hidden', rating: 5 }, { sum: -5, count: -1 }],
  ] as const)('%s', (_name, before, after, shift) => {
    expect(ratingShift(before, after)).toEqual(shift);
  });

  it.each([
    ['a review held for a look', null, { status: 'held', rating: 5 }, { sum: 0, count: 0 }],
    ['a held one published', { status: 'held', rating: 5 }, published(5), { sum: 5, count: 1 }],
    ['a published one edited into a held one', published(4), { status: 'held', rating: 2 }, { sum: -4, count: -1 }],
    ['a hidden one restored', { status: 'hidden', rating: 2 }, published(2), { sum: 2, count: 1 }],
    ['a held one hidden', { status: 'held', rating: 1 }, { status: 'hidden', rating: 1 }, { sum: 0, count: 0 }],
    ['the same rating again', published(4), published(4), { sum: 0, count: 0 }],
    ['nothing at all', null, null, { sum: 0, count: 0 }],
  ] as const)('%s shifts the rating by %o', (_name, before, after, shift) => {
    expect(ratingShift(before, after)).toEqual(shift);
  });
});

describe('shareWeeks and shareSources (STO-14, the Earnings chart)', () => {
  // Sunday 27 Dec 2026, 10:00 in India: its week began on Monday 21 Dec.
  const now = ist('2026-12-27T10:00:00');
  it('names the last weeks by their Mondays in India, this one last, and fills a week without a line with nothing', () => {
    const weeks = shareWeeks(
      [
        { week: '2026-12-21', source: 'link', share: 40_174 },
        { week: '2026-12-21', source: 'coupon', share: 32_139 },
        { week: '2026-12-21', source: 'marketplace', share: 33_830 },
        { week: '2026-12-14', source: 'marketplace', share: 33_830 },
        // A refund made that week of a sale from an earlier one.
        { week: '2026-12-07', source: 'link', share: -40_174 },
        // Older than the weeks asked for.
        { week: '2026-11-30', source: 'link', share: 99_999 },
      ],
      now,
      3,
    );
    expect(weeks).toEqual([
      { week: '2026-12-07', own: -40_174, market: 0 },
      { week: '2026-12-14', own: 0, market: 33_830 },
      // 40,174 + 32,139 = 72,313.
      { week: '2026-12-21', own: 72_313, market: 33_830 },
    ]);
    expect(shareWeeks([], now).map((week) => week.week)).toEqual([
      '2026-10-05',
      '2026-10-12',
      '2026-10-19',
      '2026-10-26',
      '2026-11-02',
      '2026-11-09',
      '2026-11-16',
      '2026-11-23',
      '2026-11-30',
      '2026-12-07',
      '2026-12-14',
      '2026-12-21',
    ]);
  });

  it('counts a Monday’s first minute in India in the new week, and the minute before in the old', () => {
    expect(shareWeeks([], ist('2026-12-28T00:00:00'), 1)).toEqual([{ week: '2026-12-28', own: 0, market: 0 }]);
    expect(shareWeeks([], ist('2026-12-27T23:59:00'), 1)).toEqual([{ week: '2026-12-21', own: 0, market: 0 }]);
  });

  it('lists own link, coupon and marketplace in that order, with nothing for one that brought none', () => {
    expect(
      shareSources([
        { source: 'marketplace', sales: 2, share: 67_660 },
        { source: 'link', sales: 3, share: 120_522 },
        // The refund's own line: no sale, and its share back.
        { source: 'link', sales: 0, share: -40_174 },
      ]),
    ).toEqual([
      { source: 'link', sales: 3, share: 80_348 },
      { source: 'coupon', sales: 0, share: 0 },
      { source: 'marketplace', sales: 2, share: 67_660 },
    ]);
  });
});
