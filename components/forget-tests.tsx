'use client';

import { useEffect } from 'react';

// Where a browser keeps the tests it is ready for (M20c, `edge-sitting`).
export const KEPT_TESTS = 'lms-take';

// Whoever signs in next on this computer is not to go on with the ticket of the one before, so every sign-in screen
// forgets them. The test's page gets a test ready again.
export function ForgetTests() {
  useEffect(() => {
    if (typeof caches !== 'undefined') void caches.delete(KEPT_TESTS).catch(() => false);
  }, []);
  return null;
}
