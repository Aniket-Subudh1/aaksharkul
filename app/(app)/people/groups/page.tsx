import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { PeopleTabs } from '../tabs';
import { deleteGroup, saveGroup, takeFromGroup } from './actions';
import { AddToGroup } from './add-to-group';
import { ActionForm, Field } from '@/components/action-form';
import { DataTable, PageNav } from '@/components/data-table';
import { FormDialog } from '@/components/form-dialog';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { SidePanel } from '@/components/side-panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { requireViewer } from '@/lib/auth/session';
import { listGroupMembers, listGroups } from '@/lib/data/groups';
import { objectId, page as pageParam } from '@/lib/schemas/common';
import { GROUP_LIMITS } from '@/lib/schemas/workspace';

export const metadata: Metadata = { title: 'Groups' };

const Search = z.object({ group: objectId.optional().catch(undefined), page: pageParam });
const students = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'student' : 'students'}`;
const PATH = '/people/groups';

// M20 (SMP-15, §4.10): lists of the workspace's students to send a notice to. A row opens its students in a panel.
export default async function GroupsPage({ searchParams }: PageProps<'/people/groups'>) {
  await connection();
  const viewer = await requireViewer('members.view');
  const { group: open, page } = Search.parse(await searchParams);
  const [groups, group] = await Promise.all([listGroups(), open ? listGroupMembers(open, page) : null]);
  const manage = viewer.permissions.has('members.manage');
  return (
    <>
      <PageHeader
        icon={<PageIcon name="users" />}
        title="People"
        actions={
          manage &&
          groups.length < GROUP_LIMITS.perWorkspace && (
            <FormDialog
              trigger={
                <Button>
                  <PlusIcon /> New group
                </Button>
              }
              icon={<PageIcon name="users" className="size-8" />}
              title="New group"
              description={
                viewer.workspace?.modules.includes('tests')
                  ? 'A list of students, to give tests and send notices to.'
                  : 'A list of students to send a notice to. It opens no course to them.'
              }
              openParam="group"
              action={saveGroup}
              submitLabel="Create group"
              successMessage="Group created. Open it to add students."
            >
              <GroupName />
            </FormDialog>
          )
        }
      >
        <PeopleTabs viewer={viewer} />
        <DataTable
          bare
          columns={[
            {
              header: 'Group',
              cell: (g) => (
                <Link
                  href={`${PATH}?group=${g.id}`}
                  scroll={false}
                  className="font-medium underline-offset-4 outline-none hover:underline focus-visible:underline"
                >
                  {g.name}
                </Link>
              ),
            },
            { header: 'Students', cell: (g) => g.people.toLocaleString('en-IN'), className: 'text-right tabular-nums' },
          ]}
          rows={groups}
          rowKey={(g) => g.id}
          empty={
            manage
              ? 'No groups yet. Make one, such as "NEET 2027 evening", to write to those students at once.'
              : 'No groups yet.'
          }
        />
      </PageHeader>
      {group && open && (
        <SidePanel
          title={group.name}
          description={group.total === 0 ? 'Nobody in it yet.' : students(group.total)}
          closeHref={PATH}
        >
          {manage && (
            <div className="flex flex-wrap gap-2">
              <AddToGroup groupId={open} name={group.name} />
              <FormDialog
                trigger={
                  <Button size="sm" variant="outline">
                    Rename
                  </Button>
                }
                icon={<PageIcon name="users" className="size-8" />}
                title="Rename the group"
                action={saveGroup}
                submitLabel="Save changes"
                successMessage="Saved."
              >
                <input type="hidden" name="groupId" value={open} />
                <GroupName value={group.name} />
              </FormDialog>
              <ActionForm
                action={deleteGroup}
                submitLabel="Delete group"
                submitVariant="destructive"
                submitSize="sm"
                confirm={{
                  title: `Delete ${group.name}?`,
                  message: 'Its students stay in the workspace; only the list goes. This cannot be undone.',
                }}
              >
                <input type="hidden" name="groupId" value={open} />
              </ActionForm>
            </div>
          )}
          {group.rows.length > 0 && (
            <ul className="grid divide-y">
              {group.rows.map((m) => (
                <li key={m.id} className="flex items-center gap-3 py-2.5">
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate text-[0.9375rem] font-medium">{m.name}</span>
                    <span className="text-muted-foreground truncate text-sm">{m.contact}</span>
                  </span>
                  {manage && (
                    <ActionForm action={takeFromGroup} submitLabel="Remove" submitVariant="outline" submitSize="sm">
                      <input type="hidden" name="groupId" value={open} />
                      <input type="hidden" name="memberId" value={m.id} />
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          )}
          {group.total > group.rows.length && (
            <PageNav
              shown={group.rows.length}
              total={group.total}
              page={page}
              pageSize={10}
              query={{ group: open }}
              path={PATH}
            />
          )}
        </SidePanel>
      )}
    </>
  );
}

function GroupName({ value }: { value?: string }) {
  return (
    <Field name="name" label="Name">
      <Input
        name="name"
        required
        minLength={GROUP_LIMITS.nameMin}
        maxLength={GROUP_LIMITS.nameMax}
        defaultValue={value}
        placeholder="NEET 2027 evening"
        autoComplete="off"
      />
    </Field>
  );
}
