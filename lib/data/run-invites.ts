import 'server-only';
import { requireKeeper } from '@/lib/auth/access';
import { requireViewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { inviteState, type InviteState } from '@/lib/domain/runs';
import { RunInvite } from '@/lib/models/run-invite';

export type InviteProgress = {
  state: InviteState;
  at: Date;
  // How many people it names, and how many of them were looked at so far: added, in the run already, or neither.
  rows: number;
  handled: number;
  added: number;
  already: number;
  failed: number;
  // The first of the rows that could not be added; `failed` counts them all.
  failures: { row: number; person: string; reason: string }[];
};

// M23 (INS-03; J3 step 5): the list of students added to a run last, for whoever fills it.
export async function getLatestInvite(offeringId: string): Promise<InviteProgress | null> {
  await requireKeeper(await requireViewer('member'), offeringId);
  await db();
  const invite = await RunInvite.findOne({ offeringId }).sort({ _id: -1 }).lean();
  if (!invite) return null;
  const { rows, added, already, failed, failures } = invite;
  return {
    state: inviteState(invite, new Date()),
    at: invite.createdAt,
    rows,
    handled: added + already + failed,
    added,
    already,
    failed,
    failures: failures.map(({ row, person, reason }) => ({ row, person, reason })),
  };
}
