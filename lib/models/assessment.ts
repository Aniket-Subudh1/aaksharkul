import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import {
  ASSESSMENT_LIMITS,
  ASSESSMENT_MODES,
  ASSESSMENT_STATUSES,
  ATTEMPT_POLICIES,
  CORRECTION_KINDS,
  DIFFICULTIES,
  DRAW_FROM,
  ITEM_TYPES,
  PROCTOR_LIMITS,
  LATE_RULES,
  RELEASE_RULES,
  RESULT_LIMITS,
} from '@/lib/schemas/assessment';
import { LANGUAGE_CODES } from '@/lib/schemas/languages';
import { BLOOM_LEVELS } from '@/lib/schemas/structure';

const optionSchema = new Schema({
  text: { type: String, required: true, trim: true, maxlength: ASSESSMENT_LIMITS.optionText },
  // M27, in a paper's copy of the question: it stays last when the options are shuffled ("None of the above").
  pin: { type: Boolean },
});

const criterionSchema = new Schema({
  criterion: { type: String, required: true, trim: true, maxlength: ASSESSMENT_LIMITS.criterion },
  maxMarks: { type: Number, required: true, min: 0.01, max: 1000 },
});

// The key of an objective question. It never reaches a student's browser: toStudentAssessment leaves it out.
// mcq: optionId · msq: optionIds (a set) · ordering: optionIds (the right order) · numeric: value ± tolerance ·
// true_false: truth. Fill-in-the-blank keys are `blanks`, matching keys are `pairs` themselves.
const answerKeySchema = new Schema(
  {
    optionId: { type: Schema.Types.ObjectId },
    optionIds: { type: [Schema.Types.ObjectId], default: undefined },
    value: { type: Number },
    tolerance: { type: Number, min: 0 },
    truth: { type: Boolean },
  },
  { _id: false },
);

const blankSchema = new Schema({
  accepted: { type: [{ type: String, trim: true, maxlength: ASSESSMENT_LIMITS.blankText }], required: true },
});

// `_id` names the left side and `rightId` the right one, so a page can list both without saying which go together.
const pairSchema = new Schema({
  rightId: { type: Schema.Types.ObjectId, required: true },
  left: { type: String, required: true, trim: true, maxlength: ASSESSMENT_LIMITS.pairText },
  right: { type: String, required: true, trim: true, maxlength: ASSESSMENT_LIMITS.pairText },
});

const testCaseSchema = new Schema({
  input: { type: String, maxlength: ASSESSMENT_LIMITS.caseText, default: '' },
  expected: { type: String, required: true, maxlength: ASSESSMENT_LIMITS.caseText },
  hidden: { type: Boolean, required: true },
  weight: { type: Number, required: true, min: 1, max: 10 },
});

// TP-09: a code question's languages, a starter for each, its limits and its tests. Hidden tests never reach
// a student (toStudentItem); every test is run when the attempt is graded.
const codeSchema = new Schema(
  {
    languages: { type: [{ type: String, maxlength: 20 }], required: true },
    starter: {
      type: [
        {
          _id: false,
          language: { type: String, required: true, maxlength: 20 },
          source: { type: String, required: true, maxlength: ASSESSMENT_LIMITS.starter },
        },
      ],
      default: [],
    },
    timeLimitSec: { type: Number, required: true, min: 1, max: 10 },
    memoryKb: { type: Number, required: true, min: 64_000, max: 512_000 },
    // Runs of the visible tests a student may make on this question in one attempt.
    runLimit: { type: Number, required: true, min: 1, max: ASSESSMENT_LIMITS.runLimit },
    // M20d, read for SQL only: whether the rows of an answer must come in the expected order.
    rowOrder: { type: Boolean, default: false },
    // Its own schema: an inline one would take the parent's `_id: false`, and results name each test by its id.
    testCases: { type: [testCaseSchema], required: true },
  },
  { _id: false },
);

// M23 (INS-07): the same question in a second language. `first` names the language of the question's own text. The key,
// the marks and the marking stay the question's: an option and a pair are named by their ids. A blank's accepted answers
// are one list, in both languages.
const secondSchema = new Schema(
  {
    first: { type: String, enum: LANGUAGE_CODES, required: true },
    language: { type: String, enum: LANGUAGE_CODES, required: true },
    prompt: { type: Schema.Types.Mixed, required: true },
    explanation: { type: Schema.Types.Mixed, default: null },
    options: {
      type: [
        {
          _id: false,
          optionId: { type: Schema.Types.ObjectId, required: true },
          text: { type: String, required: true, trim: true, maxlength: ASSESSMENT_LIMITS.optionText },
        },
      ],
      default: undefined,
    },
    template: { type: String, maxlength: ASSESSMENT_LIMITS.template, default: undefined },
    pairs: {
      type: [
        {
          _id: false,
          pairId: { type: Schema.Types.ObjectId, required: true },
          left: { type: String, required: true, trim: true, maxlength: ASSESSMENT_LIMITS.pairText },
          right: { type: String, required: true, trim: true, maxlength: ASSESSMENT_LIMITS.pairText },
        },
      ],
      default: undefined,
    },
  },
  { _id: false },
);

// One question, as an assessment holds it, as the bank holds it (lib/models/bank-item.ts) and as an attempt's paper
// keeps a copy of it (lib/models/submission.ts).
export const itemDefinition = {
  type: { type: String, enum: ITEM_TYPES, required: true },
  prompt: { type: Schema.Types.Mixed, required: true },
  maxMarks: { type: Number, required: true, min: 0.01, max: 1000 },
  // CPP-05/06: at least one for a credit course; each is one of the course's COs (deleteCo refuses one in use).
  coIds: { type: [Schema.Types.ObjectId], default: [] },
  bloomLevel: { type: String, enum: BLOOM_LEVELS, default: null },
  // M04b (TP-05, TP-06)
  difficulty: { type: String, enum: DIFFICULTIES, default: null },
  topic: { type: String, trim: true, lowercase: true, maxlength: ASSESSMENT_LIMITS.topic, default: null },
  negativeMarks: { type: Number, min: 0, max: 1000, default: 0 },
  partialCredit: { type: Boolean, default: false },
  explanation: { type: Schema.Types.Mixed, default: null },
  options: { type: [optionSchema], default: undefined },
  answer: { type: answerKeySchema, default: undefined },
  rubric: { type: [criterionSchema], default: undefined },
  // fill_blank: the sentence with ___ for each blank, and what each blank accepts.
  template: { type: String, maxlength: ASSESSMENT_LIMITS.template, default: undefined },
  blanks: { type: [blankSchema], default: undefined },
  // matching: each pair is a left side and its right side; the runner shuffles the right sides.
  pairs: { type: [pairSchema], default: undefined },
  code: { type: codeSchema, default: undefined },
  second: { type: secondSchema, default: undefined },
};

const itemSchema = new Schema({
  ...itemDefinition,
  // M04b: the section it belongs to; null while the assessment has no sections.
  sectionId: { type: Schema.Types.ObjectId, default: null },
  // TP-10: written by the AI and not yet saved by a teacher in its dialog; the test cannot be published meanwhile.
  aiDraft: { type: Boolean, default: false },
});

// M04b (TP-05, TP-06): a part of the test with its own clock and order rule, a passage shown beside its questions, and
// questions drawn from the bank for each attempt (`draw`, each worth `marksEach`).
const sectionSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: ASSESSMENT_LIMITS.sectionTitle },
  durationMin: { type: Number, min: 1, max: 600, default: null },
  // "No going back": once left it closes, and nothing after it opens until it is left.
  locked: { type: Boolean, required: true, default: false },
  passage: { type: Schema.Types.Mixed, default: null },
  draw: {
    type: new Schema(
      {
        count: { type: Number, required: true, min: 1, max: ASSESSMENT_LIMITS.items },
        // Percent of `count` per level; all 0 means any level.
        easy: { type: Number, required: true, min: 0, max: 100, default: 0 },
        medium: { type: Number, required: true, min: 0, max: 100, default: 0 },
        hard: { type: Number, required: true, min: 0, max: 100, default: 0 },
        coIds: { type: [Schema.Types.ObjectId], default: [] },
        topics: { type: [String], default: [] },
        marksEach: { type: Number, required: true, min: 0.01, max: 1000 },
        negativeEach: { type: Number, required: true, min: 0, max: 1000, default: 0 },
        // M20b (TST-03): the course's or the owners' bank, or the workspace's shared one.
        from: { type: String, enum: DRAW_FROM, required: true, default: 'own' },
      },
      { _id: false },
    ),
    default: null,
  },
});

// M20b (TST-02): who a standalone test or a series is given to without a link. `everyone` is every active member with
// the Student role; at most ASSESSMENT_LIMITS.givenGroups groups, and since M23 (INS-05) givenBatches runs of courses,
// for whoever is enrolled in one. People chosen by name are rows of `testgrants`.
export const givenToDefinition = {
  type: new Schema(
    {
      everyone: { type: Boolean, required: true, default: false },
      groupIds: { type: [Schema.Types.ObjectId], default: [] },
      batchIds: { type: [Schema.Types.ObjectId], default: [] },
    },
    { _id: false },
  ),
  default: () => ({}),
};

// M20b (TST-04): a question's marking put right after the test was taken. The question itself never changes
// (`questionsFixed`): marking reads the correction beside it (lib/domain/corrections.ts). `itemId` is the test's
// question, or the bank's for a drawn one; one correction a question.
const correctionSchema = new Schema({
  itemId: { type: Schema.Types.ObjectId, required: true },
  kind: { type: String, enum: CORRECTION_KINDS, required: true },
  // `answer` only: the new key, in the fields the marking reads a key from.
  answer: { type: answerKeySchema, default: undefined },
  blanks: {
    type: [{ _id: false, accepted: { type: [{ type: String, trim: true, maxlength: ASSESSMENT_LIMITS.blankText }] } }],
    default: undefined,
  },
  pairs: {
    type: [
      {
        _id: false,
        id: { type: Schema.Types.ObjectId, required: true },
        rightId: { type: Schema.Types.ObjectId, required: true },
      },
    ],
    default: undefined,
  },
  // A single choice: the options that are right besides `answer.optionId`.
  accept: { type: [Schema.Types.ObjectId], default: undefined },
  // Shown to the students whose marks it changed.
  reason: { type: String, required: true, trim: true, maxlength: ASSESSMENT_LIMITS.reason },
  by: { type: Schema.Types.ObjectId, required: true },
  at: { type: Date, required: true },
});

// M20b (TST-06): one more attempt for the people and groups named, in a window of its own.
const chanceSchema = new Schema({
  userIds: { type: [Schema.Types.ObjectId], default: [] },
  groupIds: { type: [Schema.Types.ObjectId], default: [] },
  opensAt: { type: Date, required: true },
  closesAt: { type: Date, required: true },
  reason: { type: String, trim: true, maxlength: ASSESSMENT_LIMITS.reason, default: '' },
  by: { type: Schema.Types.ObjectId, required: true },
  at: { type: Date, required: true },
});

const assessmentSchema = new Schema(
  {
    workspaceId: workspaceKey,
    // Null for a standalone test (M04b, TP-02): it belongs to `ownerIds` and never feeds CE or attainment.
    offeringId: { type: Schema.Types.ObjectId, default: null },
    ownerIds: { type: [Schema.Types.ObjectId], default: [] },
    // M20b, a standalone test only: who takes it (TST-02), and the staff who watch and mark it without managing it
    // (TST-03; at most ASSESSMENT_LIMITS.helpers).
    givenTo: givenToDefinition,
    helperIds: { type: [Schema.Types.ObjectId], default: [] },
    mode: { type: String, enum: ASSESSMENT_MODES, required: true },
    // M06: the part of its class's marks that its results count toward, by its key; null is not counted.
    countsToward: { type: String, maxlength: 24, default: null },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    instructions: { type: Schema.Types.Mixed },
    items: { type: [itemSchema], default: [] },
    // At most ASSESSMENT_LIMITS.sections; empty means one part holding every question.
    sections: { type: [sectionSchema], default: [] },
    // Σ items.maxMarks + Σ sections' draw.count × marksEach, kept with every change to the questions and sections;
    // a question a correction left out is not counted (M20b).
    maxMarks: { type: Number, required: true, default: 0 },
    // M20b: at most ASSESSMENT_LIMITS.corrections and ASSESSMENT_LIMITS.chances.
    corrections: { type: [correctionSchema], default: [] },
    chances: { type: [chanceSchema], default: [] },
    opensAt: { type: Date, required: true },
    closesAt: { type: Date, required: true },
    lateUntil: { type: Date, default: null },
    durationMin: { type: Number, min: 1, max: 600, default: null },
    attemptsAllowed: { type: Number, required: true, min: 1, max: 10, default: 1 },
    attemptPolicy: { type: String, enum: ATTEMPT_POLICIES, required: true, default: 'best' },
    shuffleItems: { type: Boolean, required: true, default: false },
    shuffleOptions: { type: Boolean, required: true, default: false },
    // M27 (EXM-09): whether answers that came after the end count by themselves (`lateRule`).
    lateAnswers: { type: String, enum: LATE_RULES, required: true, default: 'ask' },
    // TP-07: extra minutes for named people (at most ASSESSMENT_LIMITS.extraTime), read when an attempt starts.
    extraTime: {
      type: [
        {
          _id: false,
          userId: { type: Schema.Types.ObjectId, required: true },
          minutes: { type: Number, required: true, min: 1, max: ASSESSMENT_LIMITS.extraMin },
        },
      ],
      default: [],
    },
    // M20c (EXM-06), for a test taken at the edge: the extra minutes everyone has in all, when it was last ended for
    // everyone, and the last PROCTOR_LIMITS.messages the teacher sent to all who take it.
    minutes: { type: Number, min: 0, max: ASSESSMENT_LIMITS.extraMin, default: 0 },
    endedAt: { type: Date, default: null },
    messages: {
      type: [
        {
          _id: false,
          text: { type: String, required: true, maxlength: PROCTOR_LIMITS.message },
          at: { type: Date, required: true },
        },
      ],
      default: [],
    },
    // TP-08: null when the test is not proctored. Fixed once anyone has started, like the other settings.
    proctoring: {
      type: new Schema(
        {
          fullscreen: { type: Boolean, required: true, default: false },
          // Camera snapshots every `snapshotEverySec`, at most PROCTOR_LIMITS.snapshots an attempt.
          camera: { type: Boolean, required: true, default: false },
          snapshotEverySec: { type: Number, required: true, min: 30, max: 600, default: 60 },
          blockCopy: { type: Boolean, required: true, default: false },
          // The serious warning that hands an attempt in; 0 records them only.
          hardLimit: { type: Number, required: true, min: 0, max: PROCTOR_LIMITS.hardLimit, default: 3 },
          // Marks taken off the total for each serious warning (0: none); a grader may waive it.
          penaltyEach: { type: Number, required: true, min: 0, max: 1000, default: 0 },
        },
        { _id: false },
      ),
      default: null,
    },
    // TP-11: when results go out and what they show. `setBy` chose the rule, and is the actor the audit log
    // names when the rule publishes them.
    results: {
      type: new Schema(
        {
          release: { type: String, enum: RELEASE_RULES, required: true, default: 'manual' },
          showAnswers: { type: Boolean, required: true, default: false },
          showExplanations: { type: Boolean, required: true, default: false },
          leaderboard: { type: Boolean, required: true, default: false },
          // TP-12: certificates for counted attempts at or above this percentage; null gives none.
          certificateFromPct: { type: Number, min: 0, max: 100, default: null },
          // Highest first; the first a percentage reaches is its band ("Recommended").
          bands: {
            type: [
              {
                _id: false,
                label: { type: String, required: true, maxlength: RESULT_LIMITS.bandLabel },
                minPct: { type: Number, required: true, min: 0, max: 100 },
              },
            ],
            default: [],
          },
          setBy: { type: Schema.Types.ObjectId, default: null },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    // M20c (EXM-01): the paper as it was last packed for the edge, where the test is then taken: the hash of what the
    // locked pack holds, which names its file, and the pack's size; and the hash of the pool its sections draw from.
    // Null for a test that is taken through our server. Written by the worker once the test's room is open. `settledAt`:
    // the test is over and every sheet handed in at the edge is an attempt here; until then its results wait.
    pack: {
      type: new Schema(
        {
          sha256: { type: String, required: true },
          bytes: { type: Number, required: true },
          // M27 (EXM-10): the size of the same pack squeezed, a file of its own; none before M27.
          small: { type: Number, default: null },
          pool: { type: String, default: null },
          // M27: the name of the key its papers and attempts' ids are made with (`paperKeyName`); none before M27.
          keyName: { type: String, default: null },
          packedAt: { type: Date, required: true },
          settledAt: { type: Date, default: null },
        },
        { _id: false },
      ),
      default: null,
    },
    // When the nightly clean-up deleted the last of this test's camera snapshots; until then it is looked at each night.
    snapshotsDeletedAt: { type: Date, default: null },
    // Open or closed is derived from the dates and now (windowState, lib/domain/attempts.ts).
    status: { type: String, enum: ASSESSMENT_STATUSES, required: true, default: 'draft' },
    publishedAt: { type: Date },
    resultsPublishedAt: { type: Date },
    // Set when the 24-hour reminder was sent (the hourly sweep, M04 T8).
    dueNotifiedAt: { type: Date, default: null },
    // M20b (TST-08): set when the notice of the day before was sent (the same sweep, at six in the evening).
    reminderSentAt: { type: Date, default: null },
    // M23 (INS-06): when those who can take it were told that it opened; cleared when its opening moves.
    openNotifiedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true },
);

tenantScoped(assessmentSchema);
assessmentSchema.index({ offeringId: 1, status: 1, closesAt: 1 });
assessmentSchema.index({ offeringId: 1, mode: 1 });
assessmentSchema.index({ status: 1, closesAt: 1 });
// M23 (INS-06): the tests that just opened and those that open on a day, in every workspace.
assessmentSchema.index({ status: 1, opensAt: 1 });
// deleteCo asks whether any question is tagged with the CO.
assessmentSchema.index({ 'items.coIds': 1 });
// The Tests page: a member of staff's standalone tests, the latest closing first (M04b). An admin's list of every
// standalone test uses { offeringId, status, closesAt } with offeringId null.
assessmentSchema.index({ ownerIds: 1, closesAt: -1, _id: -1 });
// The hourly sweep's tests whose results go out by themselves once closed (TP-11).
assessmentSchema.index({ 'results.release': 1, status: 1, closesAt: 1 });
// The nightly clean-up's tests with camera snapshots (`pastFiles`, lib/data/past-files.ts).
assessmentSchema.index({ 'proctoring.camera': 1, snapshotsDeletedAt: 1, resultsPublishedAt: 1 });
// M20b (TST-02, TST-03): the tests a student may take without a link, by what gave them, and a helper's tests; then
// every standalone test of the workspace (`offeringId` null), for whoever has `tests.manage`. The latest closing first.
// A student's list asks for the first ones and the chances at once, in one "or", which reads no index at all when one of
// its parts has only a partial one.
assessmentSchema.index(
  { workspaceId: 1, 'givenTo.everyone': 1, closesAt: -1 },
  { name: 'workspaceId_1_givenTo.everyone_1_closesAt_-1_all' },
);
assessmentSchema.index({ workspaceId: 1, 'givenTo.groupIds': 1, closesAt: -1 });
assessmentSchema.index({ workspaceId: 1, 'givenTo.batchIds': 1, closesAt: -1 });
assessmentSchema.index({ workspaceId: 1, helperIds: 1, closesAt: -1 });
assessmentSchema.index({ workspaceId: 1, offeringId: 1, closesAt: -1 });
// M20b (TST-06): the tests someone has a second chance at, by name or by one of their groups.
assessmentSchema.index({ workspaceId: 1, 'chances.userIds': 1 });
assessmentSchema.index({ workspaceId: 1, 'chances.groupIds': 1 });
// M20c (EXM-05): the tests whose hand-ins from the edge are still to come, in every workspace, asked every few seconds.
assessmentSchema.index(
  { 'pack.settledAt': 1, opensAt: 1 },
  { partialFilterExpression: { 'pack.sha256': { $gt: '' } }, name: 'pack_awaited' },
);

export type AssessmentDoc = InferSchemaType<typeof assessmentSchema>;
export const Assessment: Model<AssessmentDoc> =
  mongoose.models.Assessment ?? mongoose.model('Assessment', assessmentSchema);
