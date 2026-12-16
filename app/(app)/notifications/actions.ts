'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { action, refreshPage } from '@/lib/action';
import { readAllNotifications, readNotification } from '@/lib/data/notifications';
import { objectId } from '@/lib/schemas/common';

// markRead (M02 T6): opening a notification marks it read and goes to its page. Like `logout`, it is a plain form
// action, so it works before the page hydrates. One of another workspace is opened by ./open/route.ts.
export async function openNotification(input: FormData): Promise<void> {
  const id = objectId.safeParse(input.get('id'));
  redirect((id.success && (await readNotification(id.data))) || '/notifications');
}

export const markAllRead = action({ input: z.object({}), can: 'member' }, async () => {
  await readAllNotifications();
  refreshPage();
});
