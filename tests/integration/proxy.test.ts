import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { arrivalCookie, readArrival, sealArrival } from '@/lib/auth/arrival';
import { proxy } from '@/proxy';

// M19 T7b (§8.8): what the proxy does with each host. It reads no database.

const ADDRESS = 'asha.localhost:3000';
const MAIN = 'localhost:3000';

async function call(host: string, path: string, signedIn = false) {
  return proxy(
    new NextRequest(`http://${host}${path}`, {
      headers: { host, ...(signedIn ? { cookie: 'lms_session=sealed' } : {}) },
    }),
  );
}
const redirectTo = async (res: Promise<Response>) => (await res).headers.get('location');
const rewriteTo = async (res: Promise<Response>) => {
  const to = (await res).headers.get('x-middleware-rewrite');
  return to && `${new URL(to).pathname}${new URL(to).search}`;
};
const passes = async (res: Promise<Response>) => (await res).headers.get('x-middleware-next') === '1';

describe('at a workspace’s address', () => {
  it('shows its own sign-in for /login, keeping the step', async () => {
    expect(await rewriteTo(call(ADDRESS, '/login?otp=abc&next=%2Ftests'))).toBe('/sign-in?otp=abc&next=%2Ftests');
  });

  it('opens Home for / and for /learning', async () => {
    expect(await redirectTo(call(ADDRESS, '/', true))).toBe(`http://${ADDRESS}/home`);
    expect(await redirectTo(call(ADDRESS, '/learning', true))).toBe(`http://${ADDRESS}/home`);
  });

  // M21: a workspace's public pages are routes under /school/<workspace>, the same for everyone.
  it('opens on what the workspace sells for someone signed out, and shows a page that sells to anyone', async () => {
    expect(await rewriteTo(call(ADDRESS, '/'))).toBe('/school/asha');
    expect(await rewriteTo(call(ADDRESS, '/?page=2'))).toBe('/school/asha/2');
    expect(await rewriteTo(call(ADDRESS, '/?page=x&q=1'))).toBe('/school/asha');
    expect(await rewriteTo(call(ADDRESS, '/c/physics-basics'))).toBe('/school/asha/c/physics-basics');
    expect(await rewriteTo(call(ADDRESS, '/c/physics-basics', true))).toBe('/school/asha/c/physics-basics');
    expect(await rewriteTo(call(ADDRESS, '/c/physics-basics?preview=abc'))).toBe(
      '/school/asha/c/physics-basics?preview=abc',
    );
    expect(await rewriteTo(call(ADDRESS, '/c/physics-basics/buy', true))).toBe('/school/asha/c/physics-basics/buy');
    // Nobody opens such a route by its own name, least of all another workspace's.
    expect(await redirectTo(call(ADDRESS, '/school/other/c/physics-basics'))).toBe(`http://${ADDRESS}/`);
    // A CDN in front may keep what it sells and a page that sells, for someone signed out, and nothing else: not what a
    // signed-in browser is sent, nor the checkout or the report.
    const kept = async (path: string, signedIn = false) =>
      (await call(ADDRESS, path, signedIn)).headers.get('cache-control');
    for (const path of ['/', '/?page=2', '/c/physics-basics', '/c/physics-basics?reviews=1'])
      expect(await kept(path)).toMatch(/^s-maxage=60, /);
    expect(await kept('/c/physics-basics', true)).toBeNull();
    for (const path of ['/c/physics-basics/buy', '/report', '/login', '/home']) expect(await kept(path)).toBeNull();
    expect(await redirectTo(call(ADDRESS, '/school'))).toBe(`http://${ADDRESS}/`);
    // Bare, it is no page: not found, as any other.
    expect(await passes(call(ADDRESS, '/c'))).toBe(true);
  });

  it('sends the main site’s own pages to the main site', async () => {
    for (const path of [
      '/signup?next=%2Fx',
      '/forgot-password',
      '/reset-password?token=t',
      '/switch?w=b',
      '/platform',
    ]) {
      expect(await redirectTo(call(ADDRESS, path))).toBe(`http://${MAIN}${path}`);
    }
  });

  it('drops ?w=, as the address names its workspace', async () => {
    expect(await redirectTo(call(ADDRESS, '/courses?w=other&tab=2', true))).toBe(`http://${ADDRESS}/courses?tab=2`);
  });

  it('asks someone signed out to sign in here, coming back to the page', async () => {
    expect(await redirectTo(call(ADDRESS, '/courses/1?tab=2'))).toBe(
      `http://${ADDRESS}/login?next=${encodeURIComponent('/courses/1?tab=2')}`,
    );
    expect(await passes(call(ADDRESS, '/courses/1', true))).toBe(true);
    for (const path of ['/t/abc', '/m/abc', '/v/abc', '/hop?next=%2Fhome', '/hop/finish?token=x', '/not-a-member']) {
      expect(await passes(call(ADDRESS, path))).toBe(true);
    }
    // The page a test is taken on is everyone's (M20c).
    expect(await passes(call(ADDRESS, '/take'))).toBe(true);
    expect(await passes(call(MAIN, '/take'))).toBe(true);
    // The link that stops reminder e-mails needs no sign-in (M23).
    expect(await passes(call(ADDRESS, '/r/Fe26.2*1*abc~2'))).toBe(true);
  });

  it('shows the workspace’s building as the tab’s icon', async () => {
    expect(await rewriteTo(call(ADDRESS, '/icon.png?abc'))).toBe('/api/address/icon');
    expect(await rewriteTo(call(ADDRESS, '/favicon.ico'))).toBe('/api/address/icon');
    expect(await passes(call(ADDRESS, '/art/tile-individual.webp'))).toBe(true);
    expect(await passes(call(ADDRESS, '/api/files/x'))).toBe(true);
  });
});

describe('on the main site', () => {
  it('has no address sign-in and no hop’s last steps', async () => {
    for (const path of ['/sign-in', '/hop', '/hop/finish?token=x']) {
      expect(await redirectTo(call(MAIN, path))).toBe(`http://${MAIN}/login`);
    }
    expect(await passes(call(MAIN, '/hop/issue?to=asha', true))).toBe(true);
  });

  it('works as before: sign-in first, and ?w= through the switch', async () => {
    expect(await redirectTo(call(MAIN, '/courses'))).toBe(`http://${MAIN}/login?next=%2Fcourses`);
    expect(await passes(call(MAIN, '/login'))).toBe(true);
    expect(await redirectTo(call(MAIN, '/courses?w=asha', true))).toBe(`http://${MAIN}/switch?w=asha&next=%2Fcourses`);
    expect(await rewriteTo(call(MAIN, '/icon.png'))).toBeNull();
  });
});

// M25 (SIT-03): a name of somebody else's may be a workspace's own domain. The proxy reads no database, so it treats
// every such name as an address, with the name where an address's own stands: the page says whose it is, or nobody's.
describe('at a workspace’s own domain', () => {
  const OWN = 'learn.acme.com';

  it('opens the workspace’s public pages by the domain’s name', async () => {
    expect(await rewriteTo(call(OWN, '/'))).toBe('/school/learn.acme.com');
    expect(await rewriteTo(call(OWN, '/?page=2'))).toBe('/school/learn.acme.com/2');
    expect(await rewriteTo(call(OWN, '/c/physics-basics'))).toBe('/school/learn.acme.com/c/physics-basics');
  });

  it('signs in there, and sends the main site’s own pages to the main site', async () => {
    expect(await rewriteTo(call(OWN, '/login?otp=abc'))).toBe('/sign-in?otp=abc');
    expect(await redirectTo(call(OWN, '/', true))).toBe(`http://${OWN}/home`);
    expect(await redirectTo(call(OWN, '/courses/1'))).toBe(
      `http://${OWN}/login?next=${encodeURIComponent('/courses/1')}`,
    );
    for (const path of ['/signup', '/platform', '/switch?w=b']) {
      expect(await redirectTo(call(OWN, path))).toBe(`http://${MAIN}${path}`);
    }
  });
});

describe('on any other host', () => {
  it('shows "This address is not in use" for its pages, and lets its files and API through', async () => {
    expect(await rewriteTo(call('a.b.localhost:3000', '/home'))).toBe('/sign-in');
    expect(await rewriteTo(call('example.org', '/login'))).toBe('/sign-in');
    expect(await passes(call('127.0.0.1:3000', '/api/health'))).toBe(true);
  });
});

// M21 (STO-07): a marketplace card's link carries a sealed note of which workspace and when.
describe('an arrival from the marketplace', () => {
  const WS = 'a'.repeat(24);
  const kept = (res: Awaited<ReturnType<typeof proxy>>) => res.cookies.get(arrivalCookie().name);

  it('is kept in a cookie of the address and dropped from the page’s address', async () => {
    const at = Date.now() - 5_000;
    const note = await sealArrival(WS, at);
    const res = await call(ADDRESS, `/c/physics-basics?m=${encodeURIComponent(note)}&x=1`);
    expect(res.headers.get('location')).toBe(`http://${ADDRESS}/c/physics-basics?x=1`);
    const cookie = kept(res);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/', maxAge: 90 * 24 * 60 * 60 });
    // The cookie is sealed anew, and reads back as that workspace at that time.
    expect(cookie?.value).not.toBe(note);
    expect(await readArrival(cookie?.value, WS)).toEqual(new Date(at));
    expect(await readArrival(cookie?.value, 'b'.repeat(24))).toBeNull();
  });

  it('keeps nothing for a note that is forged, and still drops it', async () => {
    const real = await sealArrival(WS, Date.now());
    // One letter of the sealed part changed.
    const altered = `${real.slice(0, 120)}${real[120] === 'A' ? 'B' : 'A'}${real.slice(121)}`;
    for (const note of ['nonsense', '', altered]) {
      const res = await call(ADDRESS, `/c/physics-basics?m=${encodeURIComponent(note)}`);
      expect(res.headers.get('location')).toBe(`http://${ADDRESS}/c/physics-basics`);
      expect(kept(res)).toBeUndefined();
    }
  });

  it('reads nothing from a cookie that is missing, altered, or a link’s own note', async () => {
    expect(await readArrival(undefined, WS)).toBeNull();
    expect(await readArrival('nonsense', WS)).toBeNull();
    // A note made for the link is good for an hour, as a link; it is not refused as a cookie within that hour.
    expect(await readArrival(await sealArrival(WS, 1_700_000_000_000), WS)).toEqual(new Date(1_700_000_000_000));
  });

  it('fits a page’s address in what a sign-in may come back to', async () => {
    const page = `/c/${'p'.repeat(60)}?m=${encodeURIComponent(await sealArrival(WS, Date.now()))}`;
    expect(page.length).toBeLessThanOrEqual(500);
  });

  it('opens the marketplace signed out on the main site, and sends it there from an address', async () => {
    expect(await passes(call(MAIN, '/explore'))).toBe(true);
    expect(await passes(call(MAIN, '/explore/go/abc'))).toBe(true);
    expect(await redirectTo(call(ADDRESS, '/explore?q=physics'))).toBe(`http://${MAIN}/explore?q=physics`);
  });

  it('opens the legal pages signed out on the main site, and sends them there from an address', async () => {
    expect(await passes(call(MAIN, '/legal/refunds'))).toBe(true);
    expect(await passes(call(MAIN, '/legal/contact'))).toBe(true);
    expect(await redirectTo(call(ADDRESS, '/legal/terms'))).toBe(`http://${MAIN}/legal/terms`);
    // The page that takes a payment asks for no sign-in: its address is the sealed link.
    expect(await passes(call(MAIN, '/pay/Fe26.2*1*abc'))).toBe(true);
    expect(await redirectTo(call(ADDRESS, '/pay/Fe26.2*1*abc'))).toBe(`http://${MAIN}/pay/Fe26.2*1*abc`);
  });

  it('sends a workspace’s public page named on the main site to that workspace’s address', async () => {
    expect(await redirectTo(call(MAIN, '/school/asha/c/physics-basics'))).toBe(`http://${ADDRESS}/c/physics-basics`);
    expect(await redirectTo(call(MAIN, '/school/asha', true))).toBe(`http://${ADDRESS}/`);
    for (const path of ['/school', '/school/a.b/c/x', '/school/Not%20One']) {
      expect(await redirectTo(call(MAIN, path))).toBe(`http://${MAIN}/explore`);
    }
  });

  // M25: the route's name may be a workspace's own domain. Nobody opens it by that name, on any host.
  it('never opens a workspace’s public route by its own name, also where the name is a domain', async () => {
    for (const path of ['/school/learn.acme.com', '/school/learn.acme.com/c/physics.pdf']) {
      expect(await redirectTo(call(MAIN, path))).toBe(`http://${MAIN}/explore`);
      expect(await redirectTo(call(ADDRESS, path))).toBe(`http://${ADDRESS}/`);
      expect(await redirectTo(call('learn.other.com', path))).toBe('http://learn.other.com/');
      expect(await rewriteTo(call('127.0.0.1:3000', path))).toBe('/sign-in');
    }
  });
});
