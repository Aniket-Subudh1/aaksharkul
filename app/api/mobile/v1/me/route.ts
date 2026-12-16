import { studentRoute } from '@/lib/mobile/route';
import { getMe } from '@/lib/mobile/session';

// M16 (MOB-01).
export const GET = studentRoute(async ({ viewer }) => Response.json(await getMe(viewer.id)));
