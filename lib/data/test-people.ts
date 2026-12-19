import 'server-only';
import { notFound } from 'next/navigation';
import { requireMark } from '@/lib/auth/access';
import { requireViewer } from '@/lib/auth/session';
import { presetRoles } from '@/lib/data/members';
import { db } from '@/lib/db';
import { activeOn } from '@/lib/domain/membership';
import { contactOf } from '@/lib/domain/student-id';
import { Assessment } from '@/lib/models/assessment';
import { Group } from '@/lib/models/group';
import { Membership } from '@/lib/models/membership';
import { TestGrant } from '@/lib/models/test-grant';
import { NO_ID } from '@/lib/models/tenant';
import { GIVEN_TO } from '@/lib/schemas/tests';

const PAGE = 10;

// M20b (TST-02, TST-03): who takes a standalone test and who helps with it, for its page.
export type WhoTakes = {
  to: (typeof GIVEN_TO)[number];
  groups: { id: string; name: string }[];
  // People given the test by name, ten a page.
  people: { rows: { id: string; name: string; contact: string }[]; total: number };
  // People a share link let in.
  byLink: number;
  // How many students it is given to now, each counted once: "48 students can take it."
  students: number;
  helpers: { id: string; name: string }[];
};

// For whoever manages the test or helps with it. A course's test is for the course's students, so it has none of this.
export async function whoTakes(assessmentId: string, page: number): Promise<WhoTakes> {
  const viewer = await requireViewer('member');
  const { offeringId } = await requireMark(viewer, assessmentId);
  if (offeringId) notFound();
  await db();
  const test = await Assessment.findById(assessmentId, { givenTo: 1, helperIds: 1 }).lean();
  if (!test) notFound();
  const groupIds = test.givenTo?.groupIds ?? [];
  const everyone = Boolean(test.givenTo?.everyone);
  const named = { assessmentId: test._id, by: { $gt: NO_ID } };
  const now = activeOn(new Date());
  const [groups, grants, total, byLink, helpers, students] = await Promise.all([
    Group.find({ _id: { $in: groupIds } }, { name: 1 })
      .sort({ name: 1 })
      .lean(),
    TestGrant.find(named, { userId: 1 })
      .sort({ grantedAt: -1, _id: -1 })
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .lean(),
    TestGrant.countDocuments(named),
    TestGrant.countDocuments({ assessmentId: test._id, linkId: { $gt: NO_ID } }),
    Membership.find({ userId: { $in: test.helperIds ?? [] } }, { userId: 1, name: 1 })
      .sort({ name: 1 })
      .lean(),
    presetRoles('student'),
  ]);
  const everyNamed = everyone ? [] : await TestGrant.distinct('userId', named);
  const [people, count] = await Promise.all([
    Membership.find(
      { userId: { $in: grants.map((g) => g.userId) } },
      { userId: 1, name: 1, email: 1, loginId: 1 },
    ).lean(),
    Membership.countDocuments({
      ...now,
      ...(everyone
        ? { roleIds: { $in: students }, candidate: { $ne: true } }
        : { $or: [{ groupIds: { $in: groupIds } }, { userId: { $in: everyNamed } }] }),
    }),
  ]);
  const personOf = new Map(people.map((m) => [String(m.userId), m]));
  return {
    to: everyone ? 'everyone' : groupIds.length + total > 0 ? 'chosen' : 'link',
    groups: groups.map((g) => ({ id: String(g._id), name: g.name })),
    people: {
      total,
      rows: grants.flatMap((g) => {
        const member = personOf.get(String(g.userId));
        return member ? [{ id: String(member._id), name: member.name, contact: contactOf(member) }] : [];
      }),
    },
    byLink,
    students: count,
    helpers: helpers.map((m) => ({ id: String(m._id), name: m.name })),
  };
}
