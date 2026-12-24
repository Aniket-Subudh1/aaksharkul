import 'server-only';
import { Types, type QueryFilter } from 'mongoose';
import { requireManage, requireTeach } from '@/lib/auth/access';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { correctionFor, givenOf, settle, uncorrected, type StoredCorrection } from '@/lib/data/attempts';
import { assertUnlocked } from '@/lib/data/offerings';
import { hasBegun } from '@/lib/data/sittings';
import { db } from '@/lib/db';
import { correctionKinds } from '@/lib/domain/corrections';
import { isPermutation } from '@/lib/domain/order';
import { AppError } from '@/lib/errors';
import { Assessment } from '@/lib/models/assessment';
import { Paper } from '@/lib/models/paper';
import { Submission, type SubmissionDoc } from '@/lib/models/submission';
import { ASSESSMENT_LIMITS, type CorrectItem } from '@/lib/schemas/assessment';

// M20b (TST-04): putting a question right after a test was taken. What the question is, what may be done to it, and
// what it would change, before anything is written.

// More hand-ins than this, and the preview answers their number alone.
const PREVIEW_CAP = 20_000;

// The test and the question, for whoever may correct it: whoever manages a test on its own; for a course's, its
// teachers, and only while its marks are not locked. The question is the test's own, or a bank question the test has
// drawn (a paper of it is kept, lib/models/paper.ts). Until someone has taken the test the question itself can still
// be changed, and that is the thing to do.
export async function correctable(viewer: Viewer, input: { assessmentId: string; itemId: string }) {
  const { offeringId } = await requireManage(viewer, input.assessmentId);
  if (offeringId) {
    await requireTeach(viewer, offeringId);
    await assertUnlocked(offeringId);
  }
  await db();
  const test = await Assessment.findById(input.assessmentId, {
    title: 1,
    items: 1,
    sections: 1,
    corrections: 1,
    status: 1,
    pack: 1,
  }).lean();
  if (!test) throw new AppError('NOT_FOUND', 'Assessment not found.');
  const own = test.items.find((item) => String(item._id) === input.itemId);
  const kept = own
    ? null
    : await Paper.findOne({ assessmentId: test._id, bankItemId: input.itemId }, { items: 1 }).sort({ _id: -1 }).lean();
  const item = own ?? kept?.items[0];
  if (!item) throw new AppError('NOT_FOUND', 'That question is not in this test.');
  if (!(await hasBegun(test))) {
    throw new AppError('CONFLICT', 'Nobody has taken this test yet. Change the question itself.');
  }
  return { test, item, drawn: !own, offeringId };
}

type Question = Awaited<ReturnType<typeof correctable>>['item'];

const refuse = (field: string, message: string) => new AppError('VALIDATION', message, { [field]: [message] });

// The correction as the test keeps it, checked against the question: only what may be done to its kind, and for
// another answer a key made of the question's own options, blanks and pairs.
export function storedCorrection(input: CorrectItem, item: Question, drawn: boolean): StoredCorrection {
  const itemId = new Types.ObjectId(input.itemId);
  if (!correctionKinds(item.type, drawn).includes(input.kind)) {
    throw refuse(
      'kind',
      input.kind === 'leave_out'
        ? 'A question drawn from a bank cannot be left out: only some students had it.'
        : 'This kind of question has no answer key to change.',
    );
  }
  if (input.kind !== 'answer') return { itemId, kind: input.kind };
  const options = (item.options ?? []).map((option) => String(option._id));
  const chosen = [...new Set(input['optionIds[]'])];
  const ids = (list: readonly string[]) => list.map((id) => new Types.ObjectId(id));
  switch (item.type) {
    case 'mcq': {
      if (chosen.length === 0 || chosen.some((id) => !options.includes(id))) {
        throw refuse('optionIds[]', 'Tick the option that is right, or every one that is.');
      }
      const [first, ...others] = ids(chosen);
      return { itemId, kind: 'answer', answer: { optionId: first }, ...(others.length > 0 ? { accept: others } : {}) };
    }
    case 'msq':
      if (chosen.length === 0 || chosen.some((id) => !options.includes(id))) {
        throw refuse('optionIds[]', 'Tick every option that is right.');
      }
      return { itemId, kind: 'answer', answer: { optionIds: ids(chosen) } };
    case 'ordering':
      if (!isPermutation(options, input['optionIds[]'])) throw refuse('optionIds[]', 'Put every step in its order.');
      return { itemId, kind: 'answer', answer: { optionIds: ids(input['optionIds[]']) } };
    case 'true_false':
      if (input.truth === undefined) throw refuse('truth', 'Choose true or false.');
      return { itemId, kind: 'answer', answer: { truth: input.truth } };
    case 'numeric':
      if (input.value === undefined) throw refuse('value', 'Enter the right number.');
      return { itemId, kind: 'answer', answer: { value: input.value, tolerance: input.tolerance ?? 0 } };
    case 'fill_blank': {
      const blanks = (item.blanks ?? []).map((_, i) => ({
        accepted: [
          ...new Set(
            (input['accepted[]'][i] ?? '')
              .split('|')
              .map((answer) => answer.trim())
              .filter(Boolean),
          ),
        ].slice(0, ASSESSMENT_LIMITS.accepted),
      }));
      const missing = blanks.findIndex((blank) => blank.accepted.length === 0);
      if (missing !== -1) throw refuse('accepted[]', `Blank ${missing + 1}: write the answer it accepts.`);
      return { itemId, kind: 'answer', blanks };
    }
    case 'matching': {
      const pairs = item.pairs ?? [];
      if (
        !isPermutation(
          pairs.map((pair) => String(pair.rightId)),
          input['rightIds[]'],
        )
      ) {
        throw refuse('rightIds[]', 'Give each left side its right side, each once.');
      }
      return {
        itemId,
        kind: 'answer',
        pairs: pairs.map((pair, i) => ({ id: pair._id, rightId: new Types.ObjectId(input['rightIds[]'][i]) })),
      };
    }
    default:
      throw refuse('kind', 'This kind of question has no answer key to change.');
  }
}

export type CorrectionEffect = {
  // Hand-ins that had the question.
  answers: number;
  // Students whose marks for it would rise, and fall; null above PREVIEW_CAP hand-ins, where only `answers` is known.
  gain: number | null;
  lose: number | null;
};

// J4, step 3: what a correction would change, before it is made: the question marked again for every hand-in by the
// rules that will mark it (`settle`), and nothing written. Only that answer and that score are read.
export async function correctionEffect(input: CorrectItem): Promise<CorrectionEffect> {
  const viewer = await requireViewer('member');
  const { test, item, drawn } = await correctable(viewer, input);
  const candidate = storedCorrection(input, item, drawn);
  const asked: QueryFilter<SubmissionDoc> = {
    assessmentId: test._id,
    status: { $ne: 'in_progress' },
    ...(drawn ? { 'paper._id': candidate.itemId } : {}),
  };
  const answers = await Submission.countDocuments(asked);
  if (answers > PREVIEW_CAP) return { answers, gain: null, lose: null };
  const attempts = await Submission.find(asked)
    .select({
      studentId: 1,
      [`answers.${input.itemId}`]: 1,
      [`scores.${input.itemId}`]: 1,
      ...(drawn ? { paper: { $elemMatch: { _id: candidate.itemId } } } : {}),
    })
    .limit(PREVIEW_CAP)
    .lean();
  const correction = correctionFor({ _id: candidate.itemId }, [candidate]);
  const [gain, lose] = [new Set<string>(), new Set<string>()];
  for (const attempt of attempts) {
    // A drawn question is worth what its section gives it in this attempt.
    const ref = drawn ? attempt.paper?.[0] : null;
    const asGiven = {
      ...item,
      maxMarks: ref?.maxMarks ?? item.maxMarks,
      negativeMarks: ref?.negativeMarks ?? item.negativeMarks,
    };
    const score = attempt.scores?.[input.itemId];
    const next = settle(uncorrected(score), asGiven, correction, givenOf(attempt.answers?.[input.itemId]));
    const [before, after] = [score?.marks ?? 0, next?.marks ?? 0];
    if (after > before) gain.add(String(attempt.studentId));
    if (after < before) lose.add(String(attempt.studentId));
  }
  return { answers, gain: gain.size, lose: lose.size };
}
