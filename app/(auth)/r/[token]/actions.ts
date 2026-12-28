'use server';

import { refresh } from 'next/cache';
import { publicAction } from '@/lib/action';
import { setReminderEmails } from '@/lib/data/reminders';
import { AppError } from '@/lib/errors';
import { clientIp, limit } from '@/lib/rate-limit';
import { ReminderEmailsInput } from '@/lib/schemas/workspace';

// M23 (INS-06): the buttons of the page behind a reminder e-mail's stop link.
export const changeReminderEmails = publicAction(ReminderEmailsInput, async ({ token, on }) => {
  await limit('reminders-ip', await clientIp(), 30, 15 * 60_000);
  if (!(await setReminderEmails(token, on))) {
    throw new AppError('NOT_FOUND', 'This link no longer works. Change reminder e-mails from your profile.');
  }
  refresh();
});
