import { getMyMarks } from '@/lib/data/marks';
import { studentRoute } from '@/lib/mobile/route';
import { marksOf } from '@/lib/mobile/shapes';

// M16e (MOB-07): the student's own internal marks, the web's Marks tab.
export const GET = studentRoute(async (_session, _request, { offeringId = '' }) =>
  Response.json(marksOf(await getMyMarks(offeringId))),
);
