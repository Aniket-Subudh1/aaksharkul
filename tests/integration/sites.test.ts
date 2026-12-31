import type { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// What the public DNS says of each name, and which names answer as our site: both are set by each test.
const dns = vi.hoisted(() => ({
  records: new Map<string, { cname: string | null; addresses: number; main: boolean }>(),
  answering: new Set<string>(),
}));
vi.mock('@/lib/integrations/dns', () => ({
  lookupDomain: async (host: string) => dns.records.get(host) ?? { cname: null, addresses: 0, main: false },
  domainAnswers: async (address: string) => dns.answering.has(new URL(address).hostname),
}));

import { GET as hopFinish } from '@/app/(auth)/hop/finish/route';
import { GET as hopIssue } from '@/app/(auth)/hop/issue/route';
import { GET as hopStart } from '@/app/(auth)/hop/route';
import { addDomain, checkDomainNow, removeDomain, requestSiteAddon } from '@/app/(app)/settings/site-actions';
import { platformSetModules, setSitePaidUntil } from '@/app/(platform)/platform/actions';
import { saveAddonPrice } from '@/app/(platform)/platform/selling/actions';
import { GET as addressKnown } from '@/app/api/address/known/route';
import { POST as beacon } from '@/app/api/beacon/route';
import { workspaceUrl } from '@/lib/auth/address';
import { hostSchool, leadsToAddress, requestHost, schoolOf } from '@/lib/auth/host';
import { getViewer, signIn, signInAt } from '@/lib/auth/session';
import { getWorkspace, listWorkspaces } from '@/lib/data/platform';
import { getSiteSection } from '@/lib/data/sites';
import { getSitemap, getWorkspaceStore, marketLink } from '@/lib/data/store-public';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { AuditLog } from '@/lib/models/audit-log';
import { Listing } from '@/lib/models/listing';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { SiteDomain } from '@/lib/models/site-domain';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue, syncQueue } from '@/lib/queue';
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
let otherOwner: { _id: Types.ObjectId; sessionVersion: number };

const here = <T>(work: () => Promise<T>) => withWorkspace(TEST_WORKSPACE_ID, work);
const there = <T>(work: () => Promise<T>) => withWorkspace(other.id, work);
const domainOf = (work: typeof here = here) => work(() => SiteDomain.findOne({}).lean());
const expectedOf = (token: string) => `${token}.connect.localhost`;
const pointTo = (host: string, cname: string | null, more: { addresses?: number; main?: boolean } = {}) =>
  dns.records.set(host, { cname, addresses: more.addresses ?? (cname ? 1 : 0), main: more.main ?? false });
const look = async (now = new Date(), work: typeof here = here) => {
  const domain = await domainOf(work);
  await work(() => checkDomain({ domainId: String(domain?._id) }, now));
  return domainOf(work);
};
const mails = async () =>
  (await mailQueue().getJobs(['waiting', 'prioritized', 'delayed'])).map((job) => ({
    to: 'to' in job.data ? job.data.to : null,
    subject: 'subject' in job.data ? job.data.subject : null,
  }));
const lookQueued = async () =>
  (await syncQueue().getJobs(['waiting', 'delayed'])).filter((job) => job.name === 'checkDomain');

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
  await here(() => SiteDomain.deleteMany({}));
  await there(() => SiteDomain.deleteMany({}));
  await Workspace.updateMany(
    { _id: { $in: [TEST_WORKSPACE_ID, other.id] } },
    { $set: { domain: null, modules: WITH_SITE } },
  );
  await Promise.all([mailQueue().obliterate({ force: true }), syncQueue().obliterate({ force: true })]);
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
    expect((await lookQueued()).map((job) => job.data)).toEqual([
      { domainId: String(domain?._id), workspaceId: TEST_WORKSPACE_ID },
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

    expect(await look()).toMatchObject({
      status: 'waiting',
      reason: `We have not found a record for ${HOST} yet. A new record can take up to an hour to show.`,
    });
    // In the first hour the next look is ten minutes away.
    const [next] = await lookQueued();
    expect(next?.opts.delay).toBe(10 * 60_000);

    pointTo(HOST, 'old.host.example');
    expect((await look())?.reason).toBe(`${HOST} points to old.host.example, not to ${expected}.`);
    pointTo(HOST, null, { addresses: 2, main: true });
    expect((await look())?.reason).toBe(
      `${HOST} is the main name of the domain. Use a name under it, like www.${HOST}.`,
    );
    pointTo(HOST, null, { addresses: 2 });
    expect((await look())?.reason).toMatch(/has an address of its own, not the record we asked for/);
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
    expect((await lookQueued()).map((job) => job.opts.delay)).toEqual([2 * 60_000]);
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBeNull();

    dns.answering.add(HOST);
    const now = new Date(seen.getTime() + 2 * 60_000);
    expect(await look(now)).toMatchObject({ status: 'active', activeAt: now, failures: 0 });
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

    // Turned on again, its Owner is told, and the domain serves as before.
    await mailQueue().obliterate({ force: true });
    await signInAs(await makeUser({ presets: ['owner'], platformRoles: ['superadmin'] }));
    await platformSetModules(form({ workspaceId: TEST_WORKSPACE_ID, 'modules[]': WITH_SITE }));
    expect((await mails()).map((mail) => mail.subject)).toEqual([
      expect.stringMatching(/^Your own domain and site are ready for /),
    ]);
    switchBrowser(new Map(), undefined, OWN);
    expect(await requestHost()).toEqual({ host: HOST, kind: { at: 'address', slug } });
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
    await night(3);
    expect(await domainOf()).toMatchObject({ status: 'active', failures: 2 });
    expect((await Workspace.findById(TEST_WORKSPACE_ID).lean())?.domain).toBe(HOST);
    // One good night starts the count again.
    pointTo(HOST, expectedOf(connectedAt?.token ?? ''));
    await night(4);
    expect(await domainOf()).toMatchObject({ status: 'active', failures: 0 });
    expect(await domainOf()).not.toHaveProperty('reason');

    pointTo(HOST, 'elsewhere.example');
    await mailQueue().obliterate({ force: true });
    for (const n of [5, 6, 7]) await night(n);
    expect(await domainOf()).toMatchObject({ status: 'waiting', failures: 0 });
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
