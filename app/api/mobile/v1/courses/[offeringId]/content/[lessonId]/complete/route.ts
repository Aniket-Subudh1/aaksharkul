import { completeLesson } from '@/app/(app)/courses/[offeringId]/content/actions';
import { noContent, studentRoute, unwrap } from '@/lib/mobile/route';

// M16b (MOB-04): the web's own action (documents and links; videos complete from
// the beacon).
export const POST = studentRoute(async (_session, _request, { offeringId, lessonId }) => {
  unwrap(await completeLesson({ offeringId, lessonId }));
  return noContent();
});
