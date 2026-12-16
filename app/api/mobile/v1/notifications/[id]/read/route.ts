import { readNotification } from '@/lib/data/notifications';
import { AppError } from '@/lib/errors';
import { noContent, studentRoute } from '@/lib/mobile/route';
import { objectId } from '@/lib/schemas/common';

// M16e (MOB-07): as the web's openNotification, without its redirect: the student's
// own row only.
export const POST = studentRoute(async (_session, _request, { id }) => {
  const own = objectId.safeParse(id);
  if (!own.success || !(await readNotification(own.data, 'here'))) throw new AppError('NOT_FOUND', 'Not found.');
  return noContent();
});
