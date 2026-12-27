import 'server-only';
import { env } from '@/lib/env';

// M21 (STO-04): the payment gateway. Only this file knows which one it is.

// Whether the gateway's key, its secret and its webhook secret are all set: the store stays closed without them.
export function paymentsConfigured(): boolean {
  const { PAYMENTS_KEY_ID, PAYMENTS_KEY_SECRET, PAYMENTS_WEBHOOK_SECRET } = env();
  return Boolean(PAYMENTS_KEY_ID && PAYMENTS_KEY_SECRET && PAYMENTS_WEBHOOK_SECRET);
}
