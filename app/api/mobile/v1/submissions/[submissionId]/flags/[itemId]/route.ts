import { z } from 'zod';
import { flagItem } from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { noContent, studentRouteWith, unwrap } from '@/lib/mobile/route';

// M16d (MOB-06): the web's "Flag for review".
export const PUT = studentRouteWith(z.object({ flagged: z.boolean() }), async (_session, { flagged }, params) => {
  unwrap(await flagItem({ submissionId: params.submissionId ?? '', itemId: params.itemId ?? '', flagged }));
  return noContent();
});
