import { expect, test, type Page } from '@playwright/test';
import { z } from 'zod';

// M19 T6 (J1): a teacher signs up with an e-mailed code and names a workspace; Mailpit holds the code.
const MAILPIT = 'http://localhost:8025';
const MessageList = z.object({
  messages: z.array(z.object({ Subject: z.string(), To: z.array(z.object({ Address: z.string() })) })),
});

// Next keeps the previous page mounted but hidden; getByLabel would match its fields too.
const field = (page: Page, label: string | RegExp, options?: { exact: boolean }) =>
  page.getByLabel(label, options).filter({ visible: true });

async function emailedCode(to: string): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(
      async () => {
        const { messages } = MessageList.parse(await (await fetch(`${MAILPIT}/api/v1/messages`)).json());
        code = messages
          .find((m) => m.To.some((t) => t.Address === to))
          ?.Subject.match(/^(\d{6}) is your Aaksharkul code$/)?.[1];
        return code;
      },
      { timeout: 15_000 },
    )
    .toBeTruthy();
  return code ?? '';
}

test('a teacher signs up, confirms the e-mailed code, names a workspace and is its Owner', async ({ page }) => {
  const email = `teacher.${Date.now()}@example.local`;
  await page.goto('/login');
  await page.getByRole('link', { name: 'Create an account' }).click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await field(page, 'Your name').fill('Asha Rao');
  await field(page, 'E-mail').fill(email);
  await field(page, 'Password', { exact: true }).fill('asha-password-1');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByRole('heading', { name: 'Check your e-mail' })).toBeVisible();
  await expect(page.getByText(/We sent a 6-digit code to te••••@example\.local/)).toBeVisible();
  const code = await emailedCode(email);
  await field(page, 'Code').fill(code === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('alert').getByText('That code is not right.')).toBeVisible();
  await expect(page.getByText('You have 4 tries left.')).toBeVisible();
  await field(page, 'Code').fill(code);
  await page.getByRole('button', { name: 'Confirm' }).click();

  await expect(page.getByRole('heading', { name: 'Name your workspace' })).toBeVisible();
  await field(page, 'Workspace name').fill("Asha's Physics Classes");
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('heading', { name: /^Good (morning|afternoon|evening), Asha$/ })).toBeVisible();
  // The Owner of an Individual workspace: its settings and people in the menu, and none of a university's structure.
  const menu = page.locator('[data-sidebar=content]');
  await expect(menu.getByRole('link', { name: 'Settings' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'People', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Departments' })).toHaveCount(0);
});
