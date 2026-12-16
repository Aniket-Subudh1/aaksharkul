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

// M19 (WSP-01): what a code confirms. A guest's code belongs to a test's link; a sign-up's to a new account.
export const OTP_PURPOSES = ['guest', 'signup'] as const;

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
