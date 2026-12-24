import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';

// M19 T7b (§8.8): what the proxy does with each host. It reads no database.

const ADDRESS = 'asha.localhost:3000';
const MAIN = 'localhost:3000';

function call(host: string, path: string, signedIn = false) {
  return proxy(
    new NextRequest(`http://${host}${path}`, {
      headers: { host, ...(signedIn ? { cookie: 'lms_session=sealed' } : {}) },
    }),
  );
}
const redirectTo = (res: Response) => res.headers.get('location');
const rewriteTo = (res: Response) => {
  const to = res.headers.get('x-middleware-rewrite');
  return to && `${new URL(to).pathname}${new URL(to).search}`;
};
const passes = (res: Response) => res.headers.get('x-middleware-next') === '1';

describe('at a workspace’s address', () => {
  it('shows its own sign-in for /login, keeping the step', () => {
    expect(rewriteTo(call(ADDRESS, '/login?otp=abc&next=%2Ftests'))).toBe('/sign-in?otp=abc&next=%2Ftests');
  });

  it('opens Home for / and for /learning', () => {
    expect(redirectTo(call(ADDRESS, '/', true))).toBe(`http://${ADDRESS}/home`);
    expect(redirectTo(call(ADDRESS, '/learning', true))).toBe(`http://${ADDRESS}/home`);
  });

  it('sends the main site’s own pages to the main site', () => {
    for (const path of [
      '/signup?next=%2Fx',
      '/forgot-password',
      '/reset-password?token=t',
      '/switch?w=b',
      '/platform',
    ]) {
      expect(redirectTo(call(ADDRESS, path))).toBe(`http://${MAIN}${path}`);
    }
  });

  it('drops ?w=, as the address names its workspace', () => {
    expect(redirectTo(call(ADDRESS, '/courses?w=other&tab=2', true))).toBe(`http://${ADDRESS}/courses?tab=2`);
  });

  it('asks someone signed out to sign in here, coming back to the page', () => {
    expect(redirectTo(call(ADDRESS, '/courses/1?tab=2'))).toBe(
      `http://${ADDRESS}/login?next=${encodeURIComponent('/courses/1?tab=2')}`,
    );
    expect(passes(call(ADDRESS, '/courses/1', true))).toBe(true);
    for (const path of ['/t/abc', '/m/abc', '/v/abc', '/hop?next=%2Fhome', '/hop/finish?token=x', '/not-a-member']) {
      expect(passes(call(ADDRESS, path))).toBe(true);
    }
    // The page a test is taken on is everyone's (M20c).
    expect(passes(call(ADDRESS, '/take'))).toBe(true);
    expect(passes(call(MAIN, '/take'))).toBe(true);
  });

  it('shows the workspace’s building as the tab’s icon', () => {
    expect(rewriteTo(call(ADDRESS, '/icon.png?abc'))).toBe('/api/address/icon');
    expect(rewriteTo(call(ADDRESS, '/favicon.ico'))).toBe('/api/address/icon');
    expect(passes(call(ADDRESS, '/art/tile-individual.webp'))).toBe(true);
    expect(passes(call(ADDRESS, '/api/files/x'))).toBe(true);
  });
});

describe('on the main site', () => {
  it('has no address sign-in and no hop’s last steps', () => {
    for (const path of ['/sign-in', '/hop', '/hop/finish?token=x']) {
      expect(redirectTo(call(MAIN, path))).toBe(`http://${MAIN}/login`);
    }
    expect(passes(call(MAIN, '/hop/issue?to=asha', true))).toBe(true);
  });

  it('works as before: sign-in first, and ?w= through the switch', () => {
    expect(redirectTo(call(MAIN, '/courses'))).toBe(`http://${MAIN}/login?next=%2Fcourses`);
    expect(passes(call(MAIN, '/login'))).toBe(true);
    expect(redirectTo(call(MAIN, '/courses?w=asha', true))).toBe(`http://${MAIN}/switch?w=asha&next=%2Fcourses`);
    expect(rewriteTo(call(MAIN, '/icon.png'))).toBeNull();
  });
});

describe('on any other host', () => {
  it('shows "This address is not in use" for its pages, and lets its files and API through', () => {
    expect(rewriteTo(call('a.b.localhost:3000', '/home'))).toBe('/sign-in');
    expect(rewriteTo(call('example.org', '/login'))).toBe('/sign-in');
    expect(passes(call('127.0.0.1:3000', '/api/health'))).toBe(true);
  });
});
