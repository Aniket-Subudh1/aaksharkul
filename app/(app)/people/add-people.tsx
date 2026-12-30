'use client';

import { useState } from 'react';
import { UserPlusIcon } from '@phosphor-icons/react';
import { addMembers, makeIds } from './actions';
import { keepSheet } from './sheet/kept-sheet';
import { Choice } from '@/components/choice';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { PeopleInput, TYPED } from '@/components/people-input';
import { RowsElsewhere, RowsInput } from '@/components/rows-input';
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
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
      unsaved={people.length > 0}
      onDiscard={() => setPeople([])}
    >
      {student && (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">How will they sign in?</legend>
          <div>
            <RadioGroup value={how} onValueChange={(value) => setHow(value === 'id' ? 'id' : 'email')}>
              {(['email', 'id'] as const).map((value) => (
                <label key={value} className="flex items-center gap-3 text-sm pointer-fine:-my-0.5 pointer-fine:py-0.5">
                  <RadioGroupItem value={value} /> {HOW[value]}
                </label>
              ))}
            </RadioGroup>
            <RowsElsewhere>Adding by e-mail closes this window, and the students you wrote are lost.</RowsElsewhere>
          </div>
        </fieldset>
      )}
      {/* Both stay, so that going from one to the other loses nothing; the one not in use is neither checked nor sent. */}
      <fieldset hidden={how !== 'id'} disabled={how !== 'id'} className="grid min-w-0 gap-5">
        <RowsInput
          label="Students"
          noun="student"
          low
          boxes={[
            { key: 'name', label: 'Name', width: 'minmax(0,1fr)', max: 120, example: 'Ravi Kumar' },
            {
              key: 'ownId',
              label: 'Their own ID',
              width: '10rem',
              kind: 'code',
              max: 30,
              also: ' ./',
              once: true,
              optional: true,
              example: '21CS045',
            },
          ]}
          hint="Someone without an ID of their own gets one here: S001, S002 and so on."
        />
      </fieldset>
      <fieldset hidden={how !== 'email'} disabled={how !== 'email'} className="grid min-w-0 gap-5">
        <PeopleInput
          name="emails"
          label="E-mail address"
          hint="Press Enter to add it to the list. Paste many at once, up to 50, and they are split for you."
          placeholder="meera@example.com"
          people={people}
          onChange={setPeople}
          noteOf={noteOf}
        />
        <Choice
          name="roleId"
          label="Role"
          options={roles.map((r) => ({ value: r.id, label: r.name, detail: r.description }))}
          defaultValue={student?.id ?? roles[0]?.id}
        />
      </fieldset>
    </FormDialog>
  );
}
