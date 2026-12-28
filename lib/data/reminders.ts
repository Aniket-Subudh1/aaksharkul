import 'server-only';
import { openStop } from '@/lib/auth/tokens';
import { db } from '@/lib/db';
import { Membership } from '@/lib/models/membership';
import { Workspace } from '@/lib/models/workspace';
import { withWorkspace } from '@/lib/tenancy';

// M23 (INS-06): the stop link of a reminder e-mail, opened by someone who need not be signed in. What it names is sealed:
// one membership's reminder e-mails, and nothing else of the person's.

// The workspace a link's reminders come from, and whether they are on. Null for a link that is not ours, or a
// membership that is gone.
export async function getReminderEmails(token: string): Promise<{ workspace: string; on: boolean } | null> {
  const stop = await openStop(token);
  if (!stop) return null;
  await db();
  const [workspace, member] = await withWorkspace(stop.workspaceId, () =>
    Promise.all([
      Workspace.findById(stop.workspaceId, { name: 1 }).lean(),
      Membership.findById(stop.membershipId, { reminderEmails: 1 }).lean(),
    ]),
  );
  return workspace && member ? { workspace: workspace.name, on: member.reminderEmails !== false } : null;
}

// Turns them on or off; false when the link names nobody.
export async function setReminderEmails(token: string, on: boolean): Promise<boolean> {
  const stop = await openStop(token);
  if (!stop) return false;
  await db();
  const written = await withWorkspace(stop.workspaceId, () =>
    Membership.updateOne({ _id: stop.membershipId }, { $set: { reminderEmails: on } }),
  );
  return written.matchedCount === 1;
}
