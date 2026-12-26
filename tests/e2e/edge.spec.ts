import { expect, test, type Browser, type Page } from '@playwright/test';
import { signedInPage } from './sign-in';

// M19b (EDG-04, AC-M19b-03): nothing about one person may be kept by the CDN. The CDN keeps only what the app lets it:
// a response marked private or no-store never, one without `Cache-Control` never either (the edge's rule, M19b §8.1).
// Next marks one kind of page data cacheable on purpose: a route's frame loaded ahead of a click (a segment prefetch),
// which by 02 §6.1 holds nothing about the person or the workspace. So every page, and all page data that is not such
// a frame, must be private; and each frame must be byte for byte the same for two different people. A frame names its
// build's scripts, so each carries the tag a deploy clears.
const SHARED = /^\/(_next\/static|mediapipe|excalidraw)\//;

type Seen = { personal: string[]; frames: Map<string, string>; untagged: string[] };

function watch(page: Page): Seen {
  const seen: Seen = { personal: [], frames: new Map(), untagged: [] };
  page.on('response', async (response) => {
    const url = new URL(response.url());
    const kind = response.request().resourceType();
    if (!url.hostname.endsWith('localhost') || SHARED.test(url.pathname)) return;
    if (kind !== 'document' && kind !== 'fetch') return;
    const control = response.headers()['cache-control'] ?? '';
    if (/\b(private|no-store)\b/.test(control)) return;
    const segment = response.request().headers()['next-router-segment-prefetch'];
    if (!segment) {
      seen.personal.push(`${url.pathname}${url.search} → "${control}"`);
      return;
    }
    const frame = `${url.pathname.replace(/[0-9a-f]{24}/g, ':id')} ${segment}`;
    if (response.headers()['cache-tag'] !== 'deploy') seen.untagged.push(frame);
    const body = await response.text().catch(() => '');
    seen.frames.set(frame, body);
  });
  return seen;
}

const hrefs = (links: ReturnType<Page['locator']>) =>
  links.evaluateAll((all) =>
    [...new Set(all.map((a) => a.getAttribute('href') ?? ''))].filter((h) => h.startsWith('/')),
  );

async function open(page: Page, href: string) {
  await page.goto(href);
  await page.waitForLoadState('networkidle');
}

// Every page of the menu, and every tab of the first course in My courses, opened as a person would and loaded ahead by
// their links.
async function walk(browser: Browser, email: string): Promise<Seen> {
  const page = await signedInPage(browser, email);
  const seen = watch(page);
  for (const href of await hrefs(page.locator('[data-sidebar=content] a'))) await open(page, href);
  await open(page, '/courses');
  const course = page.locator('main a[href^="/courses/"]').first();
  if ((await course.count()) > 0) {
    await open(page, (await course.getAttribute('href')) ?? '/courses');
    for (const href of await hrefs(page.getByRole('tablist', { name: 'Sections' }).locator('a')))
      await open(page, href);
  }
  await page.context().close();
  return seen;
}

for (const [where, one, other] of [
  ['the main site', 'faculty1@seed.example.test', 'hod@seed.example.test'],
  ['a school’s address', 'student01@seed.example.test', 'student02@seed.example.test'],
] as const) {
  test(`on ${where}, nothing the CDN could keep is about a person`, async ({ browser }) => {
    test.setTimeout(180_000);
    const [a, b] = [await walk(browser, one), await walk(browser, other)];
    expect([...a.personal, ...b.personal]).toEqual([]);
    expect([...a.untagged, ...b.untagged]).toEqual([]);
    const both = [...a.frames.keys()].filter((key) => b.frames.has(key));
    expect(both.length).toBeGreaterThan(5);
    expect(both.filter((key) => a.frames.get(key) !== b.frames.get(key))).toEqual([]);
  });
}

// M20c (AC-M20c-08): the page a test is taken on comes from Cloudflare while our server does not answer, so the edge may
// keep it, and it is the same for everyone.
test('the page a test is taken on may be kept by the CDN, and is the same for everyone', async ({ browser, page }) => {
  const student = await signedInPage(browser, 'student01@seed.example.test');
  const [signedIn, signedOut] = await Promise.all([student.request.get('/take'), page.request.get('/take')]);
  for (const answer of [signedIn, signedOut]) {
    expect(answer.status()).toBe(200);
    expect(answer.headers()).toMatchObject({
      'cache-control': expect.stringContaining('s-maxage='),
      'cache-tag': 'deploy',
    });
    expect(answer.headers()).not.toHaveProperty('set-cookie');
  }
  expect(await signedIn.text()).toBe(await signedOut.text());
});
