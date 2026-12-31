import { expect, test, type Page } from '@playwright/test';
import { typePassword } from './sign-in';
import { said } from './said';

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
  await said(coordinator, 'Coordinator saved.');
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
  await said(outcome, 'Outcome added.');
  await expect(page.getByText(statement)).toBeVisible();

  // AC-M01b-05, M24 (J4): the map is read until Edit map; a box takes 1, 2 or 3 and nothing else, the arrow keys go from
  // box to box, and all of it is saved in one go.
  await page.goto(`${courseUrl}?tab=outcomes&new=mapping`);
  const map = page.getByRole('dialog', { name: 'Edit map' });
  const box = (outcome: string) => map.getByRole('textbox', { name: new RegExp(`^${code} to ${outcome} `) });
  await box('PO1').click();
  await page.keyboard.press('3');
  await expect(box('PO1')).toHaveValue('3');
  await page.keyboard.press('7');
  await expect(box('PO1')).toHaveValue('3');
  await expect(map.getByText('1 change not saved yet')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(box('PO2')).toBeFocused();
  await page.keyboard.press('2');
  await expect(map.getByText('2 changes not saved yet')).toBeVisible();
  await page.keyboard.press('Backspace');
  await expect(box('PO2')).toHaveValue('');
  await expect(map.getByText('1 change not saved yet')).toBeVisible();
  await map.getByRole('button', { name: 'Save map' }).click();
  await said(map, 'Map saved.');
  await expect(map).toBeHidden();

  // AC-M01b-04: another faculty member reads the course and cannot edit it.
  await signIn(page, 'faculty2@seed.example.test');
  await page.goto(`${courseUrl}?tab=outcomes`);
  await expect(page.getByText(statement)).toBeVisible();
  // From 640 px wide the map's card is open; only a phone folds it.
  await expect(page.getByLabel(`${code} to PO1: 3`)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit map' })).toHaveCount(0);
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
