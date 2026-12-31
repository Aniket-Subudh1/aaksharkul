import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AddAdjustment,
  ChangePayoutAccount,
  CheckCoupon,
  COMPLAINT_KINDS,
  ConfirmPayment,
  CreateCoupon,
  INDIAN_STATES,
  MarkPayoutPaid,
  OrderReason,
  OrderRef,
  PLATFORM_SETTINGS,
  PlaceOrder,
  PostReview,
  PublishListing,
  RaiseComplaint,
  ReplyToComplaint,
  ReportPage,
  ReportReview,
  SaveBuyer,
  SaveListing,
  SavePolicy,
  SetHandLimit,
  STATE_CODES,
} from './store';

const id = 'a'.repeat(24);
const fieldErrors = (result: { success: boolean; error?: z.ZodError }) =>
  result.error ? z.flattenError(result.error).fieldErrors : {};

describe('the vocabulary', () => {
  it('names 36 States and Union Territories, each once', () => {
    expect(STATE_CODES).toHaveLength(36);
    expect(new Set(STATE_CODES).size).toBe(36);
    expect(Object.keys(INDIAN_STATES).sort()).toEqual([...STATE_CODES].sort());
    expect(new Set(Object.values(INDIAN_STATES)).size).toBe(36);
  });

  it('keeps a complaint about a sale, the five reports and an order apart', () => {
    expect(COMPLAINT_KINDS).toEqual(['sale', 'copied', 'private', 'pretends', 'unlawful', 'other', 'order']);
  });
});

describe('SaveListing (STO-01, STO-16)', () => {
  const page = { item: 'course', id, pricing: 'paid', price: ' 499 ', slug: ' Physics-Basics ' };

  it('keeps the price as typed, and opens always when nothing else is said', () => {
    expect(SaveListing.parse(page)).toEqual({
      item: 'course',
      id,
      pricing: 'paid',
      price: '499',
      summary: '',
      slug: 'physics-basics',
      access: { kind: 'always' },
    });
  });

  it.each([
    ['1', { kind: 'days', days: 1 }],
    ['3650', { kind: 'days', days: 3_650 }],
  ])('opens for %s days', (days, access) => {
    expect(SaveListing.parse({ ...page, accessKind: 'days', days }).access).toEqual(access);
  });

  it.each(['0', '3651', '', '12.5', '-3', '1e2', '36500'])('refuses "%s" days beside the box', (days) => {
    expect(fieldErrors(SaveListing.safeParse({ ...page, accessKind: 'days', days }))).toEqual({
      days: ['Use 1 to 3,650 days.'],
    });
  });

  it('opens until a real day, and refuses one that is not', () => {
    expect(SaveListing.parse({ ...page, accessKind: 'until', until: '2027-05-03' }).access).toEqual({
      kind: 'until',
      until: '2027-05-03',
    });
    for (const until of ['', '2027-02-30', '03/05/2027']) {
      expect(fieldErrors(SaveListing.safeParse({ ...page, accessKind: 'until', until }))).toEqual({
        until: ['Enter a date.'],
      });
    }
  });

  it('drops the days of a page that is open always', () => {
    expect(SaveListing.parse({ ...page, accessKind: 'always', days: 'ten', until: 'x' }).access).toEqual({
      kind: 'always',
    });
  });

  it('holds the summary to 160 characters and the web address to 3 to 60', () => {
    expect(SaveListing.safeParse({ ...page, summary: 'a'.repeat(160) }).success).toBe(true);
    expect(fieldErrors(SaveListing.safeParse({ ...page, summary: 'a'.repeat(161) }))).toEqual({
      summary: ['Use at most 160 characters.'],
    });
    expect(SaveListing.safeParse({ ...page, slug: 'abc' }).success).toBe(true);
    expect(SaveListing.safeParse({ ...page, slug: 'a'.repeat(60) }).success).toBe(true);
    for (const slug of ['ab', 'a'.repeat(61), 'physics--basics', '-physics', 'physics basics', 'भौतिकी']) {
      expect(SaveListing.safeParse({ ...page, slug }).success).toBe(false);
    }
  });

  it('sells a course, a test or a series, and nothing else', () => {
    expect(SaveListing.safeParse({ ...page, item: 'series' }).success).toBe(true);
    expect(SaveListing.safeParse({ ...page, item: 'bundle' }).success).toBe(false);
    expect(fieldErrors(SaveListing.safeParse({ ...page, pricing: 'gift' }))).toEqual({
      pricing: ['Choose Free or Paid.'],
    });
  });

  it('reads the teacher terms as not accepted unless ticked', () => {
    expect(PublishListing.parse({ item: 'course', id }).acceptTerms).toBe(false);
    expect(PublishListing.parse({ item: 'course', id, acceptTerms: 'on' }).acceptTerms).toBe(true);
  });
});

describe('CreateCoupon (STO-07)', () => {
  it('stores the code in capitals, with an empty course, uses and end as none', () => {
    expect(CreateCoupon.parse({ code: ' launch20 ', percent: '20', listingId: '', maxUses: '', endsOn: '' })).toEqual({
      code: 'LAUNCH20',
      percent: 20,
    });
    expect(
      CreateCoupon.parse({ code: 'ABCD', percent: 100, listingId: id, maxUses: '100000', endsOn: '2027-01-31' }),
    ).toEqual({ code: 'ABCD', percent: 100, listingId: id, maxUses: 100_000, endsOn: '2027-01-31' });
  });

  it.each([
    [{ code: 'ABC' }, 'code'],
    [{ code: 'A'.repeat(21) }, 'code'],
    [{ code: 'LAUNCH-20' }, 'code'],
    [{ percent: '0' }, 'percent'],
    [{ percent: '101' }, 'percent'],
    [{ percent: '12.5' }, 'percent'],
    [{ percent: '' }, 'percent'],
    [{ maxUses: '0' }, 'maxUses'],
    [{ maxUses: '100001' }, 'maxUses'],
    [{ endsOn: '2027-13-01' }, 'endsOn'],
  ])('refuses %o', (change, field) => {
    const result = CreateCoupon.safeParse({ code: 'LAUNCH20', percent: '20', ...change });
    expect(Object.keys(fieldErrors(result))).toEqual([field]);
  });

  it('takes a coupon typed at the checkout in any case', () => {
    expect(CheckCoupon.parse({ workspace: 'asha-physics', course: 'physics-basics', coupon: 'launch20' }).coupon).toBe(
      'LAUNCH20',
    );
    expect(PlaceOrder.parse({ slug: 'physics-basics', coupon: '', consent: 'on' })).toEqual({
      slug: 'physics-basics',
      consent: true,
      adult: false,
      who: 'me',
      typed: '',
    });
  });
});

describe('PlaceOrder and ConfirmPayment (STO-04)', () => {
  it('asks who will learn only when it is someone else (STO-22)', () => {
    const order = { slug: 'physics-basics', consent: 'on' };
    expect(fieldErrors(PlaceOrder.safeParse({ ...order, who: 'other' }))).toEqual({
      typed: ['Enter their e-mail, or their ID.'],
    });
    expect(fieldErrors(PlaceOrder.safeParse({ ...order, who: 'other', typed: '   ' }))).toEqual({
      typed: ['Enter their e-mail, or their ID.'],
    });
    expect(PlaceOrder.parse({ ...order, who: 'other', typed: ' riya@example.test ' })).toMatchObject({
      who: 'other',
      typed: 'riya@example.test',
    });
    expect(PlaceOrder.safeParse({ ...order, who: 'anyone' }).success).toBe(false);
    expect(PlaceOrder.safeParse({ ...order, who: 'me', typed: '' }).success).toBe(true);
  });

  it('needs the tick', () => {
    for (const order of [{ slug: 'physics-basics' }, { slug: 'physics-basics', consent: 'off' }]) {
      expect(fieldErrors(PlaceOrder.safeParse(order))).toEqual({ consent: ['Agree to continue.'] });
    }
  });

  it('takes a signature of 64 small hex characters only', () => {
    const paid = { seal: 'Fe26.2**x', paymentId: 'pay_1', gatewayOrderId: 'order_1', signature: 'ab'.repeat(32) };
    expect(ConfirmPayment.safeParse(paid).success).toBe(true);
    for (const signature of ['ab'.repeat(31), 'AB'.repeat(32), 'zz'.repeat(32), '']) {
      expect(ConfirmPayment.safeParse({ ...paid, signature }).success).toBe(false);
    }
  });
});

describe('ChangePayoutAccount (STO-14)', () => {
  const account = {
    holder: 'Asha Verma',
    number: '123456789',
    numberAgain: '123456789',
    ifsc: 'hdfc0001234',
    pan: 'abcde1234f',
    password: 'a-password',
  };

  it('puts the IFSC and the PAN in capitals', () => {
    expect(ChangePayoutAccount.parse(account)).toMatchObject({ ifsc: 'HDFC0001234', pan: 'ABCDE1234F' });
    expect(
      ChangePayoutAccount.safeParse({ ...account, number: '1'.repeat(18), numberAgain: '1'.repeat(18) }).success,
    ).toBe(true);
  });

  it.each([
    [{ numberAgain: '123456780' }, { numberAgain: ['The account numbers do not match.'] }],
    [{ number: '12345678', numberAgain: '12345678' }, { number: ['Enter the account number: 9 to 18 digits.'] }],
    [
      { number: '1'.repeat(19), numberAgain: '1'.repeat(19) },
      { number: ['Enter the account number: 9 to 18 digits.'] },
    ],
    [{ ifsc: 'HDFC1001234' }, { ifsc: ['Enter a valid IFSC, like HDFC0001234.'] }],
    [{ ifsc: 'HDFC000123' }, { ifsc: ['Enter a valid IFSC, like HDFC0001234.'] }],
    [{ pan: 'ABCD1234F' }, { pan: ['Enter a valid PAN, like ABCDE1234F.'] }],
    [{ pan: 'ABCDE12345' }, { pan: ['Enter a valid PAN, like ABCDE1234F.'] }],
    [{ password: '' }, { password: ['Enter your password.'] }],
    [{ holder: 'A' }, { holder: ['Enter a name.'] }],
  ])('refuses %o', (change, errors) => {
    expect(fieldErrors(ChangePayoutAccount.safeParse({ ...account, ...change }))).toEqual(errors);
  });
});

describe('SaveBuyer (STO-04, D15, D23)', () => {
  const buyer = { name: 'Riya Das', phone: '98765 43210', state: 'OD' };

  it('keeps the phone with 91 before it, and does not share it unless ticked', () => {
    expect(SaveBuyer.parse(buyer)).toEqual({ name: 'Riya Das', phone: '919876543210', state: 'OD', sharePhone: false });
    expect(SaveBuyer.parse({ ...buyer, phone: '98765-43210', sharePhone: 'on' }).sharePhone).toBe(true);
  });

  it.each([
    [{ phone: '9876543' }, 'phone'],
    [{ phone: '09876543210' }, 'phone'],
    [{ phone: '5876543210' }, 'phone'],
    [{ phone: '+919876543210' }, 'phone'],
    [{ state: 'XX' }, 'state'],
    [{ state: '' }, 'state'],
    [{ name: ' ' }, 'name'],
    [{ name: 'a'.repeat(121) }, 'name'],
  ])('refuses %o', (change, field) => {
    expect(Object.keys(fieldErrors(SaveBuyer.safeParse({ ...buyer, ...change })))).toEqual([field]);
  });
});

describe('orders, reviews and complaints', () => {
  it('reads an order number in any case, and refuses the letters a code never has', () => {
    expect(OrderRef.parse({ ref: ' 7kq2m-9hxah ' })).toEqual({ ref: '7KQ2M-9HXAH' });
    for (const ref of ['7KQ2M9HXAH', '7KQ2M-91XAH', '7KQ2M-9HXA', 'OKQ2M-9HXAH', 'IKQ2M-9HXAH']) {
      expect(OrderRef.safeParse({ ref }).success).toBe(false);
    }
    expect(fieldErrors(OrderReason.safeParse({ ref: '7KQ2M-9HXAH', reason: ' ' }))).toEqual({
      reason: ['Give a reason.'],
    });
    expect(OrderReason.safeParse({ ref: '7KQ2M-9HXAH', reason: 'a'.repeat(500) }).success).toBe(true);
    expect(OrderReason.safeParse({ ref: '7KQ2M-9HXAH', reason: 'a'.repeat(501) }).success).toBe(false);
  });

  it('takes a rating of 1 to 5 whole stars and a review of up to 1,000 characters', () => {
    const ref = '7KQ2M-9HXAH';
    expect(PostReview.parse({ ref: '7kq2m-9hxah', rating: '5' })).toEqual({ ref, rating: 5, text: '' });
    expect(PostReview.safeParse({ ref, rating: '1', text: 'a'.repeat(1_000) }).success).toBe(true);
    for (const rating of ['0', '6', '4.5', '', 'five']) {
      expect(fieldErrors(PostReview.safeParse({ ref, rating }))).toEqual({ rating: ['Choose a rating.'] });
    }
    expect(PostReview.safeParse({ ref, rating: '4', text: 'a'.repeat(1_001) }).success).toBe(false);
    expect(PostReview.safeParse({ ref: 'not-one', rating: '4' }).success).toBe(false);
    expect(ReportReview.parse({ reviewId: id, reason: 'other', details: ' It names my child. ' })).toEqual({
      reviewId: id,
      reason: 'other',
      details: 'It names my child.',
    });
    expect(fieldErrors(ReportReview.safeParse({ reviewId: id, reason: 'rude' }))).toEqual({ reason: ['Choose why.'] });
  });

  it('takes a complaint with or without an order number', () => {
    const complaint = { name: 'Riya Das', email: ' Riya@Example.com ', orderRef: '', text: 'The video does not play.' };
    expect(RaiseComplaint.parse(complaint)).toEqual({
      name: 'Riya Das',
      email: 'riya@example.com',
      text: 'The video does not play.',
    });
    expect(RaiseComplaint.parse({ ...complaint, orderRef: '7kq2m-9hxah' }).orderRef).toBe('7KQ2M-9HXAH');
    expect(RaiseComplaint.safeParse({ ...complaint, text: 'a'.repeat(3_000) }).success).toBe(true);
    expect(fieldErrors(RaiseComplaint.safeParse({ ...complaint, text: 'a'.repeat(3_001) }))).toEqual({
      text: ['Use at most 3,000 characters.'],
    });
    expect(fieldErrors(RaiseComplaint.safeParse({ ...complaint, text: '' }))).toEqual({
      text: ['Tell us what happened.'],
    });
    expect(ReplyToComplaint.safeParse({ complaintId: id, text: 'Refunded.', status: 'resolved' }).success).toBe(true);
    expect(ReplyToComplaint.safeParse({ complaintId: id, text: 'Refunded.', status: 'closed' }).success).toBe(false);
  });

  it('asks whose picture it is only for a private one, and takes no report of a sale or an order', () => {
    const report = { kind: 'copied', text: 'This is my course.', email: 'me@example.com', page: '/c/physics-basics' };
    expect(ReportPage.safeParse(report).success).toBe(true);
    expect(fieldErrors(ReportPage.safeParse({ ...report, kind: 'private' }))).toEqual({
      whose: ['Say whose picture it is.'],
    });
    expect(ReportPage.safeParse({ ...report, kind: 'private', whose: 'Mine' }).success).toBe(true);
    for (const kind of ['sale', 'order', '']) {
      expect(fieldErrors(ReportPage.safeParse({ ...report, kind }))).toEqual({ kind: ['Choose what is wrong.'] });
    }
  });
});

describe('the console', () => {
  it('keeps an adjustment as typed, with its direction and its reason', () => {
    const line = { workspaceId: id, direction: 'less', amount: ' 250.50 ', reason: 'Paid twice' };
    expect(AddAdjustment.parse(line)).toEqual({ ...line, amount: '250.50' });
    expect(
      Object.keys(fieldErrors(AddAdjustment.safeParse({ ...line, direction: 'both', amount: '', reason: '' }))),
    ).toEqual(['direction', 'amount', 'reason']);
  });

  it('marks a payout paid with a reference of up to 40 characters and a real day', () => {
    const paid = { payoutId: id, bankRef: 'N'.repeat(40), paidOn: '2026-12-28' };
    expect(MarkPayoutPaid.safeParse(paid).success).toBe(true);
    expect(MarkPayoutPaid.safeParse({ ...paid, bankRef: 'N'.repeat(41) }).success).toBe(false);
    expect(MarkPayoutPaid.safeParse({ ...paid, bankRef: ' ' }).success).toBe(false);
    expect(MarkPayoutPaid.safeParse({ ...paid, paidOn: '28 Dec' }).success).toBe(false);
  });

  it('reads an empty limit of students by hand as none', () => {
    expect(SetHandLimit.parse({ workspaceId: id, limit: '' }).limit).toBeNull();
    expect(SetHandLimit.parse({ workspaceId: id, limit: '250' }).limit).toBe(250);
    expect(SetHandLimit.parse({ workspaceId: id, limit: '0' }).limit).toBe(0);
    for (const limit of ['-1', '2.5', '1000001', 'many']) {
      expect(SetHandLimit.safeParse({ workspaceId: id, limit }).success).toBe(false);
    }
  });
});

describe('the platform’s settings (STO-13, D12)', () => {
  it('fill nothing in for the owner', () => {
    expect(PLATFORM_SETTINGS.seller.parse({})).toEqual({
      legalName: '',
      address: '',
      state: '',
      gstin: '',
      email: '',
      phone: '',
    });
    expect(PLATFORM_SETTINGS.grievance.parse({})).toEqual({
      name: '',
      designation: '',
      email: '',
      phone: '',
      address: '',
    });
    expect(PLATFORM_SETTINGS.tax.parse({})).toEqual({ sac: '', confirmed: false, confirmedOn: '' });
    expect(PLATFORM_SETTINGS.payoutTax.parse({})).toEqual({ confirmed: false, ratePct: null });
    const none = { doc: null, version: 0, updatedAt: null };
    expect(PLATFORM_SETTINGS.policies.parse({})).toEqual({ terms: none, teachers: none, refunds: none, privacy: none });
    // M25: nor a price for the own-domain add-on.
    expect(PLATFORM_SETTINGS.addon.parse({})).toEqual({ price: null });
  });

  it('start the rules and the fees at the numbers the owner chose', () => {
    expect(PLATFORM_SETTINGS.rules.parse({})).toEqual({ refundDays: 7, linkDays: 7, payoutDay: 1, holdHours: 72 });
    expect(PLATFORM_SETTINGS.fees.parse({})).toEqual({ ownPct: 5, marketPct: 20 });
  });

  it('read a section’s form and its stored value alike', () => {
    const form = { sac: '999293', confirmed: ['no', 'yes'], confirmedOn: '2027-01-10' };
    const stored = PLATFORM_SETTINGS.tax.parse(form);
    expect(stored).toEqual({ sac: '999293', confirmed: true, confirmedOn: '2027-01-10' });
    expect(PLATFORM_SETTINGS.tax.parse(stored)).toEqual(stored);
    expect(PLATFORM_SETTINGS.tax.parse({ ...form, confirmed: 'no' }).confirmed).toBe(false);
    expect(PLATFORM_SETTINGS.payoutTax.parse({ confirmed: ['no', 'yes'], ratePct: '0.1' })).toEqual({
      confirmed: true,
      ratePct: 0.1,
    });
    expect(PLATFORM_SETTINGS.payoutTax.parse({ confirmed: 'no', ratePct: '' }).ratePct).toBeNull();
    expect(PLATFORM_SETTINGS.fees.parse({ ownPct: '7.25', marketPct: '18' })).toEqual({ ownPct: 7.25, marketPct: 18 });
  });

  it.each([
    ['seller', { gstin: '21abcde1234f1z5' }, true],
    ['seller', { gstin: '21ABCDE1234F1Z' }, false],
    ['seller', { gstin: '21ABCDE1234F0Z5' }, false],
    ['seller', { state: 'OD' }, true],
    ['seller', { state: 'Odisha' }, false],
    ['seller', { email: 'help@' }, false],
    ['seller', { phone: '+91 674 123 4567' }, true],
    ['seller', { phone: 'call us' }, false],
    ['seller', { legalName: 'a'.repeat(161) }, false],
    ['seller', { address: 'a'.repeat(400) }, true],
    ['seller', { address: 'a'.repeat(401) }, false],
    ['tax', { sac: '999' }, false],
    ['tax', { sac: '99929312' }, true],
    ['tax', { confirmedOn: '10 Jan' }, false],
    ['rules', { refundDays: '0' }, false],
    ['rules', { refundDays: '30' }, true],
    ['rules', { refundDays: '31' }, false],
    ['rules', { linkDays: '90' }, true],
    ['rules', { linkDays: '91' }, false],
    ['rules', { payoutDay: '6' }, true],
    ['rules', { payoutDay: '7' }, false],
    ['rules', { holdHours: '0' }, true],
    ['rules', { holdHours: '721' }, false],
    ['fees', { ownPct: '50' }, true],
    ['fees', { ownPct: '50.01' }, false],
    ['fees', { marketPct: '-1' }, false],
    ['fees', { marketPct: '5.125' }, false],
    ['payoutTax', { ratePct: '51' }, false],
    ['payoutTax', { ratePct: '0' }, true],
    // The add-on's price a year, in paise: from Rs 1 to Rs 10,00,000, or none.
    ['addon', { price: null }, true],
    ['addon', { price: 99 }, false],
    ['addon', { price: 100 }, true],
    ['addon', { price: 299_900 }, true],
    ['addon', { price: 2999.5 }, false],
    ['addon', { price: 100_000_000 }, true],
    ['addon', { price: 100_000_001 }, false],
  ] as const)('%s %o → %s', (key, value, ok) => {
    expect(PLATFORM_SETTINGS[key].safeParse(value).success).toBe(ok);
  });

  it('puts a GSTIN in capitals', () => {
    expect(PLATFORM_SETTINGS.seller.parse({ gstin: '21abcde1234f1z5' }).gstin).toBe('21ABCDE1234F1Z5');
  });

  it('takes one policy at a time, an empty one as none', () => {
    expect(SavePolicy.parse({ policy: 'refunds', doc: '' })).toEqual({ policy: 'refunds', doc: null });
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Seven days.' }] }] };
    expect(SavePolicy.parse({ policy: 'refunds', doc: JSON.stringify(doc) }).doc).toEqual(doc);
    expect(SavePolicy.safeParse({ policy: 'cookies', doc: '' }).success).toBe(false);
  });
});
