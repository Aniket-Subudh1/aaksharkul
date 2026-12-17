import { z } from 'zod';
import { objectId } from '@/lib/schemas/common';

export const Email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.'));
export const Password = z.string().min(10, 'Use at least 10 characters.').max(128, 'Use at most 128 characters.');

const matching = <T extends { password: string; confirm: string }>(v: T) => v.password === v.confirm;
const mismatch = { message: 'The passwords do not match.', path: ['confirm'] };

// M03c T14: where sign-in returns to — a path on this site only. `//host` and `/\host` are other sites to a browser, so
// they (and anything else) fall back to Home.
export const NextPath = z
  .string()
  .max(500)
  .regex(/^\/(?![/\\])[^\s\\]*$/);
export const LoginInput = z.object({
  email: Email,
  password: z.string().min(1, 'Enter your password.').max(128),
  next: NextPath.optional().catch(undefined),
});
export const ResetRequestInput = z.object({ email: Email });
// M19 (J3): an invitation's page also asks the person's name; a reset's does not show the field.
export const ResetInput = z
  .object({
    token: z.string().min(1),
    name: z.string().trim().min(1, 'Enter your name.').max(120, 'Use at most 120 characters.').optional(),
    password: Password,
    confirm: z.string(),
  })
  .refine(matching, mismatch);
export const ChangePasswordInput = z
  .object({
    current: z.string().min(1, 'Enter your current password.').max(128),
    password: Password,
    confirm: z.string(),
  })
  .refine(matching, mismatch);

// M19 (WSP-01): what a code confirms. A guest's code belongs to a test's link; a sign-up's to a new account; T7b: a
// learner's to the workspace whose address they sign in at; T8: a changed e-mail's to the account; T9: a new browser's
// to the account signing in on it.
export const OTP_PURPOSES = ['guest', 'signup', 'learner', 'email', 'device'] as const;

export const SignupInput = z.object({
  name: z.string().trim().min(1, 'Enter your name.').max(120, 'Use at most 120 characters.'),
  email: Email,
  password: Password,
  next: NextPath.optional().catch(undefined),
});
export const ConfirmSignupInput = z.object({
  otpId: objectId,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Type the 6 digits from the e-mail.'),
  next: NextPath.optional().catch(undefined),
});
export const ResendSignupInput = z.object({ otpId: objectId, next: NextPath.optional().catch(undefined) });
// M19 T9 (WSP-19, J15): the code after the password on a new browser.
export const ConfirmDeviceInput = ConfirmSignupInput;

// M19 T7b (LRN-02, J9): a student signs in at a workspace's address with an e-mail and the code sent to it, giving their
// name once with the code when they are new there.
const Code = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Type the 6 digits from the e-mail.');
export const LearnerCodeInput = z.object({
  email: Email,
  shared: z.stringbool().default(false),
  next: NextPath.optional().catch(undefined),
});
export const LearnerConfirmInput = z.object({
  otpId: objectId,
  code: Code,
  name: z.string().trim().min(1, 'Enter your name.').max(120, 'Use at most 120 characters.').optional(),
  next: NextPath.optional().catch(undefined),
});
// T8 (WSP-17, J16): one's own e-mail. The password only on the main site, the old address's code only without one.
export const StartEmailChangeInput = z.object({ email: Email, password: z.string().max(128).optional() });
export const ConfirmEmailChangeInput = z.object({ otpId: objectId, code: Code, oldCode: Code.optional() });
export const LearnerResendInput = z.object({ otpId: objectId, next: NextPath.optional().catch(undefined) });

// T7b (LRN-07, J10): the ID and PIN printed on the teacher's sheet. The ID is cleaned where it is checked, so a
// mistyped one gets the same answer as a wrong PIN.
export const PinSignInInput = z.object({
  loginId: z.string().trim().min(1, 'Enter your ID.').max(40, 'Use at most 40 characters.'),
  // The slip prints it in two threes, so a space is as good as none.
  pin: z
    .string()
    .transform((v) => v.replace(/\s+/g, ''))
    .pipe(z.string().regex(/^\d{6}$/, 'Type the 6 digits of your PIN.')),
  shared: z.stringbool().default(false),
  next: NextPath.optional().catch(undefined),
});
