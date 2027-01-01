import { parseArgs } from 'node:util';
import mongoose, { type Types } from 'mongoose';
import { hasBegun } from '@/lib/data/sittings';
import { randomId } from '@/lib/data/questions';
import { db } from '@/lib/db';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { BankItem } from '@/lib/models/bank-item';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, queuePack, redis } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';

// M27 (M20c Q9), once, with the owner's word. Until 24 December 2026 the steps of an ordering question and the sides of a
// matching one had ids that count up in the order they were written, so the answer could be read from a page's code. Each
// gets ids that say nothing, where nobody has answered it: a test somebody has begun and a bank question a test has used
// stay as they are. Without `--write` it says what it would do and changes nothing. Deleted in the next milestone.
//   npx tsx --env-file=<settings> --conditions=react-server scripts/new-question-ids.ts [--write]
const { values } = parseArgs({ options: { write: { type: 'boolean', default: false } } });

type Item = AssessmentDoc['items'][number];
type Question = Pick<Item, 'type' | 'options' | 'answer' | 'pairs' | 'second'>;
const KINDS = { $in: ['ordering' as const, 'matching' as const] };

const idsOf = ({ type, options, pairs }: Question): Types.ObjectId[] =>
  type === 'ordering'
    ? (options ?? []).map((option) => option._id)
    : type === 'matching'
      ? (pairs ?? []).flatMap((pair) => [pair._id, pair.rightId])
      : [];

// Ids one program counted have the same five bytes in their middle; ids drawn at random never do.
const countsUp = (item: Question) => new Set(idsOf(item).map((id) => id.toHexString().slice(8, 18))).size === 1;

function renewed<T extends Question>(item: T): T {
  const fresh = new Map(idsOf(item).map((id) => [String(id), randomId()]));
  const to = (id: Types.ObjectId) => fresh.get(String(id)) ?? id;
  const { options, answer, pairs, second } = item;
  return {
    ...item,
    ...(options && { options: options.map((option) => ({ ...option, _id: to(option._id) })) }),
    ...(answer?.optionIds && { answer: { ...answer, optionIds: answer.optionIds.map(to) } }),
    ...(pairs && { pairs: pairs.map((pair) => ({ ...pair, _id: to(pair._id), rightId: to(pair.rightId) })) }),
    ...(second && {
      second: {
        ...second,
        ...(second.options && { options: second.options.map((o) => ({ ...o, optionId: to(o.optionId) })) }),
        ...(second.pairs && { pairs: second.pairs.map((p) => ({ ...p, pairId: to(p.pairId) })) }),
      },
    }),
  };
}

const list = new Intl.ListFormat('en-GB');

async function tests(workspace: string): Promise<void> {
  for await (const test of Assessment.find({ 'items.type': KINDS }).lean().cursor()) {
    const old = test.items.flatMap((item, i) => (countsUp(item) ? [String(i + 1)] : []));
    if (old.length === 0) continue;
    const which = `${workspace} · ${test.title}: question${old.length === 1 ? '' : 's'} ${list.format(old)}`;
    if (await hasBegun(test)) {
      console.log(`${which} ${old.length === 1 ? 'stays' : 'stay'}, as somebody has taken the test`);
      continue;
    }
    console.log(`${which} ${old.length === 1 ? 'gets' : 'get'} new ids`);
    if (!values.write) continue;
    const items = test.items.map((item) => (countsUp(item) ? renewed(item) : item));
    const written = await Assessment.updateOne({ _id: test._id, updatedAt: test.updatedAt }, { $set: { items } });
    if (written.matchedCount === 0) console.log('  … not done: it was changed just now. Run this again.');
    else await queuePack(String(test._id), test.status);
  }
}

async function banks(workspace: string): Promise<void> {
  let [done, left] = [0, 0];
  for await (const item of BankItem.find({ type: KINDS }).lean().cursor()) {
    if (!countsUp(item)) continue;
    if (item.usedCount > 0) {
      left++;
      continue;
    }
    done++;
    if (!values.write) continue;
    const { options, answer, pairs, second } = renewed(item);
    await BankItem.updateOne(
      { _id: item._id, updatedAt: item.updatedAt, usedCount: 0 },
      { $set: { options, answer, pairs, second } },
    );
  }
  if (done + left > 0) {
    console.log(`${workspace} · question banks: ${done} to get new ids, ${left} to stay, as tests have used them`);
  }
}

await db();
for (const { _id, name } of await Workspace.find({}, { name: 1 }).sort({ _id: 1 }).lean()) {
  await withWorkspace(String(_id), async () => {
    await tests(name);
    await banks(name);
  });
}
console.log(values.write ? 'Done.' : 'Nothing was changed. With --write it is done.');
await computeQueue().close();
await redis().quit();
await mongoose.disconnect();
