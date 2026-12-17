'use server';

import { redirect } from 'next/navigation';
import { publicAction } from '@/lib/action';
import { hostSchool } from '@/lib/auth/host';
import { checkPin, codeStep, confirmCode, resendCode, sendCode } from '@/lib/auth/learner-sign-in';
import { signInAt } from '@/lib/auth/session';
import { AppError } from '@/lib/errors';
import { LearnerCodeInput, LearnerConfirmInput, LearnerResendInput, PinSignInInput } from '@/lib/schemas/auth';

// M19 T7b (J9): a student signs in at a workspace's address. Refused on the main site and at an address nobody has.
async function here() {
  const place = await hostSchool();
  if (!place) throw new AppError('NOT_FOUND', 'This address is not in use.');
  return place;
}

export const sendLearnerCode = publicAction(LearnerCodeInput, async ({ email, shared, next }) => {
  const { school } = await here();
  redirect(codeStep(await sendCode(school, email, shared, next), next));
});

export const resendLearnerCode = publicAction(LearnerResendInput, async ({ otpId, next }) => {
  const { school } = await here();
  await resendCode(school, otpId, next);
});

// The session is made for this host alone; the next page opens as a page load, as it reads who is signed in.
export const confirmLearnerCode = publicAction(LearnerConfirmInput, async ({ otpId, code, name, next }) => {
  const { school, host } = await here();
  const signed = await confirmCode(school, { otpId, code, name, next });
  if ('needsName' in signed) return signed;
  await signInAt(signed.user, { host, shared: signed.shared });
  return { next: next ?? '/home' };
});

// J10: a student without an e-mail signs in with the ID and PIN from the teacher's sheet.
export const pinSignIn = publicAction(PinSignInInput, async ({ loginId, pin, shared, next }) => {
  const { school, host } = await here();
  await signInAt(await checkPin(school, loginId, pin), { host, shared });
  return { next: next ?? '/home' };
});
