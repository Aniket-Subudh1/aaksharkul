'use client';

import { useState } from 'react';
import { LockSimpleIcon } from '@phosphor-icons/react';
import { confirmPayment } from '@/app/(public)/(site)/pay/[ref]/actions';
import { Button } from '@/components/ui/button';
import { openCheckout, type CheckoutOptions } from '@/lib/integrations/payments-browser';

// M21 (STO-04, J2 step 6): the one button that opens the gateway's window, on the payment page of the main site. The
// window is the gateway's own; what it hands back is checked on the server, and the buyer then goes back to the
// workspace's address, which says how the order stands. Closing the window leaves the button for another try.
export function PayButton({
  seal,
  options,
  label,
  back,
}: {
  seal: string;
  options: CheckoutOptions;
  label: string;
  back: string;
}) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const stop = (words: string) => {
    setSaid(words);
    setBusy(false);
  };
  const pay = async () => {
    setBusy(true);
    setSaid('');
    try {
      await openCheckout(options, {
        paid: async (fields) => {
          setSaid('Confirming your payment…');
          const confirmed = await confirmPayment({ seal, ...fields });
          if (confirmed.ok) window.location.assign(back);
          else stop(confirmed.message);
        },
        dismissed: () => stop('Payment not finished. You can try again.'),
      });
    } catch (error) {
      stop(error instanceof Error ? error.message : 'The payment window did not open. Try again.');
    }
  };
  return (
    <>
      <Button onClick={pay} disabled={busy} className="h-12.5 w-full max-w-80 rounded-full text-base">
        <LockSimpleIcon aria-hidden="true" />
        {label}
      </Button>
      <p role="status" className="text-foreground min-h-5 text-sm font-medium empty:hidden">
        {said}
      </p>
    </>
  );
}
