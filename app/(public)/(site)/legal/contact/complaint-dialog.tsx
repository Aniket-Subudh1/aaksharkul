'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { ActionForm, Field } from '@/components/action-form';
import { useFocusBack } from '@/components/form-dialog';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { formatDate } from '@/lib/format';
import { raiseComplaint } from './actions';

// M21 §7.1 (STO-13, J12; UX-04, UX-05): anyone raises a complaint, signed in or not, in a window the page's button
// opens (`?new=complaint`). Once it is sent the window stays, with the complaint's number and the day we answer by
// (UX-26): the same is e-mailed.
export function ComplaintDialog() {
  const pathname = usePathname();
  const open = useSearchParams().get('new') === 'complaint';
  const focusBack = useFocusBack(pathname);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && window.history.replaceState(null, '', pathname)}>
      <DialogContent {...focusBack} className="gap-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-xl">Raise a complaint</DialogTitle>
          <DialogDescription>
            About something you bought, or tried to buy. We acknowledge it within 48 hours.
          </DialogDescription>
        </DialogHeader>
        <ActionForm
          action={async (input) => {
            const sent = await raiseComplaint(input);
            if (!sent.ok) return sent;
            const { number, resolveBy } = sent.data;
            return {
              ok: true,
              data: {
                message: `Complaint ${number} received. We have e-mailed you a copy. We reply by ${formatDate(new Date(resolveBy))}.`,
              },
            };
          }}
          submitLabel="Send complaint"
          replaceOnSuccess
          fullWidth
        >
          <Field name="name" label="Your name">
            <Input name="name" required maxLength={120} autoComplete="name" />
          </Field>
          <Field name="email" label="E-mail">
            <Input name="email" type="email" required maxLength={254} autoComplete="email" spellCheck={false} />
          </Field>
          <Field name="orderRef" label="Order number" hint="On your receipt, like 7KQ2M-91XAH.">
            <Input
              name="orderRef"
              maxLength={11}
              autoCapitalize="characters"
              spellCheck={false}
              className="uppercase"
            />
          </Field>
          <Field name="text" label="What happened">
            <Textarea name="text" required rows={4} maxLength={3000} />
          </Field>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}
