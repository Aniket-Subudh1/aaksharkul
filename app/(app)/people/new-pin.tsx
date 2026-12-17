'use client';

import { useRouter } from 'next/navigation';
import { giveNewPin } from './actions';
import { keepSheet } from './sheet/kept-sheet';
import { ActionForm } from '@/components/action-form';

// J5: a student's new PIN, or their first ID and PIN. Their slip opens next, the one time it is shown.
export function NewPin({ person }: { person: { id: string; name: string; loginId: string | null } }) {
  const router = useRouter();
  return (
    <ActionForm
      action={async (input) => {
        const given = await giveNewPin(input);
        if (given.ok) keepSheet(given.data.sheet);
        return given;
      }}
      onSuccess={() => router.push('/people/sheet')}
      submitLabel={person.loginId ? 'Give a new PIN' : 'Give an ID and PIN'}
      submitVariant="outline"
      submitSize="sm"
      confirm={
        person.loginId
          ? {
              title: `Give ${person.name} a new PIN?`,
              message:
                'Their old PIN stops working and they are signed out everywhere. Their slip opens next, to print.',
            }
          : {
              title: `Give ${person.name} an ID and a PIN?`,
              message: 'They can sign in with them as well as with their e-mail. Their slip opens next, to print.',
            }
      }
    >
      <input type="hidden" name="memberId" value={person.id} />
    </ActionForm>
  );
}
