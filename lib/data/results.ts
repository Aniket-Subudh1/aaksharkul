import 'server-only';
import mongoose, { type Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { correctionFor, gradableOf } from '@/lib/data/attempts';
import type { PaperItem } from '@/lib/data/papers';
import { db } from '@/lib/db';
import { withCorrection, type Correction } from '@/lib/domain/corrections';
import { proctorPenalty } from '@/lib/domain/proctoring';
import { bandOf, breakdown } from '@/lib/domain/results';
import { docOf, plainText } from '@/lib/domain/rich-text';
import { roundHalfUp } from '@/lib/domain/round';
import { earnsCertificate } from '@/lib/domain/test-files';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Order } from '@/lib/models/order';
import { Submission, type SubmissionDoc } from '@/lib/models/submission';
import { TestStats } from '@/lib/models/test-stats';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { queueAttainment, queueInternalMarks, queueTestStats, queuePublished } from '@/lib/queue';
import type { ReleaseRule } from '@/lib/schemas/assessment';
import { acrossWorkspaces, withWorkspace } from '@/lib/tenancy';

type StoredAnswer = NonNullable<SubmissionDoc['answers']>[string];

// TP-11: when a test's results go out and what they show (an assessment saved before M04b has none: the defaults).
export type ResultRules = {
  release: ReleaseRule;
  showAnswers: boolean;
  showExplanations: boolean;
  leaderboard: boolean;
  // TP-12: certificates from this percentage; null gives none.
  certificateFromPct: number | null;
  bands: { label: string; minPct: number }[];
};

export const rulesOf = ({ results: r }: Pick<AssessmentDoc, 'results'>): ResultRules => ({
  release: r?.release ?? 'manual',
  showAnswers: r?.showAnswers ?? false,
  showExplanations: r?.showExplanations ?? false,
  leaderboard: r?.leaderboard ?? false,
  certificateFromPct: r?.certificateFromPct ?? null,
  bands: (r?.bands ?? []).map((band) => ({ label: band.label, minPct: band.minPct })),
});

// What an option, a step or a side of a pair says, by its id: in the question's second language where `texts` has it
// (`SecondText`), else in its first.
function wordsOf(item: PaperItem, texts: Record<string, string>) {
  const own = new Map([
    ...(item.options ?? []).map((option): [string, string] => [String(option._id), option.text]),
    ...(item.pairs ?? []).flatMap((pair): [string, string][] => [
      [String(pair._id), pair.left],
      [String(pair.rightId), pair.right],
    ]),
  ]);
  return (id: Types.ObjectId | string) => texts[String(id)] ?? own.get(String(id)) ?? '?';
}

// An answer in words, for the results page (TP-11) and the files made from it (TP-12). Written and uploaded answers say
// what they are; code is called `code` ("Your code" to its writer).
export function givenText(
  item: PaperItem,
  answer: StoredAnswer | undefined,
  code: string,
  texts: Record<string, string> = {},
): string | null {
  const word = wordsOf(item, texts);
  switch (item.type) {
    case 'mcq':
      return answer?.optionId ? word(answer.optionId) : null;
    case 'msq':
      return answer?.optionIds?.length ? answer.optionIds.map(word).join(', ') : null;
    case 'ordering':
      return answer?.optionIds?.length ? answer.optionIds.map(word).join(' → ') : null;
    case 'true_false':
      return typeof answer?.truth === 'boolean' ? (answer.truth ? 'True' : 'False') : null;
    case 'numeric':
      return typeof answer?.value === 'number' ? String(answer.value) : null;
    case 'fill_blank':
      return answer?.texts?.some((text) => text.trim()) ? answer.texts.join(' · ') : null;
    case 'matching':
      return answer?.matches?.length
        ? answer.matches.map((m) => `${word(m.left)} → ${word(m.right)}`).join('; ')
        : null;
    case 'text': {
      const text = plainText(docOf(answer?.text)).trim();
      return text ? (text.length > 200 ? `${text.slice(0, 199)}…` : text) : null;
    }
    case 'code':
      return answer?.code?.source.trim() ? code : null;
    case 'file':
      return answer?.files?.length ? `${answer.files.length} file${answer.files.length === 1 ? '' : 's'}` : null;
  }
}

// The right answer in words. M20b (TST-04): by the key that now holds, when the question was put right; a question
// given to everyone or left out has no one right answer to show.
export function correctText(
  item: PaperItem,
  correction: Correction | null = null,
  texts: Record<string, string> = {},
): string | null {
  if (correction && correction.kind !== 'answer') return null;
  const keyed = withCorrection(gradableOf(item), correction);
  const key = keyed.answer;
  const word = wordsOf(item, texts);
  switch (item.type) {
    case 'mcq':
      return key?.optionId ? [key.optionId, ...(keyed.accept ?? [])].map(word).join(' or ') : null;
    case 'msq':
      return key?.optionIds?.length ? key.optionIds.map(word).join(', ') : null;
    case 'ordering':
      return key?.optionIds?.length ? key.optionIds.map(word).join(' → ') : null;
    case 'true_false':
      return typeof key?.truth === 'boolean' ? (key.truth ? 'True' : 'False') : null;
    case 'numeric':
      return typeof key?.value === 'number' ? `${key.value}${key.tolerance ? ` ± ${key.tolerance}` : ''}` : null;
    case 'fill_blank':
      return keyed.blanks ? keyed.blanks.map((blank) => blank.accepted[0] ?? '').join(' · ') : null;
    case 'matching':
      return keyed.pairs ? keyed.pairs.map((pair) => `${word(pair.id)} → ${word(pair.rightId)}`).join('; ') : null;
    case 'text':
    case 'code':
    case 'file':
      return null;
  }
}

export type ResultFigures = {
  total: number;
  maxMarks: number;
  pct: number;
  // TP-11: the recommendation band the percentage reaches ("Recommended"), if the test has bands.
  band: string | null;
  // Once the results are published and worked out: the place among everyone who took it.
  standing: { rank: number; of: number; percentile: number } | null;
  // TP-08: serious warnings on the counted attempt, and the marks they cost (0 when none or waived).
  warnings: number;
  penalty: number;
  // TP-11: marks per section and per course outcome (an outcome by its code and statement).
  sections: { title: string; marks: number; maxMarks: number }[];
  outcomes: { code: string; statement: string; marks: number; maxMarks: number }[];
};

// TP-11 and TP-12: a counted attempt's figures, the same on its result page, scorecard and certificate. `takers` is
// given once the results are published and worked out; the course's outcomes name the per-outcome marks.
export function figuresOf(
  test: Pick<AssessmentDoc, 'maxMarks' | 'sections' | 'proctoring' | 'results' | 'corrections'>,
  paper: { paper: readonly PaperItem[] } & Pick<SubmissionDoc, 'scores' | 'rank' | 'percentile'> & {
      proctor?: Pick<NonNullable<SubmissionDoc['proctor']>, 'hard' | 'waived'> | null;
    },
  total: number,
  { takers, cos }: { takers: number | null; cos: readonly { _id: Types.ObjectId; code: string; statement: string }[] },
): ResultFigures {
  const pct = test.maxMarks > 0 ? roundHalfUp((100 * total) / test.maxMarks, 2) : 0;
  const sectionTitle = new Map(test.sections.map((section) => [String(section._id), section.title]));
  const marksOf = (item: PaperItem) => paper.scores?.[String(item._id)]?.marks ?? null;
  // M20b (TST-04): a question left out counts in no section's and no outcome's maximum, as it counts in no total.
  const counted = paper.paper.filter((item) => correctionFor(item, test.corrections)?.kind !== 'leave_out');
  const bySection = breakdown(
    counted.flatMap((item) =>
      item.sectionId ? [{ groups: [String(item.sectionId)], maxMarks: item.maxMarks, marks: marksOf(item) }] : [],
    ),
  );
  const byCo = breakdown(
    counted.map((item) => ({ groups: item.coIds.map(String), maxMarks: item.maxMarks, marks: marksOf(item) })),
  );
  return {
    total,
    maxMarks: test.maxMarks,
    pct,
    band: bandOf(pct, rulesOf(test).bands),
    standing:
      takers !== null && paper.rank !== null && paper.rank !== undefined
        ? { rank: paper.rank, of: takers, percentile: paper.percentile ?? 0 }
        : null,
    warnings: paper.proctor?.hard ?? 0,
    penalty: proctorPenalty(
      paper.proctor?.hard ?? 0,
      test.proctoring?.penaltyEach ?? 0,
      paper.proctor?.waived ?? false,
    ),
    sections: [...bySection].map(([id, sum]) => ({ title: sectionTitle.get(id) ?? 'Section', ...sum })),
    outcomes: cos.flatMap((co) => {
      const sum = byCo.get(String(co._id));
      return sum ? [{ code: co.code, statement: co.statement, ...sum }] : [];
    }),
  };
}

// T6 and TP-11: publishing a test's results — by hand (publishResults) or by its release rule (the hourly sweep,
// whose actor is whoever chose the rule). The status change and its audit entry commit together; then the
// worker tells everyone who handed in and works out the ranks. False when they were already out. The worker calls this
// too, so it imports nothing from next/* or the session.
export async function releaseResults(
  test: { _id: Types.ObjectId; offeringId?: Types.ObjectId | null },
  actorId: string,
  now: Date,
  reason?: string,
): Promise<boolean> {
  const released = await mongoose.connection.transaction(async (session) => {
    const written = await Assessment.updateOne(
      { _id: test._id, status: 'published' },
      { $set: { status: 'results_published', resultsPublishedAt: now } },
      { session },
    );
    if (written.modifiedCount === 0) return false;
    await writeAudit(
      {
        actorId,
        action: 'assessment.results_published',
        entity: 'assessment',
        entityId: String(test._id),
        offeringId: test.offeringId ? String(test.offeringId) : undefined,
        ...(reason ? { reason } : {}),
        before: { status: 'published' },
        after: { status: 'results_published' },
      },
      session,
    );
    return true;
  });
  if (!released) return false;
  await queuePublished('resultsPublished', String(test._id));
  await queueTestStats(String(test._id));
  // M06, M09: a course's published results count toward its internal marks and its attainment (A-20).
  if (test.offeringId) {
    await queueInternalMarks(String(test.offeringId));
    await queueAttainment(String(test.offeringId));
  }
  return true;
}

// What a certificate's public check states: of a test, what its taker scored; of a course (M21, STO-12), that its
// learner finished it.
// `issuedBy` (M25, SIT-06): the workspace, when it has the own-domain add-on and so issues in its own name; null: we do.
export type CertificateCheck = (TestCertificate | CourseCertificate) & { issuedBy: string | null };

export type CourseCertificate = {
  of: 'course';
  name: string;
  course: string;
  workspace: string;
  completedOn: Date;
  // False once the course is no longer theirs: the enrolment was dropped, or its order refunded.
  valid: boolean;
};

export type TestCertificate = {
  of: 'test';
  name: string;
  test: string;
  // The course (its code and title), or null for a standalone test.
  course: string | null;
  takenOn: Date;
  pct: number;
  band: string | null;
  standing: { rank: number; of: number } | null;
  // False when a later change of marks took the result below the test's threshold.
  valid: boolean;
  // M20b (TST-04): when a question of the test was last put right, if any was: a certificate that is no longer
  // valid says so with this date.
  correctedAt: Date | null;
};

// TP-12: the public check of a certificate (/v/<code>) for whoever holds one — no session. It states what the
// certificate states, read from the record as it is now.
// `at`: the workspace whose address or own domain the check was opened on, if it was. There only that workspace's
// certificates are found (M25): nothing on a workspace's pages speaks for another, or for us.
export async function getCertificate(code: string, at?: string): Promise<CertificateCheck | null> {
  await db();
  // M19: a certificate code is unique on the platform and checked signed out; its paper names the workspace.
  const paper = await acrossWorkspaces(() => Submission.findOne({ certificateCode: code }, { workspaceId: 1 }).lean());
  // M21 (STO-12): then a course's certificate of completion, whose code is unique on the platform too.
  const finished = paper
    ? null
    : await acrossWorkspaces(() => Enrollment.findOne({ 'certificate.code': code }, { workspaceId: 1 }).lean());
  const workspaceId = paper?.workspaceId ?? finished?.workspaceId;
  const workspace = workspaceId && (await Workspace.findById(workspaceId, { name: 1, slug: 1, modules: 1 }).lean());
  if (!workspace || (at !== undefined && workspace.slug !== at)) return null;
  const stated = await withWorkspace(String(workspace._id), (): Promise<TestCertificate | CourseCertificate | null> =>
    paper ? certificateIn(code) : completionIn(code),
  );
  return stated && { ...stated, issuedBy: workspace.modules.includes('site') ? workspace.name : null };
}

async function completionIn(code: string): Promise<CourseCertificate | null> {
  const enrolment = await Enrollment.findOne(
    { 'certificate.code': code },
    { workspaceId: 1, offeringId: 1, studentId: 1, status: 1, completedAt: 1, orderId: 1 },
  ).lean();
  if (!enrolment?.completedAt) return null;
  const [course, member, account, workspace, refunded] = await Promise.all([
    Offering.findById(enrolment.offeringId, { title: 1 }).lean(),
    Membership.findOne({ userId: enrolment.studentId }, { name: 1 }).lean(),
    User.findById(enrolment.studentId, { name: 1 }).lean(),
    Workspace.findById(enrolment.workspaceId, { name: 1 }).lean(),
    enrolment.orderId ? Order.exists({ _id: enrolment.orderId, status: { $in: ['refunding', 'refunded'] } }) : null,
  ]);
  const name = member?.name ?? account?.name;
  if (!course || !name || !workspace) return null;
  return {
    of: 'course',
    name,
    course: course.title,
    workspace: workspace.name,
    completedOn: enrolment.completedAt,
    valid: enrolment.status === 'active' && !refunded,
  };
}

async function certificateIn(code: string): Promise<TestCertificate | null> {
  const paper = await Submission.findOne(
    { certificateCode: code },
    { assessmentId: 1, studentId: 1, status: 1, total: 1, rank: 1, submittedAt: 1, startedAt: 1 },
  ).lean();
  if (!paper) return null;
  const [test, person] = await Promise.all([
    Assessment.findById(paper.assessmentId, {
      title: 1,
      maxMarks: 1,
      results: 1,
      offeringId: 1,
      status: 1,
      'corrections.at': 1,
    }).lean(),
    User.findById(paper.studentId, { name: 1 }).lean(),
  ]);
  if (!test || !person) return null;
  const [course, stats] = await Promise.all([
    test.offeringId
      ? Offering.findById(test.offeringId, { courseId: 1 })
          .lean()
          .then((o) => (o ? Course.findById(o.courseId, { code: 1, title: 1 }).lean() : null))
      : null,
    test.status === 'results_published' ? TestStats.findById(test._id, { takers: 1 }).lean() : null,
  ]);
  const total = paper.status === 'graded' && typeof paper.total === 'number' ? paper.total : null;
  const pct = total !== null && test.maxMarks > 0 ? roundHalfUp((100 * total) / test.maxMarks, 2) : 0;
  const rules = rulesOf(test);
  return {
    of: 'test',
    name: person.name,
    test: test.title,
    course: course ? `${course.code} · ${course.title}` : null,
    takenOn: paper.submittedAt ?? paper.startedAt,
    pct,
    band: bandOf(pct, rules.bands),
    standing: stats && paper.rank !== null && paper.rank !== undefined ? { rank: paper.rank, of: stats.takers } : null,
    valid: total !== null && earnsCertificate(pct, rules.certificateFromPct),
    correctedAt:
      (test.corrections ?? [])
        .map((correction) => correction.at)
        .sort((a, b) => b.getTime() - a.getTime())
        .at(0) ?? null,
  };
}
