import type { WorkspaceKind } from '@/lib/schemas/modules';

// M20 (SMP-11): a workspace as its students see it, and its colour made safe to read. Pure.

const PAGE = '#FFF9F4';
const INK = '#1E1E1E';
const WHITE = '#FFFFFF';
// WCAG 2's least contrast for body text.
const READABLE = 4.5;

const channels = (hex: string): [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];
const hexOf = (rgb: readonly number[]) =>
  `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`.toUpperCase();

// WCAG 2's relative luminance and contrast ratio.
function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// The text a button of this colour wears: our ink or white, whichever reads better on it.
export function textOn(hex: string): string {
  return contrast(hex, INK) >= contrast(hex, WHITE) ? INK : WHITE;
}

export type BrandTones = { brand: string; soft: string; ink: string; inkSteps: number };

// `soft` is 12 % of the colour over white, for a tinted surface; `ink` is the colour darkened 4 % of black at a time
// until it reads at 4.5:1 on the page's cream, for text and lines in the colour.
export function brandTones(hex: string): BrandTones {
  const rgb = channels(hex);
  const soft = hexOf(rgb.map((c) => 255 + 0.12 * (c - 255)));
  let steps = 0;
  let ink = hexOf(rgb);
  while (contrast(ink, PAGE) < READABLE && steps < 25) {
    steps++;
    ink = hexOf(rgb.map((c) => c * (1 - 0.04 * steps)));
  }
  return { brand: hex, soft, ink, inkSteps: steps };
}

export type BrandInput = {
  name: string;
  kind: WorkspaceKind;
  brand?: { logoKey?: string | null; colour?: string | null; email?: string | null; whatsapp?: string | null } | null;
  ownerEmail: string | null;
};

export type Brand = {
  name: string;
  // The workspace's logo, else the building of its kind.
  logo: { key: string } | { building: WorkspaceKind };
  tones: BrandTones | null;
  email: string | null;
  whatsapp: string | null;
  address: string;
};

// The e-mail for questions is the brand's, else the Owner's.
export function brandOf(workspace: BrandInput, address: string): Brand {
  const { brand } = workspace;
  return {
    name: workspace.name,
    logo: brand?.logoKey ? { key: brand.logoKey } : { building: workspace.kind },
    tones: brand?.colour ? brandTones(brand.colour) : null,
    email: brand?.email ?? workspace.ownerEmail,
    whatsapp: brand?.whatsapp ?? null,
    address,
  };
}
