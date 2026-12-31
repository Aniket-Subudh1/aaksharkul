import { z } from 'zod';
import { Email } from '@/lib/schemas/auth';
import { blankIsMissing, istDate, objectId, RichTextDoc, richText } from '@/lib/schemas/common';
import { whole } from '@/lib/schemas/settings';
import { SLUG_PATTERN } from '@/lib/schemas/workspace';

// M21: selling. The platform is the seller (D12); money is whole paise, and an amount a person types stays text here
// until `toPaise` reads it.

// STO-15: a course, a test or a test series is sold the same way.
export const SALE_ITEMS = ['course', 'test', 'series'] as const;
export type SaleItem = (typeof SALE_ITEMS)[number];
export const PRICINGS = ['free', 'paid'] as const;
export type Pricing = (typeof PRICINGS)[number];
export const LISTING_STATUSES = ['draft', 'published', 'removed'] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

// STO-16: how long what was bought stays open. `until` is a day in India, kept as the day itself.
export const ACCESS_KINDS = ['always', 'days', 'until'] as const;
export type Access = { kind: 'always' } | { kind: 'days'; days: number } | { kind: 'until'; until: string };

export const ORDER_STATUSES = ['created', 'paid', 'fulfilled', 'refunding', 'refunded', 'failed'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
// STO-07, D13: a sale is the workspace's own unless the marketplace brought the learner.
export const SALE_SOURCES = ['link', 'coupon', 'marketplace'] as const;
export type SaleSource = (typeof SALE_SOURCES)[number];
// `full`, `ended`: the course had no place, or its last day had passed (M23), when the payment came.
export const ORDER_PROBLEMS = ['amount', 'full', 'ended', 'refund'] as const;
export const REFUNDERS = ['buyer', 'workspace', 'superadmin', 'system'] as const;
export type Refunder = (typeof REFUNDERS)[number];
export const REFUND_STATES = ['pending', 'processed', 'failed'] as const;

export const EARNING_KINDS = ['sale', 'refund', 'adjustment'] as const;
export const PAYOUT_STATUSES = ['prepared', 'paid', 'failed'] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];
export const REVIEW_STATUSES = ['published', 'held', 'hidden'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const REVIEW_REPORTS = ['spam', 'offensive', 'off_topic', 'other'] as const;
export type ReviewReport = (typeof REVIEW_REPORTS)[number];
export const INVOICE_KINDS = ['invoice', 'credit_note'] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

// STO-13, STO-21: `sale` is a complaint about a purchase; the next five are what **Report this page** offers; `order`
// is an order of a court or the government, which only the superadmin enters.
export const REPORT_KINDS = ['copied', 'private', 'pretends', 'unlawful', 'other'] as const;
export const COMPLAINT_KINDS = ['sale', ...REPORT_KINDS, 'order'] as const;
export type ComplaintKind = (typeof COMPLAINT_KINDS)[number];
export const COMPLAINT_STATUSES = ['open', 'resolved'] as const;
export const REPORT_OUTCOMES = ['hidden', 'nothing'] as const;

// STO-19: how a student came into a course; only `checkout` is a sale. M24 (UNI-10): `section`, with their batch and
// section, which also takes them out again when it changes; whoever came in any other way stays.
export const ENROLMENT_SOURCES = ['checkout', 'invite', 'link', 'csv', 'copy', 'single', 'section'] as const;

export const STORE_LIMITS = {
  // Paise. The gateway charges nothing under Rs 1; Rs 50,000 keeps a sale's taxable value under the amount from which
  // an invoice must carry the buyer's address (CGST rule 46(e)).
  priceMin: 100,
  priceMax: 5_000_000,
  title: 160,
  summary: 160,
  slugMin: 3,
  slugMax: 60,
  accessDays: 3_650,
  name: 120,
  address: 400,
  reason: 500,
  note: 300,
  review: 1_000,
  complaint: 3_000,
  replies: 20,
  couponUses: 100_000,
  bankRef: 40,
  // The changes to one of the platform's settings that are kept.
  history: 50,
} as const;

// The 28 States and 8 Union Territories, for the place of supply on an invoice.
// prettier-ignore
export const STATE_CODES = [
  'AN', 'AP', 'AR', 'AS', 'BR', 'CH', 'CG', 'DH', 'DL', 'GA', 'GJ', 'HR', 'HP', 'JK', 'JH', 'KA', 'KL', 'LA',
  'LD', 'MP', 'MH', 'MN', 'ML', 'MZ', 'NL', 'OD', 'PY', 'PB', 'RJ', 'SK', 'TN', 'TS', 'TR', 'UP', 'UK', 'WB',
] as const;
export type StateCode = (typeof STATE_CODES)[number];
export const INDIAN_STATES: Record<StateCode, string> = {
  AN: 'Andaman and Nicobar Islands',
  AP: 'Andhra Pradesh',
  AR: 'Arunachal Pradesh',
  AS: 'Assam',
  BR: 'Bihar',
  CH: 'Chandigarh',
  CG: 'Chhattisgarh',
  DH: 'Dadra and Nagar Haveli and Daman and Diu',
  DL: 'Delhi',
  GA: 'Goa',
  GJ: 'Gujarat',
  HR: 'Haryana',
  HP: 'Himachal Pradesh',
  JK: 'Jammu and Kashmir',
  JH: 'Jharkhand',
  KA: 'Karnataka',
  KL: 'Kerala',
  LA: 'Ladakh',
  LD: 'Lakshadweep',
  MP: 'Madhya Pradesh',
  MH: 'Maharashtra',
  MN: 'Manipur',
  ML: 'Meghalaya',
  MZ: 'Mizoram',
  NL: 'Nagaland',
  OD: 'Odisha',
  PY: 'Puducherry',
  PB: 'Punjab',
  RJ: 'Rajasthan',
  SK: 'Sikkim',
  TN: 'Tamil Nadu',
  TS: 'Telangana',
  TR: 'Tripura',
  UP: 'Uttar Pradesh',
  UK: 'Uttarakhand',
  WB: 'West Bengal',
};

const most = (max: number) => `Use at most ${max.toLocaleString('en-IN')} characters.`;
const reason = (max: number) => z.string().trim().min(1, 'Give a reason.').max(max, most(max));
const personName = z.string().trim().min(2, 'Enter a name.').max(STORE_LIMITS.name, most(STORE_LIMITS.name));

// An order's number: ten of the 32 characters a certificate's code is made of.
export const orderRef = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/, 'Enter an order number like 7KQ2M-9HXAH.');
const couponCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{4,20}$/, 'Use 4 to 20 letters and numbers, like LAUNCH20.');
const pageSlug = z
  .string()
  .trim()
  .toLowerCase()
  .min(STORE_LIMITS.slugMin, `Use at least ${STORE_LIMITS.slugMin} characters.`)
  .max(STORE_LIMITS.slugMax, most(STORE_LIMITS.slugMax))
  .regex(SLUG_PATTERN, 'Use small letters and digits, with single hyphens between words.');

// What is sold: a course by its run, a test or a series by its own id.
export const ListingRef = z.object({ item: z.enum(SALE_ITEMS), id: objectId });

// STO-01, STO-16: the "Course page" modal. The price is rupees as typed; the fields of the kind of access not chosen
// are dropped, so a stale number of days cannot fail a page that is open always.
export const SaveListing = z
  .object({
    ...ListingRef.shape,
    pricing: z.enum(PRICINGS, 'Choose Free or Paid.'),
    price: z.string().trim().max(20, 'Enter an amount from ₹1 to ₹50,000, like 499.').default(''),
    accessKind: z.enum(ACCESS_KINDS, 'Choose how long they can use it.').default('always'),
    days: z.string().trim().default(''),
    until: z.string().trim().default(''),
    summary: z.string().trim().max(STORE_LIMITS.summary, most(STORE_LIMITS.summary)).default(''),
    slug: pageSlug,
  })
  .transform(({ accessKind, days, until, ...input }, ctx): typeof input & { access: Access } => {
    if (accessKind === 'days') {
      const count = /^\d{1,4}$/.test(days) ? Number(days) : 0;
      if (count >= 1 && count <= STORE_LIMITS.accessDays) return { ...input, access: { kind: 'days', days: count } };
      ctx.addIssue({ code: 'custom', path: ['days'], message: 'Use 1 to 3,650 days.' });
      return z.NEVER;
    }
    if (accessKind === 'until') {
      if (istDate.safeParse(until).success) return { ...input, access: { kind: 'until', until } };
      ctx.addIssue({ code: 'custom', path: ['until'], message: 'Enter a date.' });
      return z.NEVER;
    }
    return { ...input, access: { kind: 'always' } };
  });

export const PublishListing = z.object({ ...ListingRef.shape, acceptTerms: z.stringbool().default(false) });
// M23 (INS-01, §8.1): the batch of its course that the course's page sells from now on.
export const SellBatch = z.object({ offeringId: objectId });
export const SetLessonPreview = z.object({ offeringId: objectId, lessonId: objectId, preview: z.stringbool() });

// STO-07.
export const CreateCoupon = z.object({
  code: couponCode,
  percent: z.coerce
    .number({ error: 'Enter a percentage.' })
    .int('Use a whole number.')
    .min(1, 'Use 1 to 100.')
    .max(100, 'Use 1 to 100.'),
  listingId: blankIsMissing(objectId),
  maxUses: blankIsMissing(
    z.coerce
      .number({ error: 'Enter a number.' })
      .int('Use a whole number.')
      .min(1, 'Use 1 to 1,00,000.')
      .max(STORE_LIMITS.couponUses, 'Use 1 to 1,00,000.'),
  ),
  endsOn: blankIsMissing(istDate),
});
export const CouponRef = z.object({ couponId: objectId });

// STO-14: the bank account payouts go to. The number and the PAN are sealed before they are stored.
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const ChangePayoutAccount = z
  .object({
    holder: personName,
    number: z
      .string()
      .trim()
      .regex(/^\d{9,18}$/, 'Enter the account number: 9 to 18 digits.'),
    numberAgain: z.string().trim(),
    ifsc: z.string().trim().toUpperCase().regex(IFSC_PATTERN, 'Enter a valid IFSC, like HDFC0001234.'),
    pan: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'Enter a valid PAN, like ABCDE1234F.'),
    password: z.string().min(1, 'Enter your password.').max(128),
  })
  .refine((input) => input.number === input.numberAgain, {
    path: ['numberAgain'],
    message: 'The account numbers do not match.',
  });

// STO-04, D15, D23: what the checkout asks of a buyer. The phone is kept with India's code before it.
export const SaveBuyer = z.object({
  name: personName,
  phone: z
    .string()
    .transform((value) => value.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter your 10-digit mobile number.'))
    .transform((digits) => `91${digits}`),
  state: z.enum(STATE_CODES, 'Choose your State.'),
  sharePhone: z.stringbool().default(false),
});
// An unticked box sends nothing: then it is not shared.
export const SharePhone = z.object({ share: z.stringbool().default(false) });

const workspaceSlug = z.string().trim().toLowerCase().max(40).regex(SLUG_PATTERN);
export const CheckCoupon = z.object({ workspace: workspaceSlug, course: pageSlug, coupon: couponCode });
export const PlaceOrder = z
  .object({
    slug: pageSlug,
    coupon: blankIsMissing(couponCode),
    consent: z.stringbool({ error: 'Agree to continue.' }).refine((agreed) => agreed, 'Agree to continue.'),
    // M26 P6: asked where the page has a price. A parent buys for a child, as for someone else.
    adult: z.stringbool().default(false),
    // STO-22: who will learn. For someone else, their e-mail, or their ID at the workspace.
    who: z.enum(['me', 'other']).default('me'),
    typed: z.string().trim().max(254, most(254)).default(''),
  })
  .refine((input) => input.who === 'me' || input.typed !== '', {
    path: ['typed'],
    message: 'Enter their e-mail, or their ID.',
  });

// The sealed link of the payment page, and the three fields the gateway's window hands back.
export const ConfirmPayment = z.object({
  seal: z.string().min(1).max(1_000),
  paymentId: z.string().min(1).max(60),
  gatewayOrderId: z.string().min(1).max(60),
  signature: z.string().regex(/^[a-f0-9]{64}$/),
});

export const OrderRef = z.object({ ref: orderRef });
// A refund by the workspace or the superadmin, and a request declined: each says why.
export const OrderReason = z.object({ ref: orderRef, reason: reason(STORE_LIMITS.reason) });

// STO-11.
export const PostReview = z.object({
  ref: orderRef,
  rating: z.coerce
    .number({ error: 'Choose a rating.' })
    .int('Choose a rating.')
    .min(1, 'Choose a rating.')
    .max(5, 'Choose a rating.'),
  text: z.string().trim().max(STORE_LIMITS.review, most(STORE_LIMITS.review)).default(''),
});
export const ReviewRef = z.object({ reviewId: objectId });
export const ReportReview = z.object({
  ...ReviewRef.shape,
  reason: z.enum(REVIEW_REPORTS, 'Choose why.'),
  details: z.string().trim().max(STORE_LIMITS.note, most(STORE_LIMITS.note)).default(''),
});
export const ReviewReason = z.object({ ...ReviewRef.shape, reason: reason(STORE_LIMITS.note) });
// One page of a page's published reviews, for anyone.
export const ReviewsPage = z.object({ listingId: objectId, page: z.coerce.number().int().min(1).max(1_000) });

// STO-13: a complaint about a purchase, from anyone.
const told = z
  .string()
  .trim()
  .min(1, 'Tell us what happened.')
  .max(STORE_LIMITS.complaint, most(STORE_LIMITS.complaint));
export const RaiseComplaint = z.object({
  name: personName,
  email: Email,
  orderRef: blankIsMissing(orderRef),
  text: told,
});

// STO-21: **Report this page**. A private picture also says whose it is.
export const ReportPage = z
  .object({
    kind: z.enum(REPORT_KINDS, 'Choose what is wrong.'),
    text: told,
    email: Email,
    whose: z.string().trim().max(STORE_LIMITS.name, most(STORE_LIMITS.name)).default(''),
    page: z.string().trim().min(1).max(300),
  })
  .refine((input) => input.kind !== 'private' || input.whose !== '', {
    path: ['whose'],
    message: 'Say whose picture it is.',
  });

export const ComplaintRef = z.object({ complaintId: objectId });
export const ReplyToComplaint = z.object({
  ...ComplaintRef.shape,
  text: z.string().trim().min(1, 'Write a reply.').max(STORE_LIMITS.complaint, most(STORE_LIMITS.complaint)),
  status: z.enum(COMPLAINT_STATUSES, 'Choose a status.'),
});
export const SettleReport = z.object({
  ...ComplaintRef.shape,
  done: z.enum(REPORT_OUTCOMES, 'Choose what was done.'),
  reason: reason(STORE_LIMITS.reason),
});

// The superadmin's console.
// Done from a report's window, each also settles that report: `complaintId` names it.
const fromReport = { complaintId: z.preprocess((value) => (value === '' ? undefined : value), objectId.optional()) };
export const ListingId = z.object({ listingId: objectId });
export const ListingReason = z.object({ ...ListingId.shape, ...fromReport, reason: reason(STORE_LIMITS.reason) });
export const LessonId = z.object({ lessonId: objectId });
export const LessonReason = z.object({ ...LessonId.shape, ...fromReport, reason: reason(STORE_LIMITS.reason) });
// §19 Q34: an order of a court or the government, entered by the superadmin: the address it names, and what it says.
export const EnterOrder = z.object({
  page: z.string().trim().min(1, 'Enter the address it names.').max(300),
  text: told,
});
export const AddAdjustment = z.object({
  workspaceId: objectId,
  direction: z.enum(['more', 'less'], 'Choose a direction.'),
  amount: z.string().trim().min(1, 'Enter an amount.').max(20, 'Enter an amount, like 250.'),
  reason: reason(STORE_LIMITS.note),
});
// Nothing is typed to start a run: its day is today's, in India.
export const PreparePayouts = z.object({});
export const PayoutRef = z.object({ payoutId: objectId });
export const MarkPayoutPaid = z.object({
  ...PayoutRef.shape,
  bankRef: z.string().trim().min(1, 'Enter the bank reference.').max(STORE_LIMITS.bankRef, most(STORE_LIMITS.bankRef)),
  paidOn: istDate,
});
export const MarkPayoutFailed = z.object({ ...PayoutRef.shape, failure: reason(STORE_LIMITS.note) });
// STO-19: no limit is an empty box.
export const SetHandLimit = z.object({
  workspaceId: objectId,
  limit: z.preprocess(
    (value) => (value === '' ? null : value),
    z.coerce
      .number({ error: 'Enter a number.' })
      .int('Use a whole number.')
      .min(0, 'Use 0 to 10,00,000.')
      .max(1_000_000, 'Use 0 to 10,00,000.')
      .nullable(),
  ),
});

// The platform's own settings (`platformSettings`). One schema reads a section's form and its stored value. Nothing
// about the seller, the grievance officer, the tax or a policy has a default: what the owner has not given stays
// empty, and the store stays closed (STO-13, D12). The rules and the fees start at the numbers he chose.
const kept = (max: number) => z.string().trim().max(max, most(max)).default('');
const emptyOr = (pattern: RegExp, message: string) =>
  z
    .string()
    .trim()
    .refine((value) => value === '' || pattern.test(value), message)
    .default('');
const email = z
  .string()
  .trim()
  .toLowerCase()
  .refine((value) => value === '' || z.email().safeParse(value).success, 'Enter a valid email address.')
  .default('');
const phone = emptyOr(/^\+?\d[\d\s-]{6,16}\d$/, 'Enter a phone number.');
// A tick box posts `no` from the hidden field before it, and `yes` after it when ticked; a stored value is the boolean.
const tick = z
  .preprocess((value) => (Array.isArray(value) ? value.includes('yes') : value === 'no' ? false : value), z.boolean())
  .default(false);
const pct = (max: number) =>
  z.coerce
    .number({ error: 'Enter a percentage.' })
    .min(0, `Use a percentage from 0 to ${max}.`)
    .max(max, `Use a percentage from 0 to ${max}.`)
    .multipleOf(0.01, 'Use at most two decimals.');

export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const POLICIES = ['terms', 'teachers', 'refunds', 'privacy'] as const;
export type Policy = (typeof POLICIES)[number];
const policy = z
  .object({
    doc: RichTextDoc.nullable().default(null),
    version: z.number().int().min(0).default(0),
    updatedAt: z.date().nullable().default(null),
  })
  .prefault({});

export const PLATFORM_SETTINGS = {
  seller: z.object({
    legalName: kept(160),
    address: kept(STORE_LIMITS.address),
    state: z.enum(['', ...STATE_CODES]).default(''),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .refine((value) => value === '' || GSTIN_PATTERN.test(value), 'Enter a valid GSTIN: 15 characters.')
      .default(''),
    email,
    phone,
  }),
  grievance: z.object({
    name: kept(STORE_LIMITS.name),
    designation: kept(STORE_LIMITS.name),
    email,
    phone,
    address: kept(STORE_LIMITS.address),
  }),
  tax: z.object({
    sac: emptyOr(/^\d{4,8}$/, 'Enter the service code: 4 to 8 digits.'),
    confirmed: tick,
    confirmedOn: z
      .string()
      .refine((value) => value === '' || istDate.safeParse(value).success, 'Enter a date.')
      .default(''),
  }),
  rules: z.object({
    refundDays: whole(7, 1, 30, 'days'),
    linkDays: whole(7, 1, 90, 'days'),
    // The day of the week payouts are prepared for: 0 is Sunday.
    payoutDay: z.coerce.number().int().min(0).max(6).default(1),
    holdHours: whole(72, 0, 720, 'hours'),
  }),
  fees: z.object({ ownPct: pct(50).default(5), marketPct: pct(50).default(20) }),
  // The rate is the accountant's to give: none is written here.
  payoutTax: z.object({
    confirmed: tick,
    ratePct: z.preprocess((value) => (value === '' ? null : value), pct(50).nullable()).default(null),
  }),
  policies: z.object({ terms: policy, teachers: policy, refunds: policy, privacy: policy }),
  // M25 (SIT-01): what a workspace pays a year for its own domain, in paise and before GST. Null until the owner sets
  // it: a workspace that asks is then told to ask for the price.
  addon: z.object({ price: z.number().int().min(100).max(100_000_000).nullable().default(null) }),
} as const;
export const platformKey = z.enum(['seller', 'grievance', 'tax', 'rules', 'fees', 'payoutTax', 'policies', 'addon']);
export type PlatformKey = z.infer<typeof platformKey>;
export type PlatformSettings = { [K in PlatformKey]: z.infer<(typeof PLATFORM_SETTINGS)[K]> };

// A policy is written in the full-screen editor, one at a time; saving it raises its version.
export const SavePolicy = z.object({ policy: z.enum(POLICIES), doc: richText });
