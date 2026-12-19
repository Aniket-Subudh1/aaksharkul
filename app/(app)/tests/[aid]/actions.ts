'use server';

import { refresh } from 'next/cache';
import mongoose from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import type { StoredCorrection } from '@/lib/data/attempts';
import { correctable, storedCorrection } from '@/lib/data/corrections';
import { recountMarks } from '@/lib/data/questions';
import { maxWithout } from '@/lib/domain/corrections';
import { AppError } from '@/lib/errors';
import { Assessment } from '@/lib/models/assessment';
import { queueRemark } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import { ASSESSMENT_LIMITS, CorrectItem, ItemRef } from '@/lib/schemas/assessment';

const DAY = 86_400_000;

// What the activity log keeps of a correction: what was done and, for another answer, the key by its ids and numbers
// and how many blanks it names. Never a question's or an answer's words.
const logged = (correction: StoredCorrection) => ({
  kind: correction.kind,
  ...(correction.kind === 'answer'
    ? {
        answer: correction.answer ?? null,
        accept: correction.accept ?? null,
        pairs: correction.pairs ?? null,
        blanks: correction.blanks?.length ?? 0,
      }
    : {}),
});

// M20b (TST-04): a question put right after the test was taken: another answer, the marks to everyone, or the
// question left out. A test's own or a course's, the latter by its teachers and only while marks are not locked
// (`correctable`). The question a student was shown never changes: the correction stands beside it, and the worker
// marks every hand-in again by it (`remark`). One correction a question: a second replaces the first. The test's
// maximum follows in the same transaction, with the line in the activity log.
export const correctItem = action({ input: CorrectItem, can: 'member' }, async (input, viewer) => {
  const { test, item, drawn, offeringId } = await correctable(viewer, input);
  const correction = storedCorrection(input, item, drawn);
  const others = (test.corrections ?? []).filter((c) => !c.itemId.equals(correction.itemId));
  const before = (test.corrections ?? []).find((c) => c.itemId.equals(correction.itemId));
  if (!before && others.length >= ASSESSMENT_LIMITS.corrections) {
    throw new AppError('CONFLICT', `A test keeps at most ${ASSESSMENT_LIMITS.corrections} corrections.`);
  }
  if (correction.kind === 'leave_out' && !test.sections.some((section) => section.draw)) {
    const leftOut = new Set([...others, correction].filter((c) => c.kind === 'leave_out').map((c) => String(c.itemId)));
    const counted = maxWithout(
      test.items.map((i) => ({ id: String(i._id), maxMarks: i.maxMarks })),
      leftOut,
    );
    if (counted === 0) throw new AppError('VALIDATION', 'A test needs one question that counts.');
  }
  await limit('test-correct', input.assessmentId, 20, DAY);
  const now = new Date();
  await mongoose.connection.transaction(async (session) => {
    await Assessment.updateOne(
      { _id: test._id },
      { $pull: { corrections: { itemId: correction.itemId } } },
      { session },
    );
    await Assessment.updateOne(
      { _id: test._id },
      { $push: { corrections: { ...correction, reason: input.reason, by: viewer.id, at: now } } },
      { session },
    );
    await recountMarks(String(test._id), session);
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'assessment.corrected',
        entity: 'assessment',
        entityId: String(test._id),
        offeringId: offeringId ?? undefined,
        before: { question: input.itemId, ...(before ? logged(before) : { kind: null }) },
        after: { question: input.itemId, ...logged(correction), reason: input.reason },
      },
      session,
    );
  });
  await queueRemark({ assessmentId: input.assessmentId, actorId: viewer.id, itemId: input.itemId, undone: false });
  refresh();
});

// M20b (TST-04): a correction taken back: the question is marked as it was before, for everyone, by the same job.
export const takeBackCorrection = action({ input: ItemRef, can: 'member' }, async (input, viewer) => {
  const { test, offeringId } = await correctable(viewer, input);
  const before = (test.corrections ?? []).find((c) => String(c.itemId) === input.itemId);
  if (!before) throw new AppError('NOT_FOUND', 'That correction was already taken back. Reload the page.');
  await limit('test-correct', input.assessmentId, 20, DAY);
  await mongoose.connection.transaction(async (session) => {
    await Assessment.updateOne({ _id: test._id }, { $pull: { corrections: { itemId: before.itemId } } }, { session });
    await recountMarks(String(test._id), session);
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'assessment.correction_taken_back',
        entity: 'assessment',
        entityId: String(test._id),
        offeringId: offeringId ?? undefined,
        before: { question: input.itemId, ...logged(before), reason: before.reason },
        after: { question: input.itemId, kind: null },
      },
      session,
    );
  });
  await queueRemark({ assessmentId: input.assessmentId, actorId: viewer.id, itemId: input.itemId, undone: true });
  refresh();
});
