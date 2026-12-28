import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/errors';

const settings = vi.hoisted(() => ({
  PAYMENTS_KEY_ID: 'rzp_test_key' as string | undefined,
  PAYMENTS_KEY_SECRET: 'a-secret-for-the-gateway' as string | undefined,
  PAYMENTS_WEBHOOK_SECRET: 'a-secret-for-its-webhooks' as string | undefined,
  PAYMENTS_API: 'https://api.razorpay.com/v1',
}));
vi.mock('@/lib/env', () => ({ env: () => settings }));
const logged = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }));
vi.mock('@/lib/log', () => ({ log: logged }));

const {
  checkoutOptions,
  createGatewayOrder,
  createRefund,
  getPayment,
  getRefund,
  listOrderPayments,
  parseWebhook,
  paymentsConfigured,
  verifyCheckout,
} = await import('./payments');

// What the gateway answered in test mode on 27 Dec 2026 (M21 §9.3), word for word but for the ids, which are renamed:
// an order of 100 paise; its refusal of an order of 0; a net-banking payment of 1,00,000 paise, captured; one the
// test bank declined; the two tries at paying the first order, read after the second was refunded; that refund as
// first answered, and some minutes later.
const RECORDED = {
  order: {
    amount: 100,
    amount_due: 100,
    amount_paid: 0,
    attempts: 0,
    created_at: 1798358871,
    currency: 'INR',
    entity: 'order',
    id: 'order_Recorded000001',
    notes: {
      workspace: 'step-one-check',
    },
    offer_id: null,
    receipt: 'AAKTMY5KFTX5',
    status: 'created',
  },
  refusal: {
    error: {
      code: 'BAD_REQUEST_ERROR',
      description: 'Order amount less than minimum amount allowed',
      metadata: {},
      reason: 'NA',
      source: 'order',
      step: 'NA',
    },
  },
  captured: {
    id: 'pay_Recorded000001',
    entity: 'payment',
    amount: 100000,
    currency: 'INR',
    status: 'captured',
    order_id: 'order_Recorded000002',
    invoice_id: null,
    international: false,
    method: 'netbanking',
    amount_refunded: 0,
    refund_status: null,
    captured: true,
    description: 'Step one check',
    card_id: null,
    bank: 'SBIN',
    wallet: null,
    vpa: null,
    email: 'learner@example.com',
    contact: '+919000000000',
    notes: {
      workspace: 'step-one-check',
    },
    fee: 2360,
    tax: 360,
    error_code: null,
    error_description: null,
    error_source: null,
    error_step: null,
    error_reason: null,
    acquirer_data: {
      bank_transaction_id: '1000001',
    },
    created_at: 1798359044,
  },
  failed: {
    acquirer_data: {
      bank_transaction_id: null,
    },
    amount: 100,
    amount_refunded: 0,
    bank: 'SBIN',
    captured: false,
    card_id: null,
    contact: '+919000000000',
    created_at: 1798359093,
    currency: 'INR',
    description: 'Step one check',
    email: 'learner@example.com',
    entity: 'payment',
    error_code: 'BAD_REQUEST_ERROR',
    error_description:
      "Your payment didn't go through as it was declined by the bank. Try another payment method or contact your bank.",
    error_reason: 'payment_failed',
    error_source: 'bank',
    error_step: 'payment_authorization',
    fee: null,
    id: 'pay_Recorded000002',
    international: false,
    invoice_id: null,
    method: 'netbanking',
    notes: {
      workspace: 'step-one-check',
    },
    order_id: 'order_Recorded000003',
    refund_status: null,
    status: 'failed',
    tax: null,
    vpa: null,
    wallet: null,
  },
  attempts: {
    entity: 'collection',
    count: 2,
    items: [
      {
        acquirer_data: {
          bank_transaction_id: null,
        },
        amount: 100,
        amount_refunded: 0,
        bank: 'SBIN',
        captured: false,
        card_id: null,
        contact: '+919000000000',
        created_at: 1798358949,
        currency: 'INR',
        description: 'Step one check',
        email: 'learner@example.com',
        entity: 'payment',
        error_code: null,
        error_description: null,
        error_reason: null,
        error_source: null,
        error_step: null,
        fee: null,
        id: 'pay_Recorded000003',
        international: false,
        invoice_id: null,
        method: 'netbanking',
        notes: {
          workspace: 'step-one-check',
        },
        order_id: 'order_Recorded000001',
        refund_status: null,
        status: 'created',
        tax: null,
        vpa: null,
        wallet: null,
      },
      {
        acquirer_data: {
          bank_transaction_id: '1000001',
        },
        amount: 100,
        amount_refunded: 100,
        bank: 'SBIN',
        captured: true,
        card_id: null,
        contact: '+919000000000',
        created_at: 1798358970,
        currency: 'INR',
        description: 'Step one check',
        email: 'learner@example.com',
        entity: 'payment',
        error_code: null,
        error_description: null,
        error_reason: null,
        error_source: null,
        error_step: null,
        fee: 2,
        id: 'pay_Recorded000004',
        international: false,
        invoice_id: null,
        method: 'netbanking',
        notes: {
          workspace: 'step-one-check',
        },
        order_id: 'order_Recorded000001',
        refund_status: 'full',
        status: 'refunded',
        tax: 0,
        vpa: null,
        wallet: null,
      },
    ],
  },
  refund: {
    acquirer_data: {
      arn: null,
    },
    amount: 100,
    base_amount: 100,
    batch_id: null,
    created_at: 1798359016,
    currency: 'INR',
    entity: 'refund',
    id: 'rfnd_Recorded000001',
    notes: {
      order: 'AAKRMY5KIWQC',
    },
    payment_id: 'pay_Recorded000004',
    receipt: 'AAKRMY5KIWQC',
    speed_processed: 'normal',
    speed_requested: 'normal',
    status: 'pending',
  },
  refundLater: {
    acquirer_data: {
      arn: '10000000000000',
    },
    amount: 100,
    batch_id: null,
    created_at: 1798359016,
    currency: 'INR',
    entity: 'refund',
    id: 'rfnd_Recorded000001',
    notes: {
      order: 'AAKRMY5KIWQC',
    },
    payment_id: 'pay_Recorded000004',
    receipt: 'AAKRMY5KIWQC',
    speed_processed: 'normal',
    speed_requested: 'normal',
    status: 'processed',
  },
} as const;

function answer(status: number, body: unknown) {
  // A new answer for every request: a body is read once.
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body), { status }));
}

const UNAVAILABLE = 'Payments are unavailable. Try again in a minute.';
const NOT_SET_UP = 'Payments are not set up.';

afterEach(() => {
  vi.restoreAllMocks();
  logged.error.mockClear();
  settings.PAYMENTS_KEY_ID = 'rzp_test_key';
  settings.PAYMENTS_KEY_SECRET = 'a-secret-for-the-gateway';
  settings.PAYMENTS_WEBHOOK_SECRET = 'a-secret-for-its-webhooks';
});

describe('paymentsConfigured', () => {
  it('needs the key, its secret and the webhook secret', () => {
    expect(paymentsConfigured()).toBe(true);
    settings.PAYMENTS_WEBHOOK_SECRET = undefined;
    expect(paymentsConfigured()).toBe(false);
    settings.PAYMENTS_WEBHOOK_SECRET = 'a-secret-for-its-webhooks';
    settings.PAYMENTS_KEY_SECRET = undefined;
    expect(paymentsConfigured()).toBe(false);
    settings.PAYMENTS_KEY_SECRET = 'a-secret-for-the-gateway';
    settings.PAYMENTS_KEY_ID = undefined;
    expect(paymentsConfigured()).toBe(false);
  });
});

describe('createGatewayOrder', () => {
  it('asks for an order in paise with our reference as its receipt, signed in with the key and its secret', async () => {
    const fetch = answer(200, RECORDED.order);
    expect(await createGatewayOrder({ ref: 'AAKTMY5KFTX5', amount: 100, workspaceId: 'w1' })).toEqual({
      id: 'order_Recorded000001',
    });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://api.razorpay.com/v1/orders');
    expect(init?.method).toBe('POST');
    const headers = new Headers(init?.headers);
    // base64 of "rzp_test_key:a-secret-for-the-gateway"
    expect(headers.get('authorization')).toBe('Basic cnpwX3Rlc3Rfa2V5OmEtc2VjcmV0LWZvci10aGUtZ2F0ZXdheQ==');
    expect(headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({
      amount: 100,
      currency: 'INR',
      receipt: 'AAKTMY5KFTX5',
      notes: { workspace: 'w1' },
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('says payments are unavailable when the gateway refuses, and logs why', async () => {
    answer(400, RECORDED.refusal);
    const refused = createGatewayOrder({ ref: 'R1', amount: 0, workspaceId: 'w1' });
    await expect(refused).rejects.toThrow(UNAVAILABLE);
    // What the gateway said goes along for our own screens; the sentence a buyer reads does not change.
    await expect(refused).rejects.toMatchObject({ cause: expect.stringMatching(/./) });
    await expect(refused).rejects.toMatchObject({ code: 'INTEGRATION' });
    expect(logged.error).toHaveBeenCalledWith('payment gateway answered', {
      path: '/orders',
      status: 400,
      reason: 'Order amount less than minimum amount allowed',
    });
  });

  it('says the same when the gateway cannot be reached or answers what it should not', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('timed out'));
    await expect(createGatewayOrder({ ref: 'R1', amount: 100, workspaceId: 'w1' })).rejects.toThrow(UNAVAILABLE);
    answer(200, { entity: 'order' });
    await expect(createGatewayOrder({ ref: 'R1', amount: 100, workspaceId: 'w1' })).rejects.toThrow(UNAVAILABLE);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('<html>502</html>', { status: 502 }));
    await expect(createGatewayOrder({ ref: 'R1', amount: 100, workspaceId: 'w1' })).rejects.toThrow(UNAVAILABLE);
    // An error's status is an error, whatever its body holds.
    answer(500, RECORDED.order);
    await expect(createGatewayOrder({ ref: 'R1', amount: 100, workspaceId: 'w1' })).rejects.toThrow(UNAVAILABLE);
  });

  it('asks nothing without the key', async () => {
    const fetch = answer(200, RECORDED.order);
    settings.PAYMENTS_KEY_SECRET = undefined;
    await expect(createGatewayOrder({ ref: 'R1', amount: 100, workspaceId: 'w1' })).rejects.toThrow(NOT_SET_UP);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('checkoutOptions', () => {
  it('gives the browser the public key, the gateway order and who is paying, and nothing secret', () => {
    const options = checkoutOptions({
      gatewayOrderId: 'order_Recorded000001',
      amount: 49900,
      title: 'Physics Basics',
      prefill: { name: 'Riya Das', email: 'riya@example.com', phone: '919000000000' },
    });
    expect(options).toEqual({
      key: 'rzp_test_key',
      amount: 49900,
      currency: 'INR',
      order_id: 'order_Recorded000001',
      name: 'Aaksharkul',
      description: 'Physics Basics',
      prefill: { name: 'Riya Das', email: 'riya@example.com', contact: '919000000000' },
      retry: { enabled: true, max_count: 4 },
    });
    expect(JSON.stringify(options)).not.toContain('a-secret');
  });
});

describe('verifyCheckout', () => {
  // printf 'order_Recorded000002|pay_Recorded000001' | openssl dgst -sha256 -hmac 'a-secret-for-the-gateway'
  const signature = '81edcd07a87ebbf4da97bdf7190241abee1ef1b02128e3aa2f8d0ded49a949fc';
  const fields = { gatewayOrderId: 'order_Recorded000002', paymentId: 'pay_Recorded000001', signature };

  it('accepts the gateway’s signature over the order and the payment', () => {
    expect(verifyCheckout(fields)).toBe(true);
  });

  it.each([
    ['another order', { ...fields, gatewayOrderId: 'order_Recorded000001' }],
    ['another payment', { ...fields, paymentId: 'pay_Recorded000002' }],
    ['a signature one letter off', { ...fields, signature: `91${signature.slice(2)}` }],
    ['a short signature', { ...fields, signature: signature.slice(0, 62) }],
    ['a signature that is not hex', { ...fields, signature: `zz${signature.slice(2)}` }],
    ['a signature in capitals', { ...fields, signature: signature.toUpperCase() }],
    ['no signature', { ...fields, signature: '' }],
  ])('refuses %s', (_name, forged) => {
    expect(verifyCheckout(forged)).toBe(false);
  });

  it('cannot check without the secret', () => {
    settings.PAYMENTS_KEY_SECRET = undefined;
    expect(() => verifyCheckout(fields)).toThrow(NOT_SET_UP);
  });
});

describe('getPayment and listOrderPayments', () => {
  it('reads a captured payment: the fee is in paise and holds its GST', async () => {
    const fetch = answer(200, RECORDED.captured);
    expect(await getPayment('pay_Recorded000001')).toEqual({
      id: 'pay_Recorded000001',
      orderId: 'order_Recorded000002',
      amount: 100000,
      currency: 'INR',
      status: 'captured',
      method: 'netbanking',
      fee: 2360,
      tax: 360,
      error: null,
    });
    expect(fetch.mock.calls[0]?.[0]).toBe('https://api.razorpay.com/v1/payments/pay_Recorded000001');
    expect(fetch.mock.calls[0]?.[1]?.method).toBe('GET');
    expect(fetch.mock.calls[0]?.[1]?.body).toBeUndefined();
  });

  it('reads a failed payment: no fee, and the gateway’s words for why', async () => {
    answer(200, RECORDED.failed);
    expect(await getPayment('pay_Recorded000002')).toMatchObject({
      status: 'failed',
      fee: null,
      tax: null,
      error:
        "Your payment didn't go through as it was declined by the bank. Try another payment method or contact your bank.",
    });
  });

  it('lists every try at paying an order: one given up, one that went through and was later refunded', async () => {
    const fetch = answer(200, RECORDED.attempts);
    const tries = await listOrderPayments('order_Recorded000001');
    expect(tries.map((t) => [t.status, t.orderId])).toEqual([
      ['created', 'order_Recorded000001'],
      ['refunded', 'order_Recorded000001'],
    ]);
    expect(fetch.mock.calls[0]?.[0]).toBe('https://api.razorpay.com/v1/orders/order_Recorded000001/payments');
  });

  it('keeps an id from reaching another path', async () => {
    const fetch = answer(200, RECORDED.captured);
    await getPayment('pay_1/../../orders');
    expect(fetch.mock.calls[0]?.[0]).toBe('https://api.razorpay.com/v1/payments/pay_1%2F..%2F..%2Forders');
  });
});

describe('createRefund and getRefund', () => {
  it('asks for a refund once, under a key the gateway will know again', async () => {
    const fetch = answer(200, RECORDED.refund);
    expect(await createRefund({ paymentId: 'pay_Recorded000004', amount: 100, key: 'AAKRMY5KIWQC' })).toEqual({
      id: 'rfnd_Recorded000001',
      status: 'pending',
    });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://api.razorpay.com/v1/payments/pay_Recorded000004/refund');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('x-refund-idempotency')).toBe('AAKRMY5KIWQC');
    expect(JSON.parse(String(init?.body))).toEqual({
      amount: 100,
      speed: 'normal',
      receipt: 'AAKRMY5KIWQC',
      notes: { order: 'AAKRMY5KIWQC' },
    });
  });

  it('reads a refund by its payment, processed some minutes later', async () => {
    const fetch = answer(200, RECORDED.refundLater);
    expect(await getRefund('pay_Recorded000004', 'rfnd_Recorded000001')).toEqual({ status: 'processed' });
    expect(fetch.mock.calls[0]?.[0]).toBe(
      'https://api.razorpay.com/v1/payments/pay_Recorded000004/refunds/rfnd_Recorded000001',
    );
  });
});

// Three webhooks as the gateway sent them in test mode on 28 Dec 2026 (M21 §9.3), word for word but for the ids, the
// buyer and the course, which are renamed: a try the test bank declined, the order paid at the next try, and a refund.
const WEBHOOK = {
  failed: `{"entity":"event","account_id":"acc_Recorded000001","event":"payment.failed","contains":["payment"],"payload":{"payment":{"entity":{"id":"pay_Recorded000005","entity":"payment","amount":39900,"currency":"INR","status":"failed","order_id":"order_Recorded000004","invoice_id":null,"international":false,"method":"netbanking","amount_refunded":0,"refund_status":null,"captured":false,"description":"Step one check","card_id":null,"bank":"CNRB","wallet":null,"vpa":null,"email":"learner@example.com","contact":"+919000000000","notes":{"workspace":"000000000000000000000001"},"fee":null,"tax":null,"error_code":"BAD_REQUEST_ERROR","error_description":"Your payment didn't go through as it was declined by the bank. Try another payment method or contact your bank.","error_source":"bank","error_step":"payment_authorization","error_reason":"payment_failed","acquirer_data":{"bank_transaction_id":null},"created_at":1798451223}}},"created_at":1798451226}`,
  paid: `{"entity":"event","account_id":"acc_Recorded000001","event":"order.paid","contains":["payment","order"],"payload":{"payment":{"entity":{"id":"pay_Recorded000006","entity":"payment","amount":39900,"currency":"INR","status":"captured","order_id":"order_Recorded000004","invoice_id":null,"international":false,"method":"netbanking","amount_refunded":0,"refund_status":null,"captured":true,"description":"Step one check","card_id":null,"bank":"CNRB","wallet":null,"vpa":null,"email":"learner@example.com","contact":"+919000000000","notes":{"workspace":"000000000000000000000001"},"fee":942,"tax":144,"error_code":null,"error_description":null,"error_source":null,"error_step":null,"error_reason":null,"acquirer_data":{"bank_transaction_id":"5376672"},"created_at":1798451241,"reward":null}},"order":{"entity":{"id":"order_Recorded000004","entity":"order","amount":39900,"amount_paid":39900,"amount_due":0,"currency":"INR","receipt":"AAKRM-Y5KFT","offer_id":null,"status":"paid","attempts":2,"notes":{"workspace":"000000000000000000000001"},"created_at":1798451213,"description":null,"checkout":null}}},"created_at":1798451244}`,
  refunded: `{"account_id":"acc_Recorded000001","contains":["refund","payment"],"created_at":1798451389,"entity":"event","event":"refund.processed","payload":{"payment":{"entity":{"acquirer_data":{"bank_transaction_id":"4505518"},"amount":39900,"amount_refunded":39900,"amount_transferred":0,"bank":"CNRB","base_amount":39900,"captured":true,"card_id":null,"contact":"+919000000000","created_at":1798451367,"currency":"INR","description":"Step one check","email":"learner@example.com","entity":"payment","error_code":null,"error_description":null,"error_reason":null,"error_source":null,"error_step":null,"fee":942,"id":"pay_Recorded000007","international":false,"invoice_id":null,"method":"netbanking","notes":{"workspace":"000000000000000000000001"},"order_id":"order_Recorded000005","refund_status":"full","status":"refunded","tax":144,"vpa":null,"wallet":null}},"refund":{"entity":{"acquirer_data":{"arn":"10000000000000"},"amount":39900,"batch_id":null,"created_at":1798451385,"currency":"INR","entity":"refund","id":"rfnd_Recorded000002","notes":{"order":"AAKRM-Y5KIW"},"payment_id":"pay_Recorded000007","receipt":"AAKRM-Y5KIW","speed_processed":"normal","speed_requested":"normal","status":"processed"}}}}`,
};

describe('parseWebhook', () => {
  const sign = (body: string) => createHmac('sha256', 'a-secret-for-its-webhooks').update(body).digest('hex');

  it('accepts a body signed with the webhook secret, by a signature worked out by hand', () => {
    // printf '{"entity":"event","event":"payment.captured","payload":{}}' | openssl dgst -sha256 -hmac 'a-secret-for-its-webhooks'
    const body = '{"entity":"event","event":"payment.captured","payload":{}}';
    expect(parseWebhook(body, '79b3dd55cd272d408717b887345e38d9686c0de1badc731a5ca808f30e16277a')).toEqual({
      type: 'ignored',
    });
  });

  it('refuses a body that is not signed, signed with another secret, or changed after signing', () => {
    const body = WEBHOOK.paid;
    const forbidden = { code: 'FORBIDDEN', message: 'This is not signed by the payment gateway.' };
    for (const signature of [
      null,
      '',
      'nonsense',
      createHmac('sha256', 'a-secret-for-the-gateway').update(body).digest('hex'),
    ]) {
      expect(() => parseWebhook(body, signature)).toThrow(AppError);
      expect(() => parseWebhook(body, signature)).toThrow(expect.objectContaining(forbidden));
    }
    expect(() => parseWebhook(body.replace('39900', '39901'), sign(body))).toThrow(expect.objectContaining(forbidden));
    expect(() => parseWebhook(`${body} `, sign(body))).toThrow(expect.objectContaining(forbidden));
  });

  it('reads a paid order with its payment', () => {
    expect(parseWebhook(WEBHOOK.paid, sign(WEBHOOK.paid))).toEqual({
      type: 'paid',
      gatewayOrderId: 'order_Recorded000004',
      payment: {
        id: 'pay_Recorded000006',
        orderId: 'order_Recorded000004',
        amount: 39900,
        currency: 'INR',
        status: 'captured',
        method: 'netbanking',
        fee: 942,
        tax: 144,
        error: null,
      },
    });
  });

  it('reads a failed payment with the gateway’s reason', () => {
    expect(parseWebhook(WEBHOOK.failed, sign(WEBHOOK.failed))).toEqual({
      type: 'failed',
      gatewayOrderId: 'order_Recorded000004',
      error:
        "Your payment didn't go through as it was declined by the bank. Try another payment method or contact your bank.",
    });
  });

  // No `refund.failed` has been recorded: here it is the refund above under that name.
  it.each([
    ['refund.processed', 'processed'],
    ['refund.failed', 'failed'],
  ])('reads %s', (name, status) => {
    const body = WEBHOOK.refunded.replace('refund.processed', name);
    expect(parseWebhook(body, sign(body))).toEqual({
      type: 'refund',
      paymentId: 'pay_Recorded000007',
      refundId: 'rfnd_Recorded000002',
      status,
    });
  });

  it.each(['payment.authorized', 'payment.captured', 'refund.created', 'order.notification.delivered'])(
    'ignores %s',
    (name) => {
      const body = WEBHOOK.paid.replace('order.paid', name);
      expect(parseWebhook(body, sign(body))).toEqual({ type: 'ignored' });
      expect(logged.error).not.toHaveBeenCalled();
    },
  );

  it('ignores, and logs, an event it acts on but cannot read', () => {
    const body = WEBHOOK.paid.replace('"amount":39900', '"amount":"39900"');
    expect(parseWebhook(body, sign(body))).toEqual({ type: 'ignored' });
    expect(logged.error).toHaveBeenCalledWith('payment gateway event not understood', { event: 'order.paid' });
    logged.error.mockClear();
    expect(parseWebhook('not json', sign('not json'))).toEqual({ type: 'ignored' });
    expect(logged.error).toHaveBeenCalledWith('payment gateway event not understood', { event: null });
  });

  it('cannot check without the webhook secret', () => {
    settings.PAYMENTS_WEBHOOK_SECRET = undefined;
    expect(() => parseWebhook('{}', 'x')).toThrow(NOT_SET_UP);
  });
});
