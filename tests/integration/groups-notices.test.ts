import { beforeAll, describe, expect, it } from 'vitest';
import { postNotice } from '@/app/(app)/home/actions';
import { addToGroup, deleteGroup, saveGroup, takeFromGroup } from '@/app/(app)/people/groups/actions';
import { listNotices } from '@/lib/data/announcements';
import { listGroupMembers, listGroups } from '@/lib/data/groups';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Group } from '@/lib/models/group';
import { Membership } from '@/lib/models/membership';
import { mailQueue } from '@/lib/queue';
import { GROUP_LIMITS } from '@/lib/schemas/workspace';
import { form, makeIdStudent, makeUser, newId, signInAs } from '../factories';

const doc = (text: string) =>
  JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
let run = 0;

beforeAll(async () => {
  await db();
  // A name taken in another case is refused by the index, so it is built first.
  await Group.createIndexes();
});

async function group(name = `Evening ${++run}`) {
  expect(await saveGroup(form({ groupId: '', name }))).toEqual({ ok: true, data: undefined });
  const made = await Group.findOne({ name }).lean();
  if (!made) throw new Error('no group');
  return { id: String(made._id), name };
}

// M20 T11c (SMP-15).
describe('groups', () => {
  it('are made and renamed by whoever manages people, one name whatever its case', async () => {
    await signInAs(await makeUser({ presets: ['admin'] }));
    const g = await group('NEET 2027 evening');
    expect(await saveGroup(form({ groupId: '', name: 'neet 2027 EVENING' }))).toMatchObject({
      code: 'CONFLICT',
      fieldErrors: { name: ['There is a group with this name already.'] },
    });
    expect(await saveGroup(form({ groupId: g.id, name: 'NEET 2027 morning' }))).toEqual({ ok: true, data: undefined });
    expect((await listGroups()).find((row) => row.id === g.id)).toMatchObject({ name: 'NEET 2027 morning', people: 0 });
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await saveGroup(form({ groupId: '', name: 'Mine' }))).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('take students by e-mail, by ID or ticked, name the first line that is not one, and let them go', async () => {
    await signInAs(await makeUser({ presets: ['admin'] }));
    const g = await group();
    const asha = await makeUser({ presets: ['student'] });
    const ravi = await makeIdStudent('Ravi Das');
    const meera = await makeUser({ presets: ['student'] });
    const teacher = await makeUser({ presets: ['teacher'] });
    expect(
      await addToGroup(form({ groupId: g.id, people: `${asha.email}\n${teacher.email}`, 'memberIds[]': [] })),
    ).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { people: [`Line 2: '${teacher.email}' is not a student here.`] },
    });
    const meeraMember = await Membership.findOne({ userId: meera._id }, { _id: 1 }).lean();
    expect(
      await addToGroup(
        form({
          groupId: g.id,
          people: `${asha.email.toUpperCase()}\n${ravi.loginId.toLowerCase()}`,
          'memberIds[]': [String(meeraMember?._id)],
        }),
      ),
    ).toEqual({ ok: true, data: { message: `3 students added to ${g.name}.` } });
    const members = await listGroupMembers(g.id, 1);
    expect(members.total).toBe(3);
    expect(await AuditLog.exists({ action: 'group.people', entityId: g.id })).toBeTruthy();
    expect(await takeFromGroup(form({ groupId: g.id, memberId: String(meeraMember?._id) }))).toEqual({
      ok: true,
      data: undefined,
    });
    expect((await listGroupMembers(g.id, 1)).total).toBe(2);
    expect(await deleteGroup(form({ groupId: g.id }))).toEqual({ ok: true, data: undefined });
    expect(await Membership.countDocuments({ groupIds: g.id })).toBe(0);
  });

  it('stop at 20 groups a person and 200 a workspace', async () => {
    await signInAs(await makeUser({ presets: ['admin'] }));
    const busy = await makeUser({ presets: ['student'] });
    await Membership.updateOne(
      { userId: busy._id },
      { $set: { groupIds: Array.from({ length: GROUP_LIMITS.perPerson }, () => newId()) } },
    );
    const g = await group();
    expect(await addToGroup(form({ groupId: g.id, people: busy.email, 'memberIds[]': [] }))).toMatchObject({
      code: 'CONFLICT',
    });
    const have = await Group.countDocuments({});
    await Group.insertMany(
      Array.from({ length: GROUP_LIMITS.perWorkspace - have }, (_, i) => ({
        name: `Filler ${run}-${i}`,
        createdBy: newId(),
      })),
    );
    expect(await saveGroup(form({ groupId: '', name: 'One too many' }))).toMatchObject({ code: 'CONFLICT' });
    await Group.deleteMany({ name: { $regex: /^Filler / } });
  });
});

// M20 T11c (SMP-14).
describe('notices', () => {
  it('go to everyone or to some groups, and each student sees only those meant for them', async () => {
    await Group.deleteMany({ name: { $regex: /^Evening / } });
    const admin = await makeUser({ presets: ['admin'] });
    await signInAs(admin);
    const g = await group();
    const inGroup = await makeUser({ presets: ['student'] });
    const outside = await makeUser({ presets: ['student'] });
    await addToGroup(form({ groupId: g.id, people: inGroup.email, 'memberIds[]': [] }));
    expect(
      await postNotice(
        form({ to: 'everyone', 'groupIds[]': [], title: 'Holiday on Monday', body: doc('No classes.') }),
      ),
    ).toEqual({
      ok: true,
      data: undefined,
    });
    expect(
      await postNotice(
        form({ to: 'groups', 'groupIds[]': [g.id], title: 'Evening batch moves', body: doc('To 6 pm.') }),
      ),
    ).toEqual({
      ok: true,
      data: undefined,
    });
    expect(await postNotice(form({ to: 'groups', 'groupIds[]': [], title: 'Nobody', body: doc('x') }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { 'groupIds[]': ['Choose at least one group.'] },
    });
    const queued = await mailQueue().getJobs(['waiting', 'prioritized', 'delayed']);
    expect(queued.filter((j) => j.id?.startsWith('notice-')).length).toBeGreaterThanOrEqual(2);
    await signInAs(inGroup);
    expect((await listNotices({ page: 1, size: 10 })).rows.map((r) => r.title).slice(0, 2)).toEqual([
      'Evening batch moves',
      'Holiday on Monday',
    ]);
    await signInAs(outside);
    const theirs = (await listNotices({ page: 1, size: 10 })).rows.map((r) => r.title);
    expect(theirs).toContain('Holiday on Monday');
    expect(theirs).not.toContain('Evening batch moves');
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(
      await postNotice(form({ to: 'everyone', 'groupIds[]': [], title: 'From me', body: doc('x') })),
    ).toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('are ten a day for a workspace', async () => {
    await signInAs(await makeUser({ presets: ['admin'] }));
    const answers = [];
    for (let i = 0; i < 11; i++) {
      answers.push(await postNotice(form({ to: 'everyone', 'groupIds[]': [], title: `Note ${i}`, body: doc('x') })));
    }
    expect(answers.at(-1)).toMatchObject({ code: 'RATE_LIMITED' });
  });
});
