import { z } from 'zod';
import { startAttempt } from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { getAssessmentPage } from '@/lib/data/assessments';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { studentRouteWith, unwrap } from '@/lib/mobile/route';
import { inBrowser } from '@/lib/mobile/shapes';
import { Submission } from '@/lib/models/submission';

// M16d (MOB-06): the web's startAttempt (window, attempts, paper, extra time), which
// tells a browser where the runner is; the app gets the running attempt's id.
export const POST = studentRouteWith(
  z.object({ agree: z.literal(true) }),
  async ({ viewer }, _input, { assessmentId = '' }) => {
    const page = await getAssessmentPage(assessmentId);
    if (page.view === 'student' && page.sitting) throw new AppError('CONFLICT', inBrowser(viewer, page.path));
    unwrap(await startAttempt({ assessmentId, agree: 'true' }));
    await db();
    const running = await Submission.findOne(
      { assessmentId, studentId: viewer.id, status: 'in_progress' },
      { _id: 1 },
    ).lean();
    if (!running) throw new AppError('CLOSED', 'The attempt could not start. Open the assessment again.');
    return Response.json({ submissionId: String(running._id) });
  },
);
