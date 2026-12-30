import { expect, test, type Page } from '@playwright/test';
import { typePassword } from './sign-in';

// Home redesign and M10 T7 (DSH-01, AC-M10-02). The e2e seed puts Student 11–20 of DEMO1014 A, taught by faculty2,
// in the low engagement band; the head of department teaches nothing there.
const ETHICS = 'DEMO1014 · Gender, Human Rights and Ethics · 2026-ODD · A';
// Where a row is shorter than that, the course stands on one line and the batch with its section on the next, whole.
const COURSE = 'DEMO1014 · Gender, Human Rights and Ethics';
const GROUP = / 2025–29 A/;

async function signIn(page: Page, email: string) {
  await page.goto('/login');
  await typePassword(page, email);
  await expect(page).toHaveURL(/\/(home|learning)$/);
}

test('a teacher’s quick actions ask which course, and the low band is one click from Home', async ({ page }) => {
  await signIn(page, 'faculty2@seed.example.test');
  const actions = page.getByRole('navigation', { name: 'Quick actions' });
  await expect(actions.getByRole('link', { name: 'New meeting' })).toBeVisible();

  // faculty2 teaches two active courses, so the job asks which.
  await actions.getByRole('button', { name: 'New assessment' }).click();
  await expect(page.getByText('Which course?')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: COURSE })).toHaveText(GROUP);
  await page.getByRole('menuitem', { name: COURSE }).click();
  await expect(page).toHaveURL(/\/assessments\?new=quiz$/);
  await expect(page.getByRole('dialog', { name: 'New assessment' })).toBeVisible();

  await page.goto('/home');
  const course = page.getByRole('region', { name: 'Your courses' }).getByRole('link', { name: COURSE });
  await expect(course).toContainText(GROUP);
  await expect(course).toContainText('10 low engagement');
  const waiting = page.getByRole('region', { name: 'Waiting for you' }).getByRole('link', { name: COURSE });
  await expect(waiting.getByText(GROUP).first()).toBeVisible();
  await course.click();
  await expect(page).toHaveURL(/\/people\?band=low&status=active$/);
  await expect(page.getByRole('row').filter({ hasText: /student\d+@seed\.example\.test/ })).toHaveCount(10);
});

test('a head of department is told they are caught up and sees the department’s low engagement', async ({ page }) => {
  await signIn(page, 'hod@seed.example.test');
  await expect(page.getByText("You're all caught up")).toBeVisible();
  await expect(page.getByText('Nothing in your department needs you right now.')).toBeVisible();
  const low = page.getByRole('region', { name: 'Most students with low engagement' });
  await expect(low.getByRole('link', { name: ETHICS })).toContainText('10 low engagement');

  const actions = page.getByRole('navigation', { name: 'Quick actions' });
  await expect(actions.getByRole('link', { name: 'Continuous evaluation' })).toBeVisible();
  await actions.getByRole('link', { name: 'Engagement report' }).click();
  await expect(page).toHaveURL(/\/reports\/engagement$/);
});
