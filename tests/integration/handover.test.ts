import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { findPeople } from '@/app/(app)/meetings/actions';
import { changeMemberRoles, removeMember, setMemberStatus, transferOwnership } from '@/app/(app)/people/actions';
import { meetingLinkToken } from '@/lib/auth/meeting-link';
import { hashPassword } from '@/lib/auth/password';
import { loadViewer } from '@/lib/auth/session';
import { whatTheyHold } from '@/lib/data/handover';
import { getMeetingLink } from '@/lib/data/meetings';
import { getMember, listMembers } from '@/lib/data/people';
import { createWorkspaceFor, workspacesOf } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { endOfDay } from '@/lib/domain/membership';
import { istDayKey } from '@/lib/domain/time';
import { Assessment } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { BankItem } from '@/lib/models/bank-item';
import { Course } from '@/lib/models/course';
import { LiveSession } from '@/lib/models/live-session';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Project } from '@/lib/models/project';
import { Role } from '@/lib/models/role';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import type { PresetKey } from '@/lib/schemas/permissions';
import { withWorkspace } from '@/lib/tenancy';
import {
  form,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  TEST_WORKSPACE_ID,
} from '../factories';

// M19 T8 (WSP-15, WSP-16): who takes over when a teacher is suspended or removed, and a membership's last day.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const NOTHING = { runs: 0, courses: 0, tests: 0, questions: 0, meetings: 0 };
const roleOf = async (preset: PresetKey) => String((await Role.findOne({ preset }, { _id: 1 }).lean())?._id);
const day = (offset: number) => istDayKey(new Date(Date.now() + offset * DAY));
type Person = Awaited<ReturnType<typeof makeUser>>;

beforeAll(async () => {
  await db();
  await Membership.syncIndexes();
});

afterAll(async () => {
  await mailQueue().close();
});

function makeMeeting(
  hostIds: Types.ObjectId[],
  memberIds: Types.ObjectId[] = [],
  status: 'scheduled' | 'ended' = 'scheduled',
) {
  const start = Date.now() + (status === 'scheduled' ? HOUR : -DAY);
  return LiveSession.create({
    kind: 'meeting',
    title: 'Staff meeting',
    scheduledStart: new Date(start),
    scheduledEnd: new Date(start + HOUR),
    status,
    roomName: `ls-${newId()}`,
    attendanceMode: 'derived',
    meeting: { hostIds, memberIds },
    createdBy: hostIds[0],
  });
}

// A teacher with something of every kind; the heir is already in some of it.
async function makeTeacher(heir: Person) {
  const teacher = await makeUser({ presets: ['teacher'] });
  const third = newId();
  const [alone, shared, helped, heirHelps, heirTeaches] = await Promise.all([
    makeOffering({ facultyIds: [teacher._id, third] }),
    makeOffering({ facultyIds: [heir._id, teacher._id] }),
    makeOffering({ facultyIds: [third], assistantIds: [teacher._id] }),
    makeOffering({ facultyIds: [teacher._id], assistantIds: [heir._id] }),
    makeOffering({ facultyIds: [heir._id], assistantIds: [teacher._id] }),
  ]);
  const question = {
    type: 'mcq' as const,
    prompt: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Which?' }] }] },
    maxMarks: 1,
    options: [
      { _id: newId(), text: 'No' },
      { _id: newId(), text: 'Yes' },
    ],
    createdBy: teacher._id,
  };
  const [course, test, questions, meeting, held, invited, project] = await Promise.all([
    makeCourse({ coordinatorId: teacher._id }),
    makeAssessment({ offeringId: null, ownerIds: [teacher._id] }),
    BankItem.create([
      { ...question, ownerId: teacher._id },
      { ...question, ownerId: teacher._id },
    ]),
    makeMeeting([teacher._id, third], [heir._id]),
    makeMeeting([teacher._id], [], 'ended'),
    makeMeeting([third], [teacher._id]),
    Project.create({
      offeringId: alone._id,
      title: 'Bridge model',
      mode: 'tracker',
      memberIds: [newId()],
      guideId: teacher._id,
      startsOn: new Date(),
      dueOn: new Date(Date.now() + DAY),
    }),
  ]);
  return {
    teacher,
    third,
    runs: { alone, shared, helped, heirHelps, heirTeaches },
    course,
    test,
    questions,
    meeting,
    held,
    invited,
    project,
  };
}

const staffOf = async (id: Types.ObjectId) => {
  const run = await Offering.findById(id, { facultyIds: 1, assistantIds: 1 }).lean();
  return { teach: run?.facultyIds.map(String), help: run?.assistantIds.map(String) };
};
const peopleOf = async (id: Types.ObjectId) => {
  const doc = await LiveSession.findById(id, { meeting: 1 }).lean();
  return { hosts: doc?.meeting?.hostIds.map(String), members: doc?.meeting?.memberIds.map(String) };
};

describe('removing someone who teaches (WSP-15)', () => {
  let heir: Person;
  beforeEach(async () => {
    heir = await makeUser({ presets: ['teacher'] });
    await signInAs(await makeUser({ presets: ['admin'] }));
  });

  it('is refused until someone who can teach takes over', async () => {
    const { teacher } = await makeTeacher(heir);
    const memberId = String(teacher._id);
    expect(await removeMember(form({ memberId }))).toMatchObject({
      code: 'VALIDATION',
      message: `${teacher.name} teaches or helps in 5 courses, looks after 1 course in the catalogue, has 1 test and 2 questions, and hosts 1 meeting to come.`,
      fieldErrors: { heirId: ['Choose who takes over.'] },
    });
    expect(await removeMember(form({ memberId, heirId: memberId }))).toMatchObject({
      fieldErrors: { heirId: [`Choose someone other than ${teacher.name}.`] },
    });
    const [student, paused, ended] = [
      await makeUser(),
      await makeUser({ presets: ['teacher'] }),
      await makeUser({ presets: ['teacher'] }),
    ];
    await Membership.updateOne({ userId: paused._id }, { $set: { status: 'suspended' } });
    await Membership.updateOne({ userId: ended._id }, { $set: { endsAt: new Date(Date.now() - HOUR) } });
    for (const cannot of [student._id, paused._id, ended._id, newId()]) {
      expect(await removeMember(form({ memberId, heirId: String(cannot) }))).toMatchObject({
        fieldErrors: { heirId: ['Choose someone who can teach here.'] },
      });
    }
    expect(await Membership.exists({ userId: teacher._id })).not.toBeNull();
    expect(await whatTheyHold(memberId)).toEqual({ runs: 5, courses: 1, tests: 1, questions: 2, meetings: 1 });
  });

  it('moves exactly what was counted, in their place, and names them nowhere any more', async () => {
    const w = await makeTeacher(heir);
    const [memberId, heirId, third] = [String(w.teacher._id), String(heir._id), String(w.third)];
    expect(await removeMember(form({ memberId, heirId }))).toEqual({ ok: true, data: undefined });

    expect(await staffOf(w.runs.alone._id)).toEqual({ teach: [heirId, third], help: [] });
    expect(await staffOf(w.runs.shared._id)).toEqual({ teach: [heirId], help: [] });
    expect(await staffOf(w.runs.helped._id)).toEqual({ teach: [third], help: [heirId] });
    expect(await staffOf(w.runs.heirHelps._id)).toEqual({ teach: [heirId], help: [] });
    expect(await staffOf(w.runs.heirTeaches._id)).toEqual({ teach: [heirId], help: [] });
    expect(String((await Course.findById(w.course._id, { coordinatorId: 1 }).lean())?.coordinatorId)).toBe(heirId);
    expect((await Assessment.findById(w.test._id, { ownerIds: 1 }).lean())?.ownerIds.map(String)).toEqual([heirId]);
    expect(await BankItem.countDocuments({ _id: { $in: w.questions.map((q) => q._id) }, ownerId: heirId })).toBe(2);
    expect(String((await Project.findById(w.project._id, { guideId: 1 }).lean())?.guideId)).toBe(heirId);
    // The first host runs a meeting, so the heir comes first; one that is over keeps who held it.
    expect(await peopleOf(w.meeting._id)).toEqual({ hosts: [heirId, third], members: [] });
    expect(await peopleOf(w.held._id)).toEqual({ hosts: [memberId], members: [] });
    expect(await peopleOf(w.invited._id)).toEqual({ hosts: [third], members: [] });

    expect(await whatTheyHold(memberId)).toEqual(NOTHING);
    expect(await Membership.exists({ userId: w.teacher._id })).toBeNull();
    expect(await AuditLog.findOne({ action: 'member.remove', entityId: memberId }, { after: 1 }).lean()).toMatchObject({
      after: { handedTo: heirId, holds: { runs: 5, courses: 1, tests: 1, questions: 2, meetings: 1 } },
    });
  });

  it('touches nothing of a colleague’s, nor what the same person has in another workspace', async () => {
    const { teacher } = await makeTeacher(heir);
    const colleague = await makeUser({ presets: ['teacher'] });
    const theirs = await makeOffering({ facultyIds: [colleague._id] });
    const own = await createWorkspaceFor(
      { id: String(teacher._id), name: teacher.name, email: teacher.email },
      'Their own classes',
    );
    const elsewhere = await withWorkspace(own.id, () => makeOffering({ facultyIds: [teacher._id] }));
    expect(await removeMember(form({ memberId: String(teacher._id), heirId: String(heir._id) }))).toMatchObject({
      ok: true,
    });
    expect(await staffOf(theirs._id)).toEqual({ teach: [String(colleague._id)], help: [] });
    expect(await withWorkspace(own.id, () => staffOf(elsewhere._id))).toEqual({
      teach: [String(teacher._id)],
      help: [],
    });
    expect(await withWorkspace(own.id, () => Membership.exists({ userId: teacher._id }))).not.toBeNull();
  });
});

describe('suspending someone who teaches (WSP-15)', () => {
  it('adds the new person beside them, so restoring them changes nothing', async () => {
    const heir = await makeUser({ presets: ['teacher'] });
    const w = await makeTeacher(heir);
    const [memberId, heirId, third] = [String(w.teacher._id), String(heir._id), String(w.third)];
    await signInAs(await makeUser({ presets: ['admin'] }));
    expect(await setMemberStatus(form({ memberId, status: 'suspended' }))).toMatchObject({
      fieldErrors: { heirId: ['Choose who takes over.'] },
    });
    expect(await setMemberStatus(form({ memberId, status: 'suspended', heirId }))).toMatchObject({ ok: true });

    const after = async () => ({
      alone: await staffOf(w.runs.alone._id),
      helped: await staffOf(w.runs.helped._id),
      heirHelps: await staffOf(w.runs.heirHelps._id),
      heirTeaches: await staffOf(w.runs.heirTeaches._id),
      meeting: await peopleOf(w.meeting._id),
      holds: await whatTheyHold(memberId),
    });
    const beside = {
      alone: { teach: [memberId, third, heirId], help: [] },
      helped: { teach: [third], help: [memberId, heirId] },
      heirHelps: { teach: [memberId, heirId], help: [] },
      heirTeaches: { teach: [heirId], help: [memberId] },
      meeting: { hosts: [memberId, third, heirId], members: [] },
      holds: { runs: 5, courses: 1, tests: 1, questions: 2, meetings: 1 },
    };
    expect(await after()).toEqual(beside);
    expect((await Assessment.findById(w.test._id, { ownerIds: 1 }).lean())?.ownerIds.map(String)).toEqual([
      memberId,
      heirId,
    ]);
    expect(await setMemberStatus(form({ memberId, status: 'active' }))).toMatchObject({ ok: true });
    expect(await after()).toEqual(beside);
  });

  it('asks nothing for what only one person can have: it waits for them', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const course = await makeCourse({ coordinatorId: teacher._id });
    await signInAs(await makeUser({ presets: ['admin'] }));
    const memberId = String(teacher._id);
    expect(await setMemberStatus(form({ memberId, status: 'suspended' }))).toMatchObject({ ok: true });
    expect(String((await Course.findById(course._id, { coordinatorId: 1 }).lean())?.coordinatorId)).toBe(memberId);
  });

  it('is not for a Front desk, who holds less than a teacher', async () => {
    const heir = await makeUser({ presets: ['teacher'] });
    const { teacher } = await makeTeacher(heir);
    await signInAs(await makeUser({ presets: ['frontdesk'] }));
    const ref = { memberId: String(teacher._id), heirId: String(heir._id) };
    expect(await removeMember(form(ref))).toMatchObject({ code: 'FORBIDDEN' });
    expect(await setMemberStatus(form({ ...ref, status: 'suspended' }))).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('finds, for whoever takes over, only people who can teach', async () => {
    const tag = `Zubin${newId().toString().slice(-5)}`;
    const [teacher] = await Promise.all([
      makeUser({ name: `${tag} Teacher`, presets: ['teacher'] }),
      makeUser({ name: `${tag} Helper`, presets: ['assistant'] }),
      makeUser({ name: `${tag} Student` }),
    ]);
    await signInAs(await makeUser({ presets: ['admin'] }));
    expect(await findPeople({ q: tag, scope: 'heir' })).toMatchObject({
      ok: true,
      data: [{ id: String(teacher._id) }],
    });
    // Whoever runs courses chooses a course's coordinator from the same people.
    await signInAs(await makeUser({ presets: ['hod'] }));
    expect(await findPeople({ q: tag, scope: 'heir' })).toMatchObject({
      ok: true,
      data: [{ id: String(teacher._id) }],
    });
    await signInAs(teacher);
    expect(await findPeople({ q: tag, scope: 'heir' })).toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('a last day (WSP-16)', () => {
  const past = () => ({ $set: { endsAt: new Date(Date.now() - 1000) } });

  it('is set in Edit roles, today at the earliest, and cleared by emptying the box', async () => {
    const guest = await makeUser({ presets: ['teacher'] });
    const memberId = String(guest._id);
    const roles = [await roleOf('teacher')];
    const save = (lastDay: string) => changeMemberRoles(form({ memberId, 'roleIds[]': roles, lastDay }));
    const stored = async () => (await Membership.findOne({ userId: guest._id }, { endsAt: 1 }).lean())?.endsAt;
    await signInAs(await makeUser({ presets: ['admin'] }));
    expect(await save(day(-1))).toMatchObject({ fieldErrors: { lastDay: ['Choose today or a later day.'] } });
    expect(await save(day(0))).toMatchObject({ ok: true });
    expect(await stored()).toEqual(endOfDay(day(0)));
    expect(await getMember(memberId)).toMatchObject({ status: 'active', lastDay: day(0) });
    expect(await loadViewer(memberId, guest.sessionVersion)).toMatchObject({ workspace: { id: TEST_WORKSPACE_ID } });
    expect(await save('')).toMatchObject({ ok: true });
    expect(await stored()).toBeUndefined();
    // One that has passed is kept while something else changes, and still cannot be moved to another past day.
    await Membership.updateOne({ userId: guest._id }, { $set: { endsAt: endOfDay(day(-3)) } });
    expect(await save(day(-3))).toMatchObject({ ok: true });
    expect(await save(day(-2))).toMatchObject({ fieldErrors: { lastDay: ['Choose today or a later day.'] } });
    expect(await stored()).toEqual(endOfDay(day(-3)));
  });

  it('ends their access to this workspace on the main site, at its address and in the list of their own', async () => {
    const guest = await makeUser({ presets: ['teacher'] });
    const id = String(guest._id);
    const slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
    expect((await loadViewer(id, guest.sessionVersion, { slug }))?.workspace?.id).toBe(TEST_WORKSPACE_ID);
    await Membership.updateOne({ userId: guest._id }, past());
    expect(await loadViewer(id, guest.sessionVersion)).toMatchObject({ workspace: null });
    expect(await loadViewer(id, guest.sessionVersion, { ws: TEST_WORKSPACE_ID })).toMatchObject({ workspace: null });
    expect(await loadViewer(id, guest.sessionVersion, { slug })).toBeNull();
    expect(await workspacesOf(id)).toEqual([]);
    await signInAs(await makeUser({ presets: ['admin'] }));
    expect((await getMember(id))?.status).toBe('ended');
    expect((await listMembers({ q: guest.email, page: 1 })).rows[0]?.status).toBe('ended');
  });

  it('closes their personal link to a meeting, as suspending and removing do', async () => {
    const [host, guest] = [await makeUser({ presets: ['teacher'] }), await makeUser({ presets: ['teacher'] })];
    const meeting = await makeMeeting([host._id], [guest._id]);
    const token = meetingLinkToken({ kind: 'member', sessionId: String(meeting._id), userId: String(guest._id) });
    await signInAs(host);
    expect((await getMeetingLink(token)).person.name).toBe(guest.name);
    await Membership.updateOne({ userId: guest._id }, past());
    await expect(getMeetingLink(token)).rejects.toMatchObject(NOT_FOUND);
    await Membership.updateOne({ userId: guest._id }, { $set: { status: 'suspended' }, $unset: { endsAt: 1 } });
    await expect(getMeetingLink(token)).rejects.toMatchObject(NOT_FOUND);
  });

  it('goes when they become the owner, who has none', async () => {
    const owner = await makeUser({ presets: ['owner'], passwordHash: await hashPassword('correct horse 1') });
    const next = await makeUser({ presets: ['teacher'] });
    await Membership.updateOne({ userId: next._id }, { $set: { endsAt: endOfDay(day(5)) } });
    await signInAs(owner);
    expect(await transferOwnership(form({ memberId: String(next._id), password: 'correct horse 1' }))).toMatchObject({
      ok: true,
    });
    expect((await Membership.findOne({ userId: next._id }, { endsAt: 1 }).lean())?.endsAt).toBeUndefined();
    // Back as it was, for the other tests.
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { ownerId: TEST_WORKSPACE_ID } });
  });
});
