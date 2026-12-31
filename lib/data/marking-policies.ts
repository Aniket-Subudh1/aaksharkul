import 'server-only';
import { notFound } from 'next/navigation';
import { isValidObjectId } from 'mongoose';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { Course } from '@/lib/models/course';
import { MarkingPolicy, type MarkingPolicyDoc } from '@/lib/models/marking-policy';
import { Program } from '@/lib/models/program';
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

async function marksViewer(): Promise<void> {
  const { permissions } = await requireViewer('member');
  if (!permissions.has('evaluation.manage')) await requireViewer('evaluation.view');
  await requireModule('evaluation');
  await db();
}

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
  await marksViewer();
  const found = await MarkingPolicy.find({}).sort({ fromYear: -1, name: 1 }).limit(MARKING_LIMITS.policies).lean();
  return viewsOf(found);
}

export async function getMarkingPolicy(policyId: string): Promise<PolicyView> {
  await marksViewer();
  const found = isValidObjectId(policyId) ? await MarkingPolicy.findById(policyId).lean() : null;
  if (!found) notFound();
  const [view] = await viewsOf([found]);
  return view;
}
