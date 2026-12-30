import type { ReactNode } from 'react';
import {
  changeMemberDetails,
  changeMemberRoles,
  removeMember,
  sendMemberReset,
  setMemberStatus,
  transferOwnership,
} from './actions';
import { MoveEmail } from './move-email';
import { NewPin } from './new-pin';
import { RoleChoice } from './role-choice';
import { ActionForm, Field } from '@/components/action-form';
import { Choice } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { PasswordInput } from '@/components/password-input';
import { PeoplePicker } from '@/components/people-picker';
import { Fact } from '@/components/section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Viewer } from '@/lib/auth/session';
import { whatTheyHold } from '@/lib/data/handover';
import type { Person } from '@/lib/data/meetings';
import { canTeach } from '@/lib/data/members';
import { getMemberPlaces, type MemberDetail, type MemberPlaces, type RoleOption } from '@/lib/data/people';
import { holdsSentence, needsHeir, type Holds } from '@/lib/domain/membership';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { formatDate, formatDateTime } from '@/lib/format';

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
  const may = person.resettable && viewer.permissions.has('members.reset');
  const resets = may && person.email !== null;
  const studies = person.student && (person.status === 'active' || person.status === 'invited');
  const pins = may && studies;
  const moves = manages && studies && person.roleIds.length === 1;
  const owns = viewer.membership?.presets.includes('owner') ?? false;
  const [places, holds, teaches] = await Promise.all([
    manages ? getMemberPlaces() : null,
    manages ? whatTheyHold(person.id) : null,
    manages ? canTeach(viewer.id) : false,
  ]);
  // Chosen at first to take over (J5): whoever is acting, when they can teach.
  const me = teaches ? [{ id: viewer.id, name: viewer.name, detail: viewer.email ?? '', staff: true }] : [];
  const { details } = person;
  const limits = [...person.schools, ...person.departments, ...person.batches].map((x) => x.name);
  return (
    <>
      {/* M21 (STO-17): pausing a student who paid is not a way round a refund. */}
      {person.paidFor && (
        <p role="status" className="bg-brand-soft rounded-xl px-4 py-3 text-[0.9375rem]">
          {person.name} paid for {person.paidFor}. Refund it, or let them back in.
        </p>
      )}
      <Block title="Roles" action={places && <EditRoles person={person} roles={roles} places={places} />}>
        <Fact label="Holds">{person.roleNames.join(', ')}</Fact>
        {limits.length > 0 && <Fact label="Only in">{limits.join(', ')}</Fact>}
        {person.lastDay && <Fact label="Last day">{formatDate(istDateToDate(person.lastDay))}</Fact>}
      </Block>
      <Block title="Signing in" action={moves && <MoveEmail person={person} />}>
        <Fact label={person.email ? 'E-mail' : 'ID'}>{person.email ?? person.loginId}</Fact>
        {person.email && person.loginId && <Fact label="ID">{person.loginId}</Fact>}
        {person.bounces && (
          <div className="col-span-full">
            <dt className="sr-only">Its e-mails</dt>
            <dd className="text-destructive">E-mails to this address come back. Ask them for one that works.</dd>
          </div>
        )}
        {/* M21 (D23): only where the student agreed, and only for whoever may see it. */}
        {person.phone && <Fact label="Phone">{person.phone}</Fact>}
        {person.moveTo && <Fact label="Asked to confirm">{person.moveTo}</Fact>}
        {person.movedTo && <Fact label="Moved to">{person.movedTo}</Fact>}
        <Fact label="Last signed in">{person.lastLoginAt ? formatDateTime(person.lastLoginAt) : 'Not yet'}</Fact>
      </Block>
      {structure && (
        <Block title="Details" action={places && <EditDetails person={person} places={places} />}>
          <Fact label="Roll number">{details.rollNo ?? '—'}</Fact>
          <Fact label="Employee id">{details.employeeId ?? '—'}</Fact>
          <Fact label="Department">{details.department?.name ?? '—'}</Fact>
          <Fact label="Programme">{details.program?.name ?? '—'}</Fact>
          <Fact label="Batch">{details.intake?.name ?? '—'}</Fact>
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
      {(manages || resets || pins) && (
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
          {pins && <NewPin person={{ id: person.id, name: person.name, loginId: person.loginId }} />}
          {manages && owns && person.status === 'active' && <MakeOwner person={person} here={here} />}
          {holds && person.status === 'suspended' && (
            <ActionForm action={setMemberStatus} submitLabel="Restore" submitVariant="outline" submitSize="sm">
              <input type="hidden" name="memberId" value={person.id} />
              <input type="hidden" name="status" value="active" />
            </ActionForm>
          )}
          {holds && (person.status === 'active' || person.status === 'invited') && (
            <Suspend person={person} here={here} holds={holds} me={me} />
          )}
          {holds && <Remove person={person} here={here} holds={holds} me={me} />}
        </div>
      )}
      {!person.changeable && (
        <p className="text-muted-foreground border-t pt-5 text-sm">
          {person.movedTo
            ? `${person.name} was moved to ${person.movedTo}. Their records are with that e-mail now.`
            : person.self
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
  const today = istDayKey(new Date());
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
        runs={places.runs}
        inRuns={person.batches.map((run) => run.id)}
      />
      <Field name="lastDay" label="Last day" hint="They can sign in until the end of this day.">
        <Input
          name="lastDay"
          type="date"
          // One that has passed may stay as it is.
          min={person.lastDay && person.lastDay < today ? person.lastDay : today}
          defaultValue={person.lastDay ?? ''}
          className="sm:w-48"
        />
      </Field>
    </FormDialog>
  );
}

// The structure module's six details (§7.3). An emptied field is cleared.
function EditDetails({ person, places }: { person: MemberDetail; places: MemberPlaces }) {
  const { details } = person;
  const pick = (name: string, label: string, options: MemberPlaces['intakes'], value: string | undefined) => (
    <Choice
      name={name}
      label={label}
      none="None"
      options={options.map((o) => ({ value: o.id, label: o.label }))}
      defaultValue={value ?? ''}
    />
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
      <Field name="rollNo" label="Roll number">
        <Input name="rollNo" maxLength={30} defaultValue={details.rollNo ?? ''} className="sm:w-60" />
      </Field>
      <Field name="employeeId" label="Employee id">
        <Input name="employeeId" maxLength={30} defaultValue={details.employeeId ?? ''} className="sm:w-60" />
      </Field>
      {pick('departmentId', 'Department', places.departments, details.department?.id)}
      {pick('programId', 'Programme', places.programs, details.program?.id)}
      {pick('intakeId', 'Batch', places.intakes, details.intake?.id)}
      <Field name="section" label="Section">
        <Input name="section" maxLength={10} defaultValue={details.section ?? ''} className="sm:w-24" />
      </Field>
    </FormDialog>
  );
}

type Leaving = { person: MemberDetail; here: string; holds: Holds; me: Person[] };

function Suspend({ person, here, holds, me }: Leaving) {
  const label = 'Suspend in this workspace';
  const title = `Suspend ${person.name}?`;
  const message = `They cannot use ${here} until you restore them. Nothing of theirs is deleted.`;
  const fields = (
    <>
      <input type="hidden" name="memberId" value={person.id} />
      <input type="hidden" name="status" value="suspended" />
    </>
  );
  if (!needsHeir(holds, 'suspended')) {
    return (
      <ActionForm
        action={setMemberStatus}
        submitLabel={label}
        submitVariant="outline"
        submitSize="sm"
        confirm={{ title, message }}
      >
        {fields}
      </ActionForm>
    );
  }
  return (
    <FormDialog
      trigger={<Edit label={label} />}
      icon={<PageIcon name="users" className="size-8" />}
      title={title}
      description={message}
      action={setMemberStatus}
      submitLabel={`Suspend ${person.name}`}
      successMessage={`${person.name} is suspended.`}
    >
      {fields}
      <p className="text-sm leading-relaxed">{holdsSentence(person.name, holds)}</p>
      <WhoTakesOver
        me={me}
        hint={`They work beside ${person.name}, who keeps everything for the day you restore them.`}
      />
    </FormDialog>
  );
}

function Remove({ person, here, holds, me }: Leaving) {
  const label = `Remove ${person.name}`;
  const title = `Remove ${person.name} from ${here}?`;
  const message = 'Their submissions and marks stay. They lose access now.';
  const id = <input type="hidden" name="memberId" value={person.id} />;
  if (!needsHeir(holds, 'removed')) {
    return (
      <ActionForm
        action={removeMember}
        submitLabel={label}
        submitVariant="destructive"
        submitSize="sm"
        confirm={{ title, message }}
      >
        {id}
      </ActionForm>
    );
  }
  return (
    <FormDialog
      trigger={
        <Button variant="destructive" size="sm">
          {label}
        </Button>
      }
      icon={<PageIcon name="users" className="size-8" />}
      title={title}
      description={message}
      action={removeMember}
      submitLabel={`Remove ${person.name} and hand over`}
      submitVariant="destructive"
      successMessage={`${person.name} is removed.`}
    >
      {id}
      <p className="text-sm leading-relaxed">{holdsSentence(person.name, holds)}</p>
      <WhoTakesOver me={me} hint="All of it becomes theirs." />
    </FormDialog>
  );
}

function WhoTakesOver({ me, hint }: { me: Person[]; hint: string }) {
  return (
    <PeoplePicker
      name="heirId"
      label="Who takes over?"
      hint={hint}
      initial={me}
      max={1}
      scope="heir"
      placeholder="Search people who can teach"
    />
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
