import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import { choose } from './choose';
import { SCHOOL, idOf, signInWithCode, signInWithId, signInWithPassword, typePassword } from './sign-in';

// The rules of docs/04-UX.md that a machine can measure, on every page each role reaches from Home by its links, menus
// and filters, at the size of a laptop with a mouse and of a phone with a finger, and in every modal a page's buttons
// and links open. The words, the controls and the empty states are a person's to check.

const LAPTOP = { width: 1366, height: 768 };
const PHONE = { width: 360, height: 800 };
const MAX_PAGES = 220;
const MAX_MODALS = 8;
// Allowed until the owner decides (PROGRESS.md): a student's record with the AI's explanation open is as long as the
// explanation that was asked for.
const ALLOWED: { rule: string; at: RegExp; what?: RegExp }[] = [
  { rule: 'UX-22', at: /\/people\/:id\?explain/ },
  // Marks typed on a phone: three boxes a student or more are a card a student, ten of them a page.
  { rule: 'UX-22', at: /^\/courses\/:id\/marks\?enter \(phone\)$/ },
  // What a workspace is for: choosing courses again has to name them.
  { rule: 'AC-M20b-01', at: /^\/settings(\?section=workspace)? → Change( |$)/ },
  // Questions under a lesson (M20 §7.8b): on a laptop a student writes in place, as in a chat box, and asks under the
  // lesson, which is what the page is for. On a phone they are folded.
  { rule: 'UX-01', at: /^\/courses\/:id\/content\/:id$/ },
  { rule: 'UX-21', at: /^\/courses\/:id\/content\/:id$/ },
  // Answering a test (a teacher's preview shows it as a student has it), signing in, signing up, setting a password and a
  // checkout are typing work (04-UX §1), and the report of a page is a form by nature (M21 §7.1): each of these is one,
  // or is the sign-in until someone signs in.
  { rule: 'UX-01', at: /^\/courses\/:id\/assessments\/:id\/preview( |$)/ },
  { rule: 'UX-01', at: /^\/(login|signup|forgot-password|learning|report|c\/[\w-]+\/buy)(\?|$| )/ },
  // M25: the editor of a workspace's landing page (UX-06): its boxes are what it is for.
  { rule: 'UX-01', at: /^\/site( |$)/ },
];
const SKIP = /^\/(api|switch|hop|logout)|\.(xlsx|csv|pdf|png)$|\/(room|print|sheet)$/;
const MOCKS = 'http://sunday-mock-tests.localhost:3100';
// M21: the seed's workspace that sells.
const SHOP = 'http://asha-physics-classes.localhost:3100';
// Words the pages of a walk may not say, and the acceptance line that says so. AC-M20b-01: in a workspace made for
// tests alone, no page or modal says "course". AC-M25-05: where a workspace has its own domain, none says our name.
type Unsaid = { rule: string; words: RegExp };
const COURSE: Unsaid = { rule: 'AC-M20b-01', words: /\bcourses?\b/i };
const OUR_NAME: Unsaid = { rule: 'AC-M25-05', words: /Aaksharkul/ };
// M25: the seed's Sahyadri Institute at its own domain, which the browser opens on this computer.
const OWN = `http://learn.sahyadri.example:${new URL(MOCKS).port}`;

type Finding = { at: string; rule: string; what: string };

// One address for every page of a kind: ids and page numbers do not make a new one, another part or modal of it does.
const PARTS = ['section', 'tab', 'step', 'view', 'new'];
const kindOf = (text: string) => text.replace(/[0-9a-f]{24}/g, ':id');
const shape = (href: string) => {
  const url = new URL(href);
  const keys = [...url.searchParams.keys()].filter((k) => k !== 'page' && k !== 'cpage').sort();
  const path = kindOf(url.pathname).replace(/\/(j|t|v|pay)\/[^/?]+/, '/$1/:token');
  const query = keys.map((k) => (PARTS.includes(k) ? `${k}=${kindOf(url.searchParams.get(k) ?? '')}` : k)).join('&');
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
    el instanceof HTMLInputElement ||
    el instanceof HTMLButtonElement ||
    el instanceof HTMLSelectElement ||
    el instanceof HTMLTextAreaElement
      ? el.labels?.[0]
      : undefined;
  // The words in an element, less what is typed or chosen there: a label around a dropdown holds all its options.
  const wordsIn = (el: Element | null | undefined) => {
    const copy = el?.cloneNode(true);
    if (!(copy instanceof Element)) return '';
    for (const part of copy.querySelectorAll('select,textarea,[contenteditable],[aria-hidden=true]')) part.remove();
    return (copy.textContent ?? '').trim().replace(/\s+/g, ' ');
  };
  // What a screen reader calls a box, a row or a group. A placeholder is no name.
  const called = (el: Element) =>
    (el.getAttribute('aria-labelledby') ?? '')
      .split(' ')
      .map((id) => wordsIn(document.getElementById(id)))
      .join(' ')
      .trim() ||
    el.getAttribute('aria-label')?.trim() ||
    wordsIn(el.matches('fieldset') ? el.querySelector(':scope > legend') : labelOf(el));
  const name = (el: Element) => (called(el) || wordsIn(el)).slice(0, 60);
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
    // Search and filter forms, and a marks grid opened with its button, are the boxes a page may show.
    const { searchParams } = new URL(location.href);
    const editing = ['edit', 'enter', 'type'].some((key) => searchParams.has(key));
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
    // Nothing in a page scrolls by itself but a list marked for it, or the table in a box that is.
    const marked = '[data-scroll-box],[data-scroll-box] [data-slot=table-container]';
    for (const el of document.querySelectorAll(`main :not(textarea,${marked})`)) {
      const down = el.scrollHeight - el.clientHeight;
      if (down > 2 && /auto|scroll/.test(getComputedStyle(el).overflowY) && seen(el))
        out.push(['UX-24', `a box in the page scrolls ${down}px: ${name(el)}`]);
    }
  }
  // A box has a name of its own and, with the row and the group it stands in, one that no other box here has.
  const heard = new Set<string>();
  for (const el of fields) {
    const own = called(el);
    const said = [own];
    for (let up = el.parentElement; up && up !== root; up = up.parentElement)
      if (up.matches('fieldset,[role=group],[role=radiogroup]')) said.unshift(called(up));
    const all = said.filter(Boolean).join(', ');
    const kind = el.getAttribute('name') ?? (el.matches('[contenteditable]') ? 'a text editor' : el.tagName);
    if (!own) out.push(['UX-17', `a box has no name: ${[all, kind].filter(Boolean).join(', ')}`]);
    else if (heard.has(all)) out.push(['UX-17', `two boxes are called "${all}"`]);
    heard.add(all);
  }
  // A box marked wrong is tied to its words, and no words stand there without their box.
  const tied = new Set<Element>();
  for (const el of root.querySelectorAll('[aria-invalid=true]')) {
    const words = (el.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .flatMap((id) => document.getElementById(id) ?? [])
      .filter((one) => one.matches('[role=alert]') && seen(one));
    for (const one of words) tied.add(one);
    if (seen(el) && words.length === 0) out.push(['UX-19', `"${name(el)}" is marked wrong and tied to no words`]);
  }
  for (const el of root.querySelectorAll('form [role=alert]:not([data-slot=alert])'))
    if (seen(el) && !tied.has(el)) out.push(['UX-19', `no box is tied to "${wordsIn(el)}"`]);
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

// What a walk carries along: where it looks, the words its pages may not say, what it found and the modals it opened.
type Walk = { page: Page; cdp: CDPSession; unsaid: Unsaid | null; found: Finding[]; opened: Set<string> };

// Runs in the page: where a list is longer than its box, the cursor goes to what follows it. One behind an open window
// is out of the keyboard's reach, as all that is there.
const standAfter = (list: Element) => {
  if (list.scrollHeight - list.clientHeight < 3 || list.closest('[aria-hidden=true]')) return false;
  const after = [
    ...document.querySelectorAll<HTMLElement>('a[href],button,input,select,textarea,summary,[tabindex]'),
  ].find(
    (el) =>
      list.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING &&
      !list.contains(el) &&
      el.tabIndex >= 0 &&
      !el.matches(':disabled') &&
      el.checkVisibility(),
  );
  after?.focus();
  return after !== undefined;
};
const endInView = (list: Element) => {
  const [box, stop] = [list, document.activeElement ?? list].map((el) => el.getBoundingClientRect());
  return (
    list.contains(document.activeElement) &&
    list.scrollTop > 0 &&
    stop.top >= box.top - 1 &&
    stop.bottom <= box.bottom + 1
  );
};
// A list longer than its box is seen to its end from the keyboard: one step back from what follows it is its last stop,
// or the list itself where nothing in it can be pressed, and End goes to its end.
async function byKeyboard({ page, found }: Walk, at: string) {
  for (const list of await page.locator('[data-scroll-box],[data-scroll-box] [data-slot=table-container]').all()) {
    if (!(await list.isVisible()) || !(await list.evaluate(standAfter))) continue;
    await page.keyboard.press('Shift+Tab');
    if (await list.evaluate((el) => el === document.activeElement)) await page.keyboard.press('End');
    await expect
      .poll(() => list.evaluate(endInView), { timeout: 600 })
      .toBe(true)
      .catch(() => found.push({ at, rule: 'UX-31', what: 'the Tab key does not bring the end of a list into view' }));
  }
}

async function check(here: Walk, at: string) {
  const { page, cdp, unsaid, found } = here;
  for (const [size, phone] of [
    [LAPTOP, false],
    [PHONE, true],
  ] as const) {
    await pointer(cdp, phone);
    await page.setViewportSize(size);
    // What a modal folds away is measured open on the phone, where a modal may be longer than the screen.
    const folded = page.locator('[role=dialog] details:not([open])');
    if (phone) await folded.evaluateAll((els) => els.forEach((el) => el.setAttribute('open', 'ux')));
    await page.waitForTimeout(80);
    const results = await page.evaluate(look, phone);
    await page.locator('details[open=ux]').evaluateAll((els) => els.forEach((el) => el.removeAttribute('open')));
    for (const [rule, what] of results) found.push({ at: `${at}${phone ? ' (phone)' : ''}`, rule, what });
    if (!phone) await byKeyboard(here, at);
  }
  await page.setViewportSize(LAPTOP);
  if (!unsaid) return;
  const text = await page.evaluate(() => document.body.innerText);
  const said = unsaid.words.exec(text);
  if (said)
    found.push({
      at,
      rule: unsaid.rule,
      what: `"${text.slice(Math.max(0, said.index - 50), said.index + 30).replace(/\s+/g, ' ')}"`,
    });
}

const OPEN = '[role=dialog][data-state=open],[role=alertdialog][data-state=open]';
const hrefs = (links: Locator): Promise<string[]> =>
  links.evaluateAll((as) => as.flatMap((a) => (a instanceof HTMLAnchorElement ? [a.href] : []))).catch(() => []);

// Runs in the page: sends a modal's form while something in it is missing, so the form keeps it and says what.
const sendUnfinished = (dialog: Element) => {
  for (const form of dialog.querySelectorAll('form')) {
    const missing = [...form.querySelectorAll(':is(input,select,textarea):invalid')];
    const main = [...form.querySelectorAll<HTMLElement>('[data-slot=form-footer] button')].at(-1);
    if (!main || missing.every((el) => el.closest('[hidden]'))) continue;
    main.click();
    return true;
  }
  return false;
};

// Writes in a list's rows, each of which brings the next, until the list is longer than its box. True if it wrote.
async function lengthen(list: Locator): Promise<boolean> {
  const longer = () => list.evaluate((el) => el.scrollHeight - el.clientHeight > 2);
  let written = 0;
  while (written < 12 && !(await longer())) {
    const box = list.getByRole('group').nth(written).locator('input').first();
    if (!(await box.isVisible())) break;
    written += 1;
    await box.pressSequentially(String(written));
  }
  return written > 0;
}

// A modal's form sent while something in it is missing says so at the box.
async function unfinished({ page, found }: Walk, dialog: Locator, at: string) {
  if (!(await dialog.evaluate(sendUnfinished))) return;
  await dialog
    .locator('[aria-invalid=true]:visible,form [role=alert]:visible')
    .first()
    .waitFor({ timeout: 1_000 })
    .catch(() => found.push({ at, rule: 'UX-19', what: 'sent with something missing, it says nothing' }));
  for (const [rule, what] of await page.evaluate(look, false)) if (rule === 'UX-19') found.push({ at, rule, what });
}

// An open modal: as it opens, with what it says of something missing, and with a list longer than its box. Then Esc
// closes it, after a question if something was changed, and the cursor is back on what opens it.
async function modal(here: Walk, dialog: Locator, back: Locator, at: string) {
  const { page, cdp, found } = here;
  const openers = await back.elementHandles();
  await check(here, at);
  // Its first choice may change what the rest of it asks for, so another is looked at too. The one there was is put back.
  const radios = dialog.locator('[role=radiogroup]:visible').first().getByRole('radio');
  const states = await radios.evaluateAll((els) =>
    els.map((el) => !el.matches(':disabled') && el.getAttribute('aria-checked')),
  );
  const [was, other] = [states.indexOf('true'), states.indexOf('false')];
  if (other >= 0) {
    await radios.nth(other).click();
    await settle(page);
    await check(here, `${at} (another choice)`);
    if (was >= 0) {
      await unfinished(here, dialog, `${at} (another choice)`);
      await radios.nth(was).click();
      await settle(page);
    }
  }
  await unfinished(here, dialog, at);
  await pointer(cdp, false);
  const list = dialog.locator('[data-ux=rows][data-scroll-box]');
  const typed = (await list.count()) > 0 && (await lengthen(list.first()));
  if (typed) await check(here, `${at} (a long list)`);
  await page.keyboard.press('Escape');
  if (typed || (other >= 0 && was < 0))
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Discard' })
      .click({ timeout: 2_000 })
      .catch(() => found.push({ at, rule: 'UX-08', what: 'Esc does not ask before what was changed is lost' }));
  const closed = await dialog.waitFor({ state: 'hidden', timeout: 1_500 }).then(
    () => true,
    () => false,
  );
  if (!closed) {
    found.push({ at, rule: 'UX-08', what: 'Esc does not close it' });
    await page.goto(page.url());
    await settle(page);
    return;
  }
  // Where a menu opens it, no button is there to go back to: the cursor is then on the page's title.
  const isBack = (els: Node[]) =>
    document.activeElement !== document.body && (els.length === 0 || els.some((el) => el === document.activeElement));
  await expect
    .poll(() => page.evaluate(isBack, openers).catch(() => false), { timeout: 600 })
    .toBe(true)
    .catch(() => found.push({ at, rule: 'UX-08', what: 'the cursor is not back on its button' }));
}

// Each kind of modal the buttons of a page or a side panel open, once; `from` is the page without its filters, which has
// them too. Gives back where the links in them lead.
async function modals(here: Walk, triggers: Locator, at: string, from: string): Promise<string[]> {
  const { page, found, opened } = here;
  const open = page.locator(OPEN);
  const links: string[] = [];
  const count = await triggers.count();
  for (let i = 0, left = MAX_MODALS; i < count; i += 1) {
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
    // The rows of a list have the same modal each.
    const row = await trigger.evaluate((el) => el.closest('tr,li') !== null);
    const kind = `${from} ${row ? label.replace(/Edit.*/, 'Edit') : label}`;
    if (opened.has(kind) || (await trigger.isDisabled({ timeout: 1_000 }).catch(() => true))) continue;
    if (left === 0) {
      found.push({ at, rule: 'not walked', what: `more than ${MAX_MODALS} modals, "${label}" the first of the rest` });
      break;
    }
    opened.add(kind);
    left -= 1;
    const before = await open.count();
    await trigger.click({ timeout: 2_000 }).catch(() => null);
    const dialog = open.nth(before);
    const shown = await dialog.waitFor({ timeout: 2_000 }).then(
      () => true,
      () => false,
    );
    if (!shown) {
      found.push({ at: `${at} → ${label}`, rule: 'no answer', what: 'its button opens no modal' });
      continue;
    }
    await settle(page);
    links.push(...(await hrefs(dialog.locator('a[href]'))));
    await modal(here, dialog, trigger, `${at} → ${label}`);
  }
  return links;
}

// Runs in the page: where its filters lead, each with the first other choice it offers.
const filtered = (forms: Element[]): [string, string][] =>
  forms.flatMap((form) => {
    if (!(form instanceof HTMLFormElement)) return [];
    return [...form.querySelectorAll('select')].flatMap((select): [string, string][] => {
      const other = [...select.options].find((o) => o.value !== '' && o.value !== select.value && !o.disabled);
      if (!other) return [];
      const url = new URL(form.action);
      for (const [key, value] of new FormData(form)) if (value !== '') url.searchParams.set(key, String(value));
      url.searchParams.set(select.name, other.value);
      return [[select.name, url.href]];
    });
  });

async function walk(page: Page, cdp: CDPSession, start: string, unsaid: Unsaid | null, only?: RegExp) {
  const found: Finding[] = [];
  const here: Walk = { page, cdp, unsaid, found, opened: new Set() };
  const origin = new URL(start).origin;
  const queue = [start];
  const done = new Set<string>();
  // The filters followed, each of a page once, and the pages they led to, by the page without them.
  const filters = new Set<string>();
  const sifted = new Map<string, string>();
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
    if (!response) found.push({ at, rule: 'no answer', what: href });
    if (!response || new URL(page.url()).origin !== origin) continue;
    await settle(page);
    if (await page.getByRole('heading', { name: 'Page not found' }).isVisible()) {
      found.push({ at, rule: 'not found', what: href });
      continue;
    }
    const from = sifted.get(at) ?? at;
    const links = await hrefs(page.locator('a[href]'));
    // A filter is a form that asks for an address, so it is followed too.
    for (const [filter, target] of await page.locator('form[data-ux=filters]').evaluateAll(filtered)) {
      const one = `${kindOf(new URL(target).pathname)} ${filter}`;
      if (filters.has(one)) continue;
      filters.add(one);
      sifted.set(shape(target), from);
      links.push(target);
    }
    const opens = new URL(href).searchParams.get('new');
    const open = page.locator(OPEN);
    const over = await open.count();
    if (opens && over === 0) found.push({ at, rule: 'UX-14', what: 'its address opens no modal' });
    else if (opens)
      await modal(
        here,
        open.nth(over - 1),
        page.locator(`[aria-haspopup=dialog][aria-expanded=true],a[href*="new=${opens}"]`),
        at,
      );
    else {
      await check(here, at);
      // The menus and the bell around a page are the same everywhere: they are opened on the first. With a side panel
      // open, the page behind it has an address of its own.
      const first = done.size === 1;
      const place = over > 0 ? open.nth(over - 1) : page.locator(first ? 'body' : 'main');
      const menus = place.locator('[aria-haspopup=menu]:visible');
      for (let i = 0; i < Math.min(await menus.count(), first ? 6 : 4); i += 1) {
        await menus
          .nth(i)
          .click({ timeout: 1_500 })
          .catch(() => null);
        links.push(...(await hrefs(page.locator('[role=menu] a[href]'))));
        await page.keyboard.press('Escape');
        await page
          .locator('[role=menu]')
          .waitFor({ state: 'hidden', timeout: 1_000 })
          .catch(() => null);
      }
      const bell = first ? '' : ':not([aria-label^=Notifications])';
      links.push(...(await modals(here, place.locator(`[aria-haspopup=dialog]:visible${bell}`), at, from)));
    }
    for (const link of links) {
      const url = new URL(link);
      url.hash = '';
      const next = shape(url.href);
      // A list with a filter set opens the panels and modals it has without one.
      const again = from !== at && !sifted.has(next) && url.pathname === new URL(href).pathname;
      if (
        url.origin === origin &&
        !SKIP.test(url.pathname) &&
        (only?.test(url.pathname) ?? true) &&
        !again &&
        !done.has(next) &&
        !queue.some((q) => shape(q) === next)
      )
        queue.push(url.href);
    }
  }
  if (queue.length > 0) found.push({ at: shape(start), rule: 'not walked', what: `${queue.length} more addresses` });
  return found.filter(
    (f) => !ALLOWED.some((a) => f.rule === a.rule && a.at.test(f.at) && (a.what?.test(f.what) ?? true)),
  );
}

const byPassword = (email: string, home: RegExp, start: string) => async (page: Page) => {
  await page.goto('/login');
  await typePassword(page, email);
  await page.waitForURL(home);
  return start;
};
// M24: a University workspace of its own, which the superadmin has just made for someone with an account here. `marks`:
// one that keeps its marks here too.
async function newUniversity(page: Page, marks = false): Promise<string> {
  const name = `New University ${Date.now()}`;
  await byPassword('platform@seed.example.test', /platform/, '')(page);
  await page.goto('/platform/workspaces?new=workspace');
  const made = page.getByRole('dialog', { name: 'New workspace' });
  await made.getByLabel('Name', { exact: true }).fill(name);
  await made.getByRole('radio', { name: 'University' }).check();
  await made.getByLabel('Owner’s e-mail').fill('faculty2@seed.example.test');
  await made.getByRole('button', { name: 'Create workspace' }).click();
  await expect(made).toBeHidden();
  if (marks) {
    await page.getByRole('row').filter({ hasText: name }).getByRole('link').first().click();
    const has = page.getByRole('dialog', { name });
    await has.getByRole('link', { name: 'Change', exact: true }).click();
    await has.getByRole('checkbox', { name: /^Internal marks/ }).check();
    await has.getByRole('button', { name: 'Save' }).click();
    await expect(has.getByRole('listitem').filter({ hasText: 'Internal marks' })).toBeVisible();
  }
  await page.context().clearCookies();
  await byPassword('faculty2@seed.example.test', /home/, '')(page);
  await page.goto(`/switch?w=${name.toLowerCase().replaceAll(' ', '-')}&next=/home`);
  await page.waitForURL(/\/home$/);
  return '/home';
}

// In a window of rows: a list copied from anywhere, pasted into the first box and sent.
async function addRows(page: Page, list: string) {
  const dialog = page.getByRole('dialog');
  await dialog
    .locator('[data-ux=rows] input')
    .first()
    .evaluate((box, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, list);
  await dialog.locator('[data-slot=form-footer] button').last().click();
  await expect(dialog).toBeHidden();
}

// A day in India, as a date box takes it, and the year those in their first semester began: it turns in June.
const day = (ahead = 0) => new Date(Date.now() + 5.5 * 3_600_000 + ahead * 86_400_000).toISOString().slice(0, 10);
const [year, month] = day().split('-').map(Number);
const began = month >= 6 ? year : year - 1;

// The same university with all but its marking policy and its classes: its set-up list has two steps left, above lists
// that have begun.
async function universityHalfSetUp(page: Page): Promise<string> {
  const courses = ['Algebra', 'Calculus', 'Geometry', 'Statistics', 'Mechanics', 'Logic', 'Number Theory', 'Topology'];
  await newUniversity(page, true);
  for (const [what, list] of [
    ['departments', 'Mathematics\tMAT'],
    ['programmes', 'B.Sc. Mathematics\tBSCMAT'],
    ['terms', `Odd semester ${began}\t${began}-06-01\t${day(30)}`],
    ['courses', courses.map((title, i) => `MAT110${i}\t${title}\t3`).join('\n')],
  ]) {
    await page.goto(`/structure?new=${what}`);
    await addRows(page, list);
  }
  await page.goto('/structure?new=batches');
  await page.getByLabel(`Sections of BSCMAT ${began}`).fill('2');
  await page.getByLabel(`Sections of BSCMAT ${began - 1}`).fill('1');
  await page.getByRole('button', { name: 'Add batches' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.goto('/people?new=people');
  await page.getByRole('radio', { name: `BSCMAT ${began}` }).check();
  await expect(page.getByRole('radio', { name: 'A · nobody yet' })).toBeChecked();
  await addRows(page, '26MAT001\tRavi Kumar');
  return '/structure';
}

// And with its classes, but for a course that came later, and for a batch its marking policy does not count for: none has
// a teacher, and the student no PIN.
async function universityWithClasses(page: Page): Promise<string> {
  await universityHalfSetUp(page);
  await page.goto('/settings/marking-policy?new=policy');
  const policy = page.getByRole('dialog', { name: 'New marking policy' });
  await choose(policy, 'For batches that began in', `${began} or later`);
  for (let left = 4; left > 0; left -= 1) await policy.getByRole('button', { name: 'Next' }).click();
  await policy.getByRole('button', { name: 'Save marking policy' }).click();
  await expect(policy).toBeHidden();
  await page.goto('/classes?new=make');
  await page.getByRole('button', { name: 'Make 16 classes' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Classes made' })).toContainText('16 of 16', {
    timeout: 40_000,
  });
  await page.goto('/structure/programmes');
  await page.getByRole('link', { name: 'B.Sc. Mathematics' }).click();
  await page.waitForURL(/\/programmes\/\w+$/);
  const programme = page.url();
  await page.goto(`${programme}?tab=courses&semester=1&new=courses`);
  await addRows(page, 'MAT1109\tGraph Theory\t3');
  await page.goto(`${programme}?tab=courses&semester=3&new=courses`);
  await addRows(page, 'MAT2101\tReal Analysis\t3');
  await page.goto('/classes?new=make');
  await expect(page.getByRole('dialog').getByText(/^No marking policy counts for BSCMAT/)).toBeVisible();
  return '/classes';
}

// Each role: how it signs in, the words its pages may not say, where it goes afterwards, if it moved workspace, and the
// part it walks, where the rest is as another role has it.
const ROLES: [string, (page: Page) => Promise<string>, Unsaid | null, string?, RegExp?][] = [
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
  // The set-up list alone, the empty lists and their windows.
  ['the owner of a new university', newUniversity, null, '/switch?w=demo-university&next=/home'],
  [
    'the owner of a university half set up',
    universityHalfSetUp,
    null,
    '/switch?w=demo-university&next=/home',
    /^\/(structure|settings\/marking-policy)/,
  ],
  [
    'the owner of a university with classes to make',
    universityWithClasses,
    null,
    '/switch?w=demo-university&next=/home',
    /^\/(classes|people)/,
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
  // M25: the seed's Nalanda Tutorials, whose own domain waits for its record: its Settings alone, with the section
  // and what it opens. The rest of an institute's screens are walked above.
  [
    'the owner of a school that waits for its own domain',
    async (page) => {
      await byPassword('domains@seed.example.test', /home/, '/home')(page);
      await page.goto('/switch?w=nalanda-tutorials&next=/home');
      await page.waitForURL(/\/home$/);
      return '/settings';
    },
    null,
    undefined,
    /^\/settings/,
  ],
  // M25 (AC-M25-20): the owner of the seed's Sahyadri Institute at the editor of its landing page, opened from the
  // section of Settings it lives in.
  [
    'the owner of a school at the editor of its site',
    async (page) => {
      await byPassword('domains@seed.example.test', /home/, '/home')(page);
      await page.goto('/switch?w=sahyadri-institute&next=/home');
      await page.waitForURL(/\/home$/);
      return '/settings?section=site';
    },
    null,
    undefined,
    /^\/(settings\?section=site|site)/,
  ],
  // M25 (AC-M25-05): a student of the seed's Sahyadri Institute, signed in at its own domain.
  [
    'a student of a school with its own domain',
    async (page) => {
      await signInWithCode(page, 'learner@seed.example.test', OWN, 'Sahyadri Institute');
      return `${OWN}/home`;
    },
    OUR_NAME,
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

for (const [role, enter, unsaid, leave, only] of ROLES) {
  test(`every screen ${role} reaches keeps the UX rules`, async ({ browser, baseURL }) => {
    test.setTimeout(1_200_000);
    const page = await (await browser.newContext({ hasTouch: true, baseURL })).newPage();
    const start = await enter(page);
    const cdp = await page.context().newCDPSession(page);
    const found = await walk(page, cdp, new URL(start, baseURL).href, unsaid, only);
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
