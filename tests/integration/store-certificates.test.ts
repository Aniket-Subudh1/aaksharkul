import { inflateSync } from 'node:zlib';
import type { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUpload } from '@/app/(app)/actions';
import { GET as download } from '@/app/api/files/[...key]/route';
import { completeLesson } from '@/app/(app)/courses/[offeringId]/content/actions';
import { workspaceUrl } from '@/lib/auth/address';
import { signIn } from '@/lib/auth/session';
import { recomputeCompletion, settleCompletion } from '@/lib/data/completion';
import { refundOrder } from '@/lib/data/orders';
import { getCertificate } from '@/lib/data/results';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { jobRuns } from '@/lib/domain/modules';
import { formatDate } from '@/lib/format';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Order } from '@/lib/models/order';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue } from '@/lib/queue';
import { BRAND } from '@/lib/schemas/common';
import { KIND_MODULES } from '@/lib/schemas/modules';
import { withWorkspace } from '@/lib/tenancy';
import { runInWorkspace } from '@/worker/gate';
import { courseCertificate } from '@/worker/jobs/store';
import {
  enroll,
  form,
  makeIdStudent,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';
import { switchBrowser } from '../next-request';

// M21 T14 (STO-12; J11): whoever finishes a course where the workspace sells is given a certificate once, with a code
// anyone can check, which stands until the course is no longer theirs.

// The worker's files land here instead of storage.
const { objects, deleted, stored } = vi.hoisted(() => ({
  objects: new Map<string, Buffer>(),
  deleted: [] as string[],
  // What a test wants to happen the moment a file has been stored.
  stored: { then: null as null | ((key: string) => Promise<void>) },
}));
vi.mock('@/lib/integrations/storage', () => ({
  uploadFromFile: async (key: string, path: string) => {
    const { readFile } = await import('node:fs/promises');
    objects.set(key, await readFile(path));
    await stored.then?.(key);
  },
  deleteObjects: async (keys: string[]) => {
    deleted.push(...keys);
  },
  presignDownload: async (key: string, name: string) => `https://storage.test/get/${key}?name=${name}`,
}));

const MIN = 60_000;
const NOW = new Date('2027-01-03T09:00:00Z');
const CODE = /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/;

let slug = '';
let workspaceName = '';

// The text a PDF prints: pdfkit writes it as hex strings inside its compressed content streams.
function pdfText(pdf: Buffer): string {
  const parts: string[] = [];
  for (let at = pdf.indexOf('stream\n'); at !== -1; at = pdf.indexOf('stream\n', at + 1)) {
    if (pdf.subarray(at - 3, at).toString() === 'end') continue;
    const body = inflateSync(pdf.subarray(at + 7, pdf.indexOf('\nendstream', at))).toString('latin1');
    for (const match of body.matchAll(/<([\da-f]+)>/g)) parts.push(Buffer.from(match[1], 'hex').toString('latin1'));
  }
  return parts.join('');
}

// A running course of one module with a teacher, and the published steps asked for.
async function course(title = `Physics Basics ${String(newId()).slice(-4)}`) {
  const teacher = await makeUser({ presets: ['teacher'] });
  const moduleId = newId();
  const offering = await makeOffering({ title, facultyIds: [teacher._id], status: 'active' });
  await Offering.updateOne(
    { _id: offering._id },
    { $push: { modules: { _id: moduleId, title: 'Module 1', order: 0 } } },
  );
  let order = 0;
  const step = () =>
    Lesson.create({
      offeringId: offering._id,
      moduleId,
      order: order++,
      kind: 'link',
      title: `Reading ${order}`,
      published: true,
      url: 'https://example.com/read',
    });
  return { teacher, offering, offeringId: String(offering._id), title, step };
}
type Course = Awaited<ReturnType<typeof course>>;

const DONE = new Date('2027-01-03T06:30:00Z');

// Someone enrolled in the course who finished it at `at`, or has not when that is null.
async function finishedBy<P extends { _id: Types.ObjectId }>(c: Course, person: P, at: Date | null = DONE) {
  const enrolment = await enroll(c.offering._id, person._id);
  if (at) await Enrollment.updateOne({ _id: enrolment._id }, { $set: { completedAt: at } });
  return { person, id: String(enrolment._id), _id: enrolment._id };
}
const finished = async (c: Course, at: Date | null = DONE) => finishedBy(c, await makeUser(), at);

const done = (lessonId: Types.ObjectId, c: Course, studentId: Types.ObjectId) =>
  LessonProgress.create({
    lessonId,
    offeringId: c.offering._id,
    studentId,
    completedAt: new Date(Date.now() - 60 * MIN),
    progressPct: 100,
  });

const certificateOf = async (enrolmentId: string) =>
  (await Enrollment.findById(enrolmentId, { certificate: 1 }).lean())?.certificate ?? null;
const certificateJob = (enrolmentId: string) => computeQueue().getJob(`cert-${TEST_WORKSPACE_ID}-${enrolmentId}`);
const noticesOf = (userId: Types.ObjectId) => Notification.find({ userId, kind: 'certificate.issued' }).lean();
const ask = (key: string) =>
  download(new Request('http://localhost:3000/'), { params: Promise.resolve({ key: key.split('/') }) });

beforeAll(async () => {
  await db();
  const workspace = await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1, name: 1 }).lean();
  slug = workspace?.slug ?? '';
  workspaceName = workspace?.name ?? '';
});

beforeEach(() => {
  stored.then = null;
  deleted.length = 0;
});

afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

describe('finishing a course asks for its certificate (J11)', () => {
  it('once, by the last step done, where the workspace sells', async () => {
    const c = await course();
    const [first, last] = [await c.step(), await c.step()];
    const riya = await makeUser();
    const enrolment = await enroll(c.offering._id, riya._id);
    await done(first._id, c, riya._id);
    expect(await certificateJob(String(enrolment._id))).toBeUndefined();
    await signInAs(riya);
    expect(await completeLesson(form({ offeringId: c.offeringId, lessonId: String(last._id) }))).toMatchObject({
      ok: true,
    });
    const job = await certificateJob(String(enrolment._id));
    expect(job?.name).toBe('courseCertificate');
    expect(job?.data).toEqual({ enrollmentId: String(enrolment._id), workspaceId: TEST_WORKSPACE_ID });
    // Settled again, nothing more is asked: it was finished once.
    await job?.remove();
    expect(await settleCompletion(c.offeringId, String(riya._id), new Date())).toBe(false);
    expect(await certificateJob(String(enrolment._id))).toBeUndefined();
  });

  it('for everyone a step taken away leaves finished, and nobody else', async () => {
    const c = await course();
    const [kept, gone] = [await c.step(), await c.step()];
    const [asha, imran, meera] = [await makeUser(), await makeUser(), await makeUser()];
    const enrolments = await Promise.all([asha, imran, meera].map((person) => enroll(c.offering._id, person._id)));
    // Asha and Imran did the step that stays; Meera did neither.
    await done(kept._id, c, asha._id);
    await done(kept._id, c, imran._id);
    await Lesson.updateOne({ _id: gone._id }, { $set: { published: false } });
    expect(await recomputeCompletion(c.offeringId, new Date())).toBe(2);
    const asked = await Promise.all(enrolments.map((enrolment) => certificateJob(String(enrolment._id))));
    expect(asked.map((job) => job?.name)).toEqual(['courseCertificate', 'courseCertificate', undefined]);
    // Worked out again, nobody is asked for twice.
    await Promise.all(asked.map((job) => job?.remove()));
    expect(await recomputeCompletion(c.offeringId, new Date())).toBe(0);
    expect(await Promise.all(enrolments.map((enrolment) => certificateJob(String(enrolment._id))))).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('not where the workspace does not sell, and its job does not run there', async () => {
    const c = await course();
    const only = await c.step();
    const riya = await makeUser();
    const enrolment = await enroll(c.offering._id, riya._id);
    await done(only._id, c, riya._id);
    const selling = (await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1 }).lean())?.modules ?? [];
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'store' } });
    try {
      expect(await settleCompletion(c.offeringId, String(riya._id), new Date())).toBe(true);
      expect(await certificateJob(String(enrolment._id))).toBeUndefined();
      const work = vi.fn(async () => undefined);
      await runInWorkspace('courseCertificate', { workspaceId: TEST_WORKSPACE_ID }, work);
      expect(work).not.toHaveBeenCalled();
    } finally {
      await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: selling } });
    }
    expect(jobRuns('courseCertificate', ['core', 'courses', 'store'])).toBe(true);
    expect(jobRuns('courseCertificate', KIND_MODULES.university)).toBe(false);
  });
});

describe('the certificate is made once', () => {
  it('gives a code, draws one page, stores it for its learner and tells them in the app and by e-mail', async () => {
    const c = await course('Physics Basics');
    const { person: riya, id } = await finished(c);
    // The name the workspace keeps for them is the one printed, not the account's own.
    await Membership.updateOne({ userId: riya._id }, { $set: { name: 'Riya Das' } });
    await courseCertificate({ enrollmentId: id }, NOW);
    const certificate = await certificateOf(id);
    expect(certificate?.code).toMatch(CODE);
    expect(certificate?.issuedAt).toEqual(NOW);
    expect(certificate?.fileKey).toMatch(
      new RegExp(`^${TEST_WORKSPACE_ID}/certificate/${id}/${String(riya._id)}/[0-9a-f-]{36}\\.pdf$`),
    );
    const pdf = objects.get(certificate?.fileKey ?? '');
    if (!pdf) throw new Error('The certificate was not stored.');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
    const printed = pdfText(pdf);
    expect(printed).toContain('CERTIFICATE OF COMPLETION');
    expect(printed).toContain('Riya Das');
    expect(printed).not.toContain(riya.name);
    expect(printed).toContain(`completed Physics Basics, from ${workspaceName}, on ${formatDate(DONE)}.`);
    expect(printed).toContain(`/v/${certificate?.code}`);
    // Signed by its teacher, for the workspace, and by the platform.
    expect(printed).toContain(c.teacher.name);
    expect(printed).toContain('Issuing platform');

    const notices = await noticesOf(riya._id);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      title: 'Your certificate for Physics Basics is ready',
      href: `/courses/${c.offeringId}`,
    });
    const mail = await mailQueue().getJob(`mail-cert-${id}`);
    expect(mail?.data).toMatchObject({ to: riya.email, subject: 'Your certificate for Physics Basics is ready' });
    expect(JSON.stringify(mail?.data)).toContain(`${slug}.`);
    expect(JSON.stringify(mail?.data)).toContain(`/courses/${c.offeringId}`);
  });

  it('makes nothing new when it runs again', async () => {
    const c = await course();
    const { person, id } = await finished(c);
    await courseCertificate({ enrollmentId: id }, NOW);
    const first = await certificateOf(id);
    const files = objects.size;
    await courseCertificate({ enrollmentId: id }, new Date(NOW.getTime() + 60 * MIN));
    expect(await certificateOf(id)).toEqual(first);
    expect(objects.size).toBe(files);
    expect(deleted).toEqual([]);
    expect(await noticesOf(person._id)).toHaveLength(1);
  });

  it('keeps one file and tells once when two runs draw it at the same moment', async () => {
    const c = await course();
    const { person, id } = await finished(c);
    // The other run stores its file the moment this one has drawn its own.
    stored.then = async () => {
      stored.then = null;
      await Enrollment.updateOne({ _id: id }, { $set: { 'certificate.fileKey': 'the/other/runs/file.pdf' } });
    };
    await courseCertificate({ enrollmentId: id }, NOW);
    const certificate = await certificateOf(id);
    expect(certificate?.fileKey).toBe('the/other/runs/file.pdf');
    expect(deleted).toHaveLength(1);
    expect(deleted[0]).toContain(`/certificate/${id}/`);
    // The run that kept its file told the learner; this one did not.
    expect(await noticesOf(person._id)).toHaveLength(0);
  });

  it('is not made for a course not finished, one no longer theirs, or an enrolment that is none', async () => {
    const c = await course();
    const unfinished = await finished(c, null);
    const dropped = await finished(c);
    await Enrollment.updateOne({ _id: dropped._id }, { $set: { status: 'dropped' } });
    const files = objects.size;
    for (const enrollmentId of [unfinished.id, dropped.id, String(newId())]) {
      await courseCertificate({ enrollmentId }, NOW);
    }
    expect(await certificateOf(unfinished.id)).toBeNull();
    expect(await certificateOf(dropped.id)).toBeNull();
    expect(objects.size).toBe(files);
    expect(await noticesOf(unfinished.person._id)).toHaveLength(0);
    expect(await mailQueue().getJob(`mail-cert-${dropped.id}`)).toBeUndefined();
  });

  it('is the workspace’s own with the own-domain add-on: its name at the top, its link, no word of us (SIT-06)', async () => {
    const c = await course('Physics Basics');
    const { id } = await finished(c);
    const before = await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1 }).lean();
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $addToSet: { modules: 'site' } });
    try {
      await courseCertificate({ enrollmentId: id }, NOW);
      const certificate = await certificateOf(id);
      const pdf = objects.get(certificate?.fileKey ?? '') ?? Buffer.alloc(0);
      const printed = pdfText(pdf);
      expect(printed).toContain(`${workspaceName.toUpperCase()}CERTIFICATE OF COMPLETION`);
      expect(printed).toContain(`Verify: ${new URL(workspaceUrl({ slug }, '')).host}/v/${certificate?.code}`);
      expect(printed).toContain(c.teacher.name);
      expect(printed).not.toContain('Issuing platform');
      expect(pdf.toString('latin1')).not.toMatch(new RegExp(BRAND.product, 'i'));
      // The check of its code names the workspace as who issued it.
      expect(await getCertificate(certificate?.code ?? '')).toMatchObject({ valid: true, issuedBy: workspaceName });
    } finally {
      await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: before?.modules ?? [] } });
    }
  });

  it('tells a student who has no e-mail in the app only, and prints the workspace where no teacher is named', async () => {
    const c = await course();
    await Offering.updateOne({ _id: c.offering._id }, { $set: { facultyIds: [] } });
    const { user } = await makeIdStudent('Kabir Sahu');
    const { id } = await finishedBy(c, user, new Date('2027-01-02T12:00:00Z'));
    await courseCertificate({ enrollmentId: id }, NOW);
    const certificate = await certificateOf(id);
    const printed = pdfText(objects.get(certificate?.fileKey ?? '') ?? Buffer.alloc(0));
    expect(printed).toContain('Kabir Sahu');
    expect(printed).toContain('Course provider');
    expect(await noticesOf(user._id)).toHaveLength(1);
    expect(await mailQueue().getJob(`mail-cert-${id}`)).toBeUndefined();
  });
});

describe('anyone checks a certificate by its code', () => {
  it('states who finished what, where and when, from the record as it is now', async () => {
    const c = await course('Physics Basics');
    const { person: riya, id } = await finished(c);
    await courseCertificate({ enrollmentId: id }, NOW);
    const code = (await certificateOf(id))?.code ?? '';
    switchBrowser(new Map());
    expect(await getCertificate(code)).toEqual({
      of: 'course',
      name: riya.name,
      course: 'Physics Basics',
      workspace: workspaceName,
      completedOn: DONE,
      valid: true,
      issuedBy: null,
    });
    expect(await getCertificate('AAAAA-AAAAA')).toBeNull();
    // Renamed since, it states the name it has now.
    await Offering.updateOne({ _id: c.offering._id }, { $set: { title: 'Physics, the basics' } });
    expect(await getCertificate(code)).toMatchObject({ course: 'Physics, the basics', valid: true });
  });

  it('stands in another workspace than the one being tested, by the code alone', async () => {
    const owner = await makeUser({ presets: ['owner'] });
    const far = await createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, 'Far School');
    const code = 'FARAW-AY234';
    await withWorkspace(far.id, async () => {
      const run = await makeOffering({ title: 'Chemistry', status: 'active' });
      const learner = await makeUser();
      await Membership.updateOne({ userId: learner._id }, { $set: { name: 'Meera of Far School' } });
      await Enrollment.create({
        offeringId: run._id,
        studentId: learner._id,
        completedAt: NOW,
        certificate: { code, issuedAt: NOW },
      });
    });
    expect(await getCertificate(code)).toEqual({
      of: 'course',
      name: 'Meera of Far School',
      course: 'Chemistry',
      workspace: 'Far School',
      completedOn: NOW,
      valid: true,
      issuedBy: null,
    });
  });

  it('is no longer valid once the purchase is refunded, or the learner is taken out of the course', async () => {
    const c = await course();
    const bought = await finished(c);
    const order = await Order.create({
      ref: `C${String(Date.now()).slice(-4)}-${String(newId()).slice(-5).toUpperCase()}`,
      listingId: newId(),
      item: 'course',
      itemId: newId(),
      offeringId: c.offering._id,
      access: { kind: 'always' },
      title: c.title,
      buyerId: bought.person._id,
      learnerId: bought.person._id,
      buyer: { name: 'Riya Das', email: 'riya@example.test', state: 'OD' },
      source: 'link',
      price: 49_900,
      discount: 0,
      amount: 49_900,
      gstBps: 1_800,
      feeBps: 500,
      taxable: 42_288,
      gst: 7_612,
      fee: 2_114,
      share: 40_174,
      status: 'fulfilled',
      paidAt: NOW,
      fulfilledAt: NOW,
      consent: { terms: 1, refunds: 1, privacy: 1, at: NOW },
    });
    await Enrollment.updateOne({ _id: bought._id }, { $set: { orderId: order._id, source: 'checkout' } });
    await courseCertificate({ enrollmentId: bought.id }, NOW);
    const certificate = await certificateOf(bought.id);
    const code = certificate?.code ?? '';
    expect(await getCertificate(code)).toMatchObject({ valid: true });
    await signInAtAddress(bought.person, slug);
    expect((await ask(certificate?.fileKey ?? '')).status).toBe(302);

    const actor = await makeUser({ presets: ['owner'] });
    await refundOrder(
      String(order._id),
      { by: 'superadmin', actorId: String(actor._id), reason: 'Asked.' },
      new Date(),
    );
    expect(await getCertificate(code)).toMatchObject({ of: 'course', valid: false });
    // Nor is its file theirs to download any longer.
    await signInAtAddress(bought.person, slug);
    expect((await ask(certificate?.fileKey ?? '')).status).toBe(404);
    // The refund alone is enough, whatever the enrolment says.
    await Enrollment.updateOne({ _id: bought._id }, { $set: { status: 'active' } });
    expect(await getCertificate(code)).toMatchObject({ valid: false });

    // Added by hand and taken out again: no order, and not valid either.
    const byHand = await finished(c);
    await courseCertificate({ enrollmentId: byHand.id }, NOW);
    const other = (await certificateOf(byHand.id))?.code ?? '';
    expect(await getCertificate(other)).toMatchObject({ valid: true });
    await Enrollment.updateOne({ _id: byHand._id }, { $set: { status: 'dropped' } });
    expect(await getCertificate(other)).toMatchObject({ valid: false });
  });
});

describe('the certificate’s file', () => {
  it('is its learner’s, wherever they are signed in, and the course’s staff’s; nobody else’s', async () => {
    const c = await course('Physics Basics');
    const { person: riya, id } = await finished(c);
    await courseCertificate({ enrollmentId: id }, NOW);
    const key = (await certificateOf(id))?.fileKey ?? '';

    await signInAtAddress(riya, slug);
    const theirs = await ask(key);
    expect(theirs.status).toBe(302);
    expect(theirs.headers.get('location')).toBe(
      `https://storage.test/get/${key}?name=Certificate - Physics Basics.pdf`,
    );
    expect(theirs.headers.get('cache-control')).toBe('private, max-age=300');

    // Signed in on the main site, working in another workspace of their own.
    await createWorkspaceFor({ id: String(riya._id), name: riya.name, email: riya.email }, 'Riya’s own school');
    switchBrowser(new Map());
    await signIn({ id: String(riya._id), sessionVersion: riya.sessionVersion });
    expect((await ask(key)).status).toBe(302);

    await signInAs(c.teacher);
    expect((await ask(key)).status).toBe(302);
    // The owner of another workspace, who may do anything there.
    const outsider = await makeUser();
    await createWorkspaceFor({ id: String(outsider._id), name: outsider.name, email: outsider.email }, 'Elsewhere');
    switchBrowser(new Map());
    await signIn({ id: String(outsider._id), sessionVersion: outsider.sessionVersion });
    expect((await ask(key)).status).toBe(404);
    // Another teacher here, another student of the same course, a stranger, and nobody.
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect((await ask(key)).status).toBe(404);
    const classmate = await finished(c);
    await signInAtAddress(classmate.person, slug);
    expect((await ask(key)).status).toBe(404);
    await signInAs(await makeUser());
    expect((await ask(key)).status).toBe(404);
    switchBrowser(new Map());
    expect((await ask(key)).status).toBe(404);
  });

  it('opens nothing for a key put together from a real one’s parts', async () => {
    const c = await course();
    const [mine, theirs] = [await finished(c), await finished(c)];
    await courseCertificate({ enrollmentId: mine.id }, NOW);
    await courseCertificate({ enrollmentId: theirs.id }, NOW);
    const [own, other] = [await certificateOf(mine.id), await certificateOf(theirs.id)];
    await signInAtAddress(mine.person, slug);
    const parts = (own?.fileKey ?? '').split('/');
    expect((await ask([...parts.slice(0, 4), `${crypto.randomUUID()}.pdf`].join('/'))).status).toBe(404);
    expect((await ask(other?.fileKey ?? '')).status).toBe(404);
    // Another's enrolment with this learner's own id in the key.
    const forged = (other?.fileKey ?? '').split('/');
    forged[3] = String(mine.person._id);
    expect((await ask(forged.join('/'))).status).toBe(404);
    // Nobody uploads one: only the worker makes it.
    const made = {
      purpose: 'certificate' as const,
      contextId: mine.id,
      fileName: 'c.pdf',
      contentType: 'application/pdf',
    };
    expect(await createUpload({ ...made, size: 1_000 })).toMatchObject({ code: 'FORBIDDEN' });
    await signInAs(c.teacher);
    expect(await createUpload({ ...made, size: 1_000 })).toMatchObject({ code: 'FORBIDDEN' });
    await signInAtAddress(mine.person, slug);
    // Their own file under another workspace's id.
    const moved = [...parts];
    moved[0] = String(newId());
    expect((await ask(moved.join('/'))).status).toBe(404);
    expect((await ask(own?.fileKey ?? '')).status).toBe(302);
  });
});
