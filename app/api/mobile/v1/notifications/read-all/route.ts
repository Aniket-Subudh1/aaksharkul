import { readAllNotifications } from '@/lib/data/notifications';
import { noContent, studentRoute } from '@/lib/mobile/route';

// M16e (MOB-07): the web's "Mark all read", for the notifications the app lists.
export const POST = studentRoute(async () => {
  await readAllNotifications('here');
  return noContent();
});
