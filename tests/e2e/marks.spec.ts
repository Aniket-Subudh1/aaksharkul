import { expect, test, type Browser, type Page } from '@playwright/test';
import { signedInPage } from './sign-in';

// M06 T5. Fixture users come from `npm run db:seed:e2e` and share E2E_PASSWORD; Playwright starts the worker
// that works the internal marks out.
const COURSE = 'DEMO1602 · Programming in C · 2026-ODD · A';
const run = String(Date.now()).slice(-6);

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await signedInPage(browser, email);
  return page;
}

async function openCourse(page: Page): Promise<string> {
  await page.goto('/courses');
  await page.getByLabel('Search courses', { exact: true }).fill(COURSE);
  await page.getByLabel('Search courses', { exact: true }).press('Enter');
  await page.getByRole('link', { name: COURSE }).click();
  await expect(page.getByRole('heading', { name: 'Programming in C', exact: true })).toBeVisible();
  return new URL(page.url()).pathname;
}

test('a test counts toward Mid-term I, a teacher types the practical marks, and the marks follow', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const faculty = await signedIn(browser, 'faculty1@seed.example.test');
  const course = await openCourse(faculty);

  // Q-41: the New assessment dialog asks what it counts toward, and the builder's Settings card says it.
  await faculty.goto(`${course}/assessments?new=quiz`);
  const dialog = faculty.getByRole('dialog', { name: 'New assessment' });
  await dialog.getByLabel('Title', { exact: true }).fill(`Mid-term test ${run}`);
  await dialog.getByText('Mid-term I', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Create and add questions' }).click();
  await expect(faculty).toHaveURL(/\/edit$/);
  await faculty.getByRole('tab', { name: 'Settings' }).click();
  const settings = faculty.locator('section').filter({ has: faculty.getByRole('heading', { name: 'Settings' }) });
  await expect(settings.getByText('Counts toward')).toBeVisible();
  await expect(settings.getByText('Mid-term I', { exact: true })).toBeVisible();

  // The Marks tab lists it under Mid-term I, as a draft for now, and names the policy that says what counts.
  await faculty.getByRole('tab', { name: 'Marks' }).click();
  // With more than six parts it is folded, and each kind's total stands in the table for its parts.
  const counts = faculty.locator('details').filter({ hasText: 'What counts' });
  await expect(faculty.getByRole('columnheader')).toHaveCount(6);
  await counts.locator('summary').click();
  await expect(counts.getByRole('listitem').filter({ hasText: 'Mid-term I · Theory' })).toContainText(
    `Mid-term test ${run} (draft)`,
  );
  await expect(counts).toContainText('Marked by Marking rules');
  // A test whose marks are known and count nowhere is said, as the seed has one.
  await expect(counts).toContainText(/\d+ tests? with results counts? toward none of these/);

  // S13: what a teacher types, for ten students at a time, saved together.
  await faculty.getByRole('link', { name: 'Enter marks' }).click();
  await expect(faculty.getByRole('heading', { name: 'Practical marks' })).toBeVisible();
  // The search for another student does not lose what is typed for this one without asking.
  const concept = faculty.getByLabel(/^Student 01, Concept, out of/);
  await concept.fill('3');
  const search = faculty.getByRole('searchbox', { name: 'Search students' });
  await search.fill('Student 12');
  await search.press('Enter');
  const ask = faculty.getByRole('alertdialog', { name: 'Discard your changes?' });
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await expect(search).toBeFocused();
  await expect(concept).toHaveValue('3');
  await search.press('Enter');
  await ask.getByRole('button', { name: 'Discard' }).click();
  await expect(faculty.getByLabel(/^Student 12, Concept, out of/)).toBeVisible();
  await expect(concept).toBeHidden();
  await search.fill('');
  await search.press('Enter');
  await expect(concept).toHaveValue('');
  const marks = {
    Concept: '4',
    'Planning and execution': '8',
    'Result and interpretation': '7.5',
    Record: '9',
    Conduct: '4',
    Viva: '8',
  };
  for (const [criterion, value] of Object.entries(marks)) {
    await faculty.getByLabel(new RegExp(`^Student 01, ${criterion}, out of`)).fill(value);
  }
  // More than a part is out of is refused beside its box, and what was typed stays.
  const viva = faculty.getByLabel(/^Student 01, Viva, out of/);
  await viva.fill('11');
  await faculty.getByRole('button', { name: 'Save marks' }).click();
  await expect(viva).toBeFocused();
  await expect(viva).toHaveAttribute('aria-invalid', 'true');
  await viva.fill(marks.Viva);
  await faculty.getByRole('button', { name: 'Save marks' }).click();
  await expect(faculty.getByText('Saved. The internal marks follow within a minute.')).toBeVisible();

  // The worker works the marks out again (AC-M06-02).
  await faculty.goto(`${course}/marks`);
  const row = faculty.getByRole('row').filter({ hasText: '2501CSE001' });
  // The page streams in after a reload, so each try waits for the cell.
  await expect(async () => {
    await faculty.reload();
    await expect(row.getByText('40.5', { exact: true })).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });

  // A row opens the student's marks beside the list, each part with what stands behind it.
  await row.getByRole('link', { name: 'Student 01' }).click();
  const panel = faculty.getByRole('dialog', { name: 'Student 01' });
  await expect(panel.getByRole('heading', { name: /^Practical/ })).toContainText('40.5 of 50');
  await expect(panel.getByText('Viva · typed by the teacher')).toBeVisible();
  await faculty.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  // A student sees only their own breakdown.
  const student = await signedIn(browser, 'student01@seed.example.test');
  await openCourse(student);
  await student.getByRole('tab', { name: 'Marks' }).click();
  await expect(student.getByRole('heading', { name: 'Practical · 40.5 of 50' })).toBeVisible();
  await expect(student.getByText('2501CSE002')).toHaveCount(0);

  // The head of department reads the CE report for the department's courses.
  const hod = await signedIn(browser, 'hod@seed.example.test');
  await hod.getByRole('link', { name: 'Reports', exact: true }).click();
  await expect(hod.getByRole('heading', { name: 'Continuous evaluation' })).toBeVisible();
  await expect(hod.getByRole('row').filter({ hasText: COURSE })).toBeVisible();
});
