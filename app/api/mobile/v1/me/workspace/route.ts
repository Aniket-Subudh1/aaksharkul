import { z } from 'zod';
import { loadViewer } from '@/lib/auth/session';
import { enterWorkspace } from '@/lib/data/workspaces';
import { AppError } from '@/lib/errors';
import { studentRouteWith } from '@/lib/mobile/route';
import { learningWorkspaces, revokeMobileToken, startMobileSession } from '@/lib/mobile/session';

// M19 (§8.6): the app moves to another workspace the student learns in. Its old token ends (and with it this phone's
// push registration, which the app sends again as after signing in); the answer is the one sign-in gives.
export const POST = studentRouteWith(z.object({ slug: z.string().max(80) }), async ({ viewer, token }, { slug }) => {
  const learns = (await learningWorkspaces(viewer.id)).some((w) => w.slug === slug);
  const entered = learns ? await enterWorkspace(viewer.id, slug) : null;
  const moved =
    entered && 'id' in entered ? await loadViewer(viewer.id, token.sv, { ws: entered.id, learner: true }) : null;
  if (!moved) throw new AppError('NOT_FOUND', 'You do not learn in that workspace.');
  await revokeMobileToken(token);
  return Response.json(await startMobileSession({ id: viewer.id, sessionVersion: token.sv }, moved));
});
