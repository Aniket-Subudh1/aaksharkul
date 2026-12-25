import { Types } from 'mongoose';
import { takersAmong } from '@/lib/data/members';
import { tellRoom } from '@/lib/integrations/edge';
import { Assessment } from '@/lib/models/assessment';
import { Membership } from '@/lib/models/membership';
import type { TakenOutJob } from '@/lib/schemas/jobs';

// `compute/takenOut` (M20c, EXM-06): someone taken out of a test may hold a ticket that starts it (J4), so the room of
// each test whose sheets are not all in is told whom it was taken from. Worked out from what stands now: someone put
// back meanwhile is not named, and one put back later gets a ticket given after `at`, which the room takes. Told twice,
// a room keeps the same.

async function* everyone(): AsyncGenerator<Types.ObjectId[]> {
  let after: Types.ObjectId | null = null;
  for (;;) {
    const page: { _id: Types.ObjectId; userId: Types.ObjectId }[] = await Membership.find(
      after ? { _id: { $gt: after } } : {},
      { userId: 1 },
    )
      .sort({ _id: 1 })
      .limit(500)
      .lean();
    if (page.length === 0) return;
    after = page[page.length - 1]._id;
    yield page.map((member) => member.userId);
  }
}

export async function takenOut({ at, assessmentId, userIds }: TakenOutJob): Promise<void> {
  const tests = await Assessment.find(
    {
      ...(assessmentId && { _id: assessmentId }),
      status: 'published',
      'pack.sha256': { $gt: '' },
      'pack.settledAt': null,
    },
    { offeringId: 1, givenTo: 1, chances: 1 },
  ).lean();
  for (const test of tests) {
    for await (const ids of userIds ? [userIds.map((id) => new Types.ObjectId(id))] : everyone()) {
      const can = await takersAmong(test, ids);
      const studentIds = ids.map(String).filter((id) => !can.has(id));
      if (studentIds.length > 0) await tellRoom(String(test._id), { t: 'people', at, studentIds });
    }
  }
}
