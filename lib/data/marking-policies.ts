import 'server-only';
import { isValidObjectId } from 'mongoose';
import { can } from '@/lib/auth/access';
import { requireMarks, viewerHas } from '@/lib/auth/modules';
import { classesUnder } from '@/lib/data/classes';
import { runView, type ClassRun } from '@/lib/data/offerings';
import { db } from '@/lib/db';
import { lastYearOf } from '@/lib/domain/marking';
import { istDayKey } from '@/lib/domain/time';
import { Course } from '@/lib/models/course';
import { Intake } from '@/lib/models/intake';
import { MarkingPolicy, type MarkingPolicyDoc } from '@/lib/models/marking-policy';
import { Program } from '@/lib/models/program';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { User } from '@/lib/models/user';
import { COMPONENTS } from '@/lib/schemas/exams';
import { KeptRules, MARKING_LIMITS, PART_SOURCES, type MarkingRules, type PartSource } from '@/lib/schemas/marking';
import type { ModuleKey } from '@/lib/schemas/modules';

// M24 (UNI-09): how the university marks. The policies are the whole university's: whoever sees marks in a part of it
// sees them all, and changes none.

// Where a part's marks come from is there only with its module.
export const SOURCES: Record<PartSource, { module: ModuleKey; missing: string }> = {
  assessments: { module: 'assessments', missing: 'This workspace has no tests or assignments.' },
  entered: { module: 'evaluation', missing: 'This workspace keeps no marks.' },
  attendance: { module: 'live', missing: 'Attendance comes from live classes, which this workspace does not have.' },
  reviews: { module: 'projects', missing: 'This workspace keeps no projects, so there are no reviews.' },
};

export type PolicyView = {
  id: string;
  name: string;
  // The batches it is for, by the year they began in: from this one (null: from the first) to that one (null: no last).
  fromYear: number | null;
  toYear: number | null;
  // Whom it names; none: every programme, every course.
  programmes: { id: string; label: string }[];
  courses: { id: string; label: string }[];
  rules: MarkingRules;
  updated: { at: Date; by: string };
};

// The one that begins last first, those for every batch at the end.
export async function getMarkingPolicies(): Promise<PolicyView[]> {
  await requireMarks();
  await db();
  const policies = await MarkingPolicy.find({}).sort({ fromYear: -1, name: 1 }).limit(MARKING_LIMITS.policies).lean();
  const [programs, courses, people] = await Promise.all([
    Program.find({ _id: { $in: policies.flatMap((one) => one.programIds) } }, { code: 1 }).lean(),
    Course.find({ _id: { $in: policies.flatMap((one) => one.courseIds) } }, { code: 1, title: 1 }).lean(),
    User.find({ _id: { $in: policies.map((one) => one.updatedBy) } }, { name: 1 }).lean(),
  ]);
  const programmes = programs.map(({ _id, code }) => ({ id: String(_id), label: code }));
  const named = courses.map(({ _id, code, title }) => ({ id: String(_id), label: code ?? title }));
  const among = (options: typeof named, ids: MarkingPolicyDoc['programIds']) =>
    options
      .filter((option) => ids.some((id) => id.equals(option.id)))
      .toSorted((a, b) => a.label.localeCompare(b.label));
  const covers = policies.map((one) => ({
    fromYear: one.fromYear ?? null,
    programIds: one.programIds.map(String),
    courseIds: one.courseIds.map(String),
  }));
  return policies.map((one, i) => ({
    id: String(one._id),
    name: one.name,
    fromYear: covers[i].fromYear,
    toYear: lastYearOf(covers[i], covers),
    programmes: among(programmes, one.programIds),
    courses: among(named, one.courseIds),
    rules: KeptRules.parse(one.rules),
    updated: {
      at: one.updatedAt,
      by: people.find((person) => person._id.equals(one.updatedBy))?.name ?? 'an administrator',
    },
  }));
}

type Choice = { value: string; label: string; detail?: string };
export type PolicyChoices = { years: Choice[]; programmes: Choice[]; courses: Choice[]; sources: PartSource[] };
const MOST_COURSES = 5000;

// What the editor offers: the years its batches began in and the next one, the programmes, the courses with credits, and
// where marks can come from with the modules there are. Null for someone who may not change how the university marks.
export async function getPolicyChoices(): Promise<PolicyChoices | null> {
  const { viewer } = await requireMarks();
  if (!can(viewer, 'evaluation.manage', {})) return null;
  await db();
  const [programs, courses, first, named] = await Promise.all([
    Program.find({}, { code: 1, name: 1 }).sort({ code: 1 }).lean(),
    Course.find({ $or: COMPONENTS.map((kind) => ({ [`credits.${kind}`]: { $gt: 0 } })) }, { code: 1, title: 1 })
      .sort({ code: 1 })
      .limit(MOST_COURSES)
      .lean(),
    Intake.findOne({}, { startYear: 1 }).sort({ startYear: 1 }).lean(),
    MarkingPolicy.distinct('fromYear', { fromYear: { $ne: null } }),
  ]);
  const thisYear = Number(istDayKey(new Date()).slice(0, 4));
  const known = [...named.map(Number), thisYear];
  // The latest is the year after the last policy's own, where the next one starts.
  const last = Math.max(...known) + 1;
  const earliest = Math.min(...known, first?.startYear ?? thisYear - 4);
  const years = Array.from({ length: last - earliest + 1 }, (_, i) => String(last - i));
  return {
    years: years.map((year) => ({ value: year, label: `${year} or later` })),
    programmes: programs.map(({ _id, code, name }) => ({ value: String(_id), label: code, detail: name })),
    courses: courses.map(({ _id, code, title }) => ({ value: String(_id), label: title, detail: code ?? undefined })),
    sources: PART_SOURCES.filter((source) => viewerHas(viewer, SOURCES[source].module)),
  };
}

const YEAR_MS = 365 * 86_400_000;

export type PolicyClasses = {
  // The terms it counts for classes in, the latest first: how many, how many of them are marked by other rules and can be
  // given it, and how many keep other rules as their marks are locked.
  terms: { id: string; name: string; classes: number; waiting: number; locked: number }[];
  // The last time it was given to classes that were there.
  run: ClassRun | null;
};

// Whom a policy can still be given to, in the terms that are not over, or ended less than a year ago. Null for someone
// who may not give it: that is for whoever keeps the marks of the whole university.
export async function getPolicyClasses(policyId: string): Promise<PolicyClasses | null> {
  const { viewer } = await requireMarks();
  if (!can(viewer, 'evaluation.manage', {}) || !viewerHas(viewer, 'structure')) return null;
  await db();
  if (!isValidObjectId(policyId)) return null;
  const terms = await Term.find({ endsOn: { $gt: new Date(Date.now() - YEAR_MS) } }, { name: 1 })
    .sort({ startsOn: -1 })
    .lean();
  const [found, run] = await Promise.all([
    classesUnder(
      policyId,
      terms.map((term) => term._id),
    ),
    SyncRun.findOne({ kind: 'policy_give', policyId }).sort({ startedAt: -1 }).lean(),
  ]);
  if (!found) return null;
  const inTerm = Map.groupBy(found.classes, (one) => one.termId);
  return {
    terms: terms.flatMap(({ _id, name }) => {
      const classes = inTerm.get(String(_id));
      if (!classes) return [];
      const others = classes.filter((one) => !one.same);
      const locked = others.filter((one) => one.locked).length;
      return [{ id: String(_id), name, classes: classes.length, waiting: others.length - locked, locked }];
    }),
    run: run && runView(run),
  };
}
