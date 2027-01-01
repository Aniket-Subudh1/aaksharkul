import { z } from 'zod';
import { Email } from '@/lib/schemas/auth';
import { istDate, objectId } from '@/lib/schemas/common';

// M25 (SIT-02): a workspace's own domain, beside its free address. It waits for its record at the domain's provider, is
// then opened once by us so that its certificate is there (`issuing`), and serves the workspace while `active`.
export const DOMAIN_STATUSES = ['waiting', 'issuing', 'active', 'failed'] as const;
export type DomainStatus = (typeof DOMAIN_STATUSES)[number];

// What a change of a domain's state still owes: the word to the workspace's Owner, and with it what else follows the
// change. `failing`: the first night a connected domain was found without its record.
export const DOMAIN_OWED = ['connected', 'failing', 'disconnected', 'failed'] as const;
export type DomainOwed = (typeof DOMAIN_OWED)[number];

export const SITE_LIMITS = {
  host: 253,
  reason: 200,
  note: 500,
  // Nights running that a connected domain may fail its check before it is disconnected.
  nights: 3,
  // How long we look for a new domain's record before we give up, and how long its certificate may take.
  waitHours: 72,
  issueHours: 24,
  // The console lists an add-on as ending from this many days before its last paid day.
  endingDays: 30,
  // The landing page (SIT-04): what each of its boxes takes, and how many of a thing it lists.
  headline: 80,
  line: 200,
  button: 30,
  heading: 60,
  about: 2_000,
  listings: 24,
  people: 12,
  personName: 80,
  personLine: 120,
  questions: 12,
  question: 150,
  answer: 1_000,
  address: 300,
  seoTitle: 60,
  seoDescription: 160,
} as const;

const note = z.string().trim().max(SITE_LIMITS.note, `Use at most ${SITE_LIMITS.note} characters.`).default('');

export const RequestAddon = z.object({ note });

// The superadmin's: the last day the add-on is paid for, and a word on the payment for the activity log. An empty day
// takes it away.
export const SetSitePaid = z.object({
  workspaceId: objectId,
  paidUntil: z.union([istDate, z.literal('')], 'Enter a date.'),
  note,
});

// The superadmin's: what the add-on costs a year, in rupees as typed and before GST. Empty: no price is shown.
export const SetAddonPrice = z.object({ price: z.string().trim().max(20, 'Enter a price like 2999.') });

// The console's list, by the add-on: workspaces that asked for it, and those whose paid day is near or over.
export const ADDON_FILTERS = ['asked', 'ending'] as const;
export type AddonFilter = (typeof ADDON_FILTERS)[number];

export const AddDomain = z.object({
  host: z
    .string()
    .trim()
    .min(1, 'Enter a domain like learn.yourschool.com.')
    .max(SITE_LIMITS.host + 30, 'Enter a domain like learn.yourschool.com.'),
});

// M25 (SIT-04): a workspace's landing page: one of three templates, two colours, and seven sections in an order of its
// choosing. Everything in it is text the workspace typed and pictures it chose: no markup, no script, no link it wrote.
export const SITE_TEMPLATES = ['simple', 'bold', 'academy'] as const;
export type SiteTemplate = (typeof SITE_TEMPLATES)[number];
export const SITE_SECTIONS = ['welcome', 'courses', 'about', 'teachers', 'reviews', 'questions', 'contact'] as const;
export type SectionKey = (typeof SITE_SECTIONS)[number];

const upTo = (max: number) => z.string().trim().max(max, `Use at most ${max} characters.`);
const colour = z.string().regex(/^#[0-9A-F]{6}$/, 'Choose a colour.');
// A `site-picture` upload, by its key. Whose it is is checked where a page is saved, not here.
const picture = z.string().max(300).nullable();
// Kept as +91 and the ten digits, or empty.
const mobile = z.union([z.literal(''), z.string().regex(/^\+91[6-9]\d{9}$/)], 'Enter a mobile number of ten digits.');
const heading = upTo(SITE_LIMITS.heading);

export const SiteConfig = z.object({
  template: z.enum(SITE_TEMPLATES),
  colours: z.object({ main: colour, second: colour }),
  order: z
    .array(z.enum(SITE_SECTIONS))
    .length(SITE_SECTIONS.length)
    .refine((order) => new Set(order).size === order.length, 'Each section stands once.'),
  sections: z.object({
    welcome: z.object({
      on: z.boolean(),
      headline: upTo(SITE_LIMITS.headline),
      line: upTo(SITE_LIMITS.line),
      button: upTo(SITE_LIMITS.button),
      picture,
    }),
    // What it sells, chosen from its pages on sale (M21): their ids, in the order shown.
    courses: z.object({
      on: z.boolean(),
      heading,
      listingIds: z
        .array(objectId)
        .max(SITE_LIMITS.listings)
        .refine((ids) => new Set(ids).size === ids.length, 'Each course stands once.'),
    }),
    about: z.object({ on: z.boolean(), heading, text: upTo(SITE_LIMITS.about), picture }),
    // Typed by the workspace, never read from its members: it chooses who is public.
    teachers: z.object({
      on: z.boolean(),
      heading,
      people: z
        .array(
          z.object({
            name: upTo(SITE_LIMITS.personName).min(1, 'Enter a name.'),
            line: upTo(SITE_LIMITS.personLine),
            photo: picture,
          }),
        )
        .max(SITE_LIMITS.people),
    }),
    // The newest good reviews of the courses shown, as their own pages show them.
    reviews: z.object({ on: z.boolean(), heading }),
    questions: z.object({
      on: z.boolean(),
      heading,
      items: z
        .array(
          z.object({
            question: upTo(SITE_LIMITS.question).min(1, 'Enter the question.'),
            answer: upTo(SITE_LIMITS.answer).min(1, 'Enter the answer.'),
          }),
        )
        .max(SITE_LIMITS.questions),
    }),
    contact: z.object({
      on: z.boolean(),
      email: z.union([z.literal(''), Email]),
      phone: mobile,
      whatsapp: mobile,
      address: upTo(SITE_LIMITS.address),
    }),
  }),
  // What a link to the page shows where it is shared. Empty: the workspace's name and its Welcome line.
  seo: z.object({ title: upTo(SITE_LIMITS.seoTitle), description: upTo(SITE_LIMITS.seoDescription), picture }),
});
export type SiteConfig = z.infer<typeof SiteConfig>;
