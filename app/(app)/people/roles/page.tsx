import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { PeopleTabs } from '../tabs';
import { deleteRole, saveRole } from './actions';
import { RoleFields, type Start } from './role-fields';
import { ActionForm } from '@/components/action-form';
import { DataTable } from '@/components/data-table';
import { FormDialog } from '@/components/form-dialog';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { SidePanel } from '@/components/side-panel';
import { Button } from '@/components/ui/button';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { getRole, listRoles, type RoleRow } from '@/lib/data/roles';
import { aboutCourses } from '@/lib/domain/modules';
import { grantsOf, permissionGroups, presetsOf, roleLine } from '@/lib/domain/permissions';
import { objectId } from '@/lib/schemas/common';
import { MODULE_KEYS, type ModuleKey } from '@/lib/schemas/modules';
import { PERMISSIONS, PRESETS } from '@/lib/schemas/permissions';
import { WORKSPACE_LIMITS } from '@/lib/schemas/workspace';

export const metadata: Metadata = { title: 'Roles' };

const Search = z.object({ role: objectId.optional().catch(undefined) });
const people = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'person' : 'people'}`;

// M19 T8 (J4, §7.4): the workspace's roles, the presets first; a workspace writes up to 20 of its own.
export default async function RolesPage({ searchParams }: PageProps<'/people/roles'>) {
  await connection();
  const viewer = await requireViewer('members.view');
  const { role: open } = Search.parse(await searchParams);
  const [roles, role] = await Promise.all([listRoles(), open ? getRole(open) : null]);
  const own = roles.filter((r) => !r.preset).length;
  return (
    <>
      <PageHeader
        icon={<PageIcon name="users" />}
        title="People"
        actions={
          viewer.permissions.has('roles.manage') &&
          (own < WORKSPACE_LIMITS.customRoles ? (
            <FormDialog
              trigger={
                <Button>
                  <PlusIcon /> New role
                </Button>
              }
              size="wide"
              icon={<PageIcon name="users" className="size-8" />}
              title="New role"
              openParam="role"
              steps={2}
              action={saveRole}
              submitLabel="Create role"
              successMessage="Role created."
            >
              <RoleFields starts={startsFor(viewer)} groups={offered(viewer)} />
            </FormDialog>
          ) : (
            <p className="text-muted-foreground text-sm">
              A workspace can have {WORKSPACE_LIMITS.customRoles} roles of its own.
            </p>
          ))
        }
      >
        <PeopleTabs viewer={viewer} />
        <DataTable
          bare
          columns={[
            {
              header: 'Role',
              cell: (r) => (
                <Link
                  href={`/people/roles?role=${r.id}`}
                  scroll={false}
                  className="font-medium underline-offset-4 outline-none hover:underline focus-visible:underline"
                >
                  {r.name}
                </Link>
              ),
            },
            { header: 'Who it is for', cell: (r) => <span className="text-muted-foreground">{r.description}</span> },
            { header: 'People', cell: (r) => r.people.toLocaleString('en-IN'), className: 'text-right tabular-nums' },
          ]}
          rows={roles}
          rowKey={(r) => r.id}
          empty="No roles."
        />
      </PageHeader>
      {role && (
        <SidePanel title={role.name} description={role.description} closeHref="/people/roles">
          <RolePanel role={role} viewer={viewer} />
        </SidePanel>
      )}
    </>
  );
}

const modulesOf = (viewer: Viewer): ModuleKey[] => viewer.workspace?.modules ?? [];

// Only what the viewer can do themselves is offered (WSP-14), in the parts that are on.
const offered = (viewer: Viewer) =>
  permissionGroups(modulesOf(viewer))
    .map((group) => ({ ...group, permissions: group.permissions.filter((p) => viewer.permissions.has(p.key)) }))
    .filter((group) => group.permissions.length > 0);

function startsFor(viewer: Viewer): Start[] {
  const kind = viewer.workspace?.kind;
  if (!kind) return [];
  return presetsOf(kind)
    .filter((key) => key !== 'owner')
    .map((key) => ({
      key,
      name: PRESETS[key].name,
      line: roleLine({ preset: key, description: '' }, modulesOf(viewer)),
      permissions: [...grantsOf([{ preset: key, permissions: [] }])].filter((p) => viewer.permissions.has(p)),
    }));
}

function RolePanel({ role, viewer }: { role: RoleRow & { changeable: boolean }; viewer: Viewer }) {
  const on = new Set(modulesOf(viewer));
  // M20b (Q8): where there are no courses, what the role could do in them is not shown; it comes back with them.
  const groups = permissionGroups(MODULE_KEYS)
    .map((group) => ({ ...group, permissions: group.permissions.filter((p) => role.permissions.includes(p.key)) }))
    .filter(
      (group) =>
        group.permissions.length > 0 &&
        (on.has('courses') || !aboutCourses(group.permissions.map((p) => PERMISSIONS[p.key].module))),
    );
  return (
    <>
      <p className="text-sm">
        {role.people === 0
          ? 'Nobody has this role.'
          : `${people(role.people)} ${role.people === 1 ? 'has' : 'have'} it.`}
      </p>
      {groups.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {on.has('courses')
            ? 'Nothing beyond the courses and tests they are in. A teacher adds them to those.'
            : 'Nothing beyond the tests given to them.'}
        </p>
      ) : (
        groups.map((group) => (
          <section key={group.title} className="grid gap-2">
            <h3 className="text-[0.9375rem] font-semibold">
              {group.title}
              {group.permissions.every((p) => !on.has(PERMISSIONS[p.key].module)) && (
                <span className="text-muted-foreground font-normal"> · off in this workspace</span>
              )}
            </h3>
            <ul className="grid list-disc gap-1.5 pl-5 text-sm">
              {group.permissions.map((p) => (
                <li key={p.key}>{p.label}</li>
              ))}
            </ul>
          </section>
        ))
      )}
      {role.preset ? (
        <p className="text-muted-foreground border-t pt-5 text-sm">
          This role comes with every workspace and cannot be changed. Start a role of your own from it.
        </p>
      ) : role.changeable ? (
        <div className="grid gap-3 border-t pt-5">
          <div className="flex flex-wrap gap-2">
            <FormDialog
              trigger={
                <Button variant="outline" size="sm">
                  Edit
                </Button>
              }
              size="wide"
              icon={<PageIcon name="users" className="size-8" />}
              title={`Edit ${role.name}`}
              steps={2}
              action={saveRole}
              submitLabel="Save role"
              successMessage="Saved."
            >
              <RoleFields
                starts={startsFor(viewer)}
                groups={offered(viewer)}
                role={{ ...role, basedOn: role.basedOn ?? 'student' }}
              />
            </FormDialog>
            {role.people === 0 && (
              <ActionForm
                action={deleteRole}
                submitLabel="Delete role"
                submitVariant="destructive"
                submitSize="sm"
                confirm={{ title: `Delete the role ${role.name}?`, message: 'Nobody has it. This cannot be undone.' }}
              >
                <input type="hidden" name="roleId" value={role.id} />
              </ActionForm>
            )}
          </div>
          {role.people > 0 && (
            <p className="text-muted-foreground text-sm">
              To delete it, give {role.people === 1 ? 'the person' : `the ${people(role.people)}`} who{' '}
              {role.people === 1 ? 'has' : 'have'} it another role first.
            </p>
          )}
        </div>
      ) : (
        viewer.permissions.has('roles.manage') && (
          <p className="text-muted-foreground border-t pt-5 text-sm">
            Only someone who can do all of this can change the role.
          </p>
        )
      )}
    </>
  );
}
