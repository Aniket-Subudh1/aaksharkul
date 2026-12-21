// M19 T7b (§10.5): a session on a workspace's address lives 30 days from the last time it was renewed, or 3 hours on a
// shared computer. An action renews it once it is a day old (ten minutes old on a shared computer), not on every
// action: setting a cookie in an action makes Next draw the page again.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const LIMITS = {
  own: { renew: DAY, over: 30 * DAY },
  shared: { renew: 10 * MINUTE, over: 3 * HOUR },
};

export type SessionAge = 'fresh' | 'renew' | 'over';

export function sessionAge(at: number, now: number, shared: boolean): SessionAge {
  const limit = LIMITS[shared ? 'shared' : 'own'];
  const age = now - at;
  if (age >= limit.over) return 'over';
  return age >= limit.renew ? 'renew' : 'fresh';
}

// How long the cookie of a session that is not on a shared computer may stay in the browser, in seconds.
export const ADDRESS_SESSION_SEC = LIMITS.own.over / 1000;

// M16 (MOB-01): the student app's bearer token lives 12 hours, as the browser's session did then.
export const MOBILE_SESSION_SEC = (12 * HOUR) / 1000;
