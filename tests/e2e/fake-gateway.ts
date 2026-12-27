import { createHmac } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';

// M21 T21: a stand-in for the payment gateway, for the e2e run: CI has no account with one, and the tests must not
// depend on a service on the internet. It keeps orders, payments and refunds in memory and answers what
// lib/integrations/payments.ts asks, in the gateway's shapes. `POST /pay` is the buyer paying inside the gateway's
// window: the window's stand-in (tests/e2e/store.spec.ts) calls it and is handed the three signed fields the real
// window gives back. Whoever has the key's secret could sign them: here it is one made up for the tests.
const secret = process.env.PAYMENTS_KEY_SECRET ?? '';

type Payment = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: 'captured';
  method: string;
  fee: number;
  tax: number;
  error_description: null;
};
const orders = new Map<string, { id: string; amount: number; receipt: string }>();
const payments = new Map<string, Payment>();
const refunds = new Map<string, { id: string; payment_id: string; status: 'processed' }>();
let made = 0;
const next = (kind: string) => `${kind}_Fake${String(++made).padStart(10, '0')}`;

const send = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
};
const refused = (response: ServerResponse, description: string) =>
  send(response, 400, { error: { code: 'BAD_REQUEST_ERROR', description } });

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  if (request.method === 'GET' && url.pathname === '/ready') return send(response, 200, { ready: true });
  let text = '';
  request.on('data', (chunk: Buffer) => (text += chunk.toString()));
  request.on('end', () => {
    const body: Record<string, unknown> = text ? JSON.parse(text) : {};
    if (request.method === 'POST' && url.pathname === '/pay') {
      const order = orders.get(String(body.order));
      if (!order) return refused(response, 'There is no such order.');
      const fee = Math.round(order.amount * 0.0236);
      const payment: Payment = {
        id: next('pay'),
        order_id: order.id,
        amount: order.amount,
        currency: 'INR',
        status: 'captured',
        method: 'upi',
        fee,
        tax: fee - Math.round(fee / 1.18),
        error_description: null,
      };
      payments.set(payment.id, payment);
      return send(response, 200, {
        razorpay_order_id: order.id,
        razorpay_payment_id: payment.id,
        razorpay_signature: createHmac('sha256', secret).update(`${order.id}|${payment.id}`).digest('hex'),
      });
    }
    if (!url.pathname.startsWith('/v1/') || !request.headers.authorization?.startsWith('Basic ')) {
      return send(response, 401, { error: { code: 'BAD_REQUEST_ERROR', description: 'Authentication failed' } });
    }
    const [, , kind, id, part, partId] = url.pathname.split('/');
    if (request.method === 'POST' && kind === 'orders' && !id) {
      const order = { id: next('order'), amount: Number(body.amount), receipt: String(body.receipt) };
      orders.set(order.id, order);
      return send(response, 200, { ...order, currency: 'INR', status: 'created' });
    }
    if (request.method === 'GET' && kind === 'orders' && id && part === 'payments') {
      return send(response, 200, { items: [...payments.values()].filter((payment) => payment.order_id === id) });
    }
    const payment = kind === 'payments' && id ? payments.get(id) : undefined;
    if (!payment) return refused(response, 'The id provided does not exist');
    if (request.method === 'GET' && !part) return send(response, 200, payment);
    if (request.method === 'POST' && part === 'refund') {
      const key = String(request.headers['x-refund-idempotency'] ?? '');
      const refund = refunds.get(key) ?? { id: next('rfnd'), payment_id: payment.id, status: 'processed' as const };
      refunds.set(key, refund);
      return send(response, 200, refund);
    }
    const refund = part === 'refunds' ? [...refunds.values()].find((one) => one.id === partId) : undefined;
    return refund ? send(response, 200, refund) : refused(response, 'The id provided does not exist');
  });
});

server.listen(2362, () => console.log('fake gateway listening on 2362'));
