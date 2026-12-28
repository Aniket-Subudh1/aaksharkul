import 'server-only';
import type { z } from 'zod';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { openStop } from '@/lib/auth/tokens';
import { workspacesOf } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { Membership } from '@/lib/models/membership';
import { Workspace } from '@/lib/models/workspace';
import type { OwnRemindersInput } from '@/lib/schemas/workspace';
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

// The signed-in person's own setting, on Profile: every workspace they learn or take a test in, and whether it may
// e-mail them reminders. At a workspace's address that one alone (02 §8.5). None for whoever has no e-mail.
export async function listOwnReminders(): Promise<{ id: string; workspace: string; on: boolean }[]> {
  const viewer = await requireViewer('account');
  if (!viewer.email) return [];
  return (await workspacesOf(viewer.id))
    .filter((mine) => (mine.learns || !mine.listed) && isOpenTo(viewer, mine.id))
    .map((mine) => ({ id: mine.id, workspace: mine.name, on: mine.reminderEmails }));
}

const isOpenTo = (viewer: Viewer, workspaceId: string) => !viewer.learner || viewer.workspace?.id === workspaceId;

// Of the workspaces the form showed, those ticked are on and the others off. One joined since is left as it is.
export async function saveOwnReminders(viewer: Viewer, input: z.infer<typeof OwnRemindersInput>): Promise<void> {
  const shown = input['shown[]'].filter((id) => isOpenTo(viewer, id));
  await db();
  await Promise.all(
    shown.map((id) =>
      withWorkspace(id, () =>
        Membership.updateOne({ userId: viewer.id }, { $set: { reminderEmails: input['on[]'].includes(id) } }),
      ),
    ),
  );
}
