import { RESERVED_SLUGS, WORKSPACE_LIMITS } from '@/lib/schemas/workspace';

const CUT = 32;

// A workspace's address from its name (M19 §10.1): lowercase; letters and digits outside a–z and 0–9 dropped (no
// transliteration); anything else between words becomes one hyphen; at most 32 characters, cut at a hyphen in the
// second half if there is one, so a word is not split. `suffix` (four letters or digits the caller draws) makes a
// taken address unique: `<slug>-<suffix>`, or `w-<suffix>` when the name gives too little or a reserved word. Null
// when the name gives no usable address and there is no suffix to fall back on.
export function slugFromName(name: string, suffix?: string): string | null {
  let base = name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (base.length > CUT) {
    const cut = base.slice(0, CUT + 1);
    const hyphen = cut.lastIndexOf('-');
    base = (hyphen >= CUT / 2 ? cut.slice(0, hyphen) : base.slice(0, CUT)).replace(/-$/, '');
  }
  const usable = base.length >= WORKSPACE_LIMITS.slugMin && !RESERVED_SLUGS.has(base);
  if (!suffix) return usable ? base : null;
  return usable ? `${base}-${suffix}` : `w-${suffix}`;
}

// Whether opening a path on this site enters another workspace (M19 §7.2): the switch itself, or any page named with
// `?w=`. Such a page must be a page load of its own.
export function entersWorkspace(path: string): boolean {
  const url = new URL(path, 'http://localhost');
  return url.pathname === '/switch' || url.searchParams.has('w');
}
