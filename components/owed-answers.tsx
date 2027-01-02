'use client';

import { useEffect, useEffectEvent } from 'react';
import { keysUnder, OWED, OWED_TO_US } from '@/components/device-store';

const AGAIN_MS = 30_000;

// M27 (EXM-09): answers that a test's page could not send before it was closed are sent by any page of ours that is open
// with a connection, the sign-in screens among them. Where nothing is kept, nothing more is loaded. `tell`: where someone
// is signed in, who is told when the answers are theirs.
export function OwedAnswers({ tell }: { tell?: (message: string) => void }) {
  const signedIn = tell !== undefined;
  const onTell = useEffectEvent((message: string) => tell?.(message));
  useEffect(() => {
    let timer = 0;
    let busy = false;
    let left = false;
    async function go() {
      window.clearTimeout(timer);
      const owes = keysUnder(OWED).length > 0 || (signedIn && keysUnder(OWED_TO_US).length > 0);
      if (busy || left || !owes) return;
      busy = true;
      const sender = await import('@/components/edge-sitting').catch(() => null);
      const again = !sender || (await sender.sendOwed(signedIn, (message) => onTell(message)));
      busy = false;
      if (again) timer = window.setTimeout(() => void go(), AGAIN_MS);
    }
    // On coming back from the test's tab, which may have been closed with an answer on its way.
    const seen = () => {
      if (document.visibilityState === 'visible') void go();
    };
    void go();
    window.addEventListener('online', go);
    document.addEventListener('visibilitychange', seen);
    return () => {
      left = true;
      window.clearTimeout(timer);
      window.removeEventListener('online', go);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [signedIn]);
  return null;
}
