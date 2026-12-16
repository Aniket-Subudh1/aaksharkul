import { z } from 'zod';
import { loadViewer } from '@/lib/auth/session';
import { checkPassword } from '@/lib/auth/sign-in';
import { AppError } from '@/lib/errors';
import { publicRoute } from '@/lib/mobile/route';
import { learningWorkspaces, startMobileSession } from '@/lib/mobile/session';
import { Email } from '@/lib/schemas/auth';

// M16 (MOB-01): the student app signs in here. Same check, same limits and same
// failure message as the sign-in page; M19: only someone who is a Student somewhere, in the workspace they used last of
// those; the rest keep using the web.
const Input = z.object({ email: Email, password: z.string().min(1, 'Enter your password.').max(128) });

export const POST = publicRoute(Input, async ({ email, password }) => {
  const user = await checkPassword(email, password);
  const [workspace] = await learningWorkspaces(user.id);
  const viewer = workspace && (await loadViewer(user.id, user.sessionVersion, { ws: workspace.id, learner: true }));
  if (!viewer) throw new AppError('FORBIDDEN', 'Use the web LMS.');
  return Response.json(await startMobileSession(user, viewer));
});
