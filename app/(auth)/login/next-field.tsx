'use client';

import { useSyncExternalStore } from 'react';

const noSubscription = () => () => {};

// M03c T14: the page that sent here, to return to (the action checks it is one of ours). Read from the address in the
// browser, so it is in the form the moment its button can be pressed: streamed from the server it came up to 0.3 s
// later, and a password manager that submits at once landed on Home instead.
export function NextField() {
  const next = useSyncExternalStore(
    noSubscription,
    () => new URLSearchParams(window.location.search).get('next'),
    () => null,
  );
  return next && <input type="hidden" name="next" value={next} />;
}
