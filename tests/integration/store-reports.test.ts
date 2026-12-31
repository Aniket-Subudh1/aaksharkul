import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setLessonPublished } from '@/app/(app)/courses/[offeringId]/content/actions';
import {
  enterOrder,
  hideLesson,
  removeListing,
  restoreListing,
  settleReport,
  showLesson,
} from '@/app/(platform)/platform/complaints/actions';
import { reportPage } from '@/app/(public)/school/[workspace]/report/actions';
import { getLesson } from '@/lib/data/content';
import { getComplaint } from '@/lib/data/platform-store';
import { getCoursePage } from '@/lib/data/store-public';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Complaint } from '@/lib/models/complaint';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { Offering } from '@/lib/models/offering';
import { SiteDomain } from '@/lib/models/site-domain';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import { enroll, form, makeOffering, makeUser, newId, signInAs, TEST_WORKSPACE_ID, addressHost } from '../factories';
import { switchBrowser } from '../next-request';

// M21 T20c (STO-21; J13; §8.7; AC-M21-28): anyone reports a page of a workspace's address; the report gets the
// law's time for its kind; and the superadmin hides a lesson or takes a page off sale from it in one step, with the
// workspace told why. Each is put back as it was.

const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const HOUR = 3_600_000;

let superadmin: Awaited<ReturnType<typeof makeUser>>;
let owner: Awaited<ReturnType<typeof makeUser>>;
let slug = '';
let ip = 0;

// Someone who is not signed in, on the workspace's address, from a connection of their own.
const visitor = () => switchBrowser(new Map(), `198.51.100.${++ip}`, addressHost(slug));
const report = (over: Record<string, string> = {}) =>
  reportPage(
    form({
      kind: 'copied',
      text: 'Chapters 2 and 3 are copied from my book.',
      email: `reporter${ip}@example.org`,
      page: '/c/physics-basics',
      ...over,
    }),
  );
const mailsTo = async (to: string) =>
  (await mailQueue().getJobs(['waiting', 'delayed', 'prioritized'])).filter(
    (job) => job.name === 'send' && 'to' in job.data && job.data.to === to,
  );

// A course that runs, taught by a teacher, with a student and a published lesson that is a free preview, and the
// page that sells it.
async function onSale() {
  const teacher = await makeUser({ presets: ['teacher'] });
  const student = await makeUser({ presets: ['student'] });
  const offering = await makeOffering({ facultyIds: [teacher._id], status: 'active' });
  const moduleId = newId();
  await Offering.updateOne({ _id: offering._id }, { $push: { modules: { _id: moduleId, title: 'Unit 1', order: 1 } } });
  await enroll(offering._id, student._id);
  const lesson = await Lesson.create({
    offeringId: offering._id,
    moduleId,
    order: 1,
    kind: 'link',
    title: 'What is motion?',
    url: 'https://example.org/motion',
    published: true,
    preview: true,
  });
  const listing = await Listing.create({
    item: 'course',
    itemId: offering.courseId,
    courseId: offering.courseId,
    offeringId: offering._id,
    slug: `physics-${randomBytes(4).toString('hex')}`,
    title: 'Physics Basics',
    price: 49_900,
    status: 'published',
    publishedAt: new Date(),
  });
  return { teacher, student, offering, oid: String(offering._id), lesson, lid: String(lesson._id), listing };
}

beforeAll(async () => {
  await db();
  superadmin = await makeUser({ presets: ['owner'] });
  await User.updateOne({ _id: superadmin._id }, { $set: { platformRoles: ['superadmin'] } });
  owner = await makeUser({ presets: ['owner'] });
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { ownerId: owner._id } });
  slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
});

beforeEach(async () => {
  await Complaint.deleteMany({});
  await mailQueue().obliterate({ force: true });
});

afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

describe('reporting a page (J13)', () => {
  it('keeps the report with the time the law gives its kind, and e-mails the superadmin for the kinds counted in hours', async () => {
    const hoursFor = { private: 2, unlawful: 36, pretends: 36, copied: 168, other: 168 } as const;
    for (const kind of ['private', 'unlawful', 'pretends', 'copied', 'other'] as const) {
      visitor();
      const sent = await report({ kind, ...(kind === 'private' && { whose: 'Neha Kulkarni' }) });
      if (!sent.ok) throw new Error(sent.message);
      const kept = await Complaint.findOne({ number: sent.data.number }).lean();
      expect(sent.data.number).toMatch(/^RPT-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
      expect(kept).toMatchObject({
        kind,
        status: 'open',
        page: '/c/physics-basics',
        text: 'Chapters 2 and 3 are copied from my book.',
        // The workspace whose address it came from, not one the form names.
        workspaceId: expect.objectContaining({}),
      });
      expect(String(kept?.workspaceId)).toBe(TEST_WORKSPACE_ID);
      expect((kept?.resolveBy.getTime() ?? 0) - (kept?.receivedAt.getTime() ?? 0)).toBe(hoursFor[kind] * HOUR);
      expect(sent.data.resolveBy).toEqual(kept?.resolveBy);
      expect(kept?.whose).toBe(kind === 'private' ? 'Neha Kulkarni' : undefined);
    }
    // Three of the five count in hours: the superadmin is e-mailed of those, with the time and the way to it.
    const told = await mailsTo(superadmin.email ?? '');
    expect(told).toHaveLength(3);
    expect(
      told
        .map((job) => ('subject' in job.data ? job.data.subject : ''))
        .every((s) => /^Report RPT-.*: act by /.test(s)),
    ).toBe(true);
    expect(told[0]?.data).toMatchObject({ text: expect.stringContaining('/platform/complaints?complaint=RPT-') });
  });

  it('asks whose picture it is, needs a whole e-mail, and is sent only from a workspace’s address', async () => {
    visitor();
    expect(await report({ kind: 'private' })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { whose: ['Say whose picture it is.'] },
    });
    expect(await report({ kind: 'spam' })).toMatchObject({ fieldErrors: { kind: ['Choose what is wrong.'] } });
    expect(await report({ email: 'riya@gmail' })).toMatchObject({ code: 'VALIDATION' });
    expect(await Complaint.countDocuments({})).toBe(0);
    // On the main site there is no page of a workspace to report.
    switchBrowser(new Map(), '198.51.100.250');
    expect(await report()).toMatchObject({ code: 'NOT_FOUND' });
    // Six in an hour from one connection is one too many.
    switchBrowser(new Map(), '198.51.100.251', addressHost(slug));
    for (let i = 0; i < 5; i++) expect(await report({ email: `many${i}@example.org` })).toMatchObject({ ok: true });
    expect(await report({ email: 'many5@example.org' })).toMatchObject({ code: 'RATE_LIMITED' });
    expect(await Complaint.countDocuments({})).toBe(5);
  });
});

describe('what the superadmin does about a report (J13 step 3)', () => {
  it('hides one lesson from everyone, tells the owner why, settles the report, and puts the lesson back as it was', async () => {
    const w = await onSale();
    visitor();
    const sent = await report({ kind: 'private', whose: 'Neha Kulkarni' });
    if (!sent.ok) throw new Error(sent.message);
    const complaint = await Complaint.findOne({ number: sent.data.number }).lean();
    const reason = 'It shows a private photograph.';
    const hide = () => hideLesson(form({ lessonId: w.lid, complaintId: String(complaint?._id), reason }));
    await signInAs(owner);
    expect(await hide()).toMatchObject({ ok: false });
    expect((await Lesson.findById(w.lid).lean())?.published).toBe(true);

    await signInAs(superadmin);
    expect(await hideLesson(form({ lessonId: w.lid, reason: ' ' }))).toMatchObject({ code: 'VALIDATION' });
    expect(await hide()).toEqual({ ok: true, data: undefined });
    const hidden = await Lesson.findById(w.lid).lean();
    expect(hidden).toMatchObject({ published: false, preview: false, hiddenByPlatform: { reason, published: true } });
    // The report is settled by it; the workspace's log names the platform's support; the owner is told why.
    expect(await getComplaint(sent.data.number)).toMatchObject({
      status: 'resolved',
      done: { outcome: 'hidden', reason },
      resolvedAt: expect.any(Date),
    });
    const audit = await AuditLog.findOne({ workspaceId: TEST_WORKSPACE_ID, action: 'lesson.hidden' }).lean();
    expect(audit).toMatchObject({ entityId: w.lesson._id, reason, actorId: superadmin._id });
    const mail = (await mailsTo(owner.email ?? '')).at(-1);
    expect(mail?.data).toMatchObject({
      subject: 'A lesson was hidden: What is motion?',
      text: expect.stringContaining(`Why: ${reason}`),
    });
    // Nobody is shown it: its student finds nothing, and its teacher cannot publish it again, and sees why.
    await signInAs(w.student);
    await expect(getLesson(w.oid, w.lid)).rejects.toMatchObject(NOT_FOUND);
    await signInAs(w.teacher);
    expect(await setLessonPublished(form({ offeringId: w.oid, lessonId: w.lid, published: 'true' }))).toMatchObject({
      code: 'CONFLICT',
      message: `We hid this lesson after a report: ${reason} Write to us if that is not right.`,
    });
    expect((await Lesson.findById(w.lid).lean())?.published).toBe(false);

    await signInAs(superadmin);
    expect(await hide()).toMatchObject({ code: 'CONFLICT', message: 'This lesson is hidden already, or is gone.' });
    await expect(hideLesson(form({ lessonId: String(newId()), reason }))).rejects.toMatchObject(NOT_FOUND);
    // Put back: published as it was; a free preview only if its teacher says so again.
    expect(await showLesson(form({ lessonId: w.lid }))).toEqual({ ok: true, data: undefined });
    const shown = await Lesson.findById(w.lid).lean();
    expect([shown?.published, shown?.preview, shown?.hiddenByPlatform]).toEqual([true, false, undefined]);
    expect(await showLesson(form({ lessonId: w.lid }))).toMatchObject({ code: 'CONFLICT' });
    expect(await AuditLog.countDocuments({ workspaceId: TEST_WORKSPACE_ID, action: 'lesson.shown' })).toBe(1);
    await signInAs(w.student);
    expect(await getLesson(w.oid, w.lid)).toMatchObject({ title: 'What is motion?' });
    // A draft that is hidden comes back a draft.
    const draft = await Lesson.create({ ...w.lesson.toObject(), _id: newId(), published: false, preview: false });
    await signInAs(superadmin);
    await hideLesson(form({ lessonId: String(draft._id), reason }));
    await showLesson(form({ lessonId: String(draft._id) }));
    expect((await Lesson.findById(draft._id).lean())?.published).toBe(false);
  });

  it('takes a page off sale, which its workspace cannot undo, and puts it back as it stood', async () => {
    const w = await onSale();
    const id = String(w.listing._id);
    const reason = 'Copied from a book without asking.';
    visitor();
    const sent = await report();
    if (!sent.ok) throw new Error(sent.message);
    const complaint = await Complaint.findOne({ number: sent.data.number }).lean();
    expect(await getCoursePage(slug, w.listing.slug)).toMatchObject({ page: { title: 'Physics Basics' } });

    await signInAs(w.teacher);
    expect(await removeListing(form({ listingId: id, reason }))).toMatchObject({ ok: false });
    await signInAs(superadmin);
    expect(await removeListing(form({ listingId: id, complaintId: String(complaint?._id), reason }))).toEqual({
      ok: true,
      data: undefined,
    });
    expect(await Listing.findById(id).lean()).toMatchObject({
      status: 'removed',
      removed: { reason, by: superadmin._id, was: 'published' },
    });
    expect(await getCoursePage(slug, w.listing.slug)).toBeNull();
    expect(await getComplaint(sent.data.number)).toMatchObject({
      status: 'resolved',
      done: { outcome: 'hidden', reason },
    });
    expect(await AuditLog.findOne({ workspaceId: TEST_WORKSPACE_ID, action: 'listing.removed' }).lean()).toMatchObject({
      reason,
      before: { status: 'published' },
      after: { status: 'removed' },
    });
    expect((await mailsTo(owner.email ?? '')).at(-1)?.data).toMatchObject({
      subject: 'Taken off sale: Physics Basics',
    });
    expect(await removeListing(form({ listingId: id, reason }))).toMatchObject({ code: 'CONFLICT' });
    await expect(removeListing(form({ listingId: String(newId()), reason }))).rejects.toMatchObject(NOT_FOUND);

    expect(await restoreListing(form({ listingId: id }))).toEqual({ ok: true, data: undefined });
    const back = await Listing.findById(id).lean();
    expect([back?.status, back?.removed]).toEqual(['published', undefined]);
    expect(await getCoursePage(slug, w.listing.slug)).toMatchObject({ page: { title: 'Physics Basics' } });
    expect(await restoreListing(form({ listingId: id }))).toMatchObject({ code: 'CONFLICT' });
    // A page that was not on sale comes back not on sale.
    await Listing.updateOne({ _id: id }, { $set: { status: 'draft' } });
    await removeListing(form({ listingId: id, reason }));
    await restoreListing(form({ listingId: id }));
    expect((await Listing.findById(id).lean())?.status).toBe('draft');
  });

  it('settles a report where nothing was wrong, once, and never a complaint about a purchase', async () => {
    visitor();
    const sent = await report({ kind: 'other' });
    if (!sent.ok) throw new Error(sent.message);
    const complaint = await Complaint.findOne({ number: sent.data.number }).lean();
    const settle = (id: unknown, done = 'nothing') =>
      settleReport(form({ complaintId: String(id), done, reason: 'The page is the reporter’s own.' }));
    await signInAs(owner);
    expect(await settle(complaint?._id)).toMatchObject({ ok: false });
    await signInAs(superadmin);
    expect(await settle(complaint?._id, 'gone')).toMatchObject({ code: 'VALIDATION' });
    expect(await settle(complaint?._id)).toEqual({ ok: true, data: undefined });
    expect(await getComplaint(sent.data.number)).toMatchObject({
      status: 'resolved',
      done: { outcome: 'nothing', reason: 'The page is the reporter’s own.' },
    });
    expect(await settle(complaint?._id)).toMatchObject({
      code: 'CONFLICT',
      message: 'This report is settled already.',
    });
    const sale = await Complaint.create({
      number: 'CMP-AAAAA-22222',
      kind: 'sale',
      email: 'riya@example.org',
      text: 'The video does not play.',
      receivedAt: new Date(),
      resolveBy: new Date(Date.now() + 30 * 24 * HOUR),
    });
    await expect(settle(sale._id)).rejects.toMatchObject(NOT_FOUND);
    expect((await Complaint.findById(sale._id).lean())?.status).toBe('open');
  });

  it('enters an order of a court with its three hours, under the workspace whose address it names', async () => {
    const enter = (page: string) =>
      enterOrder(form({ page, text: 'Order of the district court to take the page down.' }));
    await signInAs(owner);
    expect(await enter(`https://${slug}.localhost/c/physics-basics`)).toMatchObject({ ok: false });
    await signInAs(superadmin);
    expect(await enter(' ')).toMatchObject({ code: 'VALIDATION' });
    const entered = await enter(`https://${slug}.localhost/c/physics-basics`);
    if (!entered.ok) throw new Error(entered.message);
    const number = entered.data.next.split('=').at(-1) ?? '';
    expect(number).toMatch(/^ORD-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    const kept = await Complaint.findOne({ number }).lean();
    expect(kept).toMatchObject({ kind: 'order', status: 'open', name: superadmin.name, email: superadmin.email });
    expect(String(kept?.workspaceId)).toBe(TEST_WORKSPACE_ID);
    expect((kept?.resolveBy.getTime() ?? 0) - (kept?.receivedAt.getTime() ?? 0)).toBe(3 * HOUR);
    // A page on the workspace's own domain is the workspace's, while the domain is connected.
    await withWorkspace(TEST_WORKSPACE_ID, () =>
      SiteDomain.create([
        {
          host: 'learn.orders.test',
          token: '7f3c2a9b1d4e5f60',
          status: 'active',
          waitingSince: new Date(),
          createdBy: owner._id,
        },
      ]),
    );
    // An address that is none of ours is kept as written, under no workspace; so is one without its scheme.
    for (const [page, has] of [
      ['https://example.org/some/page', false],
      [`${slug}.localhost/c/physics-basics`, true],
      ['the whole site', false],
      ['https://learn.orders.test/c/physics-basics', true],
      ['Learn.Orders.Test/c/physics-basics', true],
      ['https://waiting.orders.test/', false],
    ] as const) {
      const more = await enter(page);
      if (!more.ok) throw new Error(more.message);
      const one = await Complaint.findOne({ number: more.data.next.split('=').at(-1) }).lean();
      expect([one?.page, Boolean(one?.workspaceId)]).toEqual([page, has]);
    }
  });
});
