'use client';

import { useState } from 'react';
import { UserPlusIcon } from '@phosphor-icons/react';
import { addMembers, makeIds } from './actions';
import { keepSheet } from './sheet/kept-sheet';
import { Field, FieldErrors } from '@/components/action-form';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { PeopleInput, TYPED } from '@/components/people-input';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import type { RoleOption } from '@/lib/data/people';
import { isAddress, NOT_AN_ADDRESS, splitPeople } from '@/lib/domain/people-list';

const HOW = {
  email: 'With their e-mail and a code',
  id: 'With an ID and a PIN I give them',
} as const;
type How = keyof typeof HOW;

// J2 steps 2, 3 and 5: people by e-mail, who are invited, or students without one, who get an ID and a PIN and whose
// slips open next. The roles are those the viewer may give; more than six become a dropdown (§7.3).
export function AddPeople({ roles }: { roles: RoleOption[] }) {
  const [how, setHow] = useState<How>('email');
  const [people, setPeople] = useState<string[]>([]);
  const noteOf = (person: string) => (isAddress(person) ? undefined : { text: NOT_AN_ADDRESS, wrong: true });
  const student = roles.find((r) => r.preset === 'student');
  const make = async (input: FormData) => {
    const made = await makeIds(input);
    if (made.ok) keepSheet(made.data.sheet);
    return made;
  };
  // With who is still typed in the box; a line that is no address is refused by name.
  const add = async (input: FormData) => {
    const typed = splitPeople(String(input.get(TYPED) ?? ''));
    input.set('emails', [...people.filter((person) => !noteOf(person)), ...typed].join('\n'));
    const added = await addMembers(input);
    if (added.ok) setPeople([]);
    return added;
  };
  const going = people.filter((person) => !noteOf(person)).length;
  return (
    <FormDialog
      trigger={
        <Button>
          <UserPlusIcon weight="duotone" /> Add people
        </Button>
      }
      icon={<PageIcon name="users" className="size-8" />}
      title="Add people"
      description={
        how === 'email'
          ? 'Each person gets an e-mail. Someone without an account is asked to create one.'
          : 'For students without an e-mail. You print a slip for each, with their ID and PIN.'
      }
      openParam="people"
      action={how === 'email' ? add : make}
      submitLabel={how === 'id' ? 'Make IDs and PINs' : going > 1 ? `Add ${going} people` : 'Add people'}
      successMessage="Added."
    >
      {student && (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">How will they sign in?</legend>
          <RadioGroup value={how} onValueChange={(value) => setHow(value === 'id' ? 'id' : 'email')}>
            {(['email', 'id'] as const).map((value) => (
              <label key={value} className="flex items-center gap-3 text-sm">
                <RadioGroupItem value={value} /> {HOW[value]}
              </label>
            ))}
          </RadioGroup>
        </fieldset>
      )}
      {how === 'id' ? (
        <Field
          name="names"
          label="Names"
          hint="One per line, up to 200. You may put your own ID first: 21CS045, Ravi Kumar"
        >
          <Textarea key="names" name="names" required rows={7} spellCheck={false} placeholder="Ravi Kumar" />
        </Field>
      ) : (
        <>
          <PeopleInput
            name="emails"
            label="E-mail address"
            hint="Press Enter to add it to the list. Paste many at once, up to 50, and they are split for you."
            placeholder="meera@example.com"
            people={people}
            onChange={setPeople}
            noteOf={noteOf}
          />
          <Role roles={roles} first={student?.id ?? roles[0]?.id} />
        </>
      )}
    </FormDialog>
  );
}

function Role({ roles, first }: { roles: RoleOption[]; first: string | undefined }) {
  if (roles.length > 6) {
    return (
      <Field name="roleId" label="Role">
        <NativeSelect name="roleId" defaultValue={first}>
          {roles.map((r) => (
            <NativeSelectOption key={r.id} value={r.id}>
              {r.name}: {r.description.charAt(0).toLowerCase() + r.description.slice(1)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
    );
  }
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">Role</legend>
      <RadioGroup name="roleId" defaultValue={first}>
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
  );
}
