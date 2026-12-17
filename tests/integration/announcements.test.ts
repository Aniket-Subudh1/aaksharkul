import { beforeAll, describe, expect, it } from 'vitest';
import { deleteAnnouncement, postAnnouncement, restoreAnnouncement } from '@/app/(app)/courses/[offeringId]/actions';
import { listAnnouncements } from '@/lib/data/announcements';
import { db } from '@/lib/db';
import { Announcement } from '@/lib/models/announcement';
import { AuditLog } from '@/lib/models/audit-log';
import { Offering } from '@/lib/models/offering';
import { mailQueue } from '@/lib/queue';
import { enroll, form, makeOffering, makeUser, signInAs } from '../factories';

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const doc = (text: string) =>
  JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

beforeAll(async () => {
  await db();
});

// A published course with its teacher signed in, an assistant and a student.
async function world() {
  const teacher = await makeUser({ presets: ['teacher'] });
  const assistant = await makeUser({ presets: ['assistant'] });
  const student = await makeUser({ presets: ['student'] });
  const offering = await makeOffering({ facultyIds: [teacher._id], assistantIds: [assistant._id], status: 'active' });
  await enroll(offering._id, student._id);
  await signInAs(teacher);
  return { teacher, assistant, student, offering, offeringId: String(offering._id) };
}

const post = (offeringId: string, title: string) =>
  postAnnouncement(form({ offeringId, title, body: doc(`${title}.`) }));

// M20 T9 (SMP-06).
describe('postAnnouncement', () => {
  it('posts to a published course, audits it and queues its e-mails and notices', async () => {
    const w = await world();
    expect(await post(w.offeringId, 'Class moved to Friday')).toEqual({ ok: true, data: undefined });
    const posted = await Announcement.findOne({ offeringId: w.offering._id }).lean();
    expect(posted).toMatchObject({ title: 'Class moved to Friday', authorId: w.teacher._id, deletedAt: null });
    expect(await AuditLog.exists({ action: 'announcement.posted', entityId: String(posted?._id) })).toBeTruthy();
    expect(await mailQueue().getJob(`announce-${String(posted?._id)}`)).toBeTruthy();
  });

  it('waits for the course to be published, and takes ten a day', async () => {
    const w = await world();
    await Offering.updateOne({ _id: w.offering._id }, { $set: { status: 'draft' } });
    expect(await post(w.offeringId, 'Too soon')).toMatchObject({
      code: 'CONFLICT',
      message: 'Publish the course first.',
    });
    await Offering.updateOne({ _id: w.offering._id }, { $set: { status: 'active' } });
    for (let i = 1; i <= 10; i++) expect(await post(w.offeringId, `Note ${i}`)).toMatchObject({ ok: true });
    expect(await post(w.offeringId, 'Note 11')).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('is for whoever teaches or assists, not for a student', async () => {
    const w = await world();
    await signInAs(w.student);
    await expect(post(w.offeringId, 'Me too')).rejects.toThrow(NOT_FOUND);
  });
});

describe('listAnnouncements, deleteAnnouncement and restoreAnnouncement', () => {
  it('lists the newest first for the course’s people, hides a deleted one and brings it back', async () => {
    const w = await world();
    await post(w.offeringId, 'First');
    await signInAs(w.assistant);
    await post(w.offeringId, 'Second');
    const [second, first] = (await listAnnouncements(w.offeringId, { page: 1, size: 10 })).rows;
    expect([second.title, first.title]).toEqual(['Second', 'First']);
    expect([second.canDelete, first.canDelete]).toEqual([true, false]);
    await signInAs(w.student);
    const seen = await listAnnouncements(w.offeringId, { page: 1, size: 10 });
    expect(seen.total).toBe(2);
    expect(seen.rows.every((row) => !row.canDelete)).toBe(true);
    await expect(deleteAnnouncement(form({ announcementId: first.id }))).resolves.toMatchObject({ code: 'NOT_FOUND' });
    await signInAs(w.teacher);
    expect(await deleteAnnouncement(form({ announcementId: first.id }))).toEqual({ ok: true, data: undefined });
    expect((await listAnnouncements(w.offeringId, { page: 1, size: 10 })).rows.map((r) => r.title)).toEqual(['Second']);
    expect(await restoreAnnouncement(form({ announcementId: first.id }))).toEqual({ ok: true, data: undefined });
    expect((await listAnnouncements(w.offeringId, { page: 1, size: 10 })).total).toBe(2);
    expect(
      await AuditLog.countDocuments({
        action: { $in: ['announcement.deleted', 'announcement.restored'] },
        entityId: first.id,
      }),
    ).toBe(2);
  });

  it('is nothing of another course’s teacher', async () => {
    const w = await world();
    await post(w.offeringId, 'Ours');
    const [ours] = (await listAnnouncements(w.offeringId, { page: 1, size: 10 })).rows;
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(listAnnouncements(w.offeringId, { page: 1, size: 10 })).rejects.toThrow(NOT_FOUND);
    await expect(deleteAnnouncement(form({ announcementId: ours.id }))).rejects.toThrow(NOT_FOUND);
  });
});
