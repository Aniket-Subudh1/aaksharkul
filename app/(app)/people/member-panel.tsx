import type { ReactNode } from 'react';
import {
  changeMemberDetails,
  changeMemberRoles,
  removeMember,
  sendMemberReset,
  setMemberStatus,
  transferOwnership,
} from './actions';
import { RoleChoice } from './role-choice';
import { ActionForm, Field } from '@/components/action-form';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { PasswordInput } from '@/components/password-input';
import { Fact } from '@/components/section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import type { Viewer } from '@/lib/auth/session';
import { getMemberPlaces, type MemberDetail, type MemberPlaces, type RoleOption } from '@/lib/data/people';
import { formatDateTime } from '@/lib/format';

// J5: one person, read-only, with what the viewer may do about them. Nothing is offered on oneself, on the owner, or on
// someone who holds more than the viewer (WSP-14).
export async function MemberPanel({
  person,
  viewer,
  roles,
}: {
  person: MemberDetail;
  viewer: Viewer;
  roles: RoleOption[];
}) {
  const here = viewer.workspace?.name ?? '';
  const structure = viewer.workspace?.modules.includes('structure') ?? false;
  const manages = person.changeable && viewer.permissions.has('members.manage');
  const resets = person.changeable && person.email !== null && viewer.permissions.has('members.reset');
  const owns = viewer.membership?.presets.includes('owner') ?? false;
  const places = manages ? await getMemberPlaces() : null;
  const { details } = person;
  const limits = [...person.schools, ...person.departments].map((x) => x.name);
  return (
    <>
      <Block title="Roles" action={places && <EditRoles person={person} roles={roles} places={places} />}>
        <Fact label="Holds">{person.roleNames.join(', ')}</Fact>
        {limits.length > 0 && <Fact label="Only in">{limits.join(', ')}</Fact>}
      </Block>
      <Block title="Signing in">
        <Fact label={person.email ? 'E-mail' : 'ID'}>{person.email ?? person.loginId}</Fact>
        {person.email && person.loginId && <Fact label="ID">{person.loginId}</Fact>}
        <Fact label="Last signed in">{person.lastLoginAt ? formatDateTime(person.lastLoginAt) : 'Not yet'}</Fact>
      </Block>
      {structure && (
        <Block title="Details" action={places && <EditDetails person={person} places={places} />}>
          <Fact label="Roll number">{details.rollNo ?? '—'}</Fact>
          <Fact label="Employee id">{details.employeeId ?? '—'}</Fact>
          <Fact label="Department">{details.department?.name ?? '—'}</Fact>
          <Fact label="Programme">{details.program?.name ?? '—'}</Fact>
          <Fact label="Batch">{details.batch?.name ?? '—'}</Fact>
          <Fact label="Section">{details.section ?? '—'}</Fact>
        </Block>
      )}
      {person.courses.length > 0 && (
        <section className="grid gap-3">
          <h3 className="text-[0.9375rem] font-semibold">Takes</h3>
          <ul className="grid list-disc gap-1.5 pl-5 text-sm">
            {person.courses.map((course) => (
              <li key={course.id}>{course.name}</li>
            ))}
          </ul>
          {person.courseCount > person.courses.length && (
            <p className="text-muted-foreground text-sm">and {person.courseCount - person.courses.length} more</p>
          )}
        </section>
      )}
      {(manages || resets) && (
        <div className="flex flex-wrap gap-2 border-t pt-5">
          {resets && (
            <ActionForm
              action={sendMemberReset}
              submitLabel="Send password reset link"
              submitVariant="outline"
              submitSize="sm"
              successMessage="The link is on its way."
            >
              <input type="hidden" name="memberId" value={person.id} />
            </ActionForm>
          )}
          {manages && owns && person.status === 'active' && <MakeOwner person={person} here={here} />}
          {manages && (
            <ActionForm
              action={setMemberStatus}
              submitLabel={person.status === 'suspended' ? 'Restore' : 'Suspend in this workspace'}
              submitVariant="outline"
              submitSize="sm"
              confirm={
                person.status === 'suspended'
                  ? undefined
                  : {
                      title: `Suspend ${person.name}?`,
                      message: `They cannot use ${here} until you restore them. Nothing of theirs is deleted.`,
                    }
              }
            >
              <input type="hidden" name="memberId" value={person.id} />
              <input type="hidden" name="status" value={person.status === 'suspended' ? 'active' : 'suspended'} />
            </ActionForm>
          )}
          {manages && (
            <ActionForm
              action={removeMember}
              submitLabel={`Remove ${person.name}`}
              submitVariant="destructive"
              submitSize="sm"
              confirm={{
                title: `Remove ${person.name} from ${here}?`,
                message: 'Their submissions and marks stay. They lose access now.',
              }}
            >
              <input type="hidden" name="memberId" value={person.id} />
            </ActionForm>
          )}
        </div>
      )}
      {!person.changeable && (
        <p className="text-muted-foreground border-t pt-5 text-sm">
          {person.self
            ? 'This is you. Someone else who runs this workspace changes your roles.'
            : person.owner
              ? `${person.name} owns this workspace. Only they can hand it over.`
              : `Only someone with the same permissions can change ${person.name}.`}
        </p>
      )}
    </>
  );
}

function Block({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[0.9375rem] font-semibold">{title}</h3>
        {action}
      </div>
      <dl className="grid grid-cols-2 gap-x-5 gap-y-3 text-sm">{children}</dl>
    </section>
  );
}

const Edit = ({ label }: { label: string }) => (
  <Button variant="outline" size="sm">
    {label}
  </Button>
);

function EditRoles({ person, roles, places }: { person: MemberDetail; roles: RoleOption[]; places: MemberPlaces }) {
  return (
    <FormDialog
      trigger={<Edit label="Edit roles" />}
      icon={<PageIcon name="users" className="size-8" />}
      title={`${person.name}’s roles`}
      description="They can do everything any of these roles allows."
      action={changeMemberRoles}
      submitLabel="Save roles"
      successMessage="Saved."
    >
      <input type="hidden" name="memberId" value={person.id} />
      <RoleChoice
        roles={roles}
        chosen={person.roleIds}
        schools={places.schools}
        departments={places.departments}
        inSchools={person.schools.map((s) => s.id)}
        inDepartments={person.departments.map((d) => d.id)}
      />
    </FormDialog>
  );
}

// The structure module's six details (§7.3). An emptied field is cleared.
function EditDetails({ person, places }: { person: MemberDetail; places: MemberPlaces }) {
  const { details } = person;
  const pick = (name: string, label: string, options: MemberPlaces['batches'], value: string | undefined) => (
    <Field name={name} label={label}>
      <NativeSelect name={name} defaultValue={value ?? ''}>
        <NativeSelectOption value="">None</NativeSelectOption>
        {options.map((o) => (
          <NativeSelectOption key={o.id} value={o.id}>
            {o.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Field>
  );
  return (
    <FormDialog
      trigger={<Edit label="Edit details" />}
      icon={<PageIcon name="users" className="size-8" />}
      title={`${person.name}’s details`}
      action={changeMemberDetails}
      submitLabel="Save details"
      successMessage="Saved."
    >
      <input type="hidden" name="memberId" value={person.id} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field name="rollNo" label="Roll number">
          <Input name="rollNo" maxLength={30} defaultValue={details.rollNo ?? ''} />
        </Field>
        <Field name="employeeId" label="Employee id">
          <Input name="employeeId" maxLength={30} defaultValue={details.employeeId ?? ''} />
        </Field>
        {pick('departmentId', 'Department', places.departments, details.department?.id)}
        {pick('programId', 'Programme', places.programs, details.program?.id)}
        {pick('batchId', 'Batch', places.batches, details.batch?.id)}
        <Field name="section" label="Section">
          <Input name="section" maxLength={10} defaultValue={details.section ?? ''} />
        </Field>
      </div>
    </FormDialog>
  );
}

function MakeOwner({ person, here }: { person: MemberDetail; here: string }) {
  return (
    <FormDialog
      trigger={<Edit label="Make owner" />}
      icon={<PageIcon name="key" className="size-8" />}
      title={`Make ${person.name} the owner?`}
      description={`${person.name} will own ${here} and its earnings. You become an Admin, and only they can give it back.`}
      action={transferOwnership}
      submitLabel={`Make ${person.name} the owner`}
      submitVariant="destructive"
      successMessage={`${person.name} owns ${here} now.`}
    >
      <input type="hidden" name="memberId" value={person.id} />
      <Field name="password" label="Your password">
        <PasswordInput name="password" autoComplete="current-password" required />
      </Field>
    </FormDialog>
  );
}
