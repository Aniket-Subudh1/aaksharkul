import { z } from 'zod';
import { openLink } from '@/app/(auth)/t/[token]/actions';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { redirectOf, studentRouteWith } from '@/lib/mobile/route';
import { TestLink } from '@/lib/models/test-link';

// M16e (MOB-07): the web's openLink (audience, access code, email domains), which
// sends a browser to the test; the app gets its id.
export const POST = studentRouteWith(
  z.object({ accessCode: z.string().max(40).optional() }).default({}),
  async (_session, { accessCode }, { token = '' }) => {
    await db();
    // M19: read in the token's workspace, before anything is granted: the app could not open a test of another one.
    const link = await TestLink.findOne({ token }, { assessmentId: 1 }).lean();
    if (!link) throw new AppError('NOT_FOUND', 'This link does not exist.');
    await redirectOf(() => openLink({ token, accessCode }));
    return Response.json({ assessmentId: String(link.assessmentId) });
  },
);
