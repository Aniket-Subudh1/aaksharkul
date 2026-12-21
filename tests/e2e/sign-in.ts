import { createHash } from 'node:crypto';
import { expect, type Browser, type Page } from '@playwright/test';
import { z } from 'zod';

// M19 T7b: students study at their school's address and sign in there, here with the ID and PIN of the teacher's sheet
// (no e-mail needed); whoever teaches or runs the school works on the main site with a password.

export const SCHOOL = 'http://demo-university.localhost:3100';
const password = process.env.E2E_PASSWORD ?? '';

// The PIN `npm run db:seed:e2e` gives every fixture student; scripts/seed.ts derives the same.
export const E2E_PIN = String(
  createHash('sha256').update(`pin:${password}`).digest().readUInt32BE(0) % 1_000_000,
).padStart(6, '0');

// A fixture student's ID is their roll number: student07 is 2501CSE007.
export const idOf = (email: string) => {
  const n = /^student(\d{2})@seed\.example\.test$/.exec(email)?.[1];
  return n ? `2501CSE0${n}` : null;
};

export async function signInWithId(page: Page, loginId: string, { shared = false } = {}) {
  await page.goto(`${SCHOOL}/login?id`);
  await page.getByLabel('ID', { exact: true }).fill(loginId);
  await page.getByLabel('PIN', { exact: true }).fill(E2E_PIN);
  if (shared) await page.getByRole('checkbox', { name: /shared computer/ }).check();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(`${SCHOOL}/home`);
}

const MAILPIT = 'http://localhost:8025';
const Messages = z.object({
  messages: z.array(
    z.object({ Subject: z.string(), Created: z.string(), To: z.array(z.object({ Address: z.string() })) }),
  ),
});

// M19 T9 (J15): the code an Owner, an Admin or the superadmin is e-mailed on a browser not seen before, which every
// test's browser is. Mailpit lists the newest first.
export async function newBrowserCode(to: string, since: number): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(
      async () => {
        const { messages } = Messages.parse(await (await fetch(`${MAILPIT}/api/v1/messages`)).json());
        code = messages
          .find((m) => Date.parse(m.Created) >= since && m.To.some((t) => t.Address === to))
          ?.Subject.match(/^(\d{6}) is your Aaksharkul sign-in code$/)?.[1];
        return code;
      },
      { timeout: 15_000 },
    )
    .toBeTruthy();
  return code ?? '';
}

// The code a student is e-mailed at a school's address; `since` passes over the codes of an earlier sign-in there.
export async function addressCode(to: string, school: string, since = 0): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(
      async () => {
        const { messages } = Messages.parse(await (await fetch(`${MAILPIT}/api/v1/messages`)).json());
        code = messages
          .find((m) => Date.parse(m.Created) >= since && m.To.some((t) => t.Address === to))
          ?.Subject.match(new RegExp(`^(\\d{6}) is your code for ${school}$`))?.[1];
        return code;
      },
      { timeout: 15_000 },
    )
    .toBeTruthy();
  return code ?? '';
}

// How a student without an ID signs in at a school's address (`at`): with a code e-mailed to them.
export async function signInWithCode(page: Page, email: string, at: string, school: string) {
  const since = Date.now() - 1_000;
  await page.goto(`${at}/login`);
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await page.getByLabel('Code', { exact: true }).fill(await addressCode(email, school, since));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(`${at}/home`);
}

// The code someone signing up is e-mailed.
export async function signUpCode(to: string): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(
      async () => {
        const { messages } = Messages.parse(await (await fetch(`${MAILPIT}/api/v1/messages`)).json());
        code = messages
          .find((m) => m.To.some((t) => t.Address === to))
          ?.Subject.match(/^(\d{6}) is your Aaksharkul code$/)?.[1];
        return code;
      },
      { timeout: 15_000 },
    )
    .toBeTruthy();
  return code ?? '';
}

// The cookie that remembers the browser an account typed its code on. Later tests start from such a browser, as a
// person's own computer is, which also keeps the suite within five codes an account a quarter-hour.
const KNOWN = 'lms_known';
const remembered = new Map<string, string>();

// The main site's sign-in form, on the page already open, with the code when the account is asked for one.
export async function typePassword(page: Page, email: string, typed = password) {
  const since = Date.now() - 1_000;
  const known = remembered.get(email);
  if (known) await page.context().addCookies([{ name: KNOWN, value: known, url: new URL(page.url()).origin }]);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(typed);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((url) => url.pathname !== '/login');
  if (new URL(page.url()).pathname === '/login/code') {
    await page.getByLabel('Code', { exact: true }).fill(await newBrowserCode(email, since));
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((url) => url.pathname !== '/login/code');
    const cookie = (await page.context().cookies()).find((c) => c.name === KNOWN);
    if (cookie) remembered.set(email, cookie.value);
  }
}

export async function signInWithPassword(page: Page, email: string) {
  await page.goto('/login');
  await typePassword(page, email);
  await expect(page).toHaveURL(/\/(home|learning)$/);
}

// A browser of its own, signed in as a fixture person: a student at the school's address (where `goto('/…')` then
// stays), anyone else on the main site.
export async function signedInPage(browser: Browser, email: string): Promise<Page> {
  const loginId = idOf(email);
  const page = await (await browser.newContext(loginId ? { baseURL: SCHOOL } : {})).newPage();
  if (loginId) await signInWithId(page, loginId);
  else await signInWithPassword(page, email);
  return page;
}
