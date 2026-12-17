import { expect, test, type Page } from '@playwright/test';
import { z } from 'zod';
import { signedInPage } from './sign-in';

// M19 T8 (J2, J3, J4, J5): the admin of Demo University adds a teacher, who accepts; writes a role of the school's own;
// gives it to them in place of Teacher, and they see only what it allows; then removes them.
const MAILPIT = 'http://localhost:8025';
const MessageList = z.object({
  messages: z.array(z.object({ ID: z.string(), Subject: z.string(), To: z.array(z.object({ Address: z.string() })) })),
});
const Message = z.object({ Text: z.string() });

async function invitationLink(to: string): Promise<string> {
  let id: string | undefined;
  await expect
    .poll(
      async () => {
        const { messages } = MessageList.parse(await (await fetch(`${MAILPIT}/api/v1/messages`)).json());
        id = messages.find((m) => m.To.some((t) => t.Address === to) && / invited you to /.test(m.Subject))?.ID;
        return id;
      },
      { timeout: 15_000 },
    )
    .toBeTruthy();
  const { Text } = Message.parse(await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json());
  const link = Text.match(/http\S+/)?.[0];
  if (!link) throw new Error('the invitation has no link');
  return link;
}

const menu = (page: Page) => page.locator('[data-sidebar=sidebar]');

async function openPerson(page: Page, email: string, name: string) {
  await page.goto('/people');
  await page.getByLabel('Search people', { exact: true }).fill(email);
  await page.getByLabel('Search people', { exact: true }).press('Enter');
  await page.getByRole('link', { name }).click();
  const panel = page.getByRole('dialog', { name, exact: true });
  await expect(panel).toBeVisible();
  return panel;
}

test('an admin adds a teacher, writes a role, gives it to them and removes them', async ({ browser }) => {
  test.setTimeout(120_000);
  const run = String(Date.now()).slice(-7);
  const email = `new.teacher.${run}@example.local`;
  const admin = await signedInPage(browser, 'admin@seed.example.test');
  await admin.getByRole('link', { name: 'People', exact: true }).click();
  await expect(admin.getByText('demo-university.localhost:3100')).toBeVisible();
  await expect(admin.getByText('Only people you add')).toBeVisible();

  // J2: one e-mail, one role.
  await admin.getByRole('button', { name: 'Add people' }).click();
  const add = admin.getByRole('dialog', { name: 'Add people' });
  await add.getByLabel('E-mail addresses').fill(`${email}\nnot-an-address`);
  await add.getByLabel('Role').selectOption({ label: 'Teacher: teaches courses' });
  await add.getByRole('button', { name: 'Add people' }).click();
  await expect(add.getByText("Line 2: 'not-an-address' is not an e-mail address.")).toBeVisible();
  await add.getByLabel('E-mail addresses').fill(email);
  await add.getByRole('button', { name: 'Add people' }).click();
  await expect(add.getByText('1 person added.')).toBeVisible();
  const invited = await openPerson(admin, email, `new.teacher.${run}`);
  await expect(invited.getByText('Invited')).toBeVisible();

  // J3: they accept, giving their name and a password.
  const person = await (await browser.newContext()).newPage();
  await person.goto(await invitationLink(email));
  await person.getByLabel('Your name').fill(`Kavya ${run}`);
  await person.getByLabel('New password', { exact: true }).fill(`chalk-and-board-${run}`);
  await person.getByLabel(/^Repeat/).fill(`chalk-and-board-${run}`);
  await person.getByRole('button', { name: 'Save password' }).click();
  await expect(person).toHaveURL(/\/home$/);
  await expect(menu(person).getByRole('link', { name: 'Course catalogue' })).toBeVisible();

  // J4: a role that starts from Support and also sees the activity log.
  await admin.goto('/people/roles');
  await admin.getByRole('button', { name: 'New role' }).click();
  const create = admin.getByRole('dialog', { name: 'New role' });
  await create.getByRole('radio', { name: 'Support' }).click();
  await create.getByLabel('Name', { exact: true }).fill(`Records ${run}`);
  await create.getByLabel('Who it is for').fill('Keeps the records');
  await create.getByRole('button', { name: 'Next' }).click();
  await expect(create.getByRole('checkbox', { name: 'See people and their enrolments' })).toBeChecked();
  await create.getByRole('checkbox', { name: 'Send a password reset link; give a new PIN' }).uncheck();
  await create.getByRole('checkbox', { name: 'See the activity log' }).check();
  await create.getByRole('button', { name: 'Create role' }).click();
  await expect(create.getByText('Role created.')).toBeVisible();
  await expect(create).toBeHidden();

  // J5: the role in place of Teacher; they see People and the log, and no longer the catalogue.
  const panel = await openPerson(admin, email, `Kavya ${run}`);
  await panel.getByRole('button', { name: 'Edit roles' }).click();
  const roles = admin.getByRole('dialog', { name: `Kavya ${run}’s roles` });
  await roles.getByRole('checkbox', { name: /^Teacher/ }).uncheck();
  await roles.getByRole('checkbox', { name: new RegExp(`^Records ${run}`) }).check();
  await roles.getByRole('button', { name: 'Save roles' }).click();
  await expect(roles).toBeHidden();
  await expect(panel.getByText(`Records ${run}`)).toBeVisible();
  await person.reload();
  await expect(menu(person).getByRole('link', { name: 'Audit log' })).toBeVisible();
  await expect(menu(person).getByRole('link', { name: 'Course catalogue' })).toHaveCount(0);
  await person.goto('/people');
  await expect(person.getByRole('heading', { name: 'People' })).toBeVisible();
  await expect(person.getByRole('button', { name: 'Add people' })).toHaveCount(0);

  // Removing them asks first, and takes the panel away with them.
  await panel.getByRole('button', { name: `Remove Kavya ${run}` }).click();
  const ask = admin.getByRole('alertdialog', { name: `Remove Kavya ${run} from Demo University?` });
  await ask.getByRole('button', { name: `Remove Kavya ${run}` }).click();
  await expect(panel).toBeHidden();
  await expect(admin.getByText('Nobody matches this search.')).toBeVisible();
});
