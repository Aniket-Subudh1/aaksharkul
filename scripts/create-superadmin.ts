import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { z } from 'zod';
import { passwordLink } from '@/lib/auth/tokens';
import { db } from '@/lib/db';
import { User } from '@/lib/models/user';
import { Email } from '@/lib/schemas/auth';

// M19 T9 (WSP-09): gives an account the platform's superadmin role, or takes it away. There is no other way: no screen
// sets it.
const Args = z.object({
  email: Email,
  name: z.string().trim().min(1).max(120).optional(),
  remove: z.boolean().default(false),
});
const { values } = parseArgs({
  options: { email: { type: 'string' }, name: { type: 'string' }, remove: { type: 'boolean' } },
});
const args = Args.safeParse(values);
if (!args.success) {
  console.error('Usage: npm run superadmin:create -- --email <email> [--name "<full name>"] [--remove]');
  process.exit(1);
}
const { email, name, remove } = args.data;

await db();
const known = await User.findOne({ email }, { status: 1, passwordHash: 1 }).lean();
if (remove) {
  // Their open sign-ins end too.
  const taken = await User.updateOne(
    { email },
    { $pull: { platformRoles: 'superadmin' }, $inc: { sessionVersion: 1 } },
  );
  console.log(taken.matchedCount > 0 ? `${email} is no superadmin any more.` : `Nobody has the e-mail ${email}.`);
} else if (!known && !name) {
  console.error(`${email} has no account yet: add --name "<full name>".`);
  process.exitCode = 1;
} else {
  const user = await User.findOneAndUpdate(
    { email },
    { $addToSet: { platformRoles: 'superadmin' }, $setOnInsert: { name, status: 'invited' } },
    { upsert: true, returnDocument: 'after', projection: { sessionVersion: 1 } },
  ).lean();
  if (!user) throw new Error('upsert returned no account');
  console.log(`${email} is a superadmin.`);
  if (!known?.passwordHash) {
    const link = await passwordLink({ uid: String(user._id), sv: user.sessionVersion, purpose: 'invite' });
    console.log(`They choose a password here, within 7 days:\n${link}`);
  }
}
await mongoose.disconnect();
