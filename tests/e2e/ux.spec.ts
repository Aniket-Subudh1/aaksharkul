import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { SCHOOL, idOf, signInWithCode, signInWithId, signInWithPassword, typePassword } from './sign-in';

// The rules of docs/04-UX.md that a machine can measure, on every page each role reaches from Home by its links and
// menus, at the size of a laptop with a mouse and of a phone with a finger, and in every modal a page's buttons open. The words, the controls and the
// empty states are a person's to check.

const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 360, height: 800 };
const MAX_PAGES = 120;
const MAX_MODALS = 8;
// Allowed until the owner decides (PROGRESS.md): a student's record with the AI's explanation open is as long as the
// explanation that was asked for.
const ALLOWED: { rule: string; at: RegExp }[] = [
  { rule: 'UX-22', at: /\/people\/:id\?explain/ },
  // What a workspace is for: choosing courses again has to name them.
  { rule: 'AC-M20b-01', at: /^\/settings(\?section=workspace)? → Change$/ },
  // Questions under a lesson (M20 §7.8b): on a laptop a student writes in place, as in a chat box, and asks under the
  // lesson, which is what the page is for. On a phone they are folded.
  { rule: 'UX-01', at: /^\/courses\/:id\/content\/:id$/ },
  { rule: 'UX-21', at: /^\/courses\/:id\/content\/:id$/ },
  // Answering a test (a teacher's preview shows it as a student has it), signing in, signing up, setting a password and a
  // checkout are typing work (04-UX §1), and the report of a page is a form by nature (M21 §7.1): each of these is one,
  // or is the sign-in until someone signs in.
  { rule: 'UX-01', at: /^\/courses\/:id\/assessments\/:id\/preview( |$)/ },
  { rule: 'UX-01', at: /^\/(login|signup|forgot-password|learning|report|c\/[\w-]+\/buy)(\?|$| )/ },
];
const SKIP = /^\/(api|switch|hop|logout)|\.(xlsx|csv|pdf|png)$|\/(room|print|sheet)$/;
const MOCKS = 'http://sunday-mock-tests.localhost:3100';
// M21: the seed's workspace that sells.
const SHOP = 'http://asha-physics-classes.localhost:3100';
// AC-M20b-01: in a workspace made for tests alone, no page or modal says "course".
const COURSE = /\bcourses?\b/i;

type Finding = { at: string; rule: string; what: string };

// One address for every page of a kind: ids and page numbers do not make a new one.
const shape = (href: string) => {
  const url = new URL(href);
  const keys = [...url.searchParams.keys()].filter((k) => k !== 'page' && k !== 'cpage').sort();
  const path = url.pathname.replace(/[0-9a-f]{24}/g, ':id').replace(/\/(j|t|v|pay)\/[^/?]+/, '/$1/:token');
  const query = keys.map((k) => (k === 'section' || k === 'new' ? `${k}=${url.searchParams.get(k)}` : k)).join('&');
  return query ? `${path}?${query}` : path;
};

// Runs in the page; a modal, when one is open, is what it looks at.
const look = (phone: boolean): [string, string][] => {
  const out: [string, string][] = [];
  // Inside a closed `<details>` an element still reports its size, so the browser is asked whether it shows.
  const seen = (el: Element) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return (
      el.checkVisibility() &&
      r.width > 1 &&
      r.height > 1 &&
      s.visibility !== 'hidden' &&
      s.display !== 'none' &&
      Number(s.opacity) > 0.05
    );
  };
  const labelOf = (el: Element) =>
    el instanceof HTMLInputElement || el instanceof HTMLButtonElement ? el.labels?.[0] : undefined;
  const name = (el: Element) =>
    (el.getAttribute('aria-label') ?? labelOf(el)?.textContent ?? el.textContent ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 60);
  // The one on top: a window or a question may stand over the side panel it was opened from.
  const dialog = [
    ...document.querySelectorAll('[role=dialog][data-state=open],[role=alertdialog][data-state=open]'),
  ].at(-1);
  const root = dialog ?? document.body;
  const fields = [
    ...root.querySelectorAll(
      'input:not([type=hidden]),textarea,select,[contenteditable=true],button[role=checkbox],button[role=radio],button[role=switch],button[role=combobox]',
    ),
  ].filter((el) => seen(el) && !el.matches(':disabled') && !el.closest('[inert]'));
  if (dialog) {
    // A side panel is as tall as the screen and scrolls by design; the bell's popover lists its eight newest, which a
    // short screen scrolls.
    const panel =
      dialog.getBoundingClientRect().height >= innerHeight - 2 || dialog.matches('[data-slot=popover-content]');
    for (const el of [dialog, ...dialog.querySelectorAll('*')]) {
      const s = getComputedStyle(el);
      const down = el.scrollHeight - el.clientHeight;
      if (
        !phone &&
        !panel &&
        /auto|scroll/.test(s.overflowY) &&
        down > 2 &&
        el.clientHeight > 0 &&
        el.tagName !== 'TEXTAREA' &&
        !el.hasAttribute('data-scroll-box')
      )
        out.push(['UX-05', `the modal scrolls ${down}px`]);
      if (/auto|scroll/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 2 && !el.querySelector(':scope > table'))
        out.push(['UX-24', `the modal scrolls ${el.scrollWidth - el.clientWidth}px sideways`]);
    }
    // A question names what it does in one filled button beside Cancel.
    const main = dialog.querySelectorAll('[data-slot=button]:is([data-variant=default],[data-variant=destructive])');
    if (dialog.matches('[role=alertdialog]') && main.length !== 1)
      out.push(['UX-25', `the question has ${main.length} main buttons`]);
  } else {
    // Search and filter forms, and a marks grid opened with Edit, are the boxes a page may show.
    const editing = new URL(location.href).searchParams.has('edit');
    for (const el of fields)
      if (
        !editing &&
        !el.closest('[data-ux=filters],form[role=search]') &&
        !(el.closest('form')?.getAttribute('action') ?? '').startsWith('/')
      )
        out.push(['UX-01', `a field stands open: ${name(el) || el.getAttribute('name')}`]);
    const tall = document.documentElement.scrollHeight / innerHeight;
    if (tall > 2) out.push(['UX-22', `${tall.toFixed(1)} screens tall`]);
    const main = [...document.querySelectorAll('main [data-slot=button][data-variant=default]')].find(seen);
    if (main && main.getBoundingClientRect().top + scrollY > innerHeight)
      out.push(['UX-21', `"${name(main)}" is below the first screen`]);
    const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    if (wide > 0) out.push(['UX-24', `the page scrolls ${wide}px sideways`]);
  }
  // "(optional)" is said once, and only of a box that may stay empty.
  for (const el of root.querySelectorAll('[data-slot=field-label]')) {
    if (!seen(el) || !getComputedStyle(el, '::after').content.includes('(optional)')) continue;
    const boxes = [...(el.closest('label')?.querySelectorAll('input,textarea') ?? [])].filter(seen);
    if (el.textContent?.includes('(optional)')) out.push(['UX-20', `"${name(el)}" says "(optional)" twice`]);
    else if (!boxes.some((box) => box.matches(':optional')))
      out.push(['UX-20', `"${name(el)}" says "(optional)" and has to be filled in`]);
  }
  // A row of tabs scrolls sideways, so what hangs below it is cut off: the line under the open tab.
  for (const tab of root.querySelectorAll('[role=tablist] [aria-current=page]')) {
    const row = tab.closest('[data-slot=tabs]');
    const down = row ? tab.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom : 0;
    if (down > 0.5) out.push(['tabs', `the line under "${name(tab)}" is cut off by ${Math.round(down)} px`]);
  }
  // An icon alone in its button stands in the middle of it.
  for (const el of root.querySelectorAll('a[href],button')) {
    const icons = [...el.querySelectorAll('svg')].filter(seen);
    const others = [...el.querySelectorAll('img')].filter(seen);
    const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (text) =>
      text.textContent?.trim() && text.parentElement && seen(text.parentElement)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP,
    );
    if (!seen(el) || icons.length !== 1 || others.length > 0 || words.nextNode()) continue;
    const [r, i] = [el, icons[0]].map((one) => one.getBoundingClientRect());
    const [x, y] = [(i.left + i.right - r.left - r.right) / 2, (i.top + i.bottom - r.top - r.bottom) / 2];
    if (Math.abs(x) > 1.5 || Math.abs(y) > 1.5)
      out.push(['icon', `"${name(el)}" has its icon ${Math.round(x)}, ${Math.round(y)} px off its middle`]);
  }
  if (phone) {
    for (const el of root.querySelectorAll(
      'a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=tab],summary',
    )) {
      if (!seen(el) || el.closest('[inert]')) continue;
      if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') continue;
      // A tick box or radio is as big as its label; a button may reach further with an ::after.
      const tick = /checkbox|radio|file|switch/.test((el.getAttribute('type') ?? '') + (el.getAttribute('role') ?? ''));
      const box = (tick && labelOf(el)) || el;
      const r = box.getBoundingClientRect();
      const after = getComputedStyle(box, '::after');
      const grows = after.content !== 'none' && after.position === 'absolute';
      const width = Math.max(r.width, grows ? parseFloat(after.width) || 0 : 0);
      const height = Math.max(r.height, grows ? parseFloat(after.height) || 0 : 0);
      if (width < 24 || height < 24) out.push(['UX-30', `"${name(el)}" is ${Math.round(width)}×${Math.round(height)}`]);
    }
  }
  return out;
};

async function settle(page: Page) {
  await page.waitForLoadState('load', { timeout: 8_000 }).catch(() => null);
  await page
    .waitForFunction(() => document.querySelectorAll('[data-slot=skeleton]').length === 0, null, { timeout: 3_000 })
    .catch(() => null);
  // A page arrives in parts, and a part already here is put on screen up to 0.3 s after the one before it, also once the
  // page counts as loaded. So it is measured when nothing on it has changed for half a second.
  await page
    .waitForFunction(
      () => {
        const now = `${document.body.innerText.length} ${document.body.scrollHeight}`;
        const last = document.body.dataset.uxSeen?.split('|');
        if (last?.[0] !== now) document.body.dataset.uxSeen = `${now}|${Date.now()}`;
        return last?.[0] === now && Date.now() - Number(last[1]) > 500;
      },
      null,
      { timeout: 5_000, polling: 100 },
    )
    .catch(() => null);
  await page
    .evaluate(() =>
      Promise.race([
        new Promise((resolve) => setTimeout(resolve, 700)),
        Promise.all(
          document
            .getAnimations()
            .filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity)
            .map((a) => a.finished.catch(() => null)),
        ),
      ]),
    )
    .catch(() => null);
}

// Touch makes every control 44 px tall, so a laptop is measured with a mouse. A page load turns touch back on.
const pointer = (cdp: CDPSession, touch: boolean) =>
  cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 1 } : { enabled: false });

async function check(page: Page, cdp: CDPSession, at: string, found: Finding[], unsaid: RegExp | null) {
  for (const [size, phone] of [
    [LAPTOP, false],
    [PHONE, true],
  ] as const) {
    await pointer(cdp, phone);
    await page.setViewportSize(size);
    await page.waitForTimeout(80);
    const results = await page.evaluate(look, phone);
    for (const [rule, what] of results) found.push({ at: `${at}${phone ? ' (phone)' : ''}`, rule, what });
  }
  await page.setViewportSize(LAPTOP);
  if (!unsaid) return;
  const text = await page.evaluate(() => document.body.innerText);
  const said = unsaid.exec(text);
  if (said)
    found.push({
      at,
      rule: 'AC-M20b-01',
      what: `"${text.slice(Math.max(0, said.index - 50), said.index + 30).replace(/\s+/g, ' ')}"`,
    });
}

// Each kind of modal a page's buttons open, once: it is measured, Esc closes it and the cursor is back on its button.
async function modals(page: Page, cdp: CDPSession, at: string, found: Finding[], unsaid: RegExp | null) {
  const triggers = page.locator('[aria-haspopup=dialog]:visible');
  const open = page.locator('[role=dialog][data-state=open],[role=alertdialog][data-state=open]');
  const kinds = new Set<string>();
  const count = Math.min(await triggers.count(), MAX_MODALS);
  for (let i = 0; i < count; i += 1) {
    const trigger = triggers.nth(i);
    // A page may draw itself again after a modal closes, with fewer buttons: one that is gone is passed over, never
    // waited for until the test's time runs out.
    const label = (
      (await trigger.getAttribute('aria-label', { timeout: 1_000 }).catch(() => null)) ??
      (await trigger.textContent({ timeout: 1_000 }).catch(() => null))
    )
      ?.trim()
      .slice(0, 40);
    if (label === undefined) continue;
    const kind = label.replace(/(Edit|Actions for|Notifications).*/, '$1');
    if (kinds.has(kind) || (await trigger.isDisabled({ timeout: 1_000 }).catch(() => true))) continue;
    kinds.add(kind);
    const before = await open.count();
    await trigger.click({ timeout: 2_000 }).catch(() => null);
    const dialog = open.nth(before);
    if (
      !(await dialog.waitFor({ timeout: 2_000 }).then(
        () => true,
        () => false,
      ))
    )
      continue;
    await settle(page);
    await check(page, cdp, `${at} → ${label}`, found, unsaid);
    await page.keyboard.press('Escape');
    if (
      !(await dialog.waitFor({ state: 'hidden', timeout: 1_500 }).then(
        () => true,
        () => false,
      ))
    ) {
      found.push({ at: `${at} → ${label}`, rule: 'UX-08', what: 'Esc does not close it' });
      await page.goto(page.url());
      await settle(page);
      continue;
    }
    await expect
      .poll(() => trigger.evaluate((el) => el === document.activeElement).catch(() => false), { timeout: 600 })
      .toBe(true)
      .catch(() => found.push({ at: `${at} → ${label}`, rule: 'UX-08', what: 'the cursor is not back on its button' }));
  }
}

async function walk(page: Page, cdp: CDPSession, start: string, unsaid: RegExp | null) {
  const found: Finding[] = [];
  const origin = new URL(start).origin;
  const queue = [start];
  const done = new Set<string>();
  page.on('pageerror', (error) =>
    found.push({ at: shape(page.url()), rule: 'error', what: error.message.slice(0, 200) }),
  );
  while (queue.length > 0 && done.size < MAX_PAGES) {
    const href = queue.shift() ?? start;
    const at = shape(href);
    if (done.has(at)) continue;
    done.add(at);
    await page.setViewportSize(LAPTOP);
    const response = await page.goto(href, { waitUntil: 'commit', timeout: 15_000 }).catch(() => null);
    if (!response || new URL(page.url()).origin !== origin) continue;
    await settle(page);
    if (await page.getByRole('heading', { name: 'Page not found' }).isVisible()) {
      found.push({ at, rule: 'not found', what: href });
      continue;
    }
    await check(page, cdp, at, found, unsaid);
    const links = await page
      .locator('a[href]')
      .evaluateAll((as) => as.flatMap((a) => (a instanceof HTMLAnchorElement ? [a.href] : [])));
    const menus = page.locator('main [aria-haspopup=menu]:visible');
    for (let i = 0; i < Math.min(await menus.count(), 4); i += 1) {
      await menus
        .nth(i)
        .click({ timeout: 1_500 })
        .catch(() => null);
      links.push(
        ...(await page
          .locator('[role=menu] a[href]')
          .evaluateAll((as) => as.flatMap((a) => (a instanceof HTMLAnchorElement ? [a.href] : [])))
          .catch(() => [])),
      );
      await page.keyboard.press('Escape');
      await page
        .locator('[role=menu]')
        .waitFor({ state: 'hidden', timeout: 1_000 })
        .catch(() => null);
    }
    for (const link of links) {
      const url = new URL(link);
      url.hash = '';
      const next = shape(url.href);
      if (url.origin === origin && !SKIP.test(url.pathname) && !done.has(next) && !queue.some((q) => shape(q) === next))
        queue.push(url.href);
    }
    if (!at.includes('new=')) await modals(page, cdp, at, found, unsaid);
  }
  return found.filter((f) => !ALLOWED.some((a) => f.rule === a.rule && a.at.test(f.at)));
}

const byPassword = (email: string, home: RegExp, start: string) => async (page: Page) => {
  await page.goto('/login');
  await typePassword(page, email);
  await page.waitForURL(home);
  return start;
};
// Each role: how it signs in, the words its pages may not say, and where it goes afterwards, if it moved workspace.
const ROLES: [string, (page: Page) => Promise<string>, RegExp | null, string?][] = [
  ['an admin', byPassword('admin@seed.example.test', /home/, '/home'), null],
  ['a teacher', byPassword('faculty1@seed.example.test', /home/, '/home'), null],
  ['a head of department', byPassword('hod@seed.example.test', /home/, '/home'), null],
  [
    'a student',
    async (page) => {
      await signInWithId(page, idOf('student01@seed.example.test') ?? '');
      return `${SCHOOL}/home`;
    },
    null,
  ],
  ['the superadmin', byPassword('platform@seed.example.test', /platform|home/, '/platform'), null],
  // M23: the seed's Evening Coding Club, an institute, whose courses run in batches.
  [
    'the owner of an institute',
    async (page) => {
      await byPassword('faculty2@seed.example.test', /home/, '/home')(page);
      await page.goto('/switch?w=evening-coding-club&next=/home');
      await page.waitForURL(/\/home$/);
      return '/home';
    },
    null,
    '/switch?w=demo-university&next=/home',
  ],
  // M20b: the seed's Sunday Mock Tests, made for tests alone.
  [
    'a teacher where there are only tests',
    async (page) => {
      await byPassword('faculty1@seed.example.test', /home/, '/home')(page);
      await page.goto('/switch?w=sunday-mock-tests&next=/home');
      await page.waitForURL(/\/home$/);
      return '/home';
    },
    COURSE,
    '/switch?w=demo-university&next=/home',
  ],
  [
    'a student where there are only tests',
    async (page) => {
      await signInWithCode(page, 'student01@seed.example.test', MOCKS, 'Sunday Mock Tests');
      return `${MOCKS}/home`;
    },
    COURSE,
  ],
  // M21 §7: everything a workspace that sells shows, to its owner, to someone who bought there, to anyone signed out
  // at its address and in the marketplace, and to a buyer at the payment page.
  ['someone who sells', byPassword('seller@seed.example.test', /home/, '/home'), null],
  [
    'someone who bought',
    async (page) => {
      await signInWithCode(page, 'buyer1@seed.example.test', SHOP, 'Asha Physics Classes');
      return `${SHOP}/home`;
    },
    null,
  ],
  ['a visitor at an address that sells', async () => `${SHOP}/`, null],
  ['a visitor of the marketplace', async () => '/explore', null],
  [
    'a buyer about to pay',
    async (page) => {
      await signInWithCode(page, 'buyer2@seed.example.test', SHOP, 'Asha Physics Classes');
      // They have the course already, so it is bought for someone else.
      await page.goto(`${SHOP}/c/waves-and-optics/buy`);
      await page.getByLabel('Their e-mail, or their ID').fill('someone.else@buyers.example.test');
      await page.getByLabel('Phone number').fill('9876543210');
      await page.getByLabel('State').selectOption('OD');
      await page.getByRole('checkbox', { name: 'I am 18 or older' }).check();
      await page.getByRole('checkbox', { name: /I agree/ }).check();
      await page.getByRole('button', { name: /^Pay ₹/ }).click();
      await page.waitForURL(/\/pay\//);
      return page.url();
    },
    null,
  ],
];

for (const [role, enter, unsaid, leave] of ROLES) {
  test(`every screen ${role} reaches keeps the UX rules`, async ({ browser, baseURL }) => {
    test.setTimeout(900_000);
    const page = await (await browser.newContext({ hasTouch: true, baseURL })).newPage();
    const start = await enter(page);
    const found = await walk(page, await page.context().newCDPSession(page), new URL(start, baseURL).href, unsaid);
    if (leave) await page.goto(leave);
    expect(found.map((f) => `${f.rule} · ${f.at} · ${f.what}`)).toEqual([]);
  });
}

// 30 Dec 2026: what every form and window shares, seen wrong while the university's screens were drawn.
test('what the server says of a box stands until the box is changed, and a wide window keeps its margins', async ({
  page,
}) => {
  await signInWithPassword(page, 'admin@seed.example.test');
  await page.goto('/catalog');
  await page.getByRole('button', { name: 'New course' }).click();
  const course = page.getByRole('dialog', { name: 'New course' });
  const code = course.getByLabel('Code', { exact: true });
  const taken = course.getByText('This code is taken.');
  await course.getByLabel('Title').fill('Data Structures once more');
  await code.fill('DEMO2101');
  await course.getByRole('button', { name: 'Add course' }).click();
  await expect(taken).toBeVisible();
  await expect(code).toBeFocused();
  // Left as it is, it is still taken.
  await code.press('Tab');
  await expect(code).not.toBeFocused();
  await expect(taken).toBeVisible();
  await code.fill('DEMO2101X');
  await expect(taken).toBeHidden();

  // A tablet held upright: as wide as the widest a form's window of this size may be.
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/people/roles');
  await page.getByRole('button', { name: 'New role' }).click();
  const role = page.getByRole('dialog', { name: 'New role' });
  await expect
    .poll(async () => {
      const box = await role.boundingBox();
      return box && [box.x, 768 - box.x - box.width].map(Math.round);
    })
    .toEqual([16, 16]);
});
