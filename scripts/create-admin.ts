import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { z } from 'zod';
import { passwordLink } from '@/lib/auth/tokens';
import { db } from '@/lib/db';
import { invitationEmail } from '@/lib/domain/email-templates';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue, redis } from '@/lib/queue';
import { Email } from '@/lib/schemas/auth';
import { withWorkspace } from '@/lib/tenancy';

const Args = z.object({ email: Email, name: z.string().trim().min(1).max(120), workspace: z.string().optional() });
const args = Args.safeParse(
  parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' }, workspace: { type: 'string' } } }).values,
);
if (!args.success) {
  console.error('Usage: npm run admin:create -- --email <email> --name "<full name>" [--workspace <address>]');
  process.exit(1);
}
const { email, name, workspace: slug } = args.data;

await db();
// M19: an admin of one workspace: the one named, or the only one there is.
const workspaces = await Workspace.find(slug ? { slug } : {}, { name: 1 })
  .limit(2)
  .lean();
if (workspaces.length !== 1) {
  console.error(slug ? `No workspace has the address "${slug}".` : 'Name the workspace: --workspace <address>.');
  await mongoose.disconnect();
  process.exit(1);
}
const workspaceId = String(workspaces[0]._id);
const existing = await User.findOne({ email }, { status: 1 }).lean();
if (existing && existing.status !== 'invited') {
  console.error(`${email} already exists with status "${existing.status}". Manage it from the admin pages.`);
  await mongoose.disconnect();
  process.exit(1);
}
const user = await User.findOneAndUpdate(
  { email },
  { $set: { name, status: 'invited' } },
  { upsert: true, returnDocument: 'after', projection: { sessionVersion: 1 } },
).lean();
if (!user) throw new Error('upsert returned no user');
await withWorkspace(workspaceId, async () => {
  const admin = await Role.findOne({ preset: 'admin' }, { _id: 1 }).lean();
  if (!admin) throw new Error('The workspace has no Admin role.');
  await Membership.updateOne(
    { userId: user._id },
    {
      $setOnInsert: { name, email, addedBy: user._id },
      $addToSet: { roleIds: admin._id },
      $set: { lastUsedAt: new Date() },
    },
    { upsert: true },
  );
});

const link = await passwordLink({ uid: String(user._id), sv: user.sessionVersion, purpose: 'invite' });
await mailQueue().add(
  'send',
  invitationEmail({ to: email, name, link, workspace: workspaces[0].name, inviter: null }),
  {
    jobId: `mail-invite-${user._id}-${Math.floor(Date.now() / 60_000)}`,
  },
);
console.log(`Invitation for ${email} queued (the worker sends it). The link is valid for 7 days:\n${link}`);

await mailQueue().close();
await redis().quit();
await mongoose.disconnect();
