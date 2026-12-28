import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { log } from '@/lib/log';
import { BRAND } from '@/lib/schemas/common';
import type { CheckoutOptions } from './payments-browser';

// M21 (STO-04): the payment gateway, Razorpay, over plain `fetch`. Only this file and its browser half know which
// gateway it is. Every amount is paise. What the gateway answered in test mode on 27 Dec 2026 is in the tests beside
// this file; the webhook bodies there are the gateway's published ones, as no delivery could be recorded yet.

const ANSWER_MS = 10_000;

// `cause` is what the gateway said, where it answered at all: for our own screens, never for a buyer's.
const unavailable = (cause?: string) => {
  const error = new AppError('INTEGRATION', 'Payments are unavailable. Try again in a minute.');
  error.cause = cause;
  return error;
};

// Whether the gateway's key, its secret and its webhook secret are all set: the store stays closed without them.
export function paymentsConfigured(): boolean {
  const { PAYMENTS_KEY_ID, PAYMENTS_KEY_SECRET, PAYMENTS_WEBHOOK_SECRET } = env();
  return Boolean(PAYMENTS_KEY_ID && PAYMENTS_KEY_SECRET && PAYMENTS_WEBHOOK_SECRET);
}

const PAYMENT_STATUSES = ['created', 'authorized', 'captured', 'refunded', 'failed'] as const;
const REFUND_STATUSES = ['pending', 'processed', 'failed'] as const;

// `fee` is what the gateway kept, GST included, and `tax` the GST inside it (2,360 and 360 on a payment of 1,00,000).
// Both are null until a payment is captured.
export type GatewayPayment = {
  id: string;
  orderId: string;
  amount: number;
  currency: string;
  status: (typeof PAYMENT_STATUSES)[number];
  method: string | null;
  fee: number | null;
  tax: number | null;
  error: string | null;
};

const Payment = z
  .object({
    id: z.string().min(1),
    order_id: z.string().min(1),
    amount: z.number().int(),
    currency: z.string(),
    status: z.enum(PAYMENT_STATUSES),
    method: z.string().nullable(),
    fee: z.number().int().nullable(),
    tax: z.number().int().nullable(),
    error_description: z.string().nullable(),
  })
  .transform((p): GatewayPayment => ({
    id: p.id,
    orderId: p.order_id,
    amount: p.amount,
    currency: p.currency,
    status: p.status,
    method: p.method,
    fee: p.fee,
    tax: p.tax,
    error: p.error_description,
  }));

const Refund = z.object({ id: z.string().min(1), payment_id: z.string().min(1), status: z.enum(REFUND_STATUSES) });
const Refusal = z.object({ error: z.object({ code: z.string(), description: z.string() }) });

async function ask<T>(
  shape: z.ZodType<T>,
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
  headers?: Record<string, string>,
): Promise<T> {
  const { PAYMENTS_KEY_ID: key, PAYMENTS_KEY_SECRET: secret } = env();
  if (!key || !secret) throw new AppError('INTEGRATION', 'Payments are not set up.');
  let response: Response;
  try {
    response = await fetch(`${env().PAYMENTS_API}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}`,
        ...(body && { 'Content-Type': 'application/json' }),
        ...headers,
      },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(ANSWER_MS),
    });
  } catch (error) {
    log.error('payment gateway request failed', { path, error });
    throw unavailable();
  }
  const answer: unknown = await response.json().catch(() => null);
  const parsed = response.ok ? shape.safeParse(answer) : undefined;
  if (!parsed?.success) {
    const refusal = Refusal.safeParse(answer);
    const reason = refusal.success ? refusal.data.error.description : 'an answer not understood';
    log.error('payment gateway answered', { path, status: response.status, reason });
    throw unavailable(reason);
  }
  return parsed.data;
}

// The gateway makes a new order each time it is asked, also for a receipt it has seen: the caller keeps the id it
// was given and asks once for each order of ours. It refuses an amount under 100 paise.
export async function createGatewayOrder(input: {
  ref: string;
  amount: number;
  workspaceId: string;
}): Promise<{ id: string }> {
  return ask(z.object({ id: z.string().min(1) }), 'POST', '/orders', {
    amount: input.amount,
    currency: 'INR',
    receipt: input.ref,
    notes: { workspace: input.workspaceId },
  });
}

// What the browser needs to open the gateway's window for one order. The key id is the public half of the key.
export function checkoutOptions(input: {
  gatewayOrderId: string;
  amount: number;
  title: string;
  prefill: { name: string; email: string; phone: string };
}): CheckoutOptions {
  const { PAYMENTS_KEY_ID: key } = env();
  if (!key) throw new AppError('INTEGRATION', 'Payments are not set up.');
  return {
    key,
    amount: input.amount,
    currency: 'INR',
    order_id: input.gatewayOrderId,
    name: BRAND.product,
    description: input.title,
    prefill: { name: input.prefill.name, email: input.prefill.email, contact: input.prefill.phone },
    retry: { enabled: true, max_count: 4 },
  };
}

function signed(text: string, secret: string, signature: string): boolean {
  const ours = createHmac('sha256', secret).update(text).digest();
  const theirs = /^[0-9a-f]{64}$/.test(signature) ? Buffer.from(signature, 'hex') : undefined;
  return theirs !== undefined && timingSafeEqual(ours, theirs);
}

// Whether the three fields the window handed back are the gateway's own. The order id must be the one we hold for
// the order, never one the browser sent.
export function verifyCheckout(input: { gatewayOrderId: string; paymentId: string; signature: string }): boolean {
  const { PAYMENTS_KEY_SECRET: secret } = env();
  if (!secret) throw new AppError('INTEGRATION', 'Payments are not set up.');
  return signed(`${input.gatewayOrderId}|${input.paymentId}`, secret, input.signature);
}

export async function getPayment(paymentId: string): Promise<GatewayPayment> {
  return ask(Payment, 'GET', `/payments/${encodeURIComponent(paymentId)}`);
}

// Every try at paying one order: the one that went through is `captured`, an abandoned one stays `created`.
export async function listOrderPayments(gatewayOrderId: string): Promise<GatewayPayment[]> {
  const list = await ask(
    z.object({ items: z.array(Payment) }),
    'GET',
    `/orders/${encodeURIComponent(gatewayOrderId)}/payments`,
  );
  return list.items;
}

// Asked again with the same key, the gateway answers with the same refund and sends the money once. A refund starts
// `pending` and is `processed` some minutes later. It is paid out of our balance at the gateway: with less there than
// the refund, the gateway refuses it ("invalid request sent"), and the same request goes through once there is enough.
export async function createRefund(input: {
  paymentId: string;
  amount: number;
  key: string;
}): Promise<{ id: string; status: (typeof REFUND_STATUSES)[number] }> {
  const refund = await ask(
    Refund,
    'POST',
    `/payments/${encodeURIComponent(input.paymentId)}/refund`,
    { amount: input.amount, speed: 'normal', receipt: input.key, notes: { order: input.key } },
    { 'X-Refund-Idempotency': input.key },
  );
  return { id: refund.id, status: refund.status };
}

export async function getRefund(
  paymentId: string,
  refundId: string,
): Promise<{ status: (typeof REFUND_STATUSES)[number] }> {
  const refund = await ask(
    Refund,
    'GET',
    `/payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}`,
  );
  return { status: refund.status };
}

export type PaymentEvent =
  | { type: 'paid'; gatewayOrderId: string; payment: GatewayPayment }
  | { type: 'failed'; gatewayOrderId: string; error: string }
  | { type: 'refund'; paymentId: string; refundId: string; status: 'processed' | 'failed' }
  | { type: 'ignored' };

const entity = <T extends z.ZodType>(shape: T) => z.object({ entity: shape });
const Event = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('order.paid'),
    payload: z.object({ payment: entity(Payment), order: entity(z.object({ id: z.string().min(1) })) }),
  }),
  z.object({ event: z.literal('payment.failed'), payload: z.object({ payment: entity(Payment) }) }),
  z.object({ event: z.literal('refund.processed'), payload: z.object({ refund: entity(Refund) }) }),
  z.object({ event: z.literal('refund.failed'), payload: z.object({ refund: entity(Refund) }) }),
]);
const HANDLED: string[] = Event.options.map((option) => option.shape.event.value);

// What one webhook says, once its signature over the raw body is the gateway's. An event we do not act on is
// `ignored`; one we act on but cannot read is logged and ignored, as the payment is also confirmed by the buyer's
// return and by the sweep.
export function parseWebhook(rawBody: string, signature: string | null): PaymentEvent {
  const { PAYMENTS_WEBHOOK_SECRET: secret } = env();
  if (!secret) throw new AppError('INTEGRATION', 'Payments are not set up.');
  if (!signature || !signed(rawBody, secret, signature)) {
    throw new AppError('FORBIDDEN', 'This is not signed by the payment gateway.');
  }
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    body = null;
  }
  const name = z.object({ event: z.string() }).safeParse(body);
  if (name.success && !HANDLED.includes(name.data.event)) return { type: 'ignored' };
  const event = Event.safeParse(body);
  if (!event.success) {
    log.error('payment gateway event not understood', { event: name.success ? name.data.event : null });
    return { type: 'ignored' };
  }
  const { data } = event;
  if (data.event === 'order.paid') {
    return { type: 'paid', gatewayOrderId: data.payload.order.entity.id, payment: data.payload.payment.entity };
  }
  if (data.event === 'payment.failed') {
    const payment = data.payload.payment.entity;
    return { type: 'failed', gatewayOrderId: payment.orderId, error: payment.error ?? 'The payment failed.' };
  }
  const refund = data.payload.refund.entity;
  return {
    type: 'refund',
    paymentId: refund.payment_id,
    refundId: refund.id,
    status: data.event === 'refund.processed' ? 'processed' : 'failed',
  };
}
