import { expect, test, type Page } from '@playwright/test';
import { z } from 'zod';
import { choose } from './choose';
import { SCHOOL, signedInPage } from './sign-in';
import { said } from './said';

// M19 T8 (J2, J3, J4, J5): the admin of Demo University adds a teacher, who accepts and makes a test; writes a role of the
// school's own; gives it to them in place of Teacher, with a last day, and they see only what it allows; then removes
// them, and another teacher has the test.
const MAILPIT = 'http://localhost:8025';
const MessageList = z.object({
  messages: z.array(z.object({ ID: z.string(), Subject: z.string(), To: z.array(z.object({ Address: z.string() })) })),
});
const Message = z.object({ Text: z.string() });

// The newest message to this address whose subject matches.
async function mailTo(to: string, subject: RegExp): Promise<{ subject: string; text: string }> {
  let found: { ID: string; Subject: string } | undefined;
  await expect
    .poll(
      async () => {
        const { messages } = MessageList.parse(await (await fetch(`${MAILPIT}/api/v1/messages`)).json());
        found = messages.find((m) => m.To.some((t) => t.Address === to) && subject.test(m.Subject));
        return found?.ID;
      },
      { timeout: 15_000 },
    )
    .toBeTruthy();
  const { Text } = Message.parse(await (await fetch(`${MAILPIT}/api/v1/message/${found?.ID}`)).json());
  return { subject: found?.Subject ?? '', text: Text };
}

async function invitationLink(to: string): Promise<string> {
  const link = (await mailTo(to, / invited you to /)).text.match(/http\S+/)?.[0];
  if (!link) throw new Error('the invitation has no link');
  return link;
}

const menu = (page: Page) => page.locator('[data-sidebar=sidebar]');

async function openPerson(page: Page, email: string, name: string) {
  await page.goto('/people');
  await page.getByLabel('Search people', { exact: true }).fill(email);
  await page.getByLabel('Search people', { exact: true }).press('Enter');
  // The newest person is on the full list too: the link opened must be the search's, which the panel closes back to.
  await expect(page).toHaveURL(/[?&]q=/);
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
  const box = add.getByLabel('E-mail address');
  await box.fill('someone@example');
  await box.press('Enter');
  await expect(add.getByText('Not a full e-mail address.', { exact: false })).toBeVisible();
  await add.getByRole('button', { name: 'Remove someone@example' }).click();
  // What is still typed goes with the list.
  await box.fill(email);
  await choose(add, 'Role', 'Teacher');
  await add.getByRole('button', { name: 'Add people' }).click();
  await said(add, '1 person added.');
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

  // Something of their own, for whoever comes after them.
  await person.goto('/tests');
  await person.getByRole('link', { name: 'New test' }).click();
  const own = person.getByRole('dialog', { name: 'New test' });
  await own.getByLabel('Title').fill(`Waves ${run}`);
  await own.getByRole('button', { name: 'Create and add questions' }).click();
  await expect(person).toHaveURL(/\/tests\/[a-f\d]{24}\/edit$/);

  // J4: a role that starts from Support and also sees the activity log.
  await admin.goto('/people/roles');
  await admin.getByRole('button', { name: 'New role' }).click();
  const create = admin.getByRole('dialog', { name: 'New role' });
  await choose(create, 'Start from', 'Support');
  await create.getByLabel('Name', { exact: true }).fill(`Records ${run}`);
  await create.getByLabel('Who it is for').fill('Keeps the records');
  await create.getByRole('button', { name: 'Next' }).click();
  await expect(create.getByRole('checkbox', { name: 'See people and their enrolments' })).toBeChecked();
  await create.getByRole('checkbox', { name: 'Send a password reset link; give a new PIN' }).uncheck();
  await create.getByRole('checkbox', { name: 'See the activity log' }).check();
  await create.getByRole('button', { name: 'Create role' }).click();
  await said(create, 'Role created.');
  await expect(create).toBeHidden();

  // J5: the role in place of Teacher; they see People and the log, and no longer the catalogue.
  const panel = await openPerson(admin, email, `Kavya ${run}`);
  await panel.getByRole('button', { name: 'Edit roles' }).click();
  const roles = admin.getByRole('dialog', { name: `Kavya ${run}’s roles` });
  await roles.getByRole('checkbox', { name: /^Teacher/ }).uncheck();
  await roles.getByRole('checkbox', { name: new RegExp(`^Records ${run}`) }).check();
  await roles.getByLabel('Last day').fill('2099-12-31');
  await roles.getByRole('button', { name: 'Save roles' }).click();
  await expect(roles).toBeHidden();
  await expect(panel.getByText('31 Dec 2099')).toBeVisible();
  await expect(panel.getByText(`Records ${run}`)).toBeVisible();
  await person.reload();
  await expect(menu(person).getByRole('link', { name: 'Audit log' })).toBeVisible();
  await expect(menu(person).getByRole('link', { name: 'Course catalogue' })).toHaveCount(0);
  await person.goto('/people');
  await expect(person.getByRole('heading', { name: 'People' })).toBeVisible();
  await expect(person.getByRole('button', { name: 'Add people' })).toHaveCount(0);

  // WSP-15: removing them says what is theirs and asks who takes over; the panel goes away with them.
  await panel.getByRole('button', { name: `Remove Kavya ${run}` }).click();
  const ask = admin.getByRole('dialog', { name: `Remove Kavya ${run} from Demo University?` });
  await expect(ask.getByText(`Kavya ${run} has 1 test.`)).toBeVisible();
  // Whoever is acting is chosen at first; finding someone else replaces them.
  await expect(ask.getByText('Anil Admin')).toBeVisible();
  await ask.getByRole('combobox', { name: 'Who takes over?' }).fill('Lipika');
  await ask.getByRole('button', { name: /^Lipika Das/ }).click();
  await expect(ask.getByText('Anil Admin')).toHaveCount(0);
  await ask.getByRole('button', { name: `Remove Kavya ${run} and hand over` }).click();
  await expect(panel).toBeHidden();
  await expect(admin.getByText('Nobody matches this search.')).toBeVisible();
  const heir = await signedInPage(browser, 'faculty2@seed.example.test');
  await heir.goto('/tests');
  await expect(heir.getByRole('link', { name: `Waves ${run}` })).toBeVisible();
});

test('a student without an e-mail signs in with the slip the admin prints, and with a new one after that', async ({
  browser,
}) => {
  const run = String(Date.now()).slice(-6);
  const admin = await signedInPage(browser, 'admin@seed.example.test');
  await admin.goto('/people');
  await admin.getByRole('button', { name: 'Add people' }).click();
  const add = admin.getByRole('dialog', { name: 'Add people' });
  await add.getByRole('radio', { name: 'With an ID and a PIN I give them' }).click();
  await add.getByLabel('Names').fill(`${run}-a, Tara ${run}\nUma ${run}`);
  await add.getByRole('button', { name: 'Make IDs and PINs' }).click();
  await said(add, '2 people added. Print their slips now.');
  await expect(admin).toHaveURL(/\/people\/sheet$/);
  const slip = admin.getByRole('listitem').filter({ hasText: `Tara ${run}` });
  const pinOf = async () => (await slip.getByText(/^\d{3} \d{3}$/).textContent()) ?? '';
  await expect(slip.getByText(`${run}-A`)).toBeVisible();
  const first = await pinOf();

  const signIn = async (pin: string) => {
    const page = await (await browser.newContext({ baseURL: SCHOOL })).newPage();
    await page.goto('/login?id');
    await page.getByLabel('ID', { exact: true }).fill(`${run}-a`);
    await page.getByLabel('PIN', { exact: true }).fill(pin);
    await page.getByRole('button', { name: 'Sign in' }).click();
    return page;
  };
  const student = await signIn(first);
  await expect(student).toHaveURL(`${SCHOOL}/home`);

  // The PINs are nowhere else: a reload has none to show.
  await admin.reload();
  await expect(admin.getByText('These PINs were shown once.')).toHaveCount(1);
  await expect(slip).toHaveCount(0);

  // J5: a lost slip. The old PIN and whoever is in with it are out.
  const panel = await openPerson(admin, `${run}-A`, `Tara ${run}`);
  await panel.getByRole('button', { name: 'Give a new PIN' }).click();
  await admin
    .getByRole('alertdialog', { name: `Give Tara ${run} a new PIN?` })
    .getByRole('button', { name: 'Give a new PIN' })
    .click();
  await expect(admin).toHaveURL(/\/people\/sheet$/);
  const second = await pinOf();
  await student.reload();
  await expect(student).toHaveURL(/\/login/);
  const again = await signIn(second);
  await expect(again).toHaveURL(`${SCHOOL}/home`);

  // J16: she gets an e-mail of her own, and adds it with the code sent there.
  const email = `tara.${run}@example.local`;
  await again.goto('/profile');
  await again.getByRole('button', { name: 'Add an e-mail' }).click();
  const edit = again.getByRole('dialog', { name: 'Add an e-mail' });
  await edit.getByLabel('New e-mail').fill(email);
  await edit.getByRole('button', { name: 'Send the code' }).click();
  const type = again.getByRole('dialog', { name: 'Type the code' });
  const { subject } = await mailTo(email, / is your code to change your e-mail$/);
  await type.getByLabel(`Code sent to ${email}`).fill(subject.slice(0, 6));
  await type.getByRole('button', { name: 'Change e-mail' }).click();
  await expect(type).toBeHidden();
  await expect(again.getByRole('listitem').filter({ hasText: /^E-mail/ })).toContainText(email);

  // WSP-17: or the school writes to an address they were given, and nothing changes before it is confirmed there.
  const uma = `uma.${run}@example.local`;
  await admin.goto(`/people?q=Uma+${run}`);
  await admin.getByRole('link', { name: `Uma ${run}` }).click();
  const hers = admin.getByRole('dialog', { name: `Uma ${run}`, exact: true });
  await hers.getByRole('button', { name: 'Add an e-mail' }).click();
  const move = admin.getByRole('dialog', { name: `Add an e-mail for Uma ${run}` });
  await move.getByLabel('New e-mail').fill(uma);
  await move.getByRole('button', { name: 'Send the e-mail' }).click();
  await expect(move).toBeHidden();
  await expect(hers.getByText(uma)).toBeVisible();
  const link = (await mailTo(uma, /^Use this e-mail at /)).text.match(/http\S+\/move\S+/)?.[0];
  const phone = await (await browser.newContext()).newPage();
  await phone.goto(link ?? '');
  await expect(phone.getByRole('heading', { name: 'Use this e-mail from now on?' })).toBeVisible();
  await phone.getByRole('button', { name: 'Use this e-mail' }).click();
  await expect(phone.getByText(`Done. Sign in with ${uma} from now on.`)).toBeVisible();
  await admin.reload();
  await expect(hers.getByText('Asked to confirm')).toHaveCount(0);
  await expect(hers.getByText(uma)).toBeVisible();
});
