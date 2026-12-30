import { expect, test } from '@playwright/test';
import { signInWithPassword, typePassword } from './sign-in';
import { said } from './said';

// M03b T7, acceptance 9. Fixture users come from `npm run db:seed:e2e`. The student is dropped and added back,
// so the class ends as it started.
const COURSE = 'DEMO1602 · Programming in C · 2026-ODD · A';

test('a teacher drops a student from their side panel and adds them back by roll number', async ({ page }) => {
  // faculty1 owns Sunday Mock Tests, so a new browser is asked for a code (M19 J15).
  await signInWithPassword(page, 'faculty1@seed.example.test');
  await page.goto('/courses');
  await page.getByLabel('Search courses', { exact: true }).fill(COURSE);
  await page.getByLabel('Search courses', { exact: true }).press('Enter');
  await page.getByRole('link', { name: COURSE }).click();
  await page.getByRole('tab', { name: 'People' }).click();
  await expect(page.getByRole('link', { name: 'Upload a list' })).toBeVisible();

  // The search finds one student by roll number.
  await page.getByLabel('Search students').fill('2501CSE020');
  await page.getByLabel('Search students').press('Enter');
  const row = page.getByRole('row').filter({ hasText: '2501CSE020' });
  await expect(row).toHaveCount(1);

  // Dropped at once, with the way back on the screen; the second time for good.
  await row.getByRole('link', { name: /Student 20/ }).click();
  const panel = page.getByRole('dialog', { name: 'Student 20' });
  const drop = panel.getByRole('button', { name: 'Drop from the class' });
  await drop.click();
  await expect(panel.getByText('Dropped', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(panel.getByText('Active', { exact: true })).toBeVisible();
  await drop.click();
  await expect(panel.getByRole('button', { name: 'Add again' })).toBeVisible();
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(panel).toBeHidden();
  await expect(row.getByText('Dropped', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Add students' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add students' });
  const box = dialog.getByLabel('E-mail address or roll number');
  await box.fill('nobody-9');
  await box.press('Enter');
  await expect(dialog.getByText('No student here has this ID.', { exact: false })).toBeVisible();
  await box.fill('2501cse020');
  await box.press('Enter');
  await expect(dialog.getByText('2 in the list · 1 will be added')).toBeVisible();
  await dialog.getByRole('button', { name: 'Add 1 student' }).click();
  await said(dialog, '1 student added.');
  await expect(dialog).toBeHidden();
  await expect(row.getByText('Active', { exact: true })).toBeVisible();
});

// M10 T8 (AC-M10-01, AC-M10-02). The e2e seed gives DEMO1014 A's Student 01–10 a high score and Student 11–20 a low
// one (10), from their quiz attempts and study days alone.
test('a teacher lists the students with low engagement and opens one to see the numbers behind the score', async ({
  page,
}) => {
  const ethics = 'DEMO1014 · Gender, Human Rights and Ethics · 2026-ODD · A';
  await page.goto('/login');
  await typePassword(page, 'faculty2@seed.example.test');
  await expect(page).toHaveURL(/\/home$/);
  await page.goto('/courses');
  await page.getByLabel('Search courses', { exact: true }).fill(ethics);
  await page.getByLabel('Search courses', { exact: true }).press('Enter');
  await page.getByRole('link', { name: ethics }).click();
  await page.getByRole('tab', { name: 'People' }).click();

  // A filter applies as soon as it is chosen.
  await page.getByLabel('Engagement', { exact: true }).selectOption('low');
  await expect(page).toHaveURL(/band=low/);
  const rows = page.getByRole('row').filter({ hasText: /student\d+@seed\.example\.test/ });
  await expect(rows).toHaveCount(10);
  await expect(rows.filter({ hasText: 'Student 01' })).toHaveCount(0);

  await rows
    .filter({ hasText: 'Student 11' })
    .getByRole('link', { name: /Student 11/ })
    .click();
  await page.getByRole('dialog', { name: 'Student 11' }).getByRole('link', { name: 'Full record' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Student 11', exact: true })).toBeVisible();
  // One quiz attempt on one day, against the busiest tenth's 25 attempts on 5 days: (15 × 4% + 10 × 20%) ÷ 25 = 10.
  await expect(page.getByText('the busiest tenth of the class did 25.')).toBeVisible();
  await expect(page.getByText('Studied on 1 days; the busiest tenth of the class on 5.')).toBeVisible();
  await expect(page.getByText(/÷ 25 = 10\./)).toBeVisible();
});

// The list behind a panel is read again as the panel closes; a row pressed meanwhile opens, the same one too.
test('a row opens its panel right after another one closed', async ({ page }) => {
  await signInWithPassword(page, 'faculty1@seed.example.test');
  await page.goto('/courses');
  await page.getByLabel('Search courses', { exact: true }).fill(COURSE);
  await page.getByLabel('Search courses', { exact: true }).press('Enter');
  await page.getByRole('link', { name: COURSE }).click();
  await page.getByRole('tab', { name: 'People' }).click();
  const panel = page.getByRole('dialog');
  const open = (roll: string) =>
    page
      .getByRole('row', { name: new RegExp(roll) })
      .getByRole('link')
      .first()
      .click();
  await open('2501CSE001');
  await expect(panel).toContainText('2501CSE001');
  await page.route(/\/people(\?|$)/, async (route) => {
    await new Promise((go) => setTimeout(go, 1_000));
    await route.continue();
  });
  for (const roll of ['2501CSE002', '2501CSE002']) {
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await open(roll);
    await expect(panel).toContainText(roll);
  }
});
