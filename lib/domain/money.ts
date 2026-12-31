import { STORE_LIMITS, type Pricing } from '@/lib/schemas/store';

// M21: money is whole paise, and nothing here touches a fraction, so no rounding of floating point is needed.

// n ÷ d to the nearest whole number, a half going up.
function divideHalfUp(n: number, d: number): number {
  return Math.floor((2 * n + d) / (2 * d));
}

export const GST_BPS = 1800;

// STO-08, D13: the price holds the GST. The tax is what is left of the price after its taxable value, and the
// workspace's share what is left of that value after our fee, so the three parts always add up to the price.
export function splitSale({ amount, feeBps, gstBps = GST_BPS }: { amount: number; feeBps: number; gstBps?: number }): {
  taxable: number;
  gst: number;
  fee: number;
  share: number;
} {
  const taxable = divideHalfUp(amount * 10_000, 10_000 + gstBps);
  const fee = divideHalfUp(taxable * feeBps, 10_000);
  return { taxable, gst: amount - taxable, fee, share: taxable - fee };
}

// M25 (SIT-01): a price that does not hold the GST, as the own-domain add-on's is given: the tax is added to it.
export function addonTotal(price: number, gstBps = GST_BPS): { gst: number; total: number } {
  const gst = divideHalfUp(price * gstBps, 10_000);
  return { gst, total: price + gst };
}

export function validPrice(pricing: Pricing, price: number): boolean {
  if (pricing === 'free') return price === 0;
  return Number.isInteger(price) && price >= STORE_LIMITS.priceMin && price <= STORE_LIMITS.priceMax;
}

export function couponDiscount(price: number, percent: number): number {
  return divideHalfUp(price * percent, 100);
}

// A coupon may make a thing free, but not leave less than the gateway can charge.
export function chargeable(amount: number): boolean {
  return amount === 0 || amount >= STORE_LIMITS.priceMin;
}

// STO-10: the tax held back from a payout, at the rate the accountant confirmed.
export function payoutTds(gross: number, rateBps: number): number {
  return divideHalfUp(gross * rateBps, 10_000);
}

// What a person typed as rupees, in paise; null when it is not an amount.
export function toPaise(text: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.replaceAll(',', ''));
  if (!match) return null;
  const paise = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(paise) ? paise : null;
}

// Paise as plain rupees for a file a bank or an accountant reads; screens print through `formatRupees`.
export function rupees(paise: number): string {
  const whole = Math.abs(paise);
  return `${paise < 0 ? '-' : ''}${Math.floor(whole / 100)}.${String(whole % 100).padStart(2, '0')}`;
}

// Several amounts of paise in one: what a list of orders or lines comes to.
export function sumPaise(amounts: readonly number[]): number {
  return amounts.reduce((total, amount) => total + amount, 0);
}
