import { Suspense, type ReactNode } from 'react';
import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { connection } from 'next/server';
import { z } from 'zod';
import { requestGithubSync } from '../courses/[offeringId]/projects/actions';
import { changeAddress, deleteWorkspace, renameWorkspace, retryJob, saveBrand, saveLogo, setUses } from './actions';
import { BrandFields, SignInPicture, type Look } from './brand-fields';
import { SettingsSection } from './forms';
import { PolicySection } from './policy-section';
import { Row, Rows } from './rows';
import { ActionForm, Field } from '@/components/action-form';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { PageHeader } from '@/components/page-header';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { PageSkeleton } from '@/components/page-skeleton';
import { PictureDrop } from '@/components/picture-drop';
import { USES, WorkspaceTile } from '@/components/school-art';
import { UsesChoice } from '@/components/school-board';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { listAudit } from '@/lib/data/audit';
import { getBrand } from '@/lib/data/brand';
import { getGithub, listExamRuns, listFailedJobs, type ExamRun } from '@/lib/data/integrations';
import { whatIsInside } from '@/lib/data/workspaces';
import { settingsOn, usesOf } from '@/lib/domain/modules';
import { formatDate, formatDateTime } from '@/lib/format';
import { page as pageParam, pageSize } from '@/lib/schemas/common';
import { SETTINGS } from '@/lib/schemas/settings';

export const metadata: Metadata = { title: 'Settings' };

// Every section in the page's order. One of a module the workspace does not have is not there.
type SectionItem = { key: string; label: string; icon: PageIconName; on?: (viewer: Viewer) => boolean; show: Show };
type Show = (viewer: Viewer, page: number) => ReactNode;

const setting = (key: keyof typeof SETTINGS, icon: PageIconName, show: Show): SectionItem => ({
  key,
  label: SETTINGS[key].label,
  icon,
  on: (viewer) => settingsOn(key, viewer.workspace?.modules ?? []),
  show,
});

const SECTIONS: readonly SectionItem[] = [
  { key: 'workspace', label: 'Workspace', icon: 'settings', show: (viewer) => <WorkspaceSection viewer={viewer} /> },
  { key: 'brand', label: 'Your brand', icon: 'globe', show: (viewer) => <BrandSection viewer={viewer} /> },
  setting('lessons', 'lessons', () => <SettingsSection name="lessons" icon="lessons" />),
  setting('video', 'video', () => <SettingsSection name="video" icon="video" />),
  setting('attendance', 'live', () => <SettingsSection name="attendance" icon="live" />),
  {
    ...setting('attendanceRule', 'attendance', () => <SettingsSection name="attendanceRule" icon="attendance" />),
    // Attendance comes from live classes alone.
    on: (viewer) => viewerHas(viewer, 'structure') && viewerHas(viewer, 'live'),
  },
  setting('codeRunner', 'code', () => <SettingsSection name="codeRunner" icon="code" />),
  setting('proctoring', 'proctoring', () => <SettingsSection name="proctoring" icon="proctoring" />),
  setting('evaluation', 'evaluation', () => <PolicySection />),
  setting('grading', 'results', () => <SettingsSection name="grading" icon="results" />),
  setting('ceTrend', 'marks', () => <SettingsSection name="ceTrend" icon="marks" />),
  setting('attainment', 'outcomes', () => <SettingsSection name="attainment" icon="outcomes" />),
  setting('projects', 'projects', () => <SettingsSection name="projects" icon="projects" />),
  setting('engagement', 'engagement', () => <SettingsSection name="engagement" icon="engagement" />),
  {
    key: 'github',
    label: 'GitHub',
    icon: 'github',
    on: (viewer) => viewerHas(viewer, 'projects'),
    show: () => <GithubSection />,
  },
  {
    key: 'exams',
    label: 'Exam section',
    icon: 'exams',
    on: (viewer) => viewerHas(viewer, 'evaluation'),
    show: () => <ExamSection />,
  },
  { key: 'jobs', label: 'Background work that failed', icon: 'integrations', show: () => <JobsSection /> },
  {
    key: 'activity',
    label: 'Activity log',
    icon: 'history',
    on: (viewer) => viewer.permissions.has('audit.view'),
    show: (_, page) => <ActivitySection page={page} />,
  },
];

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

// Everything about the workspace on one page: the sections on the left, the chosen one on the right as text, each with
// its Edit.
async function Settings({ searchParams }: { searchParams: PageProps<'/settings'>['searchParams'] }) {
  await connection();
  const viewer = await requireViewer('workspace.settings');
  const { section, page } = Search.parse(await searchParams);
  const sections = SECTIONS.filter((s) => s.on?.(viewer) ?? true);
  const current = sections.find((s) => s.key === section) ?? sections[0];
  return (
    <>
      <PageHeader
        icon={<PageIcon name="settings" />}
        title="Settings"
        description="Everything about your workspace, in one place."
      />
      <div className="grid items-start gap-4 lg:grid-cols-[14.5rem_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="surface grid gap-0.5 p-2 max-lg:hidden">
          {sections.map(({ key, label, icon }) => (
            <Link
              key={key}
              href={`/settings?section=${key}`}
              scroll={false}
              aria-current={key === current.key ? 'page' : undefined}
              className="hover:bg-foreground/[0.04] aria-[current=page]:bg-brand-soft aria-[current=page]:text-brand-ink flex min-h-9 items-center gap-2.5 rounded-[0.625rem] px-2.5 py-1.5 text-[0.9375rem] leading-tight font-medium"
            >
              <PageIcon name={icon} className="size-5" />
              {label}
            </Link>
          ))}
        </nav>
        <div className="lg:hidden sm:[&_form>div]:ml-0">
          <FilterForm action="/settings">
            <NativeSelect key={current.key} name="section" aria-label="Section" defaultValue={current.key}>
              {sections.map(({ key, label }) => (
                <NativeSelectOption key={key} value={key}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FilterForm>
        </div>
        <div className="grid min-w-0 gap-4">{current.show(viewer, page)}</div>
      </div>
    </>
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
  const brand = await getBrand();
  if (!viewer.workspace) return null;
  const { id, kind, slug } = viewer.workspace;
  const logoKey = 'key' in brand.logo ? brand.logo.key : null;
  const look: Look = { name: brand.name, kind, logoKey, colour: brand.tones?.brand ?? null };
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
        </Rows>
      </Section>
      <div className="surface grid justify-items-center gap-2.5 p-4 max-xl:justify-items-start">
        <p className="text-muted-foreground justify-self-start text-[0.8125rem] font-semibold">What students see</p>
        <SignInPicture {...look} />
      </div>
    </div>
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
                  <Link href={`/admin/exams/${r.intake.id}${r.termId ? `?term=${r.termId}` : ''}`}>Open</Link>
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
