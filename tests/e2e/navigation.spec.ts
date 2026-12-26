import { instant } from '@next/playwright';
import { expect, test, type Page } from '@playwright/test';
import { idOf, signInWithId, typePassword } from './sign-in';

// M18. Two things are held here. A pre-loadable page is in the browser before the click: inside
// `instant()` nothing that must come from the server after the click can show, so what is asserted there was loaded
// ahead of it, when the pointer rested on the link. And a click between pages shows no skeleton: it keeps the current
// screen until the next is ready.// The class every seeded student is in.
const ETHICS = 'DEMO1014 · Gender, Human Rights and Ethics · 2026-ODD · A';

// M19 T7b: a student signs in at the school's address.
async function signIn(page: Page, email: string) {
  const loginId = idOf(email);
  if (loginId) return signInWithId(page, loginId);
  await page.goto('/login');
  await typePassword(page, email);
  await expect(page).toHaveURL(/\/(home|learning)$/);
}

// The menu's link (Home has others to the same pages). Resting on it starts its pre-load; the network going quiet is
// that request done.
const menuLink = (page: Page, name: string) =>
  page.getByRole('listitem').filter({ hasText: name }).getByRole('link', { name, exact: true });
async function restOn(page: Page, name: string) {
  const link = menuLink(page, name);
  await page.waitForLoadState('networkidle');
  await link.hover();
  await page.waitForLoadState('networkidle');
  return link;
}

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
  await menuLink(page, 'My courses').click();
  await expect(page.getByRole('heading', { name: 'My courses' })).toBeVisible();
  await page.getByRole('link', { name: ETHICS, exact: true }).click();
  await expect(page).toHaveURL(/\/courses\/[a-f0-9]{24}$/);
  await page.getByRole('tablist').getByText('Lessons', { exact: true }).click();
  await expect(page).toHaveURL(/\/content$/);
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(page).toHaveURL(/\/home$/);
  expect(await page.evaluate(() => document.documentElement.dataset.sawSkeleton)).toBeUndefined();
});

// M18b (SPD-02 to SPD-04; AC-M18b-01 to -03): a New pop-up is on its page from the start. Its button and its closing
// ask the server nothing; after a save it is gone as soon as the action has answered, with what it did at the foot of
// the screen, and one page is loaded.
test('New test opens and closes without the server, and a save does not wait', async ({ page }) => {
  await signIn(page, 'faculty1@seed.example.test');
  await page.goto('/tests');
  await page.waitForLoadState('networkidle');
  const asked: string[] = [];
  // What the server is asked for a click; not a link's own loading ahead, which nobody waits for.
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    const ahead = 'next-router-segment-prefetch' in request.headers();
    if (!pathname.startsWith('/_next/static/') && !ahead) asked.push(`${request.method()} ${pathname}`);
  });
  const dialog = page.getByRole('dialog', { name: 'New test' });

  await page.getByRole('link', { name: 'New test' }).click();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/[?&]new=/);
  // The next whole hour, by this browser's clock.
  const opens = await dialog.getByLabel('Opens').inputValue();
  expect(new Date(`${opens}+05:30`).getTime()).toBe(Math.ceil(Date.now() / 3_600_000) * 3_600_000);
  // Back closes it and Forward opens it again, still without the server.
  await page.goBack();
  await expect(dialog).toBeHidden();
  await page.goForward();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/tests$/);
  expect(asked).toEqual([]);

  await page.getByRole('link', { name: 'New test' }).click();
  await dialog.getByLabel('Title').fill(`Speed ${Date.now()}`);
  const pressed = Date.now();
  await dialog.getByRole('button', { name: 'Create and add questions' }).click();
  await expect(dialog).toBeHidden();
  // At the foot of the screen, where it stays while the next page comes.
  const foot = page.getByRole('region', { name: /^Notifications/ });
  await expect(foot.getByText('Test created.', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/tests\/[a-f\d]{24}\/edit$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // The pause of 1.6 s that every save had is gone.
  expect(Date.now() - pressed).toBeLessThan(1_500);
  // The action, then the builder's page: no request for the list in between.
  await page.waitForLoadState('networkidle');
  expect(asked.filter((line) => line === 'POST /tests')).toHaveLength(1);
  expect(asked.filter((line) => line === 'GET /tests')).toEqual([]);
});
