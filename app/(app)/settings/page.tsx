import { Suspense, type ReactNode } from 'react';
import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { ArrowSquareOutIcon, CheckCircleIcon, CheckIcon, InfoIcon, WarningIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { requestGithubSync } from '../courses/[offeringId]/projects/actions';
import { changeAddress, deleteWorkspace, renameWorkspace, retryJob, saveBrand, saveLogo, setUses } from './actions';
import { BrandFields, SignInPicture, type Look } from './brand-fields';
import { SettingsSection } from './forms';
import { SettingsFrame, sectionsFor } from './frame';
import { Row, Rows } from './rows';
import { addDomain, checkDomainNow, removeDomain, requestSiteAddon } from './site-actions';
import { ActionForm, Field } from '@/components/action-form';
import { AutoRefresh } from '@/components/auto-refresh';
import { CopyButton } from '@/components/copy-button';
import { DataTable } from '@/components/data-table';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { PageSkeleton } from '@/components/page-skeleton';
import { PictureDrop } from '@/components/picture-drop';
import { USES, WorkspaceTile } from '@/components/school-art';
import { UsesChoice } from '@/components/school-board';
import { Section } from '@/components/section';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { listAudit } from '@/lib/data/audit';
import { getBrand } from '@/lib/data/brand';
import { getGithub, listExamRuns, listFailedJobs, type ExamRun } from '@/lib/data/integrations';
import { getSiteSection, type SiteSection } from '@/lib/data/sites';
import { whatIsInside } from '@/lib/data/workspaces';
import { usesOf } from '@/lib/domain/modules';
import { addonTotal, GST_BPS } from '@/lib/domain/money';
import { cn } from '@/lib/cn';
import { DOMAIN_LABEL, formatDate, formatDateTime, formatRupees, statusTone } from '@/lib/format';
import { BRAND, page as pageParam, pageSize } from '@/lib/schemas/common';
import { SITE_LIMITS, type DomainStatus } from '@/lib/schemas/sites';

export const metadata: Metadata = { title: 'Settings' };

// What each section of the page shows.
const SHOW: Partial<Record<string, (viewer: Viewer, page: number) => ReactNode>> = {
  workspace: (viewer) => <WorkspaceSection viewer={viewer} />,
  brand: (viewer) => <BrandSection viewer={viewer} />,
  site: () => <SiteSettings />,
  lessons: () => <SettingsSection name="lessons" icon="lessons" />,
  video: () => <SettingsSection name="video" icon="video" />,
  attendance: () => <SettingsSection name="attendance" icon="live" />,
  attendanceRule: () => <SettingsSection name="attendanceRule" icon="attendance" />,
  codeRunner: () => <SettingsSection name="codeRunner" icon="code" />,
  proctoring: () => <SettingsSection name="proctoring" icon="proctoring" />,
  ceTrend: () => <SettingsSection name="ceTrend" icon="chart" />,
  attainment: () => <SettingsSection name="attainment" icon="outcomes" />,
  projects: () => <SettingsSection name="projects" icon="projects" />,
  engagement: () => <SettingsSection name="engagement" icon="engagement" />,
  github: () => <GithubSection />,
  exams: () => <ExamSection />,
  jobs: () => <JobsSection />,
  activity: (_, page) => <ActivitySection page={page} />,
};

const Search = z.object({
  section: z.string().max(20).optional().catch(undefined),
  page: pageParam.catch(1),
});

export default function SettingsPage({ searchParams }: PageProps<'/settings'>) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Settings searchParams={searchParams} />
    </Suspense>
  );
}

async function Settings({ searchParams }: { searchParams: PageProps<'/settings'>['searchParams'] }) {
  await connection();
  const viewer = await requireViewer('workspace.settings');
  const { section, page } = Search.parse(await searchParams);
  const sections = sectionsFor(viewer);
  const current = sections.find((one) => one.key === section) ?? sections[0];
  if (current.href) redirect(current.href);
  return (
    <SettingsFrame viewer={viewer} current={current.key}>
      {SHOW[current.key]?.(viewer, page)}
    </SettingsFrame>
  );
}

const editButton = (
  <Button variant="outline" size="sm">
    Edit
  </Button>
);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

async function WorkspaceSection({ viewer }: { viewer: Viewer }) {
  const name = viewer.workspace?.name ?? '';
  // Only its Owner may delete a workspace, and only while nothing is in it.
  const inside = viewer.membership?.presets.includes('owner') ? await whatIsInside(viewer) : null;
  const held = inside
    ? [
        inside.courses > 0 && plural(inside.courses, 'course'),
        inside.tests > 0 && plural(inside.tests, 'test'),
        inside.students > 0 && plural(inside.students, 'student'),
      ].filter((part) => part !== false)
    : [];
  return (
    <Section
      icon={<PageIcon name="settings" className="size-8" />}
      title="Workspace"
      description="Its name, and what it is for."
      action={
        <FormDialog
          trigger={editButton}
          openParam="edit"
          icon={<PageIcon name="settings" className="size-8" />}
          title="Workspace"
          action={renameWorkspace}
          submitLabel="Save changes"
          successMessage="Saved."
        >
          <Field name="name" label="Name">
            <Input name="name" required minLength={2} maxLength={80} defaultValue={name} autoComplete="off" />
          </Field>
        </FormDialog>
      }
    >
      <Rows>
        <Row label="Name">{name}</Row>
        <UsesRow viewer={viewer} />
        {inside && (
          <Row
            label="Delete workspace"
            action={
              held.length === 0 && (
                <FormDialog
                  trigger={
                    <Button variant="outline" size="sm">
                      Delete workspace
                    </Button>
                  }
                  title={`Delete ${name}?`}
                  description="Nothing was made in it yet. This cannot be undone."
                  action={deleteWorkspace}
                  submitLabel="Delete workspace"
                  submitVariant="destructive"
                  successMessage="Deleted."
                >
                  <Field name="password" label="Your password">
                    <Input name="password" type="password" autoComplete="current-password" required />
                  </Field>
                </FormDialog>
              )
            }
          >
            <span className="text-muted-foreground text-sm">
              {held.length === 0
                ? 'Nothing was made in it yet.'
                : `It has ${new Intl.ListFormat('en-IN').format(held)}, so it cannot be deleted.`}
            </span>
          </Row>
        )}
      </Rows>
    </Section>
  );
}

// M20b (TST-01, J1 step 3): what the workspace is for, as a picture and its words; the Owner changes it. Taking courses
// or tests away is refused, in the modal, while students are in a course or a test is open (`setUses`).
function UsesRow({ viewer }: { viewer: Viewer }) {
  const uses = usesOf(viewer.workspace?.modules ?? []);
  const shown = USES.find((use) => use.value === uses);
  const owner = viewer.membership?.presets.includes('owner');
  return (
    <Row
      label="What you do here"
      action={
        owner && (
          <FormDialog
            trigger={
              <Button variant="outline" size="sm">
                Change
              </Button>
            }
            openParam="uses"
            icon={<PageIcon name="settings" className="size-8" />}
            title="What you do here"
            description="Nothing is deleted: what goes out of sight comes back when you change this again."
            action={setUses}
            submitLabel="Save changes"
            successMessage="Saved."
          >
            <UsesChoice defaultValue={uses ?? 'both'} label="Choose one" />
          </FormDialog>
        )
      }
    >
      {shown ? (
        <span className="flex items-center gap-3">
          <span className="bg-brand-soft grid size-10 shrink-0 place-items-center rounded-xl">
            <Image src={shown.art} alt="" sizes="40px" className="size-[88%] object-contain" />
          </span>
          {/* The title alone (J1 step 3): the card's line speaks of courses, which a tests-only workspace never shows. */}
          <span className="font-medium">{shown.title}</span>
        </span>
      ) : (
        'Neither courses nor tests'
      )}
    </Row>
  );
}

async function BrandSection({ viewer }: { viewer: Viewer }) {
  const [brand, site] = await Promise.all([getBrand(), getSiteSection()]);
  if (!viewer.workspace) return null;
  const { id, kind, slug } = viewer.workspace;
  const logoKey = 'key' in brand.logo ? brand.logo.key : null;
  const look: Look = { name: brand.name, kind, logoKey, colour: brand.tones?.brand ?? null, ownName: site.on };
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <Section
        icon={<PageIcon name="globe" className="size-8" />}
        title="Your brand"
        description="What your students see of you."
        action={
          <FormDialog
            trigger={editButton}
            openParam="edit"
            title="Colour and contact"
            description="Every page and e-mail shows them from now on."
            size="wide"
            action={saveBrand}
            submitLabel="Save changes"
            successMessage="Saved."
          >
            <BrandFields look={look} email={brand.ownEmail} whatsapp={brand.whatsapp} />
          </FormDialog>
        }
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 pb-1">
          <PictureDrop
            key={logoKey}
            purpose="workspace-logo"
            contextId={id}
            name="logo"
            action={saveLogo}
            label="Change the logo"
            iconOnly
            className="size-23 shrink-0 rounded-2xl"
            buttonClassName="-right-2 -bottom-2 shadow-sm"
          >
            <WorkspaceTile kind={kind} logoKey={logoKey} className="size-full rounded-2xl" />
          </PictureDrop>
          <div className="grid min-w-0 flex-1 basis-52 gap-0.5">
            <p className="text-[0.9375rem] font-semibold">Your logo</p>
            <p className="text-muted-foreground text-sm">
              {logoKey
                ? 'One logo for the whole workspace, its sign-in page too. Press the camera to change it.'
                : 'Your students see your name and this building. Press the camera to add your logo and make it yours.'}
            </p>
          </div>
        </div>
        <Rows>
          <Row label="Colour">
            <span className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="size-5.5 shrink-0 rounded-md ring-1 ring-black/10"
                style={{ background: look.colour ?? 'var(--brand)' }}
              />
              {look.colour ?? 'Our orange, until you choose yours'}
            </span>
          </Row>
          <Row label="E-mail for questions">
            {brand.email ?? 'Not set'}
            {brand.email && !brand.ownEmail && <span className="text-muted-foreground text-sm">the Owner’s</span>}
          </Row>
          <Row label="WhatsApp">{brand.whatsapp ? brand.whatsapp.replace(/^\+91(\d{5})/, '+91 $1 ') : 'Not set'}</Row>
          <Row
            label="Address"
            action={
              <FormDialog
                trigger={
                  <Button variant="outline" size="sm">
                    Change
                  </Button>
                }
                openParam="address"
                title="Address"
                description="Links to the old address will bring people here for 90 days. Your students sign in once more."
                action={changeAddress}
                submitLabel="Save changes"
                successMessage="Saved."
              >
                <Field
                  name="slug"
                  label="Your address"
                  hint="Small letters and digits, with single hyphens between words."
                >
                  <span className="flex items-center gap-2">
                    <Input
                      name="slug"
                      required
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      defaultValue={slug}
                      className="min-w-0 flex-1"
                    />
                    <span className="text-muted-foreground text-sm">{brand.address.slice(slug.length)}</span>
                  </span>
                </Field>
              </FormDialog>
            }
          >
            <span className="grid min-w-0">
              <span className="break-all">{brand.address}</span>
              {brand.previous && (
                <span className="text-muted-foreground text-xs">
                  {brand.previous.address} leads here until {formatDate(brand.previous.until)}.
                </span>
              )}
            </span>
          </Row>
          <OwnDomainRow site={site} />
        </Rows>
      </Section>
      <div className="surface grid justify-items-center gap-2.5 p-4 max-xl:justify-items-start">
        <p className="text-muted-foreground justify-self-start text-[0.8125rem] font-semibold">What students see</p>
        <SignInPicture {...look} />
      </div>
    </div>
  );
}

type Domain = NonNullable<SiteSection['domain']>;

// M25 (J1, J3): the add-on as one line of Your brand, under the address: not included, with the way to ask for it;
// asked for; or there, with the way to its section.
function OwnDomainRow({ site }: { site: SiteSection }) {
  if (site.on) {
    return (
      <Row
        label="Own domain"
        action={
          <Button asChild variant="outline" size="sm">
            <Link href="/settings?section=site" scroll={false}>
              Open
            </Link>
          </Button>
        }
      >
        {site.domain ? site.domain.host : 'Included'}
        <span className="text-muted-foreground text-sm">
          {site.domain ? DOMAIN_LABEL[site.domain.status].toLowerCase() : 'no domain added yet'}
        </span>
      </Row>
    );
  }
  if (site.requestedAt) {
    return (
      <Row label="Own domain">
        Requested on {formatDate(site.requestedAt)}
        <span className="text-muted-foreground text-sm">We will write to you within two working days.</span>
      </Row>
    );
  }
  return (
    <Row label="Own domain" action={site.may.ask && <Ask site={site} />}>
      Not included
    </Row>
  );
}

// J1: what the add-on brings and costs, and the one optional box. Nothing is turned on or charged by asking.
function Ask({ site }: { site: SiteSection }) {
  const total = site.price === null ? null : addonTotal(site.price).total;
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm">
          Get your own domain
        </Button>
      }
      openParam="own-domain"
      icon={<PageIcon name="link" className="size-8" />}
      title="Get your own domain"
      description="Your workspace on a domain of your own, without our name on it."
      action={requestSiteAddon}
      submitLabel="Send request"
    >
      <ul className="grid gap-2.5 text-[0.9375rem]">
        {[
          `Your students open your domain, for example learn.yourschool.com, in place of ${site.address}.`,
          `“Powered by ${BRAND.product}” goes from your pages and your e-mails.`,
          'The address you have today goes on working, and leads to your domain.',
        ].map((line) => (
          <li key={line} className="flex items-start gap-2.5">
            <span className="bg-brand text-foreground mt-0.5 grid size-5 shrink-0 place-items-center rounded-full">
              <CheckIcon weight="bold" className="size-3" />
            </span>
            {line}
          </li>
        ))}
      </ul>
      <div className="bg-brand-soft grid gap-0.5 rounded-xl px-4 py-3">
        {site.price !== null && total !== null ? (
          <>
            <p className="text-[0.9375rem]">
              <b className="text-2xl font-semibold tracking-[-0.03em]">{formatRupees(site.price)}</b> a year
            </p>
            <p className="text-muted-foreground text-sm">
              + {GST_BPS / 100} % GST, {formatRupees(total)} in all. Nothing is charged now.
            </p>
          </>
        ) : (
          <>
            <p className="text-[0.9375rem] font-semibold">Ask us for the price</p>
            <p className="text-muted-foreground text-sm">We write to you with it. Nothing is charged now.</p>
          </>
        )}
      </div>
      <Field name="note" label="Anything we should know">
        <Textarea name="note" rows={3} maxLength={SITE_LIMITS.note} />
      </Field>
    </FormDialog>
  );
}

// J3, J4: the workspace's own domain, from none to connected. The page is live, and looks again by itself while a
// domain is on its way: the worker changes how it stands, not the viewer.
async function SiteSettings() {
  const site = await getSiteSection();
  const { domain, may } = site;
  return (
    <Section
      icon={<PageIcon name="link" className="size-8" />}
      title="Own domain and site"
      description="Your workspace on a domain of your own, with a landing page you build."
      action={may.manage && <Main domain={domain} />}
    >
      {(domain?.status === 'waiting' || domain?.status === 'issuing') && <AutoRefresh seconds={10} />}
      {domain && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="min-w-0 text-base font-semibold break-all">{domain.host}</span>
          <Badge variant={statusTone(domain.status)} className="normal-case">
            {DOMAIN_LABEL[domain.status]}
          </Badge>
          {may.manage && (
            <span className="ml-auto">
              <ActionForm
                action={removeDomain}
                submitLabel="Remove domain"
                submitVariant="outline"
                submitSize="sm"
                confirm={{
                  title: `Remove ${domain.host}?`,
                  message:
                    'Visitors to it will no longer reach your site. You can add it again later, but its record will be checked again.',
                }}
              />
            </span>
          )}
        </div>
      )}
      {domain && domain.status !== 'active' && <Steps status={domain.status} seen={domain.seen} />}
      {domain && <Standing domain={domain} address={site.address} />}
      <Rows>
        <Row label="Your address">
          {site.address}
          <span className="text-muted-foreground text-sm">
            {domain?.status === 'active' ? 'leads to your domain' : 'free, and yours to keep'}
          </span>
        </Row>
        {!domain && (
          <Row label="Your domain">
            <span className="text-muted-foreground">
              None yet. Add one if you own a domain: your address works without it.
            </span>
          </Row>
        )}
        <Row
          label="Your site"
          action={
            may.manage && (
              <Button asChild variant="outline" size="sm">
                <Link href="/site">Open site editor</Link>
              </Button>
            )
          }
        >
          {site.page.on ? 'Published' : 'Not published'}
          <span className="text-muted-foreground text-sm">
            {site.page.on && site.page.publishedAt
              ? `on ${formatDate(site.page.publishedAt)}`
              : 'your address shows what you sell, or your sign-in'}
          </span>
        </Row>
        {site.paidUntil && <Row label="Included until">{formatDate(site.paidUntil)}</Row>}
      </Rows>
    </Section>
  );
}

// The buttons of the section, one of them the main one: add a domain, have it looked at again, or open it.
function Main({ domain }: { domain: Domain | null }) {
  if (!domain) {
    return (
      <FormDialog
        trigger={<Button>Add domain</Button>}
        openParam="domain"
        icon={<PageIcon name="link" className="size-8" />}
        title="Add your domain"
        description="Next, we show you one record to add where you bought the domain."
        action={addDomain}
        submitLabel="Add domain"
      >
        <Field
          name="host"
          label="Domain"
          hint="Use a name under your domain, like learn. or www. The main name alone (yourschool.com) cannot be used."
        >
          <Input
            name="host"
            required
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={SITE_LIMITS.host}
            placeholder="learn.yourschool.com"
          />
        </Field>
      </FormDialog>
    );
  }
  // While the certificate is fetched there is nothing for them to do.
  if (domain.status === 'issuing') return null;
  const open = (
    <Button asChild variant="outline">
      <a href={domain.url} target="_blank" rel="noreferrer">
        Open <ArrowSquareOutIcon />
      </a>
    </Button>
  );
  if (domain.status === 'active' && !domain.reason) return open;
  return (
    <>
      {domain.status === 'active' && open}
      <ActionForm action={checkDomainNow} submitLabel="Check now" />
    </>
  );
}

// Where a domain is on its way: the record, the certificate, connected.
function Steps({ status, seen }: { status: DomainStatus; seen: boolean }) {
  // A domain given up for its certificate had its record found.
  const done = status === 'issuing' || (status === 'failed' && seen) ? 1 : 0;
  return (
    <ol className="flex gap-x-3 gap-y-2 max-sm:flex-col sm:items-center">
      {['Add the record', 'Secure certificate', 'Connected'].map((title, index) => (
        <li key={title} className="flex items-center gap-2.5 sm:min-w-0 sm:flex-1 sm:last:flex-none">
          <span
            className={cn(
              'grid size-6.5 shrink-0 place-items-center rounded-full text-xs font-bold',
              index < done
                ? 'bg-brand text-foreground'
                : index > done
                  ? 'ring-border text-muted-foreground ring-1'
                  : status === 'failed'
                    ? 'bg-destructive/10 text-destructive'
                    : 'bg-foreground text-background',
            )}
          >
            {index < done ? <CheckIcon weight="bold" className="size-3.5" /> : index + 1}
            <span className="sr-only">{index < done ? ' (done)' : index === done ? ' (now)' : ''}</span>
          </span>
          <span className={cn('text-sm font-semibold whitespace-nowrap', index > done && 'text-muted-foreground')}>
            {title}
          </span>
          {index < 2 && <span aria-hidden="true" className="bg-border h-px flex-1 max-sm:hidden" />}
        </li>
      ))}
    </ol>
  );
}

// How the domain stands, in words, with the record wherever it is still to be put right.
function Standing({ domain, address }: { domain: Domain; address: string }) {
  const { host, status, reason } = domain;
  if (status === 'active') {
    return reason ? (
      <>
        <Alert>
          <WarningIcon />
          <AlertTitle>Its record needs a look</AlertTitle>
          <AlertDescription className="wrap-anywhere">
            <p>{reason}</p>
            <p>
              We look again each night. After {SITE_LIMITS.nights} nights without the record we disconnect {host}, and{' '}
              {address} serves by itself again.
            </p>
          </AlertDescription>
        </Alert>
        <RecordToAdd domain={domain} />
      </>
    ) : (
      <p className="text-muted-foreground text-sm wrap-anywhere">
        Your students sign in at {host}, and the links we send them lead there. {address} goes on working, and leads to
        it.
      </p>
    );
  }
  if (status === 'issuing') {
    return (
      <Alert>
        <CheckCircleIcon />
        <AlertTitle>We found your record</AlertTitle>
        <AlertDescription className="wrap-anywhere">
          <p>
            We are getting a secure certificate for {host} now. This usually takes a few minutes, and this page shows it
            by itself. We also e-mail you when it is ready.
          </p>
        </AlertDescription>
      </Alert>
    );
  }
  if (status === 'failed') {
    return (
      <>
        <Alert variant="destructive">
          <WarningIcon />
          <AlertTitle>{domain.seen ? 'Not connected' : 'We stopped looking'}</AlertTitle>
          <AlertDescription className="wrap-anywhere">
            <p>{reason}</p>
            <p>
              {domain.seen
                ? 'Your record is right, so there is nothing to change where you bought your domain. Press Check now to try again.'
                : 'Put the record right where you bought your domain, then press Check now: we look for three more days.'}
            </p>
          </AlertDescription>
        </Alert>
        {!domain.seen && <RecordToAdd domain={domain} />}
      </>
    );
  }
  return (
    <>
      <div className="grid gap-1">
        <h3 className="text-[0.9375rem] font-semibold">Add this record where you bought your domain</h3>
        <p className="text-muted-foreground text-sm">
          Open the DNS settings there, add a record, and fill in these three values. Some providers ask only for the
          first part of the name: learn or www.
        </p>
      </div>
      <RecordToAdd domain={domain} />
      <p className="text-muted-foreground flex items-start gap-2 text-sm wrap-anywhere">
        <InfoIcon className="mt-0.5 size-4 shrink-0" />
        <span>
          {reason ?? `We are looking for the record of ${host} now.`}
          {domain.checkedAt && ` Last looked on ${formatDateTime(domain.checkedAt)}.`} We look again by ourselves, and
          this page shows it when we find it.
        </span>
      </p>
    </>
  );
}

// The one record, as the three values a domain provider's form asks for, each to be copied.
function RecordToAdd({ domain }: { domain: Domain }) {
  const values: [string, string, string | null][] = [
    ['Type', 'CNAME', null],
    ['Name (or Host)', domain.host, 'Copy name'],
    ['Points to (or Value)', domain.pointsTo, 'Copy value'],
  ];
  return (
    <dl className="divide-border/70 grid divide-y rounded-xl border px-3.5 text-sm">
      {values.map(([label, value, copy]) => (
        // On a phone the value has a line to itself, under its name and its button.
        <div key={label} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
          <dt className="text-muted-foreground flex-1 sm:w-44 sm:flex-none">{label}</dt>
          <dd className="order-last w-full min-w-0 font-mono font-medium break-all sm:order-none sm:w-auto sm:flex-1">
            {value}
          </dd>
          {copy && <CopyButton value={value} label={copy} />}
        </div>
      ))}
    </dl>
  );
}

async function GithubSection() {
  const { ready, installUrl, linked, failing, runs } = await getGithub();
  return (
    <Section
      icon={<PageIcon name="github" className="size-8" />}
      title="GitHub"
      description={
        ready
          ? `Set up · ${linked} ${linked === 1 ? 'repository' : 'repositories'} linked`
          : 'Not set up yet: the server needs the GitHub App’s six settings, then a restart.'
      }
      action={
        installUrl && (
          <Button asChild size="sm" variant="outline">
            <a href={installUrl} target="_blank" rel="noreferrer">
              Set up GitHub
            </a>
          </Button>
        )
      }
    >
      {ready && (
        <>
          <DataTable
            bare
            columns={[
              {
                header: 'Project',
                cell: (p) => (
                  <Link href={`/courses/${p.offeringId}/projects/${p.id}`} className="font-medium hover:underline">
                    {p.title}
                  </Link>
                ),
              },
              { header: 'Repository', cell: (p) => <span className="font-mono text-xs">{p.repo}</span> },
              {
                header: 'Problem',
                className: 'whitespace-normal',
                cell: (p) => <span className="text-destructive text-xs">{p.error}</span>,
              },
              {
                header: '',
                className: 'w-24',
                cell: (p) => (
                  <ActionForm action={requestGithubSync} submitLabel="Sync now" submitVariant="outline" submitSize="sm">
                    <input type="hidden" name="projectId" value={p.id} />
                  </ActionForm>
                ),
              },
            ]}
            rows={failing}
            rowKey={(p) => p.id}
            empty="No project’s last sync failed."
          />
          <p className="text-muted-foreground text-xs">
            {runs.total === 0
              ? 'No sync has run yet.'
              : `Last ${runs.total} syncs: ${runs.succeeded} succeeded, ${runs.failed} failed.`}
          </p>
        </>
      )}
    </Section>
  );
}

async function ExamSection() {
  const runs = await listExamRuns();
  return (
    <Section
      icon={<PageIcon name="exams" className="size-8" />}
      title="Exam section"
      description="The latest files exchanged with the exam section, locks and grade sheets."
    >
      <DataTable
        bare
        columns={[
          { header: 'What', cell: (r) => <span className="font-medium">{RUN_LABEL[r.kind]}</span> },
          { header: 'Batch', cell: (r) => r.intake?.name ?? '—' },
          { header: 'When', cell: (r) => <span className="text-xs whitespace-nowrap">{formatDateTime(r.at)}</span> },
          { header: 'By', cell: (r) => r.by },
          { header: 'Result', className: 'whitespace-normal', cell: (r) => <RunResult run={r} /> },
          {
            header: '',
            className: 'w-20',
            cell: (r) =>
              r.intake && (
                <Button asChild variant="outline" size="sm">
                  <Link href={`/exams/${r.intake.id}${r.termId ? `?term=${r.termId}` : ''}`}>Open</Link>
                </Button>
              ),
          },
        ]}
        rows={runs}
        rowKey={(r) => r.id}
        empty="Nothing has been exchanged with the exam section yet."
      />
    </Section>
  );
}

const RUN_LABEL: Record<ExamRun['kind'], string> = {
  exam_push_csv: 'Sent internal marks',
  exam_pull_csv: 'Brought back marks',
  exam_push_api: 'Sent internal marks (API)',
  exam_pull_api: 'Brought back marks (API)',
  marks_lock: 'Locked courses',
  grade_sheets: 'Worked out grade sheets',
};

// What a run did, in the words of the batch's page.
function RunResult({ run }: { run: ExamRun }) {
  const { rows, applied, failed } = run.stats;
  if (run.status === 'running') return <span className="text-muted-foreground text-xs">Running…</span>;
  if (run.status === 'stopped') return <span className="text-destructive text-xs">Stopped before it finished</span>;
  if (run.kind === 'marks_lock') {
    return (
      <span className={failed > 0 ? 'text-warning text-xs' : 'text-xs'}>
        {applied} of {rows ?? 0} locked
      </span>
    );
  }
  if (run.kind === 'grade_sheets') {
    return run.status === 'failed' ? (
      <span className="text-destructive text-xs">Failed</span>
    ) : (
      <span className="text-xs">
        {applied} ready · {failed} incomplete
      </span>
    );
  }
  return run.status === 'failed' ? (
    <span className="text-destructive text-xs">Nothing saved: {failed} rows need fixing</span>
  ) : (
    <span className="text-xs">{applied} rows</span>
  );
}

async function JobsSection() {
  const jobs = await listFailedJobs();
  return (
    <Section
      icon={<PageIcon name="integrations" className="size-8" />}
      title="Background work that failed"
      description="E-mails, videos and reports that ran out of tries. Put the cause right, then try them again."
    >
      <DataTable
        bare
        columns={[
          { header: 'Work', cell: (j) => <span className="font-medium">{spaced(j.name)}</span> },
          {
            header: 'Why',
            className: 'whitespace-normal',
            cell: (j) => <span className="text-xs">{j.reason}</span>,
          },
          { header: 'Tries', cell: (j) => <span className="tabular-nums">{j.attempts}</span> },
          {
            header: 'Failed',
            cell: (j) => <span className="text-xs whitespace-nowrap">{j.at ? formatDateTime(j.at) : '—'}</span>,
          },
          {
            header: '',
            className: 'w-20',
            cell: (j) => (
              <ActionForm action={retryJob} submitLabel="Retry" submitVariant="outline" submitSize="sm">
                <input type="hidden" name="queue" value={j.queue} />
                <input type="hidden" name="jobId" value={j.id} />
              </ActionForm>
            ),
          },
        ]}
        rows={jobs}
        rowKey={(j) => `${j.queue}:${j.id}`}
        empty="Nothing has failed."
      />
    </Section>
  );
}

// "workspace.renamed", "gradeSheets" → "Workspace renamed", "Grade sheets".
const spaced = (name: string) => {
  const words = name
    .replaceAll(/[._-]/g, ' ')
    .replaceAll(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

async function ActivitySection({ page }: { page: number }) {
  const { rows, total } = await listAudit(page, {});
  return (
    <Section
      icon={<PageIcon name="history" className="size-8" />}
      title="Activity log"
      description="Who changed what, newest first."
      action={
        <Button asChild variant="outline" size="sm">
          <Link href="/admin/audit">Open in full</Link>
        </Button>
      }
    >
      <DataTable
        bare
        columns={[
          {
            header: 'What',
            className: 'whitespace-normal',
            cell: (a) => (
              <>
                <span className="font-medium">{spaced(a.action)}</span>
                <span className="text-muted-foreground block text-xs wrap-anywhere md:hidden">
                  {a.actor}, {formatDateTime(a.at)}
                </span>
              </>
            ),
          },
          { header: 'Person', className: 'max-md:hidden', cell: (a) => a.actor },
          {
            header: 'When',
            className: 'max-md:hidden',
            cell: (a) => <span className="text-muted-foreground whitespace-nowrap">{formatDateTime(a.at)}</span>,
          },
          { header: 'Reason', className: 'whitespace-normal', cell: (a) => a.reason ?? '—' },
        ]}
        rows={rows}
        rowKey={(a) => a.id}
        total={total}
        page={page}
        pageSize={pageSize}
        query={{ section: 'activity' }}
        path="/settings"
        empty="Nothing has been changed yet."
      />
    </Section>
  );
}
