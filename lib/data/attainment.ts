import 'server-only';
import { Types } from 'mongoose';
import { db } from '@/lib/db';
import { countedAttempt } from '@/lib/domain/attempts';
import {
  computeOfferingAttainment,
  computeProgramAttainment,
  externalPct,
  missedItems,
  type AssessedItem,
  type OutcomeValue,
  type SeeResult,
} from '@/lib/domain/attainment';
import { creditTotal } from '@/lib/domain/catalog';
import { examCredits, markingOf } from '@/lib/domain/marking';
import { surveyMeans, surveyWarning } from '@/lib/domain/surveys';
import { paperOf, readOnce } from '@/lib/data/papers';
import { Assessment } from '@/lib/models/assessment';
import { Attainment } from '@/lib/models/attainment';
import { Course } from '@/lib/models/course';
import { EndSemMark } from '@/lib/models/end-sem-mark';
import { Enrollment } from '@/lib/models/enrollment';
import { Offering } from '@/lib/models/offering';
import type { ProgramDoc } from '@/lib/models/program';
import { Setting } from '@/lib/models/setting';
import { Submission } from '@/lib/models/submission';
import { Survey } from '@/lib/models/survey';
import { SurveyResponse } from '@/lib/models/survey-response';
import { Term } from '@/lib/models/term';
import { ASSESSMENT_LIMITS, type AttemptPolicy } from '@/lib/schemas/assessment';
import { SETTINGS, type SettingsValue } from '@/lib/schemas/settings';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';

type Config = SettingsValue<'attainment'>;

// T2 (M09): working attainment out, in the worker; `attainment-views.ts` reads it for the pages. The worker reads
// settings without Next's cache; a stored value a tightened rule refuses counts as the
// defaults, as `saveSettings` treats it.
export async function attainmentSettings(): Promise<Config> {
  const stored = await Setting.findOne({ key: 'attainment' }, { value: 1 }).lean();
  const parsed = SETTINGS.attainment.schema.safeParse(stored?.value ?? {});
  return parsed.success ? parsed.data : SETTINGS.attainment.schema.parse({});
}

type Published = {
  _id: Types.ObjectId;
  title: string;
  attemptPolicy: AttemptPolicy;
  items: { _id: Types.ObjectId; coIds: Types.ObjectId[]; maxMarks: number }[];
  // M20b (TST-04): a question left out is assessed for nobody.
  corrections?: { itemId: Types.ObjectId; kind: string }[] | null;
  sections: { draw?: { coIds: Types.ObjectId[]; count: number; marksEach: number } | null }[];
};
type PaperRow = {
  _id: Types.ObjectId;
  paperId: Types.ObjectId | null;
  paper: Parameters<typeof paperOf>[0][number]['paper'];
  scores: { k: string; m: number }[];
};

// Each student's counted attempt at each assessment, by `<assessmentId>:<studentId>`.
async function countedAttempts(
  assessments: readonly Published[],
  studentIds: readonly Types.ObjectId[],
): Promise<Map<string, Types.ObjectId>> {
  if (assessments.length === 0 || studentIds.length === 0) return new Map();
  const groups = await Submission.aggregate<{
    _id: { a: Types.ObjectId; s: Types.ObjectId };
    attempts: { id: Types.ObjectId; attemptNo: number; status: string; total: number | null }[];
  }>([
    {
      $match: {
        assessmentId: { $in: assessments.map((a) => a._id) },
        status: 'graded',
        studentId: { $in: studentIds },
      },
    },
    {
      $group: {
        _id: { a: '$assessmentId', s: '$studentId' },
        attempts: { $push: { id: '$_id', attemptNo: '$attemptNo', status: '$status', total: '$total' } },
      },
    },
  ]);
  const policyOf = new Map(assessments.map((a) => [String(a._id), a.attemptPolicy]));
  const out = new Map<string, Types.ObjectId>();
  for (const group of groups) {
    const counted = countedAttempt(group.attempts, policyOf.get(String(group._id.a)) ?? 'best');
    if (counted) out.set(`${String(group._id.a)}:${String(group._id.s)}`, counted.id);
  }
  return out;
}

// The counted attempts' papers, slim: each question's outcomes and maximum, and the marks it scored. Read 500 at a
// time, as the `testStats` job reads them; the papers they name are read once, without the questions' words (M20b).
async function papersOf(
  ids: readonly Types.ObjectId[],
  leftOut: ReadonlySet<string>,
): Promise<Map<string, AssessedItem[]>> {
  const out = new Map<string, AssessedItem[]>();
  const read = readOnce(true);
  for (let at = 0; at < ids.length; at += 500) {
    const rows = await Submission.aggregate<PaperRow>([
      { $match: { _id: { $in: ids.slice(at, at + 500) } } },
      {
        $project: {
          paperId: 1,
          paper: 1,
          scores: {
            $map: {
              input: { $objectToArray: { $ifNull: ['$scores', {}] } },
              as: 's',
              in: { k: '$$s.k', m: '$$s.v.marks' },
            },
          },
        },
      },
    ]);
    const papers = await paperOf(rows, read);
    for (const [n, row] of rows.entries()) {
      const marks = new Map(row.scores.map((s) => [s.k, s.m]));
      out.set(
        String(row._id),
        papers[n]
          .filter((item) => !leftOut.has(String(item._id)))
          .map((item) => ({
            coIds: item.coIds.map(String),
            maxMarks: item.maxMarks,
            marks: marks.get(String(item._id)) ?? 0,
          })),
      );
    }
  }
  return out;
}

// The answers to a class's survey once it is over; null before, and without one.
async function closedSurvey(offeringId: Types.ObjectId, now: Date) {
  const survey = await Survey.findOne({ offeringId, closesAt: { $lte: now } }, { closesAt: 1 }).lean();
  if (!survey) return null;
  // Whoever left the class since is in it: their answer going would tell what it was.
  const answers = await SurveyResponse.find({ surveyId: survey._id }, { ratings: 1 }).lean();
  return {
    closedAt: survey.closesAt,
    answers: answers.map(({ ratings }) => ratings.map(({ coId, rating }) => ({ coId: String(coId), rating }))),
  };
}

// T2: a credit offering's attainment worked out again from its published results, its end-semester marks and
// its course's map, and its record written whole. Safe in the worker and safe to run twice. Locked offerings are
// worked out too: nothing here changes a mark.
export async function recomputeAttainment(
  offeringId: string,
  now: Date,
  actorId?: string,
): Promise<{ skipped: 'missing' | 'skill' } | { students: number; warnings: number }> {
  await db();
  const offering = await Offering.findById(offeringId, {
    category: 1,
    credits: 1,
    policy: 1,
    courseId: 1,
    programId: 1,
    intakeId: 1,
    termId: 1,
  }).lean();
  if (!offering) return { skipped: 'missing' };
  if (offering.category === 'skill') return { skipped: 'skill' };
  const [settings, course, assessments, enrolments, endSem, survey] = await Promise.all([
    attainmentSettings(),
    Course.findById(offering.courseId, { 'cos._id': 1, 'cos.code': 1, 'cos.statement': 1, coMap: 1 }).lean(),
    Assessment.find(
      { offeringId: offering._id, status: 'results_published' },
      {
        title: 1,
        attemptPolicy: 1,
        'items._id': 1,
        'items.coIds': 1,
        'items.maxMarks': 1,
        'sections.draw': 1,
        'corrections.itemId': 1,
        'corrections.kind': 1,
      },
    )
      .limit(ASSESSMENT_LIMITS.perOffering)
      .lean<Published[]>(),
    Enrollment.find({ offeringId: offering._id, status: 'active' }, { studentId: 1 }).limit(MAX_ENROLLMENTS).lean(),
    EndSemMark.find({ offeringId: offering._id }, { studentId: 1, externals: 1 }).limit(MAX_ENROLLMENTS).lean(),
    closedSurvey(offering._id, now),
  ]);
  const studentIds = enrolments.map((e) => e.studentId);
  const counted = await countedAttempts(assessments, studentIds);
  // Only a test's own question can be left out, and its id is its own on the platform.
  const leftOut = new Set(
    assessments.flatMap((a) =>
      (a.corrections ?? []).flatMap((c) => (c.kind === 'leave_out' ? [String(c.itemId)] : [])),
    ),
  );
  const papers = await papersOf([...counted.values()], leftOut);
  const examined = examCredits(offering.credits, markingOf(offering));
  const seeOf = new Map(
    endSem.map((row) => [
      String(row.studentId),
      externalPct(
        examined,
        row.externals.map((e) => ({ component: e.component, marks: e.marks ?? null, max: e.max, absent: e.absent })),
      ),
    ]),
  );

  const missed = new Map(
    assessments.map((a) => [
      String(a._id),
      missedItems({
        items: a.items
          .filter((item) => !leftOut.has(String(item._id)))
          .map((item) => ({ coIds: item.coIds.map(String), maxMarks: item.maxMarks })),
        draws: a.sections.flatMap((s) =>
          s.draw ? [{ coIds: s.draw.coIds.map(String), count: s.draw.count, marksEach: s.draw.marksEach }] : [],
        ),
      }),
    ]),
  );
  const students = studentIds.map((studentId) => ({
    items: assessments.flatMap((a) => {
      const attempt = counted.get(`${String(a._id)}:${String(studentId)}`);
      return (attempt ? papers.get(String(attempt)) : missed.get(String(a._id))) ?? [];
    }),
    see: (seeOf.get(String(studentId)) ?? null) satisfies SeeResult,
  }));

  const cos = (course?.cos ?? []).map((co) => ({ id: String(co._id), code: co.code, statement: co.statement }));
  const known = new Set(cos.map((co) => co.id));
  const cells = (course?.coMap ?? [])
    .filter((cell) => known.has(String(cell.coId)))
    .map((cell) => ({ coId: String(cell.coId), outcome: cell.outcome, level: cell.level }));
  const exam = creditTotal(examined) > 0;
  const indirect = surveyMeans(survey?.answers ?? []);
  const result = computeOfferingAttainment({ cos, cells, indirect, students, settings, exam });

  // What the record cannot see in the marks: draws with no outcome filter, and questions with no outcome.
  const unfiltered = assessments.filter((a) => a.sections.some((s) => s.draw && s.draw.coIds.length === 0));
  const untagged = [...papers.values()].reduce((n, items) => n + items.filter((i) => i.coIds.length === 0).length, 0);
  const unanswered = survey && surveyWarning(survey.answers.length);
  const warnings = [
    ...result.warnings,
    ...(unanswered ? [unanswered] : []),
    ...unfiltered.map(
      (a) => `“${a.title}” draws questions with no outcome filter, so a student who missed it adds nothing for it.`,
    ),
    ...(untagged > 0
      ? [`${untagged} question${untagged === 1 ? '' : 's'} on students’ papers carry no outcome and count toward none.`]
      : []),
  ].slice(0, 50);

  await Attainment.updateOne(
    { offeringId: offering._id },
    {
      $set: {
        courseId: offering.courseId,
        programId: offering.programId,
        intakeId: offering.intakeId,
        termId: offering.termId,
        config: settings,
        cos: result.cos.map((co) => ({ ...co, coId: new Types.ObjectId(co.coId) })),
        see: result.see,
        cells: cells.map((cell) => ({ ...cell, coId: new Types.ObjectId(cell.coId) })),
        outcomes: result.outcomes,
        survey: survey && {
          responses: survey.answers.length,
          enrolled: students.length,
          closedAt: survey.closedAt,
        },
        warnings,
        computedAt: now,
        computedBy: actorId ? new Types.ObjectId(actorId) : null,
      },
    },
    { upsert: true },
  );
  return { students: students.length, warnings: warnings.length };
}

export type BatchAttainment = {
  target: number;
  // How much of the overall value the marks are.
  directPct: number;
  // Over 200 credit classes in the batch across every term: whoever asks has to pick a term.
  tooMany: boolean;
  courses: {
    courseId: string;
    code: string | null;
    title: string;
    terms: string;
    sections: number;
    // A class of it, for the link to its Outcomes tab.
    offeringId: string;
    // Which of the programme's outcomes its map links to, whatever its tests have asked so far.
    supports: string[];
    outcomes: OutcomeValue[] | null;
  }[];
  outcomes: (OutcomeValue & { name: string; statement: string })[];
  // What its courses link to and it does not have.
  warnings: string[];
};

// M09 decision 4: a programme's attainment for one batch, in one term or every term, worked out from its classes' stored
// records whenever it is asked for: by the report, whose rights `attainment-views.ts` checks, and by the worker for a file.
export async function programmeAttainment(
  program: { _id: Types.ObjectId } & Partial<Pick<ProgramDoc, 'outcomes'>>,
  intakeId: Types.ObjectId | string,
  termId?: Types.ObjectId | string | null,
): Promise<BatchAttainment> {
  const offerings = await Offering.find(
    { intakeId, ...(termId ? { termId } : {}), programId: program._id, category: 'ugc' },
    { courseId: 1, termId: 1 },
  )
    .limit(201)
    .lean();
  const { defaultTargetLevel: target, directPct } = await attainmentSettings();
  if (offerings.length > 200) return { target, directPct, tooMany: true, courses: [], outcomes: [], warnings: [] };
  const [records, courses, terms] = await Promise.all([
    Attainment.find(
      { offeringId: { $in: offerings.map((o) => o._id) } },
      { offeringId: 1, outcomes: 1, cells: 1 },
    ).lean(),
    Course.find({ _id: { $in: offerings.map((o) => o.courseId) } }, { code: 1, title: 1, 'coMap.outcome': 1 }).lean(),
    Term.find({ _id: { $in: offerings.map((o) => o.termId) } }, { code: 1 }).lean(),
  ]);
  const courseOf = new Map(offerings.map((o) => [String(o._id), String(o.courseId)]));
  const named = new Map((program.outcomes ?? []).map((one) => [one.code, one]));
  const merged = computeProgramAttainment(
    records.map((r) => ({
      courseId: courseOf.get(String(r.offeringId)) ?? '',
      outcomes: r.outcomes.map(({ code, value = null, indirect = null }) => ({ code, value, indirect })),
      cells: r.cells.map(({ coId, outcome }) => ({ coId: String(coId), outcome })),
    })),
    [...named.keys()],
    directPct,
  );
  const termCode = new Map(terms.map((t) => [String(t._id), t.code]));
  return {
    target,
    directPct,
    tooMany: false,
    courses: courses
      .map((c) => {
        const mine = offerings.filter((o) => o.courseId.equals(c._id));
        return {
          courseId: String(c._id),
          code: c.code ?? null,
          title: c.title,
          terms: [...new Set(mine.map((o) => termCode.get(String(o.termId)) ?? ''))].sort().join(', '),
          sections: mine.length,
          offeringId: String(mine[0]._id),
          supports: [...named.keys()].filter((code) => c.coMap.some((cell) => cell.outcome === code)),
          outcomes: merged.courses.find((m) => m.courseId === String(c._id))?.outcomes ?? null,
        };
      })
      .sort((a, b) => (a.code ?? a.title).localeCompare(b.code ?? b.title)),
    outcomes: merged.outcomes.map((one) => {
      const { name = '', statement } = named.get(one.code) ?? {};
      return { ...one, name, statement: statement ?? '' };
    }),
    warnings: merged.warnings,
  };
}
