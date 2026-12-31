import { nextCode } from '@/lib/domain/outcomes';
import { log } from '@/lib/log';
import { Attainment } from '@/lib/models/attainment';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Setting } from '@/lib/models/setting';
import { OUTCOME_KINDS, OUTCOME_LIMITS, type Outcome } from '@/lib/schemas/outcomes';

// M24 (§13): what exists, moved to where this release keeps it. `sync-indexes.ts` calls this first, so every deploy does,
// while the release before still serves. What that release reads stays beside the new, so that it can come back.
export async function moveToM24(): Promise<void> {
  await dropOldNames();
  await moveOutcomes();
  await moveShares();
}

// The names of the release before the last: a class carries the rules it is marked by, and the two settings they came from
// are marking policies.
async function dropOldNames(): Promise<void> {
  await Offering.collection.updateMany(
    { evaluation: { $exists: true }, policy: { $exists: true } },
    { $unset: { evaluation: 1 } },
  );
  await Setting.collection.deleteMany({ key: { $in: ['evaluation', 'grading'] }, moved: true });
  const unruled = await Offering.collection.countDocuments({ policy: { $exists: false } });
  if (unruled > 0) log.warn('classes made by the release before the last have no marking policy', { classes: unruled });
}

// Each programme had one title for each of fifteen fixed codes; now it has outcomes of its own (UNI-03). It gets those it
// gave a title to or its courses link to, under the same codes, so that no link means something else. A programme that says
// nothing of its outcomes is one of the release before.
async function moveOutcomes(): Promise<void> {
  const programs = await Program.collection
    .find({ outcomes: { $exists: false } }, { projection: { outcomeTitles: 1 } })
    .toArray();
  for (const { _id, outcomeTitles } of programs) {
    const taught = await Promise.all(
      [CurriculumEntry, Offering].map(({ collection }) => collection.distinct('courseId', { programId: _id })),
    );
    const linked: string[] = await Course.collection.distinct('coMap.outcome', { _id: { $in: taught.flat() } });
    const outcomes = outcomesFrom(outcomeTitles ?? [], linked);
    await Program.collection.updateOne({ _id, outcomes: { $exists: false } }, { $set: { outcomes } });
  }
  log.info('outcomes moved', { programmes: programs.length });
}

// In order and without a gap, as codes are given now: one nobody named or links to has its code for a name.
function outcomesFrom(titles: readonly { code: string; title: string }[], linked: readonly string[]): Outcome[] {
  const titleOf = new Map(titles.map(({ code, title }) => [code, title]));
  return OUTCOME_KINDS.flatMap((kind) => {
    const outcomes: Outcome[] = [];
    const left = new Set([...titleOf.keys(), ...linked].filter((code) => code.startsWith(kind.toUpperCase())));
    for (let code = nextCode([], kind); code && left.size > 0; code = nextCode(outcomes, kind)) {
      left.delete(code);
      const title = titleOf.get(code) || code;
      // A title could be longer than a name is now.
      const words =
        title.length > OUTCOME_LIMITS.name ? { name: code, statement: title } : { name: title, statement: '' };
      outcomes.push({ code, kind, ...words });
    }
    return outcomes;
  });
}

// What the internal marks and the exam count in a course outcome were two shares that had to add up to 1. Now the first is
// given in per cent, and the exam is the rest.
async function moveShares(): Promise<void> {
  await Setting.collection.updateMany(
    { key: 'attainment', 'value.cieWeight': { $type: 'number' }, 'value.internalPct': { $exists: false } },
    [{ $set: { 'value.internalPct': { $round: [{ $multiply: [100, '$value.cieWeight'] }] } } }],
  );
  await Attainment.collection.updateMany(
    { 'config.cieWeight': { $type: 'number' }, 'config.internalPct': { $exists: false } },
    [{ $set: { 'config.internalPct': { $round: [{ $multiply: [100, '$config.cieWeight'] }] } } }],
  );
}
