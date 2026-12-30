import { cacheLife } from 'next/cache';
import { Preload } from '@/components/preload';
import type { Metadata } from 'next';
import { LockKeyIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import {
  askEmailChange,
  changePassword,
  confirmOwnEmail,
  saveReminderEmails,
  sharePhone,
  signOutEverywhere,
  startGithubLink,
  unlinkGithub,
} from './actions';
import { ActionForm, Field } from '@/components/action-form';
import { FormDialog } from '@/components/form-dialog';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { PasswordInput } from '@/components/password-input';
import { Fact, Section } from '@/components/section';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { emailEditOf, pendingEmailChange, type EmailEdit } from '@/lib/auth/email-change';
import { requireViewer } from '@/lib/auth/session';
import { listOwnReminders } from '@/lib/data/reminders';
import { getGithubLink, getOwnPlace, getPhoneSharing } from '@/lib/data/users';
import { formatDate, initials } from '@/lib/format';
import { contactOf } from '@/lib/domain/student-id';
import { objectId } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Profile' };

const Search = z.object({
  github: z.enum(['linked', 'taken', 'failed']).optional().catch(undefined),
  change: objectId.optional().catch(undefined),
});

// What came back from GitHub after "Link GitHub account" (/api/auth/github/callback).
const GITHUB_RESULT = {
  linked: 'GitHub linked. Your commits in project repositories now count as yours.',
  taken: 'That GitHub account is already linked to another person. Sign in to GitHub as yourself and try again.',
  failed: 'GitHub did not confirm the link. Try again.',
} as const;

export default function ProfilePage({ searchParams }: PageProps<'/profile'>) {
  return (
    <Preload>
      <Profile searchParams={searchParams} />
    </Preload>
  );
}

async function Profile({ searchParams }: { searchParams: PageProps<'/profile'>['searchParams'] }) {
  'use cache: private';
  cacheLife('screen');
  const viewer = await requireViewer('account');
  const { github: result, change } = Search.parse(await searchParams);
  // A student's commits in a project repository count as theirs once GitHub is linked.
  const [github, emailEdit, pending, phone, reminders, place] = await Promise.all([
    viewer.membership?.presets.includes('student') ? getGithubLink() : null,
    emailEditOf(viewer),
    change ? pendingEmailChange(viewer, change) : null,
    // M21 (STO-20, D23): at a workspace's address, whether it may see the number its student gave when buying.
    getPhoneSharing(),
    listOwnReminders(),
    getOwnPlace(),
  ]);
  return (
    <>
      <PageHeader icon={<PageIcon name="profile" />} title="Profile" description="Your name, and how you sign in." />
      <div className="grid gap-8">
        <section className="surface relative overflow-hidden">
          <div aria-hidden="true" className="bg-welcome h-20 sm:h-24" />
          <div className="flex flex-wrap items-end gap-4 px-5 pb-5 sm:px-6">
            <p
              aria-hidden="true"
              className="bg-card text-primary ring-border -mt-10 grid size-20 shrink-0 place-items-center rounded-lg text-2xl font-semibold ring-1"
            >
              {initials(viewer.name)}
            </p>
            <div className="min-w-0 flex-1">
              <h2 className="text-xl font-semibold">{viewer.name}</h2>
              <p className="text-muted-foreground text-sm break-all">
                {contactOf({ email: viewer.email, loginId: viewer.membership?.loginId })}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {viewer.membership?.roleNames.map((role) => (
                <Badge key={role} variant="secondary">
                  {role}
                </Badge>
              ))}
            </div>
          </div>
        </section>

        {github && (github.ready || github.login) && (
          <Section
            icon={<PageIcon name="github" className="size-8" />}
            title="GitHub"
            description="Link your GitHub account so your commits in project repositories count as yours."
          >
            {result && (
              <Alert variant={result === 'linked' ? 'default' : 'destructive'}>
                <AlertDescription>{GITHUB_RESULT[result]}</AlertDescription>
              </Alert>
            )}
            {github.login ? (
              <div className="ring-border/70 flex flex-wrap items-center justify-between gap-3 rounded-md p-3 ring-1">
                <span className="grid">
                  <b className="text-[0.8125rem]">Linked as {github.login}</b>
                  {github.linkedAt && (
                    <span className="text-muted-foreground text-xs">Since {formatDate(github.linkedAt)}</span>
                  )}
                </span>
                <ActionForm
                  action={unlinkGithub}
                  submitLabel="Unlink"
                  submitVariant="outline"
                  submitSize="sm"
                  confirm={{
                    title: 'Unlink GitHub?',
                    message: 'Your new commits stop counting as yours until you link an account again.',
                  }}
                />
              </div>
            ) : (
              <ActionForm action={startGithubLink} submitLabel="Link GitHub account" submitSize="sm" />
            )}
            <p className="text-muted-foreground text-xs">
              “Link GitHub account” takes you to GitHub to confirm, then back here. We read only your username and id.
            </p>
          </Section>
        )}

        {place && viewer.workspace && (
          <Section
            icon={<PageIcon name="people" className="size-8" />}
            title={`At ${viewer.workspace.name}`}
            description="Your university keeps these. Ask its office if one is wrong."
          >
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-t pt-4 text-[0.9375rem] sm:grid-cols-3">
              <Fact label="Roll number">{place.rollNo ?? '—'}</Fact>
              <Fact label="Batch">{place.batch ?? '—'}</Fact>
              <Fact label="APAAR id">{place.apaarId ?? 'Not given yet'}</Fact>
            </dl>
          </Section>
        )}

        {phone && (
          <Section
            icon={<PageIcon name="profile" className="size-8" />}
            title="Phone number"
            description={`Ending ${phone.ending}. It is shown faintly on the videos you watch, so they cannot be shared.`}
            action={
              <FormDialog
                trigger={
                  <Button variant="outline" size="sm">
                    Edit
                  </Button>
                }
                title="Phone number"
                description={`Ending ${phone.ending}. Whether ${phone.school} sees it is yours to say.`}
                action={sharePhone}
                submitLabel="Save changes"
                successMessage="Saved."
              >
                <label className="flex items-start gap-3 text-[0.9375rem]">
                  <Checkbox name="share" value="true" defaultChecked={phone.shared} className="mt-0.5" />
                  {phone.school} can see my phone number
                </label>
              </FormDialog>
            }
          >
            <p className="text-[0.9375rem]">
              {phone.shared
                ? `${phone.school} can see your number, so they can reach you.`
                : `${phone.school} cannot see your number.`}
            </p>
          </Section>
        )}

        {reminders.length > 0 && (
          <Section
            icon={<PageIcon name="envelope" className="size-8" />}
            title="Reminder e-mails"
            description="One e-mail in the morning, on a day with a class or a test."
            action={
              <FormDialog
                trigger={
                  <Button variant="outline" size="sm">
                    Edit
                  </Button>
                }
                icon={<PageIcon name="envelope" className="size-8" />}
                title="Reminder e-mails"
                description="One e-mail in the morning, on a day with a class or a test. Reminders in the app stay on."
                action={saveReminderEmails}
                submitLabel="Save changes"
                successMessage="Saved."
              >
                {reminders.map(({ id, workspace, on }) => (
                  <label key={id} className="flex items-start gap-3 text-[0.9375rem]">
                    <input type="hidden" name="shown[]" value={id} />
                    <Checkbox name="on[]" value={id} defaultChecked={on} className="mt-0.5" />
                    {workspace} can e-mail me reminders
                  </label>
                ))}
              </FormDialog>
            }
          >
            <dl className="divide-y border-t text-[0.9375rem]">
              {reminders.map(({ id, workspace, on }) => (
                <div key={id} className="flex items-center justify-between gap-4 pt-4 not-last:pb-4">
                  <dt className="min-w-0 wrap-anywhere">{workspace}</dt>
                  <dd className="font-medium">{on ? 'On' : 'Off'}</dd>
                </div>
              ))}
            </dl>
          </Section>
        )}

        <Section
          icon={<PageIcon name="signin" className="size-8" />}
          title="Security"
          description="Keep your account yours. Every change is recorded in the audit log."
        >
          <ul className="grid gap-4 md:grid-cols-2">
            <li className="surface flex flex-col gap-4 p-5">
              <div className="flex items-start gap-3">
                <span className="icon-chip size-10 [&_svg]:size-5">
                  <PageIcon name="signin" className="size-8" />
                </span>
                <div className="min-w-0">
                  <h3 className="font-medium">E-mail</h3>
                  <p className="text-muted-foreground text-sm wrap-anywhere">
                    {viewer.email ?? 'None yet. You sign in with your ID.'}
                  </p>
                </div>
              </div>
              {emailEdit === 'main-site' ? (
                <p className="text-muted-foreground mt-auto text-sm">
                  Change your e-mail on the main site, where you sign in with your password.
                </p>
              ) : (
                <EditEmail how={emailEdit} />
              )}
            </li>
            {/* A candidate signs in with an email code and has no password (M04b, TP-03); T7b: at a workspace's
                address nobody changes the account's password (02 §8.5). */}
            {!viewer.membership?.candidate && !viewer.learner && (
              <li className="surface flex flex-col gap-4 p-5">
                <div className="flex items-start gap-3">
                  <span className="icon-chip size-10 [&_svg]:size-5">
                    <PageIcon name="key" className="size-8" />
                  </span>
                  <div>
                    <h3 className="font-medium">Password</h3>
                    <p className="text-muted-foreground text-sm">Changing it signs you out on every other device.</p>
                  </div>
                </div>
                <FormDialog
                  trigger={
                    <Button variant="outline" size="sm" className="mt-auto self-start">
                      <LockKeyIcon weight="duotone" /> Change password
                    </Button>
                  }
                  icon={<PageIcon name="key" className="size-8" />}
                  title="Change password"
                  description="You stay signed in on this browser."
                  openParam="password"
                  action={changePassword}
                  submitLabel="Change password"
                  successMessage="Your password has been changed."
                >
                  <Field name="current" label="Current password">
                    <PasswordInput name="current" autoComplete="current-password" required />
                  </Field>
                  <Field name="password" label="New password" hint="10 to 128 characters. Not your email address.">
                    <PasswordInput
                      name="password"
                      autoComplete="new-password"
                      required
                      minLength={10}
                      maxLength={128}
                    />
                  </Field>
                  <Field name="confirm" label="Repeat the new password">
                    <PasswordInput name="confirm" autoComplete="new-password" required />
                  </Field>
                </FormDialog>
              </li>
            )}
            <li className="surface flex flex-col gap-4 p-5">
              <div className="flex items-start gap-3">
                <span className="icon-chip size-10 [&_svg]:size-5">
                  <PageIcon name="devices" className="size-8" />
                </span>
                <div>
                  <h3 className="font-medium">Other devices</h3>
                  <p className="text-muted-foreground text-sm">Ends every sign-in, including this browser.</p>
                </div>
              </div>
              <div className="mt-auto">
                <ActionForm
                  action={signOutEverywhere}
                  submitLabel="Sign out everywhere"
                  submitVariant="destructive"
                  submitSize="sm"
                  confirm={{
                    title: 'Sign out everywhere?',
                    message: 'You will need to sign in again on every device, including this one.',
                  }}
                />
              </div>
            </li>
          </ul>
        </Section>
      </div>
      {pending && (
        <FormDialog
          icon={<PageIcon name="signin" className="size-8" />}
          title="Type the code"
          description={
            pending.oldEmail
              ? `We sent a code to each address: ${pending.oldEmail} and ${pending.email}.`
              : `We sent a code to ${pending.email}. It works for 10 minutes.`
          }
          openParam="code"
          action={confirmOwnEmail}
          submitLabel="Change e-mail"
          successMessage={`You now sign in with ${pending.email}.`}
        >
          <input type="hidden" name="otpId" value={pending.id} />
          {pending.oldEmail && <CodeField name="oldCode" label={`Code sent to ${pending.oldEmail}`} />}
          <CodeField name="code" label={`Code sent to ${pending.email}`} />
        </FormDialog>
      )}
    </>
  );
}

// J16's first step; the codes are asked on the page its answer opens.
function EditEmail({ how }: { how: Exclude<EmailEdit, 'main-site'> }) {
  const add = how === 'first';
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm" className="mt-auto self-start">
          {add ? 'Add an e-mail' : 'Edit'}
        </Button>
      }
      icon={<PageIcon name="signin" className="size-8" />}
      title={add ? 'Add an e-mail' : 'Change your e-mail'}
      description={
        how === 'codes'
          ? 'We send a code to your e-mail now, and another to the new one.'
          : 'We send a code to the new e-mail to check that it is yours.'
      }
      openParam="email"
      action={askEmailChange}
      submitLabel={how === 'codes' ? 'Send the codes' : 'Send the code'}
      successMessage="Sent. Look in your e-mail."
    >
      <Field name="email" label="New e-mail">
        <Input name="email" type="email" autoComplete="email" required maxLength={254} />
      </Field>
      {how === 'password' && (
        <Field name="password" label="Your password">
          <PasswordInput name="password" autoComplete="current-password" required />
        </Field>
      )}
    </FormDialog>
  );
}

const CodeField = ({ name, label }: { name: string; label: string }) => (
  <Field name={name} label={label}>
    <Input
      name={name}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="\d{6}"
      title="Write the six digits."
      maxLength={6}
      required
      className="font-mono tracking-[0.2em] sm:w-40"
    />
  </Field>
);
