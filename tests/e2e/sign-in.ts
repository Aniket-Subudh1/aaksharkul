import { createHash } from 'node:crypto';
import { expect, type Browser, type Page } from '@playwright/test';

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

export async function signInWithPassword(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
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
