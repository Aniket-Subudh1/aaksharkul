import 'server-only';
import { notFound } from 'next/navigation';
import { isValidObjectId } from 'mongoose';
import { can } from '@/lib/auth/access';
import { requireMarks, viewerHas } from '@/lib/auth/modules';
import { classesUnder } from '@/lib/data/classes';
import { runView, type ClassRun } from '@/lib/data/offerings';
import { db } from '@/lib/db';
import { Course } from '@/lib/models/course';
import { MarkingPolicy, type MarkingPolicyDoc } from '@/lib/models/marking-policy';
import { Program } from '@/lib/models/program';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { User } from '@/lib/models/user';
import { KeptRules, MARKING_LIMITS, type MarkingRules } from '@/lib/schemas/marking';

// M24 (UNI-09): how the university marks. The policies are the whole university's: whoever sees marks in a part of it
// sees them all, and changes none.

export type PolicyView = {
  id: string;
  name: string;
  fromYear: number | null;
  // Whom it names; none: every programme, every course.
  programmes: { id: string; label: string }[];
  courses: { id: string; label: string }[];
  rules: MarkingRules;
  version: number;
  updated: { at: Date; by: string };
};

async function viewsOf(policies: readonly (MarkingPolicyDoc & { _id: unknown })[]): Promise<PolicyView[]> {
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
  return policies.map((one) => ({
    id: String(one._id),
    name: one.name,
    fromYear: one.fromYear ?? null,
    programmes: among(programmes, one.programIds),
    courses: among(named, one.courseIds),
    rules: KeptRules.parse(one.rules),
    version: one.version,
    updated: {
      at: one.updatedAt,
      by: people.find((person) => person._id.equals(one.updatedBy))?.name ?? 'an administrator',
    },
  }));
}

// The one that begins last first, those for every batch at the end.
export async function getMarkingPolicies(): Promise<PolicyView[]> {
  await requireMarks();
  await db();
  const found = await MarkingPolicy.find({}).sort({ fromYear: -1, name: 1 }).limit(MARKING_LIMITS.policies).lean();
  return viewsOf(found);
}

export async function getMarkingPolicy(policyId: string): Promise<PolicyView> {
  await requireMarks();
  await db();
  const found = isValidObjectId(policyId) ? await MarkingPolicy.findById(policyId).lean() : null;
  if (!found) notFound();
  const [view] = await viewsOf([found]);
  return view;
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
