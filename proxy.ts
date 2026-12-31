import { NextResponse, type NextRequest } from 'next/server';
import { arrivalCookie, keepArrival } from '@/lib/auth/arrival';
import { addressUrl, classifyHost, normalizeHost, sessionCookie } from '@/lib/domain/hosts';
import { env } from '@/lib/env';

// Pages anyone opens signed out: signing in and up, the hop (M19 T7b), a test's share link (TP-01), a course's join link
// (M20), a certificate check (TP-12), a meeting's personal link (M03c T4), a student's move to another e-mail (M19 T8),
// an owner keeping their workspace (T9), the page a test at the edge is taken on (M20c), and, of M21, the marketplace,
// the legal pages, the page that takes a payment (its address is a sealed link) and a workspace's pages that sell
// (`c/`), and of M23 the stop link of a reminder e-mail (`r/`).
const OPEN =
  /^\/(?:take|login|sign-in|signup|forgot-password|reset-password|not-a-member|hop|move|keep|explore|legal|pay|c|report|t|j|v|m|r)(?:\/|$)/;
// The main site's alone: someone at a workspace's address who opens one goes to the main site.
const MAIN_ONLY =
  /^\/(?:signup|forgot-password|reset-password|switch|platform|keep|explore|legal|pay|login\/code)(?:\/|$)/;
// M21: a workspace's public pages are the same for everyone, so they do not ask the request whose address it is: each is
// a route under `/school/<workspace>`, shown here for the address's own `/`, `/c/…` and `/report`. Nobody opens that
// route by its own name.
const SCHOOL = /^\/school(?:\/([^/]+)(\/.*)?)?$/;
const SELLS = /^\/(?:c\/.|report$)/;
// What it sells and a page that sells, for someone signed out: a CDN in front may keep the answer for a minute (D29).
// Never the checkout, which is under `/c/<page>/buy`.
const ALIKE = /^\/(?:c\/[^/]+)?$/;
const FOR_A_MINUTE = 's-maxage=60, stale-while-revalidate=3540';
// The tab's icons, which at an address are the workspace's building.
const ICONS = new Set(['/icon.png', '/favicon.ico']);
// They read `w` themselves.
const OWN_W = new Set(['/switch', '/not-a-member']);
// A file passes as it is. A workspace's public route is none, whatever its name ends in: since M25 that name may be a
// domain (`/school/learn.acme.com`), and passed as a file it would open by its own name on any host.
const isFile = (pathname: string) => /\.[a-z0-9]+$/i.test(pathname) && !SCHOOL.test(pathname);

// M19 T7b (§8.8): the host decides. The main site is as before; a workspace's address shows its own sign-in for /login
// and sends what belongs to the main site there; any other host shows "This address is not in use" (J14) for its pages,
// while its files and API pass (a health check may use an internal name; no session counts there). No database here:
// whether an address's workspace exists is for the pages. M25: a name of somebody else's is treated as an address, and
// whether it is a workspace's own domain is for the pages too.
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { APP_URL, SITE_DOMAIN } = env();
  const host = normalizeHost(request.headers.get('x-forwarded-host')?.split(',')[0] ?? request.headers.get('host'));
  const kind = host && classifyHost(host, new URL(APP_URL).hostname, SITE_DOMAIN);
  const { pathname } = request.nextUrl;
  const passes = isFile(pathname) || pathname.startsWith('/api/');
  if (!kind) return passes ? NextResponse.next() : NextResponse.rewrite(new URL('/sign-in', request.url));
  if (kind.at !== 'main') return atAddress(request, kind.at === 'own' ? kind.host : kind.slug);
  return passes ? NextResponse.next() : onMainSite(request);
}

function onMainSite(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;
  if (pathname === '/sign-in' || pathname === '/hop' || pathname === '/hop/finish') {
    return NextResponse.redirect(new URL('/login', request.url));
  }
  // M21: a workspace's public page belongs to its address.
  const school = SCHOOL.exec(pathname);
  if (school) {
    const { APP_URL, SITE_DOMAIN } = env();
    const [, slug, rest = '/'] = school;
    const to =
      slug && normalizeHost(slug) === slug && !slug.includes('.') ? addressUrl(slug, rest, APP_URL, SITE_DOMAIN) : null;
    return NextResponse.redirect(to ?? new URL('/explore', request.url));
  }
  // M03c T14: sign-in comes back to the page that asked for it.
  if (!OPEN.test(pathname) && !request.cookies.has(sessionCookie(env().APP_URL))) {
    const login = new URL('/login', request.url);
    if (pathname !== '/') login.searchParams.set('next', `${pathname}${search}`);
    return NextResponse.redirect(login);
  }
  // M19 (J6): a link to a page of one workspace (`?w=<address>`) enters it first, then opens the page.
  const workspace = searchParams.get('w');
  if (workspace !== null && request.method === 'GET' && !OWN_W.has(pathname)) {
    const rest = new URLSearchParams(searchParams);
    rest.delete('w');
    const enter = new URL('/switch', request.url);
    enter.searchParams.set('w', workspace);
    enter.searchParams.set('next', rest.size ? `${pathname}?${rest}` : pathname);
    return NextResponse.redirect(enter);
  }
  return NextResponse.next();
}

// `place` names the workspace for its public pages: its address's name or, on its own domain, the domain.
async function atAddress(request: NextRequest, place: string) {
  const { pathname, search, searchParams } = request.nextUrl;
  if (ICONS.has(pathname)) return NextResponse.rewrite(new URL('/api/address/icon', request.url));
  if (isFile(pathname) || pathname.startsWith('/api/')) return NextResponse.next();
  const here = (path: string) => {
    const to = request.nextUrl.clone();
    const [route, query = ''] = path.split('?');
    to.pathname = route ?? '/';
    to.search = query;
    return NextResponse.redirect(to);
  };
  if (MAIN_ONLY.test(pathname)) return NextResponse.redirect(new URL(`${pathname}${search}`, env().APP_URL));
  // M21 (STO-07): a marketplace card's link says, sealed, that the marketplace brought this browser here. The address
  // keeps that in a cookie of its own and drops it from the page's address.
  const arrival = searchParams.get('m');
  if (arrival !== null && request.method === 'GET') {
    const rest = new URLSearchParams(searchParams);
    rest.delete('m');
    const on = here(rest.size ? `${pathname}?${rest}` : pathname);
    const kept = await keepArrival(arrival);
    const cookie = arrivalCookie();
    if (kept) on.cookies.set(cookie.name, kept, cookie.options);
    return on;
  }
  const signedIn = request.cookies.has(sessionCookie(env().APP_URL));
  if (SCHOOL.test(pathname)) return here('/');
  // M21: signed out, the address opens on what the workspace sells; a page that sells is the same for everyone.
  if (SELLS.test(pathname) || (pathname === '/' && !signedIn)) {
    // A later page of what it sells is a path of its own: `/?page=2` shows `/school/<ws>/2`.
    const page = searchParams.get('page') ?? '';
    const shown = pathname === '/' ? (/^[1-9]\d{0,3}$/.test(page) ? `/${page}` : '') : `${pathname}${search}`;
    const headers = !signedIn && ALIKE.test(pathname) ? { 'Cache-Control': FOR_A_MINUTE } : undefined;
    return NextResponse.rewrite(new URL(`/school/${place}${shown}`, request.url), { headers });
  }
  if (pathname === '/' || pathname === '/learning') return here('/home');
  // The address already names its workspace: `?w=` is dropped.
  if (searchParams.has('w') && request.method === 'GET') {
    const rest = new URLSearchParams(searchParams);
    rest.delete('w');
    return here(rest.size ? `${pathname}?${rest}` : pathname);
  }
  if (pathname === '/login') return NextResponse.rewrite(new URL(`/sign-in${search}`, request.url));
  if (!OPEN.test(pathname) && !signedIn) {
    return here(`/login?next=${encodeURIComponent(`${pathname}${search}`)}`);
  }
  return NextResponse.next();
}

export const config = {
  // Everything but Next's own files and the room's whiteboard fonts (`excalidraw/`, M03c T8) and blur model
  // (`mediapipe/`, T10). Other files pass straight through above, but for the tab's icons.
  matcher: ['/((?!_next/|excalidraw/|mediapipe/).*)'],
};
