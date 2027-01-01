import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { pastFiles } from '@/lib/data/past-files';
import { db } from '@/lib/db';
import { formatBytes, formatDate } from '@/lib/format';
import { Workspace } from '@/lib/models/workspace';
import { withWorkspace } from '@/lib/tenancy';

// M27 (HON-06): what the nightly clean-up would delete tonight, or on another day, by workspace and test. It reads and
// changes nothing. The owner sees this list before the first clean-up, and again before a time in `KEPT_DAYS` changes.
//   npx tsx --env-file=<settings> --conditions=react-server scripts/past-files.ts [--on 2027-06-30]
const { values } = parseArgs({ options: { on: { type: 'string' } } });
const day = values.on ? new Date(`${values.on}T03:30:00+05:30`) : new Date();
if (Number.isNaN(day.getTime())) throw new Error('Write the day as 2027-06-30.');

const KIND = { paper: 'locked papers', answers: 'answer files and sheets', pictures: 'camera pictures' };

await db();
let [all, bytes] = [0, 0];
for (const { _id, name } of await Workspace.find({ status: 'active' }, { name: 1 }).sort({ _id: 1 }).lean()) {
  await withWorkspace(String(_id), async () => {
    for await (const { what, title, files } of pastFiles(day)) {
      if (files.length === 0) continue;
      const size = files.reduce((sum, file) => sum + file.size, 0);
      console.log(`${name} · ${title}: ${KIND[what]}, ${files.length} (${formatBytes(size)})`);
      all += files.length;
      bytes += size;
    }
  });
}
console.log(`${formatDate(day)}: ${all} files past their time, ${formatBytes(bytes)}. Nothing was deleted.`);
await mongoose.disconnect();
