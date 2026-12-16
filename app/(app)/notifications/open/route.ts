import { readNotification } from '@/lib/data/notifications';
import { env } from '@/lib/env';
import { objectId } from '@/lib/schemas/common';

// M19 (§7.6): a notification of another workspace. The page posts here with a plain form, so the answer is a page load:
// entering a workspace must not reuse anything the browser read in the one before (§7.2).
export async function POST(request: Request): Promise<Response> {
  const id = objectId.safeParse((await request.formData()).get('id'));
  const path = id.success ? await readNotification(id.data) : null;
  return Response.redirect(new URL(path ?? '/notifications', env().APP_URL), 303);
}
