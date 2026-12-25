import { z } from 'zod';
import { Email } from '@/lib/schemas/auth';
import { istDateTime, objectId } from '@/lib/schemas/common';
import { ASSESSMENT_LIMITS, ASSESSMENT_MODES, ExtendAttempts } from '@/lib/schemas/assessment';

// M04b (TP-01–TP-03): standalone tests, share links and guest registration.

export const LINK_AUDIENCES = ['class', 'guests'] as const;
export type LinkAudience = (typeof LINK_AUDIENCES)[number];

// `named`: people a test is given to by name; more than that is a group.
export const TEST_LIMITS = {
  linksPerTest: 20,
  domains: 10,
  invitesPerSend: 500,
  label: 80,
  code: 40,
  named: 500,
} as const;

const blankIsMissing = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const title = z.string().trim().min(3, 'Use at least 3 characters.').max(160, 'Use at most 160 characters.');

// A standalone test (TP-02) starts like a course assessment: type, title and window.
export const CreateTest = z
  .object({ mode: z.enum(ASSESSMENT_MODES, 'Choose a type.'), title, opensAt: istDateTime, closesAt: istDateTime })
  .refine((input) => input.opensAt < input.closesAt, { path: ['closesAt'], message: 'Close it after it opens.' });

// "gmail.com, example.edu" → ['gmail.com', 'example.edu'].
const domains = z
  .string()
  .trim()
  .max(400)
  .default('')
  .transform((value) =>
    value
      .split(/[\s,;]+/)
      .map((d) => d.replace(/^@/, '').toLowerCase())
      .filter(Boolean),
  )
  .pipe(
    z
      .array(z.string().regex(/^[a-z\d-]+(\.[a-z\d-]+)+$/, 'Write domains like example.edu, separated by commas.'))
      .max(TEST_LIMITS.domains, `Use at most ${TEST_LIMITS.domains} domains.`),
  );

export const SaveLink = z.object({
  assessmentId: objectId,
  audience: z.enum(LINK_AUDIENCES, 'Choose who the link is for.'),
  label: z
    .string()
    .trim()
    .min(1, 'Name the link.')
    .max(TEST_LIMITS.label, `Use at most ${TEST_LIMITS.label} characters.`),
  accessCode: blankIsMissing(
    z
      .string()
      .trim()
      .min(4, 'Use at least 4 characters.')
      .max(TEST_LIMITS.code, `Use at most ${TEST_LIMITS.code} characters.`),
  ),
  expiresAt: blankIsMissing(istDateTime),
  maxUses: blankIsMissing(z.coerce.number().int('Use a whole number.').min(1).max(100_000)),
  allowedDomains: domains,
});

export const LinkRef = z.object({ assessmentId: objectId, linkId: objectId });
export const SetLinkActive = z.object({ ...LinkRef.shape, active: z.stringbool() });

// Email invitations: one address per line or separated by commas (TP-01).
export const InviteToTest = z.object({
  ...LinkRef.shape,
  emails: z
    .string()
    .max(40_000)
    .transform((value) => [
      ...new Set(
        value
          .split(/[\s,;]+/)
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean),
      ),
    ])
    .pipe(
      z
        .array(z.email('One of these is not an email address.'))
        .min(1, 'Add at least one email address.')
        .max(TEST_LIMITS.invitesPerSend, `Send at most ${TEST_LIMITS.invitesPerSend} at a time.`),
    ),
});

export const linkToken = z.string().regex(/^[A-Za-z\d_-]{16,64}$/, 'This link is not valid.');
const accessCode = blankIsMissing(z.string().trim().max(TEST_LIMITS.code));

// TP-03: a guest asks for a code, then confirms it. The code step names the pending code by its id (in the page's
// address), so the email never travels in a URL.
export const RegisterGuest = z.object({
  token: linkToken,
  name: z.string().trim().min(2, 'Enter your full name.').max(120, 'Use at most 120 characters.'),
  email: Email,
  accessCode,
  consent: z.stringbool({ error: 'Agree to continue.' }).refine((v) => v, 'Agree to continue.'),
});
export const VerifyGuestCode = z.object({
  token: linkToken,
  otpId: objectId,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6 digits from the email.'),
});
// TP-03: someone who joined through the link asks for a code to sign in again.
export const ReturnAsGuest = z.object({ token: linkToken, email: Email });
// TP-01: someone already signed in continues to the test.
export const OpenLink = z.object({ token: linkToken, accessCode });

// --- M20b (TST-02, TST-03): who takes a test, and who helps with it ---

export const ids = (max: number, message: string) =>
  z
    .array(objectId)
    .max(max, message)
    .default([])
    .transform((list) => [...new Set(list)]);

// A pasted list names people by their e-mail or their ID, one a line.
export const pasted = (max: number) =>
  z
    .string()
    .max(40_000)
    .default('')
    .transform((value) => [
      ...new Set(
        value
          .split(/[\n,;]+/)
          .map((line) => line.trim())
          .filter(Boolean),
      ),
    ])
    .pipe(z.array(z.string().max(254)).max(max, `Paste at most ${max} lines.`));

// Everyone in the workspace, or the groups and people chosen, or nobody but those with a link.
export const GIVEN_TO = ['everyone', 'chosen', 'link'] as const;
export const GiveTest = z.object({
  assessmentId: objectId,
  to: z.enum(GIVEN_TO, 'Choose who takes it.'),
  'groupIds[]': ids(ASSESSMENT_LIMITS.givenGroups, `Choose at most ${ASSESSMENT_LIMITS.givenGroups} groups.`),
  'userIds[]': ids(TEST_LIMITS.named, `Choose at most ${TEST_LIMITS.named} people, or use a group.`),
  names: pasted(TEST_LIMITS.named),
});
export type GiveTest = z.output<typeof GiveTest>;

// M20c (EXM-06): extra minutes at a test at the edge, for everyone or for one student.
export const GiveMinutes = z
  .object({
    assessmentId: objectId,
    to: z.enum(['everyone', 'one'], 'Choose who gets them.'),
    'userIds[]': ids(1, 'Choose one student.'),
    minutes: ExtendAttempts.shape.minutes,
  })
  .refine((input) => input.to === 'everyone' || input['userIds[]'].length === 1, {
    path: ['userIds[]'],
    message: 'Choose the student.',
  });

// M20b (TST-06): one more attempt for the groups and people named, in a time of its own.
export const GiveChance = z
  .object({
    assessmentId: objectId,
    'groupIds[]': ids(ASSESSMENT_LIMITS.chanceGroups, `Choose at most ${ASSESSMENT_LIMITS.chanceGroups} groups.`),
    'userIds[]': ids(ASSESSMENT_LIMITS.chanceUsers, `Choose at most ${ASSESSMENT_LIMITS.chanceUsers} people.`),
    names: pasted(ASSESSMENT_LIMITS.chanceUsers),
    opensAt: istDateTime,
    closesAt: istDateTime,
    reason: z
      .string()
      .trim()
      .max(ASSESSMENT_LIMITS.reason, `Use at most ${ASSESSMENT_LIMITS.reason} characters.`)
      .default(''),
  })
  .refine((input) => input.opensAt < input.closesAt, { path: ['closesAt'], message: 'Close it after it opens.' });
export const ChanceRef = z.object({ assessmentId: objectId, chanceId: objectId });

export const SetHelpers = z.object({
  assessmentId: objectId,
  'userIds[]': ids(ASSESSMENT_LIMITS.helpers, `A test has at most ${ASSESSMENT_LIMITS.helpers} helpers.`),
});
