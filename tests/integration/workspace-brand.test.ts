import mongoose, { Types } from 'mongoose';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { changeAddress, deleteWorkspace, saveBrand, saveLogo } from '@/app/(app)/settings/actions';
import { GET as download } from '@/app/api/files/[...key]/route';
import { movedTo } from '@/lib/auth/host';
import { hashPassword } from '@/lib/auth/password';
import { getBrand } from '@/lib/data/brand';
import { addressTaken, createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { buildKey } from '@/lib/domain/uploads';
import { AuditLog } from '@/lib/models/audit-log';
import { Workspace } from '@/lib/models/workspace';
import { withWorkspace } from '@/lib/tenancy';
import { form, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';

const DAY = 24 * 60 * 60_000;
const PASSWORD = 'a long enough password';

let slug = '';

beforeAll(async () => {
  await db();
  slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
});

afterEach(async () => {
  await Workspace.updateOne(
    { _id: TEST_WORKSPACE_ID },
    { $set: { slug, previousSlug: null, previousSlugUntil: null }, $unset: { brand: 1 } },
  );
});

const logoOf = (workspaceId: string, userId: Types.ObjectId) =>
  JSON.stringify({
    key: buildKey(workspaceId, 'workspace-logo', workspaceId, String(userId), crypto.randomUUID(), 'image/png'),
    fileName: 'logo.png',
    contentType: 'image/png',
    size: 20_000,
  });

// M20 T11b (SMP-11).
describe('the brand', () => {
  it('shows the building and the Owner’s e-mail, then the logo, colour and contact once saved', async () => {
    const owner = await makeUser({ presets: ['owner'] });
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { ownerId: owner._id } });
    await signInAs(owner);
    expect(await getBrand()).toMatchObject({ logo: { building: 'university' }, tones: null, email: owner.email });
    const logo = logoOf(TEST_WORKSPACE_ID, owner._id);
    expect(await saveLogo(form({ 'logo[]': logo }))).toEqual({ ok: true, data: undefined });
    expect(await getBrand()).toMatchObject({ logo: { key: JSON.parse(logo).key }, tones: null, ownEmail: null });
    expect(await saveBrand(form({ colour: '#0f766e', email: 'help@example.com', whatsapp: '98123 45678' }))).toEqual({
      ok: true,
      data: undefined,
    });
    expect(await getBrand()).toMatchObject({
      logo: { key: JSON.parse(logo).key },
      tones: { brand: '#0F766E', ink: '#0F766E', soft: '#E2EFEE' },
      email: 'help@example.com',
      whatsapp: '+919812345678',
    });
    expect(await AuditLog.countDocuments({ action: 'workspace.brand', actorId: owner._id })).toBe(2);
    // Emptied, they go back to the platform's colour and the Owner's e-mail; the logo stays.
    expect(await saveBrand(form({ colour: '', email: '', whatsapp: '' }))).toEqual({ ok: true, data: undefined });
    expect(await getBrand()).toMatchObject({
      logo: { key: JSON.parse(logo).key },
      tones: null,
      email: owner.email,
      ownEmail: null,
      whatsapp: null,
    });
  });

  it('refuses a logo uploaded for another workspace, none at all, and anyone who does not keep the settings', async () => {
    const owner = await makeUser({ presets: ['owner'] });
    await signInAs(owner);
    expect(await saveLogo(form({}))).toMatchObject({ code: 'VALIDATION' });
    expect(await saveLogo(form({ 'logo[]': logoOf(String(newId()), owner._id) }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { 'logo[]': ['Upload the logo again.'] },
    });
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await saveLogo(form({ 'logo[]': logoOf(TEST_WORKSPACE_ID, owner._id) }))).toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

// M20 T14: every page shows the logo, so anyone in the workspace may fetch it, and nobody outside.
describe('the logo’s file', () => {
  const fetchKey = (key: string) =>
    download(new Request('http://localhost:3000/api/files/x'), { params: Promise.resolve({ key: key.split('/') }) });

  it('opens for a student of the workspace, and for nobody once replaced, of another workspace or signed out', async () => {
    const owner = await makeUser({ presets: ['owner'] });
    await signInAs(owner);
    const key: string = JSON.parse(logoOf(TEST_WORKSPACE_ID, owner._id)).key;
    expect((await fetchKey(key)).status).toBe(404);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { 'brand.logoKey': key } });
    await signInAs(await makeUser({ presets: ['student'] }));
    const found = await fetchKey(key);
    expect([found.status, found.headers.get('location')]).toEqual([302, expect.stringContaining(key)]);
    const replaced: string = JSON.parse(logoOf(TEST_WORKSPACE_ID, owner._id)).key;
    expect((await fetchKey(replaced)).status).toBe(404);
    const other = await makeUser();
    const elsewhere = await createWorkspaceFor(
      { id: String(other._id), name: other.name, email: `${String(other._id)}@example.com` },
      'Elsewhere',
    );
    const theirs: string = JSON.parse(logoOf(elsewhere.id, owner._id)).key;
    await Workspace.updateOne({ _id: elsewhere.id }, { $set: { 'brand.logoKey': theirs } });
    expect((await fetchKey(theirs)).status).toBe(404);
  });
});

describe('changing the address', () => {
  it('leads from the old address for 90 days, keeps it from anyone else meanwhile, and lets it go on day 91', async () => {
    await signInAs(await makeUser({ presets: ['owner'] }));
    const fresh = `asha-${Date.now()}`;
    expect(await changeAddress(form({ slug: fresh }))).toEqual({ ok: true, data: undefined });
    const now = new Date();
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.slug).toBe(fresh);
    expect(await movedTo(slug, now)).toEqual({ slug: fresh, domain: null });
    expect(await movedTo(slug, new Date(now.getTime() + 89 * DAY))).toEqual({ slug: fresh, domain: null });
    expect(await movedTo(slug, new Date(now.getTime() + 91 * DAY))).toBeNull();
    expect(await addressTaken(slug, now)).toBe(true);
    expect(await addressTaken(slug, new Date(now.getTime() + 91 * DAY))).toBe(false);
    expect(await AuditLog.findOne({ action: 'workspace.address' }).sort({ at: -1 }).lean()).toMatchObject({
      before: { slug },
      after: { slug: fresh },
    });
  });

  it('refuses an address another workspace has, or had in the last 90 days', async () => {
    const someone = await makeUser();
    const other = await createWorkspaceFor(
      { id: String(someone._id), name: someone.name, email: someone.email },
      'Other',
    );
    await Workspace.updateOne(
      { _id: other.id },
      { $set: { previousSlug: `gone-${other.slug}`, previousSlugUntil: new Date(Date.now() + DAY) } },
    );
    await signInAs(await makeUser({ presets: ['owner'] }));
    for (const taken of [other.slug, `gone-${other.slug}`]) {
      expect(await changeAddress(form({ slug: taken }))).toMatchObject({
        code: 'CONFLICT',
        fieldErrors: { slug: ['This address is taken.'] },
      });
    }
  });
});

describe('deleteWorkspace', () => {
  it('deletes an empty workspace for its Owner, with their password, and leaves nothing that names it', async () => {
    const owner = await makeUser({ passwordHash: await hashPassword(PASSWORD) });
    const made = await createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, 'Try-out');
    await signInAs(owner);
    expect(await deleteWorkspace(form({ password: 'not it at all' }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { password: ['That password is not right.'] },
    });
    const student = await withWorkspace(made.id, () => makeUser({ presets: ['student'] }));
    expect(await deleteWorkspace(form({ password: PASSWORD }))).toMatchObject({ code: 'CONFLICT' });
    await withWorkspace(made.id, async () => {
      const { Membership } = await import('@/lib/models/membership');
      await Membership.deleteOne({ userId: student._id });
    });
    expect(await deleteWorkspace(form({ password: PASSWORD }))).toEqual({ ok: true, data: { next: '/home' } });
    const id = new Types.ObjectId(made.id);
    expect(await Workspace.exists({ _id: id })).toBeNull();
    const left = [];
    for (const collection of (await mongoose.connection.db?.collections()) ?? []) {
      if ((await collection.countDocuments({ workspaceId: id })) > 0) left.push(collection.collectionName);
    }
    expect(left).toEqual([]);
    expect(await AuditLog.findOne({ action: 'workspace.deleted', entityId: made.id }).lean()).toMatchObject({
      workspaceId: null,
      actorId: owner._id,
    });
  });

  it('is the Owner’s alone', async () => {
    await signInAs(await makeUser({ presets: ['admin'] }));
    expect(await deleteWorkspace(form({ password: PASSWORD }))).toMatchObject({ code: 'FORBIDDEN' });
  });
});
