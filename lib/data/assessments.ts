import 'server-only';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { cacheLife, cacheTag } from 'next/cache';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import mongoose, { Types, type QueryFilter } from 'mongoose';
import {
  type AssessmentAccess,
  assessmentAccess,
  enrolledOfferingIds,
  instructs,
  leads,
  learnsIn,
  offeringAccess,
  givenToViewer,
} from '@/lib/auth/access';
import { writeAudit } from '@/lib/audit';
import { hasModule, requireModule, viewerHas } from '@/lib/auth/modules';
import { cacheTags } from '@/lib/cache-tags';
import { withWorkspace, workspaceInScope } from '@/lib/tenancy';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { correctionFor, extraMinOf, SAVE_GRACE_MS, totalOf, windowsOf } from '@/lib/data/attempts';
import { marksLocked, WAITING, withLate } from '@/lib/data/late-answers';
import {
  bankTopics,
  readPapers,
  sectionPools,
  shortfallMessages,
  storeOwnPaper,
  withPapers,
  type PaperPlan,
  type PaperReader,
  type StoredPaper,
} from '@/lib/data/papers';
import { toStudentItem, type AnyItem, type SecondText, type StudentItem } from '@/lib/data/questions';
import { correctText, figuresOf, givenText, rulesOf, type ResultFigures, type ResultRules } from '@/lib/data/results';
import { getSettings } from '@/lib/data/settings';
import { awaitsSittings, countArrived, readPack, sittingsNow } from '@/lib/data/sittings';
import { escapeRegex } from '@/lib/data/courses';
import { asPerson, countTakers } from '@/lib/data/members';
import { queuePack, queuePublished, queueTestGiven } from '@/lib/queue';
import { db } from '@/lib/db';
import { rubricTotal, scoreStamp } from '@/lib/domain/grading';
import { markingOf, partChoices, testParts } from '@/lib/domain/marking';
import { openOn } from '@/lib/domain/membership';
import { AppError } from '@/lib/errors';
import { formatBytes } from '@/lib/format';
import { aiConfigured } from '@/lib/integrations/ai';
import { hasEdge } from '@/lib/integrations/edge';
import {
  countedAttempt,
  countedScore,
  endedIn,
  lengthened,
  sectionOpen,
  sectionStanding,
  standing,
  startCheck,
  windowState,
  type StartCheck,
  type WindowState,
} from '@/lib/domain/attempts';
import { paperWeight, sitsAtEdge } from '@/lib/domain/pack';
import { distinctPapers } from '@/lib/domain/papers';
import { pageAcross } from '@/lib/domain/pages';
import { difficultyLabel, discriminationLabel } from '@/lib/domain/results';
import { docOf } from '@/lib/domain/rich-text';
import { languageNames } from '@/lib/domain/runner';
import { GAP_MS, proctorPenalty } from '@/lib/domain/proctoring';
import { testProblems, type Problem } from '@/lib/domain/questions';
import { roundHalfUp } from '@/lib/domain/round';
import { contactOf } from '@/lib/domain/student-id';
import { earnsCertificate } from '@/lib/domain/test-files';
import { assessmentPath } from '@/lib/domain/test-links';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { Membership } from '@/lib/models/membership';
import { Offering, type OfferingDoc } from '@/lib/models/offering';
import { Submission, type SubmissionDoc } from '@/lib/models/submission';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { TestFile, type TestFileDoc } from '@/lib/models/test-file';
import { TestStats } from '@/lib/models/test-stats';
import { User } from '@/lib/models/user';
import {
  ASSESSMENT_LIMITS,
  RECORD_MODES,
  type AssessmentMode,
  type CorrectionKind,
  type AssessmentState,
  type AttemptPolicy,
  type Difficulty,
  type DrawFrom,
  type ItemType,
  type LateRule,
  type ProctorEvent,
  type RunStatus,
  type TestFileKind,
  STAFF_FILE_KINDS,
} from '@/lib/schemas/assessment';
import { pageSize, type RichTextDoc } from '@/lib/schemas/common';
import type { PaperNames, RoomCounts } from '@/lib/schemas/sitting';
import { MAX_ENROLLMENTS, type BLOOM_LEVELS } from '@/lib/schemas/structure';
import type { UploadedFile } from '@/lib/schemas/uploads';

type BloomLevel = (typeof BLOOM_LEVELS)[number];
const DAY_MS = 86_400_000;

async function testAccess(assessmentId: string): Promise<{
  viewer: Viewer;
  viewerId: string;
  access: AssessmentAccess;
  offeringId: string | null;
  given: boolean;
  chanceOnly: boolean;
}> {
  const viewer = await requireViewer('member');
  const found = await assessmentAccess(viewer, assessmentId);
  return { viewer, viewerId: viewer.id, ...found };
}

async function viewerAccess(offeringId: string) {
  const viewer = await requireViewer('member');
  const access = await offeringAccess(viewer, offeringId);
  // M14 (ROL-04): a teaching assistant builds, runs and grades the class's assessments too.
  return { viewer, access, canTeach: instructs(access) };
}

// M14 (ROL-04): whether the viewer releases a managed assessment's marks (publishes results, sets the result rules):
// whoever teaches or runs its class, or, for a standalone test, whoever manages it.
async function releases(offeringId: string | null): Promise<boolean> {
  if (!offeringId) return true;
  const viewer = await requireViewer('member');
  return leads(await offeringAccess(viewer, offeringId));
}

// What the lists and pages call an assessment's state: a draft, the derived window of a published one, or
// published results.
export type DisplayState = 'draft' | WindowState | 'results';
export const stateOf = (
  a: Pick<AssessmentDoc, 'status' | 'opensAt' | 'closesAt' | 'lateUntil'>,
  now: Date,
): DisplayState =>
  a.status === 'draft'
    ? 'draft'
    : a.status === 'results_published'
      ? 'results'
      : windowState({ now, opensAt: a.opensAt, closesAt: a.closesAt, lateUntil: a.lateUntil ?? null });

export type AssessmentSummary = {
  id: string;
  title: string;
  mode: AssessmentMode;
  questions: number;
  maxMarks: number;
  opensAt: Date;
  closesAt: Date;
  lateUntil: Date | null;
  durationMin: number | null;
  attemptsAllowed: number;
  attemptPolicy: AttemptPolicy;
  shuffleItems: boolean;
  shuffleOptions: boolean;
  state: DisplayState;
};

const SUMMARY = {
  title: 1,
  mode: 1,
  maxMarks: 1,
  opensAt: 1,
  closesAt: 1,
  lateUntil: 1,
  durationMin: 1,
  attemptsAllowed: 1,
  attemptPolicy: 1,
  shuffleItems: 1,
  shuffleOptions: 1,
  status: 1,
  // M04b: a section's drawn questions count too.
  questions: { $add: [{ $size: '$items' }, { $sum: '$sections.draw.count' }] },
} as const;
type SummaryRow = Pick<AssessmentDoc, Exclude<keyof typeof SUMMARY, 'questions'>> & {
  _id: Types.ObjectId;
  questions: number;
};

function summaryOf(a: SummaryRow, now: Date): AssessmentSummary {
  return {
    id: String(a._id),
    title: a.title,
    mode: a.mode,
    questions: a.questions,
    maxMarks: a.maxMarks,
    opensAt: a.opensAt,
    closesAt: a.closesAt,
    lateUntil: a.lateUntil ?? null,
    durationMin: a.durationMin ?? null,
    attemptsAllowed: a.attemptsAllowed,
    attemptPolicy: a.attemptPolicy,
    shuffleItems: a.shuffleItems,
    shuffleOptions: a.shuffleOptions,
    state: stateOf(a, now),
  };
}

// The Assessments tab's state filter on the indexed { offeringId, status, closesAt } (A-102 bounds the rest).
function stateFilter(state: AssessmentState | undefined, now: Date): QueryFilter<AssessmentDoc> {
  const ends = { $or: [{ lateUntil: null, closesAt: { $gt: now } }, { lateUntil: { $gt: now } }] };
  if (state === 'draft') return { status: 'draft' };
  if (state === 'results') return { status: 'results_published' };
  if (state === 'upcoming') return { status: 'published', opensAt: { $gt: now } };
  if (state === 'open') return { status: 'published', opensAt: { $lte: now }, ...ends };
  if (state === 'closed') {
    return { status: 'published', $nor: [ends] };
  }
  return {};
}

export type MyAttempts = {
  // Before results are published a handed-in attempt is "submitted" whether or not it is marked (no score).
  status: 'not_started' | 'in_progress' | 'submitted' | 'graded';
  attemptsUsed: number;
  counted: number | null;
};

type HandInCounts = { handedIn: number; toGrade: number };

// M23 (INS-05): `own` is a test on its own, given to the run's students: its page is among the tests, not under the
// course. `edits`: whether the viewer may change it. `counts` are of everyone who takes it, and null for a test on its
// own that the viewer neither runs nor helps with, whose page is not theirs to open. `series`: those given to the run.
export type AssessmentList =
  | {
      view: 'teacher';
      canTeach: boolean;
      rows: (AssessmentSummary & { own: boolean; edits: boolean; counts: HandInCounts | null })[];
      total: number;
      enrolled: number;
      series: { id: string; title: string }[];
    }
  | {
      view: 'student';
      rows: (AssessmentSummary & { own: boolean; mine: MyAttempts })[];
      total: number;
      series: { id: string; title: string }[];
    };

// `whose: 'mine'` narrows the Tests page of someone who sees every test to their own (M20b).
export type AssessmentListFilter = {
  q?: string;
  mode?: AssessmentMode;
  state?: AssessmentState;
  records?: boolean;
  whose?: 'mine';
};

// T3: students see what is published, with their own attempts; whoever teaches or oversees sees every assessment with
// how many students handed in and how many hand-ins wait for marks (one $group over the page's ids). M23 (J8): the
// tests on their own that are given to this run stand among them, but for a colleague's draft, and the published series
// given to it that the viewer may open come beside; a learner whose paid time here is over has neither.
export async function listOfferingAssessments(
  offeringId: string,
  filter: AssessmentListFilter,
  page: number,
): Promise<AssessmentList> {
  const { viewer, access, canTeach } = await viewerAccess(offeringId);
  await requireModule('assessments');
  await db();
  const now = new Date();
  const learn = access === 'learn';
  const q = filter.q?.trim();
  if (learn && filter.state === 'draft') return { view: 'student', rows: [], total: 0, series: [] };
  // An aggregation (for the question count) does not cast ids, so the offering id is an ObjectId here.
  const run = new Types.ObjectId(offeringId);
  const staff = new Types.ObjectId(viewer.staffId);
  const everyTest = viewer.permissions.has('tests.manage');
  const given =
    !filter.records &&
    viewerHas(viewer, 'tests') &&
    (!learn || (await learnsIn(viewer.id)).some((id) => id.equals(run)));
  const theirs = { $or: [{ ownerIds: staff }, { helperIds: staff }] };
  const query: QueryFilter<AssessmentDoc> = {
    ...(filter.records ? { mode: { $in: RECORD_MODES } } : filter.mode ? { mode: filter.mode } : {}),
    ...(q ? { title: { $regex: escapeRegex(q), $options: 'i' } } : {}),
    $and: [
      learn && !filter.state ? { status: { $ne: 'draft' } } : stateFilter(filter.state, now),
      given
        ? {
            $or: [
              { offeringId: run },
              {
                offeringId: null,
                'givenTo.batchIds': run,
                ...(learn || everyTest ? {} : { $or: [{ status: { $ne: 'draft' } }, theirs] }),
              },
            ],
          }
        : { offeringId: run },
    ],
  };
  // M23 (§7.2): a learner has their schedule: what is open or still to come, the first to open first, then what has
  // closed, the latest first. Everyone else has the latest to close first.
  const latest = { closesAt: -1, _id: -1 } as const;
  const parts: { of: QueryFilter<AssessmentDoc>; by: Record<string, 1 | -1> }[] =
    learn && !filter.records
      ? [
          { of: { $and: [query, { closesAt: { $gte: now } }] }, by: { opensAt: 1, _id: 1 } },
          { of: { $and: [query, { closesAt: { $lt: now } }] }, by: latest },
        ]
      : [{ of: query, by: latest }];
  const [counts, series] = await Promise.all([
    Promise.all(parts.map((part) => Assessment.countDocuments(part.of))),
    given ? seriesOfRun(viewer, run, learn) : [],
  ]);
  const total = counts.reduce((sum, count) => sum + count, 0);
  const pages = await Promise.all(
    pageAcross(counts, page, pageSize).map(({ part, skip, limit }) =>
      Assessment.aggregate<SummaryRow & Pick<AssessmentDoc, 'offeringId' | 'ownerIds' | 'helperIds'>>([
        { $match: parts[part].of },
        { $sort: parts[part].by },
        { $skip: skip },
        { $limit: limit },
        { $project: { ...SUMMARY, offeringId: 1, ownerIds: 1, helperIds: 1 } },
      ]),
    ),
  );
  const docs = pages.flat();
  const onTheirOwn = new Set(docs.filter((doc) => !doc.offeringId).map((doc) => String(doc._id)));
  if (learn) {
    const rows = await withMyAttempts(docs, viewer.id, now);
    return { view: 'student', total, series, rows: rows.map((row) => ({ ...row, own: onTheirOwn.has(row.id) })) };
  }
  const edits = (doc: (typeof docs)[number]) =>
    doc.offeringId ? canTeach : everyTest || doc.ownerIds.some((id) => id.equals(staff));
  const opens = docs.filter(
    (doc) => doc.offeringId || edits(doc) || (doc.helperIds ?? []).some((id) => id.equals(staff)),
  );
  const [counted, enrolled] = await Promise.all([
    withHandIns(opens, now),
    Enrollment.countDocuments({ offeringId, status: 'active' }),
  ]);
  const countsOf = new Map(counted.map(({ id, handedIn, toGrade }) => [id, { handedIn, toGrade }]));
  return {
    view: 'teacher',
    canTeach,
    total,
    enrolled,
    series,
    rows: docs.map((doc) => ({
      ...summaryOf(doc, now),
      own: onTheirOwn.has(String(doc._id)),
      edits: edits(doc),
      counts: countsOf.get(String(doc._id)) ?? null,
    })),
  };
}

// M23 (INS-05, J8): the published series given to a run that the viewer may open (`seriesAccess`), the newest first.
async function seriesOfRun(viewer: Viewer, run: Types.ObjectId, learn: boolean) {
  const may = learn || viewer.permissions.has('tests.manage') ? {} : { createdBy: viewer.staffId };
  if (!learn && !viewer.permissions.has('tests.manage') && !viewer.permissions.has('tests.create')) return [];
  const found = await TestSeries.find({ 'givenTo.batchIds': run, status: 'published', ...may }, { title: 1 })
    .sort({ _id: -1 })
    .limit(pageSize)
    .lean();
  return found.map((one) => ({ id: String(one._id), title: one.title }));
}

// A page of assessments with the viewer's own attempts: their status, and the counted marks once published.
async function withMyAttempts(
  docs: SummaryRow[],
  viewerId: string,
  now: Date,
): Promise<(AssessmentSummary & { mine: MyAttempts })[]> {
  const mine = await Submission.find(
    { assessmentId: { $in: docs.map((d) => d._id) }, studentId: viewerId },
    { assessmentId: 1, attemptNo: 1, status: 1, total: 1 },
  ).lean();
  return docs.map((doc) => {
    const attempts = mine.filter((s) => s.assessmentId.equals(doc._id));
    const published = doc.status === 'results_published';
    const handedIn = attempts.filter((s) => s.status !== 'in_progress');
    const status = attempts.some((s) => s.status === 'in_progress')
      ? 'in_progress'
      : handedIn.length === 0
        ? 'not_started'
        : published && handedIn.some((s) => s.status === 'graded')
          ? 'graded'
          : 'submitted';
    return {
      ...summaryOf(doc, now),
      mine: {
        status,
        attemptsUsed: attempts.length,
        counted: published && handedIn.length > 0 ? countedScore(attempts, doc.attemptPolicy) : null,
      },
    };
  });
}

// A page of assessments with how many people handed in and how many hand-ins wait for marks, counted by the database.
async function withHandIns(docs: SummaryRow[], now: Date): Promise<(AssessmentSummary & HandInCounts)[]> {
  const counts = await Submission.aggregate<{ _id: Types.ObjectId; students: number; toGrade: number }>([
    { $match: { assessmentId: { $in: docs.map((d) => d._id) }, status: { $in: ['submitted', 'graded'] } } },
    {
      $group: {
        _id: { assessmentId: '$assessmentId', studentId: '$studentId' },
        toGrade: { $sum: { $cond: [{ $eq: ['$status', 'submitted'] }, 1, 0] } },
      },
    },
    { $group: { _id: '$_id.assessmentId', students: { $sum: 1 }, toGrade: { $sum: '$toGrade' } } },
  ]);
  const countOf = new Map(counts.map((c) => [String(c._id), c]));
  return docs.map((doc) => {
    const count = countOf.get(String(doc._id));
    return { ...summaryOf(doc, now), handedIn: count?.students ?? 0, toGrade: count?.toGrade ?? 0 };
  });
}

export type TestListView = 'own' | 'take';

export type TestList =
  | {
      view: 'own';
      canCreate: boolean;
      // M20b (TST-03): whoever holds `tests.manage` sees every standalone test, and may narrow to their own.
      canManageAll: boolean;
      rows: (AssessmentSummary &
        HandInCounts & {
          joined: number;
          // Who made it; whether the viewer is one of its makers, or helps with it; who it is given to without a link.
          by: string | null;
          yours: boolean;
          helping: boolean;
          everyone: boolean;
          groups: number;
          batches: number;
        })[];
      total: number;
    }
  | { view: 'take'; canCreate: boolean; rows: (AssessmentSummary & { mine: MyAttempts })[]; total: number };

// The most grants, attempts and series looked at to find the tests someone may take.
const TAKE_CAP = 1_000;

// The standalone tests someone may take, as the clauses of an "or": given to every student, to one of their groups or to
// a batch of theirs, named in a second chance (M20b, TST-06), granted by name or through a link, held by a published
// series given to them, or already attempted. Worked out once for a request, however many lists ask.
const takeable = cache(async (viewer: Viewer): Promise<QueryFilter<AssessmentDoc>[]> => {
  const groups = (viewer.membership?.groupIds ?? []).map((id) => new Types.ObjectId(id));
  const [given, grants, attempted] = await Promise.all([
    givenToViewer(viewer),
    TestGrant.find({ userId: viewer.id, ...openOn(new Date()) }, { assessmentId: 1, seriesId: 1 })
      .sort({ grantedAt: -1 })
      .limit(TAKE_CAP)
      .lean(),
    Submission.find({ offeringId: null, studentId: viewer.id }, { assessmentId: 1 }).limit(TAKE_CAP).lean(),
  ]);
  const series = await TestSeries.find(
    { status: 'published', $or: [{ _id: { $in: grants.flatMap((g) => g.seriesId ?? []) } }, ...given] },
    { testIds: 1 },
  )
    .limit(TAKE_CAP)
    .lean();
  const named = [
    ...grants.flatMap((g) => g.assessmentId ?? []),
    ...attempted.map((a) => a.assessmentId),
    ...series.flatMap((s) => s.testIds),
  ];
  return [
    { _id: { $in: named } },
    ...given,
    { 'chances.userIds': new Types.ObjectId(viewer.id) },
    ...(groups.length > 0 ? [{ 'chances.groupIds': { $in: groups } }] : []),
  ];
});

// M20b (TST-02): whether someone has any standalone test to take here, for their menu: given to them in any way, or
// already attempted. Drafts do not count.
export async function takesAnyTest(viewer: Viewer): Promise<boolean> {
  if (!viewerHas(viewer, 'tests')) return false;
  await db();
  return Boolean(await Assessment.exists({ offeringId: null, status: { $ne: 'draft' }, $or: await takeable(viewer) }));
}

// TP-02, M20b (TST-02, TST-03): the Tests page. Staff see the standalone tests they made or help with, and with
// `tests.manage` every one of the workspace, with who joined and handed in. Everyone else, and staff who ask, see the
// tests they may take: given to everyone, to one of their groups, to them by name or through a link, through a
// published series, or already attempted. The latest closing first; `soonest` turns that round, for Home (M20b).
export async function listTests(
  view: TestListView,
  filter: AssessmentListFilter,
  page: number,
  soonest = false,
): Promise<TestList> {
  const viewer = await requireViewer('member');
  await requireModule('tests');
  const canCreate = viewer.permissions.has('tests.create');
  const canManageAll = viewer.permissions.has('tests.manage');
  await db();
  const now = new Date();
  const latestOrSoonest: Record<string, 1 | -1> = soonest ? { closesAt: 1, _id: 1 } : { closesAt: -1, _id: -1 };
  const q = filter.q?.trim();
  const narrowed = {
    offeringId: null,
    ...(filter.mode ? { mode: filter.mode } : {}),
    ...(q ? { title: { $regex: escapeRegex(q), $options: 'i' } } : {}),
  };
  // The state names an "or" of its own, so it and who the test is for are joined, never spread into one another.
  const inState = stateFilter(filter.state, now);
  const staff = new Types.ObjectId(viewer.staffId);
  const runs =
    canCreate ||
    canManageAll ||
    (!viewer.learner && Boolean(await Assessment.exists({ offeringId: null, helperIds: staff })));
  if (view === 'own' && runs) {
    const query: QueryFilter<AssessmentDoc> = {
      ...narrowed,
      $and: [
        inState,
        canManageAll && filter.whose !== 'mine' ? {} : { $or: [{ ownerIds: staff }, { helperIds: staff }] },
      ],
    };
    const [docs, total] = await Promise.all([
      Assessment.aggregate<SummaryRow & Pick<AssessmentDoc, 'ownerIds' | 'helperIds' | 'givenTo'>>([
        { $match: query },
        { $sort: latestOrSoonest },
        { $skip: (page - 1) * pageSize },
        { $limit: pageSize },
        { $project: { ...SUMMARY, ownerIds: 1, helperIds: 1, givenTo: 1 } },
      ]),
      Assessment.countDocuments(query),
    ]);
    const [rows, joined, makers] = await Promise.all([
      withHandIns(docs, now),
      TestGrant.aggregate<{ _id: Types.ObjectId; n: number }>([
        { $match: { assessmentId: { $in: docs.map((d) => d._id) } } },
        { $group: { _id: '$assessmentId', n: { $sum: 1 } } },
      ]),
      Membership.find({ userId: { $in: docs.flatMap((d) => d.ownerIds.slice(0, 1)) } }, { userId: 1, name: 1 }).lean(),
    ]);
    const joinedOf = new Map(joined.map((j) => [String(j._id), j.n]));
    const nameOf = new Map(makers.map((m) => [String(m.userId), m.name]));
    const docOf = new Map(docs.map((d) => [String(d._id), d]));
    return {
      view: 'own',
      canCreate,
      canManageAll,
      total,
      rows: rows.map((row) => {
        const doc = docOf.get(row.id);
        return {
          ...row,
          joined: joinedOf.get(row.id) ?? 0,
          by: nameOf.get(String(doc?.ownerIds[0])) ?? null,
          yours: Boolean(doc?.ownerIds.some((id) => id.equals(staff))),
          helping: Boolean(doc?.helperIds?.some((id) => id.equals(staff))),
          everyone: Boolean(doc?.givenTo?.everyone),
          groups: doc?.givenTo?.groupIds?.length ?? 0,
          batches: doc?.givenTo?.batchIds?.length ?? 0,
        };
      }),
    };
  }
  // Nobody takes a draft.
  if (filter.state === 'draft') return { view: 'take', canCreate, total: 0, rows: [] };
  const query: QueryFilter<AssessmentDoc> = {
    ...narrowed,
    $and: [filter.state ? inState : { status: { $ne: 'draft' } }, { $or: await takeable(viewer) }],
  };
  const [docs, total] = await Promise.all([
    Assessment.aggregate<SummaryRow>([
      { $match: query },
      { $sort: latestOrSoonest },
      { $skip: (page - 1) * pageSize },
      { $limit: pageSize },
      { $project: SUMMARY },
    ]),
    Assessment.countDocuments(query),
  ]);
  return { view: 'take', canCreate, total, rows: await withMyAttempts(docs, viewer.id, now) };
}

// The most tests a month's calendar holds.
const MONTH_CAP = 100;

// M20b (J7): the tests someone may take that open between two moments, a month at most, each with whether they handed
// it in: the calendar on a student's Home.
export async function testsOpening(
  from: Date,
  to: Date,
): Promise<{ id: string; opensAt: Date; closesAt: Date; handedIn: boolean }[]> {
  const viewer = await requireViewer('member');
  await requireModule('tests');
  await db();
  const docs = await Assessment.find(
    { offeringId: null, status: { $ne: 'draft' }, opensAt: { $gte: from, $lt: to }, $or: await takeable(viewer) },
    { opensAt: 1, closesAt: 1 },
  )
    .sort({ opensAt: 1, _id: 1 })
    .limit(MONTH_CAP)
    .lean();
  const handed = await Submission.distinct('assessmentId', {
    assessmentId: { $in: docs.map((doc) => doc._id) },
    studentId: viewer.id,
    status: { $ne: 'in_progress' },
  });
  const done = new Set(handed.map(String));
  return docs.map((doc) => ({
    id: String(doc._id),
    opensAt: doc.opensAt,
    closesAt: doc.closesAt,
    handedIn: done.has(String(doc._id)),
  }));
}

// TP-08: how a test is proctored, or null when it is not.
export type Proctoring = {
  fullscreen: boolean;
  camera: boolean;
  snapshotEverySec: number;
  blockCopy: boolean;
  hardLimit: number;
  penaltyEach: number;
} | null;

const proctoringOf = ({ proctoring: p }: Pick<AssessmentDoc, 'proctoring'>): Proctoring =>
  p
    ? {
        fullscreen: p.fullscreen,
        camera: p.camera,
        snapshotEverySec: p.snapshotEverySec,
        blockCopy: p.blockCopy,
        hardLimit: p.hardLimit,
        penaltyEach: p.penaltyEach,
      }
    : null;

async function readAssessment(assessmentId: string) {
  if (!Types.ObjectId.isValid(assessmentId)) notFound();
  const doc = await Assessment.findById(assessmentId).lean();
  if (!doc) notFound();
  return doc;
}
type AssessmentRead = Awaited<ReturnType<typeof readAssessment>>;

const questionsOf = (doc: Pick<AssessmentRead, 'items' | 'sections'>) =>
  doc.items.length + doc.sections.reduce((sum, section) => sum + (section.draw?.count ?? 0), 0);

export type SectionSummary = {
  id: string;
  title: string;
  durationMin: number | null;
  locked: boolean;
  questions: number;
};

const sectionSummaries = (doc: Pick<AssessmentRead, 'items' | 'sections'>): SectionSummary[] =>
  doc.sections.map((section) => ({
    id: String(section._id),
    title: section.title,
    durationMin: section.durationMin ?? null,
    locked: section.locked,
    questions:
      doc.items.filter((item) => String(item.sectionId) === String(section._id)).length + (section.draw?.count ?? 0),
  }));

export type StudentAssessment = Omit<AssessmentSummary, 'state'> & {
  instructions: RichTextDoc | null;
  resultsPublished: boolean;
  sections: SectionSummary[];
  // TP-08: shown in full before anyone starts.
  proctoring: Proctoring;
};

// What a taker reads about a test before starting (the lobby): never its questions.
function toStudentAssessment(doc: AssessmentRead): StudentAssessment {
  return {
    id: String(doc._id),
    title: doc.title,
    mode: doc.mode,
    maxMarks: doc.maxMarks,
    opensAt: doc.opensAt,
    closesAt: doc.closesAt,
    lateUntil: doc.lateUntil ?? null,
    durationMin: doc.durationMin ?? null,
    attemptsAllowed: doc.attemptsAllowed,
    attemptPolicy: doc.attemptPolicy,
    shuffleItems: doc.shuffleItems,
    shuffleOptions: doc.shuffleOptions,
    questions: questionsOf(doc),
    instructions: docOf(doc.instructions),
    resultsPublished: doc.status === 'results_published',
    sections: sectionSummaries(doc),
    proctoring: proctoringOf(doc),
  };
}

export type TeacherItem = Omit<StudentItem, 'pairs' | 'rubric' | 'second'> & {
  coIds: string[];
  bloomLevel: BloomLevel | null;
  difficulty: Difficulty | null;
  topic: string | null;
  explanation: RichTextDoc | null;
  rubric: { id: string; criterion: string; maxMarks: number }[] | null;
  // mcq/msq: the correct options; ordering: every step in the right order; numeric: the value and its margin.
  key: { optionIds: string[] } | { value: number; tolerance: number } | { truth: boolean } | null;
  // fill_blank: what each blank accepts; matching: the pairs as written (with the ids an answer names them by).
  blanks: string[][] | null;
  pairs: { id: string; rightId: string; left: string; right: string }[] | null;
  second: (SecondText & { explanation: RichTextDoc | null }) | null;
  // A question a paper drew from the bank (M04b).
  drawn: boolean;
  // TP-09: every test of a code question, hidden ones included.
  tests: { id: string; input: string; expected: string; hidden: boolean; weight: number }[] | null;
};

export function teacherItemOf(item: AnyItem): TeacherItem {
  const key = item.answer;
  const shown = toStudentItem(item, '', true);
  return {
    ...shown,
    second: shown.second && { ...shown.second, explanation: docOf(item.second?.explanation) },
    coIds: item.coIds.map(String),
    bloomLevel: item.bloomLevel ?? null,
    difficulty: item.difficulty ?? null,
    topic: item.topic ?? null,
    explanation: docOf(item.explanation),
    rubric: item.rubric
      ? item.rubric.map((r) => ({ id: String(r._id), criterion: r.criterion, maxMarks: r.maxMarks }))
      : null,
    key: !key
      ? null
      : item.type === 'numeric'
        ? { value: key.value ?? 0, tolerance: key.tolerance ?? 0 }
        : item.type === 'true_false'
          ? { truth: key.truth ?? false }
          : {
              optionIds:
                item.type === 'mcq' ? (key.optionId ? [String(key.optionId)] : []) : (key.optionIds ?? []).map(String),
            },
    blanks: item.blanks ? item.blanks.map((blank) => blank.accepted) : null,
    pairs: item.pairs
      ? item.pairs.map((pair) => ({
          id: String(pair._id),
          rightId: String(pair.rightId),
          left: pair.left,
          right: pair.right,
        }))
      : null,
    drawn: 'bankItemId' in item && Boolean(item.bankItemId),
    tests: item.code
      ? item.code.testCases.map((test) => ({
          id: String(test._id),
          input: test.input,
          expected: test.expected,
          hidden: test.hidden,
          weight: test.weight,
        }))
      : null,
  };
}

export type BuilderSection = SectionSummary & {
  passage: RichTextDoc | null;
  draw: {
    // M20b (J8): a standalone test's own bank, or the workspace's shared one.
    from: DrawFrom;
    count: number;
    easy: number;
    medium: number;
    hard: number;
    coIds: string[];
    topics: string[];
    marksEach: number;
    negativeEach: number;
  } | null;
};

export type Builder = {
  // M14: setting the result rules; false for a teaching assistant.
  canRelease: boolean;
  // M20 (SMP-07): a quiz between lessons, open as long as its course runs, so it has no window to set.
  step: boolean;
  // M04b: null for a standalone test; `path` is where the test lives (its course's tab, or /tests).
  offeringId: string | null;
  path: string;
  canEdit: boolean;
  // Students have started, so the questions are fixed.
  locked: boolean;
  credit: boolean;
  // M06: the parts of the class's marks that it may count toward; none where marks are not worked out.
  parts: { value: string; label: string }[];
  // M20 (SMP-04): the parts of the builder that are a module's, shown only where the workspace has it.
  has: { outcomes: boolean; lab: boolean; proctoring: boolean; ai: boolean };
  offeringTitle: string | null;
  cos: { id: string; code: string; statement: string }[];
  // M09 (CPP-07): whether the question dialog offers "Suggest outcomes (AI)".
  aiReady: boolean;
  assessment: AssessmentSummary & {
    status: AssessmentDoc['status'];
    lateAnswers: LateRule;
    countsToward: string | null;
    instructions: RichTextDoc | null;
    items: TeacherItem[];
  };
  // M04b (TP-05, TP-06)
  sections: BuilderSection[];
  // What the bank cannot supply for the sections' draws, and how many different papers it can make (null: no draws);
  // its topics, suggested when a section is limited to some.
  bank: { shortfalls: string[]; papers: number | null; topics: { topic: string; questions: number }[] };
  // `contact` is shown; `who` is what the form sends back to take the time away (the e-mail, or a student's ID).
  extraTime: { userId: string; name: string; contact: string; who: string; minutes: number }[];
  // TP-08
  proctoring: Proctoring;
  // TP-09: the languages a code question may offer (the codeRunner setting).
  languages: { key: string; label: string }[];
  // TP-11
  results: ResultRules;
  // What publishing still needs (T4): question numbers without a CO on a credit course, and (TP-10) the AI's drafts
  // no teacher has saved yet.
  missingCos: number[];
  aiDrafts: number[];
  // M27: what else its questions and sections need before it is published, or only ought to have.
  problems: Problem[];
  counts: { handedIn: number; toGrade: number; inProgress: number };
  // M20b (TST-04): the questions put right, by their id (a drawn one by its bank question's), what was done and why.
  corrections: { itemId: string; kind: CorrectionKind; reason: string; at: Date }[];
};

// The parts of a class's marks that its tests may count toward, as a teacher chooses them.
const countedParts = (
  viewer: Viewer,
  offering: Pick<OfferingDoc, 'category' | 'credits' | 'policy'> | null,
): { value: string; label: string }[] =>
  viewerHas(viewer, 'evaluation') && offering?.category === 'ugc'
    ? partChoices(testParts(markingOf(offering), offering.credits))
    : [];

// The same for whoever sets a new one for the class.
export async function listTestParts(offeringId: string): Promise<{ value: string; label: string }[]> {
  const { viewer, canTeach } = await viewerAccess(offeringId);
  if (!canTeach) return [];
  await db();
  return countedParts(viewer, await Offering.findById(offeringId, { category: 1, credits: 1, policy: 1 }).lean());
}

// T4: the builder for whoever teaches the class; a head of department reads it with no controls.
export async function getBuilder(assessmentId: string): Promise<Builder> {
  const { viewer, access, offeringId } = await testAccess(assessmentId);
  const has = {
    outcomes: viewerHas(viewer, 'outcomes'),
    lab: viewerHas(viewer, 'lab'),
    proctoring: viewerHas(viewer, 'proctoring'),
    ai: viewerHas(viewer, 'ai'),
  };
  if (access === 'take') notFound();
  await db();
  const [doc, offering] = await Promise.all([
    readAssessment(assessmentId),
    offeringId
      ? Offering.findById(offeringId, { courseId: 1, category: 1, credits: 1, title: 1, policy: 1 }).lean()
      : null,
  ]);
  const [course, statuses, pools, people, runner, topics, step, out] = await Promise.all([
    offering ? Course.findById(offering.courseId, { 'cos._id': 1, 'cos.code': 1, 'cos.statement': 1 }).lean() : null,
    Submission.aggregate<{ _id: string; n: number }>([
      { $match: { assessmentId: doc._id } },
      { $group: { _id: '$status', n: { $sum: 1 } } },
    ]),
    sectionPools(doc),
    Membership.find(
      { userId: { $in: doc.extraTime.map((e) => e.userId) } },
      { userId: 1, name: 1, email: 1, loginId: 1 },
    )
      .lean()
      .then((members) => members.map(asPerson)),
    getSettings('codeRunner'),
    bankTopics(doc),
    offeringId ? Lesson.exists({ assessmentId: doc._id }) : null,
    sittingsNow(doc),
  ]);
  const n = (status: string) => statuses.find((s) => s._id === status)?.n ?? 0;
  // Where there are outcomes, every question of a credit course names one.
  const credit = has.outcomes && offering?.category === 'ugc';
  const items = doc.items.map(teacherItemOf);
  const drawing = doc.sections.flatMap((section) =>
    section.draw
      ? [
          {
            pool: pools.get(String(section._id)) ?? [],
            rule: {
              count: section.draw.count,
              mix: { easy: section.draw.easy, medium: section.draw.medium, hard: section.draw.hard },
            },
          },
        ]
      : [],
  );
  const personOf = new Map(people.map((p) => [String(p._id), p]));
  return {
    offeringId,
    path: assessmentPath(offeringId, assessmentId),
    canEdit: access === 'manage',
    canRelease: access === 'manage' && (await releases(offeringId)),
    step: Boolean(step),
    // An open test whose room does not answer may have been begun.
    locked: statuses.length > 0 || out === 'unheard' || (out !== null && out.started > 0),
    credit,
    parts: countedParts(viewer, offering),
    has,
    offeringTitle: offering?.title ?? null,
    cos: has.outcomes
      ? (course?.cos ?? []).map((co) => ({ id: String(co._id), code: co.code, statement: co.statement }))
      : [],
    aiReady: has.ai && aiConfigured(),
    assessment: {
      ...summaryOf({ ...doc, questions: questionsOf(doc) }, new Date()),
      status: doc.status,
      lateAnswers: doc.lateAnswers ?? 'ask',
      countsToward: doc.countsToward ?? null,
      instructions: docOf(doc.instructions),
      items,
    },
    sections: sectionSummaries(doc).map((summary, i) => {
      const draw = doc.sections[i].draw;
      return {
        ...summary,
        passage: docOf(doc.sections[i].passage),
        draw: draw
          ? {
              from: draw.from,
              count: draw.count,
              easy: draw.easy,
              medium: draw.medium,
              hard: draw.hard,
              coIds: draw.coIds.map(String),
              topics: draw.topics,
              marksEach: draw.marksEach,
              negativeEach: draw.negativeEach,
            }
          : null,
      };
    }),
    bank: {
      shortfalls: shortfallMessages(doc.sections, pools),
      papers: drawing.length > 0 ? distinctPapers(drawing) : null,
      topics,
    },
    extraTime: doc.extraTime.map((entry) => {
      const person = personOf.get(String(entry.userId));
      return {
        userId: String(entry.userId),
        name: person?.name ?? 'Unknown',
        contact: contactOf(person ?? {}),
        who: person?.email ?? person?.loginId ?? '',
        minutes: entry.minutes,
      };
    }),
    proctoring: proctoringOf(doc),
    languages: languageNames(runner.languages),
    results: rulesOf(doc),
    missingCos: credit ? items.flatMap((item, i) => (item.coIds.length === 0 ? [i + 1] : [])) : [],
    aiDrafts: doc.items.flatMap((item, i) => (item.aiDraft ? [i + 1] : [])),
    problems: [...problemsOf(doc), ...(await weightOf(doc))],
    corrections: (doc.corrections ?? []).map((c) => ({
      itemId: String(c.itemId),
      kind: c.kind,
      reason: c.reason,
      at: c.at,
    })),
    counts: {
      handedIn: n('submitted') + n('graded'),
      toGrade: n('submitted'),
      inProgress: n('in_progress') + (out === 'unheard' ? 0 : (out?.answering ?? 0)),
    },
  };
}

export type AnswerValue =
  | { type: 'mcq'; optionId: string | null }
  | { type: 'msq'; optionIds: string[] }
  | { type: 'true_false'; truth: boolean | null }
  | { type: 'numeric'; value: number | null }
  | { type: 'fill_blank'; texts: string[] }
  | { type: 'matching'; matches: { left: string; right: string }[] }
  | { type: 'ordering'; optionIds: string[] }
  | { type: 'text'; text: RichTextDoc | null }
  | { type: 'file'; files: UploadedFile[] }
  | { type: 'code'; language: string | null; source: string };

type StoredAnswer = NonNullable<SubmissionDoc['answers']>[string];

function answerOf(type: ItemType, stored: StoredAnswer | undefined): AnswerValue {
  switch (type) {
    case 'mcq':
      return { type, optionId: stored?.optionId ? String(stored.optionId) : null };
    case 'msq':
    case 'ordering':
      return { type, optionIds: (stored?.optionIds ?? []).map(String) };
    case 'true_false':
      return { type, truth: stored?.truth ?? null };
    case 'numeric':
      return { type, value: stored?.value ?? null };
    case 'fill_blank':
      return { type, texts: stored?.texts ?? [] };
    case 'matching':
      return { type, matches: (stored?.matches ?? []).map((m) => ({ left: String(m.left), right: String(m.right) })) };
    case 'text':
      return { type, text: docOf(stored?.text) };
    case 'code':
      return { type, language: stored?.code?.language ?? null, source: stored?.code?.source ?? '' };
    case 'file':
      return {
        type,
        files: (stored?.files ?? []).map((f) => ({
          key: f.key,
          fileName: f.fileName,
          contentType: f.contentType,
          size: f.size,
        })),
      };
  }
}

// M20b (TST-05): a paper never changes and a whole test's students read the same one, so it is kept in this server's
// memory, as text with its ids (EJSON). It holds answer keys: it never goes to a page (03 §5.9). `light` keeps only
// what marking and checking a saved answer read (`readPapers`).
async function paperText(workspaceId: string, paperId: string, light: boolean): Promise<string> {
  'use cache';
  cacheLife('facts');
  cacheTag(cacheTags.paper(paperId));
  await db();
  const [paper] = await withWorkspace(workspaceId, () => readPapers([paperId], light));
  return paper ? mongoose.mongo.BSON.EJSON.stringify(paper) : '';
}

const isPaper = (value: unknown): value is StoredPaper =>
  typeof value === 'object' && value !== null && 'items' in value && Array.isArray(value.items);

// The papers an attempt names, from memory, for `paperOf` and `handInAttempts`.
export function papersInMemory(light = false): PaperReader {
  return async (ids) => {
    const workspaceId = await workspaceInScope();
    const texts = await Promise.all(ids.map((id) => paperText(workspaceId, id, light)));
    return texts.flatMap((text) => {
      const paper: unknown = text ? mongoose.mongo.BSON.EJSON.parse(text) : null;
      return isPaper(paper) ? [paper] : [];
    });
  };
}

// M20c: what a packed paper says of its order and its draw (`readPack`), from memory: a whole test's students ask.
export async function packInMemory(test: Parameters<typeof readPack>[0], names: PaperNames): Promise<PaperPlan> {
  'use cache';
  cacheLife('facts');
  return readPack(test, names);
}

// The paper of a test's own questions as they are now (`storeOwnPaper`), by the moment the test last changed: looked
// for once, then answered from memory until the test changes again.
export async function ownPaperId(assessmentId: string, changedAt: Date): Promise<string | null> {
  return ownPaperIdIn(await workspaceInScope(), assessmentId, changedAt.getTime());
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- `changedAt` is read by the cache alone, as part of the key
async function ownPaperIdIn(workspaceId: string, assessmentId: string, changedAt: number): Promise<string | null> {
  'use cache';
  cacheLife('facts');
  await db();
  return withWorkspace(workspaceId, () => storeOwnPaper(assessmentId));
}

// An attempt with its questions in full, as every reader below held it before M20b.
async function readSubmission(filter: QueryFilter<SubmissionDoc>, read?: PaperReader) {
  const doc = await Submission.findOne(filter).lean();
  return doc ? (await withPapers([doc], read))[0] : null;
}

// TP-12: a made file as its button shows it — to ask for (never asked for, out of date, or it failed), being made, or
// ready to download. A request still "making" after 10 minutes counts as failed, so it can be asked for again.
export type TestFileState =
  { state: 'ask'; failed: boolean } | { state: 'making' } | { state: 'ready'; href: string; madeAt: Date };

const STUCK_MS = 10 * 60_000;

function fileState(
  file: Pick<TestFileDoc, 'status' | 'key' | 'requestedAt' | 'madeAt'> | undefined,
  now: Date,
  changedAt: Date | null,
): TestFileState {
  if (file?.status === 'making' && now.getTime() - file.requestedAt.getTime() < STUCK_MS) return { state: 'making' };
  if (file?.status === 'ready' && file.key && file.madeAt && (!changedAt || file.requestedAt >= changedAt)) {
    return { state: 'ready', href: `/api/files/${file.key}`, madeAt: file.madeAt };
  }
  return { state: 'ask', failed: file !== undefined && file.status !== 'ready' };
}

// M20b (TST-04): what a student is told of a question put right: always, with the reason.
export type PutRight = { kind: CorrectionKind; at: Date; reason: string };

const putRight = (
  item: { _id: Types.ObjectId; bankItemId?: Types.ObjectId | null },
  corrections: AssessmentDoc['corrections'] | null | undefined,
): PutRight | null => {
  const found = corrections?.find((c) => c.itemId.equals(item.bankItemId ?? item._id));
  return found ? { kind: found.kind, at: found.at, reason: found.reason } : null;
};

export type MyResult = ResultFigures & {
  // TP-12: the scorecard, and the certificate when the result earns one.
  files: { scorecard: TestFileState; certificate: TestFileState | null };
  // The code anyone checks that certificate by, once it is made (the student app shows it).
  certificateCode: string | null;
  // When the test shows one and its results are out: the first places, and whether each is this person.
  leaderboard: { rank: number; name: string; total: number; you: boolean }[] | null;
  items: (Omit<StudentItem, 'second'> & {
    marks: number | null;
    comment: string | null;
    criteria: { criterion: string; marks: number | null; maxMarks: number }[] | null;
    // What this person answered, in words; the right answer and the explanation only when the rules show them.
    given: string | null;
    correct: string | null;
    // M20b (TST-04): the question was put right after the test: how, when and why, as its teacher wrote it.
    corrected: PutRight | null;
    explanation: RichTextDoc | null;
    // M23 (INS-07): the same in the question's second language; its explanation is the first one's when it has none.
    second: (SecondText & { given: string | null; correct: string | null; explanation: RichTextDoc | null }) | null;
  })[];
};

export type AssessmentPage =
  | { view: 'staff'; canTeach: boolean; path: string }
  | {
      view: 'student';
      viewerId: string;
      path: string;
      assessment: StudentAssessment;
      state: DisplayState;
      check: StartCheck;
      // M20b (TST-02): false for someone taken out of who the test is given to: they see what they did and start
      // nothing more.
      given: boolean;
      // M20b (TST-06): their second chance, while it is open or still to come: "once more, from … to …".
      chance: { opensAt: Date; closesAt: Date } | null;
      // TP-07: extra minutes this person was given.
      extraMin: number;
      // M20c (EXM-02): where this person's next attempt is taken at the edge. `key` names all that the ticket for it
      // depends on: a device that holds one asks again only when this has changed.
      sitting: { key: string; opensAt: Date } | null;
      // Hand-ins of this test are still being brought in from the edge.
      awaited: boolean;
      attempts: {
        attemptNo: number;
        status: 'in_progress' | 'submitted' | 'graded';
        submittedAt: Date | null;
        late: boolean;
        autoSubmitted: boolean;
        endedBy: 'warnings' | 'teacher' | null;
        // M27 (EXM-09): how many answers came after the end, and whether they count; `counted` is null until decided.
        lateAnswers: { answers: number; arrivedAt: Date; counted: boolean | null; reason: string } | null;
      }[];
      // The counted attempt's marks per question of its own paper, once results are published (T5).
      result: MyResult | null;
    };

// T5: a student's page of one assessment. Teachers are sent to the builder by the page; a head of department reads it.
export async function getAssessmentPage(assessmentId: string): Promise<AssessmentPage> {
  const { viewer, viewerId, access, offeringId, given, chanceOnly } = await testAccess(assessmentId);
  const path = assessmentPath(offeringId, assessmentId);
  if (access !== 'take') return { view: 'staff', canTeach: access === 'manage', path };
  await db();
  const doc = await readAssessment(assessmentId);
  if (doc.status === 'draft') notFound();
  const mine = await Submission.find(
    { assessmentId: doc._id, studentId: viewerId },
    {
      attemptNo: 1,
      status: 1,
      total: 1,
      submittedAt: 1,
      late: 1,
      autoSubmitted: 1,
      endedBy: 1,
      deadlineAt: 1,
      chanceId: 1,
      lateAnswers: 1,
    },
  )
    .sort({ attemptNo: 1 })
    .lean();
  const now = new Date();
  const running = mine.some(
    (s) => s.status === 'in_progress' && now.getTime() <= s.deadlineAt.getTime() + SAVE_GRACE_MS,
  );
  // M20b (TST-06): where they stand by the test's own time and any second chance that names them.
  const windows = windowsOf(doc, { id: viewerId, groupIds: viewer.membership?.groupIds ?? [] }, chanceOnly);
  const made = mine.map((s) => ({ chanceId: s.chanceId ? String(s.chanceId) : null }));
  const where = standing(windows, now, made, doc.attemptsAllowed);
  const extraMin = extraMinOf(doc, viewerId);
  // As `sittingTicket` has it.
  const atEdge = standing(lengthened(windows, extraMin), now, made, doc.attemptsAllowed);
  const check = startCheck(where, running);
  const assessment = toStudentAssessment(doc);
  // TP-11: the counted attempt's marks once the results are published — or, with the "at once" rule, as soon as it is
  // marked; the place among the others waits for the published results.
  const rules = rulesOf(doc);
  let result: MyResult | null = null;
  const counted = countedAttempt(mine, doc.attemptPolicy);
  if (counted && (assessment.resultsPublished || rules.release === 'instant')) {
    const [paper, stats, course, files] = await Promise.all([
      readSubmission({ _id: counted._id }, papersInMemory()),
      assessment.resultsPublished
        ? TestStats.findById(doc._id, { takers: 1, leaderboard: 1, computedAt: 1 }).lean()
        : null,
      offeringId
        ? Offering.findById(offeringId, { courseId: 1 })
            .lean()
            .then((o) => (o ? Course.findById(o.courseId, { cos: 1 }).lean() : null))
        : null,
      TestFile.find({ assessmentId: doc._id, submissionId: counted._id }).lean(),
    ]);
    if (paper) {
      const figures = figuresOf(doc, paper, counted.total, {
        takers: assessment.resultsPublished && stats ? stats.takers : null,
        cos: course?.cos ?? [],
      });
      // TP-12: a scorecard or certificate is current when neither the attempt, the test nor the ranks changed since it
      // was asked for.
      const changedAt = new Date(
        Math.max(paper.updatedAt.getTime(), doc.updatedAt.getTime(), stats?.computedAt.getTime() ?? 0),
      );
      const fileOf = (kind: TestFileKind) =>
        fileState(
          files.find((file) => file.kind === kind),
          now,
          changedAt,
        );
      const earned = earnsCertificate(figures.pct, rules.certificateFromPct);
      result = {
        ...figures,
        files: { scorecard: fileOf('scorecard'), certificate: earned ? fileOf('certificate') : null },
        certificateCode: earned ? (paper.certificateCode ?? null) : null,
        leaderboard:
          rules.leaderboard && stats
            ? stats.leaderboard.map((row) => ({
                rank: row.rank,
                name: row.name,
                total: row.total,
                you: String(row.studentId) === viewerId,
              }))
            : null,
        items: paper.paper.map((raw) => {
          const item = toStudentItem(raw, String(paper._id), true);
          const score = paper.scores?.[item.id];
          const answers = (texts?: SecondText['texts']) => ({
            given: givenText(raw, paper.answers?.[item.id], 'Your code', texts),
            correct: rules.showAnswers ? correctText(raw, correctionFor(raw, doc.corrections), texts) : null,
          });
          const explanation = rules.showExplanations ? docOf(raw.explanation) : null;
          return {
            ...item,
            ...answers(),
            marks: score?.marks ?? null,
            comment: score?.comment ?? null,
            criteria: item.rubric
              ? item.rubric.map((r) => ({
                  criterion: r.criterion,
                  maxMarks: r.maxMarks,
                  marks: score?.criteria?.find((c) => String(c.criterionId) === r.id)?.marks ?? null,
                }))
              : null,
            corrected: putRight(raw, doc.corrections),
            explanation,
            second: item.second && {
              ...item.second,
              ...answers(item.second.texts),
              explanation: (rules.showExplanations && docOf(raw.second?.explanation)) || explanation,
            },
          };
        }),
      };
    }
  }
  return {
    view: 'student',
    viewerId,
    path,
    assessment,
    state: stateOf(doc, now),
    check,
    given,
    chance:
      where.state !== 'closed' && where.window.chanceId !== null && where.state !== 'used'
        ? { opensAt: where.window.opensAt, closesAt: where.window.closesAt }
        : null,
    extraMin,
    sitting:
      doc.pack && hasEdge() && given && !running && (atEdge.state === 'open' || atEdge.state === 'upcoming')
        ? {
            key: [
              viewerId,
              mine.length,
              atEdge.window.chanceId,
              atEdge.window.closesAt.getTime(),
              doc.pack.sha256,
              doc.pack.pool,
              rules.release,
              doc.lateAnswers,
            ].join(),
            opensAt: atEdge.window.opensAt,
          }
        : null,
    awaited: awaitsSittings(doc),
    attempts: mine.map((s) => ({
      attemptNo: s.attemptNo,
      status: s.status,
      submittedAt: s.submittedAt ?? null,
      late: s.late,
      autoSubmitted: s.autoSubmitted,
      endedBy: s.endedBy ?? null,
      lateAnswers: s.lateAnswers
        ? {
            answers: Object.keys(s.lateAnswers.answers).length,
            arrivedAt: s.lateAnswers.arrivedAt,
            counted: s.lateAnswers.open ? null : (s.lateAnswers.decision?.counted ?? null),
            reason: s.lateAnswers.open ? '' : (s.lateAnswers.decision?.reason ?? ''),
          }
        : null,
    })),
    result,
  };
}

export type AttemptSection = SectionSummary & {
  passage: RichTextDoc | null;
  // TP-06: open (answers can change), closed (left for good, or its time ran out), or not opened yet.
  state: 'open' | 'closed' | 'unvisited';
  // When an opened section with its own time limit closes.
  closesAt: Date | null;
};

export type AttemptDTO = {
  submissionId: string;
  assessmentId: string;
  // Where the test lives: the runner goes back there (its course's tab, or /tests, M04b).
  path: string;
  title: string;
  // The course's title, or null for a standalone test.
  offeringTitle: string | null;
  // Whose attempt it is, on the runner's top bar (M04b "Runner A") and its watermark (TP-08).
  takerName: string;
  // The e-mail, or a student's ID: printed faintly across the test (TP-05's watermark).
  takerContact: string;
  proctoring: Proctoring;
  // Serious warnings so far (TP-08).
  warnings: number;
  timed: boolean;
  deadlineAt: Date;
  // M04b: empty when the test has no sections.
  sections: AttemptSection[];
  currentSectionId: string | null;
  flags: string[];
  // TP-09: the languages code questions may use, the wait between runs, and per question the runs made so far.
  languages: { key: string; label: string }[];
  runCooldownSec: number;
  // `saved` is what the student has saved so far, never a key.
  items: (StudentItem & { saved: AnswerValue; runs: number })[];
  // M20 (SMP-13): whoever manages the test answers it as a student would; nothing is kept, and handing in shows the marks.
  preview: boolean;
};

// T5: the runner's attempt, owner only: the questions of its own paper (M04b) in its order, with the answers saved so
// far. Null when the student has no attempt running.
export async function getAttemptForStudent(assessmentId: string): Promise<AttemptDTO | null> {
  const { viewerId, access, offeringId } = await testAccess(assessmentId);
  if (access !== 'take') notFound();
  await db();
  const doc = await readAssessment(assessmentId);
  const [attempt, offering, viewer, runner] = await Promise.all([
    readSubmission({ assessmentId: doc._id, studentId: viewerId, status: 'in_progress' }, papersInMemory()),
    offeringId ? Offering.findById(offeringId, { title: 1 }).lean() : null,
    requireViewer('member'),
    getSettings('codeRunner'),
  ]);
  if (!attempt) return null;
  const now = new Date();
  const seed = String(attempt._id);
  const items = attempt.paper.map((raw) => {
    const item = toStudentItem(raw, seed, false);
    return {
      ...item,
      saved: answerOf(item.type, attempt.answers?.[item.id]),
      runs: attempt.runs.filter((run) => String(run.itemId) === item.id).length,
    };
  });
  const rules = doc.sections.map((s) => ({ id: String(s._id), durationMin: s.durationMin ?? null, locked: s.locked }));
  const sections = sectionSummaries(doc).map((summary, i): AttemptSection => {
    const visit = attempt.visits.find((v) => String(v.sectionId) === summary.id);
    const shaped = visit && { sectionId: summary.id, startedAt: visit.startedAt, closedAt: visit.closedAt ?? null };
    return {
      ...summary,
      // The paper's own count: a section's drawn questions are on it.
      questions: items.filter((item) => item.sectionId === summary.id).length,
      passage: docOf(doc.sections[i].passage),
      ...sectionStanding(rules[i], shaped, now, attempt.deadlineAt),
    };
  });
  return {
    submissionId: seed,
    assessmentId,
    path: assessmentPath(offeringId, assessmentId),
    title: doc.title,
    offeringTitle: offering?.title ?? null,
    takerName: viewer.name,
    takerContact: contactOf({ email: viewer.email, loginId: viewer.membership?.loginId }),
    proctoring: proctoringOf(doc),
    warnings: attempt.proctor?.hard ?? 0,
    timed: doc.durationMin !== null && doc.durationMin !== undefined,
    deadlineAt: attempt.deadlineAt,
    sections,
    currentSectionId: attempt.currentSectionId ? String(attempt.currentSectionId) : null,
    flags: attempt.flags.map(String),
    languages: languageNames(runner.languages),
    runCooldownSec: runner.runCooldownSec,
    items,
    preview: false,
  };
}

// M20 (SMP-13, §4.11): the test's own questions as a student's paper meets them, for whoever manages it: no time
// limit, no proctoring, every section open, nothing saved. Questions a section draws from the bank are not on it.
export async function getPreviewAttempt(assessmentId: string): Promise<AttemptDTO> {
  const { viewer, access, offeringId } = await testAccess(assessmentId);
  if (access !== 'manage') notFound();
  await db();
  const doc = await readAssessment(assessmentId);
  const [offering, runner] = await Promise.all([
    offeringId ? Offering.findById(offeringId, { title: 1 }).lean() : null,
    getSettings('codeRunner'),
  ]);
  const items = doc.items.map((raw) => {
    const item = toStudentItem(raw, viewer.id, false);
    return { ...item, saved: answerOf(item.type, undefined), runs: 0 };
  });
  return {
    submissionId: `preview-${assessmentId}`,
    assessmentId,
    path: assessmentPath(offeringId, assessmentId),
    title: doc.title,
    offeringTitle: offering?.title ?? null,
    takerName: viewer.name,
    takerContact: contactOf({ email: viewer.email, loginId: viewer.membership?.loginId }),
    proctoring: null,
    warnings: 0,
    timed: false,
    deadlineAt: new Date(8.64e15),
    sections: sectionSummaries(doc).map((summary, i) => ({
      ...summary,
      questions: items.filter((item) => item.sectionId === summary.id).length,
      locked: false,
      durationMin: null,
      passage: docOf(doc.sections[i].passage),
      state: 'open',
      closesAt: null,
    })),
    currentSectionId: doc.sections[0] ? String(doc.sections[0]._id) : null,
    flags: [],
    languages: languageNames(runner.languages),
    runCooldownSec: runner.runCooldownSec,
    items,
    preview: true,
  };
}

// `waiting`: with late answers nobody has decided on (M27, EXM-09).
export type HandInFilter = {
  status?: 'to_grade' | 'graded' | 'in_progress';
  late?: boolean;
  waiting?: boolean;
  q?: string;
};

export type HandIns = {
  canTeach: boolean;
  // M14: publishing the results; false for a teaching assistant.
  canPublish: boolean;
  // M27 (EXM-09): students with late answers nobody has decided on, and whether the viewer may: not while marks are locked.
  waiting: number;
  canDecide: boolean;
  path: string;
  assessment: {
    id: string;
    title: string;
    maxMarks: number;
    // The code questions' marks together, or null when it has none.
    codeMarks: number | null;
    state: DisplayState;
    status: AssessmentDoc['status'];
  };
  rows: {
    id: string;
    student: { name: string; contact: string; rollNo: string };
    attemptNo: number;
    status: 'in_progress' | 'submitted' | 'graded';
    submittedAt: Date | null;
    late: boolean;
    autoSubmitted: boolean;
    endedBy: 'warnings' | 'teacher' | null;
    // TP-08: serious warnings.
    warnings: number;
    // TP-11: an answer alike another hand-in's.
    similar: boolean;
    waits: boolean;
    total: number | null;
    // M05 T6 (LAB-03), on an assessment with code questions: runs of the sample tests, each question's best run added
    // up, and the code questions' marks once all are marked.
    code: { runs: number; best: { passed: number; total: number } | null; marks: number | null } | null;
  }[];
  total: number;
  counts: { enrolled: number; handedIn: number; graded: number; toGrade: number; late: number; inProgress: number };
};

const STATUS_OF = { to_grade: ['submitted'], graded: ['graded'], in_progress: ['in_progress'] } as const;

// M05 T6: a hand-in's runs of the sample tests, each code question's best run, and the code questions' marks (null
// until the gradeCode job or a grader has marked them all).
function codeActivity(
  items: { _id: Types.ObjectId }[],
  runs: { itemId: Types.ObjectId; passed: number; total: number }[],
  scores: SubmissionDoc['scores'] | undefined,
): NonNullable<HandIns['rows'][number]['code']> {
  const best = items.flatMap((item) => {
    const mine = runs.filter((run) => run.itemId.equals(item._id));
    return mine.length === 0 ? [] : [mine.reduce((top, run) => (run.passed > top.passed ? run : top))];
  });
  const marks = items.map((item) => scores?.[String(item._id)]?.marks);
  return {
    runs: runs.length,
    best:
      best.length === 0
        ? null
        : { passed: best.reduce((n, run) => n + run.passed, 0), total: best.reduce((n, run) => n + run.total, 0) },
    marks: marks.some((m) => m === undefined)
      ? null
      : roundHalfUp(
          marks.reduce<number>((n, m) => n + (m ?? 0), 0),
          2,
        ),
  };
}

// T6: the hand-ins of one assessment, the oldest first, for whoever teaches or oversees the class.
export async function listSubmissions(assessmentId: string, filter: HandInFilter, page: number): Promise<HandIns> {
  const { access, offeringId } = await testAccess(assessmentId);
  if (access === 'take') notFound();
  await db();
  const doc = await readAssessment(assessmentId);
  // Code questions are the assessment's own: a section draws only automatically marked types from the bank.
  const codeItems = doc.items.filter((item) => item.type === 'code');
  const q = filter.q?.trim();
  const students = q
    ? await Membership.find(
        {
          userId: { $in: await Submission.distinct('studentId', { assessmentId: doc._id }) },
          $or: [
            { rollNo: { $regex: `^${escapeRegex(q)}`, $options: 'i' } },
            { email: { $regex: `^${escapeRegex(q)}`, $options: 'i' } },
            { name: { $regex: escapeRegex(q), $options: 'i' } },
          ],
        },
        { userId: 1 },
      )
        .limit(MAX_ENROLLMENTS)
        .lean()
        .then((members) => members.map(asPerson))
    : null;
  const query: QueryFilter<SubmissionDoc> = {
    assessmentId: doc._id,
    status: { $in: filter.status ? STATUS_OF[filter.status] : ['submitted', 'graded'] },
    ...(filter.late === undefined ? {} : { late: filter.late }),
    ...(filter.waiting ? WAITING : {}),
    ...(students ? { studentId: { $in: students.map((s) => s._id) } } : {}),
  };
  const [docs, total, statuses, late, enrolled, out, waiting, locked] = await Promise.all([
    Submission.find(query, {
      studentId: 1,
      attemptNo: 1,
      status: 1,
      submittedAt: 1,
      late: 1,
      autoSubmitted: 1,
      endedBy: 1,
      total: 1,
      similar: 1,
      'lateAnswers.open': 1,
      ...(codeItems.length > 0 ? { runs: 1, scores: 1 } : {}),
    })
      .sort({ submittedAt: 1, _id: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    Submission.countDocuments(query),
    Submission.aggregate<{ _id: string; n: number }>([
      { $match: { assessmentId: doc._id } },
      { $group: { _id: '$status', n: { $sum: 1 } } },
    ]),
    Submission.countDocuments({ assessmentId: doc._id, status: { $in: ['submitted', 'graded'] }, late: true }),
    offeringId ? Enrollment.countDocuments({ offeringId, status: 'active' }) : countTakers(doc),
    sittingsNow(doc),
    Submission.distinct('studentId', { assessmentId: doc._id, ...WAITING, status: { $in: ['submitted', 'graded'] } }),
    marksLocked(doc.offeringId),
  ]);
  const [users, warned] = await Promise.all([
    Membership.find(
      { userId: { $in: docs.map((d) => d.studentId) } },
      { userId: 1, name: 1, email: 1, rollNo: 1, loginId: 1 },
    )
      .lean()
      .then((members) => members.map(asPerson)),
    Submission.aggregate<{ _id: Types.ObjectId; hard: number }>([
      { $match: { _id: { $in: docs.map((d) => d._id) } } },
      { $project: { hard: { $ifNull: ['$proctor.hard', 0] } } },
    ]),
  ]);
  const userOf = new Map(users.map((u) => [String(u._id), u]));
  const warningsOf = new Map(warned.map((w) => [String(w._id), w.hard]));
  const n = (status: string) => statuses.find((s) => s._id === status)?.n ?? 0;
  return {
    canTeach: access === 'manage',
    canPublish: access === 'manage' && (await releases(offeringId)),
    waiting: waiting.length,
    canDecide: access === 'manage' && !locked,
    path: assessmentPath(offeringId, assessmentId),
    assessment: {
      id: String(doc._id),
      title: doc.title,
      maxMarks: doc.maxMarks,
      codeMarks:
        codeItems.length > 0
          ? roundHalfUp(
              codeItems.reduce((n, item) => n + item.maxMarks, 0),
              2,
            )
          : null,
      state: stateOf(doc, new Date()),
      status: doc.status,
    },
    rows: docs.map((d) => {
      const user = userOf.get(String(d.studentId));
      return {
        id: String(d._id),
        student: { name: user?.name ?? 'Unknown student', contact: contactOf(user ?? {}), rollNo: user?.rollNo ?? '—' },
        attemptNo: d.attemptNo,
        status: d.status,
        submittedAt: d.submittedAt ?? null,
        late: d.late,
        autoSubmitted: d.autoSubmitted,
        endedBy: d.endedBy ?? null,
        warnings: warningsOf.get(String(d._id)) ?? 0,
        similar: d.similar.length > 0,
        waits: d.lateAnswers?.open ?? false,
        total: d.total ?? null,
        code: codeItems.length > 0 ? codeActivity(codeItems, d.runs ?? [], d.scores) : null,
      };
    }),
    total,
    counts: {
      enrolled,
      handedIn: n('submitted') + n('graded'),
      graded: n('graded'),
      toGrade: n('submitted'),
      late,
      inProgress: n('in_progress') + (out === 'unheard' ? 0 : (out?.answering ?? 0)),
    },
  };
}

// M27 (EXM-09): the answers of one hand-in that came after the end, beside what they would replace.
export type LateView = {
  // The last that came before the end, or for a test taken through our own server, when its page was last heard from;
  // null when nothing was. Then the first and the newest that came after it.
  heardAt: Date | null;
  bySaves: boolean;
  arrivedAt: Date;
  newestAt: Date;
  // Something in them waits for a decision, also when there was one before they came.
  open: boolean;
  // `by` is null when the test's own rule decided.
  decision: { counted: boolean; at: Date; by: string | null; reason: string } | null;
  canDecide: boolean;
  questions: {
    itemId: string;
    number: number;
    // The section whose own time was over before the test was.
    section: string | null;
    before: { answer: AnswerValue; marks: number | null };
    late: { answer: AnswerValue; marks: number | null };
  }[];
  // Their marks without them and with them, of the questions that are marked; and those that then are not.
  without: number;
  with: number;
  unmarked: number[];
};

export type GradingView = {
  late: LateView | null;
  path: string;
  canGrade: boolean;
  // TP-10 (Q-56): whether "Suggest marks with AI" is offered.
  aiReady: boolean;
  locked: boolean;
  assessment: { id: string; title: string; maxMarks: number; status: AssessmentDoc['status'] };
  // The questions of this attempt's own paper (M04b), with each one's section title.
  items: (TeacherItem & { sectionTitle: string | null })[];
  submission: {
    id: string;
    attemptNo: number;
    status: 'in_progress' | 'submitted' | 'graded';
    // When late answers were last decided on: marks given to the answers before that are refused (`gradeSubmission`).
    lateAt: number | null;
    // M05 T6 (LAB-03): with submittedAt, how long the attempt took.
    startedAt: Date;
    submittedAt: Date | null;
    late: boolean;
    autoSubmitted: boolean;
    total: number | null;
    student: { name: string; contact: string; rollNo: string };
    answers: Record<string, AnswerValue>;
    // M27 (WRT-05): `by`: who gave the marks, as the page names them; null where no person did.
    scores: Record<
      string,
      { marks: number; by: string | null; comment: string | null; criteria: Record<string, number> }
    >;
    // What each question has now, sent back with the marks (`scoreStamp`).
    stamps: Record<string, string>;
    // TP-07: seconds spent on each question.
    spent: Record<string, number>;
    flags: string[];
    endedBy: 'warnings' | 'teacher' | null;
    // Minutes the live monitor added (TP-08).
    addedMin: number;
    // TP-09 (LAB-03): per code question, its runs of the visible tests and every test as graded; when they were run.
    runs: Partial<Record<string, { at: Date; passed: number; total: number }[]>>;
    results: Partial<
      Record<string, { testCaseId: string; status: RunStatus; timeMs: number | null; memoryKb: number | null }[]>
    >;
    codeGradedAt: Date | null;
    // M27: when the nightly clean-up deleted the files in its answers.
    filesDeletedAt: Date | null;
  };
  languages: { key: string; label: string }[];
  // TP-11: questions whose answer is alike another hand-in's — whose, and how alike (0–1). A flag to look at.
  similar: { submissionId: string; name: string; question: number; score: number }[];
  // TP-08: null when the test was not proctored.
  proctor: {
    rules: NonNullable<Proctoring>;
    hard: number;
    soft: number;
    waived: boolean;
    // What the serious warnings take off, as if not waived.
    penalty: number;
    events: { type: ProctorEvent; at: Date; counted: boolean; detail: string | null }[];
    snapshots: { key: string; at: Date }[];
    // When the nightly clean-up deleted the snapshots.
    snapshotsDeletedAt: Date | null;
  } | null;
  previousId: string | null;
  // M04 decision 5: the next hand-in waiting for marks, after this one in the order they came in, else the first.
  nextToGradeId: string | null;
};

async function lateOf(
  doc: AssessmentRead,
  attempt: NonNullable<Awaited<ReturnType<typeof readSubmission>>>,
  canDecide: boolean,
): Promise<LateView | null> {
  const late = attempt.lateAnswers;
  if (!late || !attempt.submittedAt) return null;
  const { paper, submittedAt } = attempt;
  const [without, counted] = [false, true].map((counts) => withLate(attempt, late, paper, doc, counts));
  const marked = ({ scores }: typeof counted) =>
    totalOf(
      paper.filter((item) => scores[String(item._id)]),
      scores,
      doc.proctoring,
      attempt.proctor,
    ) ?? 0;
  const decider = late.decision?.by ? await User.findById(late.decision.by, { name: 1 }).lean() : null;
  return {
    heardAt: late.heardAt > attempt.startedAt ? late.heardAt : null,
    bySaves: attempt.via === 'edge',
    arrivedAt: late.arrivedAt,
    newestAt: late.newestAt,
    open: late.open,
    decision: late.decision
      ? {
          counted: late.decision.counted,
          at: late.decision.at,
          by: late.decision.by ? (decider?.name ?? 'Someone') : null,
          reason: late.decision.reason,
        }
      : null,
    canDecide,
    questions: paper.flatMap((item, i) => {
      const itemId = String(item._id);
      if (!(itemId in late.answers)) return [];
      const section = doc.sections.find((one) => one._id.equals(item.sectionId ?? ''));
      const visit = section && attempt.visits.find((one) => one.sectionId.equals(section._id));
      const rule = section && { id: String(section._id), durationMin: section.durationMin ?? null, locked: false };
      const closed =
        rule &&
        visit &&
        !sectionOpen(
          rule,
          { sectionId: rule.id, startedAt: visit.startedAt, closedAt: null },
          submittedAt,
          // The test's own end is no end of a section's.
          new Date(submittedAt.getTime() + 1),
        );
      const side = (one: typeof counted) => ({
        answer: answerOf(item.type, one.answers[itemId]),
        marks: one.scores[itemId]?.marks ?? null,
      });
      return [
        {
          itemId,
          number: i + 1,
          section: closed ? section.title : null,
          before: side(without),
          late: side(counted),
        },
      ];
    }),
    without: marked(without),
    with: marked(counted),
    unmarked: paper.flatMap((item, i) => (counted.scores[String(item._id)] ? [] : [i + 1])),
  };
}

// T6: one hand-in with the key beside each answer, for whoever teaches or oversees the class.
export async function getSubmissionForGrading(assessmentId: string, submissionId: string): Promise<GradingView> {
  const { access, offeringId, viewerId } = await testAccess(assessmentId);
  if (access === 'take') notFound();
  if (!Types.ObjectId.isValid(submissionId)) notFound();
  await db();
  const [doc, attempt, offering] = await Promise.all([
    readAssessment(assessmentId),
    readSubmission({ _id: submissionId, assessmentId }),
    offeringId ? Offering.findById(offeringId, { lockedAt: 1 }).lean() : null,
  ]);
  if (!attempt) notFound();
  const locked = Boolean(offering?.lockedAt);
  const order = { submittedAt: attempt.submittedAt ?? new Date(0), _id: attempt._id };
  const after = {
    $or: [{ submittedAt: { $gt: order.submittedAt } }, { submittedAt: order.submittedAt, _id: { $gt: order._id } }],
  };
  const before = {
    $or: [{ submittedAt: { $lt: order.submittedAt } }, { submittedAt: order.submittedAt, _id: { $lt: order._id } }],
  };
  const [user, previous, nextAfter, firstToGrade] = await Promise.all([
    Membership.findOne({ userId: attempt.studentId }, { name: 1, email: 1, rollNo: 1, loginId: 1 }).lean(),
    Submission.findOne({ assessmentId, status: { $in: ['submitted', 'graded'] }, ...before }, { _id: 1 })
      .sort({ submittedAt: -1, _id: -1 })
      .lean(),
    Submission.findOne({ assessmentId, status: 'submitted', ...after }, { _id: 1 })
      .sort({ submittedAt: 1, _id: 1 })
      .lean(),
    Submission.findOne({ assessmentId, status: 'submitted', _id: { $ne: attempt._id } }, { _id: 1 })
      .sort({ submittedAt: 1, _id: 1 })
      .lean(),
  ]);
  const titleOf = new Map(doc.sections.map((section) => [String(section._id), section.title]));
  const items = attempt.paper.map((raw) => {
    const item = teacherItemOf(raw);
    return { ...item, sectionTitle: item.sectionId ? (titleOf.get(item.sectionId) ?? null) : null };
  });
  const next = nextAfter ?? firstToGrade;
  const rules = proctoringOf(doc);
  const others = await Submission.find(
    { _id: { $in: attempt.similar.map((entry) => entry.submissionId) } },
    { studentId: 1 },
  ).lean();
  const markers = Object.values(attempt.scores ?? {}).flatMap(({ by }) => (by === 'auto' ? [] : [by]));
  const names = new Map(
    (await User.find({ _id: { $in: [...others.map((o) => o.studentId), ...markers] } }, { name: 1 }).lean()).map(
      (u) => [String(u._id), u.name],
    ),
  );
  const studentOf = new Map(others.map((o) => [String(o._id), String(o.studentId)]));
  const held = attempt.proctor;
  return {
    late: await lateOf(doc, attempt, access === 'manage' && !locked),
    path: assessmentPath(offeringId, assessmentId),
    // M20b (TST-03): a helper marks too.
    canGrade: (access === 'manage' || access === 'help') && !locked,
    aiReady: aiConfigured() && (await hasModule('ai')),
    locked,
    assessment: { id: String(doc._id), title: doc.title, maxMarks: doc.maxMarks, status: doc.status },
    items,
    submission: {
      id: String(attempt._id),
      attemptNo: attempt.attemptNo,
      status: attempt.status,
      lateAt: attempt.lateAnswers?.decision?.at.getTime() ?? null,
      startedAt: attempt.startedAt,
      submittedAt: attempt.submittedAt ?? null,
      late: attempt.late,
      autoSubmitted: attempt.autoSubmitted,
      total: attempt.total ?? null,
      student: { name: user?.name ?? 'Unknown student', contact: contactOf(user ?? {}), rollNo: user?.rollNo ?? '—' },
      answers: Object.fromEntries(items.map((item) => [item.id, answerOf(item.type, attempt.answers?.[item.id])])),
      scores: Object.fromEntries(
        Object.entries(attempt.scores ?? {}).map(([itemId, score]) => [
          itemId,
          {
            marks: score.marks,
            by: score.by === 'auto' ? null : score.by === viewerId ? 'You' : (names.get(score.by) ?? 'Someone'),
            comment: score.comment ?? null,
            criteria: Object.fromEntries((score.criteria ?? []).map((c) => [String(c.criterionId), c.marks])),
          },
        ]),
      ),
      stamps: Object.fromEntries(items.map((item) => [item.id, scoreStamp(attempt.scores?.[item.id])])),
      spent: attempt.spent ?? {},
      flags: attempt.flags.map(String),
      endedBy: attempt.endedBy ?? null,
      addedMin: held?.addedMin ?? 0,
      runs: Object.groupBy(
        attempt.runs.map((run) => ({ itemId: String(run.itemId), at: run.at, passed: run.passed, total: run.total })),
        (run) => run.itemId,
      ),
      results: Object.groupBy(
        attempt.results.map((r) => ({
          itemId: String(r.itemId),
          testCaseId: String(r.testCaseId),
          status: r.status,
          timeMs: r.timeMs ?? null,
          memoryKb: r.memoryKb ?? null,
        })),
        (r) => r.itemId,
      ),
      codeGradedAt: attempt.codeGradedAt ?? null,
      filesDeletedAt: attempt.filesDeletedAt ?? null,
    },
    languages: languageNames((await getSettings('codeRunner')).languages),
    similar: attempt.similar.map((entry) => ({
      submissionId: String(entry.submissionId),
      name: names.get(studentOf.get(String(entry.submissionId)) ?? '') ?? 'Someone',
      question: attempt.paper.findIndex((item) => item._id.equals(entry.itemId)) + 1,
      score: entry.score,
    })),
    proctor: rules
      ? {
          rules,
          hard: held?.hard ?? 0,
          soft: held?.soft ?? 0,
          waived: held?.waived ?? false,
          penalty: proctorPenalty(held?.hard ?? 0, rules.penaltyEach, false),
          events: (held?.events ?? []).map((e) => ({
            type: e.type,
            at: e.at,
            counted: e.counted,
            detail: e.detail ?? null,
          })),
          snapshots: (held?.snapshots ?? []).map((snapshot) => ({ key: snapshot.key, at: snapshot.at })),
          snapshotsDeletedAt: held?.snapshotsDeletedAt ?? null,
        }
      : null,
    previousId: previous ? String(previous._id) : null,
    nextToGradeId: next ? String(next._id) : null,
  };
}

export type TestResults = {
  path: string;
  canManage: boolean;
  assessment: { id: string; title: string; maxMarks: number; status: AssessmentDoc['status']; state: DisplayState };
  rules: ResultRules;
  // Null until the testStats job has run once.
  stats: {
    computedAt: Date;
    takers: number;
    averagePct: number | null;
    highestPct: number | null;
    histogram: number[];
    flagged: number;
    // The questions to look at first: very hard or very easy, or weak at telling stronger takers from weaker ones.
    items: {
      key: string;
      title: string;
      type: ItemType;
      sectionTitle: string | null;
      cos: string[];
      n: number;
      correctPct: number;
      difficulty: string | null;
      discrimination: number | null;
      discriminationLabel: string | null;
      wrongPick: { text: string; pct: number } | null;
      lookAt: boolean;
    }[];
  } | null;
  // TP-12: the Excel export and the reports PDF, once anyone has handed in (null before).
  files: Record<(typeof STAFF_FILE_KINDS)[number], TestFileState> | null;
};

// TP-11 (mock-up C6): how a test went, from the testStats job's last run — takers, average, highest, the score
// histogram, similar answers and each question's analysis. Whoever manages or oversees the test reads it.
export async function getTestResults(assessmentId: string): Promise<TestResults> {
  const { access, offeringId } = await testAccess(assessmentId);
  if (access === 'take') notFound();
  await db();
  const doc = await readAssessment(assessmentId);
  const [stats, course, handedIn, files] = await Promise.all([
    TestStats.findById(doc._id).lean(),
    offeringId
      ? Offering.findById(offeringId, { courseId: 1 })
          .lean()
          .then((o) => (o ? Course.findById(o.courseId, { 'cos._id': 1, 'cos.code': 1 }).lean() : null))
      : null,
    Submission.exists({ assessmentId: doc._id, status: { $in: ['submitted', 'graded'] } }),
    TestFile.find({ assessmentId: doc._id, submissionId: null, kind: { $in: STAFF_FILE_KINDS } }).lean(),
  ]);
  const now = new Date();
  // The staff choose when to make a file again, so a made one stays ready (its time shows).
  const fileOf = (kind: TestFileKind) =>
    fileState(
      files.find((file) => file.kind === kind),
      now,
      null,
    );
  const coCode = new Map((course?.cos ?? []).map((co) => [String(co._id), co.code]));
  const items = (stats?.items ?? []).map((item) => {
    const difficulty = difficultyLabel(item.correctPct);
    const discrimination = item.discrimination ?? null;
    const weak = discriminationLabel(discrimination);
    return {
      key: String(item.key),
      title: item.title,
      type: item.type,
      sectionTitle: item.sectionTitle ?? null,
      cos: item.coIds.flatMap((id) => coCode.get(String(id)) ?? []),
      n: item.n,
      correctPct: item.correctPct,
      difficulty,
      discrimination,
      discriminationLabel: weak,
      wrongPick: item.wrongPick?.text ? { text: item.wrongPick.text, pct: item.wrongPick.pct ?? 0 } : null,
      lookAt: difficulty === 'very hard' || difficulty === 'very easy' || weak === 'weak',
    };
  });
  return {
    path: assessmentPath(offeringId, assessmentId),
    canManage: access === 'manage',
    assessment: {
      id: assessmentId,
      title: doc.title,
      maxMarks: doc.maxMarks,
      status: doc.status,
      state: stateOf(doc, now),
    },
    rules: rulesOf(doc),
    files: handedIn ? { results_xlsx: fileOf('results_xlsx'), reports_pdf: fileOf('reports_pdf') } : null,
    stats: stats
      ? {
          computedAt: stats.computedAt,
          takers: stats.takers,
          averagePct: stats.averagePct ?? null,
          highestPct: stats.highestPct ?? null,
          histogram: stats.histogram,
          flagged: stats.flagged,
          items: items.sort(
            (a, b) => Number(b.lookAt) - Number(a.lookAt) || (a.discrimination ?? 1) - (b.discrimination ?? 1),
          ),
        }
      : null,
  };
}

export type MonitorRow = {
  id: string;
  student: { name: string; contact: string };
  answered: number;
  questions: number;
  deadlineAt: Date;
  // Extra time for this person plus the minutes the monitor added.
  extraMin: number;
  hard: number;
  soft: number;
  // The kinds of serious warning, in the order they first happened.
  warnings: ProctorEvent[];
  lastSeenAt: Date | null;
};

export type Monitor = {
  path: string;
  canAct: boolean;
  // M20b (TST-03): a helper gives minutes too.
  canGiveTime: boolean;
  assessment: { id: string; title: string; proctoring: Proctoring; state: DisplayState };
  counts: { writing: number; handedIn: number; warned: number; lost: number };
  rows: MonitorRow[];
  // M20c (EXM-06), a test the edge takes: how many started, are answering and handed in (null while its room does not
  // answer), instead of a list of who is writing. `minutes` are everyone's extra ones; `canEnd` is false for a quiz
  // between lessons, which never closes.
  edge: { counts: RoomCounts | null; minutes: number; endedAt: Date | null; canEnd: boolean } | null;
  now: Date;
};

// TP-08: the live monitor — who is writing now, how far they are, their time and warnings, and when each runner was
// last heard from (a page of the attempts running, in the order they started). Whoever manages the test acts on it; a
// head of department watches.
export async function getMonitor(assessmentId: string, page: number): Promise<Monitor> {
  const { access, offeringId } = await testAccess(assessmentId);
  if (access === 'take') notFound();
  await db();
  const doc = await readAssessment(assessmentId);
  const now = new Date();
  const running = { $eq: ['$status', 'in_progress'] };
  const [[counts], raw, out, arrived, step] = await Promise.all([
    Submission.aggregate<Monitor['counts']>([
      { $match: { assessmentId: doc._id } },
      {
        $group: {
          _id: null,
          writing: { $sum: { $cond: [running, 1, 0] } },
          handedIn: { $sum: { $cond: [running, 0, 1] } },
          warned: { $sum: { $cond: [{ $and: [running, { $gt: [{ $ifNull: ['$proctor.hard', 0] }, 0] }] }, 1, 0] } },
          lost: {
            $sum: {
              $cond: [
                {
                  $and: [
                    running,
                    { $lt: [{ $ifNull: ['$proctor.lastBeatAt', '$startedAt'] }, new Date(now.getTime() - GAP_MS)] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      { $project: { _id: 0 } },
    ]),
    Submission.aggregate<{
      _id: Types.ObjectId;
      studentId: Types.ObjectId;
      deadlineAt: Date;
      answered: number;
      questions: number;
      addedMin: number;
      hard: number;
      soft: number;
      kinds: ProctorEvent[];
      lastBeatAt: Date | null;
    }>([
      { $match: { assessmentId: doc._id, status: 'in_progress' } },
      { $sort: { submittedAt: 1, _id: 1 } },
      { $skip: (page - 1) * pageSize },
      { $limit: pageSize },
      {
        $project: {
          studentId: 1,
          deadlineAt: 1,
          answered: { $size: { $objectToArray: { $ifNull: ['$answers', {}] } } },
          questions: { $size: { $ifNull: ['$paper', []] } },
          addedMin: { $ifNull: ['$proctor.addedMin', 0] },
          hard: { $ifNull: ['$proctor.hard', 0] },
          soft: { $ifNull: ['$proctor.soft', 0] },
          kinds: {
            $map: {
              input: { $filter: { input: { $ifNull: ['$proctor.events', []] }, cond: '$$this.counted' } },
              in: '$$this.type',
            },
          },
          lastBeatAt: { $ifNull: ['$proctor.lastBeatAt', null] },
        },
      },
    ]),
    sittingsNow(doc),
    countArrived(doc._id),
    offeringId ? Lesson.exists({ assessmentId: doc._id }) : null,
  ]);
  const { writing, handedIn } = counts ?? { writing: 0, handedIn: 0 };
  // Those who began on our server, in the moment before the test was packed, are counted with the room's.
  const handedInHere = handedIn - (out ? arrived : 0);
  const edgeCounts =
    out === 'unheard'
      ? null
      : {
          started: writing + handedInHere + (out?.started ?? 0),
          answering: writing + (out?.answering ?? 0),
          handedIn: handedInHere + (out?.handedIn ?? 0),
        };
  const users = await Membership.find(
    { userId: { $in: raw.map((r) => r.studentId) } },
    { userId: 1, name: 1, email: 1, loginId: 1 },
  )
    .lean()
    .then((members) => members.map(asPerson));
  const userOf = new Map(users.map((u) => [String(u._id), u]));
  const extraOf = new Map(doc.extraTime.map((entry) => [String(entry.userId), entry.minutes]));
  return {
    path: assessmentPath(offeringId, assessmentId),
    canAct: access === 'manage',
    canGiveTime: access === 'manage' || access === 'help',
    assessment: { id: assessmentId, title: doc.title, proctoring: proctoringOf(doc), state: stateOf(doc, now) },
    counts: counts ?? { writing: 0, handedIn: 0, warned: 0, lost: 0 },
    rows: raw.map((r) => {
      const user = userOf.get(String(r.studentId));
      return {
        id: String(r._id),
        student: { name: user?.name ?? 'Unknown', contact: contactOf(user ?? {}) },
        answered: r.answered,
        questions: r.questions,
        deadlineAt: r.deadlineAt,
        extraMin: (extraOf.get(String(r.studentId)) ?? 0) + r.addedMin,
        hard: r.hard,
        soft: r.soft,
        warnings: [...new Set(r.kinds)],
        lastSeenAt: r.lastBeatAt,
      };
    }),
    edge: doc.pack
      ? {
          counts: edgeCounts,
          minutes: doc.minutes ?? 0,
          endedAt: endedIn(doc.lateUntil ?? doc.closesAt, doc.endedAt),
          canEnd: !step,
        }
      : null,
    now,
  };
}

export type RecordCell =
  | { kind: 'graded'; total: number; maxMarks: number; submissionId: string }
  | { kind: 'to_grade'; submissionId: string }
  | { kind: 'writing' }
  | { kind: 'missing' }
  | { kind: 'not_yet' };

export type RecordsGrid = {
  canTeach: boolean;
  columns: {
    id: string;
    title: string;
    mode: AssessmentMode;
    closesAt: Date;
    lateUntil: Date | null;
    state: DisplayState;
  }[];
  rows: { id: string; name: string; rollNo: string; cells: Record<string, RecordCell> }[];
  total: number;
};

// T7 (REC-01–REC-04): active students by roll number × the class's published record assessments. An offering holds at
// most MAX_ENROLLMENTS students and 200 assessments (A-83, A-102), so both sides are bounded reads; a cell is the
// student's latest attempt.
export async function getRecordsGrid(offeringId: string, page: number, q?: string): Promise<RecordsGrid> {
  const { access, canTeach } = await viewerAccess(offeringId);
  await requireModule('evaluation');
  if (access === 'learn') notFound();
  await db();
  const now = new Date();
  const [records, enrolled] = await Promise.all([
    Assessment.find(
      { offeringId, mode: { $in: RECORD_MODES }, status: { $ne: 'draft' } },
      { title: 1, mode: 1, opensAt: 1, closesAt: 1, lateUntil: 1, status: 1, maxMarks: 1 },
    )
      .sort({ opensAt: 1, _id: 1 })
      .limit(ASSESSMENT_LIMITS.perOffering)
      .lean(),
    Enrollment.distinct('studentId', { offeringId, status: 'active' }),
  ]);
  const term = q?.trim();
  const memberFilter = {
    userId: { $in: enrolled },
    ...(term
      ? {
          $or: [
            { rollNo: { $regex: `^${escapeRegex(term)}`, $options: 'i' } },
            { name: { $regex: escapeRegex(term), $options: 'i' } },
          ],
        }
      : {}),
  };
  const [students, total] = await Promise.all([
    Membership.find(memberFilter, { userId: 1, name: 1, rollNo: 1 })
      .sort({ rollNo: 1, _id: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean()
      .then((members) => members.map(asPerson)),
    Membership.countDocuments(memberFilter),
  ]);
  const attempts = await Submission.find(
    { assessmentId: { $in: records.map((r) => r._id) }, studentId: { $in: students.map((s) => s._id) } },
    { assessmentId: 1, studentId: 1, attemptNo: 1, status: 1, total: 1 },
  ).lean();
  const latest = new Map<string, (typeof attempts)[number]>();
  for (const a of attempts) {
    const key = `${a.studentId}:${a.assessmentId}`;
    const seen = latest.get(key);
    if (!seen || a.attemptNo > seen.attemptNo) latest.set(key, a);
  }
  return {
    canTeach,
    columns: records.map((r) => ({
      id: String(r._id),
      title: r.title,
      mode: r.mode,
      closesAt: r.closesAt,
      lateUntil: r.lateUntil ?? null,
      state: stateOf(r, now),
    })),
    rows: students.map((s) => ({
      id: String(s._id),
      name: s.name,
      rollNo: s.rollNo ?? '—',
      cells: Object.fromEntries(
        records.map((r): [string, RecordCell] => {
          const a = latest.get(`${s._id}:${r._id}`);
          if (a?.status === 'graded' && a.total !== null && a.total !== undefined) {
            return [
              String(r._id),
              { kind: 'graded', total: a.total, maxMarks: r.maxMarks, submissionId: String(a._id) },
            ];
          }
          if (a?.status === 'submitted') return [String(r._id), { kind: 'to_grade', submissionId: String(a._id) }];
          if (a?.status === 'in_progress') return [String(r._id), { kind: 'writing' }];
          return [
            String(r._id),
            { kind: stateOf(r, now) === 'closed' || stateOf(r, now) === 'results' ? 'missing' : 'not_yet' },
          ];
        }),
      ),
    })),
    total,
  };
}

export type DueSoonRow = {
  id: string;
  offeringId: string;
  title: string;
  offeringTitle: string;
  closesAt: Date;
  started: boolean;
};

// Home (M04 decision 1, A-105): open assessments of the student's courses closing within seven days that they have not
// handed in, soonest first.
export async function listDueSoon(): Promise<DueSoonRow[]> {
  const viewer = await requireViewer('member');
  if (!(await hasModule('assessments'))) return [];
  await db();
  const now = new Date();
  const offerings = await Offering.find(
    {
      _id: { $in: await enrolledOfferingIds(viewer.id) },
      status: { $ne: 'draft' },
    },
    { title: 1 },
  ).lean();
  const due = await Assessment.find(
    {
      offeringId: { $in: offerings.map((o) => o._id) },
      status: 'published',
      opensAt: { $lte: now },
      closesAt: { $gt: now, $lte: new Date(now.getTime() + 7 * DAY_MS) },
    },
    { offeringId: 1, title: 1, closesAt: 1 },
  )
    .sort({ closesAt: 1 })
    .limit(50)
    .lean();
  const mine = await Submission.find(
    { assessmentId: { $in: due.map((a) => a._id) }, studentId: viewer.id },
    { assessmentId: 1, status: 1 },
  ).lean();
  const titleOf = new Map(offerings.map((o) => [String(o._id), o.title]));
  return due
    .filter((a) => !mine.some((s) => s.assessmentId.equals(a._id) && s.status !== 'in_progress'))
    .slice(0, 5)
    .map((a) => ({
      id: String(a._id),
      offeringId: String(a.offeringId),
      title: a.title,
      offeringTitle: titleOf.get(String(a.offeringId)) ?? '',
      closesAt: a.closesAt,
      started: mine.some((s) => s.assessmentId.equals(a._id)),
    }));
}

export type ToGradeRow = {
  id: string;
  offeringId: string;
  title: string;
  offeringTitle: string;
  toGrade: number;
  graded: number;
};

// Home (M04 decision 1): published assessments of the classes the viewer teaches with hand-ins waiting for marks, the
// most waiting first, with how many are already marked.
export async function listToGrade(): Promise<ToGradeRow[]> {
  const viewer = await requireViewer('member');
  if (!(await hasModule('assessments'))) return [];
  await db();
  const offerings = await Offering.find(
    { $or: [{ facultyIds: viewer.staffId }, { assistantIds: viewer.staffId }], status: { $ne: 'completed' } },
    { title: 1 },
  )
    .limit(100)
    .lean();
  const published = await Assessment.find(
    { offeringId: { $in: offerings.map((o) => o._id) }, status: 'published' },
    { offeringId: 1, title: 1 },
  )
    .limit(ASSESSMENT_LIMITS.perOffering)
    .lean();
  const waiting = await Submission.aggregate<{ _id: Types.ObjectId; n: number; graded: number }>([
    { $match: { assessmentId: { $in: published.map((a) => a._id) }, status: { $in: ['submitted', 'graded'] } } },
    {
      $group: {
        _id: '$assessmentId',
        n: { $sum: { $cond: [{ $eq: ['$status', 'submitted'] }, 1, 0] } },
        graded: { $sum: { $cond: [{ $eq: ['$status', 'graded'] }, 1, 0] } },
      },
    },
    { $match: { n: { $gt: 0 } } },
    { $sort: { n: -1 } },
    { $limit: 5 },
  ]);
  const assessmentOf = new Map(published.map((a) => [String(a._id), a]));
  const titleOf = new Map(offerings.map((o) => [String(o._id), o.title]));
  return waiting.flatMap((w) => {
    const a = assessmentOf.get(String(w._id));
    return a
      ? [
          {
            id: String(a._id),
            offeringId: String(a.offeringId),
            title: a.title,
            offeringTitle: titleOf.get(String(a.offeringId)) ?? '',
            toGrade: w.n,
            graded: w.graded,
          },
        ]
      : [];
  });
}

const problemsOf = (test: AssessmentDoc) => testProblems({ ...test, showExplanations: rulesOf(test).showExplanations });

// M27 (EXM-10): a paper that phones fetch before the start and that is long in coming. Weighed by what is stored, which
// is near enough to what is packed; one that is light before it is squeezed is not squeezed to find out.
async function weightOf(test: AssessmentDoc): Promise<Problem[]> {
  if (test.status !== 'draft' || !sitsAtEdge(test)) return [];
  const words = JSON.stringify([test.items, test.sections]);
  if (!paperWeight(Buffer.byteLength(words), 0).heavy) return [];
  const { bytes, seconds, heavy } = paperWeight((await promisify(gzip)(words)).length, 0);
  const text = `This paper is ${formatBytes(bytes)} and takes ${seconds} seconds to arrive on a slow phone`;
  return heavy ? [{ text, stops: false }] : [];
}

// M20 (SMP-07): publishing an assessment, from the Assessments tab and for a quiz step from Lessons: every check, the
// write and its audit, and the course's students told unless asked not to. Callers check who may.
export async function publishAssessmentRecord(
  assessment: AssessmentDoc & { _id: Types.ObjectId },
  actorId: string,
  { notify: tell }: { notify: boolean },
): Promise<void> {
  if (assessment.status !== 'draft') throw new AppError('CONFLICT', 'This assessment is already published.');
  if (assessment.items.length === 0 && !assessment.sections.some((section) => section.draw)) {
    throw new AppError('VALIDATION', 'Add at least one question first.');
  }
  // M04b: every draw must be possible from the bank as it is now.
  const short = shortfallMessages(assessment.sections, await sectionPools(assessment));
  if (short.length > 0) throw new AppError('VALIDATION', `${short[0]}.`);
  const stop = problemsOf(assessment).find((problem) => problem.stops);
  if (stop) throw new AppError('VALIDATION', `${stop.text}.`);
  const offering = assessment.offeringId
    ? await Offering.findById(assessment.offeringId, { category: 1, title: 1 }).lean()
    : null;
  const untagged = assessment.items.flatMap((item, i) => (item.coIds.length === 0 ? [i + 1] : []));
  if (offering?.category === 'ugc' && untagged.length > 0 && (await hasModule('outcomes'))) {
    const list = untagged.length === 1 ? `question ${untagged[0]}` : `questions ${untagged.join(', ')}`;
    throw new AppError('VALIDATION', `Tag ${list} with a course outcome before publishing.`);
  }
  const drafts = assessment.items.flatMap((item, i) => (item.aiDraft ? [i + 1] : []));
  if (drafts.length > 0) {
    const list = drafts.length === 1 ? `question ${drafts[0]}` : `questions ${drafts.join(', ')}`;
    throw new AppError(
      'VALIDATION',
      `Review the AI draft${drafts.length === 1 ? '' : 's'} (${list}) before publishing.`,
    );
  }
  const unbalanced = assessment.items.flatMap((item, i) =>
    item.rubric && rubricTotal(item.rubric.map((row) => row.maxMarks)) !== item.maxMarks ? [i + 1] : [],
  );
  if (unbalanced.length > 0) {
    throw new AppError('VALIDATION', `The rubric of question ${unbalanced.join(', ')} does not add up to its marks.`);
  }
  const now = new Date();
  await mongoose.connection.transaction(async (session) => {
    const written = await Assessment.updateOne(
      { _id: assessment._id, status: 'draft' },
      // M23 (INS-06): one that is open already needs no reminder that it opened.
      { $set: { status: 'published', publishedAt: now, ...(assessment.opensAt <= now && { openNotifiedAt: now }) } },
      { session },
    );
    if (written.modifiedCount === 0) throw new AppError('CONFLICT', 'This assessment is already published.');
    await writeAudit(
      {
        actorId,
        action: 'assessment.published',
        entity: 'assessment',
        entityId: String(assessment._id),
        offeringId: assessment.offeringId ? String(assessment.offeringId) : undefined,
        before: { status: 'draft' },
        after: { status: 'published' },
      },
      session,
    );
  });
  await queuePack(String(assessment._id));
  // M20b (TST-02): those a standalone test is given to are told, in the worker; a share link tells nobody.
  if (!assessment.offeringId && tell) await queueTestGiven(String(assessment._id));
  // COM-03: a course's students are told, in the worker too (M23).
  if (offering && tell) await queuePublished('assessmentPublished', String(assessment._id));
}
