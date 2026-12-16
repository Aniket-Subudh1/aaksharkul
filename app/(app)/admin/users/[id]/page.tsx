import { cacheLife } from 'next/cache';
import { Preload } from '@/components/preload';
import { type ReactNode } from 'react';
import type { Metadata } from 'next';
import { PencilSimpleIcon, ProhibitIcon } from '@phosphor-icons/react/ssr';
import { sendResetLink, setUserStatus, updateUserRoles } from '../actions';
import { ActionForm, Field, FieldErrors } from '@/components/action-form';
import { FormDialog } from '@/components/form-dialog';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Fact, Section } from '@/components/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { requireViewer } from '@/lib/auth/session';
import { getUserDetail, getUserFormOptions, type UserDetail, type UserFormOptions } from '@/lib/data/users';
import { formatDateTime, statusTone } from '@/lib/format';

export const metadata: Metadata = { title: 'User' };

export default function UserPage({ params }: PageProps<'/admin/users/[id]'>) {
  return (
    <Preload>
      <User params={params} />
    </Preload>
  );
}

async function User({ params }: { params: PageProps<'/admin/users/[id]'>['params'] }) {
  'use cache: private';
  cacheLife('screen');
  const viewer = await requireViewer('members.view');
  const manages = viewer.permissions.has('members.manage');
  const [user, options] = await Promise.all([getUserDetail((await params).id), manages ? getUserFormOptions() : null]);
  const facts: [string, string | null][] = [
    ['Email', user.email],
    ['Roll number', user.rollNo],
    ['Employee id', user.employeeId],
    ['Department', user.department],
    ['School', user.school],
    ['Programme', user.program],
    ['Batch', user.batch],
    ['Section', user.section],
    ['Last sign-in', user.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'Never'],
  ];
  return (
    <>
      <PageHeader
        icon={<PageIcon name="badge" />}
        title={user.name}
        description={user.roleNames.join(', ')}
        actions={<Badge variant={statusTone(user.status)}>{user.status}</Badge>}
      />
      <div className="grid gap-8">
        <dl className="surface grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-x-6 gap-y-4 p-5">
          {facts
            .filter((f): f is [string, string] => f[1] !== null)
            .map(([label, value]) => (
              <Fact key={label} label={label}>
                {value}
              </Fact>
            ))}
        </dl>
        {user.presets.includes('student') && <Enrollments enrollments={user.enrollments} />}
        <Access user={user} options={options} canReset={viewer.permissions.has('members.reset')} />
      </div>
    </>
  );
}

function Enrollments({ enrollments }: { enrollments: UserDetail['enrollments'] }) {
  return (
    <Section
      icon={<PageIcon name="courses" className="size-8" />}
      title="Enrolments"
      description="The offerings this student is on."
    >
      {enrollments.length === 0 ? (
        <p className="surface text-muted-foreground p-5 text-sm">Not enrolled in any offering.</p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(18rem,1fr))] gap-3">
          {enrollments.map((e) => (
            <li key={e.offeringId} className="surface flex items-center justify-between gap-3 p-4 text-sm">
              <span className="font-medium">{e.title}</span>
              <Badge variant={statusTone(e.status)}>{e.status}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function AccessCard({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <li className="surface flex flex-col gap-4 p-5">
      <div className="flex items-start gap-3">
        <span className="icon-chip size-10 [&_svg]:size-5">{icon}</span>
        <div>
          <h3 className="font-medium">{title}</h3>
          <p className="text-muted-foreground text-sm">{description}</p>
        </div>
      </div>
      <div className="mt-auto">{children}</div>
    </li>
  );
}

// M19: roles and suspension are this workspace's (an account itself is the superadmin's to disable), and signing
// someone out everywhere stays their own action.
function Access({ user, options, canReset }: { user: UserDetail; options: UserFormOptions | null; canReset: boolean }) {
  const suspended = user.status === 'suspended';
  return (
    <Section
      icon={<PageIcon name="signin" className="size-8" />}
      title="Access"
      description="Every change here is recorded in the audit log."
    >
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4">
        {canReset && !suspended && (
          <AccessCard
            icon={<PageIcon name="envelope" className="size-8" />}
            title="Password link"
            description="Emails a link, valid for 30 minutes, to set a new password."
          >
            <ActionForm
              action={sendResetLink}
              submitLabel="Send password link"
              submitSize="sm"
              successMessage="The link has been queued."
            >
              <input type="hidden" name="userId" value={user.id} />
            </ActionForm>
          </AccessCard>
        )}
        {options && (
          <>
            <AccessCard
              icon={<PageIcon name="badge" className="size-8" />}
              title="Roles"
              description={user.roleNames.join(', ')}
            >
              <FormDialog
                trigger={
                  <Button variant="outline" size="sm">
                    <PencilSimpleIcon weight="duotone" /> Change roles
                  </Button>
                }
                icon={<PageIcon name="badge" className="size-8" />}
                title={`Roles of ${user.name}`}
                description="A student needs a batch, a head of department a department and a dean a school."
                action={updateUserRoles}
                submitLabel="Save roles"
                successMessage="Roles saved."
              >
                <input type="hidden" name="userId" value={user.id} />
                <fieldset className="grid gap-2">
                  <legend className="mb-2 text-sm font-medium">Roles</legend>
                  <div className="flex flex-wrap gap-2">
                    {options.roles.map((r) => (
                      <label
                        key={r.id}
                        className="ring-border has-checked:bg-primary/10 has-checked:ring-primary/40 flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 transition-colors"
                      >
                        <input
                          type="checkbox"
                          name="roleIds[]"
                          value={r.id}
                          defaultChecked={user.roleIds.includes(r.id)}
                          className="accent-primary size-4"
                        />
                        {r.name}
                      </label>
                    ))}
                  </div>
                  <FieldErrors name="roleIds[]" />
                </fieldset>
                <Field name="schoolId" label="School" hint="For a dean: the school whose departments they oversee.">
                  <NativeSelect name="schoolId" defaultValue={user.schoolId ?? ''} className="w-full">
                    <NativeSelectOption value="">None</NativeSelectOption>
                    {options.schools.map((sc) => (
                      <NativeSelectOption key={sc.id} value={sc.id}>
                        {sc.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
              </FormDialog>
            </AccessCard>
            <AccessCard
              icon={<ProhibitIcon weight="duotone" />}
              title={suspended ? 'Suspended here' : 'Membership'}
              description={
                suspended
                  ? 'The person cannot open this workspace.'
                  : 'Suspending keeps the person out of this workspace only.'
              }
            >
              <ActionForm
                action={setUserStatus}
                submitLabel={suspended ? 'Restore' : 'Suspend'}
                submitVariant={suspended ? 'default' : 'destructive'}
                submitSize="sm"
                confirm={
                  suspended
                    ? { title: 'Restore this person?', message: 'They can open this workspace again.' }
                    : { title: 'Suspend this person?', message: 'They can no longer open this workspace.' }
                }
              >
                <input type="hidden" name="userId" value={user.id} />
                <input type="hidden" name="status" value={suspended ? 'active' : 'suspended'} />
              </ActionForm>
            </AccessCard>
          </>
        )}
      </ul>
    </Section>
  );
}
