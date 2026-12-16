import { z } from 'zod';
import { loadViewer } from '@/lib/auth/session';
import { checkPassword } from '@/lib/auth/sign-in';
import { AppError } from '@/lib/errors';
import { publicRoute } from '@/lib/mobile/route';
import { startMobileSession } from '@/lib/mobile/session';
import { Email } from '@/lib/schemas/auth';

// M16 (MOB-01): the student app signs in here. Same check, same limits and same
// failure message as the sign-in page; M19: only a Student of their workspace, the rest keep using the web.
const Input = z.object({ email: Email, password: z.string().min(1, 'Enter your password.').max(128) });

export const POST = publicRoute(Input, async ({ email, password }) => {
  const user = await checkPassword(email, password);
  const viewer = await loadViewer(user.id, user.sessionVersion);
  if (!viewer?.membership?.presets.includes('student')) throw new AppError('FORBIDDEN', 'Use the web LMS.');
  return Response.json(await startMobileSession(user, viewer));
});
