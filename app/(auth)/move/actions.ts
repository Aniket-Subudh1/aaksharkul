'use server';

import { publicAction } from '@/lib/action';
import { hostSchool } from '@/lib/auth/host';
import { confirmMove as confirm } from '@/lib/auth/move';
import { AppError } from '@/lib/errors';
import { clientIp, limit } from '@/lib/rate-limit';
import { ConfirmMoveInput } from '@/lib/schemas/workspace';

// M19 T8 (WSP-17, §8.11): the button of the link sent to a student's new e-mail. A button, because a mail scanner opens
// links by itself.
export const confirmMove = publicAction(ConfirmMoveInput, async ({ token }) => {
  await limit('move-ip', await clientIp(), 30, 15 * 60_000);
  const place = await hostSchool();
  if (!place) throw new AppError('NOT_FOUND', 'This link is not valid.');
  const { later, email } = await confirm(place.school, token);
  return {
    message: later
      ? `Done. Sign in with ${email}. Your courses and results follow in a few minutes.`
      : `Done. Sign in with ${email} from now on.`,
  };
});
