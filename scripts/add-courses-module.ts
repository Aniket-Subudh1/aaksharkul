import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { db } from '@/lib/db';
import { Workspace } from '@/lib/models/workspace';

// M20 (SMP-01, D27), once, with the owner's word, before the code of M20 serves a request: every workspace made before
// M20 gets the `courses` module, which M20 split from `core` (without it the workspace loses its courses), and loses
// `live`, now a paid extra the superadmin turns on per workspace. Live classes, meetings and their records stay.
// Only workspaces without `courses` are touched, so a second run, or one after the superadmin turns live classes back
// on somewhere, changes nothing. `--dry-run` counts and changes nothing. Deleted in the next milestone.
const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } });
const before = { modules: { $ne: 'courses' as const } };
const beforeWithLive = { $and: [before, { modules: 'live' as const }] };

await db();
const waiting = await Workspace.countDocuments(before);
const withLive = await Workspace.countDocuments(beforeWithLive);
if (values['dry-run']) {
  console.log(`${waiting} workspaces would get courses; ${withLive} of them would lose live classes.`);
} else {
  // Two updates: one may not both add to and take from the same list. A run stopped between them is finished by the next.
  const pulled = await Workspace.updateMany(beforeWithLive, { $pull: { modules: 'live' } });
  const added = await Workspace.updateMany(before, { $addToSet: { modules: 'courses' } });
  console.log(`${added.modifiedCount} workspaces got courses; ${pulled.modifiedCount} lost live classes.`);
}
await mongoose.disconnect();
