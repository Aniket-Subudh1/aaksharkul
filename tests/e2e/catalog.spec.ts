import { expect, test, type Page } from '@playwright/test';
import { typePassword } from './sign-in';

// M01b T13. Fixture users and the course DEMO2101, which has no coordinator yet, come from `npm run db:seed:e2e`.

async function signIn(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await typePassword(page, email);
  await expect(page).toHaveURL(/\/(home|learning)$/);
}

test('admin gives a course its coordinator, who completes it; other faculty only read it', async ({ page }) => {
  await signIn(page, 'admin@seed.example.test');
  await page.goto('/catalog?q=DEMO2101');
  await page.getByRole('link', { name: /DEMO2101/ }).click();
  await expect(page.getByRole('heading', { name: 'DEMO2101 · Data Structures with C' })).toBeVisible();
  const courseUrl = page.url();
  await expect(page.getByRole('link', { name: 'BTECH-CSE · B.Tech Computer Science and Engineering' })).toBeVisible();

  await page.getByRole('button', { name: 'Coordinator' }).click();
  const coordinator = page.getByRole('dialog', { name: 'Course coordinator' });
  await coordinator.getByRole('combobox').fill('Pradeep');
  await coordinator.getByRole('button', { name: /Pradeep Sahoo/ }).click();
  await coordinator.getByRole('button', { name: 'Save coordinator' }).click();
  await expect(coordinator.getByText('Coordinator saved.')).toBeVisible();
  await expect(page.getByText(/Coordinator: Pradeep Sahoo/)).toBeVisible();

  // CRS-07: the coordinator works through the readiness checklist.
  await signIn(page, 'faculty1@seed.example.test');
  await page.goto('/catalog?mine=1&q=DEMO2101');
  await page.getByRole('link', { name: /DEMO2101/ }).click();
  await expect(page.getByRole('heading', { name: 'Course readiness' })).toBeVisible();

  // M03b: one outcome at a time, in a dialog the URL opens; the server gives its code. The statement is new on every
  // run and the outcome is deleted at the end, so repeated runs do not fill the course.
  const statement = `Design linked structures in C (run ${Date.now()}).`;
  await page.goto(`${courseUrl}?tab=outcomes&new=co`);
  const outcome = page.getByRole('dialog', { name: /^Add CO\d+$/ });
  const code = ((await outcome.getByRole('heading').first().textContent()) ?? '').replace('Add ', '');
  await outcome.getByLabel('Outcome').fill(statement);
  await outcome.getByRole('checkbox', { name: 'create' }).check();
  await outcome.getByRole('button', { name: 'Add outcome' }).click();
  await expect(outcome.getByText('Outcome added.')).toBeVisible();
  await expect(page.getByText(statement)).toBeVisible();

  // AC-M01b-05: the grid is read until Edit mapping; a key press sets a level and the grid saves in one go.
  await page.goto(`${courseUrl}?tab=outcomes&new=mapping`);
  const mapping = page.getByRole('dialog', { name: 'CO–PO–PSO mapping' });
  await mapping.getByRole('button', { name: `${code} to PO1: no link` }).press('3');
  await expect(mapping.getByRole('button', { name: `${code} to PO1: level 3` })).toBeVisible();
  await expect(mapping.getByText('1 change not saved yet')).toBeVisible();
  await mapping.getByRole('button', { name: 'Save mapping' }).click();
  await expect(mapping.getByText('Mapping saved.')).toBeVisible();
  await expect(mapping).toBeHidden();

  // AC-M01b-04: another faculty member reads the course and cannot edit it.
  await signIn(page, 'faculty2@seed.example.test');
  await page.goto(`${courseUrl}?tab=outcomes`);
  await expect(page.getByText(statement)).toBeVisible();
  // From 640 px wide the mapping's card is open; only a phone folds it.
  await expect(page.getByLabel(`${code} to PO1: 3`)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit mapping' })).toHaveCount(0);
  await expect(page.getByText('Kept by Pradeep Sahoo, the course coordinator.').first()).toBeVisible();
  // The readiness checklist is on the Overview tab.
  await page.goto(courseUrl);
  await expect(page.getByText('Waiting for the course coordinator').first()).toBeVisible();

  // The coordinator deletes it from its row menu; its code is never given again.
  await signIn(page, 'faculty1@seed.example.test');
  await page.goto(`${courseUrl}?tab=outcomes`);
  await page.getByRole('button', { name: `Actions for ${code}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText(statement)).toHaveCount(0);
  await page.getByRole('link', { name: 'Add outcome' }).click();
  await expect(page.getByRole('dialog', { name: `Add CO${Number(code.slice(2)) + 1}` })).toBeVisible();
});
