import { expect, test } from '@playwright/test';
import { addressCode, E2E_PIN, SCHOOL, signInWithPassword } from './sign-in';

// M19 T7b (J9, J10, J11, J12, J14): each workspace's own address, on `*.localhost:3100`. Demo University adds its
// students; Evening Coding Club lets anyone join by signing in. Mailpit holds the codes.
const CLUB = 'http://evening-coding-club.localhost:3100';

test('a new student signs in at a school with a code, gives a name once, and is a stranger at the next', async ({
  page,
}) => {
  const email = `new.student.${Date.now()}@example.local`;
  await page.goto(`${CLUB}/`);
  // Nothing is on sale here, so the address's own page is its sign-in (M21 §7.1).
  await expect(page).toHaveURL(`${CLUB}/login`);
  await expect(page.getByRole('heading', { name: 'Sign in to Evening Coding Club' })).toBeVisible();
  await expect(page.getByRole('main').getByText('Powered by Aaksharkul')).toBeVisible();
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByRole('heading', { name: 'Check your e-mail' })).toBeVisible();
  await expect(page).toHaveURL(/\/login\?otp=[a-f\d]{24}/);

  await page.getByLabel('Code', { exact: true }).fill(await addressCode(email, 'Evening Coding Club'));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'You are new here' })).toBeVisible();
  await page.getByLabel('Your name', { exact: true }).fill('Riya Sahu');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(`${CLUB}/home`);
  await expect(page.locator('[data-sidebar=sidebar]').getByText('Evening Coding Club')).toBeVisible();
  await expect(page.getByText('You have no courses here yet.')).toBeVisible();
  await expect(page.getByText('Create a workspace')).toHaveCount(0);

  // Another school's address knows nothing of this session; Demo University adds its students itself.
  await page.goto(`${SCHOOL}/home`);
  await expect(page).toHaveURL(`${SCHOOL}/login?next=%2Fhome`);
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await page.getByLabel('Code', { exact: true }).fill(await addressCode(email, 'Demo University'));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(
    page.getByText(`You have not been added to Demo University yet. Ask them to add ${email}.`),
  ).toBeVisible();
});

test('a student without an e-mail signs in with an ID and a PIN on a shared computer', async ({ page }) => {
  await page.goto(`${SCHOOL}/login`);
  await page.getByRole('link', { name: 'I have an ID and a PIN' }).click();
  await expect(page).toHaveURL(`${SCHOOL}/login?id`);
  await page.getByLabel('ID', { exact: true }).fill('2501cse021');
  await page.getByLabel('PIN', { exact: true }).fill(E2E_PIN === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('That ID and PIN do not match. Check the slip you were given.')).toBeVisible();
  await page.getByLabel('PIN', { exact: true }).fill(E2E_PIN);
  await page.getByRole('checkbox', { name: /shared computer/ }).check();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(`${SCHOOL}/home`);
  await page.getByRole('button', { name: /Ritika Behera/ }).click();
  await expect(page.getByText('ID 2501CSE021')).toBeVisible();
  // The session ends with the browser: its cookie has no expiry.
  const cookies = await page.context().cookies(SCHOOL);
  expect(cookies.find((c) => c.name === 'lms_session')?.expires).toBe(-1);
});

test('the owner at their own school’s address sees what a student sees, and goes back to their desk', async ({
  page,
}) => {
  await signInWithPassword(page, 'faculty2@seed.example.test');
  await page.goto(`${CLUB}/hop?next=%2Fhome`);
  await expect(page).toHaveURL(`${CLUB}/home`);
  await expect(page.getByText('You teach at Evening Coding Club. This is what your students see.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Course catalogue' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Open your teaching desk' }).click();
  await expect(page).toHaveURL('http://localhost:3100/home');
  await expect(page.getByRole('button', { name: 'Evening Coding Club Workspace' })).toBeVisible();
  // Back to the university, where the other specs expect faculty2 to start.
  await page.goto('/switch?w=demo-university');
  await expect(page.getByRole('button', { name: 'Demo University Workspace' })).toBeVisible();
});

test('an address nobody has says so, and names nobody', async ({ page }) => {
  await page.goto('http://nobody-here.localhost:3100/courses');
  await expect(page.getByRole('heading', { name: 'This address is not in use' })).toBeVisible();
  await expect(page.getByLabel('E-mail', { exact: true })).toHaveCount(0);
});

test('a school that does not sell opens on its sign-in, and has nothing on sale to show', async ({ page }) => {
  // The University of the seed has no store (M21 §7.1): its own address is still the way in for its students.
  await page.goto(`${SCHOOL}/`);
  await expect(page).toHaveURL(`${SCHOOL}/login`);
  await expect(page.getByRole('heading', { name: 'Sign in to Demo University' })).toBeVisible();
  await page.goto(`${SCHOOL}/c/anything`);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});
