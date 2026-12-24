import { sittingTicket } from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { AppError } from '@/lib/errors';
import { studentRoute, unwrap } from '@/lib/mobile/route';

// M20c (EXM-02): what the app needs to take a test at the edge (`Kit`, lib/schemas/sitting.ts), where the lobby has a
// `sitting`.
export const POST = studentRoute(async (_session, _request, { assessmentId = '' }) => {
  const kit = unwrap(await sittingTicket({ assessmentId }));
  if (!kit) throw new AppError('CONFLICT', 'Open the test again.');
  return Response.json(kit);
});
