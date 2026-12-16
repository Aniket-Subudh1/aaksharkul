import { z } from 'zod';
import { schoolOf } from '@/lib/auth/host';
import { confirmCode } from '@/lib/auth/learner-sign-in';
import { loadViewer } from '@/lib/auth/session';
import { AppError } from '@/lib/errors';
import { publicRoute } from '@/lib/mobile/route';
import { startMobileSession } from '@/lib/mobile/session';
import { LearnerConfirmInput } from '@/lib/schemas/auth';

// M19 T7b (LRN-02): the code from `auth/code`, and the name when the workspace is new to the person. The app is for
// students, so someone who only teaches there is sent to the web, as with a password.
const Input = LearnerConfirmInput.omit({ next: true }).extend({
  school: z.string().trim().toLowerCase().min(1).max(80),
});

export const POST = publicRoute(Input, async ({ school: slug, otpId, code, name }) => {
  const school = await schoolOf(slug);
  if (!school) throw new AppError('NOT_FOUND', 'This address is not in use.');
  const signed = await confirmCode(school, { otpId, code, name });
  if ('needsName' in signed) return Response.json(signed);
  const viewer = await loadViewer(signed.user.id, signed.user.sessionVersion, { ws: school.id, learner: true });
  if (!viewer?.membership?.presets.includes('student')) throw new AppError('FORBIDDEN', 'Use the web LMS.');
  return Response.json(await startMobileSession(signed.user, viewer));
});
