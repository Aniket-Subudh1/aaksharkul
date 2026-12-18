import { expect, test, type Page } from '@playwright/test';
import { signUpCode } from './sign-in';

// M20 (J1, J4; SMP-02, SMP-03, SMP-06): a teacher on their own goes from signing up to a published course with an
// announcement. They are new, so no fixture account becomes an Owner (who is asked for a code at each new browser).

const PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

// Next keeps the previous page mounted but hidden; getByLabel would match its fields too.
const field = (page: Page, label: string) => page.getByLabel(label).filter({ visible: true });

async function signUp(page: Page) {
  const email = `asha.${Date.now()}@example.local`;
  await page.goto('/signup');
  await field(page, 'Your name').fill('Asha Rao');
  await field(page, 'E-mail').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('asha-password-1');
  await page.getByRole('button', { name: 'Create account' }).click();
  await field(page, 'Code').fill(await signUpCode(email));
  await page.getByRole('button', { name: 'Confirm' }).click();
  await field(page, 'Workspace name').fill("Asha's Spoken English");
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/home$/);
}

test('a teacher on their own: from signing up to a published course and its first announcement', async ({ page }) => {
  // No object storage runs beside these tests, so the browser answers for it.
  await page.route('**/api/files/**', (route) => route.fulfill({ contentType: 'image/png', body: PHOTO }));
  await page.route(/X-Amz-Signature/, (route) =>
    route.fulfill({
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
        'access-control-allow-methods': 'PUT',
      },
    }),
  );
  await signUp(page);

  // An Individual's menu: none of the academic items, live classes or reports; People is Students.
  const menu = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(menu).toContainText('Dashboard');
  await expect(page.getByRole('link', { name: 'Students', exact: true })).toBeVisible();
  for (const name of ['Meetings', 'Course catalogue', 'Departments', 'Offerings', 'Reports', 'Exams']) {
    await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
  }

  await expect(page.getByRole('heading', { name: 'Create your first course' })).toBeVisible();
  await page.getByRole('button', { name: 'New course' }).click();
  await page.getByLabel('Course title').fill('Spoken English in 30 days');
  await page.getByRole('button', { name: 'Create course' }).click();
  await expect(page).toHaveURL(/\/courses\/[0-9a-f]{24}$/);
  const course = new URL(page.url()).pathname;
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Spoken English in 30 days');

  // Nothing academic in its tabs either, and Publish waits for a lesson.
  await expect(page.getByRole('tab')).toHaveText([/Overview/, /Lessons/, /Assessments/, /Question bank/, /Students/]);
  await expect(page.getByText('1 of 2 · add a lesson')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish course' })).toBeDisabled();

  // The cover is changed on the banner, and the banner is on the Overview only.
  await page
    .locator('[data-banner] input[type=file]')
    .setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: PHOTO });
  await expect(page.getByRole('button', { name: 'Change cover' })).toBeVisible();

  await page.goto(`${course}/content?new=lesson-link`);
  await expect(page.locator('[data-banner]')).toHaveCount(0);
  const lesson = page.getByRole('dialog', { name: 'Add a link' });
  await lesson.getByLabel('Title').fill('Greetings');
  await lesson.locator('input[name=url]').fill('https://example.com/greetings');
  await lesson.getByRole('button', { name: 'Add lesson' }).click();

  // The draft lesson is enough, and Publish is here too.
  await expect(page.getByText('Ready to publish')).toBeVisible();
  await page.getByRole('button', { name: 'Publish course' }).click();
  const confirm = page.getByRole('dialog', { name: 'Publish “Spoken English in 30 days”?' });
  await expect(confirm).toContainText('1 lesson goes live with it.');
  await confirm.getByRole('button', { name: 'Publish course' }).click();
  await expect(page.getByText('1 lesson · 1 published')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish course' })).toHaveCount(0);

  await page.goto(course);
  await expect(page.getByRole('heading', { name: 'Learned this week' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible();
  await page.getByRole('button', { name: 'Post announcement' }).click();
  const post = page.getByRole('dialog', { name: 'Post an announcement' });
  await post.getByLabel('Title').fill('Doubt session on Saturday');
  await post.locator('[contenteditable=true]').fill('Bring your questions at 6 pm.');
  await post.getByRole('button', { name: 'Post announcement' }).click();
  await page.getByRole('link', { name: /Doubt session on Saturday/ }).click();
  await expect(page.getByRole('dialog', { name: 'Announcements' })).toContainText('Bring your questions at 6 pm.');
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(new RegExp(`${course}$`));

  // A teacher's Home keeps their course with no engagement module.
  await page.goto('/home');
  await expect(page.getByRole('link', { name: /Spoken English in 30 days/ })).toBeVisible();
});
