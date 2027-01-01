import { expect, test } from '@playwright/test';
import { signInWithPassword } from './sign-in';

// M04b phase E3 (TP-10). The e2e server has no AI key, so faculty1 (from `npm run db:seed:e2e`) finds "Create with AI"
// on DEMO1602's question bank saying it is not set up, and asking anyway is refused with that message.
const COURSE = 'DEMO1602 · Programming in C · 2026-ODD · A';

test('without an AI key, drafting with AI says it is not set up', async ({ page }) => {
  // faculty1 owns Sunday Mock Tests, so a new browser is asked for a code (M19 J15).
  await signInWithPassword(page, 'faculty1@seed.example.test');
  await page.goto(`/courses?q=${encodeURIComponent(COURSE)}`);
  await page.getByRole('link', { name: COURSE }).click();
  await page.getByRole('tab', { name: 'Question bank' }).click();
  await page.getByRole('link', { name: 'Create with AI' }).click();

  const dialog = page.getByRole('dialog', { name: 'Create questions with AI' });
  await expect(dialog.getByText('AI suggestions are not set up.')).toBeVisible();
  await dialog.getByLabel('Topic').fill('Pointers and dynamic memory in C');
  await dialog.getByLabel('Class or exam').fill('B.Tech first year');
  await expect(dialog.getByRole('combobox', { name: 'Language' })).toHaveValue('English');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog.getByText('No student data leaves Aaksharkul.')).toBeVisible();
  await dialog.getByRole('checkbox', { name: /CO1/ }).check();
  await dialog.getByRole('button', { name: 'Create questions' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('AI suggestions are not set up.');
});
