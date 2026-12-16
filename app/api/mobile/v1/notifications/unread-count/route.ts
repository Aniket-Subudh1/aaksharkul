import { unreadCount } from '@/lib/data/notifications';
import { studentRoute } from '@/lib/mobile/route';

// M16e (MOB-07).
export const GET = studentRoute(async () => Response.json({ count: await unreadCount('here') }));
