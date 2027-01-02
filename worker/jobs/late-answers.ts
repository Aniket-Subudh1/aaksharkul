import type { Types } from 'mongoose';
import { decideWaiting, marksLocked } from '@/lib/data/late-answers';
import { readOnce } from '@/lib/data/papers';
import { log } from '@/lib/log';
import { Assessment } from '@/lib/models/assessment';
import type { DecideLateJob } from '@/lib/schemas/jobs';

// `compute/decideLate` (M27, EXM-09): "Count all" and "Leave all out" for the hand-ins after the first few. Run again, it
// finds those already decided no longer waiting.
export async function decideLateJob({ assessmentId, actorId, counted, at }: DecideLateJob): Promise<void> {
  const read = readOnce(true);
  let after: Types.ObjectId | null = null;
  do {
    const test = await Assessment.findById(assessmentId, { offeringId: 1 }).lean();
    if (!test) return;
    if (await marksLocked(test.offeringId)) {
      log.warn('late answers left waiting: marks are locked', { assessmentId });
      return;
    }
    after = await decideWaiting(assessmentId, { counted, by: actorId, reason: '' }, new Date(at), after, read);
  } while (after);
}
