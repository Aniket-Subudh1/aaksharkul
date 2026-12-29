import { expect, test, type Page } from '@playwright/test';
import { typePassword } from './sign-in';

// M19 T9 (J8; AC-M19-09, AC-M19-10). The seed's superadmin belongs to no workspace, so signing in opens the console.
// Whatever a test changes it puts back, as the other specs use the same workspaces.

async function signIn(page: Page) {
  await page.goto('/login');
  await typePassword(page, 'platform@seed.example.test');
  await expect(page).toHaveURL(/\/platform$/);
}

async function open(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Platform' }).getByRole('link', { name: 'Workspaces' }).click();
  await expect(page).toHaveURL(/\/platform\/workspaces$/);
  await page.getByRole('link', { name: new RegExp(name) }).click();
  const window = page.getByRole('dialog', { name });
  await expect(window.getByText('Learning each day')).toBeVisible();
  return window;
}

test('the superadmin changes what a workspace has and suspends it, from its window, and puts both back', async ({
  page,
}) => {
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1, name: /, Sam$/ })).toBeVisible();
  const window = await open(page, 'Evening Coding Club');
  // M22b (VID-14): what its videos take, and those of all on the Health page.
  await expect(window.getByText(/^(No videos yet|Videos: .+ a month)$/)).toBeVisible();
  const coding = window.getByRole('listitem').filter({ hasText: 'Coding' });
  await expect(coding).toHaveCount(0);

  for (const on of [true, false]) {
    await window.getByRole('link', { name: 'Change', exact: true }).click();
    await window.getByRole('checkbox', { name: /^Coding/ }).setChecked(on);
    await window.getByRole('button', { name: 'Save' }).click();
    await expect(coding).toHaveCount(on ? 1 : 0);
  }

  await window.getByRole('link', { name: 'Suspend', exact: true }).click();
  await expect(window.getByRole('heading', { name: 'Suspend Evening Coding Club?' })).toBeVisible();
  await window.getByLabel('Reason').fill('Checking the console');
  await window.getByRole('button', { name: 'Suspend workspace' }).click();
  await expect(window.getByText('Why: Checking the console')).toBeVisible();
  await window.getByRole('link', { name: 'Restore', exact: true }).click();
  await window.getByRole('button', { name: 'Restore workspace' }).click();
  await expect(window.getByRole('link', { name: 'Suspend', exact: true })).toBeVisible();

  // Closing the window leaves the list as it was.
  await page.keyboard.press('Escape');
  await expect(window).toHaveCount(0);
  await expect(page).toHaveURL(/\/platform\/workspaces$/);
  await page.getByRole('navigation', { name: 'Platform' }).getByRole('link', { name: 'Health' }).click();
  await expect(page.getByRole('heading', { name: 'Videos' })).toBeVisible();
});

test('the superadmin enters a workspace with a reason, sees a bar on every page, and leaves', async ({ page }) => {
  await signIn(page);
  const window = await open(page, 'Demo University');
  await window.getByRole('link', { name: 'Enter workspace' }).click();
  await window.getByLabel('Reason').fill('A teacher asked us to look at a course');
  await window.getByRole('button', { name: 'Enter Demo University' }).click();
  await expect(page).toHaveURL(/\/home$/);
  const bar = page.getByRole('status').filter({ hasText: 'You are inside Demo University' });
  await expect(bar).toBeVisible();

  // The activity log names the platform's support, not the person.
  await page.goto('/admin/audit');
  await expect(bar).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: 'workspace.enter' }).first();
  await expect(row).toContainText('Platform support');
  await expect(row).not.toContainText('Sam Superadmin');

  await bar.getByRole('button', { name: 'Leave' }).click();
  await expect(page).toHaveURL(/\/platform$/);
});
