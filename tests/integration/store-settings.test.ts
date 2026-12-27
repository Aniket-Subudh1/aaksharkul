import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { savePlatformSetting, savePolicy } from '@/app/(platform)/platform/selling/actions';
import { raiseComplaint } from '@/app/(public)/(site)/legal/contact/actions';
import { getPlatformSetting, getStoreState } from '@/lib/data/platform-settings';
import { db } from '@/lib/db';
import { resolveBy } from '@/lib/domain/store';
import { Complaint } from '@/lib/models/complaint';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { User } from '@/lib/models/user';
import { mailQueue } from '@/lib/queue';
import { form, makeUser, signInAs } from '../factories';
import { switchBrowser } from '../next-request';

// M21 T6 (STO-13, D12; J9, J12): the platform's settings for selling, the gate they hold shut, and a complaint.

const policy = (text: string) =>
  JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const SELLER = {
  key: 'seller',
  legalName: 'A Company Private Limited',
  address: 'Plot 1, Bhubaneswar',
  state: 'OD',
  gstin: '21abcde1234f1z5',
  email: 'help@example.test',
  phone: '+91 674 123 4567',
};
const GRIEVANCE = {
  key: 'grievance',
  name: 'A Person',
  designation: 'Grievance officer',
  email: 'grievance@example.test',
  phone: '+91 674 123 4568',
  address: 'Plot 1, Bhubaneswar',
};

let admin: Awaited<ReturnType<typeof makeUser>>;
const asSuperadmin = () => signInAs(admin);
let ip = 0;
const stranger = () => switchBrowser(new Map(), `198.51.100.${++ip}`);

beforeAll(async () => {
  await db();
  await Promise.all([Complaint, PlatformSetting].map((model) => model.createIndexes()));
  admin = await makeUser({ presets: ['owner'] });
  await User.updateOne({ _id: admin._id }, { $set: { platformRoles: ['superadmin'] } });
});

afterAll(async () => {
  await mailQueue().close();
});

describe('the store’s gate', () => {
  it('is shut, and says everything that is needed, while nothing is set', async () => {
    const { open, missing } = await getStoreState();
    expect(open).toBe(false);
    expect(missing).toHaveLength(17);
    expect(missing.slice(0, 4)).toEqual(['seller’s legal name', 'seller’s address', 'seller’s State', 'GSTIN']);
    expect(missing).not.toContain('payment gateway');
  });

  it('is the superadmin’s to change, and nobody else’s', async () => {
    stranger();
    expect(await savePlatformSetting(form(SELLER))).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    await signInAs(await makeUser({ presets: ['owner'] }));
    expect(await savePlatformSetting(form(SELLER))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await savePolicy(form({ policy: 'refunds', doc: policy('Seven days.') }))).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
    expect(await PlatformSetting.countDocuments({})).toBe(0);
  });

  it('keeps a section as given, and who changed it, from what to what', async () => {
    await asSuperadmin();
    expect(await savePlatformSetting(form(SELLER))).toEqual({ ok: true, data: undefined });
    const seller = await getPlatformSetting('seller');
    expect(seller).toEqual({ ...SELLER, key: undefined, gstin: '21ABCDE1234F1Z5' });
    const stored = await PlatformSetting.findById('seller').lean();
    expect(String(stored?.updatedBy)).toBe(String(admin._id));
    expect(stored?.history).toHaveLength(1);
    expect(stored?.history[0]).toMatchObject({ before: { gstin: '' }, after: { gstin: '21ABCDE1234F1Z5' } });
    expect((await getStoreState()).missing).toHaveLength(11);
  });

  it('changes the part a modal sends and leaves the rest of the section', async () => {
    await asSuperadmin();
    await savePlatformSetting(form({ key: 'seller', phone: '+91 674 000 0000' }));
    expect(await getPlatformSetting('seller')).toMatchObject({ phone: '+91 674 000 0000', gstin: '21ABCDE1234F1Z5' });
    // Nothing changed: nothing is written.
    await savePlatformSetting(form({ key: 'seller', phone: '+91 674 000 0000' }));
    expect((await PlatformSetting.findById('seller').lean())?.history).toHaveLength(2);
  });

  it('refuses a value that is not one, beside its field, and writes nothing', async () => {
    await asSuperadmin();
    expect(await savePlatformSetting(form({ key: 'seller', gstin: '21ABCDE1234' }))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { gstin: ['Enter a valid GSTIN: 15 characters.'] },
    });
    expect(await savePlatformSetting(form({ key: 'fees', ownPct: '75' }))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { ownPct: ['Use a percentage from 0 to 50.'] },
    });
    expect(await savePlatformSetting(form({ key: 'policies', terms: 'x' }))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
    });
    expect(await savePlatformSetting(form({ key: 'colours' }))).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect((await getPlatformSetting('seller')).gstin).toBe('21ABCDE1234F1Z5');
    expect(await PlatformSetting.findById('fees').lean()).toBeNull();
  });

  it('keeps the last fifty changes of a section', async () => {
    await asSuperadmin();
    for (let n = 1; n <= 52; n++) await savePlatformSetting(form({ key: 'fees', ownPct: String(n % 2 ? 6 : 5) }));
    const fees = await PlatformSetting.findById('fees').lean();
    expect(fees?.history).toHaveLength(50);
    expect(fees?.history.at(-1)).toMatchObject({ before: { ownPct: 6 }, after: { ownPct: 5 } });
    expect(await getPlatformSetting('fees')).toEqual({ ownPct: 5, marketPct: 20 });
  });

  it('gives a policy a new version each time its words change', async () => {
    await asSuperadmin();
    expect(await savePolicy(form({ policy: 'refunds', doc: policy('Seven days.') }))).toMatchObject({ ok: true });
    await savePolicy(form({ policy: 'refunds', doc: policy('Seven days.') }));
    expect((await getPlatformSetting('policies')).refunds).toMatchObject({ version: 1 });
    await savePolicy(form({ policy: 'refunds', doc: policy('Seven days, in full.') }));
    const { refunds, terms } = await getPlatformSetting('policies');
    expect(refunds.version).toBe(2);
    expect(refunds.updatedAt).toBeInstanceOf(Date);
    expect(refunds.doc?.content?.[0]?.content?.[0]?.text).toBe('Seven days, in full.');
    expect(terms).toEqual({ doc: null, version: 0, updatedAt: null });
    const kept = (await PlatformSetting.findById('policies').lean())?.history ?? [];
    expect(kept.map((change) => change.after)).toEqual([
      { policy: 'refunds', version: 1 },
      { policy: 'refunds', version: 2 },
    ]);
  });

  it('opens when the last thing is given, and shuts again when one is taken away', async () => {
    await asSuperadmin();
    await savePlatformSetting(form(GRIEVANCE));
    await savePlatformSetting(form({ key: 'tax', sac: '999293', confirmed: ['no', 'yes'] }));
    for (const name of ['terms', 'teachers', 'privacy']) await savePolicy(form({ policy: name, doc: policy(name) }));
    expect(await getStoreState()).toEqual({ open: false, missing: ['accountant’s confirmation date'] });
    await savePlatformSetting(form({ key: 'tax', confirmedOn: '2027-01-10' }));
    expect(await getStoreState()).toEqual({ open: true, missing: [] });

    await savePolicy(form({ policy: 'refunds', doc: '' }));
    expect(await getStoreState()).toEqual({ open: false, missing: ['refund policy'] });
    expect((await getPlatformSetting('policies')).refunds).toMatchObject({ doc: null, version: 3 });
    await savePlatformSetting(form({ key: 'tax', confirmed: 'no' }));
    expect((await getStoreState()).missing).toEqual(['accountant’s confirmation', 'refund policy']);
  });

  it('starts the rules at the owner’s numbers and has no rate of tax on payouts', async () => {
    expect(await getPlatformSetting('rules')).toEqual({ refundDays: 7, linkDays: 7, payoutDay: 1, holdHours: 72 });
    expect(await getPlatformSetting('payoutTax')).toEqual({ confirmed: false, ratePct: null });
  });
});

describe('a complaint (J12)', () => {
  const complaint = (over: Record<string, string> = {}) =>
    form({ name: 'Riya Das', email: 'riya@example.test', orderRef: '', text: 'The video does not play.', ...over });

  it('is saved with a number and the day it is due, and acknowledged at once', async () => {
    stranger();
    const result = await raiseComplaint(complaint({ orderRef: '7kq2m-9hxah' }));
    if (!result.ok) throw new Error(result.message);
    expect(result.data.number).toMatch(/^CMP-[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
    const saved = await Complaint.findOne({ number: result.data.number }).lean();
    if (!saved) throw new Error('The complaint was not saved.');
    expect(saved).toMatchObject({
      kind: 'sale',
      name: 'Riya Das',
      email: 'riya@example.test',
      orderRef: '7KQ2M-9HXAH',
      text: 'The video does not play.',
      status: 'open',
      replies: [],
    });
    expect(saved.resolveBy).toEqual(resolveBy('sale', saved.receivedAt));
    expect(result.data.resolveBy).toEqual(saved.resolveBy);
    expect(saved.ackSentAt).toBeInstanceOf(Date);

    const job = await mailQueue().getJob(`mail-complaint-${String(saved._id)}`);
    expect(job?.data).toMatchObject({ to: 'riya@example.test', subject: `Complaint ${saved.number} received` });
    const text = job && 'text' in job.data ? job.data.text : '';
    expect(text).toContain('The video does not play.');
    expect(text).toContain('http://localhost:3000/legal/contact');
  });

  it('needs a name, an e-mail and what happened', async () => {
    stranger();
    expect(await raiseComplaint(complaint({ name: '', email: 'riya', text: ' ' }))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: {
        name: ['Enter a name.'],
        email: ['Enter a valid email address.'],
        text: ['Tell us what happened.'],
      },
    });
  });

  it('takes five an hour from one connection, then says whom to write to', async () => {
    stranger();
    for (let n = 1; n <= 5; n++) {
      expect(await raiseComplaint(complaint({ email: `person${n}@example.test` }))).toMatchObject({ ok: true });
    }
    expect(await raiseComplaint(complaint({ email: 'person6@example.test' }))).toEqual({
      ok: false,
      code: 'RATE_LIMITED',
      message: 'Too many complaints from this connection. Write to grievance@example.test.',
    });
    expect(await Complaint.countDocuments({ email: 'person6@example.test' })).toBe(0);
  });

  it('takes three a day from one e-mail, whatever the connection', async () => {
    for (let n = 1; n <= 3; n++) {
      stranger();
      expect(await raiseComplaint(complaint({ email: 'often@example.test' }))).toMatchObject({ ok: true });
    }
    stranger();
    expect(await raiseComplaint(complaint({ email: 'Often@Example.test' }))).toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
    });
    expect(await Complaint.countDocuments({ email: 'often@example.test' })).toBe(3);
  });
});
