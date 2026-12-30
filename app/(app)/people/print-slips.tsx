'use client';

import { useRouter } from 'next/navigation';
import { printSlips } from './actions';
import { keepSheet } from './sheet/kept-sheet';
import { ActionForm, messageOf } from '@/components/action-form';
import { useSaid } from '@/components/toaster';
import { ID_LINES } from '@/lib/domain/student-id';

// M24 (UNI-01): the first PINs of a batch's or a section's students, whose slips open next, the one time they are shown.
export function PrintSlips({ intakeId, section, waiting }: { intakeId: string; section?: string; waiting: number }) {
  const router = useRouter();
  const say = useSaid();
  const count = Math.min(waiting, ID_LINES);
  const slips = `${count} ${count === 1 ? 'slip' : 'slips'}`;
  return (
    <ActionForm
      action={async (input) => {
        const printed = await printSlips(input);
        if (printed.ok) keepSheet(printed.data.sheet);
        return printed;
      }}
      onSuccess={(data) => {
        // The page that opens shows the slips on it, and not who still waits for one.
        const waiting = messageOf(data);
        if (waiting) say(waiting);
        router.push('/people/sheet');
      }}
      submitLabel={`Print ${slips}`}
      submitVariant="outline"
      submitSize="sm"
      confirm={{
        title: `Print ${slips}?`,
        message:
          'Each student’s ID and PIN go on a slip of their own. The PINs are shown only this once, so print them, or save them as a PDF, before you leave the page that opens.',
      }}
    >
      <input type="hidden" name="intakeId" value={intakeId} />
      {section && <input type="hidden" name="section" value={section} />}
    </ActionForm>
  );
}
