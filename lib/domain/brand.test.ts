import { describe, expect, it } from 'vitest';
import { brandOf, brandTones, contrast, textOn } from './brand';

// M20 §10.7, worked by hand.
describe('brandTones and textOn', () => {
  it.each([
    ['#FF812E', '#FFF0E6', '#AD581F', 8, 4.8, '#1E1E1E'],
    ['#0F766E', '#E2EFEE', '#0F766E', 0, 5.24, '#FFFFFF'],
    ['#FFFF00', '#FFFFE0', '#707000', 14, 5.02, '#1E1E1E'],
    ['#1E1E1E', '#E4E4E4', '#1E1E1E', 0, 15.96, '#FFFFFF'],
  ] as const)('%s: soft %s, ink %s after %i steps (%s:1), text %s', (hex, soft, ink, steps, ratio, text) => {
    const tones = brandTones(hex);
    expect(tones).toEqual({ brand: hex, soft, ink, inkSteps: steps });
    expect(Math.round(contrast(tones.ink, '#FFF9F4') * 100) / 100).toBe(ratio);
    expect(textOn(hex)).toBe(text);
  });
});

describe('brandOf', () => {
  it('shows the building and the Owner’s e-mail until the brand is set', () => {
    expect(brandOf({ name: 'Asha’s Classes', kind: 'individual', ownerEmail: 'asha@example.com' }, 'asha')).toEqual({
      name: 'Asha’s Classes',
      logo: { building: 'individual' },
      tones: null,
      email: 'asha@example.com',
      whatsapp: null,
      address: 'asha',
    });
  });

  it('shows the logo, the colour and the brand’s own contact once set', () => {
    const brand = {
      logoKey: 'w/workspace-logo/x.jpg',
      colour: '#0F766E',
      email: 'help@example.com',
      whatsapp: '+919812345678',
    };
    expect(brandOf({ name: 'Asha', kind: 'individual', brand, ownerEmail: 'asha@example.com' }, 'asha')).toMatchObject({
      logo: { key: 'w/workspace-logo/x.jpg' },
      tones: { brand: '#0F766E' },
      email: 'help@example.com',
      whatsapp: '+919812345678',
    });
  });
});
