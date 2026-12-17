import { expect, test, type Page } from '@playwright/test';
import { SCHOOL } from './sign-in';

// M19 T7 (J6, J7). The seed puts faculty1 and student01 in two workspaces: Demo University, used last, and Evening
// Coding Club, where faculty1 teaches and student01 takes CLUB101.
const password = process.env.E2E_PASSWORD ?? '';

async function signIn(page: Page, email: string) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
const switcher = (page: Page, name: string) => page.getByRole('button', { name: `${name} Workspace` });

test('a teacher switches workspace; a tab left in the other one says so and its forms are refused', async ({
  page,
  context,
}) => {
  await page.goto('/login');
  await signIn(page, 'faculty1@seed.example.test');
  await expect(page).toHaveURL(/\/home$/);
  await page.goto('/meetings?new=meeting');
  const dialog = page.getByRole('dialog', { name: 'New meeting' });
  await dialog.getByLabel('Title').fill('Left open');
  await dialog.getByLabel('Date').fill('2027-01-15');

  const second = await context.newPage();
  await second.goto('/home');
  await switcher(second, 'Demo University').click();
  await second.getByRole('menuitem', { name: /Evening Coding Club/ }).click();
  await expect(second).toHaveURL(/\/home$/);
  await expect(switcher(second, 'Evening Coding Club')).toBeVisible();

  // The first tab still shows the university.
  await dialog.getByRole('button', { name: 'Schedule and send invitations' }).click();
  await expect(dialog.getByRole('alert')).toContainText('This page belongs to another workspace.');
  await page.keyboard.press('Escape');
  const banner = page.getByRole('status').filter({ hasText: 'You switched to Evening Coding Club in another tab.' });
  await expect(banner).toBeVisible();

  // Switching back there tells the second tab in turn, which follows.
  await banner.getByRole('link', { name: 'Switch back' }).click();
  await expect(page).toHaveURL(/\/meetings/);
  await expect(switcher(page, 'Demo University')).toBeVisible();
  await expect(banner).toHaveCount(0);
  await second.getByRole('link', { name: 'Go to Demo University' }).click();
  await expect(switcher(second, 'Demo University')).toBeVisible();
});

test('a link to a workspace opens in it after sign-in, and tells a stranger they are not a member', async ({
  page,
}) => {
  await page.goto('/courses?w=evening-coding-club');
  await expect(page).toHaveURL(/\/login\?next=/);
  await signIn(page, 'faculty1@seed.example.test');
  await expect(page).toHaveURL(/\/courses$/);
  await expect(switcher(page, 'Evening Coding Club')).toBeVisible();
  await expect(page.getByRole('link', { name: /Python for Beginners/ })).toBeVisible();

  // T7b: someone who only studies, at one school, is taken from the main site straight to its address (J12).
  await page.context().clearCookies();
  await page.goto('/login');
  await signIn(page, 'student02@seed.example.test');
  await expect(page).toHaveURL(`${SCHOOL}/home`);
  await page.goto('/courses?w=evening-coding-club');
  await expect(page.getByRole('heading', { name: 'You are not a member of Evening Coding Club' })).toBeVisible();
  await page.getByRole('link', { name: 'Open your workspace' }).click();
  await expect(page.locator('[data-sidebar=sidebar]').getByText('Demo University')).toBeVisible();
});

// T7b (J7, J12): a student of two schools chooses one on the main site, and is signed in at its address.
test('a learner of two schools chooses one, and arrives at its address signed in', async ({ page }) => {
  await page.goto('/login');
  await signIn(page, 'student01@seed.example.test');
  await expect(page).toHaveURL(/\/learning$/);
  await expect(page.getByRole('heading', { name: 'Choose your school' })).toBeVisible();
  await expect(page.getByText('Python for Beginners')).toBeVisible();
  // Only a learner in both: nothing to switch, and no workspace to make.
  await expect(switcher(page, 'Demo University')).toHaveCount(0);
  await expect(page.getByText('Create a workspace')).toHaveCount(0);

  await page.getByRole('link', { name: /Open Evening Coding Club/ }).click();
  await expect(page).toHaveURL('http://evening-coding-club.localhost:3100/home');
  await expect(page.locator('[data-sidebar=sidebar]').getByText('Evening Coding Club')).toBeVisible();
  await page.getByRole('link', { name: 'My courses', exact: true }).click();
  await expect(page.getByRole('link', { name: /Python for Beginners/ })).toBeVisible();
});

test('a teacher makes another workspace from the menu and is in it at once', async ({ page }) => {
  await page.goto('/login');
  await signIn(page, 'faculty1@seed.example.test');
  await expect(page).toHaveURL(/\/home$/);
  // Whichever workspace they used last.
  await page.getByRole('button', { name: / Workspace$/ }).click();
  await page.getByRole('menuitem', { name: 'Create a workspace' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create a workspace' });
  const name = `Physics ${Date.now()}`;
  await dialog.getByLabel('Workspace name').fill(name);
  // The name is on the school's board as it is typed.
  await expect(dialog.getByText(name)).toBeVisible();
  await dialog.getByRole('button', { name: 'Create workspace' }).click();
  await expect(switcher(page, name)).toBeVisible();
  await expect(page).toHaveURL(/\/home$/);
});
