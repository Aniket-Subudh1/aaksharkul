import { z } from 'zod';
import { schoolOf } from '@/lib/auth/host';
import { sendCode } from '@/lib/auth/learner-sign-in';
import { AppError } from '@/lib/errors';
import { publicRoute } from '@/lib/mobile/route';
import { Email } from '@/lib/schemas/auth';

// M19 T7b (LRN-02): the student app asks for a code to sign in at a workspace, named by its address's slug. The same
// answer for every e-mail, as on the address's page.
const Input = z.object({ school: z.string().trim().toLowerCase().min(1).max(80), email: Email });

export const POST = publicRoute(Input, async ({ school: slug, email }) => {
  const school = await schoolOf(slug);
  if (!school) throw new AppError('NOT_FOUND', 'This address is not in use.');
  return Response.json({ otpId: await sendCode(school, email, false) });
});
