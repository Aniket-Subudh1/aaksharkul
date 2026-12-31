import mongoose, { type Types, type UpdateQuery } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { cacheTags, expireTags } from '@/lib/cache-tags';
import { isDuplicateKey } from '@/lib/db';
import { siteEmail } from '@/lib/domain/email-templates';
import { addressUrl, ownUrl } from '@/lib/domain/hosts';
import {
  addonReminder,
  connectName,
  nextDomainState,
  nextLookMs,
  recordFound,
  recordProblem,
} from '@/lib/domain/sites';
import { istDayKey } from '@/lib/domain/time';
import { env } from '@/lib/env';
import { formatDate } from '@/lib/format';
import { domainAnswers, lookupDomain } from '@/lib/integrations/dns';
import { SiteDomain, type SiteDomainDoc } from '@/lib/models/site-domain';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue, queueCheckDomain } from '@/lib/queue';
import type { CheckDomainJob } from '@/lib/schemas/jobs';
import { SITE_LIMITS, type DomainOwed } from '@/lib/schemas/sites';
import { workspaceInScope } from '@/lib/tenancy';

// M25 (SIT-01, SIT-02): the looks at a workspace's own domain. A new one waits for its record at the domain's provider,
// is then opened once so that our server has its certificate, and is connected. A connected one is looked at each
// night, and given up after three nights without its record. Each run is inside the domain's workspace.
//
// A look reads the DNS and may wait for the domain to answer, and its Owner may remove the domain or ask for a look
// meanwhile. So every write of a look names how the domain stood when the look read it, and one that finds it changed
// stops there: nothing is connected that was removed, and one chain of looks runs for a domain, not one for each press
// of Check now.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
type Domain = SiteDomainDoc & { _id: Types.ObjectId };
type Words = { subject: string; heading: string; said: string; then?: string; button: string; link?: string };
type Place = { name: string; slug: string };

// The domain as this look found it: removed, connected, given up or looked at anew since, it is not this any more.
const asFound = (domain: Domain) => ({
  _id: domain._id,
  status: domain.status,
  lookAt: domain.lookAt ?? { $exists: false },
});

// A note to the workspace's Owner, once a day at most for each kind.
async function tell(kind: string, words: (workspace: Place) => Words, now: Date): Promise<void> {
  const workspaceId = await workspaceInScope();
  const workspace = await Workspace.findById(workspaceId, { name: 1, slug: 1, ownerId: 1 }).lean();
  const owner = workspace && (await User.findById(workspace.ownerId, { name: 1, email: 1 }).lean());
  if (!workspace || !owner?.email) return;
  // Its Owner works on the main site: the link enters the workspace first, then opens its section of Settings.
  const settings = new URL(`/settings?section=site&w=${workspace.slug}`, env().APP_URL).href;
  const { link = settings, ...mail } = words(workspace);
  await mailQueue().add('send', siteEmail({ to: owner.email, name: owner.name, link, ...mail }), {
    jobId: `mail-site-${kind}-${workspaceId}-${istDayKey(now)}`,
  });
}

// What its Owner is told of each change.
const NOTICE: Record<DomainOwed, (domain: Domain) => (workspace: Place) => Words> = {
  connected:
    ({ host }) =>
    ({ name }) => ({
      subject: `${host} is connected`,
      heading: 'Your domain is connected',
      said: `${host} now opens ${name}. Your students sign in there, and the links we send them lead there.`,
      then: 'Your earlier address goes on working: it leads to your domain.',
      button: 'Open your domain',
      link: ownUrl(host, '/', env().APP_URL),
    }),
  failing:
    ({ host, reason }) =>
    ({ slug }) => {
      const { APP_URL, SITE_DOMAIN } = env();
      const address = new URL(addressUrl(slug, '/', APP_URL, SITE_DOMAIN)).host;
      return {
        subject: `${host} no longer points to your site`,
        heading: 'Your domain needs a look',
        said: reason ?? `${host} no longer points to your site.`,
        then: `We look again each night. After ${SITE_LIMITS.nights} nights without the record we disconnect ${host}, and ${address} serves by itself again.`,
        button: 'Open Settings',
      };
    },
  disconnected:
    ({ host }) =>
    () => ({
      subject: `${host} was disconnected`,
      heading: 'Your domain was disconnected',
      said: `For ${SITE_LIMITS.nights} nights ${host} did not point to your site, so we disconnected it. Your address works as before.`,
      then: 'To connect it again, put the record back at your domain provider. We keep looking for it for three days.',
      button: 'Open Settings',
    }),
  failed:
    ({ host, reason }) =>
    () => ({
      subject: `We could not connect ${host}`,
      heading: 'Your domain is not connected',
      said: reason ?? `We could not connect ${host}.`,
      then: 'Check the record at your domain provider, then press Check now in Settings.',
      button: 'Open Settings',
    }),
};

// What a change of a domain's state owes: the kept reads forget the domain, a disconnected one is looked for again, and
// its Owner is told. The change names it on the domain (`owed`) in its own write, and it is done here: after the change,
// or by the next job to find it there when that one stopped first. Each part can be done twice.
async function settle(domain: Domain, now: Date): Promise<void> {
  const { host, owed } = domain;
  if (!owed) return;
  if (owed === 'connected' || owed === 'disconnected') {
    await expireTags([cacheTags.siteHost(host), cacheTags.storeWorkspace(String(domain.workspaceId))]);
  }
  if (owed === 'disconnected' && domain.lookAt) await queueCheckDomain(String(domain._id), domain.lookAt);
  await tell(owed, NOTICE[owed](domain), now);
  await SiteDomain.updateOne({ _id: domain._id, owed }, { $unset: { owed: 1 } });
}

// The next look of the chain, at `at`: queued, then named on the domain as the one look it waits for, with what this
// look found. Queued first: a job that stops between the two is tried again as the look the domain still waits for, and
// the look that was queued for nothing finds itself overtaken. So `at` is never now: a look that began before the
// domain named it would take itself for overtaken.
async function lookAgain(domain: Domain, at: Date, found: UpdateQuery<SiteDomainDoc> = {}): Promise<void> {
  await queueCheckDomain(String(domain._id), at);
  await SiteDomain.updateOne(asFound(domain), { ...found, $set: { ...found.$set, lookAt: at } });
}

// A domain that could not be connected is given up, and its Owner told why.
async function giveUp(domain: Domain, reason: string, now: Date): Promise<void> {
  const written = await SiteDomain.updateOne(asFound(domain), {
    $set: { status: 'failed', reason, checkedAt: now, owed: 'failed' },
    $unset: { lookAt: 1 },
  });
  if (written.matchedCount > 0) await settle({ ...domain, reason, owed: 'failed' }, now);
}

// The record is right and the domain answers as our site: it is the workspace's from here. One transaction, so that the
// workspace's links never name a domain that is not connected.
async function connect(domain: Domain, now: Date): Promise<void> {
  const { host } = domain;
  const workspaceId = String(domain.workspaceId);
  let connected = false;
  try {
    await mongoose.connection.transaction(async (session) => {
      const written = await SiteDomain.updateOne(
        asFound(domain),
        {
          $set: { status: 'active', activeAt: now, checkedAt: now, failures: 0, owed: 'connected' },
          $unset: { reason: 1, lookAt: 1, nightOn: 1 },
        },
        { session },
      );
      connected = written.matchedCount > 0;
      if (!connected) return;
      // Only with the add-on on: turned off meanwhile, the domain is connected and not in use.
      await Workspace.updateOne({ _id: workspaceId, modules: 'site' }, { $set: { domain: host } }, { session });
      await writeAudit(
        {
          actorId: String(domain.createdBy),
          action: 'site.domain_connected',
          entity: 'workspace',
          entityId: workspaceId,
          after: { host },
        },
        session,
      );
    });
  } catch (error) {
    // Another workspace had the same name connected a moment earlier.
    if (!isDuplicateKey(error)) throw error;
    return giveUp(domain, `${host} is connected to another workspace already.`, now);
  }
  if (connected) await settle({ ...domain, owed: 'connected' }, now);
}

// A connected domain after a night's look: its record is there, or one more night has gone without it. A night is
// counted once: the job of a night that is run again finds it counted.
async function afterNight(domain: Domain, problem: string | null, now: Date): Promise<void> {
  const night = istDayKey(now);
  if (domain.nightOn === night) return;
  const uncounted = { _id: domain._id, status: 'active' as const, nightOn: { $ne: night } };
  if (problem === null) {
    await SiteDomain.updateOne(uncounted, {
      $set: { failures: 0, checkedAt: now, nightOn: night },
      $unset: { reason: 1 },
    });
    // With the add-on, the workspace's links name its connected domain. The add-on turned on in the very instant the
    // domain was connected could leave each change waiting for the other: a good night puts that right.
    const named = await Workspace.updateOne(
      { _id: domain.workspaceId, modules: 'site', domain: { $ne: domain.host } },
      { $set: { domain: domain.host } },
    );
    if (named.modifiedCount > 0) {
      await expireTags([cacheTags.siteHost(domain.host), cacheTags.storeWorkspace(String(domain.workspaceId))]);
    }
    return;
  }
  const next = nextDomainState(domain.failures, false);
  if (next.status === 'active') {
    // Its Owner is told on the first of the nights.
    const first = next.failures === 1;
    const written = await SiteDomain.updateOne(uncounted, {
      $set: {
        failures: next.failures,
        checkedAt: now,
        reason: problem,
        nightOn: night,
        ...(first && { owed: 'failing' as const }),
      },
    });
    if (first && written.matchedCount > 0) await settle({ ...domain, reason: problem, owed: 'failing' }, now);
    return;
  }
  const { host } = domain;
  const workspaceId = String(domain.workspaceId);
  const at = new Date(now.getTime() + HOUR);
  let gone = false;
  await mongoose.connection.transaction(async (session) => {
    const written = await SiteDomain.updateOne(
      uncounted,
      {
        $set: {
          status: 'waiting',
          failures: 0,
          checkedAt: now,
          waitingSince: now,
          reason: problem,
          nightOn: night,
          lookAt: at,
          owed: 'disconnected',
        },
        $unset: { seenAt: 1 },
      },
      { session },
    );
    gone = written.matchedCount > 0;
    if (!gone) return;
    await Workspace.updateOne({ _id: workspaceId, domain: host }, { $set: { domain: null } }, { session });
    await writeAudit(
      {
        actorId: String(domain.createdBy),
        action: 'site.domain_disconnected',
        entity: 'workspace',
        entityId: workspaceId,
        before: { host },
      },
      session,
    );
  });
  if (gone) await settle({ ...domain, lookAt: at, owed: 'disconnected' }, now);
}

// `at`: the moment this look was queued for. A domain waits for one look at a time (`lookAt`): a look queued for another
// moment was overtaken, by Check now or by the look after it, and does nothing. `night`: the look of each night, which
// alone counts towards giving a connected domain up; a look somebody asked for brings good news at once (the record is
// back), and never a disconnection nearer.
export async function checkDomain({ domainId, at }: CheckDomainJob, now: Date, night = false): Promise<void> {
  const domain = await SiteDomain.findById(domainId).lean();
  if (!domain) return;
  await settle(domain, now);
  if (domain.status === 'failed') return;
  if (!night && at !== undefined && domain.lookAt?.getTime() !== at) return;
  const { APP_URL, SITE_DOMAIN } = env();
  const expected = connectName(domain.token, SITE_DOMAIN);
  const found = recordFound(await lookupDomain(domain.host, expected), expected);
  const problem = recordProblem(domain.host, expected, found);
  if (domain.status === 'active') {
    if (night) return afterNight(domain, problem, now);
    await SiteDomain.updateOne(
      { _id: domain._id, status: 'active' },
      problem === null
        ? { $set: { failures: 0, checkedAt: now }, $unset: { reason: 1, lookAt: 1 } }
        : { $set: { checkedAt: now, reason: problem }, $unset: { lookAt: 1 } },
    );
    return;
  }
  if (problem !== null) {
    const next = nextLookMs(now.getTime() - domain.waitingSince.getTime());
    if (next === null) {
      // After days of looking, "it can take an hour to show" is no longer what there is to say.
      const days = SITE_LIMITS.waitHours / 24;
      const reason = found.kind === 'none' ? `We found no record for ${domain.host} in ${days} days.` : problem;
      return giveUp(domain, reason, now);
    }
    return lookAgain(domain, new Date(now.getTime() + next), {
      $set: { status: 'waiting', reason: problem, checkedAt: now },
      $unset: { seenAt: 1 },
    });
  }
  // The record is right. From here our server may fetch the domain's certificate, which the first ask of it does.
  const seenAt = domain.seenAt ?? now;
  const issuing = await SiteDomain.updateOne(asFound(domain), {
    $set: { status: 'issuing', seenAt, checkedAt: now },
    $unset: { reason: 1 },
  });
  if (issuing.matchedCount === 0) return;
  const seen: Domain = { ...domain, status: 'issuing', seenAt };
  if (await domainAnswers(ownUrl(domain.host, '/api/health', APP_URL))) return connect(seen, now);
  if (now.getTime() - seenAt.getTime() >= SITE_LIMITS.issueHours * HOUR) {
    return giveUp(seen, `We could not get a secure certificate for ${domain.host}.`, now);
  }
  await lookAgain(seen, new Date(now.getTime() + 2 * MINUTE));
}

// Each night, in every workspace with the add-on. Its Owner is told when the add-on's last paid day is near: first, so
// that a look that fails costs nobody that word. Then its domain: a connected one is looked at again, and a chain of
// looks that ended without an answer (a resolver of ours that was silent for a quarter of an hour ends one) is taken up.
export async function siteNightly(now: Date): Promise<void> {
  const [domain, workspace] = await Promise.all([
    SiteDomain.findOne({}).lean(),
    Workspace.findById(await workspaceInScope(), { sitePaidUntil: 1 }).lean(),
  ]);
  const until = workspace?.sitePaidUntil;
  const days = until ? addonReminder(istDayKey(now), istDayKey(until)) : null;
  if (until && days !== null) {
    await tell(
      `ends-${days}`,
      ({ name }) => ({
        subject: days === 1 ? 'Your own domain add-on ends tomorrow' : `Your own domain add-on ends in ${days} days`,
        heading: 'Your add-on is about to end',
        said: `The own domain and site of ${name} are paid until ${formatDate(until)}.`,
        then: 'To keep them, write to us before that day. After it your free address goes on working, with our name on it.',
        button: 'Open Settings',
      }),
      now,
    );
  }
  if (!domain) return;
  await settle(domain, now);
  if (domain.status === 'failed') return;
  if (domain.status === 'active') return checkDomain({ domainId: String(domain._id) }, now, true);
  if (!domain.lookAt || now.getTime() - domain.lookAt.getTime() > HOUR) {
    await lookAgain(domain, new Date(now.getTime() + MINUTE));
  }
}
