import { instant } from '@next/playwright';
import { expect, test, type Page } from '@playwright/test';
import { idOf, signInWithId } from './sign-in';

// M18. Two things are held here. A pre-loadable page is in the browser before the click: inside
// `instant()` nothing that must come from the server after the click can show, so what is asserted there was loaded
// ahead of it, when the pointer rested on the link. And a click between pages shows no skeleton: it keeps the current
// screen until the next is ready.
const password = process.env.E2E_PASSWORD ?? '';
// The class every seeded student is in.
const ETHICS = 'DEMO1014 · Gender, Human Rights and Ethics · 2026-ODD · A';

// M19 T7b: a student signs in at the school's address.
async function signIn(page: Page, email: string) {
  const loginId = idOf(email);
  if (loginId) return signInWithId(page, loginId);
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/(home|learning)$/);
}

// Resting on a link starts its pre-load; the network going quiet is that request done.
async function restOn(page: Page, name: string) {
  const link = page.getByRole('link', { name, exact: true });
  await page.waitForLoadState('networkidle');
  await link.hover();
  await page.waitForLoadState('networkidle');
  return link;
}

test('My courses is ready at the click once the pointer has rested on its link', async ({ page }) => {
  await signIn(page, 'student01@seed.example.test');
  const link = await restOn(page, 'My courses');
  await instant(page, async () => {
    await link.click();
    await page.waitForURL((url) => url.pathname === '/courses');
    await expect(page.getByRole('heading', { name: 'My courses' })).toBeVisible();
    await expect(page.getByRole('link', { name: ETHICS, exact: true })).toBeVisible();
  });
});

test('an admin list is ready at the click once the pointer has rested on its link', async ({ page }) => {
  await signIn(page, 'admin@seed.example.test');
  const link = await restOn(page, 'Departments');
  await instant(page, async () => {
    await link.click();
    await page.waitForURL((url) => url.pathname === '/admin/departments');
    await expect(page.getByRole('heading', { level: 1, name: 'Departments' })).toBeVisible();
    await expect(page.getByText('Computer Science and Engineering').first()).toBeVisible();
  });
});

test('a click between pages shows no skeleton', async ({ page }) => {
  await signIn(page, 'student01@seed.example.test');
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.querySelector('[data-slot="skeleton"]')) document.documentElement.dataset.sawSkeleton = 'yes';
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole('link', { name: 'My courses', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'My courses' })).toBeVisible();
  await page.getByRole('link', { name: ETHICS, exact: true }).click();
  await expect(page).toHaveURL(/\/courses\/[a-f0-9]{24}$/);
  await page.getByRole('tablist').getByText('Lessons', { exact: true }).click();
  await expect(page).toHaveURL(/\/content$/);
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(page).toHaveURL(/\/home$/);
  expect(await page.evaluate(() => document.documentElement.dataset.sawSkeleton)).toBeUndefined();
});
