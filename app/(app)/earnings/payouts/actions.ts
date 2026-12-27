'use server';

import { refresh } from 'next/cache';
import { action } from '@/lib/action';
import { checkPassword } from '@/lib/auth/sign-in';
import { savePayoutAccount } from '@/lib/data/payouts';
import { db } from '@/lib/db';
import { bankChangedEmail } from '@/lib/domain/email-templates';
import { grantsOf } from '@/lib/domain/permissions';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import { ChangePayoutAccount } from '@/lib/schemas/store';

// M21 (STO-14; J7 step 5): the bank account a workspace's payouts go to. Changing it asks for the person's password
// again, tells the owner and everyone else who may change it, and holds payouts to the new account for some days:
// a sign-in that was stolen cannot quietly send the next payout elsewhere.

const DAY = 24 * 60 * 60_000;

export const changePayoutAccount = action(
  { input: ChangePayoutAccount, can: 'store.payouts', module: 'store' },
  async ({ holder, number, ifsc, pan, password }, viewer) => {
    const workspace = viewer.workspace;
    if (!workspace || !viewer.email) throw new AppError('FORBIDDEN', 'You do not have access to this action.');
    await limit('bank-change', workspace.id, 3, DAY);
    try {
      await checkPassword(viewer.email, password);
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'UNAUTHENTICATED') throw error;
      const message = 'Your password is not right.';
      throw new AppError('UNAUTHENTICATED', message, { password: [message] });
    }
    const now = new Date();
    const { holdUntil } = await savePayoutAccount({ holder, number, ifsc, pan }, viewer.id, now);

    await db();
    const [roles, place] = await Promise.all([
      Role.find({}, { preset: 1, permissions: 1 }).limit(40).lean(),
      Workspace.findById(workspace.id, { name: 1, ownerId: 1 }).lean(),
    ]);
    const may = roles.filter((role) => grantsOf([role]).has('store.payouts')).map((role) => role._id);
    const holders = await Membership.find({ roleIds: { $in: may }, status: 'active' }, { userId: 1 })
      .limit(20)
      .lean();
    // Who is told: whoever changed it, the owner, and everyone else who may change it.
    const told = [...(place ? [place.ownerId] : []), ...holders.map((member) => member.userId)].map(String);
    told.push(viewer.id);
    const people = await User.find({ _id: { $in: told }, status: 'active' }, { name: 1, email: 1 }).lean();
    const link = new URL(`/earnings/payouts?w=${workspace.slug}`, env().APP_URL).href;
    await mailQueue().addBulk(
      people.flatMap((person) =>
        person.email
          ? [
              {
                name: 'send' as const,
                data: bankChangedEmail({
                  to: person.email,
                  name: person.name,
                  school: place?.name ?? '',
                  by: viewer.name,
                  last4: number.slice(-4),
                  ifsc,
                  from: formatDateTime(holdUntil),
                  link,
                }),
                opts: { jobId: `mail-bank-${workspace.id}-${now.getTime()}-${String(person._id)}` },
              },
            ]
          : [],
      ),
    );
    refresh();
    return { holdUntil };
  },
);
