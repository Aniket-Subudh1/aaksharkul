import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmLearnerCode, sendLearnerCode } from '@/app/(auth)/sign-in/actions';
import { changeEnrollments, setEnrollmentStatus } from '@/app/(app)/courses/actions';
import { refundSale } from '@/app/(app)/earnings/actions';
import { removeMember } from '@/app/(app)/people/actions';
import { platformRestore, platformSuspend } from '@/app/(platform)/platform/actions';
import { activeWorkspaceAt, addressClosed, schoolOf } from '@/lib/auth/host';
import { loadViewer } from '@/lib/auth/session';
import { standingPurchase } from '@/lib/data/orders';
import { getMember } from '@/lib/data/people';
import { getComplaint } from '@/lib/data/platform-store';
import { getWorkspace } from '@/lib/data/platform';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { codeFromBytes } from '@/lib/domain/test-files';
import { AuditLog } from '@/lib/models/audit-log';
import { Complaint } from '@/lib/models/complaint';
import { Earning } from '@/lib/models/earning';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Order } from '@/lib/models/order';
import { Role } from '@/lib/models/role';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import { refundWorkspace } from '@/worker/jobs/store';
import { addressHost, enroll, form, makeOffering, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';
import { switchBrowser } from '../next-request';

// M21 T20c (STO-17, STO-18; §8.7; AC-M21-26): a student who paid is not taken out before a refund; a suspended
// workspace's students keep what they paid for or get it back, as the superadmin chooses; and whoever may refund in
// a workspace gives a sale back from its panel.

// The gateway is not asked: a refund's own job is queued and left there.
vi.mock('@/lib/integrations/storage', () => ({ deleteObjects: async () => undefined }));

const DAY = 86_400_000;
const REFUND_FIRST = (name: string) => `${name} paid ₹499 for Physics Basics. Refund it first.`;

let superadmin: Awaited<ReturnType<typeof makeUser>>;

type Bought = {
  workspaceId?: string;
  offeringId?: Types.ObjectId;
  amount?: number;
  status?: 'fulfilled' | 'refunded';
  paidAt?: Date;
  access?: { kind: 'always' } | { kind: 'days'; days: number };
};

// A sale as fulfilment leaves it: the order, its line in the ledger, and the learner's place in the course.
async function bought(learner: { _id: Types.ObjectId; name: string; email?: string | null }, over: Bought = {}) {
  const amount = over.amount ?? 49_900;
  const offeringId = over.offeringId ?? newId();
  const paidAt = over.paidAt ?? new Date();
  return withWorkspace(over.workspaceId ?? TEST_WORKSPACE_ID, async () => {
    const order = await Order.create({
      ref: codeFromBytes(randomBytes(10)),
      listingId: newId(),
      item: 'course',
      itemId: newId(),
      offeringId,
      access: over.access ?? { kind: 'always' },
      title: 'Physics Basics',
      buyerId: learner._id,
      learnerId: learner._id,
      buyer: { name: learner.name, email: learner.email ?? 'buyer@example.test', state: 'OD' },
      source: 'link',
      price: amount,
      discount: 0,
      amount,
      gstBps: 1_800,
      feeBps: 500,
      taxable: amount === 0 ? 0 : 42_288,
      gst: amount === 0 ? 0 : 7_612,
      fee: amount === 0 ? 0 : 2_114,
      share: amount === 0 ? 0 : 40_174,
      status: over.status ?? 'fulfilled',
      paidAt,
      ...(amount > 0 && {
        gateway: {
          orderId: `order_En${randomBytes(6).toString('hex')}`,
          paymentId: `pay_En${randomBytes(6).toString('hex')}`,
        },
      }),
      consent: { terms: 1, refunds: 1, privacy: 1, at: paidAt },
    });
    if (amount > 0) {
      await Earning.create({
        kind: 'sale',
        orderId: order._id,
        source: 'link',
        amount,
        gst: 7_612,
        taxable: 42_288,
        fee: 2_114,
        share: 40_174,
        payableAt: new Date(paidAt.getTime() + 7 * DAY),
        at: paidAt,
      });
    }
    const enrolment = await Enrollment.create({
      offeringId,
      studentId: learner._id,
      status: over.status === 'refunded' ? 'dropped' : 'active',
      source: 'checkout',
      orderId: order._id,
    });
    return { order, enrolment };
  });
}

// A workspace of its own that sells, with its owner.
async function school(name: string) {
  const owner = await makeUser({ presets: ['owner'] });
  const made = await createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, name);
  return { ...made, owner };
}

// Someone made a student of that workspace.
async function studentOf(place: { id: string }) {
  const person = await User.create({
    name: `Student ${randomBytes(3).toString('hex')}`,
    email: `s${randomBytes(5).toString('hex')}@example.test`,
    status: 'active',
  });
  await withWorkspace(place.id, async () => {
    const role = await Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
    await Membership.create({
      userId: person._id,
      name: person.name,
      email: person.email,
      roleIds: role ? [role._id] : [],
      addedBy: person._id,
    });
  });
  return person;
}

beforeAll(async () => {
  await db();
  superadmin = await makeUser({ presets: ['owner'] });
  await User.updateOne({ _id: superadmin._id }, { $set: { platformRoles: ['superadmin'] } });
});

beforeEach(async () => {
  await computeQueue().obliterate({ force: true });
});

afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

describe('a student who paid is refunded before being taken out (§8.7)', () => {
  it('refuses to remove them, to drop them from the course, and to drop them by a file', async () => {
    const owner = await makeUser({ presets: ['owner'] });
    const teacher = await makeUser({ presets: ['teacher'] });
    const offering = await makeOffering({ facultyIds: [teacher._id], status: 'active' });
    const oid = String(offering._id);
    const riya = await makeUser({ presets: ['student'], rollNo: `R${randomBytes(3).toString('hex')}` });
    const { order, enrolment } = await bought(riya, { offeringId: offering._id });
    const drop = (id: unknown) => setEnrollmentStatus({ offeringId: oid, enrollmentId: String(id), status: 'dropped' });
    const byFile = (rollNo: string) =>
      changeEnrollments(
        form({
          offeringId: oid,
          file: new File([`rollno,action\n${rollNo},drop\n`], 'students.csv', { type: 'text/csv' }),
        }),
      );
    const refused = { code: 'CONFLICT', message: REFUND_FIRST(riya.name) };

    await signInAs(owner);
    expect(await removeMember(form({ memberId: String(riya._id) }))).toMatchObject(refused);
    expect(await Membership.exists({ userId: riya._id })).not.toBeNull();
    await signInAs(teacher);
    expect(await drop(enrolment._id)).toMatchObject(refused);
    expect(await byFile(riya.rollNo ?? '')).toMatchObject(refused);
    expect((await Enrollment.findById(enrolment._id).lean())?.status).toBe('active');

    // What does not stand in the way: a free order, one given back, one whose time is over, and another course's.
    const free = await makeUser({ presets: ['student'] });
    const given = await bought(free, { offeringId: offering._id, amount: 0 });
    expect(await drop(given.enrolment._id)).toMatchObject({ ok: true });
    const over = await makeUser({ presets: ['student'] });
    const ended = await bought(over, {
      offeringId: offering._id,
      access: { kind: 'days', days: 1 },
      paidAt: new Date(Date.now() - 5 * DAY),
    });
    expect(await drop(ended.enrolment._id)).toMatchObject({ ok: true });
    const elsewhere = await makeUser({ presets: ['student'] });
    await bought(elsewhere);
    const added = await enroll(offering._id, elsewhere._id);
    expect(await drop(added._id)).toMatchObject({ ok: true });
    // Out of the workspace, though, their purchase of another course still stands.
    await signInAs(owner);
    expect(await removeMember(form({ memberId: String(elsewhere._id) }))).toMatchObject({
      code: 'CONFLICT',
      message: REFUND_FIRST(elsewhere.name),
    });

    // Pausing a student who paid stays possible, and their panel says what to do.
    await Membership.updateOne({ userId: riya._id }, { $set: { status: 'suspended' } });
    expect((await getMember(String(riya._id)))?.paidFor).toBe('Physics Basics');
    expect((await getMember(String(free._id)))?.paidFor).toBeNull();
    // Once the money is given back, they can go.
    await Order.updateOne({ _id: order._id }, { $set: { status: 'refunded' } });
    expect(await standingPurchase([riya._id])).toBeNull();
    expect((await getMember(String(riya._id)))?.paidFor).toBeNull();
    expect(await removeMember(form({ memberId: String(riya._id) }))).toMatchObject({ ok: true });
  });
});

describe('suspending a workspace says what happens to its students (§8.7)', () => {
  it('lets them keep what they have: they still sign in and learn, nobody new joins, nothing is sold, staff cannot work', async () => {
    const place = await school('Kept School');
    const riya = await studentOf(place);
    await bought(riya, { workspaceId: place.id });
    const suspend = (students?: string) =>
      platformSuspend(
        form({ workspaceId: place.id, reason: 'Its owner asked to pause.', ...(students && { students }) }),
      );
    await signInAs(place.owner);
    expect(await suspend('keep')).toMatchObject({ ok: false });
    await signInAs(superadmin);
    expect(await suspend()).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { students: ['Choose what happens to its students.'] },
    });
    expect(await suspend('keep')).toEqual({ ok: true, data: undefined });
    expect(await Workspace.findById(place.id).lean()).toMatchObject({ status: 'suspended', studentsKeep: true });
    const audit = await AuditLog.findOne({ workspaceId: place.id, action: 'workspace.suspend' }).lean();
    expect(audit).toMatchObject({ reason: 'Its owner asked to pause.', after: { students: 'keep' } });
    // No refund is asked for.
    expect(await computeQueue().getJobs(['waiting', 'delayed', 'prioritized'])).toHaveLength(0);

    // The address stays open to its students alone; nothing sells there.
    expect(await schoolOf(place.slug)).toMatchObject({ name: 'Kept School', studentsOnly: true });
    expect(await activeWorkspaceAt(place.slug)).toBeNull();
    expect(await addressClosed(place.slug)).toBe(false);
    const session = (user: { _id: Types.ObjectId; sessionVersion: number }, where: Parameters<typeof loadViewer>[2]) =>
      loadViewer(String(user._id), user.sessionVersion, where);
    const student = await User.findById(riya._id).lean();
    const owner = await User.findById(place.owner._id).lean();
    if (!student || !owner) throw new Error('no accounts');
    expect((await session(student, { slug: place.slug }))?.workspace?.id).toBe(place.id);
    // The student app's token keeps the workspace too; whoever works there on the main site does not.
    expect((await session(student, { ws: place.id, learner: true }))?.workspace?.id).toBe(place.id);
    expect((await session(owner, { ws: place.id }))?.workspace ?? null).toBeNull();
    // Nobody new comes in, with the right code or without.
    const email = `new${randomBytes(4).toString('hex')}@example.test`;
    switchBrowser(new Map(), '198.51.100.77', addressHost(place.slug));
    const step = await sendLearnerCode(form({ email })).catch((error: unknown) => error);
    const otpId = /;\/login\?otp=([a-f\d]{24})/.exec(String((step as { digest?: string }).digest))?.[1] ?? '';
    const mail = (await mailQueue().getJobs(['waiting', 'prioritized'])).find(
      (job) => job.name === 'send' && 'to' in job.data && job.data.to === email,
    );
    const code = /^(\d{6}) /.exec(mail && 'subject' in mail.data ? mail.data.subject : '')?.[1] ?? '';
    expect(await confirmLearnerCode(form({ otpId, code, name: 'New Person' }))).toMatchObject({
      code: 'FORBIDDEN',
      message: 'Kept School is not taking new students now.',
    });
    expect(await User.exists({ email })).toBeNull();

    // Restored, it is as it was, and the choice is forgotten.
    await signInAs(superadmin);
    expect(await platformRestore(form({ workspaceId: place.id }))).toMatchObject({ ok: true });
    expect(await Workspace.findById(place.id).lean()).toMatchObject({ status: 'active', studentsKeep: false });
    expect((await schoolOf(place.slug))?.studentsOnly).toBeUndefined();
  });

  it('refunds them: the address closes and every running order of six months is given back once, fifty at a time', async () => {
    const place = await school('Closed School');
    const learner = () => studentOf(place);
    const running: Awaited<ReturnType<typeof bought>>['order'][] = [];
    for (let i = 0; i < 51; i++) running.push((await bought(await learner(), { workspaceId: place.id })).order);
    // Not given back by the job: a free one, one already returned, one whose time is over, and one the gateway no
    // longer returns, which is left for a person.
    const free = await bought(await learner(), { workspaceId: place.id, amount: 0 });
    const done = await bought(await learner(), { workspaceId: place.id, status: 'refunded' });
    const ended = await bought(await learner(), {
      workspaceId: place.id,
      access: { kind: 'days', days: 1 },
      paidAt: new Date(Date.now() - 5 * DAY),
    });
    const old = await bought(await learner(), { workspaceId: place.id, paidAt: new Date(Date.now() - 200 * DAY) });
    await signInAs(superadmin);
    // The window says both numbers first: 51 orders of ₹499, and one older.
    expect((await getWorkspace(place.id))?.paid).toEqual({ orders: 51, amount: 51 * 49_900, older: 1 });

    const report = await Complaint.create({
      number: `RPT-${codeFromBytes(randomBytes(10))}`,
      kind: 'unlawful',
      email: 'someone@example.org',
      text: 'It sells what it may not.',
      page: '/',
      receivedAt: new Date(),
      resolveBy: new Date(Date.now() + 36 * 3_600_000),
      workspaceId: place.id,
    });
    const reason = 'It sold what it may not.';
    expect(
      await platformSuspend(
        form({ workspaceId: place.id, reason, students: 'refund', complaintId: String(report._id) }),
      ),
    ).toEqual({ ok: true, data: undefined });
    expect(await Workspace.findById(place.id).lean()).toMatchObject({ status: 'suspended', studentsKeep: false });
    expect(await addressClosed(place.slug)).toBe(true);
    expect(await schoolOf(place.slug)).toBeNull();
    // Closed from a report, it settles the report.
    expect(await getComplaint(report.number)).toMatchObject({
      status: 'resolved',
      done: { outcome: 'hidden', reason },
    });
    const queued = (await computeQueue().getJobs(['waiting', 'delayed', 'prioritized'])).filter(
      (job) => job.name === 'refundWorkspace',
    );
    expect(queued).toHaveLength(1);
    expect(queued[0]?.data).toMatchObject({ workspaceId: place.id, actorId: String(superadmin._id), reason });

    // How each stands, in the order asked.
    const statusOf = async (ids: Types.ObjectId[]) => {
      const found = await withWorkspace(place.id, () => Order.find({ _id: { $in: ids } }, { status: 1 }).lean());
      return ids.map((id) => found.find((order) => order._id.equals(id))?.status);
    };
    const job = { actorId: String(superadmin._id), reason };
    const run = (n: number) => withWorkspace(place.id, () => refundWorkspace(job, new Date(), n));
    const nextRuns = async () =>
      (await computeQueue().getJobs(['waiting', 'delayed', 'prioritized'])).filter(
        (queuedJob) => queuedJob.name === 'refundWorkspace' && queuedJob.id?.includes(`-${place.id}-1-`),
      ).length;
    // The first run gives back fifty and asks for the next; the second gives back the last and asks for no more.
    await run(0);
    expect((await statusOf(running.map((order) => order._id))).filter((status) => status === 'refunding')).toHaveLength(
      50,
    );
    expect(await nextRuns()).toBe(1);
    await run(1);
    expect(await statusOf(running.map((order) => order._id))).toEqual(Array<string>(51).fill('refunding'));
    // Run again, it does nothing twice.
    await run(2);
    await run(0);
    const lines = await withWorkspace(place.id, () => Earning.countDocuments({ kind: 'refund' }));
    expect(lines).toBe(51);
    expect(await statusOf([free.order._id, done.order._id, ended.order._id, old.order._id])).toEqual([
      'fulfilled',
      'refunded',
      'fulfilled',
      'fulfilled',
    ]);
    const first = await withWorkspace(place.id, () => Order.findById(running[0]?._id).lean());
    expect(first?.refund).toMatchObject({ by: 'superadmin', reason });
    expect(
      await withWorkspace(place.id, () =>
        Enrollment.countDocuments({ orderId: { $in: running.map((o) => o._id) }, status: 'active' }),
      ),
    ).toBe(0);
  });
});

describe('the workspace gives a sale back itself (J7 step 2)', () => {
  it('refunds from the sale’s panel with a reason, while the sale is in no payout, and only its own sales', async () => {
    const owner = await makeUser({ presets: ['owner'] });
    const teacher = await makeUser({ presets: ['teacher'] });
    const riya = await makeUser({ presets: ['student'] });
    const { order, enrolment } = await bought(riya);
    const refund = (ref: string, reason = 'She joined the wrong batch.') => refundSale(form({ ref, reason }));
    await signInAs(teacher);
    expect(await refund(order.ref)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    await signInAs(owner);
    expect(await refund(order.ref, ' ')).toMatchObject({ code: 'VALIDATION' });
    // A sale of another workspace is not found here.
    const far = await school('Far School');
    const theirs = await bought(await studentOf(far), { workspaceId: far.id });
    expect(await refund(theirs.order.ref)).toMatchObject({ code: 'NOT_FOUND', message: 'There is no such sale here.' });
    // One already in a payout is ours to give back.
    const paidOut = await bought(await makeUser({ presets: ['student'] }));
    await Earning.updateOne({ orderId: paidOut.order._id, kind: 'sale' }, { $set: { payoutId: newId() } });
    expect(await refund(paidOut.order.ref)).toMatchObject({
      code: 'CONFLICT',
      message: 'This sale has already been paid out to you. Write to us to refund it.',
    });

    expect(await refund(order.ref)).toEqual({
      ok: true,
      data: { message: 'Refund started. The money goes back to how they paid, in 5 to 7 working days.' },
    });
    expect(await Order.findById(order._id).lean()).toMatchObject({
      status: 'refunding',
      refund: { by: 'workspace', reason: 'She joined the wrong batch.' },
    });
    expect((await Enrollment.findById(enrolment._id).lean())?.status).toBe('dropped');
    expect(
      await AuditLog.findOne({
        workspaceId: TEST_WORKSPACE_ID,
        action: 'order.refunded_by_workspace',
        entityId: order._id,
      }).lean(),
    ).toMatchObject({ actorId: owner._id, reason: 'She joined the wrong batch.' });
    expect(await refund(order.ref)).toMatchObject({ code: 'CONFLICT' });
  });
});
