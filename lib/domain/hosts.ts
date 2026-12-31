// M19 T7b (02 §8.5): the main site, where people who teach work, and every workspace's own address,
// `<slug>.<site domain>`, where its students sign in. M25: a workspace may have a domain of its own beside it.

export type HostKind = { at: 'main' } | { at: 'address'; slug: string } | { at: 'own'; host: string };

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// A host as a request names it, lower case, without its port or a final dot; null when it is not a host name.
export function normalizeHost(raw: string | null | undefined): string | null {
  const host = (raw ?? '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  if (host.length === 0 || host.length > 253) return null;
  return host.split('.').every((label) => LABEL.test(label)) ? host : null;
}

// The main site, a workspace's address one level under the site domain, or (M25) a name of somebody else's, which may
// be a workspace's own domain. Null for a name of ours that is neither, and for what is no domain: an IP address, a
// machine's bare name.
export function classifyHost(host: string, mainHost: string, siteDomain: string): HostKind | null {
  if (host === mainHost) return { at: 'main' };
  const tail = `.${siteDomain}`;
  if (host.endsWith(tail)) {
    const slug = host.slice(0, -tail.length);
    return slug.length > 0 && !slug.includes('.') ? { at: 'address', slug } : null;
  }
  if (host === siteDomain || !host.includes('.') || /^[\d.]+$/.test(host)) return null;
  return { at: 'own', host };
}

// A page on a workspace's own domain, with the scheme and port the main site uses.
export function ownUrl(host: string, path: string, appUrl: string): string {
  const main = new URL(appUrl);
  return `${main.protocol}//${host}${main.port ? `:${main.port}` : ''}${path}`;
}

// A page on a workspace's address, with the scheme and port the main site uses.
export function addressUrl(slug: string, path: string, appUrl: string, siteDomain: string): string {
  const main = new URL(appUrl);
  return `${main.protocol}//${slug}.${siteDomain}${main.port ? `:${main.port}` : ''}${path}`;
}

// The name of a cookie that is one host's alone. On https it is a `__Host-` cookie, which a browser takes only from
// this very host, secure, for the whole path: a page of another host under the same domain cannot set or replace it.
// On a workspace's own domain that other host is anybody's (M25).
export const hostCookie = (name: string, appUrl: string): string =>
  new URL(appUrl).protocol === 'https:' ? `__Host-${name}` : name;

export const sessionCookie = (appUrl: string): string => hostCookie('lms_session', appUrl);
