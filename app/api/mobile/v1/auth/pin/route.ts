import { z } from 'zod';
import { schoolOf } from '@/lib/auth/host';
import { checkPin } from '@/lib/auth/learner-sign-in';
import { loadViewer } from '@/lib/auth/session';
import { AppError } from '@/lib/errors';
import { publicRoute } from '@/lib/mobile/route';
import { startMobileSession } from '@/lib/mobile/session';
import { PinSignInInput } from '@/lib/schemas/auth';

// M19 T7b (LRN-07): the student app signs in with the ID and PIN from the teacher's sheet, at the workspace named by its
// address's slug; the same checks and limits as the address's page.
const Input = PinSignInInput.pick({ loginId: true, pin: true }).extend({
  school: z.string().trim().toLowerCase().min(1).max(80),
});

export const POST = publicRoute(Input, async ({ school: slug, loginId, pin }) => {
  const school = await schoolOf(slug);
  if (!school) throw new AppError('NOT_FOUND', 'This address is not in use.');
  const user = await checkPin(school, loginId, pin);
  const viewer = await loadViewer(user.id, user.sessionVersion, { ws: school.id, learner: true });
  if (!viewer?.membership?.presets.includes('student')) throw new AppError('FORBIDDEN', 'Use the web LMS.');
  return Response.json(await startMobileSession(user, viewer));
});
