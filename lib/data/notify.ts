import 'server-only';
import { db } from '@/lib/db';
import { Notification, type NotificationKind } from '@/lib/models/notification';
import { mailQueue } from '@/lib/queue';

const DAY_MS = 86_400_000;
const KEEP_DAYS = 90;
// M23: a reminder is of no use once its class or test is over, and a big batch gets two a day.
const KEEP_REMINDER_DAYS = 7;
const REMINDERS: ReadonlySet<NotificationKind> = new Set(['live.soon', 'test.open']);
// What the record and a phone take.
const TITLE_MAX = 160;
const MINUTE = 60_000;
const INVITE_CHUNK = 500;

// COM-03: one row per recipient, written in chunks. Actions and the worker's assessment sweep both call it, so this
// file imports nothing from next/* or the session. MOB-08: each chunk also goes to its recipients' phones (`mail/push`).
// A title that names something long is cut here, so no sender has to.
export async function notify(
  userIds: readonly string[],
  { title, ...rest }: { kind: NotificationKind; title: string; href: string; lessonId?: string },
) {
  const notice = { ...rest, title: title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1)}…` : title };
  const unique = [...new Set(userIds)];
  await db();
  const days = REMINDERS.has(notice.kind) ? KEEP_REMINDER_DAYS : KEEP_DAYS;
  const expiresAt = new Date(Date.now() + days * DAY_MS);
  for (let start = 0; start < unique.length; start += 1_000) {
    await Notification.insertMany(
      unique.slice(start, start + 1_000).map((userId) => ({ userId, ...notice, expiresAt })),
      { ordered: false },
    );
  }
  const pushes = [];
  for (let start = 0; start < unique.length; start += 500) {
    pushes.push({ name: 'push' as const, data: { userIds: unique.slice(start, start + 500), notice } });
  }
  await mailQueue().addBulk(pushes);
}

// The e-mails to people added to a workspace go out through the worker, 500 a job, naming who added them: an invitation to someone new, "you
// were added" to someone who has an account.
export async function enqueueInvitations(userIds: string[], invitedBy: string): Promise<void> {
  const bucket = Math.floor(Date.now() / MINUTE);
  for (let i = 0; i < userIds.length; i += INVITE_CHUNK) {
    const chunk = userIds.slice(i, i + INVITE_CHUNK);
    await mailQueue().add(
      'fanout',
      { kind: 'invitation', userIds: chunk, invitedBy },
      { jobId: `invitation-${chunk[0]}-${bucket}` },
    );
  }
}
