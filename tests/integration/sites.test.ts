import type { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// What the public DNS says of each name, and which names answer as our site: both are set by each test. `down`: our
// own resolver answers for no name. `meanwhile`: what happens while a look waits for the domain to answer, once.
const dns = vi.hoisted(() => ({
  records: new Map<string, { cname: string | null; addresses: number; main: boolean; silent: boolean }>(),
  answering: new Set<string>(),
  down: false,
  meanwhile: null as null | (() => Promise<unknown>),
}));
vi.mock('@/lib/integrations/dns', () => ({
  lookupDomain: async (host: string) => {
    if (dns.down) throw new Error('The resolver does not answer.');
    return dns.records.get(host) ?? { cname: null, addresses: 0, main: false, silent: false };
  },
  domainAnswers: async (address: string) => {
    const during = dns.meanwhile;
    dns.meanwhile = null;
    await during?.();
    return dns.answering.has(new URL(address).hostname);
  },
}));
// The kept reads' tags, which a test can make fail: what a job does after its change is then left undone.
const cache = vi.hoisted(() => ({ broken: false, expired: [] as string[] }));
vi.mock(import('@/lib/cache-tags'), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    expireTags: async (tags: string[]) => {
      if (cache.broken) throw new Error('The cache does not answer.');
      cache.expired.push(...tags);
      return real.expireTags(tags);
    },
  };
});

import { GET as hopFinish } from '@/app/(auth)/hop/finish/route';
import { GET as hopIssue } from '@/app/(auth)/hop/issue/route';
import { GET as hopStart } from '@/app/(auth)/hop/route';
import { createUpload } from '@/app/(app)/actions';
import { addDomain, checkDomainNow, removeDomain, requestSiteAddon } from '@/app/(app)/settings/site-actions';
import {
  platformRestore,
  platformSetKind,
  platformSetModules,
  platformSuspend,
  setSitePaidUntil,
} from '@/app/(platform)/platform/actions';
import { saveAddonPrice } from '@/app/(platform)/platform/selling/actions';
import { publishSite, saveSiteDraft, takeSiteOffline } from '@/app/(site-editor)/site/actions';
import { GET as addressKnown } from '@/app/api/address/known/route';
import { GET as sitePictureRoute } from '@/app/api/address/picture/[id]/route';
import { POST as beacon } from '@/app/api/beacon/route';
import { GET as download } from '@/app/api/files/[...key]/route';
import { workspaceUrl } from '@/lib/auth/address';
import { hostSchool, leadsToAddress, requestHost, schoolOf } from '@/lib/auth/host';
import { sendCode } from '@/lib/auth/learner-sign-in';
import { getViewer, signIn, signInAt } from '@/lib/auth/session';
import { getWorkspace, listWorkspaces } from '@/lib/data/platform';
import { getPublishedSite, getSiteEditor, getSiteSection, sitePictureAt } from '@/lib/data/sites';
import { getSitemap, getWorkspaceStore, marketLink } from '@/lib/data/store-public';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { defaultSiteConfig } from '@/lib/domain/sites';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { TAB_WORKSPACE } from '@/lib/errors';
import { buildKey, fileUuid } from '@/lib/domain/uploads';
import { AuditLog } from '@/lib/models/audit-log';
import { Listing } from '@/lib/models/listing';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { Review } from '@/lib/models/review';
import { Site } from '@/lib/models/site';
import { SiteDomain } from '@/lib/models/site-domain';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue, syncQueue } from '@/lib/queue';
import { forget } from '@/lib/rate-limit';
import { MODULE_KEYS } from '@/lib/schemas/modules';
import { withWorkspace } from '@/lib/tenancy';
import { checkDomain, siteNightly } from '@/worker/jobs/sites';
import { addressHost, form, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';
import { MAIN_HOST, switchBrowser } from '../next-request';

// M25 (SIT-01 to SIT-03): a workspace's own domain, from the day it is added to the night it is given up.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HOST = 'learn.acme.test';
// A browser at the workspace's own domain, as the app's port serves it here.
const OWN = `${HOST}:3000`;
const WITH_SITE = ['core', 'courses', 'assessments', 'tests', 'store', 'site'];

let slug = '';
let owner: Awaited<ReturnType<typeof makeUser>>;
let other: { id: string; slug: string };
let otherOwner: { _id: Types.ObjectId; sessionVersion: number; email?: string | null };

const here = <T>(work: () => Promise<T>) => withWorkspace(TEST_WORKSPACE_ID, work);
const there = <T>(work: () => Promise<T>) => withWorkspace(other.id, work);
const domainOf = (work: typeof here = here) => work(() => SiteDomain.findOne({}).lean());
const expectedOf = (token: string) => `${token}.connect.localhost`;
const pointTo = (
  host: string,
  cname: string | null,
  more: { addresses?: number; main?: boolean; silent?: boolean } = {},
) =>
  dns.records.set(host, {
    cname,
    addresses: more.addresses ?? (cname ? 1 : 0),
    main: more.main ?? false,
    silent: more.silent ?? false,
  });
// The look the domain waits for, as the queue runs it: the job named after that moment.
const look = async (now = new Date(), work: typeof here = here) => {
  const domain = await domainOf(work);
  const at = domain?.lookAt?.getTime();
  await work(() => checkDomain({ domainId: String(domain?._id), ...(at !== undefined && { at }) }, now));
  return domainOf(work);
};
const mails = async () =>
  (await mailQueue().getJobs(['waiting', 'prioritized', 'delayed'])).map((job) => ({
    to: 'to' in job.data ? job.data.to : null,
    subject: 'subject' in job.data ? job.data.subject : null,
  }));
const lookQueued = async () =>
  (await syncQueue().getJobs(['waiting', 'delayed'])).filter((job) => job.name === 'checkDomain');
// The moments looks are queued for, earliest first.
const looksAt = async () =>
  (await lookQueued()).flatMap((job) => ('at' in job.data && job.data.at ? [job.data.at] : [])).sort();

beforeAll(async () => {
  await db();
  await SiteDomain.createIndexes();
  owner = await makeUser({ presets: ['owner'] });
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: WITH_SITE, ownerId: owner._id } });
  slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
  const ravi = { name: 'Ravi Owner', email: `ravi.${Date.now()}@example.test` };
  otherOwner = await User.create({ ...ravi, status: 'active' });
  other = await createWorkspaceFor({ id: String(otherOwner._id), ...ravi }, 'Ravi Chemistry');
  await Workspace.updateOne({ _id: other.id }, { $set: { modules: WITH_SITE } });
});

beforeEach(async () => {
  dns.records.clear();
  dns.answering.clear();
  dns.down = false;
  dns.meanwhile = null;
  cache.broken = false;
  await here(() => SiteDomain.deleteMany({}));
  await there(() => SiteDomain.deleteMany({}));
  await Workspace.updateMany(
    { _id: { $in: [TEST_WORKSPACE_ID, other.id] } },
    { $set: { domain: null, modules: WITH_SITE } },
  );
  await Promise.all([mailQueue().obliterate({ force: true }), syncQueue().obliterate({ force: true })]);
  // Check now is for once a minute: each test begins with none pressed.
  await forget('domain-check', TEST_WORKSPACE_ID, 60_000);
  switchBrowser(new Map());
});

afterAll(async () => {
  await Promise.all([mailQueue().close(), syncQueue().close()]);
});

// The domain added by its Owner and connected: its record right, and the name answering as our site.
async function connected(now = new Date()) {
  await signInAs(owner);
  expect(await addDomain(form({ host: HOST }))).toMatchObject({ ok: true });
  const added = await domainOf();
  pointTo(HOST, expectedOf(added?.token ?? ''));
  dns.answering.add(HOST);
  return look(now);
}

describe('adding a domain (SIT-02)', () => {
  it('keeps what was typed as a host, with a name of its own to point to, and looks for its record at once', async () => {
    await signInAs(owner);
    expect(await addDomain(form({ host: ' https://Learn.Acme.TEST/courses ' }))).toMatchObject({ ok: true });
    const domain = await domainOf();
    expect(domain).toMatchObject({ host: HOST, status: 'waiting', failures: 0, createdBy: owner._id });
    expect(domain?.token).toMatch(/^[0-9a-f]{16}$/);
    // The look queued is the one the domain waits for.
    expect(domain?.lookAt).toBeInstanceOf(Date);
    expect((await lookQueued()).map((job) => job.data)).toEqual([
      { domainId: String(domain?._id), at: domain?.lookAt?.getTime(), workspaceId: TEST_WORKSPACE_ID },
    ]);
    expect(await getSiteSection()).toMatchObject({
      on: true,
      address: addressHost(slug),
      domain: { host: HOST, status: 'waiting', pointsTo: expectedOf(domain?.token ?? ''), reason: null },
      may: { ask: true, manage: true },
    });
    const logged = await AuditLog.findOne({ workspaceId: TEST_WORKSPACE_ID, action: 'site.domain_added' }).lean();
    expect(logged).toMatchObject({ actorId: owner._id, after: { host: HOST } });
  });

  it.each([
    ['localhost', 'Enter a domain like learn.yourschool.com.'],
    ['192.168.1.4', 'Enter a domain like learn.yourschool.com.'],
    ['asha.localhost', 'This address belongs to Aaksharkul. Use your own domain.'],
  ])('refuses %s at its box, and saves nothing', async (typed, message) => {
    await signInAs(owner);
    expect(await addDomain(form({ host: typed }))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { host: [message] },
    });
    expect(await domainOf()).toBeNull();
  });

  it('is for whoever may set the site up, and only where the add-on is on', async () => {
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await addDomain(form({ host: HOST }))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'site' } });
    await signInAs(owner);
    expect(await addDomain(form({ host: HOST }))).toMatchObject({ ok: false });
    expect(await domainOf()).toBeNull();
    expect(await getSiteSection()).toMatchObject({ on: false, domain: null, may: { ask: true, manage: false } });
  });

  it('holds one domain a workspace, and refuses one that another workspace has connected', async () => {
    await connected();
    expect(await addDomain(form({ host: 'www.acme.test' }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: 'Your workspace has a domain already. Remove it first.',
    });
    await signInAs(otherOwner);
    expect(await addDomain(form({ host: HOST }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      fieldErrors: { host: ['This domain is connected to another workspace.'] },
    });
    expect(await domainOf(there)).toBeNull();
  });
});

describe('the look at a new domain (SIT-02)', () => {
  it('says in plain words what is wrong with the record, and looks again', async () => {
    await signInAs(owner);
    await addDomain(form({ host: HOST }));
    const added = await domainOf();
    const expected = expectedOf(added?.token ?? '');
    await syncQueue().obliterate({ force: true });

    const first = new Date();
    // In the first hour the next look is ten minutes away, and the domain waits for that one.
    const next = new Date(first.getTime() + 10 * 60_000);
    expect(await look(first)).toMatchObject({
      status: 'waiting',
      reason: `We have not found a record for ${HOST} yet. A new record can take up to an hour to show.`,
      lookAt: next,
    });
    expect(await looksAt()).toEqual([next.getTime()]);

    pointTo(HOST, 'old.host.example');
    expect((await look())?.reason).toBe(`${HOST} points to old.host.example, not to ${expected}.`);
    pointTo(HOST, null, { addresses: 2, main: true });
    expect((await look())?.reason).toBe(
      `${HOST} is the main name of the domain. Use a name under it, like www.${HOST}.`,
    );
    pointTo(HOST, null, { addresses: 2 });
    expect((await look())?.reason).toMatch(/has an address of its own, not the record we asked for/);
    // A domain whose own DNS gives no answer is told so, and looked for again like any other.
    pointTo(HOST, null, { silent: true });
    expect(await look()).toMatchObject({
      status: 'waiting',
      reason: `The DNS of ${HOST} gives no answer. Ask whoever keeps your domain’s records to look at it.`,
    });
    // Nothing of this lets our server fetch a certificate for the name.
    expect((await addressKnown(new Request(`http://localhost:3100/?domain=${HOST}`))).status).toBe(404);
    expect(await mails()).toEqual([]);
  });

  it('lets a certificate be fetched once the record is right, and connects the domain once it answers', async () => {
    await signInAs(owner);
    await addDomain(form({ host: HOST }));
    const added = await domainOf();
    pointTo(HOST, expectedOf(added?.token ?? ''));
    await syncQueue().obliterate({ force: true });
    const seen = new Date();

    // The record is right, but the name does not answer yet: the certificate is on its way.
    expect(await look(seen)).toMatchObject({ status: 'issuing', seenAt: seen });
    expect((await addressKnown(new Request(`http://localhost:3100/?domain=${HOST}`))).status).toBe(200);
    expect(await looksAt()).toEqual([seen.getTime() + 2 * 60_000]);
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBeNull();

    dns.answering.add(HOST);
    const now = new Date(seen.getTime() + 2 * 60_000);
    const connectedNow = await look(now);
    expect(connectedNow).toMatchObject({ status: 'active', activeAt: now, failures: 0 });
    // Connected, it waits for no look, and owes nothing more.
    expect(connectedNow).not.toHaveProperty('lookAt');
    expect(connectedNow).not.toHaveProperty('owed');
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBe(HOST);
    expect(await mails()).toEqual([{ to: owner.email, subject: `${HOST} is connected` }]);
    const logged = await AuditLog.findOne({ workspaceId: TEST_WORKSPACE_ID, action: 'site.domain_connected' }).lean();
    expect(logged).toMatchObject({ actorId: owner._id, after: { host: HOST } });
  });

  it('gives a domain up after three days without its record, and looks for it anew when asked', async () => {
    await signInAs(owner);
    await addDomain(form({ host: HOST }));
    const added = await domainOf();
    const later = new Date((added?.waitingSince.getTime() ?? 0) + 72 * HOUR);
    expect(await look(new Date(later.getTime() - 60_000))).toMatchObject({ status: 'waiting' });
    expect(await look(later)).toMatchObject({ status: 'failed', reason: `We found no record for ${HOST} in 3 days.` });
    expect((await getSiteSection()).domain).toMatchObject({ status: 'failed', seen: false });
    expect(await mails()).toEqual([{ to: owner.email, subject: `We could not connect ${HOST}` }]);
    // Given up: a look does nothing more.
    pointTo(HOST, expectedOf(added?.token ?? ''));
    dns.answering.add(HOST);
    expect(await look()).toMatchObject({ status: 'failed' });

    await signInAs(owner);
    expect(await checkDomainNow(form({}))).toMatchObject({ ok: true });
    expect(await domainOf()).toMatchObject({ status: 'waiting' });
    expect(await look()).toMatchObject({ status: 'active' });
    // Once a minute at most.
    expect(await checkDomainNow(form({}))).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
  });

  it('gives it up when no certificate comes within a day', async () => {
    await signInAs(owner);
    await addDomain(form({ host: HOST }));
    const added = await domainOf();
    pointTo(HOST, expectedOf(added?.token ?? ''));
    const seen = new Date();
    await look(seen);
    expect(await look(new Date(seen.getTime() + 24 * HOUR))).toMatchObject({
      status: 'failed',
      reason: `We could not get a secure certificate for ${HOST}.`,
    });
    // Its record was found: what the section then says is not to change it.
    expect((await getSiteSection()).domain).toMatchObject({ status: 'failed', seen: true });
    expect((await addressKnown(new Request(`http://localhost:3100/?domain=${HOST}`))).status).toBe(404);
  });

  it('connects a name to the workspace its record names, and to no other that asks for it', async () => {
    // Both wait for the same name; its record was left pointing to the first one's name.
    await signInAs(owner);
    await addDomain(form({ host: HOST }));
    await signInAs(otherOwner);
    expect(await addDomain(form({ host: HOST }))).toMatchObject({ ok: true });
    const [mine, theirs] = [await domainOf(), await domainOf(there)];
    expect(mine?.token).not.toBe(theirs?.token);
    pointTo(HOST, expectedOf(mine?.token ?? ''));
    dns.answering.add(HOST);

    expect(await look(new Date(), there)).toMatchObject({
      status: 'waiting',
      reason: `${HOST} points to ${expectedOf(mine?.token ?? '')}, not to ${expectedOf(theirs?.token ?? '')}.`,
    });
    expect(await look()).toMatchObject({ status: 'active' });
    expect((await Workspace.findById(other.id).lean())?.domain).toBeNull();

    // The record is then pointed to the other's name while the first still has the domain connected: one name is one
    // workspace's, so the other is told that it could not be connected, and nothing of the first changes.
    pointTo(HOST, expectedOf(theirs?.token ?? ''));
    await mailQueue().obliterate({ force: true });
    expect(await look(new Date(), there)).toMatchObject({
      status: 'failed',
      reason: `${HOST} is connected to another workspace already.`,
    });
    expect(await domainOf(there)).not.toHaveProperty('owed');
    expect((await Workspace.findById(other.id).lean())?.domain).toBeNull();
    expect(await mails()).toEqual([{ to: otherOwner.email, subject: `We could not connect ${HOST}` }]);
    expect(await domainOf()).toMatchObject({ status: 'active' });
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBe(HOST);
  });
});

describe('a connected domain (SIT-03)', () => {
  it('is the workspace’s address by another name: its host, its pages, its links', async () => {
    await connected();
    switchBrowser(new Map(), undefined, OWN);
    expect(await requestHost()).toEqual({ host: HOST, kind: { at: 'address', slug } });
    expect((await hostSchool())?.school).toMatchObject({ id: TEST_WORKSPACE_ID, slug, domain: HOST, ownName: true });
    expect(await leadsToAddress()).toBeNull();
    // Every link to the workspace is on its domain; one to another workspace is on that one's address.
    expect(workspaceUrl((await schoolOf(slug)) ?? { slug }, '/login')).toBe(`http://${OWN}/login`);
    expect(workspaceUrl((await schoolOf(other.slug)) ?? { slug: other.slug }, '/login')).toBe(
      `http://${addressHost(other.slug)}/login`,
    );
    // Its public pages are found by the domain as by the address, and name the domain.
    const page = await here(() =>
      Listing.create({ itemId: newId(), slug: 'on-sale', title: 'On sale', price: 49_900, status: 'published' }),
    );
    expect((await getWorkspaceStore(HOST, 1))?.workspace).toMatchObject({ id: TEST_WORKSPACE_ID, slug, domain: HOST });
    expect((await getWorkspaceStore(slug, 1))?.workspace).toMatchObject({ id: TEST_WORKSPACE_ID, domain: HOST });
    expect(await getSitemap(HOST)).toEqual([{ slug: 'on-sale', changedAt: page.updatedAt }]);
    expect(await marketLink(String(page._id))).toMatchObject({ workspace: slug, domain: HOST });
    // A name nobody connected is nobody's.
    expect(await getWorkspaceStore('learn.nobody.test', 1)).toBeNull();
    switchBrowser(new Map(), undefined, 'learn.nobody.test:3000');
    expect(await requestHost()).toBeNull();
    await here(() => Listing.deleteMany({}));
  });

  it('keeps a session to the one host it was made on', async () => {
    await connected();
    const student = await makeUser({ presets: ['student'] });
    const account = { id: String(student._id), sessionVersion: student.sessionVersion };
    // Signed in at the address: no viewer on the domain with the same cookies.
    const atAddress = new Map<string, string>();
    switchBrowser(atAddress, undefined, addressHost(slug));
    await signInAt(account, { host: `${slug}.localhost`, shared: false });
    expect((await getViewer())?.id).toBe(account.id);
    switchBrowser(atAddress, undefined, OWN);
    expect(await getViewer()).toBeNull();
    // Signed in on the domain: a viewer there, a learner of this workspace, and none at the address.
    const onDomain = new Map<string, string>();
    switchBrowser(onDomain, undefined, OWN);
    await signInAt(account, { host: HOST, shared: false });
    expect(await getViewer()).toMatchObject({
      id: account.id,
      learner: true,
      workspace: { id: TEST_WORKSPACE_ID, domain: HOST },
    });
    switchBrowser(onDomain, undefined, addressHost(slug));
    expect(await getViewer()).toBeNull();
  });

  it('takes someone signed in on the main site to the domain, and a hop begun at the address begins again there', async () => {
    await connected();
    const get = (route: (request: Request) => Promise<Response>, path: string) =>
      route(new Request(`http://localhost:3000${path}`));
    const target = (res: Response) => new URL(res.headers.get('location') ?? 'http://nowhere.test/');
    const member = await makeUser({ presets: ['teacher'] });
    const jars = { main: new Map<string, string>(), own: new Map<string, string>() };

    // At the address the hop leads to the domain before anything is held by this browser.
    switchBrowser(new Map(), undefined, addressHost(slug));
    const led = await get(hopStart, '/hop?next=%2Fcourses');
    expect(led.status).toBe(308);
    expect(target(led).href).toBe(`http://${OWN}/hop?next=%2Fcourses`);

    switchBrowser(jars.own, undefined, OWN);
    const start = await get(hopStart, '/hop?next=%2Fcourses');
    expect(target(start).host).toBe(MAIN_HOST);
    switchBrowser(jars.main);
    await signIn({ id: String(member._id), sessionVersion: member.sessionVersion });
    const issued = await get(hopIssue, `${target(start).pathname}${target(start).search}`);
    expect(target(issued).host).toBe(OWN);
    expect(target(issued).pathname).toBe('/hop/finish');
    switchBrowser(jars.own, undefined, OWN);
    const finished = await get(hopFinish, `${target(issued).pathname}${target(issued).search}`);
    expect(target(finished).href).toBe(`http://${OWN}/courses`);
    expect((await getViewer())?.id).toBe(String(member._id));
  });

  it('counts a beacon only from a page of the very host', async () => {
    await connected();
    switchBrowser(new Map(), undefined, OWN);
    const from = (origin: string) =>
      beacon(new Request(`http://${OWN}/api/beacon`, { method: 'POST', headers: { origin }, body: '{}' }));
    // A sister site of the school's is the same site to a browser, which sends the cookie along.
    expect((await from('https://www.acme.test')).status).toBe(403);
    expect((await from('null')).status).toBe(403);
    // From the host itself it goes on to ask who is signed in.
    expect((await from(`http://${OWN}`)).status).toBe(401);
  });

  it('is served only with the add-on: without it the domain leads to the address', async () => {
    await connected();
    await signInAs(await makeUser({ presets: ['owner'], platformRoles: ['superadmin'] }));
    const without = MODULE_KEYS.filter((key) => WITH_SITE.includes(key) && key !== 'site');
    expect(await platformSetModules(form({ workspaceId: TEST_WORKSPACE_ID, 'modules[]': without }))).toMatchObject({
      ok: true,
    });
    switchBrowser(new Map(), undefined, OWN);
    expect(await requestHost()).toBeNull();
    expect(await leadsToAddress()).toBe(slug);
    expect(await getWorkspaceStore(HOST, 1)).toBeNull();
    // The certificate stays, so that the lead itself is safe to follow.
    expect((await addressKnown(new Request(`http://localhost:3100/?domain=${HOST}`))).status).toBe(200);
    expect((await schoolOf(slug))?.ownName).toBe(false);
    // The address serves by itself again: nothing of the workspace names the domain or leads there, or the two would
    // send a browser to each other without end.
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBeNull();
    const without_ = await schoolOf(slug);
    expect(without_?.domain).toBeNull();
    expect(workspaceUrl({ slug, domain: without_?.domain }, '/login')).toBe(`http://${addressHost(slug)}/login`);

    // Turned on again, its Owner is told, and the domain serves as before.
    await mailQueue().obliterate({ force: true });
    await signInAs(await makeUser({ presets: ['owner'], platformRoles: ['superadmin'] }));
    await platformSetModules(form({ workspaceId: TEST_WORKSPACE_ID, 'modules[]': WITH_SITE }));
    expect((await mails()).map((mail) => mail.subject)).toEqual([
      expect.stringMatching(/^Your own domain and site are ready for /),
    ]);
    switchBrowser(new Map(), undefined, OWN);
    expect(await requestHost()).toEqual({ host: HOST, kind: { at: 'address', slug } });
    expect((await schoolOf(slug))?.domain).toBe(HOST);
  });

  it('keeps the add-on through a change of kind', async () => {
    await signInAs(await makeUser({ presets: ['owner'], platformRoles: ['superadmin'] }));
    expect(await platformSetKind(form({ workspaceId: other.id, kind: 'institute' }))).toMatchObject({ ok: true });
    expect((await Workspace.findById(other.id).lean())?.modules).toContain('site');
    await platformSetKind(form({ workspaceId: other.id, kind: 'individual' }));
    expect((await Workspace.findById(other.id).lean())?.modules).toContain('site');
  });

  it('sends a student’s code with a link to the domain, and never to the address', async () => {
    await connected();
    await mailQueue().obliterate({ force: true });
    const school = await schoolOf(slug);
    if (!school) throw new Error('the workspace is gone');
    await sendCode(school, 'riya@example.test', false, '/tests');
    const [sent] = await mailQueue().getJobs(['waiting', 'prioritized', 'delayed']);
    const said = JSON.stringify(sent?.data);
    expect(said).toContain(`http://${OWN}/login?otp=`);
    expect(said).not.toContain(addressHost(slug));
  });

  it('is removed by whoever set it up, and its address serves by itself again', async () => {
    await connected();
    await signInAs(owner);
    expect(await removeDomain(form({}))).toMatchObject({ ok: true, data: { message: `${HOST} is removed.` } });
    expect(await domainOf()).toBeNull();
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBeNull();
    switchBrowser(new Map(), undefined, OWN);
    expect(await requestHost()).toBeNull();
    expect((await addressKnown(new Request(`http://localhost:3100/?domain=${HOST}`))).status).toBe(404);
    const logged = await AuditLog.findOne({ workspaceId: TEST_WORKSPACE_ID, action: 'site.domain_removed' }).lean();
    expect(logged).toMatchObject({ actorId: owner._id, before: { host: HOST } });
  });
});

describe('the nightly look (SIT-02)', () => {
  it('gives a connected domain up after three nights without its record, and tells its Owner twice', async () => {
    const day = new Date();
    const connectedAt = await connected(day);
    await mailQueue().obliterate({ force: true });
    const night = (n: number) => here(() => siteNightly(new Date(day.getTime() + n * DAY)));

    await night(1);
    expect(await domainOf()).toMatchObject({ status: 'active', failures: 0 });
    // The record is gone.
    pointTo(HOST, null);
    await night(2);
    expect(await domainOf()).toMatchObject({ status: 'active', failures: 1 });
    expect((await mails()).map((mail) => mail.subject)).toEqual([`${HOST} no longer points to your site`]);
    // The job of a night that is run again counts that night once.
    await night(2);
    expect(await domainOf()).toMatchObject({ status: 'active', failures: 1 });
    expect((await mails()).map((mail) => mail.subject)).toEqual([`${HOST} no longer points to your site`]);
    // A night on which the domain's own DNS gives no answer is a night without the record.
    pointTo(HOST, null, { silent: true });
    await night(3);
    expect(await domainOf()).toMatchObject({
      status: 'active',
      failures: 2,
      reason: `The DNS of ${HOST} gives no answer. Ask whoever keeps your domain’s records to look at it.`,
    });
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBe(HOST);
    // One good night starts the count again.
    pointTo(HOST, expectedOf(connectedAt?.token ?? ''));
    await night(4);
    expect(await domainOf()).toMatchObject({ status: 'active', failures: 0 });
    expect(await domainOf()).not.toHaveProperty('reason');

    pointTo(HOST, 'elsewhere.example');
    await mailQueue().obliterate({ force: true });
    await syncQueue().obliterate({ force: true });
    for (const n of [5, 6, 7]) await night(n);
    // Disconnected, it is looked for again in an hour, by one look.
    const again = new Date(day.getTime() + 7 * DAY + HOUR);
    expect(await domainOf()).toMatchObject({ status: 'waiting', failures: 0, lookAt: again });
    expect(await domainOf()).not.toHaveProperty('owed');
    expect(await looksAt()).toEqual([again.getTime()]);
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBeNull();
    expect((await mails()).map((mail) => mail.subject).sort()).toEqual([
      `${HOST} no longer points to your site`,
      `${HOST} was disconnected`,
    ]);
    switchBrowser(new Map(), undefined, OWN);
    expect(await requestHost()).toBeNull();
    const logged = await AuditLog.findOne({
      workspaceId: TEST_WORKSPACE_ID,
      action: 'site.domain_disconnected',
    }).lean();
    expect(logged).toMatchObject({ before: { host: HOST } });
  });

  it('puts right, on a good night, a workspace whose links do not name its connected domain', async () => {
    const day = new Date();
    await connected(day);
    // As two changes made in the same instant could leave it: connected, the add-on on, and no link naming the domain.
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { domain: null } });
    await here(() => siteNightly(new Date(day.getTime() + DAY)));
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBe(HOST);
    // Never without the add-on: there the domain is connected and not in use.
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { domain: null }, $pull: { modules: 'site' } });
    const domainId = String((await domainOf())?._id);
    await here(() => checkDomain({ domainId }, new Date(day.getTime() + 2 * DAY), true));
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBeNull();
  });

  it('counts the nights alone: a look somebody asks for brings no disconnection nearer', async () => {
    const connectedAt = await connected();
    await mailQueue().obliterate({ force: true });
    pointTo(HOST, null);
    for (const minutes of [1, 2, 3, 4]) await look(new Date(Date.now() + minutes * 60_000));
    expect(await domainOf()).toMatchObject({
      status: 'active',
      failures: 0,
      reason: `We have not found a record for ${HOST} yet. A new record can take up to an hour to show.`,
    });
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBe(HOST);
    expect(await mails()).toEqual([]);
    // The record is back: that is said at once.
    pointTo(HOST, expectedOf(connectedAt?.token ?? ''));
    expect(await look()).not.toHaveProperty('reason');
  });

  it('tells the Owner fourteen days and one day before the add-on’s last paid day, and on no other', async () => {
    await signInAs(await makeUser({ presets: ['owner'], platformRoles: ['superadmin'] }));
    expect(await setSitePaidUntil(form({ workspaceId: TEST_WORKSPACE_ID, paidUntil: '2027-03-15' }))).toMatchObject({
      ok: true,
    });
    const told = async (day: string) => {
      await mailQueue().obliterate({ force: true });
      await here(() => siteNightly(new Date(`${day}T04:20:00+05:30`)));
      return (await mails()).map((mail) => mail.subject);
    };
    expect(await told('2027-03-01')).toEqual(['Your own domain add-on ends in 14 days']);
    expect(await told('2027-03-14')).toEqual(['Your own domain add-on ends tomorrow']);
    expect(await told('2027-03-02')).toEqual([]);
    expect(await told('2027-03-15')).toEqual([]);
    const logged = await AuditLog.findOne({ workspaceId: TEST_WORKSPACE_ID, action: 'site.addon_paid' }).lean();
    expect(logged).toMatchObject({ support: true, before: { paidUntil: null } });
    // An empty day takes it away.
    await setSitePaidUntil(form({ workspaceId: TEST_WORKSPACE_ID, paidUntil: '' }));
    expect(await Workspace.findById(TEST_WORKSPACE_ID).lean()).not.toHaveProperty('sitePaidUntil');
  });
});

describe('looks that meet, and jobs that stop half way (SIT-02)', () => {
  const connections = () =>
    AuditLog.countDocuments({ workspaceId: TEST_WORKSPACE_ID, action: 'site.domain_connected' });

  it('runs one chain of looks for a domain, however often a look is asked for', async () => {
    await signInAs(owner);
    await addDomain(form({ host: HOST }));
    const added = await domainOf();
    const first = added?.lookAt?.getTime() ?? 0;
    // Its Owner presses Check now before the first look ran: from now on the domain waits for the look asked for.
    expect(await checkDomainNow(form({}))).toMatchObject({ ok: true });
    const asked = (await domainOf())?.lookAt?.getTime() ?? 0;
    expect(asked).toBeGreaterThan(first);
    expect(await looksAt()).toEqual([first, asked]);

    // The look queued first finds itself overtaken: it reads nothing, writes nothing and queues nothing.
    await here(() => checkDomain({ domainId: String(added?._id), at: first }, new Date()));
    expect(await domainOf()).not.toHaveProperty('checkedAt');
    expect(await looksAt()).toEqual([first, asked]);

    // The look asked for goes on, and queues the one look after it.
    const now = new Date();
    await here(() => checkDomain({ domainId: String(added?._id), at: asked }, now));
    const next = now.getTime() + 10 * 60_000;
    expect(await domainOf()).toMatchObject({ status: 'waiting', checkedAt: now, lookAt: new Date(next) });
    expect(await looksAt()).toEqual([first, asked, next]);
  });

  it('leaves a domain to the look its Owner asked for while an earlier one waited for it to answer', async () => {
    await signInAs(owner);
    await addDomain(form({ host: HOST }));
    const added = await domainOf();
    pointTo(HOST, expectedOf(added?.token ?? ''));
    dns.answering.add(HOST);
    await mailQueue().obliterate({ force: true });
    let pressed: unknown;
    dns.meanwhile = async () => {
      pressed = await checkDomainNow(form({}));
    };
    // The earlier look saw the record, and connects nothing: the domain is not as it found it any more.
    expect(await look()).toMatchObject({ status: 'issuing' });
    expect(pressed).toMatchObject({ ok: true });
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBeNull();
    expect(await mails()).toEqual([]);
    // The look asked for connects it.
    expect(await look()).toMatchObject({ status: 'active' });
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBe(HOST);
    expect(await mails()).toEqual([{ to: owner.email, subject: `${HOST} is connected` }]);
  });

  it('connects nothing that was removed while the look waited for it to answer', async () => {
    await signInAs(owner);
    await addDomain(form({ host: HOST }));
    const added = await domainOf();
    pointTo(HOST, expectedOf(added?.token ?? ''));
    dns.answering.add(HOST);
    await mailQueue().obliterate({ force: true });
    const before = await connections();
    let removed: unknown;
    dns.meanwhile = async () => {
      removed = await removeDomain(form({}));
    };
    expect(await look()).toBeNull();
    expect(removed).toMatchObject({ ok: true });
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBeNull();
    expect(await mails()).toEqual([]);
    expect(await connections()).toBe(before);
    expect((await addressKnown(new Request(`http://localhost:3100/?domain=${HOST}`))).status).toBe(404);
  });

  it('connects a domain without putting it to use, where the add-on was turned off meanwhile', async () => {
    await signInAs(owner);
    await addDomain(form({ host: HOST }));
    const added = await domainOf();
    pointTo(HOST, expectedOf(added?.token ?? ''));
    dns.answering.add(HOST);
    dns.meanwhile = () => Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'site' } });
    expect(await look()).toMatchObject({ status: 'active' });
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBeNull();
  });

  it('fails a look as it is when our own resolver answers for no name, and takes the chain up in the night', async () => {
    await signInAs(owner);
    await addDomain(form({ host: HOST }));
    const added = await domainOf();
    const waitsFor = added?.lookAt?.getTime() ?? 0;
    await syncQueue().obliterate({ force: true });
    // Nothing is said of the domain, and the look stays the one it waits for: the queue tries it again.
    dns.down = true;
    await expect(look()).rejects.toThrow('The resolver does not answer.');
    expect(await domainOf()).toMatchObject({ status: 'waiting', lookAt: new Date(waitsFor) });
    expect(await domainOf()).not.toHaveProperty('reason');
    expect(await looksAt()).toEqual([]);
    dns.down = false;
    // The queue gave the look up. A night's job within the hour leaves the domain to its look; a later one finds the
    // chain ended, and begins it again.
    await here(() => siteNightly(new Date(waitsFor + HOUR)));
    expect(await looksAt()).toEqual([]);
    const night = new Date(waitsFor + HOUR + 1);
    await here(() => siteNightly(night));
    const again = night.getTime() + 60_000;
    expect(await domainOf()).toMatchObject({ status: 'waiting', lookAt: new Date(again) });
    expect(await looksAt()).toEqual([again]);
    // The look it begins is the look the domain waits for.
    expect(await look(new Date(again))).toMatchObject({ status: 'waiting', checkedAt: new Date(again) });
  });

  it('tells of the add-on’s last paid day though the night’s look fails', async () => {
    await connected();
    await signInAs(await makeUser({ presets: ['owner'], platformRoles: ['superadmin'] }));
    await setSitePaidUntil(form({ workspaceId: TEST_WORKSPACE_ID, paidUntil: '2027-03-15' }));
    await mailQueue().obliterate({ force: true });
    dns.down = true;
    await expect(here(() => siteNightly(new Date('2027-03-01T04:20:00+05:30')))).rejects.toThrow(
      'The resolver does not answer.',
    );
    expect((await mails()).map((mail) => mail.subject)).toEqual(['Your own domain add-on ends in 14 days']);
    await setSitePaidUntil(form({ workspaceId: TEST_WORKSPACE_ID, paidUntil: '' }));
  });

  it('finishes what a connection owes, where the job that made it stopped before it had', async () => {
    await signInAs(owner);
    await addDomain(form({ host: HOST }));
    const added = await domainOf();
    pointTo(HOST, expectedOf(added?.token ?? ''));
    dns.answering.add(HOST);
    await mailQueue().obliterate({ force: true });
    // The domain is connected in one piece, and the job stops before it has told anyone.
    cache.broken = true;
    await expect(look()).rejects.toThrow('The cache does not answer.');
    const made = await domainOf();
    expect(made).toMatchObject({ status: 'active', owed: 'connected' });
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBe(HOST);
    expect(await mails()).toEqual([]);
    // The queue tries the same look again: it tells the Owner, and looks at nothing anew.
    cache.broken = false;
    const again = new Date(Date.now() + 60_000);
    await here(() => checkDomain({ domainId: String(added?._id), at: added?.lookAt?.getTime() ?? 0 }, again));
    const settled = await domainOf();
    expect(settled).not.toHaveProperty('owed');
    expect(settled?.checkedAt).toEqual(made?.checkedAt);
    expect(await mails()).toEqual([{ to: owner.email, subject: `${HOST} is connected` }]);
  });

  it('finishes what a disconnection owes, where the night’s job stopped before it had', async () => {
    const day = new Date();
    await connected(day);
    pointTo(HOST, null);
    const night = (n: number) => here(() => siteNightly(new Date(day.getTime() + n * DAY)));
    await night(1);
    await night(2);
    await Promise.all([mailQueue().obliterate({ force: true }), syncQueue().obliterate({ force: true })]);
    cache.broken = true;
    await expect(night(3)).rejects.toThrow('The cache does not answer.');
    // Disconnected in one piece: no link of the workspace names the domain, though nobody was told yet.
    expect(await domainOf()).toMatchObject({ status: 'waiting', failures: 0, owed: 'disconnected' });
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBeNull();
    expect(await mails()).toEqual([]);
    expect(await looksAt()).toEqual([]);
    // The night's job, tried again, tells its Owner and queues the look that follows, and counts nothing twice.
    cache.broken = false;
    await night(3);
    const again = day.getTime() + 3 * DAY + HOUR;
    const settled = await domainOf();
    expect(settled).toMatchObject({ status: 'waiting', failures: 0, lookAt: new Date(again) });
    expect(settled).not.toHaveProperty('owed');
    expect((await mails()).map((mail) => mail.subject)).toEqual([`${HOST} was disconnected`]);
    expect(await looksAt()).toEqual([again]);
  });
});

describe('asking for the add-on (SIT-01)', () => {
  it('is the Owner’s to ask, once a day, and tells the platform’s people', async () => {
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'site' } });
    const superadmin = await makeUser({ presets: ['owner'], platformRoles: ['superadmin'] });
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await requestSiteAddon(form({ note: '' }))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    await signInAs(owner);
    expect(await requestSiteAddon(form({ note: 'We own acme.test.' }))).toMatchObject({
      ok: true,
      data: { message: `Request sent. We will write to you at ${owner.email} within two working days.` },
    });
    expect((await getSiteSection()).requestedAt).toBeInstanceOf(Date);
    const sent = (await mails()).filter((mail) => mail.to === superadmin.email);
    expect(sent.map((mail) => mail.subject)).toEqual([expect.stringMatching(/ asks for its own domain$/)]);
    expect(await requestSiteAddon(form({ note: '' }))).toMatchObject({ ok: false, code: 'RATE_LIMITED' });

    // Turning it on answers the request, and a workspace that has it cannot ask for it.
    await signInAs(superadmin);
    await platformSetModules(form({ workspaceId: TEST_WORKSPACE_ID, 'modules[]': WITH_SITE }));
    expect(await Workspace.findById(TEST_WORKSPACE_ID).lean()).not.toHaveProperty('siteRequestedAt');
    await signInAs(owner);
    expect((await getSiteSection()).requestedAt).toBeNull();
    expect(await requestSiteAddon(form({ note: '' }))).toMatchObject({ ok: false, code: 'CONFLICT' });
  });
});

describe('the platform’s side of the add-on (SIT-01)', () => {
  it('names a price a year, which a workspace that asks then reads', async () => {
    await PlatformSetting.deleteOne({ _id: 'addon' });
    await signInAs(owner);
    expect(await saveAddonPrice(form({ price: '2999' }))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect((await getSiteSection()).price).toBeNull();

    const superadmin = await makeUser({ presets: ['owner'], platformRoles: ['superadmin'] });
    await signInAs(superadmin);
    const refused = 'Enter a price from 1 to 10,00,000 rupees, or leave it empty.';
    for (const typed of ['two thousand', '0.50', '1000000.01', '-5']) {
      expect(await saveAddonPrice(form({ price: typed }))).toMatchObject({
        ok: false,
        code: 'VALIDATION',
        fieldErrors: { price: [refused] },
      });
    }
    expect(await PlatformSetting.findById('addon').lean()).toBeNull();
    expect(await saveAddonPrice(form({ price: '2,999' }))).toMatchObject({ ok: true });
    expect((await PlatformSetting.findById('addon').lean())?.value).toEqual({ price: 299_900 });
    await signInAs(owner);
    expect((await getSiteSection()).price).toBe(299_900);

    // An empty box takes the price away.
    await signInAs(superadmin);
    expect(await saveAddonPrice(form({ price: '' }))).toMatchObject({ ok: true });
    expect((await PlatformSetting.findById('addon').lean())?.value).toEqual({ price: null });
  });

  it('lists who asked for it, and whose paid day is near or over', async () => {
    await signInAs(await makeUser({ presets: ['owner'], platformRoles: ['superadmin'] }));
    const today = istDateToDate(istDayKey(new Date()));
    const day = (n: number) => new Date(today.getTime() + n * DAY);
    const paidUntil = (on: Date) => Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { sitePaidUntil: on } });
    const listed = async (addon: 'asked' | 'ending') =>
      (await listWorkspaces({ addon, page: 1 })).rows.map((row) => row.id);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $unset: { siteRequestedAt: 1 } });
    await paidUntil(day(30));
    await Workspace.updateOne(
      { _id: other.id },
      { $set: { siteRequestedAt: day(-1) }, $pull: { modules: 'site' }, $unset: { sitePaidUntil: 1 } },
    );
    expect(await listed('asked')).toEqual([other.id]);
    expect(await listed('ending')).toEqual([TEST_WORKSPACE_ID]);
    expect((await listWorkspaces({ addon: 'asked', page: 1 })).rows[0]?.addon).toEqual({
      askedAt: day(-1),
      paidUntil: null,
    });

    // Thirty-one days off is not near yet. A day that is over stays listed until the add-on is turned off.
    await paidUntil(day(31));
    expect(await listed('ending')).toEqual([]);
    await paidUntil(day(-3));
    expect(await listed('ending')).toEqual([TEST_WORKSPACE_ID]);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'site' } });
    expect(await listed('ending')).toEqual([]);
  });

  it('shows the console what a workspace paid and connected, with the note in its activity log', async () => {
    await connected();
    await signInAs(await makeUser({ presets: ['owner'], platformRoles: ['superadmin'] }));
    const paid = { workspaceId: TEST_WORKSPACE_ID, paidUntil: '2027-12-31', note: 'Invoice 14, by bank transfer' };
    expect(await setSitePaidUntil(form(paid))).toMatchObject({ ok: true });
    expect(await getWorkspace(TEST_WORKSPACE_ID)).toMatchObject({
      addon: { askedAt: null, paidUntil: istDateToDate('2027-12-31') },
      ownDomain: { host: HOST, status: 'active' },
    });
    expect(await getWorkspace(other.id)).toMatchObject({ ownDomain: null });
    const logged = await AuditLog.findOne({ workspaceId: TEST_WORKSPACE_ID, action: 'site.addon_paid' })
      .sort({ _id: -1 })
      .lean();
    expect(logged).toMatchObject({
      support: true,
      after: { paidUntil: istDateToDate('2027-12-31'), note: 'Invoice 14, by bank transfer' },
    });
  });
});

describe('the landing page (SIT-04)', () => {
  const picture = (workspaceId: string, purpose: 'site-picture' | 'workspace-logo' = 'site-picture') =>
    buildKey(workspaceId, purpose, workspaceId, String(owner._id), crypto.randomUUID(), 'image/jpeg');
  const onSale = (title: string, day: string, work: typeof here = here) =>
    work(() =>
      Listing.create({
        itemId: newId(),
        slug: title.toLowerCase(),
        title,
        price: 49_900,
        status: 'published',
        publishedAt: new Date(day),
      }),
    );
  const pictureAt = (host: string, id: string) => {
    switchBrowser(new Map(), undefined, host);
    return sitePictureRoute(new Request(`http://${host}/api/address/picture/${id}`), {
      params: Promise.resolve({ id }),
    });
  };
  const fileFor = (key: string) =>
    download(new Request(`http://${MAIN_HOST}/api/files/${key}`), { params: Promise.resolve({ key: key.split('/') }) });

  beforeEach(async () => {
    for (const work of [here, there]) {
      await work(() => Promise.all([Site.deleteMany({}), Listing.deleteMany({}), Review.deleteMany({})]));
    }
    await forget('site-save', String(owner._id), 60_000);
  });

  it('opens on the page a workspace starts from, and keeps each change as a draft nobody else sees', async () => {
    const older = await onSale('Mechanics', '2027-01-01');
    const newer = await onSale('Optics', '2027-01-02');
    await signInAs(owner);
    const start = await getSiteEditor();
    expect(start).toMatchObject({
      on: false,
      publishedAt: null,
      changed: true,
      workspace: { logoKey: null },
      url: `http://${addressHost(slug)}/`,
    });
    expect(start.config.sections.courses).toMatchObject({
      on: true,
      listingIds: [String(newer._id), String(older._id)],
    });
    expect(start.chosen).toEqual([
      { id: String(newer._id), title: 'Optics', onSale: true },
      { id: String(older._id), title: 'Mechanics', onSale: true },
    ]);
    // Opening it writes nothing.
    expect(await here(() => Site.countDocuments({}))).toBe(0);

    const draft = structuredClone(start.config);
    draft.sections.welcome.headline = 'Physics, slowly';
    draft.sections.about = {
      on: true,
      heading: 'About us',
      text: 'Small batches.',
      picture: picture(TEST_WORKSPACE_ID),
    };
    expect(await saveSiteDraft(draft)).toMatchObject({ ok: true });
    expect((await getSiteEditor()).config).toEqual(draft);
    expect(await here(() => Site.findOne({}).lean())).toMatchObject({
      on: false,
      published: null,
      updatedBy: owner._id,
    });
    // A draft is nobody's page.
    expect(await getPublishedSite(slug)).toBeNull();
    // One taken off sale stays on the draft's list, and says so.
    await here(() => Listing.updateOne({ _id: older._id }, { $set: { status: 'draft' } }));
    expect((await getSiteEditor()).chosen[1]).toEqual({ id: String(older._id), title: 'Mechanics', onSale: false });
  });

  it('takes nothing that is not the workspace’s own, and nothing from who may not build the page', async () => {
    const theirs = await onSale('Chemistry', '2027-01-01', there);
    await signInAs(owner);
    const { config } = await getSiteEditor();
    const with_ = (change: (draft: typeof config) => void) => {
      const draft = structuredClone(config);
      change(draft);
      return saveSiteDraft(draft);
    };
    // A picture of another workspace, a file that is no picture of a site, a page on sale elsewhere.
    expect(await with_((d) => (d.sections.welcome.picture = picture(other.id)))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      message: 'Choose the picture again.',
    });
    expect(await with_((d) => (d.seo.picture = picture(TEST_WORKSPACE_ID, 'workspace-logo')))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
    });
    expect(await with_((d) => (d.sections.courses.listingIds = [String(theirs._id)]))).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      message: 'Choose from what you have on sale.',
    });
    // What no page may hold is refused before anything is read.
    expect(await with_((d) => (d.order = ['welcome', 'courses']))).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await here(() => Site.countDocuments({}))).toBe(0);

    // A page left open while its person went to another workspace writes nothing there: each call says where it was
    // opened.
    const elsewhere = {
      ok: false,
      code: 'CONFLICT',
      message: 'This page belongs to another workspace. Reload it to continue.',
    };
    expect(await saveSiteDraft({ ...config, [TAB_WORKSPACE]: other.id })).toMatchObject(elsewhere);
    expect(await publishSite({ [TAB_WORKSPACE]: other.id })).toMatchObject(elsewhere);
    expect(await takeSiteOffline({ [TAB_WORKSPACE]: other.id })).toMatchObject(elsewhere);
    expect(await here(() => Site.countDocuments({}))).toBe(0);
    expect(await saveSiteDraft({ ...config, [TAB_WORKSPACE]: TEST_WORKSPACE_ID })).toMatchObject({ ok: true });
    await here(() => Site.deleteMany({}));

    // A teacher may not build it; where the workspace has no add-on it does not exist.
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await saveSiteDraft(config)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await publishSite({})).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await takeSiteOffline({})).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'site' } });
    await signInAs(owner);
    expect(await saveSiteDraft(config)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await publishSite({})).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('publishes with nothing typed, shows the page at the address and the domain, and takes it offline again', async () => {
    const older = await onSale('Mechanics', '2027-01-01');
    const newer = await onSale('Optics', '2027-01-02');
    await signInAs(owner);
    expect(await publishSite({})).toMatchObject({ ok: true });
    const site = await here(() => Site.findOne({}).lean());
    expect(site).toMatchObject({ on: true, updatedBy: owner._id });
    expect(site?.published).toEqual(site?.draft);
    expect(await AuditLog.findOne({ action: 'site.published', entityId: TEST_WORKSPACE_ID }).lean()).toMatchObject({
      actorId: owner._id,
    });
    const shown = await getPublishedSite(slug);
    expect(shown?.workspace).toMatchObject({ id: TEST_WORKSPACE_ID, slug, domain: null });
    expect(shown?.config.sections.welcome).toMatchObject({ on: true, button: 'See courses' });
    expect(shown?.cards.map((card) => card.title)).toEqual(['Optics', 'Mechanics']);
    expect(shown?.reviews).toEqual([]);
    expect(await getSiteEditor()).toMatchObject({ on: true, changed: false, publishedAt: site?.publishedAt });

    // A change is a draft until it is published: the page keeps its order meanwhile.
    const draft = structuredClone((await getSiteEditor()).config);
    draft.sections.courses.listingIds = [String(older._id), String(newer._id)];
    draft.sections.reviews.on = true;
    expect(await saveSiteDraft(draft)).toMatchObject({ ok: true });
    expect(await getSiteEditor()).toMatchObject({ on: true, changed: true });
    expect((await getPublishedSite(slug))?.cards.map((card) => card.title)).toEqual(['Optics', 'Mechanics']);
    expect(await publishSite({})).toMatchObject({ ok: true });
    expect((await getPublishedSite(slug))?.cards.map((card) => card.title)).toEqual(['Mechanics', 'Optics']);

    // Its Reviews section: the newest of four or five stars of the pages shown, and none that is held.
    const buyer = { userId: newId(), orderId: newId() };
    await here(() =>
      Review.create([
        { ...buyer, listingId: older._id, name: 'Meera', rating: 5, text: 'Clear.', postedAt: new Date('2027-01-03') },
        { ...buyer, userId: newId(), listingId: newer._id, name: 'Kabir', rating: 3, postedAt: new Date('2027-01-04') },
        { ...buyer, userId: newId(), listingId: newer._id, name: 'Tara', rating: 4, postedAt: new Date('2027-01-05') },
        {
          ...buyer,
          userId: newId(),
          listingId: older._id,
          name: 'Anil',
          rating: 5,
          status: 'held',
          postedAt: new Date(),
        },
      ]),
    );
    expect((await getPublishedSite(slug))?.reviews.map((review) => review.name)).toEqual(['Tara', 'Meera']);
    // A page taken off sale is no longer shown, and its reviews go with it.
    await here(() => Listing.updateOne({ _id: older._id }, { $set: { status: 'removed' } }));
    const after = await getPublishedSite(slug);
    expect(after?.cards.map((card) => card.title)).toEqual(['Optics']);
    expect(after?.reviews.map((review) => review.name)).toEqual(['Tara']);

    // At the workspace's own domain the same page, with its links on the domain.
    await connected();
    expect((await getPublishedSite(HOST))?.workspace).toMatchObject({ id: TEST_WORKSPACE_ID, domain: HOST });
    expect((await getSiteEditor()).url).toBe(`http://${OWN}/`);

    expect(await takeSiteOffline({})).toMatchObject({ ok: true });
    expect(await getPublishedSite(slug)).toBeNull();
    expect(await getPublishedSite(HOST)).toBeNull();
    expect(await AuditLog.exists({ action: 'site.unpublished', entityId: TEST_WORKSPACE_ID })).not.toBeNull();
    expect(await getSiteEditor()).toMatchObject({ on: false, changed: true });
    expect(await takeSiteOffline({})).toMatchObject({ ok: false, code: 'CONFLICT' });
  });

  it('shows no page of a workspace without the add-on or that is suspended, and each workspace its own', async () => {
    await signInAs(owner);
    expect(await publishSite({})).toMatchObject({ ok: true });
    expect((await getPublishedSite(slug))?.config.sections.welcome.button).toBe('Sign in');
    // The other workspace has published none, and then its own.
    expect(await getPublishedSite(other.slug)).toBeNull();
    await there(() =>
      Site.create({
        draft: { ...defaultSiteConfig('Ravi Chemistry', []), template: 'bold' },
        published: { ...defaultSiteConfig('Ravi Chemistry', []), template: 'bold' },
        on: true,
        updatedBy: otherOwner._id,
      }),
    );
    expect((await getPublishedSite(other.slug))?.config.template).toBe('bold');
    expect((await getPublishedSite(slug))?.config.template).toBe('simple');
    expect((await getSiteEditor()).config.template).toBe('simple');

    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'site' } });
    expect(await getPublishedSite(slug)).toBeNull();
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: WITH_SITE, status: 'suspended' } });
    expect(await getPublishedSite(slug)).toBeNull();
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { status: 'active' } });
    expect(await getPublishedSite(slug)).not.toBeNull();
    expect(await getPublishedSite('nobody-here')).toBeNull();
  });

  it('forgets the kept page of a workspace that sells nothing the moment it is suspended or restored', async () => {
    await signInAs(owner);
    expect(await publishSite({})).toMatchObject({ ok: true });
    const tag = `store:ws:${TEST_WORKSPACE_ID}`;
    await signInAs(await makeUser({ presets: ['owner'], platformRoles: ['superadmin'] }));
    try {
      cache.expired.length = 0;
      expect(
        await platformSuspend(
          form({ workspaceId: TEST_WORKSPACE_ID, reason: 'A report to look into.', students: 'keep' }),
        ),
      ).toMatchObject({ ok: true });
      // Nothing of it is on sale, so no listing changed: the page's own tag goes all the same.
      expect(cache.expired).toContain(tag);
      expect(await getPublishedSite(slug)).toBeNull();
      cache.expired.length = 0;
      expect(await platformRestore(form({ workspaceId: TEST_WORKSPACE_ID }))).toMatchObject({ ok: true });
      expect(cache.expired).toContain(tag);
      expect(await getPublishedSite(slug)).not.toBeNull();
    } finally {
      await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { status: 'active' } });
    }
  });

  it('serves a published page’s pictures to anyone at its address, and a draft’s to its builder alone', async () => {
    await signInAs(owner);
    // Whoever builds the page may send a picture for it; nobody else, and for no other workspace.
    const ask = { purpose: 'site-picture', fileName: 'hall.jpg', contentType: 'image/jpeg', size: 90_000 } as const;
    expect(await createUpload({ ...ask, contextId: TEST_WORKSPACE_ID })).toMatchObject({ ok: true });
    expect(await createUpload({ ...ask, contextId: other.id })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    const teacher = await makeUser({ presets: ['teacher'] });
    await signInAs(teacher);
    expect(await createUpload({ ...ask, contextId: TEST_WORKSPACE_ID })).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });

    await signInAs(owner);
    const key = picture(TEST_WORKSPACE_ID);
    const id = fileUuid(key);
    const draft = structuredClone((await getSiteEditor()).config);
    draft.sections.welcome.picture = key;
    expect(await saveSiteDraft(draft)).toMatchObject({ ok: true });
    // In a draft: its builder sees it in the editor, and nobody gets it by the page's route.
    expect((await fileFor(key)).status).toBe(302);
    await signInAs(teacher);
    expect((await fileFor(key)).status).toBe(404);
    expect(await sitePictureAt(slug, id)).toBeNull();
    expect((await pictureAt(addressHost(slug), id)).status).toBe(404);

    await signInAs(owner);
    expect(await publishSite({})).toMatchObject({ ok: true });
    expect(await sitePictureAt(slug, id)).toBe(key);
    const served = await pictureAt(addressHost(slug), id);
    expect(served.status).toBe(302);
    expect(served.headers.get('location')).toContain(id);
    expect(served.headers.get('cache-control')).toBe('public, max-age=300');
    // Not at another workspace's address, not at the main site, and no other file by a made-up id.
    expect((await pictureAt(addressHost(other.slug), id)).status).toBe(404);
    expect((await pictureAt(MAIN_HOST, id)).status).toBe(404);
    expect((await pictureAt(addressHost(slug), crypto.randomUUID())).status).toBe(404);
    // Offline, its pictures are nobody's again.
    await signInAs(owner);
    expect(await takeSiteOffline({})).toMatchObject({ ok: true });
    expect((await pictureAt(addressHost(slug), id)).status).toBe(404);
  });
});
