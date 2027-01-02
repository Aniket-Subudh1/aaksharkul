'use server';

import { refresh } from 'next/cache';
import mongoose from 'mongoose';
import { action } from '@/lib/action';
import { requireManage } from '@/lib/auth/access';
import { writeAudit } from '@/lib/audit';
import type { StoredCorrection } from '@/lib/data/attempts';
import { correctable, correctionEffect, storedCorrection } from '@/lib/data/corrections';
import { decideLate as decideOn, decideWaiting, LATE_PAGE, WAITING } from '@/lib/data/late-answers';
import { assertUnlocked } from '@/lib/data/offerings';
import { recountMarks } from '@/lib/data/questions';
import { sittingsOut } from '@/lib/data/sittings';
import { studentsNamed } from '@/lib/data/test-people';
import { db } from '@/lib/db';
import { maxWithout } from '@/lib/domain/corrections';
import { parseIstLocal } from '@/lib/domain/time';
import { AppError } from '@/lib/errors';
import { Assessment } from '@/lib/models/assessment';
import { Group } from '@/lib/models/group';
import { Submission } from '@/lib/models/submission';
import { queueDecideLate, queuePack, queueRemark, queueTestChance } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import { ASSESSMENT_LIMITS, CorrectItem, DecideAllLate, DecideLate, ItemRef } from '@/lib/schemas/assessment';
import { ChanceRef, GiveChance } from '@/lib/schemas/tests';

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

// M27 (EXM-09): a student's answers that came after the end count, or are left out: the whole of them, by whoever
// manages the test and while marks are not locked. To change a decision takes a reason, which the student reads.
export const decideLate = action({ input: DecideLate, can: 'member' }, async (input, viewer) => {
  const { submissionId, counted, reason } = input;
  await db();
  const attempt = await Submission.findById(submissionId, { assessmentId: 1, lateAnswers: 1 }).lean();
  if (!attempt) throw new AppError('NOT_FOUND', 'Hand-in not found.');
  const assessmentId = String(attempt.assessmentId);
  const { offeringId } = await requireManage(viewer, assessmentId);
  await assertUnlocked(offeringId);
  const { open, decision } = attempt.lateAnswers ?? {};
  if (decision && !open) {
    if (decision.counted === counted) return refresh();
    if (reason.length < 3) {
      throw new AppError('VALIDATION', 'This was decided already. Reload the page, and say why you change it.', {
        reason: ['Say why, in a few words.'],
      });
    }
  }
  const seen = { newestAt: new Date(input.seenAt), decidedAt: decision?.at ?? null };
  await decideOn(assessmentId, submissionId, seen, { counted, by: viewer.id, reason }, new Date());
  refresh();
});

// The same for everyone who waits: the first page of them now, the others by the worker.
export const decideAllLate = action({ input: DecideAllLate, can: 'member' }, async (input, viewer) => {
  const { assessmentId, counted } = input;
  const { offeringId } = await requireManage(viewer, assessmentId);
  await assertUnlocked(offeringId);
  await limit('late-decide', assessmentId, 20, DAY);
  const now = new Date();
  await db();
  const waiting = await Submission.countDocuments({ assessmentId, ...WAITING, status: { $ne: 'in_progress' } });
  await decideWaiting(assessmentId, { counted, by: viewer.id, reason: '' }, now);
  const later = Math.max(0, waiting - LATE_PAGE);
  if (later > 0) await queueDecideLate({ assessmentId, actorId: viewer.id, counted, at: now.getTime() });
  refresh();
  const done = `${Math.min(waiting, LATE_PAGE)} ${waiting === 1 ? 'hand-in' : 'hand-ins'}`;
  return {
    message: `${counted ? 'Late answers counted' : 'Late answers left out'} for ${done}.${later > 0 ? ` The other ${later} follow in a minute.` : ''}`,
  };
});

// M20b (TST-06): one more attempt at a test for the groups and people named, in a time of its own: someone who was
// ill, a hall that lost power. For whoever manages the test; a course's, only while its marks are not locked, as the
// attempt may change them. Groups and people are this workspace's, found by the query. The attempt counts by the
// test's own rule, best or last. Those named are told by the worker.
export const giveChance = action({ input: GiveChance, can: 'member' }, async (input, viewer) => {
  const { offeringId } = await requireManage(viewer, input.assessmentId);
  await assertUnlocked(offeringId);
  await db();
  const [opensAt, closesAt] = [parseIstLocal(input.opensAt), parseIstLocal(input.closesAt)];
  if (closesAt <= new Date()) {
    throw new AppError('VALIDATION', 'Close it at a time still to come.', {
      closesAt: ['Close it at a time still to come.'],
    });
  }
  const groupIds = input['groupIds[]'];
  if (groupIds.length > 0 && (await Group.countDocuments({ _id: { $in: groupIds } })) !== groupIds.length) {
    throw new AppError('VALIDATION', 'Choose groups of this workspace.', {
      'groupIds[]': ['Choose groups of this workspace.'],
    });
  }
  const userIds = await studentsNamed(input['userIds[]'], input.names);
  if (userIds.length > ASSESSMENT_LIMITS.chanceUsers) {
    const message = `Name at most ${ASSESSMENT_LIMITS.chanceUsers} people, or give it to a group.`;
    throw new AppError('VALIDATION', message, { names: [message] });
  }
  if (groupIds.length + userIds.length === 0) {
    throw new AppError('VALIDATION', 'Choose who gets the second chance.', {
      'userIds[]': ['Choose a group or a person.'],
    });
  }
  const chanceId = new mongoose.Types.ObjectId();
  const now = new Date();
  await mongoose.connection.transaction(async (session) => {
    // The room is checked in the filter, so two people giving at once cannot pass the limit.
    const written = await Assessment.updateOne(
      { _id: input.assessmentId, [`chances.${ASSESSMENT_LIMITS.chances - 1}`]: { $exists: false } },
      {
        $push: {
          chances: {
            _id: chanceId,
            userIds,
            groupIds,
            opensAt,
            closesAt,
            reason: input.reason,
            by: viewer.id,
            at: now,
          },
        },
      },
      { session },
    );
    if (written.matchedCount === 0) {
      throw new AppError('CONFLICT', `A test keeps at most ${ASSESSMENT_LIMITS.chances} second chances.`);
    }
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'assessment.chance',
        entity: 'assessment',
        entityId: input.assessmentId,
        offeringId: offeringId ?? undefined,
        after: { people: userIds.length, groups: groupIds.length, opensAt, closesAt, reason: input.reason },
      },
      session,
    );
  });
  await queueTestChance(input.assessmentId, String(chanceId));
  await queuePack(input.assessmentId);
  refresh();
  return { people: userIds.length, groups: groupIds.length };
});

// J4 step 2: what putting a question right would change, before it is done. Nothing is written.
export const previewCorrection = action({ input: CorrectItem, can: 'member' }, async (input) =>
  correctionEffect(input),
);

// A second chance taken back, while nobody has started under it: what someone did in it is theirs.
export const takeBackChance = action({ input: ChanceRef, can: 'member' }, async (input, viewer) => {
  const { offeringId } = await requireManage(viewer, input.assessmentId);
  await db();
  if (await Submission.exists({ assessmentId: input.assessmentId, chanceId: input.chanceId })) {
    throw new AppError('CONFLICT', 'Someone has already used this second chance, so it stays.');
  }
  // M20c: at the edge someone may be using it now, and no attempt here says so yet. Which chance a sitting is under is
  // known only once its sheet is in, so any that is out keeps an open chance.
  const test = await Assessment.findOne(
    { _id: input.assessmentId, chances: { $elemMatch: { _id: input.chanceId, opensAt: { $lte: new Date() } } } },
    { pack: 1 },
  ).lean();
  if (test && (await sittingsOut(test)) > 0) {
    throw new AppError(
      'CONFLICT',
      'Someone may be taking the test in this second chance now. Try again once they are done.',
    );
  }
  await mongoose.connection.transaction(async (session) => {
    const before = await Assessment.findOneAndUpdate(
      { _id: input.assessmentId, 'chances._id': input.chanceId },
      { $pull: { chances: { _id: input.chanceId } } },
      { session, projection: { chances: 1 } },
    ).lean();
    const chance = before?.chances?.find((c) => String(c._id) === input.chanceId);
    if (!chance) throw new AppError('NOT_FOUND', 'That second chance was already taken back. Reload the page.');
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'assessment.chance_taken_back',
        entity: 'assessment',
        entityId: input.assessmentId,
        offeringId: offeringId ?? undefined,
        before: {
          people: chance.userIds.length,
          groups: chance.groupIds.length,
          opensAt: chance.opensAt,
          closesAt: chance.closesAt,
        },
      },
      session,
    );
  });
  await queuePack(input.assessmentId);
  refresh();
});
