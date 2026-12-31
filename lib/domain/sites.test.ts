import { describe, expect, it } from 'vitest';
import {
  checkOwnDomain,
  connectName,
  addonReminder,
  nextDomainState,
  nextLookMs,
  recordFound,
  recordProblem,
  saleWords,
  schoolWords,
  shareTags,
} from './sites';

// Worked by hand.
describe('shareTags', () => {
  const page = {
    title: 'Physics basics · Asha Physics Classes',
    description: 'Motion, force and energy.',
    at: 'https://asha.example.test/c/physics-basics',
    site: 'Asha Physics Classes',
  };

  it('names the page by one address, as its canonical link and where it is shared', () => {
    expect(shareTags(page)).toEqual({
      title: 'Physics basics · Asha Physics Classes',
      description: 'Motion, force and energy.',
      alternates: { canonical: 'https://asha.example.test/c/physics-basics' },
      openGraph: {
        type: 'website',
        url: 'https://asha.example.test/c/physics-basics',
        siteName: 'Asha Physics Classes',
        title: 'Physics basics · Asha Physics Classes',
        description: 'Motion, force and energy.',
      },
      twitter: { card: 'summary' },
    });
  });

  it.each([
    ['a cover is shown large', { url: 'https://asha.example.test/api/covers/1', large: true }, 'summary_large_image'],
    ['a logo is shown small', { url: 'https://asha.example.test/api/address/logo', large: false }, 'summary'],
  ] as const)('%s', (_name, picture, card) => {
    const tags = shareTags({ ...page, picture });
    expect(tags.openGraph.images).toEqual([picture.url]);
    expect(tags.twitter.card).toBe(card);
  });

  it('carries no picture where the page has none', () => {
    const tags = shareTags({ ...page, picture: null });
    expect(tags.openGraph).not.toHaveProperty('images');
    expect(tags.twitter.card).toBe('summary');
  });
});

describe('the words of a page that sells', () => {
  const sale = { title: 'Physics basics', workspace: 'Asha Physics Classes', price: '₹499' };

  it('says its own summary where it has one', () => {
    expect(saleWords({ ...sale, item: 'course', summary: 'Motion, force and energy.' })).toEqual({
      title: 'Physics basics · Asha Physics Classes',
      description: 'Motion, force and energy.',
    });
  });

  it.each([
    ['course', '₹499', 'A course by Asha Physics Classes. ₹499.'],
    ['test', '₹99', 'A test by Asha Physics Classes. ₹99.'],
    ['series', 'Free', 'A test series by Asha Physics Classes. Free.'],
  ] as const)('without one, a %s at %s says: %s', (item, price, description) => {
    expect(saleWords({ ...sale, item, price, summary: '' }).description).toBe(description);
  });
});

describe('the words of a workspace’s own page', () => {
  it.each([
    [1, '1 course or test on sale at Asha Physics Classes. Prices include GST.'],
    [3, '3 courses and tests on sale at Asha Physics Classes. Prices include GST.'],
  ])('with %i on sale: %s', (total, description) => {
    expect(schoolWords('Asha Physics Classes', total)).toEqual({ title: 'Asha Physics Classes', description });
  });
});

// Worked by hand: the main site is aaksharkul.com, and addresses are under aaksharkul.in.
describe('checkOwnDomain', () => {
  const typed = (raw: string) => checkOwnDomain(raw, 'aaksharkul.com', 'aaksharkul.in');

  it.each([
    ['Learn.Acme.COM.', 'learn.acme.com'],
    ['  www.acme.co.in ', 'www.acme.co.in'],
    ['https://learn.acme.com/courses?x=1', 'learn.acme.com'],
    ['शिक्षा.भारत', 'xn--11b9de2ac9f.xn--h2brj9c'],
    // A domain's main name passes here: the lookup tells it from a name under it.
    ['acme.com', 'acme.com'],
  ])('%s is the host %s', (raw, host) => {
    expect(typed(raw)).toEqual({ ok: true, host });
  });

  it.each(['', 'localhost', '192.168.1.4', 'learn_acme.com', 'a b.com', 'http://'])('%s is no domain', (raw) => {
    expect(typed(raw)).toEqual({ ok: false, message: 'Enter a domain like learn.yourschool.com.' });
  });

  it.each(['x.aaksharkul.in', 'aaksharkul.in', 'aaksharkul.com', 'blog.aaksharkul.com'])('%s is ours', (raw) => {
    expect(typed(raw)).toEqual({ ok: false, message: 'This address belongs to Aaksharkul. Use your own domain.' });
  });
});

describe('the record a domain needs', () => {
  const expected = connectName('7f3c2a9b1d4e5f60', 'aaksharkul.com');

  it('points to a name made for one request, where no address can be', () => {
    expect(expected).toBe('7f3c2a9b1d4e5f60.connect.aaksharkul.com');
  });

  it.each([
    [{ cname: expected, addresses: 1, main: false, silent: false }, { kind: 'right' }, null],
    [
      { cname: null, addresses: 0, main: false, silent: false },
      { kind: 'none' },
      'We have not found a record for learn.acme.com yet. A new record can take up to an hour to show.',
    ],
    [
      { cname: 'old.host.example', addresses: 1, main: false, silent: false },
      { kind: 'elsewhere', target: 'old.host.example' },
      'learn.acme.com points to old.host.example, not to 7f3c2a9b1d4e5f60.connect.aaksharkul.com.',
    ],
    [
      { cname: null, addresses: 2, main: true, silent: false },
      { kind: 'main' },
      'learn.acme.com is the main name of the domain. Use a name under it, like www.learn.acme.com.',
    ],
    [
      { cname: null, addresses: 0, main: false, silent: true },
      { kind: 'silent' },
      'The DNS of learn.acme.com gives no answer. Ask whoever keeps your domain’s records to look at it.',
    ],
    [
      { cname: null, addresses: 2, main: false, silent: false },
      { kind: 'hidden' },
      'learn.acme.com has an address of its own, not the record we asked for. If your provider can hide a record, as Cloudflare does, switch it to "DNS only".',
    ],
  ] as const)('%j is %j', (lookup, found, words) => {
    expect(recordFound(lookup, expected)).toEqual(found);
    expect(recordProblem('learn.acme.com', expected, found)).toBe(words);
  });
});

// A connected domain is given up after three failed nights running.
describe('nextDomainState', () => {
  it.each([
    [0, true, 'active', 0],
    [0, false, 'active', 1],
    [1, false, 'active', 2],
    [2, false, 'waiting', 0],
    [2, true, 'active', 0],
  ] as const)('%i failed nights, then passed %s → %s with %i', (failures, passed, status, after) => {
    expect(nextDomainState(failures, passed)).toEqual({ status, failures: after });
  });
});

describe('nextLookMs', () => {
  const [minute, hour] = [60_000, 3_600_000];
  it.each([
    [0, 10 * minute],
    [59 * minute, 10 * minute],
    [hour, hour],
    [71 * hour, hour],
    // Three days without the record: the domain is given up.
    [72 * hour, null],
  ])('after %i ms of waiting the next look is in %s', (waited, next) => {
    expect(nextLookMs(waited)).toBe(next);
  });
});

describe('addonReminder', () => {
  it.each([
    ['2027-03-01', '2027-03-15', 14],
    ['2027-03-14', '2027-03-15', 1],
    ['2027-03-02', '2027-03-15', null],
    ['2027-03-15', '2027-03-15', null],
    ['2027-03-16', '2027-03-15', null],
    // February of a year that is not a leap year has 28 days.
    ['2027-02-15', '2027-03-01', 14],
  ] as const)('on %s, paid until %s: %s', (today, until, days) => {
    expect(addonReminder(today, until)).toBe(days);
  });
});
