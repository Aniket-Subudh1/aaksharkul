'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import mongoose, { Types, type ClientSession } from 'mongoose';
import type { z } from 'zod';
import { action, refreshPage } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import {
  assessmentAccess,
  bankAccess,
  requireInstructor,
  requireManage,
  requireMark,
  requireTeach,
} from '@/lib/auth/access';
import { requireOption, viewerHas } from '@/lib/auth/modules';
import type { Viewer } from '@/lib/auth/session';
import { correctionFor, handInAttempts, totalOf, type Score } from '@/lib/data/attempts';
import { paperOf } from '@/lib/data/papers';
import { assertUnlocked } from '@/lib/data/offerings';
import { publishAssessmentRecord } from '@/lib/data/assessments';
import { requireOfferedLanguages } from '@/lib/data/code';
import { fits, questionOf, recountMarks, storedItem, tagsOf, TOO_LONG } from '@/lib/data/questions';
import { releaseResults, rulesOf } from '@/lib/data/results';
import { hasBegun, sittingsOut } from '@/lib/data/sittings';
import { studentsNamed } from '@/lib/data/test-people';
import { db } from '@/lib/db';
import { countedAttempt, deadlineAt, windowState } from '@/lib/domain/attempts';
import { markToKeep, rubricTotal, scoreStamp } from '@/lib/domain/grading';
import { markingOf, testParts } from '@/lib/domain/marking';
import { modeModule } from '@/lib/domain/modules';
import { isPermutation } from '@/lib/domain/order';
import { plainText } from '@/lib/domain/rich-text';
import { roundHalfUp } from '@/lib/domain/round';
import { cleanLoginId } from '@/lib/domain/student-id';
import { earnsCertificate } from '@/lib/domain/test-files';
import { assessmentPath } from '@/lib/domain/test-links';
import { parseIstLocal } from '@/lib/domain/time';
import { AppError } from '@/lib/errors';
import { aiConfigured, suggestMarks as askMarks } from '@/lib/integrations/ai';
import { formatDateTime } from '@/lib/format';
import { Assessment } from '@/lib/models/assessment';
import { BankItem } from '@/lib/models/bank-item';
import { Course } from '@/lib/models/course';
import { Lesson } from '@/lib/models/lesson';
import { Offering } from '@/lib/models/offering';
import { Submission } from '@/lib/models/submission';
import { TestFile } from '@/lib/models/test-file';
import { TestLink } from '@/lib/models/test-link';
import { Membership } from '@/lib/models/membership';
import {
  queueAttainment,
  queueDraftQuestions,
  queueGradeCode,
  queueInternalMarks,
  queuePack,
  queueTestFile,
  queueTestStats,
} from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import {
  ASSESSMENT_LIMITS,
  AssessmentRef,
  CreateAssessment,
  ExtendAttempts,
  GradeSubmission,
  MessageTakers,
  MODE_DEFAULTS,
  MODE_ITEM_TYPES,
  ItemRef,
  PROCTOR_LIMITS,
  ReorderItems,
  ReorderSections,
  RequestTestFile,
  SaveInstructions,
  SaveItem,
  SaveProctoring,
  SaveResultRules,
  SaveSection,
  SectionRef,
  SetExtraTime,
  SubmissionRef,
  UpdateAssessmentSettings,
  WaivePenalty,
} from '@/lib/schemas/assessment';
import { AddFromBank, ApproveTestDrafts, DraftIntoTest } from '@/lib/schemas/bank';
import { SuggestMarks } from '@/lib/schemas/ai';
import { GiveMinutes } from '@/lib/schemas/tests';
import { marks as marksInput, RichTextDoc } from '@/lib/schemas/common';

// These actions serve a course's assessments and standalone tests alike (M04b): access comes from the assessment.
const questionsFixed = () => new AppError('CONFLICT', 'Questions cannot change after students have started.');

// `allowed` is requireManage, or requireMark for what a test's helper may also do (M20b, TST-03).
async function manageAssessment(viewer: Viewer, assessmentId: string, allowed = requireManage) {
  await allowed(viewer, assessmentId);
  await db();
  const assessment = await Assessment.findById(assessmentId).lean();
  if (!assessment) throw new AppError('NOT_FOUND', 'Assessment not found.');
  return assessment;
}

// M14 (ROL-04): releasing an assessment's marks and changing what they count toward stay with the class's teachers
// and admins; a teaching assistant who manages the assessment is refused here. A standalone test has no class.
async function requireLead(viewer: Viewer, assessment: { offeringId?: Types.ObjectId | null }) {
  if (assessment.offeringId) await requireTeach(viewer, String(assessment.offeringId));
}

// M06 (Q-41): what a form posted for "Counts toward": undefined when it had no such field, else one of the parts of the
// class's marks that are made of tests, or none.
async function countsTowardOf(
  viewer: Viewer,
  offeringId: Types.ObjectId | string | null | undefined,
  posted: string | undefined,
): Promise<string | null | undefined> {
  if (posted === undefined) return undefined;
  requireOption(viewer, 'evaluation', 'countsToward');
  if (posted === 'none') return null;
  const offering = offeringId
    ? await Offering.findById(offeringId, { category: 1, credits: 1, policy: 1 }).lean()
    : null;
  const parts = offering?.category === 'ugc' ? testParts(markingOf(offering), offering.credits) : [];
  if (!parts.some((part) => part.key === posted)) {
    const message = 'Choose one of the parts of this class’s marks.';
    throw new AppError('VALIDATION', message, { countsToward: [message] });
  }
  return posted;
}

// TP-09: at most ASSESSMENT_LIMITS.codeItems code questions a test, in languages the codeRunner setting offers.
async function requireCode(
  viewer: Viewer,
  items: readonly { _id: Types.ObjectId; type: string }[],
  adding: readonly { type: string; code?: { languages: readonly string[] } | null }[],
  replacing?: string,
) {
  const added = adding.filter((item) => item.type === 'code');
  if (added.length === 0) return;
  requireOption(viewer, 'lab', 'type');
  const kept = items.filter((item) => item.type === 'code' && String(item._id) !== replacing).length;
  if (kept + added.length > ASSESSMENT_LIMITS.codeItems) {
    throw new AppError('CONFLICT', `A test holds at most ${ASSESSMENT_LIMITS.codeItems} code questions.`);
  }
  await requireOfferedLanguages(added);
}

// CPP-05/06: the outcomes must be the course's own; a standalone test has none (M04b).
async function requireCourseCos(
  viewer: Viewer,
  offeringId: Types.ObjectId | null | undefined,
  coIds: readonly string[],
  field: string,
) {
  if (coIds.length === 0) return;
  requireOption(viewer, 'outcomes', field);
  if (!offeringId) {
    throw new AppError('VALIDATION', 'A test outside a course has no course outcomes.', {
      [field]: ['A test outside a course has no course outcomes.'],
    });
  }
  const offering = await Offering.findById(offeringId, { courseId: 1 }).lean();
  const course = offering ? await Course.findById(offering.courseId, { 'cos._id': 1 }).lean() : null;
  const known = new Set(course?.cos.map((co) => String(co._id)) ?? []);
  if (coIds.some((id) => !known.has(id))) {
    throw new AppError('VALIDATION', 'Pick outcomes of this course only.', {
      [field]: ['Pick outcomes of this course only.'],
    });
  }
}

// A-107: the type, title and window come from the dialog; the rest from the type's typical settings.
export const createAssessment = action({ input: CreateAssessment, can: 'member' }, async (input, viewer) => {
  await requireInstructor(viewer, input.offeringId);
  await db();
  if ((await Assessment.countDocuments({ offeringId: input.offeringId })) >= ASSESSMENT_LIMITS.perOffering) {
    throw new AppError('CONFLICT', `This class already has ${ASSESSMENT_LIMITS.perOffering} assessments.`);
  }
  requireOption(viewer, modeModule(input.mode), 'mode');
  // Nothing is published yet, so no mark moves and there is nothing to audit.
  const countsToward = await countsTowardOf(viewer, input.offeringId, input.countsToward);
  const [created] = await Assessment.create([
    {
      offeringId: input.offeringId,
      mode: input.mode,
      countsToward: countsToward ?? null,
      title: input.title,
      opensAt: parseIstLocal(input.opensAt),
      closesAt: parseIstLocal(input.closesAt),
      ...MODE_DEFAULTS[input.mode],
      createdBy: viewer.id,
    },
  ]);
  return { next: `${assessmentPath(input.offeringId, String(created._id))}/edit` };
});

// T4: everything while no student has started; afterwards only the title and the dates.
export const updateAssessmentSettings = action(
  { input: UpdateAssessmentSettings, can: 'member' },
  async (input, viewer) => {
    const assessment = await manageAssessment(viewer, input.assessmentId);
    const started = await hasBegun(assessment);
    const dates = {
      title: input.title,
      opensAt: parseIstLocal(input.opensAt),
      closesAt: parseIstLocal(input.closesAt),
      lateUntil: input.lateUntil ? parseIstLocal(input.lateUntil) : null,
    };
    // M06: what it counts toward may change after students start (it changes no answer), but moves internal marks.
    const countsToward = await countsTowardOf(viewer, assessment.offeringId, input.countsToward);
    const before = assessment.countsToward ?? null;
    const moved = countsToward !== undefined && countsToward !== before;
    // To the minute, as the form is: a quiz made for a lesson opened at some second of one.
    const minuteOf = (date: Date) => Math.floor(date.getTime() / 60_000);
    const opensAnew = minuteOf(dates.opensAt) !== minuteOf(assessment.opensAt);
    if (moved) await requireLead(viewer, assessment);
    if (moved) await assertUnlocked(assessment.offeringId);
    await mongoose.connection.transaction(async (session) => {
      await Assessment.updateOne(
        { _id: assessment._id },
        {
          $set: {
            ...dates,
            // M23 (INS-06): one that opens at another time is announced when it does.
            ...(opensAnew && { openNotifiedAt: null }),
            ...(started
              ? {}
              : {
                  durationMin: input.durationMin ?? null,
                  attemptsAllowed: input.attemptsAllowed,
                  attemptPolicy: input.attemptPolicy,
                  shuffleItems: input.shuffleItems,
                  shuffleOptions: input.shuffleOptions,
                }),
            ...(moved ? { countsToward } : {}),
            // M27 (EXM-09): what becomes of answers still to come. Those that wait already are decided on by hand.
            ...(input.lateAnswers && { lateAnswers: input.lateAnswers }),
          },
        },
        { session },
      );
      if (moved) {
        await writeAudit(
          {
            actorId: viewer.id,
            action: 'assessment.counts_toward',
            entity: 'assessment',
            entityId: String(assessment._id),
            offeringId: String(assessment.offeringId),
            before: { countsToward: before },
            after: { countsToward },
          },
          session,
        );
      }
    });
    if (moved && assessment.status === 'results_published') await queueInternalMarks(String(assessment.offeringId));
    await queuePack(input.assessmentId, assessment.status);
    refresh();
  },
);

export const saveInstructions = action({ input: SaveInstructions, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  await Assessment.updateOne(
    { _id: assessment._id },
    input.instructions ? { $set: { instructions: input.instructions } } : { $unset: { instructions: 1 } },
  );
  refresh();
});

// T4: one question at a time. CPP-05/06: on a credit course every question names at least one of the course's COs.
export const saveItem = action({ input: SaveItem, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  if (!MODE_ITEM_TYPES[assessment.mode].includes(input.type)) {
    throw new AppError('VALIDATION', 'This kind of question is not used in this type of assessment.');
  }
  if (await hasBegun(assessment)) throw questionsFixed();
  const offering = assessment.offeringId
    ? await Offering.findById(assessment.offeringId, { category: 1 }).lean()
    : null;
  const outcomes = viewerHas(viewer, 'outcomes');
  if (input.bloomLevel) requireOption(viewer, 'outcomes', 'bloomLevel');
  if (outcomes && offering?.category === 'ugc' && input.coIds.length === 0) {
    throw new AppError('VALIDATION', 'Tag the question with at least one course outcome.', {
      'cos[]': ['Tick at least one course outcome.'],
    });
  }
  await requireCourseCos(viewer, assessment.offeringId, input.coIds, 'cos[]');
  await requireCode(viewer, assessment.items, [input], input.itemId);
  // M04b: a question belongs to a section once the test has any; a new one without a choice goes to the first.
  const sectionIds = assessment.sections.map((section) => String(section._id));
  if (input.sectionId && !sectionIds.includes(input.sectionId)) {
    throw new AppError('NOT_FOUND', 'That section was deleted. Reload the page.');
  }
  const current = assessment.items.find((i) => String(i._id) === input.itemId);
  const sectionId = input.sectionId ?? (current?.sectionId ? String(current.sectionId) : sectionIds[0]) ?? null;
  // A-108: the options get new ids; no attempt refers to them yet.
  const item = { ...storedItem(input), ...(outcomes ? {} : tagsOf(current)), sectionId };
  if (!fits(assessment.items, [item], current)) throw new AppError('CONFLICT', TOO_LONG);
  if (input.itemId) {
    const written = await Assessment.updateOne(
      { _id: assessment._id, 'items._id': input.itemId },
      { $set: { 'items.$': { _id: input.itemId, ...item } } },
    );
    if (written.matchedCount === 0) throw new AppError('NOT_FOUND', 'That question was deleted. Reload the page.');
  } else {
    // The size guard sits in the filter, so two parallel adds cannot pass the limit.
    const written = await Assessment.updateOne(
      { _id: assessment._id, [`items.${ASSESSMENT_LIMITS.items - 1}`]: { $exists: false } },
      { $push: { items: item } },
    );
    if (written.matchedCount === 0) {
      throw new AppError('CONFLICT', `An assessment holds at most ${ASSESSMENT_LIMITS.items} questions.`);
    }
  }
  await recountMarks(String(assessment._id));
  await queuePack(input.assessmentId, assessment.status);
  refresh();
});

export const deleteItem = action({ input: ItemRef, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  if (await hasBegun(assessment)) throw questionsFixed();
  await Assessment.updateOne({ _id: assessment._id }, { $pull: { items: { _id: input.itemId } } });
  await recountMarks(String(assessment._id));
  await queuePack(input.assessmentId, assessment.status);
  refresh();
});

// M04 decision 3: a drag or a Move menu sends the whole new order.
export const reorderItems = action({ input: ReorderItems, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  if (await hasBegun(assessment)) throw questionsFixed();
  const current = assessment.items.map((item) => String(item._id));
  const proposed = input['ids[]'];
  if (!isPermutation(current, proposed)) {
    throw new AppError('CONFLICT', 'The questions changed meanwhile. Reload the page and try again.');
  }
  const byId = new Map(assessment.items.map((item) => [String(item._id), item]));
  const written = await Assessment.updateOne(
    { _id: assessment._id, items: { $size: current.length }, 'items._id': { $all: current } },
    { $set: { items: proposed.flatMap((id) => byId.get(id) ?? []) } },
  );
  if (written.matchedCount === 0) {
    throw new AppError('CONFLICT', 'The questions changed meanwhile. Reload the page and try again.');
  }
  await queuePack(input.assessmentId, assessment.status);
  refresh();
});

// TP-05: bank questions copied in as the test's own, into a section (the first when none is chosen). The bank is the
// course's, or the viewer's own for a standalone test.
export const addFromBank = action({ input: AddFromBank, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  if (await hasBegun(assessment)) throw questionsFixed();
  const offering = assessment.offeringId
    ? await Offering.findById(assessment.offeringId, { courseId: 1 }).lean()
    : null;
  // M20b (TST-03): a standalone test may also take from the workspace's shared bank, by whoever may read it.
  const shared = !offering && input.shared ? (await bankAccess(viewer, undefined, true)).filter : null;
  const docs = await BankItem.find({
    _id: { $in: input['bankItemIds[]'] },
    ...(offering ? { courseId: offering.courseId } : (shared ?? { ownerId: viewer.staffId })),
    // TP-10: an AI draft waits for its review.
    aiDraft: { $ne: true },
  }).lean();
  const unfit = docs.filter((doc) => !MODE_ITEM_TYPES[assessment.mode].includes(doc.type)).length;
  if (unfit > 0) {
    throw new AppError('VALIDATION', `${unfit} of these questions are of a kind this type of assessment does not use.`);
  }
  if (docs.length === 0) throw new AppError('NOT_FOUND', 'Those questions were deleted. Reload the page.');
  const sectionIds = assessment.sections.map((section) => String(section._id));
  if (input.sectionId && !sectionIds.includes(input.sectionId)) {
    throw new AppError('NOT_FOUND', 'That section was deleted. Reload the page.');
  }
  const sectionId = input.sectionId ?? sectionIds[0] ?? null;
  if (assessment.items.length + docs.length > ASSESSMENT_LIMITS.items) {
    throw new AppError('CONFLICT', `An assessment holds at most ${ASSESSMENT_LIMITS.items} questions.`);
  }
  await requireCode(viewer, assessment.items, docs);
  const added = docs.map((doc) => ({ ...questionOf(doc), sectionId }));
  if (!fits(assessment.items, added)) throw new AppError('CONFLICT', TOO_LONG);
  const written = await Assessment.updateOne(
    { _id: assessment._id, items: { $size: assessment.items.length } },
    { $push: { items: { $each: added } } },
  );
  if (written.matchedCount === 0) {
    throw new AppError('CONFLICT', 'The questions changed meanwhile. Reload the page and try again.');
  }
  await recountMarks(String(assessment._id));
  await queuePack(input.assessmentId, assessment.status);
  refresh();
  return { added: docs.length };
});

// TP-10: the builder's "Create with AI" drafts straight into this test, in the worker. Each waits marked as an AI
// draft until the teacher saves it in its dialog or approves them all, and publishing is refused meanwhile, so only a
// draft test takes them.
// Only the topic, the chosen outcomes' statements and the level are sent. Limited as AI suggestions.
export const draftIntoTest = action({ input: DraftIntoTest, can: 'member', module: 'ai' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  if (assessment.status !== 'draft') {
    throw new AppError('CONFLICT', 'AI drafts go into a test before it is published. Draft into the bank instead.');
  }
  if (!aiConfigured()) throw new AppError('CONFLICT', 'AI suggestions are not set up.');
  if (!MODE_ITEM_TYPES[assessment.mode].includes(input.type)) {
    throw new AppError('VALIDATION', 'This type of assessment does not use that kind of question.', {
      type: ['Pick a kind of question this assessment uses.'],
    });
  }
  await requireCourseCos(viewer, assessment.offeringId, input['coIds[]'], 'coIds[]');
  if (assessment.items.length + input.count > ASSESSMENT_LIMITS.items) {
    const room = ASSESSMENT_LIMITS.items - assessment.items.length;
    throw new AppError('VALIDATION', `This test has room for ${room} more question${room === 1 ? '' : 's'}.`, {
      count: [`At most ${room}.`],
    });
  }
  await limit('ai', viewer.id, 30, 60 * 60_000);
  await queueDraftQuestions({
    into: { assessmentId: String(assessment._id) },
    offeringId: assessment.offeringId ? String(assessment.offeringId) : null,
    requestedBy: viewer.id,
    topic: input.topic,
    forClass: input.forClass,
    language: input.language,
    count: input.count,
    type: input.type,
    level: input.level,
    coIds: input['coIds[]'],
  });
});

// TP-10: "Approve all" accepts every draft in the test at once, as the AI wrote it, instead of saving each in its dialog.
// Publishing still checks each question's outcome and rubric.
export const approveTestDrafts = action({ input: ApproveTestDrafts, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  if (assessment.items.filter((item) => item.aiDraft).length !== input.drafts) {
    throw new AppError('CONFLICT', 'The AI drafts changed. Reload the page.');
  }
  await Assessment.updateOne(
    { _id: assessment._id },
    { $set: { 'items.$[draft].aiDraft': false } },
    { arrayFilters: [{ 'draft.aiDraft': true }] },
  );
  refresh();
});

// M04b (TP-05, TP-06): a section's name, clock, order rule, passage and draw from the bank. The first section takes
// every question there is; a section's draw is worth its marks each, so the total follows.
export const saveSection = action({ input: SaveSection, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  if (await hasBegun(assessment)) throw questionsFixed();
  await requireCourseCos(viewer, assessment.offeringId, input['drawCos[]'], 'drawCos[]');
  // M20b (TST-03): only a standalone test draws from the shared bank, and only for someone who may read it.
  if (input.drawFrom === 'shared') {
    if (assessment.offeringId) {
      throw new AppError('VALIDATION', 'A course’s test draws from its course’s bank.', {
        drawFrom: ['A course’s test draws from its course’s bank.'],
      });
    }
    await bankAccess(viewer, undefined, true);
  }
  // Without outcomes the form has no choice of them, so a draw keeps the one it has.
  const kept = viewerHas(viewer, 'outcomes')
    ? null
    : assessment.sections.find((s) => String(s._id) === input.sectionId)?.draw?.coIds;
  const section = {
    title: input.title,
    durationMin: input.durationMin ?? null,
    locked: input.locked,
    passage: input.passage,
    draw:
      input.drawCount === undefined || input.marksEach === undefined
        ? null
        : {
            count: input.drawCount,
            easy: input.easy,
            medium: input.medium,
            hard: input.hard,
            coIds: kept ?? input['drawCos[]'].map((id) => new Types.ObjectId(id)),
            topics: input.drawTopics,
            marksEach: roundHalfUp(input.marksEach, 2),
            negativeEach: roundHalfUp(input.negativeEach, 2),
            from: input.drawFrom,
          },
  };
  if (input.sectionId) {
    const written = await Assessment.updateOne(
      { _id: assessment._id, 'sections._id': input.sectionId },
      { $set: { 'sections.$': { _id: input.sectionId, ...section } } },
    );
    if (written.matchedCount === 0) throw new AppError('NOT_FOUND', 'That section was deleted. Reload the page.');
  } else {
    const _id = new Types.ObjectId();
    const first = assessment.sections.length === 0;
    const written = await Assessment.updateOne(
      { _id: assessment._id, [`sections.${ASSESSMENT_LIMITS.sections - 1}`]: { $exists: false } },
      { $push: { sections: { _id, ...section } }, ...(first ? { $set: { 'items.$[].sectionId': _id } } : {}) },
    );
    if (written.matchedCount === 0) {
      throw new AppError('CONFLICT', `A test has at most ${ASSESSMENT_LIMITS.sections} sections.`);
    }
  }
  await recountMarks(String(assessment._id));
  await queuePack(input.assessmentId, assessment.status);
  refresh();
});

// A section goes only once its questions have moved to another or been deleted.
export const deleteSection = action({ input: SectionRef, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  if (await hasBegun(assessment)) throw questionsFixed();
  if (assessment.items.some((item) => String(item.sectionId) === input.sectionId)) {
    throw new AppError('CONFLICT', 'Move this section’s questions to another section, or delete them, first.');
  }
  await Assessment.updateOne({ _id: assessment._id }, { $pull: { sections: { _id: input.sectionId } } });
  await recountMarks(String(assessment._id));
  await queuePack(input.assessmentId, assessment.status);
  refresh();
});

export const reorderSections = action({ input: ReorderSections, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  if (await hasBegun(assessment)) throw questionsFixed();
  const current = assessment.sections.map((section) => String(section._id));
  if (!isPermutation(current, input['ids[]'])) {
    throw new AppError('CONFLICT', 'The sections changed meanwhile. Reload the page and try again.');
  }
  const byId = new Map(assessment.sections.map((section) => [String(section._id), section]));
  const written = await Assessment.updateOne(
    { _id: assessment._id, sections: { $size: current.length }, 'sections._id': { $all: current } },
    { $set: { sections: input['ids[]'].flatMap((id) => byId.get(id) ?? []) } },
  );
  if (written.matchedCount === 0) {
    throw new AppError('CONFLICT', 'The sections changed meanwhile. Reload the page and try again.');
  }
  await queuePack(input.assessmentId, assessment.status);
  refresh();
});

// TP-07: extra minutes for one person, found by email, roll number or (T7b) the ID they sign in with; a running attempt
// gets them at once. Audited, as the time a person had bears on their marks.
export const setExtraTime = action({ input: SetExtraTime, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  const who = input.who.trim();
  // M19: someone in this workspace, by the e-mail, roll number or ID it keeps for them.
  const loginId = cleanLoginId(who);
  const member = await Membership.findOne(
    { $or: [{ email: who.toLowerCase() }, { rollNo: who.toUpperCase() }, ...(loginId ? [{ loginId }] : [])] },
    { userId: 1 },
  ).lean();
  const person = member && { _id: member.userId };
  if (!person) {
    throw new AppError('VALIDATION', 'No one has that email or roll number.', {
      who: ['No one has that email or roll number.'],
    });
  }
  const before = assessment.extraTime.find((entry) => entry.userId.equals(person._id))?.minutes ?? 0;
  const others = assessment.extraTime.filter((entry) => !entry.userId.equals(person._id));
  if (input.minutes > 0 && others.length >= ASSESSMENT_LIMITS.extraTime) {
    throw new AppError('CONFLICT', `Extra time can go to at most ${ASSESSMENT_LIMITS.extraTime} people per test.`);
  }
  const running = await Submission.find(
    { assessmentId: assessment._id, studentId: person._id, status: 'in_progress' },
    { startedAt: 1 },
  ).lean();
  await mongoose.connection.transaction(async (session) => {
    await Assessment.updateOne(
      { _id: assessment._id },
      {
        $set: {
          extraTime: input.minutes > 0 ? [...others, { userId: person._id, minutes: input.minutes }] : others,
        },
      },
      { session },
    );
    for (const attempt of running) {
      await Submission.updateOne(
        { _id: attempt._id, status: 'in_progress' },
        {
          $set: {
            deadlineAt: deadlineAt({
              startedAt: attempt.startedAt,
              durationMin: assessment.durationMin ?? null,
              closesAt: assessment.closesAt,
              lateUntil: assessment.lateUntil ?? null,
              extraMin: input.minutes,
            }),
          },
        },
        { session },
      );
    }
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'assessment.extra_time',
        entity: 'assessment',
        entityId: String(assessment._id),
        offeringId: assessment.offeringId ? String(assessment.offeringId) : undefined,
        before: { userId: String(person._id), minutes: before },
        after: { userId: String(person._id), minutes: input.minutes },
      },
      session,
    );
  });
  await queuePack(input.assessmentId, assessment.status);
  refresh();
});

// TP-08: proctoring is set while nobody has started, like the other settings, so every attempt runs under the same
// rules. Unticking "Proctor this test" turns it off.
export const saveProctoring = action(
  { input: SaveProctoring, can: 'member', module: 'proctoring' },
  async (input, viewer) => {
    const assessment = await manageAssessment(viewer, input.assessmentId);
    if (await hasBegun(assessment)) {
      throw new AppError('CONFLICT', 'Proctoring cannot change after anyone has started.');
    }
    const { fullscreen, camera, snapshotEverySec, blockCopy, hardLimit, penaltyEach } = input;
    await Assessment.updateOne(
      { _id: assessment._id },
      {
        $set: {
          proctoring: input.enabled
            ? { fullscreen, camera, snapshotEverySec, blockCopy, hardLimit, penaltyEach }
            : null,
        },
      },
    );
    await queuePack(input.assessmentId, assessment.status);
    refresh();
  },
);

// --- The live monitor (TP-08). Each acts on one running attempt when a submission is posted, else on all of them. ---

const running = (assessmentId: Types.ObjectId, submissionId: string | undefined, now: Date) => ({
  assessmentId,
  status: 'in_progress' as const,
  deadlineAt: { $gt: now },
  ...(submissionId ? { _id: new Types.ObjectId(submissionId) } : {}),
});
const nobodyRunning = (submissionId: string | undefined) =>
  new AppError(
    'CONFLICT',
    submissionId ? 'That attempt has already been handed in.' : 'Nobody is writing this test now.',
  );

// Minutes added to running attempts reach each runner at its next beat. Audited, as the time a person had bears on
// their marks. A helper may add them too.
export const extendAttempts = action({ input: ExtendAttempts, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId, requireMark);
  const now = new Date();
  await mongoose.connection.transaction(async (session) => {
    const written = await Submission.updateMany(
      running(assessment._id, input.submissionId, now),
      [
        {
          $set: {
            deadlineAt: { $add: ['$deadlineAt', input.minutes * 60_000] },
            'proctor.addedMin': { $add: [{ $ifNull: ['$proctor.addedMin', 0] }, input.minutes] },
          },
        },
      ],
      { session, updatePipeline: true },
    );
    if (written.matchedCount === 0) throw nobodyRunning(input.submissionId);
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'assessment.time_added',
        entity: input.submissionId ? 'submission' : 'assessment',
        entityId: input.submissionId ?? String(assessment._id),
        offeringId: assessment.offeringId ? String(assessment.offeringId) : undefined,
        after: { minutes: input.minutes, attempts: written.modifiedCount },
      },
      session,
    );
  });
  refresh();
});

// Shown by each runner at its next beat; a runner keeps the newest PROCTOR_LIMITS.messages.
export const messageTakers = action({ input: MessageTakers, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  await limit('monitor-message', viewer.id, 30, 60_000);
  const $push = { $each: [{ text: input.text, at: new Date() }], $slice: -PROCTOR_LIMITS.messages };
  const toRunning = (session?: ClientSession) =>
    Submission.updateMany(
      running(assessment._id, input.submissionId, new Date()),
      { $push: { 'proctor.messages': $push } },
      { session },
    );
  if (!assessment.pack || input.submissionId) {
    if ((await toRunning()).matchedCount === 0) throw nobodyRunning(input.submissionId);
    return;
  }
  await mongoose.connection.transaction(async (session) => {
    await Assessment.updateOne({ _id: assessment._id }, { $push: { messages: $push } }, { session });
    await toRunning(session);
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'assessment.message',
        entity: 'assessment',
        entityId: input.assessmentId,
        offeringId: assessment.offeringId ? String(assessment.offeringId) : undefined,
        after: { text: input.text },
      },
      session,
    );
  });
  await queuePack(input.assessmentId, assessment.status, true);
});

// --- A test at the edge while it runs (M20c, EXM-06). The test keeps what was given, and the worker tells its room, which
// tells every device. Someone who began on our server, in the moment before the test was packed, gets the same here. ---

const atEdgeOnly = () => new AppError('CONFLICT', 'This test is taken here: use its list of who is writing.');

// Minutes on top of what everyone, or this student, has. A helper may give them too.
export const giveMinutes = action({ input: GiveMinutes, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId, requireMark);
  if (!assessment.pack) throw atEdgeOnly();
  const [userId] = input.to === 'one' ? await studentsNamed(input['userIds[]'], []) : [];
  const person = userId ? await Membership.findOne({ userId }, { name: 1 }).lean() : null;
  const who = person?.name ?? 'Everyone';
  const own = userId ? assessment.extraTime.find((entry) => String(entry.userId) === userId) : undefined;
  if (userId && !own && assessment.extraTime.length >= ASSESSMENT_LIMITS.extraTime) {
    throw new AppError('CONFLICT', `Extra time can go to at most ${ASSESSMENT_LIMITS.extraTime} people per test.`);
  }
  const before = (userId ? own?.minutes : assessment.minutes) ?? 0;
  const minutes = before + input.minutes;
  if (minutes > ASSESSMENT_LIMITS.extraMin) {
    const message = `${who} has ${before} extra minutes already; give at most ${ASSESSMENT_LIMITS.extraMin} in all.`;
    throw new AppError('VALIDATION', message, { minutes: [message] });
  }
  await mongoose.connection.transaction(async (session) => {
    // What it was is in the filter, so two people giving minutes at once cannot undo each other's.
    const written = userId
      ? await Assessment.updateOne(
          { _id: assessment._id, extraTime: own ? { $elemMatch: own } : { $not: { $elemMatch: { userId } } } },
          own ? { $inc: { 'extraTime.$.minutes': input.minutes } } : { $push: { extraTime: { userId, minutes } } },
          { session },
        )
      : await Assessment.updateOne(
          { _id: assessment._id, minutes: before || { $in: [0, null] } },
          { $set: { minutes } },
          { session },
        );
    if (written.matchedCount === 0) {
      throw new AppError('CONFLICT', 'Someone else gave minutes just now. Look at the page, then try again.');
    }
    await Submission.updateMany(
      { ...running(assessment._id, undefined, new Date()), ...(userId && { studentId: new Types.ObjectId(userId) }) },
      [
        {
          $set: {
            deadlineAt: { $add: ['$deadlineAt', input.minutes * 60_000] },
            ...(!userId && {
              'proctor.addedMin': { $add: [{ $ifNull: ['$proctor.addedMin', 0] }, input.minutes] },
            }),
          },
        },
      ],
      { session, updatePipeline: true },
    );
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'assessment.time_added',
        entity: 'assessment',
        entityId: input.assessmentId,
        offeringId: assessment.offeringId ? String(assessment.offeringId) : undefined,
        before: { userId: userId ?? null, minutes: before },
        after: { userId: userId ?? null, minutes },
      },
      session,
    );
  });
  await queuePack(input.assessmentId, assessment.status, true);
  refresh();
  return { message: `${who} has ${input.minutes} more ${input.minutes === 1 ? 'minute' : 'minutes'}.` };
});

// Every window open now closes now: the test's own, and a second chance someone is writing in. One still to come opens
// as it was set. A closing time that has passed stays, as it says who was late.
export const endTest = action({ input: AssessmentRef, can: 'member' }, async ({ assessmentId }, viewer) => {
  const assessment = await manageAssessment(viewer, assessmentId);
  if (!assessment.pack) throw atEdgeOnly();
  if (await Lesson.exists({ assessmentId: assessment._id })) {
    throw new AppError('CONFLICT', 'A quiz between lessons stays open as long as its course.');
  }
  const { opensAt, closesAt, chances, lateUntil = null } = assessment;
  const now = new Date();
  if (opensAt > now) throw new AppError('CONFLICT', 'It has not opened yet. Change its times instead.');
  const own = windowState({ now, opensAt, closesAt, lateUntil });
  const chance = chances.some((c) => c.opensAt <= now && now < c.closesAt);
  await mongoose.connection.transaction(async (session) => {
    const written = await Assessment.updateOne(
      { _id: assessment._id, closesAt, lateUntil },
      {
        $set: {
          endedAt: now,
          ...(own === 'open' && { closesAt: now, lateUntil: null }),
          ...(own === 'late' && { lateUntil: now }),
          ...(chance && { 'chances.$[open].closesAt': now }),
        },
      },
      {
        session,
        ...(chance && { arrayFilters: [{ 'open.opensAt': { $lte: now }, 'open.closesAt': { $gt: now } }] }),
      },
    );
    if (written.matchedCount === 0) {
      throw new AppError('CONFLICT', 'The times of this test changed meanwhile. Look at the page, then try again.');
    }
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'assessment.ended',
        entity: 'assessment',
        entityId: assessmentId,
        offeringId: assessment.offeringId ? String(assessment.offeringId) : undefined,
        before: { closesAt, lateUntil },
        after: { endedAt: now },
      },
      session,
    );
  });
  await queuePack(assessmentId, assessment.status, true);
  refresh();
});

// "End attempt": the answers saved so far are handed in now. Audited.
export const endAttempt = action({ input: SubmissionRef, can: 'member' }, async (input, viewer) => {
  await db();
  const attempt = await Submission.findById(input.submissionId, { assessmentId: 1 }).lean();
  if (!attempt) throw new AppError('NOT_FOUND', 'Attempt not found.');
  const { offeringId } = await requireManage(viewer, String(attempt.assessmentId));
  if ((await handInAttempts([input.submissionId], new Date(), 'teacher')) === 0) {
    throw nobodyRunning(input.submissionId);
  }
  await writeAudit({
    actorId: viewer.id,
    action: 'submission.ended',
    entity: 'submission',
    entityId: input.submissionId,
    offeringId: offeringId ?? undefined,
    before: { status: 'in_progress' },
    after: { endedBy: 'teacher' },
  });
  refresh();
});

// A grader waives the penalty for serious warnings, or puts it back, and the total follows. Audited and refused
// while marks are locked, like grading.
export const waivePenalty = action({ input: WaivePenalty, can: 'member' }, async (input, viewer) => {
  await db();
  const attempt = await Submission.findById(input.submissionId, {
    assessmentId: 1,
    status: 1,
    scores: 1,
    paper: 1,
    proctor: 1,
    total: 1,
    updatedAt: 1,
  }).lean();
  if (!attempt) throw new AppError('NOT_FOUND', 'Hand-in not found.');
  const { offeringId } = await requireMark(viewer, String(attempt.assessmentId));
  await assertUnlocked(offeringId);
  if (attempt.status === 'in_progress') throw new AppError('CONFLICT', 'This attempt is still running.');
  const rules = await Assessment.findById(attempt.assessmentId, { proctoring: 1, status: 1 }).lean();
  const hard = attempt.proctor?.hard ?? 0;
  if (!rules?.proctoring?.penaltyEach || hard === 0) {
    throw new AppError('VALIDATION', 'This attempt has no penalty for warnings.');
  }
  const waived = attempt.proctor?.waived ?? false;
  if (waived === input.waived) return refresh();
  const total = totalOf(attempt.paper, attempt.scores ?? {}, rules.proctoring, { hard, waived: input.waived });
  await mongoose.connection.transaction(async (session) => {
    const written = await Submission.updateOne(
      // The total is of the marks as they were read.
      { _id: attempt._id, status: { $ne: 'in_progress' }, updatedAt: attempt.updatedAt },
      { $set: { 'proctor.waived': input.waived, total } },
      { session },
    );
    if (written.matchedCount === 0) throw new AppError('CONFLICT', 'This changed meanwhile. Reload the page.');
    await writeAudit(
      {
        actorId: viewer.id,
        action: input.waived ? 'submission.penalty_waived' : 'submission.penalty_restored',
        entity: 'submission',
        entityId: String(attempt._id),
        offeringId: offeringId ?? undefined,
        before: { waived, total: attempt.total ?? null },
        after: { waived: input.waived, total },
      },
      session,
    );
  });
  if (rules.status === 'results_published') {
    await queueTestStats(String(attempt.assessmentId));
    if (offeringId) {
      await queueInternalMarks(offeringId);
      await queueAttainment(offeringId);
    }
  }
  refresh();
});

// T4: AC-M04-01, a credit course's assessment is published only when every question names a CO.
export const publishAssessment = action({ input: AssessmentRef, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  await publishAssessmentRecord(assessment, viewer.id, { notify: true });
  refresh();
});

// Only a draft is deleted; nothing refers to it yet.
export const deleteAssessment = action({ input: AssessmentRef, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  const removed = await Assessment.deleteOne({ _id: assessment._id, status: 'draft' });
  if (removed.deletedCount === 0) throw new AppError('CONFLICT', 'Only a draft can be deleted.');
  // Nobody can have joined through a draft's links (a link lets no one into a draft), so they go with it.
  await TestLink.deleteMany({ assessmentId: assessment._id });
  redirect(assessment.offeringId ? `/courses/${assessment.offeringId}/assessments` : '/tests');
});

// One try at saving a hand-in's marks; null when something else was written to it between the read and the write.
async function saveMarks(input: z.infer<typeof GradeSubmission>, viewer: Viewer) {
  const attempt = await Submission.findById(input.submissionId, {
    assessmentId: 1,
    status: 1,
    scores: 1,
    paperId: 1,
    paper: 1,
    proctor: 1,
    'lateAnswers.decision.at': 1,
    updatedAt: 1,
  }).lean();
  if (!attempt) throw new AppError('NOT_FOUND', 'Hand-in not found.');
  const { offeringId } = await requireMark(viewer, String(attempt.assessmentId));
  await assertUnlocked(offeringId);
  if (attempt.status === 'in_progress') throw new AppError('CONFLICT', 'This attempt is still running.');
  // M27 (EXM-09): the marks are for the answers the page showed.
  if (input.lateAt !== undefined && input.lateAt !== (attempt.lateAnswers?.decision?.at.getTime() ?? 0)) {
    throw new AppError(
      'CONFLICT',
      'Late answers of this hand-in were decided on meanwhile. Reload the page and mark it again.',
    );
  }
  const rules = await Assessment.findById(attempt.assessmentId, { proctoring: 1, status: 1, corrections: 1 }).lean();
  // M04b: the questions this attempt was given.
  const [paper] = await paperOf([attempt]);
  const posted = input['item[]'];
  const itemIds = paper.map((item) => String(item._id));
  if (!isPermutation(itemIds, posted)) {
    throw new AppError('CONFLICT', 'The questions changed meanwhile. Reload the page and grade again.');
  }
  const errors: Record<string, string[]> = {};
  // M27 (WRT-05): the questions somebody else has marked otherwise since the page was opened, by their numbers.
  const clashes: number[] = [];
  // An objective question answered wrongly may keep its negative marks (M04b).
  const readMarks = (raw: string, max: number, field: string, min = 0): number | null | undefined => {
    if (raw === '') return null;
    const negative = raw.startsWith('-');
    const parsed = marksInput.safeParse(negative ? raw.slice(1) : raw);
    const value = parsed.success ? (negative ? -parsed.data : parsed.data) : NaN;
    if (!parsed.success || value > max || value < min) {
      errors[field] = [`Use ${min} to ${max}.`];
      return undefined;
    }
    return roundHalfUp(value, 2);
  };
  const before = attempt.scores ?? {};
  const scores: Record<string, Score> = {};
  posted.forEach((itemId, row) => {
    const item = paper.find((i) => String(i._id) === itemId);
    if (!item) return;
    const previous = before[itemId];
    // M20b (TST-04): a question the test's correction decides is not a grader's to mark: its score stays as it is.
    if (previous && correctionFor(item, rules?.corrections)) {
      scores[itemId] = previous;
      return;
    }
    const comment = input['comment[]'][row];
    let marks: number | null | undefined;
    let criteria: { criterionId: Types.ObjectId; marks: number }[] | undefined;
    if (item.rubric && item.rubric.length > 0) {
      const given = item.rubric.map((criterion) => {
        const at = input['criterion[]'].indexOf(`${itemId}:${criterion._id}`);
        return readMarks(at < 0 ? '' : input['criterionMarks[]'][at], criterion.maxMarks, `criterion-${criterion._id}`);
      });
      if (given.some((m) => m === undefined)) return;
      const numbers = given.filter((m): m is number => typeof m === 'number');
      if (numbers.length === given.length) {
        criteria = item.rubric.map((criterion, i) => ({ criterionId: criterion._id, marks: numbers[i] }));
        marks = rubricTotal(numbers);
      } else if (numbers.length > 0) {
        errors[`marks-${itemId}`] = ['Mark every criterion, or leave them all empty.'];
        return;
      } else marks = null;
    } else {
      marks = readMarks(input['marks[]'][row], item.maxMarks, `marks-${itemId}`, -item.negativeMarks);
    }
    if (marks === undefined) return;
    // TP-09: a code question's mark left empty keeps the one its tests gave (they may have finished after the page
    // was opened).
    const byTests = marks === null && item.type === 'code' ? previous : undefined;
    const given = { marks: byTests?.marks ?? marks, criteria, comment };
    const stands = markToKeep(input['was[]'][row], given, previous);
    if (stands === 'clash') {
      clashes.push(paper.indexOf(item) + 1);
      errors[`was-${itemId}`] = ['Choose which marks count, then save again.'];
    } else if (stands === 'kept') {
      if (previous) scores[itemId] = previous;
    } else if (given.marks !== null) {
      scores[itemId] = {
        marks: given.marks,
        by: byTests?.by ?? viewer.id,
        ...(comment ? { comment } : {}),
        ...(criteria ? { criteria } : {}),
      };
    } else if (comment) errors[`marks-${itemId}`] = ['Give marks to go with the comment.'];
  });
  if (clashes.length > 0) {
    const [which, them] = clashes.length === 1 ? ['question', 'it'] : ['questions', 'them'];
    throw new AppError(
      'CONFLICT',
      `The marks of ${which} ${clashes.toSorted((a, b) => a - b).join(', ')} changed while you had ${them} open. Nothing is saved yet.`,
      errors,
    );
  }
  if (Object.keys(errors).length > 0) throw new AppError('VALIDATION', 'Please correct the highlighted marks.', errors);
  const changed = itemIds.filter((id) => scoreStamp(before[id]) !== scoreStamp(scores[id]));
  if (changed.length > 0) {
    const total = totalOf(paper, scores, rules?.proctoring, attempt.proctor);
    const now = new Date();
    const done = await mongoose.connection.transaction(async (session) => {
      const written = await Submission.updateOne(
        { _id: attempt._id, status: { $ne: 'in_progress' }, updatedAt: attempt.updatedAt },
        {
          $set: {
            scores,
            total,
            status: total === null ? 'submitted' : 'graded',
            ...(total === null ? {} : { gradedAt: now, gradedBy: viewer.id }),
          },
        },
        { session },
      );
      if (written.matchedCount === 0) return false;
      // Marks only, never answers or comments.
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'submission.graded',
          entity: 'submission',
          entityId: String(attempt._id),
          offeringId: offeringId ?? undefined,
          before: Object.fromEntries(changed.map((id) => [id, before[id]?.marks ?? null])),
          after: Object.fromEntries(changed.map((id) => [id, scores[id]?.marks ?? null])),
        },
        session,
      );
      return true;
    });
    if (!done) return null;
  }
  return { attempt, offeringId, regraded: changed.length > 0 && rules?.status === 'results_published' };
}

// T6: marks per question (a rubric question's are its criteria), comments, and overrides of the automatic marks. Every
// change is audited with each question's marks before and after (AC-M04-07); regrading after publication is allowed.
// M27 (WRT-05): marks that somebody else has given since the page was opened are replaced only by a marker who has seen
// them: until then nothing is saved.
export const gradeSubmission = action({ input: GradeSubmission, can: 'member' }, async (input, viewer) => {
  await db();
  let saved = await saveMarks(input, viewer);
  for (let round = 1; !saved && round < 3; round++) saved = await saveMarks(input, viewer);
  if (!saved) throw new AppError('CONFLICT', 'This hand-in is being changed right now. Press Save marks again.');
  const { attempt, offeringId, regraded } = saved;
  // TP-11, M06, M09: marks changed after the results went out, so the ranks, the internal marks and attainment follow.
  if (regraded) {
    await queueTestStats(String(attempt.assessmentId));
    if (offeringId) {
      await queueInternalMarks(offeringId);
      await queueAttainment(offeringId);
    }
  }
  if (input.then === 'next') {
    // M04 decision 5: the next hand-in waiting for marks, else back to the list.
    const next = await Submission.findOne(
      { assessmentId: attempt.assessmentId, status: 'submitted', _id: { $ne: attempt._id } },
      { _id: 1 },
    )
      .sort({ submittedAt: 1, _id: 1 })
      .lean();
    const list = `${assessmentPath(offeringId, String(attempt.assessmentId))}/grade`;
    redirect(next ? `${list}/${next._id}?edit=1` : list);
  }
  refresh();
});

// Long answers are cut, so one hand-in stays one request of bounded size.
const ANSWER_CHARS = 6000;
const textOf = (doc: unknown) => {
  const parsed = RichTextDoc.safeParse(doc);
  return parsed.success ? plainText(parsed.data) : '';
};

// TP-10 (Q-56, Aniket 28 Oct 2026): marks the AI suggests for one hand-in's written and code answers, each with a reason.
// Nothing is stored and no mark changes: the grader accepts a suggestion into the mark box and saves the form, which
// `gradeSubmission` checks and audits as always. Sent: the questions, model answers, criteria and the answers' text,
// never the student's name, roll number or email. A suggestion outside the question's marks is dropped.
export const suggestMarks = action({ input: SuggestMarks, can: 'member', module: 'ai' }, async (input, viewer) => {
  await db();
  const attempt = await Submission.findById(input.submissionId, {
    assessmentId: 1,
    status: 1,
    paperId: 1,
    paper: 1,
    answers: 1,
    results: 1,
  }).lean();
  if (!attempt) throw new AppError('NOT_FOUND', 'Hand-in not found.');
  const { offeringId } = await requireMark(viewer, String(attempt.assessmentId));
  await assertUnlocked(offeringId);
  if (attempt.status === 'in_progress') throw new AppError('CONFLICT', 'This attempt is still running.');
  if (!aiConfigured()) throw new AppError('CONFLICT', 'AI suggestions are not set up.');
  const [paper] = await paperOf([attempt]);
  const asked = paper.flatMap((item, i) => {
    const stored = attempt.answers?.[String(item._id)];
    const answer =
      item.type === 'text' ? textOf(stored?.text) : item.type === 'code' ? (stored?.code?.source ?? '') : '';
    if (answer.trim() === '') return [];
    const results = attempt.results.filter((r) => r.itemId.equals(item._id));
    return [
      {
        item,
        question: {
          n: i + 1,
          prompt: textOf(item.prompt),
          maxMarks: item.maxMarks,
          modelAnswer: textOf(item.explanation),
          criteria: (item.rubric ?? []).map((c) => ({ criterion: c.criterion, maxMarks: c.maxMarks })),
          answer: (item.type === 'code' ? `(${stored?.code?.language ?? 'code'})\n${answer}` : answer).slice(
            0,
            ANSWER_CHARS,
          ),
          tests:
            item.type === 'code' && results.length > 0
              ? { passed: results.filter((r) => r.status === 'accepted').length, total: results.length }
              : null,
        },
      },
    ];
  });
  if (asked.length === 0)
    throw new AppError('CONFLICT', 'There is no written or code answer here to suggest marks for.');
  await limit('ai-marks', viewer.id, 120, 60 * 60_000);
  const answers = (await askMarks({ questions: asked.map((a) => a.question) })) ?? [];
  const byNumber = new Map(asked.map((a) => [a.question.n, a.item]));
  const seen = new Set<number>();
  return answers.flatMap((suggestion) => {
    const item = byNumber.get(suggestion.question);
    if (!item || seen.has(suggestion.question)) return [];
    seen.add(suggestion.question);
    const rubric = item.rubric ?? [];
    const reason = suggestion.reason.trim().slice(0, 300);
    const base = { itemId: String(item._id), n: suggestion.question, maxMarks: item.maxMarks, reason };
    if (rubric.length > 0) {
      const given = suggestion.criteria;
      if (given.length !== rubric.length || given.some((m, i) => !(m >= 0 && m <= rubric[i].maxMarks))) return [];
      const criteria = rubric.map((c, i) => ({ id: String(c._id), marks: roundHalfUp(given[i], 2) }));
      return [{ ...base, marks: rubricTotal(criteria.map((c) => c.marks)), criteria }];
    }
    if (!(suggestion.marks >= 0 && suggestion.marks <= item.maxMarks)) return [];
    return [{ ...base, marks: roundHalfUp(suggestion.marks, 2), criteria: [] }];
  });
});

// TP-11: when the results go out and what they show — answers, explanations, a leaderboard and the
// recommendation bands. They change no mark, so they may change at any time; whoever saves an automatic release is
// the one the audit log names when it publishes the results.
export const saveResultRules = action({ input: SaveResultRules, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  await requireLead(viewer, assessment);
  const { release, showAnswers, showExplanations, leaderboard, certificateFromPct, bands } = input;
  const results = { release, showAnswers, showExplanations, leaderboard, certificateFromPct, bands, setBy: viewer.id };
  await Assessment.updateOne({ _id: assessment._id }, { $set: { results } });
  refresh();
});

// TP-11: "Work them out again" on the results page — ranks, analysis and similar answers (the testStats job).
export const refreshResults = action({ input: AssessmentRef, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  await queueTestStats(String(assessment._id));
});

// TP-12: ask the worker to make a file from a test's results. The staff's Excel export and reports PDF (a head of
// department's too: they read the results) once anyone has handed in; a taker's scorecard once their result shows, and
// their certificate when it reaches the test's threshold. Asking again makes it anew.
export const requestTestFile = action({ input: RequestTestFile, can: 'member' }, async (input, viewer) => {
  const { access } = await assessmentAccess(viewer, input.assessmentId);
  await db();
  const test = await Assessment.findById(input.assessmentId, {
    status: 1,
    attemptPolicy: 1,
    maxMarks: 1,
    results: 1,
  }).lean();
  if (!test) throw new AppError('NOT_FOUND', 'Assessment not found.');
  let submissionId: Types.ObjectId | null = null;
  if (input.kind === 'results_xlsx' || input.kind === 'reports_pdf') {
    if (access === 'take') throw new AppError('FORBIDDEN', 'Only the test’s teachers export its results.');
    if (!(await Submission.exists({ assessmentId: test._id, status: { $in: ['submitted', 'graded'] } }))) {
      throw new AppError('CONFLICT', 'Nobody has handed in yet.');
    }
  } else {
    if (access !== 'take') throw new AppError('FORBIDDEN', 'Scorecards and certificates are for the people taking it.');
    const rules = rulesOf(test);
    const mine = await Submission.find(
      { assessmentId: test._id, studentId: viewer.id },
      { attemptNo: 1, status: 1, total: 1 },
    ).lean();
    const counted = countedAttempt(mine, test.attemptPolicy);
    if (!counted || (test.status !== 'results_published' && rules.release !== 'instant')) {
      throw new AppError('CONFLICT', 'Your result is not out yet.');
    }
    const pct = test.maxMarks > 0 ? roundHalfUp((100 * counted.total) / test.maxMarks, 2) : 0;
    if (input.kind === 'certificate' && !earnsCertificate(pct, rules.certificateFromPct)) {
      throw new AppError('FORBIDDEN', 'This result does not earn a certificate.');
    }
    submissionId = counted._id;
  }
  await limit('test-file', viewer.id, 10, 60 * 60_000);
  const requestedAt = new Date();
  const file = await TestFile.findOneAndUpdate(
    { assessmentId: test._id, kind: input.kind, submissionId },
    { $set: { status: 'making', requestedAt, requestedBy: viewer.id } },
    { upsert: true, returnDocument: 'after', projection: { _id: 1 } },
  ).lean();
  if (!file) throw new Error('The file request was not saved.');
  await queueTestFile(String(file._id), requestedAt);
  refreshPage();
});

// TP-09: a grader's "Run the tests again" — the code questions of a handed-in attempt are run on every test and
// marked anew by the gradeCode job (marks a grader gave stay). Audited, as marks may change; refused while marks are
// locked.
export const rerunCode = action({ input: SubmissionRef, can: 'member' }, async (input, viewer) => {
  await db();
  const attempt = await Submission.findById(input.submissionId, {
    assessmentId: 1,
    status: 1,
    paperId: 1,
    paper: 1,
  }).lean();
  if (!attempt) throw new AppError('NOT_FOUND', 'Hand-in not found.');
  const { offeringId } = await requireMark(viewer, String(attempt.assessmentId));
  await assertUnlocked(offeringId);
  if (attempt.status === 'in_progress') throw new AppError('CONFLICT', 'This attempt is still running.');
  const [paper] = await paperOf([attempt]);
  if (!paper.some((item) => item.type === 'code')) {
    throw new AppError('VALIDATION', 'This attempt has no code questions.');
  }
  await queueGradeCode(input.submissionId, true);
  await writeAudit({
    actorId: viewer.id,
    action: 'submission.code_rerun',
    entity: 'submission',
    entityId: input.submissionId,
    offeringId: offeringId ?? undefined,
  });
  refresh();
});

// T6: AC-M04-06. Results go out once the window has closed (A-103) and every hand-in is marked; attempts still
// running have expired by then and are handed in first. Only students who handed something in are told.
export const publishResults = action({ input: AssessmentRef, can: 'member' }, async (input, viewer) => {
  const assessment = await manageAssessment(viewer, input.assessmentId);
  await requireLead(viewer, assessment);
  await assertUnlocked(assessment.offeringId);
  if (assessment.status === 'draft') throw new AppError('CONFLICT', 'Publish the assessment first.');
  if (assessment.status === 'results_published') throw new AppError('CONFLICT', 'Results are already published.');
  const now = new Date();
  const state = windowState({
    now,
    opensAt: assessment.opensAt,
    closesAt: assessment.closesAt,
    lateUntil: assessment.lateUntil ?? null,
  });
  if (state !== 'closed') {
    throw new AppError(
      'CLOSED',
      `Results can be published after it closes on ${formatDateTime(assessment.lateUntil ?? assessment.closesAt)}.`,
    );
  }
  const running = await Submission.find({ assessmentId: assessment._id, status: 'in_progress' }, { _id: 1 }).lean();
  await handInAttempts(
    running.map((s) => String(s._id)),
    now,
  );
  // M20c: a sitting at the edge is no attempt here until its sheet is brought in.
  const out = await sittingsOut(assessment);
  if (out > 0) {
    throw new AppError(
      'CONFLICT',
      `${out} student${out === 1 ? ' is' : 's are'} still taking it, or their answers are on their way. Try again in a few minutes.`,
    );
  }
  const ungraded = await Submission.countDocuments({ assessmentId: assessment._id, status: 'submitted' });
  if (ungraded > 0) {
    throw new AppError(
      'VALIDATION',
      `${ungraded} submission${ungraded === 1 ? '' : 's'} still need${ungraded === 1 ? 's' : ''} grading.`,
    );
  }
  if (!(await releaseResults(assessment, viewer.id, now))) {
    throw new AppError('CONFLICT', 'Results are already published.');
  }
  refresh();
});
