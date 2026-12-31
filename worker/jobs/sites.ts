import type { Types } from 'mongoose';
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
import { SITE_LIMITS } from '@/lib/schemas/sites';
import { workspaceInScope } from '@/lib/tenancy';

// M25 (SIT-01, SIT-02): the looks at a workspace's own domain. A new one waits for its record at the domain's provider,
// is then opened once so that our server has its certificate, and is connected. A connected one is looked at each
// night, and given up after three nights without its record. Each run is inside the domain's workspace.

const HOUR = 3_600_000;
type Domain = SiteDomainDoc & { _id: Types.ObjectId };

// A note to the workspace's Owner, once a day at most for each kind.
async function tell(
  kind: string,
  words: (workspace: { name: string; slug: string }) => {
    subject: string;
    heading: string;
    said: string;
    then?: string;
    button: string;
    link?: string;
  },
  now: Date,
): Promise<void> {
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

async function connect(domain: Domain, now: Date): Promise<void> {
  const { host } = domain;
  const workspaceId = String(domain.workspaceId);
  try {
    await SiteDomain.updateOne(
      { _id: domain._id },
      { $set: { status: 'active', activeAt: now, checkedAt: now, failures: 0 }, $unset: { reason: 1 } },
    );
  } catch (error) {
    // Another workspace had the same name connected a moment earlier.
    if (!isDuplicateKey(error)) throw error;
    const reason = `${host} is connected to another workspace already.`;
    await SiteDomain.updateOne({ _id: domain._id }, { $set: { status: 'failed', reason, checkedAt: now } });
    return;
  }
  await Workspace.updateOne({ _id: workspaceId }, { $set: { domain: host } });
  await expireTags([cacheTags.siteHost(host), cacheTags.storeWorkspace(workspaceId)]);
  await writeAudit({
    actorId: String(domain.createdBy),
    action: 'site.domain_connected',
    entity: 'workspace',
    entityId: workspaceId,
    after: { host },
  });
  await tell(
    'connected',
    ({ name }) => ({
      subject: `${host} is connected`,
      heading: 'Your domain is connected',
      said: `${host} now opens ${name}. Your students sign in there, and the links we send them lead there.`,
      then: 'Your earlier address goes on working: it leads to your domain.',
      button: 'Open your domain',
      link: ownUrl(host, '/', env().APP_URL),
    }),
    now,
  );
}

// A connected domain after a night's look: its record is there, or one more night has gone without it.
async function afterNight(domain: Domain, problem: string | null, now: Date): Promise<void> {
  const { host } = domain;
  const next = nextDomainState(domain.failures, problem === null);
  if (next.status === 'active') {
    await SiteDomain.updateOne(
      { _id: domain._id },
      problem === null
        ? { $set: { failures: 0, checkedAt: now }, $unset: { reason: 1 } }
        : { $set: { failures: next.failures, checkedAt: now, reason: problem } },
    );
    if (problem !== null && next.failures === 1) {
      await tell(
        'failing',
        ({ slug }) => {
          const { APP_URL, SITE_DOMAIN } = env();
          const address = new URL(addressUrl(slug, '/', APP_URL, SITE_DOMAIN)).host;
          return {
            subject: `${host} no longer points to your site`,
            heading: 'Your domain needs a look',
            said: problem,
            then: `We look again each night. After ${SITE_LIMITS.nights} nights without the record we disconnect ${host}, and ${address} serves by itself again.`,
            button: 'Open Settings',
          };
        },
        now,
      );
    }
    return;
  }
  const workspaceId = String(domain.workspaceId);
  await SiteDomain.updateOne(
    { _id: domain._id },
    {
      $set: { status: 'waiting', failures: 0, checkedAt: now, waitingSince: now, ...(problem && { reason: problem }) },
      $unset: { seenAt: 1 },
    },
  );
  await Workspace.updateOne({ _id: workspaceId, domain: host }, { $set: { domain: null } });
  await expireTags([cacheTags.siteHost(host), cacheTags.storeWorkspace(workspaceId)]);
  await writeAudit({
    actorId: String(domain.createdBy),
    action: 'site.domain_disconnected',
    entity: 'workspace',
    entityId: workspaceId,
    before: { host },
  });
  await tell(
    'disconnected',
    () => ({
      subject: `${host} was disconnected`,
      heading: 'Your domain was disconnected',
      said: `For ${SITE_LIMITS.nights} nights ${host} did not point to your site, so we disconnected it. Your address works as before.`,
      then: 'To connect it again, put the record back at your domain provider. We keep looking for it for three days.',
      button: 'Open Settings',
    }),
    now,
  );
  await queueCheckDomain(String(domain._id), HOUR);
}

// A domain that could not be connected is given up, and its Owner told why.
async function giveUp(domain: Domain, reason: string, now: Date): Promise<void> {
  await SiteDomain.updateOne({ _id: domain._id }, { $set: { status: 'failed', reason, checkedAt: now } });
  await tell(
    'failed',
    () => ({
      subject: `We could not connect ${domain.host}`,
      heading: 'Your domain is not connected',
      said: reason,
      then: 'Check the record at your domain provider, then press Check now in Settings.',
      button: 'Open Settings',
    }),
    now,
  );
}

// `night`: the look of each night, which alone counts towards giving a connected domain up. A look somebody asked for
// brings good news at once (the record is back), and never a disconnection nearer.
export async function checkDomain({ domainId }: CheckDomainJob, now: Date, night = false): Promise<void> {
  const domain = await SiteDomain.findById(domainId).lean();
  if (!domain || domain.status === 'failed') return;
  const { APP_URL, SITE_DOMAIN } = env();
  const expected = connectName(domain.token, SITE_DOMAIN);
  const found = recordFound(await lookupDomain(domain.host), expected);
  const problem = recordProblem(domain.host, expected, found);
  if (domain.status === 'active') {
    if (night) return afterNight(domain, problem, now);
    await SiteDomain.updateOne(
      { _id: domain._id },
      problem === null
        ? { $set: { failures: 0, checkedAt: now }, $unset: { reason: 1 } }
        : { $set: { checkedAt: now, reason: problem } },
    );
    return;
  }
  if (problem !== null) {
    const next = nextLookMs(now.getTime() - domain.waitingSince.getTime());
    if (next === null) {
      // After days of looking, "it can take an hour to show" is no longer what there is to say.
      const days = SITE_LIMITS.waitHours / 24;
      return giveUp(
        domain,
        found.kind === 'none' ? `We found no record for ${domain.host} in ${days} days.` : problem,
        now,
      );
    }
    await SiteDomain.updateOne(
      { _id: domain._id },
      { $set: { status: 'waiting', reason: problem, checkedAt: now }, $unset: { seenAt: 1 } },
    );
    return queueCheckDomain(domainId, next);
  }
  // The record is right. From here our server may fetch the domain's certificate, which the first ask of it does.
  const seenAt = domain.seenAt ?? now;
  await SiteDomain.updateOne(
    { _id: domain._id },
    { $set: { status: 'issuing', seenAt, checkedAt: now }, $unset: { reason: 1 } },
  );
  if (await domainAnswers(ownUrl(domain.host, '/api/health', APP_URL))) return connect(domain, now);
  if (now.getTime() - seenAt.getTime() >= SITE_LIMITS.issueHours * HOUR) {
    return giveUp(domain, `We could not get a secure certificate for ${domain.host}.`, now);
  }
  return queueCheckDomain(domainId, 2 * 60_000);
}

// Each night, in every workspace with the add-on: its connected domain is looked at again, and its Owner is told when
// the add-on's last paid day is near.
export async function siteNightly(now: Date): Promise<void> {
  const [domain, workspace] = await Promise.all([
    SiteDomain.findOne({ status: 'active' }, { _id: 1 }).lean(),
    Workspace.findById(await workspaceInScope(), { sitePaidUntil: 1 }).lean(),
  ]);
  if (domain) await checkDomain({ domainId: String(domain._id) }, now, true);
  const until = workspace?.sitePaidUntil;
  const days = until ? addonReminder(istDayKey(now), istDayKey(until)) : null;
  if (!until || days === null) return;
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
