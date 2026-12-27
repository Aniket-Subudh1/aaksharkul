import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { changePayoutAccount } from '@/app/(app)/earnings/payouts/actions';
import { markPayoutFailed, markPayoutPaid, preparePayouts } from '@/app/(platform)/platform/payouts/actions';
import { GET as download } from '@/app/api/files/[...key]/route';
import { hashPassword } from '@/lib/auth/password';
import { setWorkspace, signIn } from '@/lib/auth/session';
import {
  getEarningsCharts,
  getEarningsSummary,
  getPayoutAccount,
  getSale,
  listPayouts,
  listSales,
  PAYOUTS_PAGE,
  SALES_PAGE,
} from '@/lib/data/earnings';
import { openPayoutAccount, preparePayoutBatch, savePayoutAccount } from '@/lib/data/payouts';
import { findAnyPayout, listBatch, listBatches, payoutReadiness } from '@/lib/data/platform-store';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { payoutReference } from '@/lib/domain/store';
import { istDayKey } from '@/lib/domain/time';
import { AuditLog } from '@/lib/models/audit-log';
import { Earning } from '@/lib/models/earning';
import { Invoice } from '@/lib/models/invoice';
import { Order } from '@/lib/models/order';
import { Payout } from '@/lib/models/payout';
import { PayoutAccount } from '@/lib/models/payout-account';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import { storePayouts } from '@/worker/jobs/store';
import { form, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';
import { switchBrowser } from '../next-request';

// M21 T12 (STO-10, STO-14; J7, J8): the bank account payouts go to, a run of payouts that takes each due line once,
// the bank's file, and what a workspace and the superadmin read of them.

// The worker's files land here instead of storage.
const { objects, deleted } = vi.hoisted(() => ({ objects: new Map<string, string>(), deleted: [] as string[] }));
vi.mock('@/lib/integrations/storage', () => ({
  putObject: async (key: string, body: string) => {
    objects.set(key, body);
  },
  deleteObjects: async (keys: string[]) => {
    deleted.push(...keys);
  },
  presignDownload: async (key: string, name: string) => `https://storage.test/get/${key}?name=${name}`,
}));

const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const MODULES = ['core', 'courses', 'assessments', 'tests', 'store'];
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PASSWORD = 'correct horse battery staple';
const ACCOUNT = { holder: 'Asha Verma', number: '004821000123', ifsc: 'HDFC0001234', pan: 'ABCDE1234F' };

let superadmin: Awaited<ReturnType<typeof makeUser>>;
let n = 0;

// A workspace that sells, with its owner, who has a password.
async function shop(name: string) {
  const owner = await makeUser({ presets: ['owner'] });
  await User.updateOne({ _id: owner._id }, { $set: { passwordHash: await hashPassword(PASSWORD) } });
  const made = await createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, name);
  await Workspace.updateOne({ _id: made.id }, { $set: { modules: MODULES } });
  return { ...made, owner };
}
type Shop = Awaited<ReturnType<typeof shop>>;

// On the main site, working in this workspace.
async function at(place: { id: string }, user: { _id: Types.ObjectId; sessionVersion: number }) {
  switchBrowser(new Map());
  await signIn({ id: String(user._id), sessionVersion: user.sessionVersion });
  await setWorkspace(place.id);
}

// A page's read, in the workspace its viewer works in. (The tests' own default workspace would otherwise stand in.)
const reading = <T>(place: { id: string }, read: () => Promise<T>) => withWorkspace(place.id, read);

// A line of the ledger: a sale's share, due `dueAgo` back (below zero: not yet).
const earned = (place: { id: string }, share: number, dueAgo = HOUR, kind: 'sale' | 'refund' | 'adjustment' = 'sale') =>
  withWorkspace(place.id, () =>
    Earning.create({
      kind,
      ...(kind !== 'adjustment' && { orderId: newId(), source: 'link' }),
      amount: 0,
      gst: 0,
      taxable: 0,
      fee: 0,
      share,
      payableAt: new Date(Date.now() - dueAgo),
      ...(kind === 'adjustment' && { note: 'By hand.' }),
      at: new Date(),
    }),
  );
// Its bank account, changed `ago` back: the hold of 72 hours counts from then.
const banked = (place: Shop, ago = 30 * DAY, over: Partial<typeof ACCOUNT> = {}) =>
  withWorkspace(place.id, () =>
    savePayoutAccount({ ...ACCOUNT, ...over }, String(place.owner._id), new Date(Date.now() - ago)),
  );
const linesOf = (place: { id: string }) => withWorkspace(place.id, () => Earning.find({}).sort({ _id: 1 }).lean());
const payoutsOf = (place: { id: string }) => withWorkspace(place.id, () => Payout.find({}).sort({ _id: 1 }).lean());
const auditsOf = async (place: { id: string }) =>
  (await AuditLog.find({ workspaceId: place.id }).sort({ at: 1, _id: 1 }).lean()).filter((entry) =>
    /^payout/.test(entry.action),
  );
const taxOnPayouts = (value: { confirmed: boolean; ratePct: number | null }) =>
  PlatformSetting.updateOne(
    { _id: 'payoutTax' },
    { $set: { value, updatedBy: newId(), updatedAt: new Date() } },
    { upsert: true },
  );
const run = (batch: string, now = new Date()) => storePayouts({ batch, actorId: String(superadmin._id) }, now);
const bankForm = (over: Record<string, string> = {}) =>
  form({ ...ACCOUNT, numberAgain: ACCOUNT.number, password: PASSWORD, ...over });

beforeAll(async () => {
  await db();
  await Promise.all([Earning, Payout, PayoutAccount, AuditLog, Order].map((model) => model.createIndexes()));
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
  superadmin = await makeUser({ presets: ['owner'] });
  await User.updateOne({ _id: superadmin._id }, { $set: { platformRoles: ['superadmin'] } });
});

afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

beforeEach(async () => {
  objects.clear();
  deleted.length = 0;
  // Each test's run finds only its own workspaces due.
  await Promise.all([Earning, Payout, PayoutAccount].map((model) => model.collection.deleteMany({})));
  await taxOnPayouts({ confirmed: true, ratePct: 1 });
});

describe('the bank account payouts go to (J7 step 5)', () => {
  it('is kept sealed: the number and the PAN are nowhere in clear, and screens get the last four', async () => {
    const place = await shop('Sealed');
    await at(place, place.owner);
    const before = Date.now();
    const saved = await changePayoutAccount(bankForm());
    expect(saved).toMatchObject({ ok: true });
    const raw = await PayoutAccount.collection.findOne({ workspaceId: new Types.ObjectId(place.id) });
    expect(raw).toMatchObject({ holder: 'Asha Verma', ifsc: 'HDFC0001234', last4: '0123', panLast4: '234F' });
    const stored = JSON.stringify(raw);
    expect(stored).not.toContain(ACCOUNT.number);
    expect(stored).not.toContain(ACCOUNT.pan);
    // Only the payouts job opens it.
    expect(await openPayoutAccount(String(raw?.sealed))).toEqual({ number: ACCOUNT.number, pan: ACCOUNT.pan });
    // Payouts to it wait 72 hours.
    const hold = (raw?.holdUntil as Date).getTime();
    expect(hold).toBeGreaterThanOrEqual(before + 72 * HOUR);
    expect(hold).toBeLessThanOrEqual(Date.now() + 72 * HOUR);

    const shown = await reading(place, getPayoutAccount);
    expect(shown).toMatchObject({ holder: 'Asha Verma', last4: '0123', ifsc: 'HDFC0001234', panLast4: '234F' });
    expect(JSON.stringify(shown)).not.toMatch(/sealed|004821000123|ABCDE1234F/);

    const [entry] = await auditsOf(place);
    expect(entry).toMatchObject({
      action: 'payout_account.changed',
      before: null,
      after: { last4: '0123', panLast4: '234F' },
    });
    expect(JSON.stringify(entry)).not.toMatch(/004821000123|ABCDE1234F/);
  });

  it('tells the owner and whoever changed it, with the last four digits and when payouts to it start', async () => {
    const place = await shop('Told');
    await at(place, place.owner);
    await changePayoutAccount(bankForm());
    const mails = (await mailQueue().getJobs(['waiting', 'prioritized'])).filter((mail) =>
      mail.id?.startsWith(`mail-bank-${place.id}-`),
    );
    // The owner changed it: one person, one e-mail.
    expect(mails).toHaveLength(1);
    expect(mails[0]?.data).toMatchObject({
      to: place.owner.email,
      subject: "The bank account for Told's payouts was changed",
    });
    const text = mails[0] && 'text' in mails[0].data ? mails[0].data.text : '';
    expect(text).toContain('It now ends 0123 (IFSC HDFC0001234).');
    expect(text).not.toContain(ACCOUNT.number);
  });

  it('changes again with what it was and what it is, and holds payouts anew', async () => {
    const place = await shop('Changed twice');
    await banked(place, 30 * DAY);
    await at(place, place.owner);
    expect(
      await changePayoutAccount(
        bankForm({ number: '918020012345678', numberAgain: '918020012345678', ifsc: 'SBIN0000041' }),
      ),
    ).toMatchObject({ ok: true });
    const entries = await auditsOf(place);
    expect(entries.at(-1)).toMatchObject({
      before: { last4: '0123', ifsc: 'HDFC0001234' },
      after: { last4: '5678', ifsc: 'SBIN0000041' },
    });
    expect((await reading(place, getPayoutAccount))?.holdUntil.getTime()).toBeGreaterThan(Date.now() + 71 * HOUR);
    expect(await withWorkspace(place.id, () => PayoutAccount.countDocuments({}))).toBe(1);
  });

  it('asks for the right password, matching numbers, a real IFSC and a real PAN, and saves nothing otherwise', async () => {
    const place = await shop('Refused');
    await at(place, place.owner);
    expect(await changePayoutAccount(bankForm({ password: 'not the password' }))).toMatchObject({
      code: 'UNAUTHENTICATED',
      message: 'Your password is not right.',
      fieldErrors: { password: ['Your password is not right.'] },
    });
    for (const [field, bad] of [
      ['numberAgain', { numberAgain: '004821000124' }],
      ['number', { number: '12345', numberAgain: '12345' }],
      ['ifsc', { ifsc: 'HDFC1001234' }],
      ['pan', { pan: 'ABCDE12345' }],
      ['holder', { holder: 'A' }],
    ] as const) {
      const answer = await changePayoutAccount(bankForm(bad));
      expect(answer, field).toMatchObject({ code: 'VALIDATION' });
      expect(answer.ok === false && answer.fieldErrors?.[field], field).toBeTruthy();
    }
    expect(await reading(place, getPayoutAccount)).toBeNull();
  });

  it('is for whoever holds the permission, in a workspace that sells, three times a day at most', async () => {
    const place = await shop('Guarded');
    // An admin sees the account and cannot change it.
    const admin = await makeUser({ presets: ['admin'] });
    await withWorkspace(place.id, async () => {
      const { Role } = await import('@/lib/models/role');
      const { Membership } = await import('@/lib/models/membership');
      const role = await Role.findOne({ preset: 'admin' }, { _id: 1 }).lean();
      await Membership.create({
        userId: admin._id,
        name: admin.name,
        email: admin.email,
        roleIds: role ? [role._id] : [],
        addedBy: place.owner._id,
      });
    });
    await at(place, admin);
    expect(await changePayoutAccount(bankForm())).toMatchObject({ code: 'FORBIDDEN' });
    expect(await reading(place, getPayoutAccount)).toBeNull();

    await at(place, place.owner);
    for (let i = 0; i < 3; i++) expect(await changePayoutAccount(bankForm())).toMatchObject({ ok: true });
    expect(await changePayoutAccount(bankForm())).toMatchObject({ code: 'RATE_LIMITED' });

    await Workspace.updateOne({ _id: place.id }, { $set: { modules: MODULES.filter((m) => m !== 'store') } });
    await at(place, place.owner);
    expect(await changePayoutAccount(bankForm())).toMatchObject({ code: 'NOT_FOUND' });
    await expect(reading(place, getPayoutAccount)).rejects.toMatchObject(NOT_FOUND);
  });
});

describe('a run of payouts (J8)', () => {
  it('pays what is due and no more: the lines taken once, the tax held back, the rest to send', async () => {
    const place = await shop('Due');
    await banked(place);
    await earned(place, 80_348);
    await earned(place, 40_174);
    // Still inside its learner's refund window: not this run's.
    await earned(place, 33_830, -2 * DAY);
    const batch = istDayKey(new Date());
    await run(batch);
    const [payout, ...more] = await payoutsOf(place);
    expect(more).toEqual([]);
    // Rs 1,205.22 due; at 1 % held back (the arithmetic of M21 §10.7): 1,205 paise, half up, leaves Rs 1,193.17.
    expect(payout).toMatchObject({
      batch,
      gross: 120_522,
      tdsBps: 100,
      tds: 1_205,
      net: 119_317,
      status: 'prepared',
      account: { holder: 'Asha Verma', last4: '0123', ifsc: 'HDFC0001234' },
    });
    const lines = await linesOf(place);
    expect(lines.map((line) => (line.payoutId ? String(line.payoutId) : null))).toEqual([
      String(payout?._id),
      String(payout?._id),
      null,
    ]);
    expect(await auditsOf(place)).toMatchObject([
      { action: 'payout_account.changed' },
      { action: 'payout.prepared', support: true, after: { gross: 120_522, tds: 1_205, net: 119_317, last4: '0123' } },
    ]);
  });

  it('writes one file for the bank: the account in full, the amount to the paisa, its reference, the owner’s e-mail', async () => {
    const [first, second] = [await shop('First in file'), await shop('Second in file')];
    await banked(first);
    await banked(second, 30 * DAY, {
      holder: 'Meera Biology Academy, Cuttack',
      number: '918020012345678',
      ifsc: 'SBIN0000041',
    });
    await earned(first, 120_522);
    await earned(second, 2_190_475);
    const batch = '2026-12-28';
    await run(batch);
    const [a] = await payoutsOf(first);
    const [b] = await payoutsOf(second);
    expect(a?.fileKey).toBe(b?.fileKey);
    expect(a?.fileKey).toMatch(/^0{24}\/payout-file\/[0-9a-f]{24}\/[0-9a-f]{24}\/[0-9a-f-]{36}\.csv$/);
    const file = objects.get(a?.fileKey ?? '') ?? '';
    const rows = file.split('\r\n');
    expect(rows[0]).toBe('Beneficiary name,Account number,IFSC,Amount,Reference,E-mail');
    expect(rows.slice(1).sort()).toEqual(
      [
        `Asha Verma,004821000123,HDFC0001234,1193.17,${payoutReference(batch, String(a?._id))},${first.owner.email}`,
        `"Meera Biology Academy, Cuttack",918020012345678,SBIN0000041,21685.70,${payoutReference(batch, String(b?._id))},${second.owner.email}`,
      ].sort(),
    );
  });

  it('pays nobody whose account is new, who has given none, or who is owed nothing', async () => {
    const [held, none, owing, even] = [
      await shop('Held'),
      await shop('No account'),
      await shop('Owing'),
      await shop('Even'),
    ];
    await banked(held, 71 * HOUR);
    await earned(held, 50_000);
    await earned(none, 50_000);
    await banked(owing);
    await earned(owing, 40_174);
    await earned(owing, -80_348, HOUR, 'refund');
    await banked(even);
    await earned(even, 40_174);
    await earned(even, -40_174, HOUR, 'refund');
    await run(istDayKey(new Date()));
    for (const place of [held, none, owing, even]) {
      expect(await payoutsOf(place), place.slug).toEqual([]);
      expect((await linesOf(place)).every((line) => line.payoutId === null)).toBe(true);
    }
    expect(objects.size).toBe(0);
    // An hour on the hold is over: the same day's second pass pays it.
    await run(istDayKey(new Date()), new Date(Date.now() + HOUR + 1_000));
    expect(await payoutsOf(held)).toMatchObject([{ gross: 50_000, status: 'prepared' }]);
  });

  it('takes nothing twice: a second pass, a line written meanwhile, and the next day', async () => {
    const place = await shop('Once');
    await banked(place);
    await earned(place, 50_000);
    const today = '2026-12-28';
    await run(today);
    await earned(place, 7_000);
    await run(today);
    await run(today);
    expect(await payoutsOf(place)).toMatchObject([{ batch: today, gross: 50_000 }]);
    expect((await linesOf(place)).map((line) => line.payoutId !== null)).toEqual([true, false]);
    // The line written after the run waits for the next one.
    await run('2027-01-04');
    expect(await payoutsOf(place)).toMatchObject([
      { batch: today, gross: 50_000 },
      { batch: '2027-01-04', gross: 7_000 },
    ]);
    expect((await linesOf(place)).every((line) => line.payoutId !== null)).toBe(true);
    expect(
      await preparePayoutBatch('2027-01-04', 100, String(superadmin._id), new Date()).catch((e: unknown) => e),
    ).toBeTruthy();
  });

  it('adds what was added by hand, and takes off a refund made after an earlier payout', async () => {
    const place = await shop('Netted');
    await banked(place);
    await earned(place, 100_000);
    await earned(place, 25_000, HOUR, 'adjustment');
    await earned(place, -40_174, HOUR, 'refund');
    await run('2026-12-28');
    expect(await payoutsOf(place)).toMatchObject([{ gross: 84_826, tds: 848, net: 83_978 }]);
  });

  it('prepares nothing until an accountant has confirmed the tax on payouts', async () => {
    const place = await shop('Unconfirmed');
    await banked(place);
    await earned(place, 50_000);
    await signInAs(superadmin);
    for (const setting of [
      { confirmed: false, ratePct: 1 },
      { confirmed: true, ratePct: null },
    ]) {
      await taxOnPayouts(setting);
      expect(await preparePayouts(form({}))).toEqual({
        ok: false,
        code: 'CONFLICT',
        message: 'Confirm the tax on payouts in Selling settings first.',
      });
      await run('2026-12-28');
      expect(await payoutsOf(place)).toEqual([]);
    }
    // A rate of nothing, confirmed, is a rate.
    await taxOnPayouts({ confirmed: true, ratePct: 0 });
    await run('2026-12-28');
    expect(await payoutsOf(place)).toMatchObject([{ gross: 50_000, tds: 0, net: 50_000 }]);
  });

  it('is started by the superadmin for today, one at a time', async () => {
    await signInAs(superadmin);
    const batch = istDayKey(new Date());
    expect(await preparePayouts(form({}))).toEqual({ ok: true, data: { batch } });
    expect((await computeQueue().getJob(`payouts-${batch}`))?.data).toMatchObject({
      batch,
      actorId: String(superadmin._id),
    });
    expect(await preparePayouts(form({}))).toEqual({
      ok: false,
      code: 'CONFLICT',
      message: 'Payouts are already being prepared. Wait for them to finish.',
    });
    for (const other of [await makeUser({ presets: ['owner'] }), await makeUser()]) {
      await signInAs(other);
      expect(await preparePayouts(form({}))).toMatchObject({ code: 'FORBIDDEN' });
      expect(await markPayoutPaid(form({ payoutId: String(newId()), bankRef: 'X', paidOn: batch }))).toMatchObject({
        code: 'FORBIDDEN',
      });
      expect(await markPayoutFailed(form({ payoutId: String(newId()), failure: 'X' }))).toMatchObject({
        code: 'FORBIDDEN',
      });
    }
  });
});

describe('after the bank (J8 steps 3 and 4)', () => {
  async function prepared(name: string) {
    const place = await shop(name);
    await banked(place);
    await earned(place, 80_348);
    await earned(place, 40_174);
    await run('2026-12-28');
    const [payout] = await payoutsOf(place);
    if (!payout) throw new Error('no payout was prepared');
    return { place, id: String(payout._id) };
  }

  it('marks a payout paid with the bank’s reference and the day, once, and tells the owner', async () => {
    const { place, id } = await prepared('Paid');
    await signInAs(superadmin);
    const today = istDayKey(new Date());
    expect(await markPayoutPaid(form({ payoutId: id, bankRef: ' SBIN526361298877 ', paidOn: today }))).toEqual({
      ok: true,
      data: undefined,
    });
    const [payout] = await payoutsOf(place);
    expect(payout).toMatchObject({ status: 'paid', bankRef: 'SBIN526361298877' });
    expect(istDayKey(payout?.paidOn ?? new Date(0))).toBe(today);
    expect((await auditsOf(place)).at(-1)).toMatchObject({
      action: 'payout.paid',
      support: true,
      after: { net: 119_317, bankRef: 'SBIN526361298877' },
    });
    const mail = await mailQueue().getJob(`mail-payout-${id}`);
    expect(mail?.data).toMatchObject({ to: place.owner.email, subject: 'Your payout of ₹1,193.17 was sent' });
    expect(mail && 'text' in mail.data ? mail.data.text : '').toContain('Bank reference: SBIN526361298877');
    // Its lines stay taken.
    expect((await linesOf(place)).every((line) => String(line.payoutId) === id)).toBe(true);
    expect(await markPayoutPaid(form({ payoutId: id, bankRef: 'AGAIN', paidOn: today }))).toMatchObject({
      code: 'CONFLICT',
      message: 'This payout is not waiting to be paid.',
    });
    expect(await markPayoutFailed(form({ payoutId: id, failure: 'Too late.' }))).toMatchObject({ code: 'CONFLICT' });
    expect((await payoutsOf(place))[0]).toMatchObject({ status: 'paid', bankRef: 'SBIN526361298877' });
  });

  it('refuses a day yet to come, a reference left out and a payout that is none', async () => {
    const { place, id } = await prepared('Not yet');
    await signInAs(superadmin);
    const tomorrow = istDayKey(new Date(Date.now() + DAY));
    expect(await markPayoutPaid(form({ payoutId: id, bankRef: 'REF', paidOn: tomorrow }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { paidOn: ['Choose today or an earlier day.'] },
    });
    expect(await markPayoutPaid(form({ payoutId: id, bankRef: ' ', paidOn: istDayKey(new Date()) }))).toMatchObject({
      code: 'VALIDATION',
    });
    await expect(
      markPayoutPaid(form({ payoutId: String(newId()), bankRef: 'REF', paidOn: istDayKey(new Date()) })),
    ).rejects.toMatchObject(NOT_FOUND);
    expect((await payoutsOf(place))[0]).toMatchObject({ status: 'prepared' });
  });

  it('lets a failed payout’s earnings go, and the next run takes them again', async () => {
    const { place, id } = await prepared('Failed');
    await signInAs(superadmin);
    expect(await markPayoutFailed(form({ payoutId: id, failure: 'The account is closed.' }))).toEqual({
      ok: true,
      data: undefined,
    });
    expect((await payoutsOf(place))[0]).toMatchObject({ status: 'failed', failure: 'The account is closed.' });
    expect((await linesOf(place)).every((line) => line.payoutId === null)).toBe(true);
    expect((await auditsOf(place)).at(-1)).toMatchObject({ action: 'payout.failed', reason: 'The account is closed.' });
    expect(await markPayoutFailed(form({ payoutId: id, failure: 'Again.' }))).toMatchObject({ code: 'CONFLICT' });
    await run('2027-01-04');
    expect(await payoutsOf(place)).toMatchObject([
      { batch: '2026-12-28', status: 'failed' },
      { batch: '2027-01-04', status: 'prepared', gross: 120_522 },
    ]);
  });

  it('writes the file again on a second pass, without the payouts already paid, and deletes the first', async () => {
    const { place, id } = await prepared('First pass');
    const firstKey = (await payoutsOf(place))[0]?.fileKey ?? '';
    const late = await shop('Second pass');
    await banked(late);
    await earned(late, 30_000);
    const other = await shop('Paid between');
    await banked(other);
    await earned(other, 10_000);
    await run('2026-12-28');
    const paidId = String((await payoutsOf(other))[0]?._id);
    await signInAs(superadmin);
    await markPayoutPaid(form({ payoutId: paidId, bankRef: 'UTR1', paidOn: istDayKey(new Date()) }));
    await run('2026-12-28');
    const key = (await payoutsOf(place))[0]?.fileKey ?? '';
    expect(key).not.toBe(firstKey);
    expect((await payoutsOf(late))[0]?.fileKey).toBe(key);
    expect(deleted).toContain(firstKey);
    const file = objects.get(key) ?? '';
    expect(file).toContain(payoutReference('2026-12-28', id));
    expect(file).not.toContain(payoutReference('2026-12-28', paidId));
    expect(file.split('\r\n')).toHaveLength(3);
  });
});

describe('what a workspace reads of its earnings (J7)', () => {
  it('sums what is due, what is still in the refund window, and what was paid since 1 April', async () => {
    const place = await shop('Figures');
    await banked(place);
    await earned(place, 80_348);
    await earned(place, 40_174);
    await earned(place, 50_000, -DAY);
    await earned(place, 30_348, -3 * DAY);
    // Already in a payout: neither due nor waiting.
    const taken = await earned(place, 99_000);
    await withWorkspace(place.id, () => Earning.updateOne({ _id: taken._id }, { $set: { payoutId: newId() } }));
    await withWorkspace(place.id, () =>
      Payout.create([
        { ...paidPayout('2026-12-21', 1_241_000), paidOn: new Date('2026-12-21T06:00:00Z') },
        // Paid in the financial year before: not this year's.
        { ...paidPayout('2026-03-23', 900_000), paidOn: new Date('2026-03-23T06:00:00Z') },
        // Prepared and not paid: not yet theirs.
        { ...paidPayout('2026-12-14', 500_000), status: 'prepared' },
      ]),
    );
    await at(place, place.owner);
    const summary = await reading(place, getEarningsSummary);
    expect(summary).toMatchObject({ due: 120_522, inWindow: 80_348, paidThisYear: 1_241_000, refundDays: 7 });
    // The one payout of this financial year was paid on 21 Dec 2026: this month's while it is December, not after.
    const on = (day: string) => reading(place, () => getEarningsSummary(new Date(day)));
    expect(await on('2026-12-27T04:30:00Z')).toMatchObject({ paidThisYear: 1_241_000, paidThisMonth: 1_241_000 });
    expect(await on('2027-01-05T04:30:00Z')).toMatchObject({ paidThisYear: 1_241_000, paidThisMonth: 0 });
    // The first minute of January in India is 18:30 on 31 December elsewhere.
    expect((await on('2026-12-31T18:30:00Z')).paidThisMonth).toBe(0);
    expect((await on('2026-12-31T18:29:00Z')).paidThisMonth).toBe(1_241_000);
    expect(summary.nextPayout).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // A refund of a sale already paid out leaves what is due below zero.
    await earned(place, -200_000, HOUR, 'refund');
    expect((await reading(place, getEarningsSummary)).due).toBe(-79_478);
  });

  it('sums its share week by week and this month by where the sales came from', async () => {
    const place = await shop('Charts');
    // Sunday 27 Dec 2026, 10:00 in India: its week began on Monday 21 Dec, its month on 1 Dec.
    const now = new Date('2026-12-27T04:30:00Z');
    const line = (
      at: string,
      share: number,
      source: 'link' | 'coupon' | 'marketplace',
      kind: 'sale' | 'refund' = 'sale',
    ) =>
      withWorkspace(place.id, () =>
        Earning.create({
          kind,
          orderId: newId(),
          source,
          amount: 0,
          gst: 0,
          taxable: 0,
          fee: 0,
          share,
          payableAt: new Date(at),
          at: new Date(at),
        }),
      );
    await line('2026-12-21T18:30:00Z', 40_174, 'link'); // Tuesday 22 Dec, 00:00 in India
    await line('2026-12-24T06:00:00Z', 32_139, 'coupon');
    await line('2026-12-26T06:00:00Z', 33_830, 'marketplace');
    await line('2026-12-20T18:29:00Z', 33_830, 'marketplace'); // Sunday 20 Dec, 23:59 in India: the week before
    await line('2026-12-20T19:00:00Z', 1_000, 'link'); // Monday 21 Dec, 00:30 in India, still Sunday elsewhere
    await line('2026-12-16T06:00:00Z', -40_174, 'link', 'refund');
    await line('2026-11-30T18:29:00Z', 40_174, 'link'); // Monday 30 Nov, 23:59 in India: November
    await line('2026-10-04T18:29:00Z', 99_999, 'link'); // Sunday 4 Oct: a week too old
    await line('2026-12-27T05:00:00Z', 77_777, 'link'); // after `now`
    // A line added by hand names no source: in neither chart.
    await withWorkspace(place.id, () =>
      Earning.create({
        kind: 'adjustment',
        amount: 0,
        gst: 0,
        taxable: 0,
        fee: 0,
        share: 5_000,
        payableAt: now,
        at: new Date('2026-12-23T06:00:00Z'),
        note: 'By hand',
      }),
    );
    await at(place, place.owner);
    const charts = await reading(place, () => getEarningsCharts(now));
    expect(charts.weeks).toHaveLength(12);
    expect(charts.weeks.slice(-4)).toEqual([
      { week: '2026-11-30', own: 40_174, market: 0 },
      { week: '2026-12-07', own: 0, market: 0 },
      { week: '2026-12-14', own: -40_174, market: 33_830 },
      // 40,174 + 32,139 + 1,000 = 73,313.
      { week: '2026-12-21', own: 73_313, market: 33_830 },
    ]);
    expect(charts.weeks[0]).toEqual({ week: '2026-10-05', own: 0, market: 0 });
    // December: the link's two sales (40,174 + 1,000) and its refund of another (−40,174), the coupon's one, the
    // marketplace's two.
    expect(charts.month).toEqual([
      { source: 'link', sales: 2, share: 1_000 },
      { source: 'coupon', sales: 1, share: 32_139 },
      { source: 'marketplace', sales: 2, share: 67_660 },
    ]);
  });

  it('lists its sales newest first, ten a page, by status and by where they came from', async () => {
    const place = await shop('Sales');
    const made = [];
    for (let i = 0; i < 12; i++) {
      made.push(
        await sale(place, {
          status: i === 3 ? 'refunded' : i === 4 ? 'refunding' : 'fulfilled',
          source: i % 3 === 0 ? 'marketplace' : i % 3 === 1 ? 'coupon' : 'link',
        }),
      );
    }
    // Not sales: nothing was paid, or the payment never came.
    await sale(place, { amounts: { price: 0, amount: 0, taxable: 0, gst: 0, fee: 0, share: 0 } });
    await sale(place, { status: 'created' });
    await sale({ id: TEST_WORKSPACE_ID }, {});
    await at(place, place.owner);
    expect(SALES_PAGE).toBe(10);
    const sales = (ask: Parameters<typeof listSales>[0]) => reading(place, () => listSales(ask));
    const first = await sales({ page: 1 });
    expect(first.total).toBe(12);
    expect(first.rows.map((row) => row.ref)).toEqual(
      made
        .slice(2)
        .reverse()
        .map((order) => order.ref),
    );
    expect((await sales({ page: 2 })).rows.map((row) => row.ref)).toEqual([made[1]?.ref, made[0]?.ref]);
    expect(first.rows[0]).toMatchObject({
      learner: 'Riya Das',
      title: 'Physics Basics',
      share: 40_174,
      status: 'fulfilled',
    });
    expect(JSON.stringify(first)).not.toMatch(/example\.test|"OD"|91987/);
    expect((await sales({ page: 1, status: 'refunded' })).rows.map((row) => row.ref)).toEqual([made[3]?.ref]);
    expect((await sales({ page: 1, status: 'refunding' })).total).toBe(1);
    expect((await sales({ page: 1, source: 'marketplace' })).total).toBe(4);
    expect((await sales({ page: 1, source: 'coupon', status: 'fulfilled' })).total).toBe(3);
  });

  it('opens one sale with how its price was split, and nothing of the learner but a name', async () => {
    const place = await shop('One sale');
    const order = await sale(place, {
      source: 'coupon',
      amounts: { discount: 9_980, amount: 39_920, taxable: 33_831, gst: 6_089, fee: 1_692, share: 32_139 },
      coupon: true,
    });
    const payableAt = new Date(Date.now() + 5 * DAY);
    await withWorkspace(place.id, () =>
      Earning.create({
        kind: 'sale',
        orderId: order._id,
        amount: 39_920,
        gst: 6_089,
        taxable: 33_831,
        fee: 1_692,
        share: 32_139,
        source: 'coupon',
        payableAt,
        at: new Date(),
      }),
    );
    await Invoice.create({
      kind: 'invoice',
      number: `INV/26-27/9${String(Date.now()).slice(-5)}`,
      financialYear: '26-27',
      orderId: order._id,
      workspaceId: place.id,
      buyerId: newId(),
      issuedAt: new Date(),
      seller: { legalName: 'A Company', address: 'Bhubaneswar', state: 'OD', gstin: '21ABCDE1234F1Z5' },
      buyer: { name: 'Riya Das', email: 'riya@example.test', state: 'OD' },
      sac: '999293',
      description: 'Online course: Physics Basics, by One sale',
      placeOfSupply: 'OD',
      taxable: 33_831,
      cgst: 3_045,
      sgst: 3_044,
      igst: 0,
      total: 39_920,
      rateBps: 1_800,
    });
    await at(place, place.owner);
    const opened = await reading(place, () => getSale(order.ref));
    expect(opened).toMatchObject({
      ref: order.ref,
      learner: 'Riya Das',
      source: 'coupon',
      price: 49_900,
      discount: 9_980,
      coupon: 'LAUNCH20',
      amount: 39_920,
      gst: 6_089,
      fee: 1_692,
      feeBps: 500,
      share: 32_139,
      payableAt,
      paidOut: false,
      refund: null,
    });
    expect(opened.invoice).toMatch(/^INV\/26-27\//);
    expect(JSON.stringify(opened)).not.toMatch(/example\.test|"OD"|91987/);
    // Another workspace's sale, and a number that is none, are not found.
    const elsewhere = await sale({ id: TEST_WORKSPACE_ID }, {});
    await expect(reading(place, () => getSale(elsewhere.ref))).rejects.toMatchObject(NOT_FOUND);
    await expect(reading(place, () => getSale('AAAAA-AAAAA'))).rejects.toMatchObject(NOT_FOUND);
  });

  it('lists its payouts newest first, ten a page, with the account’s last four and never what is sealed', async () => {
    const place = await shop('Payout list');
    await withWorkspace(place.id, () =>
      Payout.create(Array.from({ length: 12 }, (_, i) => paidPayout(`2026-0${(i % 9) + 1}-${10 + i}`, 100_000 + i))),
    );
    await at(place, place.owner);
    expect(PAYOUTS_PAGE).toBe(10);
    const first = await reading(place, () => listPayouts(1));
    expect(first.total).toBe(12);
    expect(first.rows).toHaveLength(10);
    expect(first.rows[0]).toMatchObject({ gross: 100_011, status: 'paid', bankRef: 'UTR', last4: '0123' });
    expect((await reading(place, () => listPayouts(2))).rows.map((row) => row.gross)).toEqual([100_001, 100_000]);
    expect(JSON.stringify(first)).not.toMatch(/sealed|Fe26/);
  });

  it('is for whoever may see sales, in a workspace that sells', async () => {
    const place = await shop('Closed books');
    const teacher = await makeUser({ presets: ['teacher'] });
    await signInAs(teacher);
    for (const read of [
      () => getEarningsSummary(),
      () => listSales({ page: 1 }),
      () => listPayouts(1),
      () => getPayoutAccount(),
    ]) {
      await expect(read()).rejects.toThrow('NEXT_REDIRECT');
    }
    await Workspace.updateOne({ _id: place.id }, { $set: { modules: MODULES.filter((m) => m !== 'store') } });
    await at(place, place.owner);
    const reads: (() => Promise<unknown>)[] = [
      getEarningsSummary,
      () => listSales({ page: 1 }),
      () => getSale('AAAAA-AAAAA'),
    ];
    for (const read of reads) {
      await expect(reading(place, read)).rejects.toMatchObject(NOT_FOUND);
    }
  });
});

describe('what the superadmin reads of payouts (J8 step 1)', () => {
  it('counts who a run would pay and how much, who is held and who has given no account', async () => {
    const [a, b, held, none, even] = [
      await shop('Ready A'),
      await shop('Ready B'),
      await shop('Held one'),
      await shop('No bank'),
      await shop('Nothing due'),
    ];
    for (const place of [a, b, even]) await banked(place);
    await banked(held, HOUR);
    await earned(a, 120_522);
    await earned(b, 2_190_475);
    await earned(held, 5_000);
    await earned(none, 7_000);
    await earned(even, 100);
    await earned(even, -100, HOUR, 'refund');
    await signInAs(superadmin);
    expect(await payoutReadiness(new Date())).toEqual({ ready: 2, amount: 2_310_997, held: 1, noAccount: 1 });
  });

  it('lists the runs and one run’s payouts with whose each is; nobody else may', async () => {
    const [a, b] = [await shop('Batch A'), await shop('Batch B')];
    await banked(a);
    await banked(b);
    await earned(a, 50_000);
    await earned(b, 70_000);
    await run('2026-12-21');
    await earned(a, 9_000);
    await run('2026-12-28');
    await signInAs(superadmin);
    expect(await listBatches()).toEqual(['2026-12-28', '2026-12-21']);
    const batch = await listBatch('2026-12-21', 1);
    expect(batch.total).toBe(2);
    expect(batch.rows.map((row) => [row.workspace.name, row.gross, row.net, row.last4, row.status])).toEqual([
      ['Batch A', 50_000, 49_500, '0123', 'prepared'],
      ['Batch B', 70_000, 69_300, '0123', 'prepared'],
    ]);
    expect(JSON.stringify(batch)).not.toMatch(/sealed|004821000123/);
    expect((await listBatch('2026-12-28', 1)).rows).toMatchObject([{ gross: 9_000 }]);
    expect(await findAnyPayout(batch.rows[0]?.id ?? '')).toEqual({ id: batch.rows[0]?.id, workspaceId: a.id });
    await at(a, a.owner);
    await expect(listBatches()).rejects.toMatchObject(NOT_FOUND);
    await expect(listBatch('2026-12-21', 1)).rejects.toMatchObject(NOT_FOUND);
    await expect(payoutReadiness(new Date())).rejects.toMatchObject(NOT_FOUND);
    await expect(findAnyPayout(batch.rows[0]?.id ?? '')).rejects.toMatchObject(NOT_FOUND);
  });

  it('downloads the bank’s file, the superadmin alone, and only a file a payout names', async () => {
    const place = await shop('File owner');
    await banked(place);
    await earned(place, 50_000);
    await run('2026-12-28');
    const key = (await payoutsOf(place))[0]?.fileKey ?? '';
    const ask = (k: string) =>
      download(new Request('http://localhost:3000/'), { params: Promise.resolve({ key: k.split('/') }) });
    await signInAs(superadmin);
    const got = await ask(key);
    expect(got.status).toBe(302);
    expect(got.headers.get('location')).toBe(`https://storage.test/get/${key}?name=payouts.csv`);
    const parts = key.split('/');
    expect((await ask([...parts.slice(0, 4), `${crypto.randomUUID()}.csv`].join('/'))).status).toBe(404);
    // The workspace it pays may not have it: it lists every workspace's account.
    await at(place, place.owner);
    expect((await ask(key)).status).toBe(404);
    switchBrowser(new Map());
    expect((await ask(key)).status).toBe(404);
  });
});

// A payout as the run leaves it once the bank has sent it.
function paidPayout(batch: string, gross: number) {
  return {
    batch,
    gross,
    tdsBps: 0,
    tds: 0,
    net: gross,
    account: { holder: 'Asha Verma', last4: '0123', ifsc: 'HDFC0001234', sealed: 'Fe26.sealed' },
    status: 'paid' as const,
    bankRef: 'UTR',
    paidOn: new Date(),
  };
}

// An order of Rs 499, as a sale leaves it.
async function sale(
  place: { id: string },
  over: {
    status?: 'created' | 'fulfilled' | 'refunding' | 'refunded';
    source?: 'link' | 'coupon' | 'marketplace';
    amounts?: Record<string, number>;
    coupon?: boolean;
  },
) {
  const i = ++n;
  const order = await withWorkspace(place.id, () =>
    Order.create({
      ref: `P${String(i).padStart(4, '0')}-${String(Date.now()).slice(-5)}`,
      listingId: newId(),
      item: 'course',
      itemId: newId(),
      offeringId: newId(),
      access: { kind: 'always' },
      title: 'Physics Basics',
      buyerId: newId(),
      learnerId: newId(),
      buyer: { name: 'Riya Das', email: `riya${i}@example.test`, state: 'OD' },
      source: over.source ?? 'link',
      ...(over.coupon && { coupon: { id: newId(), code: 'LAUNCH20', percent: 20 } }),
      price: 49_900,
      discount: 0,
      amount: 49_900,
      gstBps: 1_800,
      feeBps: 500,
      taxable: 42_288,
      gst: 7_612,
      fee: 2_114,
      share: 40_174,
      ...over.amounts,
      status: over.status ?? 'fulfilled',
      paidAt: new Date(),
      consent: { terms: 1, refunds: 1, privacy: 1, at: new Date() },
    }),
  );
  return { _id: order._id, ref: order.ref };
}
