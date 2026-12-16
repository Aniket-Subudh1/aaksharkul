import { NextResponse, type NextRequest } from 'next/server';
import { classifyHost, normalizeHost, sessionCookie } from '@/lib/domain/hosts';
import { env } from '@/lib/env';

// They read `w` themselves.
const OWN_W = new Set(['/switch', '/not-a-member']);

// M03c T14: sign-in comes back to the page that asked for it.
export function proxy(request: NextRequest) {
  const { APP_URL, SITE_DOMAIN } = env();
  if (!request.cookies.has(sessionCookie(APP_URL))) {
    const login = new URL('/login', request.url);
    const { pathname, search } = request.nextUrl;
    if (pathname !== '/') login.searchParams.set('next', `${pathname}${search}`);
    return NextResponse.redirect(login);
  }
  // M19 (J6): a link to a page of one workspace (`?w=<address>`) enters it first, then opens the page. On the main site
  // only: a workspace's own address (T7b) already names its workspace.
  const { pathname, searchParams } = request.nextUrl;
  const workspace = searchParams.get('w');
  const host = normalizeHost(request.headers.get('x-forwarded-host')?.split(',')[0] ?? request.headers.get('host'));
  const onMain = host !== null && classifyHost(host, new URL(APP_URL).hostname, SITE_DOMAIN)?.at === 'main';
  if (onMain && workspace !== null && request.method === 'GET' && !OWN_W.has(pathname)) {
    const rest = new URLSearchParams(searchParams);
    rest.delete('w');
    const enter = new URL('/switch', request.url);
    enter.searchParams.set('w', workspace);
    enter.searchParams.set('next', rest.size ? `${pathname}?${rest}` : pathname);
    return NextResponse.redirect(enter);
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    // `signup`: anyone creates an account (M19, WSP-01). `t/`: a test's share link opens signed out, to sign in or register there (M04b, TP-01). `v/`: anyone checks a
    // certificate (TP-12). `m/`: a meeting guest's personal link (M03c T4), whose room, signed out, loads the
    // whiteboard's fonts (`excalidraw/`, T8) and the blur's model (`mediapipe/`, T10).
    '/((?!login|signup|forgot-password|reset-password|t/|v/|m/|excalidraw/|mediapipe/|api/|_next/|favicon.ico|icon.png|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
