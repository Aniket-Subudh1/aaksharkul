import { describe, expect, it } from 'vitest';
import {
  addonTotal,
  sumPaise,
  chargeable,
  couponDiscount,
  payoutTds,
  rupees,
  splitSale,
  toPaise,
  validPrice,
} from './money';

describe('splitSale (STO-08, D13)', () => {
  // amount, feeBps → taxable, gst, fee, share. Worked by hand in M21 §10.1.
  it.each([
    ['Rs 499, own link', 49_900, 500, 42_288, 7_612, 2_114, 40_174],
    ['Rs 499, marketplace', 49_900, 2000, 42_288, 7_612, 8_458, 33_830],
    ['Rs 49, own link', 4_900, 500, 4_153, 747, 208, 3_945],
    ['Rs 49, marketplace', 4_900, 2000, 4_153, 747, 831, 3_322],
    ['Rs 1, own link', 100, 500, 85, 15, 4, 81],
    ['Rs 1, marketplace', 100, 2000, 85, 15, 17, 68],
    ['Rs 499 with a 20 % coupon', 39_920, 500, 33_831, 6_089, 1_692, 32_139],
    ['Rs 499 with a 100 % coupon', 0, 500, 0, 0, 0, 0],
    ['Rs 4,999, own link', 499_900, 500, 423_644, 76_256, 21_182, 402_462],
    ['Rs 4,999, marketplace', 499_900, 2000, 423_644, 76_256, 84_729, 338_915],
  ])('%s', (_case, amount, feeBps, taxable, gst, fee, share) => {
    expect(splitSale({ amount, feeBps })).toEqual({ taxable, gst, fee, share });
    expect(gst + fee + share).toBe(amount);
  });

  it.each([500, 2000])(
    'adds up to the price, with no part below zero, for every price to Rs 10,000 at %d',
    (feeBps) => {
      let wrong = 0;
      for (let amount = 0; amount <= 1_000_000; amount++) {
        const { taxable, gst, fee, share } = splitSale({ amount, feeBps });
        if (gst + fee + share !== amount || taxable < 0 || gst < 0 || fee < 0 || share < 0) wrong++;
      }
      expect(wrong).toBe(0);
    },
  );

  it('takes another rate of GST when one is given', () => {
    expect(splitSale({ amount: 10_500, feeBps: 500, gstBps: 500 })).toEqual({
      taxable: 10_000,
      gst: 500,
      fee: 500,
      share: 9_500,
    });
  });
});

describe('addonTotal (SIT-01)', () => {
  // A price without GST, its tax at 18 % rounded half up to the paisa, and the two together. Worked by hand.
  it.each([
    [299_900, 53_982, 353_882],
    [199_900, 35_982, 235_882],
    [50, 9, 59],
    // 0.18 of a paisa is none; 4.5 paise are 5.
    [1, 0, 1],
    [25, 5, 30],
  ])('%i paise → %i of GST, %i in all', (price, gst, total) => {
    expect(addonTotal(price)).toEqual({ gst, total });
  });
});

describe('validPrice', () => {
  it.each([
    ['free', 0, true],
    ['free', 100, false],
    ['paid', 0, false],
    ['paid', 99, false],
    ['paid', 100, true],
    ['paid', 49_900, true],
    ['paid', 5_000_000, true],
    ['paid', 5_000_001, false],
    ['paid', 499.5, false],
  ] as const)('%s at %d paise → %s', (pricing, price, expected) => {
    expect(validPrice(pricing, price)).toBe(expected);
  });

  it('keeps the dearest price under the Rs 50,000 of taxable value', () => {
    expect(splitSale({ amount: 5_000_000, feeBps: 500 }).taxable).toBe(4_237_288);
  });
});

describe('couponDiscount and chargeable', () => {
  // price, percent → discount, what is paid, whether it can be charged.
  it.each([
    [49_900, 20, 9_980, 39_920, true],
    [49_900, 100, 49_900, 0, true],
    [4_900, 15, 735, 4_165, true],
    [100, 33, 33, 67, false],
    [100, 50, 50, 50, false],
    [100, 1, 1, 99, false],
    [10_000, 99, 9_900, 100, true],
  ])('%d paise at %d %% → %d off, %d to pay, chargeable %s', (price, percent, discount, amount, charged) => {
    expect(couponDiscount(price, percent)).toBe(discount);
    expect(price - couponDiscount(price, percent)).toBe(amount);
    expect(chargeable(amount)).toBe(charged);
  });
});

describe('payoutTds (STO-10)', () => {
  // The rates here test the arithmetic only; the rate itself is the accountant's to confirm.
  it.each([
    [40_174, 1_000, 4_017, 36_157],
    [40_174, 0, 0, 40_174],
    [5, 1_000, 1, 4],
    [4, 1_000, 0, 4],
  ])('%d paise at %d → %d held back, %d sent', (gross, rateBps, tds, net) => {
    expect(payoutTds(gross, rateBps)).toBe(tds);
    expect(gross - payoutTds(gross, rateBps)).toBe(net);
  });
});

describe('toPaise', () => {
  it.each([
    ['499', 49_900],
    ['1,299.5', 129_950],
    ['0.99', 99],
    ['50,000', 5_000_000],
    ['0', 0],
    ['12.345', null],
    ['-5', null],
    ['', null],
    ['499.', null],
    ['.5', null],
    ['₹499', null],
    ['4 99', null],
    ['1e3', null],
    ['99999999999999999999', null],
  ])('"%s" → %s', (text, expected) => {
    expect(toPaise(text)).toBe(expected);
  });
});

describe('rupees', () => {
  it.each([
    [40_174, '401.74'],
    [5, '0.05'],
    [100, '1.00'],
    [5_000_000, '50000.00'],
    [0, '0.00'],
    [-40_174, '-401.74'],
    [-5, '-0.05'],
  ])('%d paise → %s', (paise, expected) => {
    expect(rupees(paise)).toBe(expected);
  });
});

describe('sumPaise', () => {
  it('adds amounts of paise, a refund among them, and nothing to nothing', () => {
    // 49,900 + 39,920 + 49,900 = 139,720; less a refund of 49,900: 89,820.
    expect(sumPaise([49_900, 39_920, 49_900])).toBe(139_720);
    expect(sumPaise([49_900, 39_920, 49_900, -49_900])).toBe(89_820);
    expect(sumPaise([])).toBe(0);
  });
});
