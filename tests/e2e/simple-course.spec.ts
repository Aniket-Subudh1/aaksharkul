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

// The browser answers for object storage: none runs beside these tests.
async function withoutStorage(page: Page) {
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
}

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
  await withoutStorage(page);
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
  await expect(page.getByText('1 of 1 published')).toBeVisible();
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
  const panel = page.getByRole('dialog', { name: 'Announcements' });
  await expect(panel).toContainText('Bring your questions at 6 pm.');

  // Deleted at once, with the way back on the screen, over the open panel too (AC-M20-20).
  await panel.getByRole('button', { name: 'Actions for Doubt session on Saturday' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(panel).toContainText('No announcements yet.');
  await expect(page.getByText('Announcement deleted.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(panel).toContainText('Bring your questions at 6 pm.');
  await expect(page.getByText('Announcement deleted.', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(new RegExp(`${course}$`));

  // A teacher's Home keeps their course with no engagement module.
  await page.goto('/home');
  await expect(page.getByRole('link', { name: /Spoken English in 30 days/ })).toBeVisible();
});

// J5 (SMP-07), and the files that become lessons (approved 18 Dec 2026).
test('files given with a new course become its lessons; a quiz goes between them, and Undo takes an unpublish back', async ({
  page,
}) => {
  await withoutStorage(page);
  await signUp(page);
  await page.goto('/courses?new=course');
  const box = page.getByRole('dialog', { name: 'New course' });
  await box.getByLabel('Course title').fill('Spoken English in 30 days');
  const pdf = { mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') };
  await box.locator('input[type=file]').setInputFiles([
    { name: 'Common_mistakes.pdf', ...pdf },
    { name: 'Word list.pdf', ...pdf },
    { name: 'plan.docx', mimeType: 'application/msword', buffer: Buffer.from('x') },
  ]);
  await expect(box.getByRole('alert')).toHaveText('Only MP4 or WebM videos and PDFs can be lessons.');
  await box.getByRole('button', { name: 'Create course' }).click();
  await expect(page).toHaveURL(/\/courses\/[0-9a-f]{24}$/);
  await expect(page.getByText('2 lessons added')).toBeVisible();
  await expect(page.getByText('Ready to publish')).toBeVisible();

  // In the order they were given, named after their files; then one more, dropped on the page.
  await page.getByRole('tab', { name: /Lessons/ }).click();
  const rows = page.locator('li li').filter({ has: page.getByRole('button', { name: /^Actions for / }) });
  await expect(rows).toHaveText([/Common mistakes/, /Word list/]);
  const dropped = await page.evaluateHandle(() => {
    const files = new DataTransfer();
    files.items.add(new File(['%PDF-1.4'], 'Homework.pdf', { type: 'application/pdf' }));
    return files;
  });
  await page.dispatchEvent('body', 'dragover', { dataTransfer: dropped });
  await expect(page.getByText('Drop to add to “Module 1”')).toBeVisible();
  await page.dispatchEvent('body', 'drop', { dataTransfer: dropped });
  await expect(rows).toHaveText([/Common mistakes/, /Word list/, /Homework/]);

  // A quiz is made between them and opens for its questions; without one it cannot be published.
  await page.getByRole('link', { name: 'Add a quiz' }).click();
  const quiz = page.getByRole('dialog', { name: 'Add a quiz' });
  await quiz.getByLabel('Title').fill('Check your words');
  await quiz.getByRole('button', { name: 'Create quiz' }).click();
  await expect(page).toHaveURL(/\/assessments\/[0-9a-f]{24}\/edit$/);
  await expect(page.getByRole('heading', { name: 'Check your words' })).toBeVisible();
  await page.goBack();
  await expect(rows).toHaveText([/Common mistakes/, /Word list/, /Homework/, /Check your words/]);
  await page.getByRole('button', { name: 'Publish: Check your words' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'OK' }).click();
  await page.getByRole('link', { name: /Check your words/ }).click();
  await page.getByRole('link', { name: 'Number', exact: true }).click();
  const question = page.getByRole('dialog', { name: /· Number$/ });
  await question.locator('.ProseMirror').first().click();
  await page.keyboard.type('How many words are on the list?');
  await question.getByLabel('Marks', { exact: true }).fill('1');
  await question.getByLabel('Correct answer').fill('12');
  await question.getByRole('button', { name: 'Save question' }).click();
  await expect(question).toBeHidden();
  await page.getByRole('tab', { name: /Lessons/ }).click();
  await page.getByRole('button', { name: 'Publish: Check your words' }).click();
  await expect(rows.filter({ hasText: 'Check your words' }).getByText('Published', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Actions for Check your words' }).click();
  await expect(page.getByRole('menuitem', { name: /^Unpublish A published quiz stays published/ })).toBeDisabled();
  await page.keyboard.press('Escape');

  // Unpublishing a lesson asks nothing and can be taken back.
  const words = rows.filter({ hasText: 'Word list' });
  await page.getByRole('button', { name: 'Publish: Word list' }).click();
  await expect(words.getByText('Published', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Actions for Word list' }).click();
  await page.getByRole('menuitem', { name: 'Unpublish', exact: true }).click();
  await expect(words.getByText('Draft', { exact: true })).toBeVisible();
  await expect(page.getByText('“Word list” unpublished.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(words.getByText('Published', { exact: true })).toBeVisible();

  // Every module can be closed, and one is open at a time.
  await page.getByRole('link', { name: /Module 1/ }).click();
  await expect(rows).toHaveCount(0);
});
