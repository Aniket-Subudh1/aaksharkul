'use client';

import { useState } from 'react';
import { PlusIcon } from '@phosphor-icons/react';
import { addToGroup } from './actions';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { PeopleInput, TYPED } from '@/components/people-input';
import { Button } from '@/components/ui/button';
import { splitPeople } from '@/lib/domain/people-list';

// SMP-15: students of the workspace into a group, by e-mail or ID, into the same list as Add people. A line that is
// not a student here is named by the server, and nothing changes.
export function AddToGroup({ groupId, name }: { groupId: string; name: string }) {
  const [people, setPeople] = useState<string[]>([]);
  const add = async (input: FormData) => {
    input.set('people', [...people, ...splitPeople(String(input.get(TYPED) ?? ''))].join('\n'));
    const added = await addToGroup(input);
    if (added.ok) setPeople([]);
    return added;
  };
  return (
    <FormDialog
      trigger={
        <Button size="sm">
          <PlusIcon /> Add students
        </Button>
      }
      icon={<PageIcon name="users" className="size-8" />}
      title={`Add students to ${name}`}
      description="Students of this workspace, by their e-mail or their ID."
      action={add}
      submitLabel={people.length > 1 ? `Add ${people.length} students` : 'Add students'}
      successMessage="Added."
      unsaved={people.length > 0}
      onDiscard={() => setPeople([])}
    >
      <input type="hidden" name="groupId" value={groupId} />
      <PeopleInput
        name="people"
        label="E-mail or ID"
        hint="Press Enter to add it to the list. Paste many at once and they are split for you."
        placeholder="meera@example.com"
        people={people}
        onChange={setPeople}
        noteOf={() => undefined}
      />
    </FormDialog>
  );
}
