import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { DownloadSimpleIcon, FileArrowUpIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { importMembers, setJoining } from './actions';
import { AddPeople } from './add-people';
import { AddPeopleInRows } from './add-rows';
import { MemberPanel } from './member-panel';
import { PrintSlips } from './print-slips';
import { PeopleTabs } from './tabs';
import { Field } from '@/components/action-form';
import { FilterChoice } from '@/components/choice';
import { RunRows } from '@/components/class-run';
import { CopyButton } from '@/components/copy-button';
import { DataTable } from '@/components/data-table';
import { FileDrop } from '@/components/file-drop';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { MoreOptions } from '@/components/more-options';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { SetupLine } from '@/components/setup-line';
import { SidePanel } from '@/components/side-panel';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { workspaceUrl } from '@/lib/auth/address';
import { can } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { getSeatRun } from '@/lib/data/offerings';
import {
  countBounced,
  countWaitingForSlips,
  getHandStanding,
  getJoining,
  getMember,
  givableRoles,
  listMembers,
  listPeoplePlaces,
  roleOptions,
  type ListedMember,
} from '@/lib/data/people';
import { getSetupDone } from '@/lib/data/structure';
import { initials, statusTone } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';
import { PRESETS } from '@/lib/schemas/permissions';
import type { Joining } from '@/lib/schemas/workspace';

export const metadata: Metadata = { title: 'People' };

const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(100).optional().catch(undefined),
  role: objectId.optional().catch(undefined),
  member: objectId.optional().catch(undefined),
  bounced: z.literal('1').optional().catch(undefined),
  // M24: a university's batch, and one of its sections.
  batch: objectId.optional().catch(undefined),
  section: z.string().trim().max(10).optional().catch(undefined),
  // The run whose notice says that some classes did not change with a student's section.
  seats: objectId.optional().catch(undefined),
});

const STATUS = {
  invited: 'Invited',
  active: 'Active',
  suspended: 'Suspended',
  ended: 'Ended',
  moved: 'Moved',
} as const;

// M19 T8 (J2, J5, §7.3): the people of the workspace. Who is here and what they may do are access facts: live.
export default async function PeoplePage({ searchParams }: PageProps<'/people'>) {
  await connection();
  const viewer = await requireViewer('members.view');
  const search = Search.parse(await searchParams);
  const { page, q, role, member, bounced, seats } = search;
  // M23: someone who looks after a part of the workspace adds nobody to it.
  const manages = can(viewer, 'members.manage', {});
  const structure = viewerHas(viewer, 'structure');
  const places = await listPeoplePlaces(search.batch);
  const { batches, asked: batch } = places;
  const studies = batches.some((one) => one.id === batch?.id);
  // Someone who keeps a part of the university has no list of batches, so theirs is found by the address alone.
  const intakeId = structure ? search.batch : undefined;
  const section = batch ? batch.sections.find((one) => one === search.section) : intakeId && search.section;
  const [{ rows, total }, waiting, stayed, roles, givable, joining, person, hand, bouncing, setup] = await Promise.all([
    listMembers({ q, roleId: role, intakeId, section, bounced: bounced === '1', page }),
    batch ? countWaitingForSlips({ intakeId: batch.id, section }) : 0,
    seats && structure && viewer.permissions.has('members.manage') ? getSeatRun(seats) : null,
    roleOptions(viewer.workspace?.modules ?? []),
    manages ? givableRoles() : [],
    getJoining(),
    member ? getMember(member) : null,
    // M21 (J15): shown to whoever adds people.
    manages ? getHandStanding() : null,
    countBounced(),
    structure && viewer.permissions.has('structure.manage') ? getSetupDone() : null,
  ]);
  // Until the set-up is done, going on with it is the page's main button.
  const settingUp = setup !== null && Object.values(setup).includes(false);
  const query = Object.fromEntries(
    Object.entries({ q, role, batch: intakeId, section, bounced }).filter((entry): entry is [string, string] =>
      Boolean(entry[1]),
    ),
  );
  const at = (over: Record<string, string>) => {
    const params = new URLSearchParams({ ...query, ...(page > 1 && { page: String(page) }), ...over });
    return params.size ? `/people?${params}` : '/people';
  };
  // A Dean's and a Head of department's part is chosen in Edit roles.
  const addable = givable.filter((r) => !(r.preset && PRESETS[r.preset].scope));
  return (
    <>
      <PageHeader
        icon={<PageIcon name="users" />}
        title="People"
        description={
          hand
            ? `${hand.used.toLocaleString('en-IN')} of ${hand.limit.toLocaleString('en-IN')} added by hand. That many are free; students who buy here never count.${hand.used >= hand.limit ? ' Write to us to add more.' : ''}`
            : undefined
        }
        actions={
          manages && (
            <>
              <ImportPeople structure={structure} />
              {structure ? (
                <AddPeopleInRows
                  places={places}
                  roles={addable.filter((r) => r.preset !== 'student')}
                  batchId={studies ? batch?.id : undefined}
                  addsBatches={can(viewer, 'structure.manage', {})}
                  leads={!settingUp}
                />
              ) : (
                <AddPeople roles={addable} />
              )}
            </>
          )
        }
      >
        {setup && <SetupLine done={setup} />}
        {viewer.workspace && (
          <SignInLine
            address={workspaceUrl(viewer.workspace.slug, '/')}
            joining={joining}
            canEdit={viewer.permissions.has('workspace.settings')}
          />
        )}
        <PeopleTabs viewer={viewer} />
        <FilterForm
          action="/people"
          submitLabel="Search"
          search={{ name: 'q', label: 'Search people', placeholder: 'Search name, e-mail or ID', defaultValue: q }}
        >
          {(batches.length > 0 || batch) && (
            // A batch's name needs a phone's whole line.
            <div className="max-sm:col-span-2">
              <FilterChoice
                name="batch"
                label="Batch"
                all="Any batch"
                options={(batch && !studies ? [batch, ...batches] : batches).map((one) => ({
                  value: one.id,
                  label: one.name,
                }))}
                defaultValue={batch?.id}
              />
            </div>
          )}
          {batch && batch.sections.length > 0 && (
            <FilterChoice
              name="section"
              label="Section"
              all="Every section"
              options={batch.sections.map((one) => ({ value: one, label: `Section ${one}` }))}
              defaultValue={section}
            />
          )}
          <FilterChoice
            name="role"
            label="Role"
            all="Any role"
            options={roles.map((r) => ({ value: r.id, label: r.name }))}
            defaultValue={role}
          />
        </FilterForm>
        {batch && waiting > 0 && (
          <div className="bg-muted/60 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl px-4 py-2.5 text-sm">
            <p className="min-w-0 flex-1 basis-60">
              <b className="font-semibold">
                {waiting.toLocaleString('en-IN')} {waiting === 1 ? 'student' : 'students'}
              </b>{' '}
              of {[batch.name, section].filter(Boolean).join(' ')} cannot sign in yet: they have no PIN.
            </p>
            <PrintSlips intakeId={batch.id} section={section} waiting={waiting} />
          </div>
        )}
        {bouncing > 0 && (
          <p className="text-sm">
            E-mails to {bouncing.toLocaleString('en-IN')} {bouncing === 1 ? 'person' : 'people'} come back.{' '}
            <Link
              href={bounced ? '/people' : '/people?bounced=1'}
              className="text-brand-ink font-medium underline underline-offset-2"
            >
              {bounced ? 'Show everyone' : 'Show them'}
            </Link>
          </p>
        )}
        <DataTable
          bare
          cards
          current={member}
          columns={[
            {
              header: 'Name',
              cell: (m) => (
                <Link
                  href={at({ member: m.id })}
                  scroll={false}
                  className="group flex min-w-0 items-center gap-3 outline-none sm:min-w-44 pointer-coarse:min-h-11"
                >
                  <Avatar className="size-9">
                    <AvatarFallback className="bg-brand-soft text-brand-ink text-xs font-semibold">
                      {initials(m.name)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="grid min-w-0 leading-snug">
                    <span className="truncate font-medium group-hover:underline group-focus-visible:underline">
                      {m.name}
                    </span>
                    {/* The batch and its section stay whole: on a narrow phone they go to a line of their own. */}
                    <span className="text-muted-foreground text-xs wrap-anywhere sm:hidden">
                      {m.rollNo ?? m.contact} ·{' '}
                      <span className="inline-block">{m.place ?? m.roleNames.join(', ')}</span>
                    </span>
                  </span>
                </Link>
              ),
            },
            {
              header: structure ? 'Roll number or e-mail' : 'E-mail or ID',
              className: 'max-sm:hidden',
              cell: (m) => (
                <span className="text-muted-foreground grid leading-snug wrap-anywhere">
                  {m.rollNo && <span className="text-foreground">{m.rollNo}</span>}
                  {/* The ID a student signs in with is their roll number, unless we drew another. */}
                  {![m.rollNo, `ID ${m.rollNo}`].includes(m.contact) && (
                    <span className={m.rollNo ? 'text-xs' : undefined}>{m.contact}</span>
                  )}
                </span>
              ),
            },
            { header: 'Roles', className: 'max-sm:hidden', cell: (m) => m.roleNames.join(', ') },
            ...(structure
              ? [
                  {
                    header: 'Batch or department',
                    className: 'max-sm:hidden',
                    cell: (m: ListedMember) => m.place ?? <span className="text-muted-foreground">None</span>,
                  },
                ]
              : []),
            {
              header: 'Status',
              className: 'max-sm:text-right',
              cell: (m) => (
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 max-sm:justify-end">
                  <Badge variant={statusTone(m.status)}>{STATUS[m.status]}</Badge>
                  {m.bounces && <span className="text-destructive text-xs">E-mails come back</span>}
                </span>
              ),
            },
          ]}
          rows={rows}
          rowKey={(m) => m.id}
          total={total}
          page={page}
          pageSize={pageSize}
          query={query}
          path="/people"
          empty={
            batch && total === 0 && !q && !role && !bounced
              ? `No students in ${[batch.name, section].filter(Boolean).join(' ')} yet.${manages && studies ? ' Add them with Add people, or from a file.' : ''}`
              : 'Nobody matches this search.'
          }
        />
        {manages && total === 1 && Object.keys(query).length === 0 && (
          <p className="text-muted-foreground text-sm">
            Only you are here. Add the people who teach or learn with you.
          </p>
        )}
      </PageHeader>
      {person && (
        <SidePanel title={person.name} description={STATUS[person.status]} closeHref={at({})}>
          <MemberPanel person={person} viewer={viewer} roles={givable} />
        </SidePanel>
      )}
      {stayed && (
        <SidePanel title="Classes that did not change" description="Each line says why." closeHref={at({})}>
          <RunRows run={stayed} />
        </SidePanel>
      )}
    </>
  );
}

const JOIN = { anyone: 'Anyone who opens this address', added: 'Only people I add' } as const;

// J2 step 6: where the students sign in, and who becomes one by doing so (LRN-05).
function SignInLine({ address, joining, canEdit }: { address: string; joining: Joining; canEdit: boolean }) {
  return (
    <div className="bg-brand-soft flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl px-4 py-2.5 text-sm">
      <p className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        Your students sign in at <b className="font-semibold break-all">{new URL(address).host}</b>
        <CopyButton value={address} label="Copy" />
      </p>
      <p className="flex items-center gap-2.5">
        Who can join: <b className="font-semibold">{joining === 'anyone' ? 'Anyone' : 'Only people you add'}</b>
        {canEdit && (
          <FormDialog
            trigger={
              <Button variant="outline" size="sm">
                Edit
              </Button>
            }
            icon={<PageIcon name="signin" className="size-8" />}
            title="Who can join"
            description="Who becomes a student by signing in at your address."
            action={setJoining}
            submitLabel="Save changes"
            successMessage="Saved."
          >
            <RadioGroup name="joining" defaultValue={joining}>
              {(['anyone', 'added'] as const).map((value) => (
                <label key={value} className="flex items-center gap-3 text-sm pointer-fine:-my-0.5 pointer-fine:py-0.5">
                  <RadioGroupItem value={value} /> {JOIN[value]}
                </label>
              ))}
            </RadioGroup>
          </FormDialog>
        )}
      </p>
    </div>
  );
}

type Column = { name: string; example: string; optional?: boolean };

// M24 (UNI-01): the columns of a university's people file, for a student and for whoever teaches or works there.
const STUDENT_COLUMNS: Column[] = [
  { name: 'Roll number', example: '26CSE001' },
  { name: 'Name', example: 'Ravi Kumar' },
  { name: 'Programme', example: 'BTCSE' },
  { name: 'Batch', example: '2026' },
  { name: 'Section', example: 'A' },
  { name: 'E-mail', example: 'ravi.kumar@example.com', optional: true },
  { name: 'APAAR id', example: '123456789012', optional: true },
];
const STAFF_COLUMNS: Column[] = [
  { name: 'E-mail', example: 'asha.rao@example.com' },
  { name: 'Name', example: 'Asha Rao' },
  { name: 'Role', example: 'Teacher' },
  { name: 'Employee id', example: 'E101', optional: true },
  { name: 'Department', example: 'CSE', optional: true },
];

function Columns({ title, columns }: { title: string; columns: Column[] }) {
  return (
    <div className="min-w-0 rounded-xl border px-4 py-3">
      <h3 className="pb-1.5 text-sm font-semibold">{title}</h3>
      <dl className="text-[0.8125rem]">
        {columns.map((column) => (
          <div key={column.name} className="flex items-baseline justify-between gap-3 border-t py-1.5">
            <dt className="shrink-0 font-medium">
              {column.name}
              {column.optional && <span className="text-muted-foreground font-normal"> (optional)</span>}
            </dt>
            <dd className="text-muted-foreground min-w-0 truncate">{column.example}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// J2 step 4. M24: a university's file also says where each person belongs.
function ImportPeople({ structure }: { structure: boolean }) {
  const file = (
    <Field name="file" label="Your file">
      <FileDrop name="file" />
    </Field>
  );
  return (
    <FormDialog
      trigger={
        <Button variant="outline">
          <FileArrowUpIcon weight="duotone" /> Import from a file
        </Button>
      }
      icon={<PageIcon name="imports" className="size-8" />}
      title="Import from a file"
      description={
        structure
          ? 'For many at once: one file with a row for each person, students and teachers together. Nothing is saved until every row is right.'
          : 'A file with one row per person. Nothing is saved until every row is right.'
      }
      size={structure ? 'wide' : 'default'}
      openParam="import"
      action={importMembers}
      submitLabel="Import people"
      successMessage="Imported."
    >
      {structure ? (
        <>
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
            <Button asChild variant="outline" size="sm" className="pointer-coarse:h-11">
              <a href="/samples/people-university.csv" download>
                <DownloadSimpleIcon /> Download a sample
              </a>
            </Button>
            <p className="text-muted-foreground text-[0.8125rem]">It has every column, each with an example.</p>
          </div>
          {file}
          <ul className="text-muted-foreground grid list-disc gap-1 pl-5 text-[0.8125rem]">
            <li>A student without an e-mail signs in with their roll number and a PIN you print.</li>
            <li>Students join the classes of their section by themselves.</li>
            <li>Someone who is here already keeps their name and role. Their batch, section and ids are put right.</li>
          </ul>
          <MoreOptions title="What each column holds" note="for students and staff">
            <div className="grid items-start gap-3 sm:grid-cols-2">
              <Columns title="For each student" columns={STUDENT_COLUMNS} />
              <Columns title="For each teacher" columns={STAFF_COLUMNS} />
            </div>
          </MoreOptions>
        </>
      ) : (
        <>
          <p className="text-sm leading-relaxed">
            Columns: <b className="font-semibold">email</b>, <b className="font-semibold">name</b> (optional),{' '}
            <b className="font-semibold">role</b> (optional; Student if empty).{' '}
            <a
              href="/samples/people.csv"
              download
              className="inline-flex min-h-6 items-center gap-1 font-medium underline underline-offset-4 pointer-coarse:min-h-11"
            >
              <DownloadSimpleIcon /> Download a sample
            </a>
          </p>
          {file}
        </>
      )}
    </FormDialog>
  );
}
