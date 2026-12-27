import { noteFailedPayment, payFromWebhook, refundFromWebhook } from '@/lib/data/orders';
import { AppError } from '@/lib/errors';
import { parseWebhook, paymentsConfigured, type PaymentEvent } from '@/lib/integrations/payments';

// M21 (STO-05, J5): the payment gateway's webhooks. A body whose signature is not the gateway's is refused; every
// other is acknowledged, acted on or not, so the gateway does not send it again. A write that fails answers 500, and
// the gateway does send it again. An event delivered twice changes nothing the second time.
export async function POST(request: Request): Promise<Response> {
  if (!paymentsConfigured()) return new Response(null, { status: 404 });
  const rawBody = await request.text();
  let event: PaymentEvent;
  try {
    event = parseWebhook(rawBody, request.headers.get('x-razorpay-signature'));
  } catch (error) {
    if (error instanceof AppError && error.code === 'FORBIDDEN') return new Response(null, { status: 401 });
    throw error;
  }
  if (event.type === 'paid') await payFromWebhook(event.gatewayOrderId, event.payment, new Date());
  if (event.type === 'failed') await noteFailedPayment(event.gatewayOrderId, event.error);
  if (event.type === 'refund') await refundFromWebhook(event.paymentId, event.refundId, event.status, new Date());
  return new Response(null, { status: 200 });
}
