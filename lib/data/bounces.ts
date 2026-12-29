import 'server-only';
import { notify } from '@/lib/data/notify';
import { db } from '@/lib/db';
import { invitationsWait } from '@/lib/domain/membership';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { Membership } from '@/lib/models/membership';
import { nearRedis } from '@/lib/queue';
import { acrossWorkspaces, withWorkspace, workspaceInScope } from '@/lib/tenancy';

// M26 (LCH-09): the mail that comes back. The mail service itself sends nothing more to an address that bounced; here it
// is shown to whoever added the person, and a list with many wrong addresses is held before the service stops us all.
// The worker uses this too, so it imports nothing from next/* or the session.

const DAY_MS = 86_400_000;
const invitesKey = (workspaceId: string) => `invites:${workspaceId}:${istDayKey(new Date())}`;

async function todaysInvitations(workspaceId: string): Promise<{ sent: number; bounced: number }> {
  const [sent, bounced] = await nearRedis().hmget(invitesKey(workspaceId), 'sent', 'bounced');
  return { sent: Number(sent ?? 0), bounced: Number(bounced ?? 0) };
}

async function countInvitation(workspaceId: string, what: 'sent' | 'bounced') {
  const key = invitesKey(workspaceId);
  await nearRedis()
    .multi()
    .hincrby(key, what, 1)
    .expire(key, (2 * DAY_MS) / 1000)
    .exec();
}
export const invitationSent = async () => countInvitation(await workspaceInScope(), 'sent');

// When this workspace's invitations go on, where too many of today's came back; null when they may be sent now.
export async function invitationsWaitUntil(): Promise<Date | null> {
  if (!invitationsWait(await todaysInvitations(await workspaceInScope()))) return null;
  return new Date(istDateToDate(istDayKey(new Date())).getTime() + DAY_MS);
}

// Addresses the mail service could not deliver to. Each person is marked wherever they are; an address that came back
// from an invitation of the last two days also counts against that workspace's list, and whoever added the person is
// told once a day that the rest waits.
export async function noteBounced(emails: readonly string[], now: Date): Promise<void> {
  await db();
  const people = await acrossWorkspaces(() =>
    Membership.find({ email: { $in: emails }, bouncedAt: null }, { workspaceId: 1, addedBy: 1, createdAt: 1 }).lean(),
  );
  for (const person of people) {
    const workspaceId = String(person.workspaceId);
    await withWorkspace(workspaceId, async () => {
      await Membership.updateOne({ _id: person._id }, { $set: { bouncedAt: now } });
      if (now.getTime() - person.createdAt.getTime() > 2 * DAY_MS) return;
      await countInvitation(workspaceId, 'bounced');
      const today = await todaysInvitations(workspaceId);
      if (!invitationsWait(today)) return;
      const told = await nearRedis().set(`${invitesKey(workspaceId)}:told`, '1', 'EX', (2 * DAY_MS) / 1000, 'NX');
      if (told === null) return;
      await notify([String(person.addedBy)], {
        kind: 'students.added',
        title: `Invitations wait until tomorrow: ${today.bounced} of ${today.sent} e-mails came back. Put those addresses right or remove them.`,
        href: '/people?bounced=1',
      });
    });
  }
}

// Someone who called an e-mail of ours spam gets no more reminders, from any workspace. Codes and results still come.
export async function noteComplained(emails: readonly string[]): Promise<void> {
  await db();
  await acrossWorkspaces(() => Membership.updateMany({ email: { $in: emails } }, { $set: { reminderEmails: false } }));
}
