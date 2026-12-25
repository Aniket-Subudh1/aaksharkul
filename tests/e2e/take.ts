import { expect, type Page } from '@playwright/test';

// M20c: starting a test that is taken at the edge, from its own page. The worker packs a test some seconds after it is
// published, so the page is read again until this device has it.

export async function ready(page: Page) {
  await expect(page.getByRole('heading', { name: 'Device check' })).toBeVisible();
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(/^Ready on this /)).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 45_000 });
}

export async function agreeAndStart(page: Page, mode: string) {
  await page.getByRole('button', { name: `Start ${mode}` }).click({ timeout: 130_000 });
  const rules = page.getByRole('dialog');
  await rules.getByRole('checkbox', { name: /I have read the rules/ }).check();
  await rules.getByRole('button', { name: `Start ${mode}` }).click();
}

// The tab the test runs in.
export async function startTest(page: Page, mode: string): Promise<Page> {
  const opened = page.waitForEvent('popup', { timeout: 150_000 });
  await agreeAndStart(page, mode);
  const taking = await opened;
  await expect(taking).toHaveURL(/\/take#[a-f\d]{24}/);
  return taking;
}

export async function handIn(taking: Page) {
  await taking.getByRole('button', { name: 'Submit' }).click();
  await taking.getByRole('button', { name: 'Hand in now' }).click();
  await taking.getByRole('alertdialog').getByRole('button', { name: 'Hand in' }).click();
}
