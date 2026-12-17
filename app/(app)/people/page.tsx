import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { DownloadSimpleIcon, FileArrowUpIcon, UserPlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { addMembers, importMembers, setJoining } from './actions';
import { MemberPanel } from './member-panel';
import { PeopleTabs } from './tabs';
import { Field, FieldErrors } from '@/components/action-form';
import { CopyButton } from '@/components/copy-button';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { SidePanel } from '@/components/side-panel';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { workspaceUrl } from '@/lib/auth/address';
import { requireViewer } from '@/lib/auth/session';
import { getJoining, getMember, givableRoles, listMembers, roleOptions, type RoleOption } from '@/lib/data/people';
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
});

const STATUS = { invited: 'Invited', active: 'Active', suspended: 'Suspended', ended: 'Ended' } as const;

// M19 T8 (J2, J5, §7.3): the people of the workspace. Who is here and what they may do are access facts: live.
export default async function PeoplePage({ searchParams }: PageProps<'/people'>) {
  await connection();
  const viewer = await requireViewer('members.view');
  const { page, q, role, member } = Search.parse(await searchParams);
  const manages = viewer.permissions.has('members.manage');
  const [{ rows, total }, roles, givable, joining, person] = await Promise.all([
    listMembers({ q, roleId: role, page }),
    roleOptions(),
    manages ? givableRoles() : [],
    getJoining(),
    member ? getMember(member) : null,
  ]);
  const query = Object.fromEntries(
    Object.entries({ q, role }).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
  const at = (over: Record<string, string>) => {
    const params = new URLSearchParams({ ...query, ...(page > 1 && { page: String(page) }), ...over });
    return params.size ? `/people?${params}` : '/people';
  };
  return (
    <>
      <PageHeader
        icon={<PageIcon name="users" />}
        title="People"
        actions={
          manages && (
            <>
              <ImportPeople />
              <AddPeople roles={givable.filter((r) => !(r.preset && PRESETS[r.preset].scope))} />
            </>
          )
        }
      >
        {viewer.workspace && (
          <SignInLine
            address={workspaceUrl(viewer.workspace.slug, '/')}
            joining={joining}
            canEdit={viewer.permissions.has('workspace.settings')}
          />
        )}
        <PeopleTabs />
        <FilterForm
          action="/people"
          submitLabel="Search"
          search={{ name: 'q', label: 'Search people', placeholder: 'Search name, e-mail or ID', defaultValue: q }}
        >
          <NativeSelect name="role" aria-label="Role" defaultValue={role ?? ''}>
            <NativeSelectOption value="">Any role</NativeSelectOption>
            {roles.map((r) => (
              <NativeSelectOption key={r.id} value={r.id}>
                {r.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FilterForm>
        <DataTable
          bare
          columns={[
            {
              header: 'Name',
              cell: (m) => (
                <Link
                  href={at({ member: m.id })}
                  scroll={false}
                  className="group flex min-w-0 items-center gap-3 outline-none"
                >
                  <Avatar className="size-9">
                    <AvatarFallback className="bg-brand-soft text-brand-ink text-xs font-semibold">
                      {initials(m.name)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="truncate font-medium group-hover:underline group-focus-visible:underline">
                    {m.name}
                  </span>
                </Link>
              ),
            },
            { header: 'E-mail or ID', cell: (m) => <span className="text-muted-foreground">{m.contact}</span> },
            { header: 'Roles', cell: (m) => m.roleNames.join(', ') },
            { header: 'Status', cell: (m) => <Badge variant={statusTone(m.status)}>{STATUS[m.status]}</Badge> },
          ]}
          rows={rows}
          rowKey={(m) => m.id}
          total={total}
          page={page}
          pageSize={pageSize}
          query={query}
          path="/people"
          empty="Nobody matches this search."
        />
        {manages && total === 1 && !q && !role && (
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
            submitLabel="Save"
            successMessage="Saved."
          >
            <RadioGroup name="joining" defaultValue={joining}>
              {(['anyone', 'added'] as const).map((value) => (
                <label key={value} className="flex items-center gap-3 text-sm">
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

// J2 steps 2 and 3. The roles are those the viewer may give; more than six become a dropdown (§7.3).
function AddPeople({ roles }: { roles: RoleOption[] }) {
  const student = roles.find((r) => r.preset === 'student')?.id ?? roles[0]?.id;
  return (
    <FormDialog
      trigger={
        <Button>
          <UserPlusIcon weight="duotone" /> Add people
        </Button>
      }
      icon={<PageIcon name="users" className="size-8" />}
      title="Add people"
      description="Each person gets an e-mail. Someone without an account is asked to create one."
      openParam="people"
      action={addMembers}
      submitLabel="Add people"
      successMessage="Added."
    >
      <Field name="emails" label="E-mail addresses" hint="One per line, up to 50.">
        <Textarea name="emails" required rows={5} spellCheck={false} placeholder="meera@example.com" />
      </Field>
      {roles.length > 6 ? (
        <Field name="roleId" label="Role">
          <NativeSelect name="roleId" defaultValue={student}>
            {roles.map((r) => (
              <NativeSelectOption key={r.id} value={r.id}>
                {r.name}: {r.description.charAt(0).toLowerCase() + r.description.slice(1)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
      ) : (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Role</legend>
          <RadioGroup name="roleId" defaultValue={student}>
            {roles.map((r) => (
              <label key={r.id} className="flex items-start gap-3 text-sm leading-snug">
                <RadioGroupItem value={r.id} className="mt-0.5" />
                <span>
                  <b className="font-medium">{r.name}</b>
                  <span className="text-muted-foreground"> · {r.description}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
          <FieldErrors name="roleId" />
        </fieldset>
      )}
    </FormDialog>
  );
}

// J2 step 4.
function ImportPeople() {
  return (
    <FormDialog
      trigger={
        <Button variant="outline">
          <FileArrowUpIcon weight="duotone" /> Import from a file
        </Button>
      }
      icon={<PageIcon name="imports" className="size-8" />}
      title="Import from a file"
      description="A CSV file with one row per person. Nothing is saved until every row is right."
      openParam="import"
      action={importMembers}
      submitLabel="Import people"
      successMessage="Imported."
    >
      <p className="text-sm leading-relaxed">
        Columns: <b className="font-semibold">email</b>, <b className="font-semibold">name</b> (optional),{' '}
        <b className="font-semibold">role</b> (optional; Student if empty).{' '}
        <a
          href="/samples/people.csv"
          download
          className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
        >
          <DownloadSimpleIcon /> Download a sample
        </a>
      </p>
      <Field name="file" label="CSV file">
        <Input name="file" type="file" accept=".csv,text/csv" required />
      </Field>
    </FormDialog>
  );
}
