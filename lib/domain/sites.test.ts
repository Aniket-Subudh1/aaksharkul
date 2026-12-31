import { describe, expect, it } from 'vitest';
import { saleWords, schoolWords, shareTags } from './sites';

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
