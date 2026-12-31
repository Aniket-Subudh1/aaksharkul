import { describe, expect, it } from 'vitest';
import { shareTags } from './sites';

// M25 §10.8, worked by hand.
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
