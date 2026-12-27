// M21 (STO-04): the browser's half of the payment gateway. The only file that names the gateway in a browser, and
// `components/pay-button.tsx` is its only importer. It runs on one page, `/pay/[ref]` on the main site: the gateway
// opens its window only from a site it has registered.

// What the server hands the browser for one payment (`checkoutOptions` in `payments.ts`). The amount shown is the
// gateway order's own; nothing here is a secret.
export type CheckoutOptions = {
  key: string;
  amount: number;
  currency: 'INR';
  order_id: string;
  name: string;
  description: string;
  prefill: { name: string; email: string; contact: string };
  retry: { enabled: true; max_count: number };
};

// What the window hands back after a payment, for the server to check (`verifyCheckout`).
export type CheckoutReturn = { gatewayOrderId: string; paymentId: string; signature: string };

type Paid = { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string };
type Window = { open: () => void };
type Opener = new (
  options: CheckoutOptions & { handler: (paid: Paid) => void; modal: { ondismiss: () => void } },
) => Window;

declare global {
  var Razorpay: Opener | undefined;
}

const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';
const NOT_LOADED = 'The payment window did not load. Check your connection and try again.';

let script: Promise<void> | undefined;

// The gateway's script, asked for once a page. A failed load is forgotten, so the next press asks again.
function load(): Promise<void> {
  script ??= new Promise<void>((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = SCRIPT;
    tag.onload = () => resolve();
    tag.onerror = () => {
      script = undefined;
      tag.remove();
      reject(new Error(NOT_LOADED));
    };
    document.head.append(tag);
  });
  return script;
}

// Opens the gateway's window. A payment that fails inside it stays there for another try (the window offers one);
// `dismissed` is the buyer closing it without having paid.
export async function openCheckout(
  options: CheckoutOptions,
  handlers: { paid: (fields: CheckoutReturn) => void; dismissed: () => void },
): Promise<void> {
  await load();
  const Opener = globalThis.Razorpay;
  if (!Opener) throw new Error(NOT_LOADED);
  new Opener({
    ...options,
    handler: (paid) =>
      handlers.paid({
        gatewayOrderId: paid.razorpay_order_id,
        paymentId: paid.razorpay_payment_id,
        signature: paid.razorpay_signature,
      }),
    modal: { ondismiss: handlers.dismissed },
  }).open();
}
