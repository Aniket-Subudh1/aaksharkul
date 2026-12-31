import { plainText, renderRichText } from '@/lib/domain/rich-text';
import { BRAND, type RichTextDoc } from '@/lib/schemas/common';
import type { MailSend } from '@/lib/schemas/jobs';
import type { WorkspaceKind } from '@/lib/schemas/modules';

type Recipient = { to: string; name: string; link: string };

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Aaksharkul's own look, saffron and white: Plus Jakarta Sans, the tokens of app/globals.css as hex, a white
// hairline card with round corners on the grey page, an ink pill button, small muted labels over hairlines. Inline styles
// and tables only: mail clients drop <style> blocks, and Outlook ignores flexbox, grid and max-width on divs.
const PRIMARY = '#1e1e1e';
const INK = '#1e1e1e';
const MUTED = 'color:#606060';
const PAGE = '#fff9f4';
const CARD = '#fffdfb';
const HAIRLINE = '#f2e6db';
const DESTRUCTIVE = '#c8102e';
const FONT = "font-family:'Plus Jakarta Sans',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "font-family:'Geist Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
const LABEL = 'font-size:13px;font-weight:400';
const TABLE = 'role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"';
const SIGN_OFF = `\n\n—\n${BRAND.product} · ${BRAND.legal}\n`;

// The workspace an e-mail to its students comes from (M19 T7b): its name and its kind's building at the top. M20
// (SMP-11): its own logo in place of the building, and where to ask at the foot, once it has set them.
// M25 (SIT-06): `ownName` is a workspace with the own-domain add-on: nothing it sends names us.
export type School = {
  name: string;
  kind: WorkspaceKind;
  logo?: string | null;
  contact?: string | null;
  ownName?: boolean;
};

// `logoHref` is the logo's lasting address (the workspace's own address leads to the picture), used only when it has one.
export function schoolLook(
  workspace: {
    name: string;
    kind: WorkspaceKind;
    modules?: readonly string[];
    brand?: { logoKey?: string | null; email?: string | null; whatsapp?: string | null } | null;
  },
  logoHref: string,
): School {
  const { brand } = workspace;
  const ways = [brand?.email, brand?.whatsapp && `WhatsApp ${brand.whatsapp}`].filter((way) => Boolean(way));
  return {
    name: workspace.name,
    kind: workspace.kind,
    logo: brand?.logoKey ? logoHref : null,
    contact: ways.length > 0 ? ways.join(' · ') : null,
    ownName: workspace.modules?.includes('site') ?? false,
  };
}

// `origin` is the LMS's address, taken from the email's own link, for the mark beside the wordmark (as on the
// sign-in screens); a client that blocks images still shows the wordmark. T7b: an e-mail to a workspace's students shows
// that workspace instead, and our name only at the foot. M23: a reminder has the link that stops them there.
function layout(mail: {
  origin: string;
  preview: string;
  label: string;
  heading: string;
  body: string;
  school?: School;
  stop?: string;
}): string {
  const { school, stop } = mail;
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light">' +
    '<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&amp;family=Geist+Mono:wght@400;500&amp;display=swap" rel="stylesheet"></head>' +
    `<body style="margin:0;padding:0;background:${PAGE};${FONT};color:${INK};-webkit-font-smoothing:antialiased">` +
    // The line an inbox shows after the subject.
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(mail.preview)}</div>` +
    `<table ${TABLE} style="background:${PAGE}"><tr><td align="center" style="padding:28px 12px 36px">` +
    `<table ${TABLE} style="max-width:560px">` +
    '<tr><td style="padding:0 2px 16px"><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>' +
    (school
      ? `<td style="padding-right:10px;vertical-align:middle"><img src="${escapeHtml(school.logo ?? `${mail.origin}/art/tile-${school.kind}.webp`)}" width="32" height="32" alt="" style="display:block;border:0;border-radius:8px"></td>` +
        `<td style="vertical-align:middle;font-size:17px;font-weight:600;line-height:1.2;color:${INK}">${escapeHtml(school.name)}</td>`
      : `<td style="padding-right:10px;vertical-align:middle"><img src="${escapeHtml(mail.origin)}/brand/logo-email.png" width="28" height="28" alt="" style="display:block;border:0"></td>` +
        '<td style="vertical-align:middle;line-height:1.3">' +
        `<div style="font-family:Eczar,Georgia,'Times New Roman',serif;font-size:20px;font-weight:600;line-height:1.1;color:${INK}">${BRAND.product}</div>` +
        `<div style="${LABEL};font-size:11px;${MUTED}">Learning Management System</div></td>`) +
    '</tr></table></td></tr>' +
    `<tr><td style="background:${CARD};border:1px solid ${HAIRLINE};border-radius:20px;padding:28px 28px 26px;font-size:14px;line-height:1.6">` +
    `<p style="margin:0 0 6px;${LABEL};${MUTED}">${escapeHtml(mail.label)}</p>` +
    `<h1 style="margin:0 0 18px;font-size:20px;line-height:1.3;font-weight:600;letter-spacing:-0.01em;color:${INK}">${escapeHtml(mail.heading)}</h1>` +
    mail.body +
    '</td></tr>' +
    `<tr><td style="padding:18px 12px 0;font-size:12px;line-height:1.6;${MUTED};text-align:center">` +
    (school && stop
      ? `<a href="${escapeHtml(stop)}" style="color:#606060;text-decoration:underline">${escapeHtml(stopLabel(school))}</a><br>`
      : '') +
    (school?.contact ? `Questions? ${escapeHtml(school.contact)}<br>` : '') +
    (school
      ? school.ownName
        ? ''
        : `Powered by ${BRAND.product} · ${BRAND.legal}`
      : `${BRAND.legal}<br>Sent by ${BRAND.product}`) +
    '</td></tr>' +
    '</table></td></tr></table></body></html>'
  );
}

const stopLabel = (school: School) => `Stop reminder e-mails from ${school.name}`;
// How a plain-text e-mail of a workspace ends.
const signedBy = (school: School) => `\n\n—\n${school.name}${school.ownName ? '' : ` · Powered by ${BRAND.product}`}\n`;
// M25 (SIT-06): an e-mail in our own voice (a test's invitation, a meeting's, a certificate's) is the workspace's
// instead where that workspace shows under its own name alone: its name at the top and as the sender, its sign-off,
// and no sentence that names us. For any other workspace such an e-mail stays as it was.
const voiceOf = (school: School | undefined) => (school?.ownName ? school : undefined);
const endOf = (school: School | undefined) => (school ? signedBy(school) : SIGN_OFF);
const origin = (href: string) => new URL(href).origin;
const paragraph = (text: string, style = '') => `<p style="margin:0 0 14px;${style}">${escapeHtml(text)}</p>`;
const note = (text: string) => paragraph(text, `font-size:13px;${MUTED}`);

// The LMS's main button (`bg-primary`, a pill), centred, at a size a thumb can tap.
function button(label: string, href: string): string {
  return (
    '<table role="presentation" align="center" cellspacing="0" cellpadding="0" border="0" style="margin:22px auto"><tr>' +
    `<td align="center" style="border-radius:999px;background:${INK}">` +
    `<a href="${escapeHtml(href)}" style="display:inline-block;padding:11px 32px;font-size:14px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:999px">${escapeHtml(label)}</a>` +
    '</td></tr></table>'
  );
}

const fallbackLink = (href: string) =>
  `<p style="margin:22px 0 0;padding-top:16px;border-top:1px solid ${HAIRLINE};font-size:12px;line-height:1.5;${MUTED}">` +
  `If the button doesn't work, copy this link into your browser:<br>` +
  `<a href="${escapeHtml(href)}" style="color:${PRIMARY};text-decoration:underline;word-break:break-all">${escapeHtml(href)}</a></p>`;

// A code the reader types somewhere else, in the primary tint (`--accent`) so it is found at a glance.
// `user-select:all` makes one tap select the whole code where the client honours it; the letter spacing is styling,
// so a copy has no spaces.
function codeBox(label: string, code: string, hint: string): string {
  return (
    `<table ${TABLE} style="margin:20px 0 0"><tr>` +
    `<td align="center" style="background:#fbf2ea;border:1px solid ${HAIRLINE};border-radius:12px;padding:18px 12px 16px">` +
    `<p style="margin:0;${LABEL};color:${PRIMARY}">${escapeHtml(label)}</p>` +
    `<p style="margin:8px 0 6px;padding-left:0.3em;${MONO};font-size:30px;line-height:1.2;font-weight:600;letter-spacing:0.3em;color:${INK};-webkit-user-select:all;user-select:all">${escapeHtml(code)}</p>` +
    `<p style="margin:0;font-size:13px;${MUTED}">${escapeHtml(hint)}</p>` +
    '</td></tr></table>'
  );
}

// Label and value rows over hairlines, as the LMS's facts strips; a value's new lines become line breaks.
function facts(rows: [string, string][]): string {
  const cell = `padding:10px 0;border-top:1px solid ${HAIRLINE};vertical-align:top`;
  return (
    `<table ${TABLE} style="margin:4px 0 0;border-bottom:1px solid ${HAIRLINE}">` +
    rows
      .map(
        ([label, value]) =>
          `<tr><td style="${cell};width:88px;padding-top:12px;${LABEL};${MUTED}">${escapeHtml(label)}</td>` +
          `<td style="${cell};font-size:14px;color:${INK}">${escapeHtml(value).replace(/\n/g, '<br>')}</td></tr>`,
      )
      .join('') +
    '</table>'
  );
}

// A subject within the 200 characters a mail job allows: names typed by people (a workspace's, an inviter's) can be
// long.
const subjectOf = (text: string) => (text.length <= 200 ? text : `${text.slice(0, 199)}…`);

// M19 (J3): someone without an account, added to a workspace: they choose their name and a password, and are in.
export function invitationEmail(mail: Recipient & { workspace: string; inviter: string | null }): MailSend {
  const invited = mail.inviter
    ? `${mail.inviter} invited you to ${mail.workspace} on ${BRAND.product}`
    : `You are invited to ${mail.workspace} on ${BRAND.product}`;
  return {
    to: mail.to,
    subject: subjectOf(invited),
    text:
      `Hello ${mail.name},\n\n${invited}. Accept the invitation to choose your name and a password; you will be signed ` +
      `in once they are saved.\n\nAccept the invitation: ${mail.link}\n\nThe link works for 7 days.${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: 'Choose a password to join. The link works for 7 days.',
      label: 'Invitation',
      heading: mail.workspace,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(
          `${invited}. Accept the invitation to choose your name and a password; you will be signed in once they are saved.`,
        ) +
        button('Accept invitation', mail.link) +
        note('The link works for 7 days.') +
        fallbackLink(mail.link),
    }),
  };
}

// M19 (J3): someone who already has an account, added to one more workspace.
export function addedEmail(mail: Recipient & { workspace: string; inviter: string | null }): MailSend {
  const added = `${mail.inviter ?? 'Someone'} added you to ${mail.workspace} on ${BRAND.product}`;
  return {
    to: mail.to,
    subject: subjectOf(`You were added to ${mail.workspace}`),
    text:
      `Hello ${mail.name},\n\n${added}. Sign in as usual; it is among your workspaces.\n\n` +
      `Open ${mail.workspace}: ${mail.link}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: 'It is among your workspaces now.',
      label: 'New workspace',
      heading: mail.workspace,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(`${added}. Sign in as usual; it is among your workspaces.`) +
        button(`Open ${mail.workspace}`, mail.link) +
        fallbackLink(mail.link),
    }),
  };
}

// M19 (WSP-01): the code that confirms a new account's e-mail. It is in the subject too, so a phone's notification
// shows it.
export function signupCodeEmail(mail: Recipient & { code: string }): MailSend {
  return {
    to: mail.to,
    subject: `${mail.code} is your ${BRAND.product} code`,
    text:
      `Hello ${mail.name},\n\nYour code to confirm this e-mail is:\n\n    ${mail.code}\n\n` +
      `Type it on the sign-up page. It works for 10 minutes.\n\nBack to sign-up: ${mail.link}\n\n` +
      `If you did not sign up, ignore this e-mail: no account is made without the code.${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: `Your code is ${mail.code}. It works for 10 minutes.`,
      label: 'Sign-up code',
      heading: 'Confirm your e-mail',
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph('Here is your code. Type it on the sign-up page to create your account.') +
        codeBox('Your code', mail.code, 'It works for 10 minutes.') +
        button('Back to sign-up', mail.link) +
        note('If you did not sign up, ignore this e-mail: no account is made without the code.') +
        fallbackLink(mail.link),
    }),
  };
}

// M19 T9 (WSP-19, J15): the code an Owner, an Admin or the superadmin types after their password on a browser we have not
// seen. Someone who did not sign in should change their password: whoever tried knows it.
export function deviceCodeEmail(mail: Recipient & { code: string }): MailSend {
  const warning =
    'If you did not just sign in, someone knows your password. Change it now; without this code they cannot get in.';
  return {
    to: mail.to,
    subject: `${mail.code} is your ${BRAND.product} sign-in code`,
    text:
      `Hello ${mail.name},\n\nYou signed in on a browser we have not seen before. Your code is:\n\n    ${mail.code}\n\n` +
      `Type it on the sign-in page. It works for 10 minutes.\n\nBack to sign-in: ${mail.link}\n\n${warning}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: `Your sign-in code is ${mail.code}. It works for 10 minutes.`,
      label: 'Sign-in code',
      heading: 'A new browser',
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph('You signed in on a browser we have not seen before. Type this code on the sign-in page to finish.') +
        codeBox('Your code', mail.code, 'It works for 10 minutes.') +
        button('Back to sign-in', mail.link) +
        note(warning) +
        fallbackLink(mail.link),
    }),
  };
}

// M19 (WSP-01): sent instead of a code when the e-mail already has an account, so the sign-up page never says who is
// registered. `link` is the sign-in page; `resetLink` the page that sends a new password link.
export function accountExistsEmail(mail: Recipient & { resetLink: string }): MailSend {
  return {
    to: mail.to,
    subject: `You already have an ${BRAND.product} account`,
    text:
      `Hello ${mail.name},\n\nSomeone, perhaps you, tried to sign up with this e-mail. You already have an account: ` +
      `sign in, or reset your password if you forgot it.\n\nSign in: ${mail.link}\nReset your password: ${mail.resetLink}\n\n` +
      `If it was not you, ignore this e-mail: nothing has changed.${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: 'Sign in, or reset your password if you forgot it.',
      label: 'Sign-up',
      heading: 'You already have an account',
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph('Someone, perhaps you, tried to sign up with this e-mail. You already have an account.') +
        button('Sign in', mail.link) +
        note('Forgot your password? Choose “Reset it” on the sign-in page.') +
        note('If it was not you, ignore this e-mail: nothing has changed.') +
        fallbackLink(mail.link),
    }),
  };
}

export function resetEmail({ to, name, link }: Recipient): MailSend {
  return {
    to,
    subject: `Reset your ${BRAND.product} password`,
    text:
      `Hello ${name},\n\nWe received a request to reset your password.\n\nReset your password: ${link}\n\n` +
      `The link works once, for 30 minutes. If you didn't ask for this, ignore this email: your password stays the same.${SIGN_OFF}`,
    html: layout({
      origin: origin(link),
      preview: 'Choose a new password. The link works for 30 minutes.',
      label: 'Password',
      heading: 'Reset your password',
      body:
        paragraph(`Hello ${name},`) +
        paragraph('We received a request to reset your password. Choose a new one with the button below.') +
        button('Reset your password', link) +
        note(
          "The link works once, for 30 minutes. If you didn't ask for this, ignore this email: your password stays the same.",
        ) +
        fallbackLink(link),
    }),
  };
}

// M19 T8 (J16): the code that confirms a new e-mail, sent to the new address and, for someone without a password, another
// to the old one; then the note the old address gets. From the school's name for its students.
export function emailCodeEmail(mail: Recipient & { code: string; newEmail: string; school?: School }): MailSend {
  const asks =
    mail.to === mail.newEmail
      ? 'Use this code to make this your e-mail:'
      : `You asked to sign in with ${mail.newEmail} instead of this e-mail. Use this code to agree:`;
  const unasked = "If you didn't ask for this, ignore this e-mail: nothing changes without the code.";
  return {
    to: mail.to,
    ...(mail.school && { fromName: mail.school.name }),
    subject: `${mail.code} is your code to change your e-mail`,
    text:
      `Hello ${mail.name},\n\n${asks}\n\n    ${mail.code}\n\nType it on your Profile page. It works for 10 minutes.\n\n` +
      `Back to Profile: ${mail.link}\n\n${unasked}${endOf(mail.school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: `Your code is ${mail.code}. It works for 10 minutes.`,
      label: 'E-mail',
      heading: 'Change your e-mail',
      school: mail.school,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(asks) +
        codeBox('Your code', mail.code, 'It works for 10 minutes.') +
        button('Back to Profile', mail.link) +
        note(unasked) +
        fallbackLink(mail.link),
    }),
  };
}

// M19 T8 (WSP-17): the link a school sends to a student's new address, and what both addresses are told once the
// records have moved (`movedTo`, half hidden, for the old one).
export function moveEmail(mail: Recipient & { school: School }): MailSend {
  const { name } = mail.school;
  const asks = `${name} asks to move ${mail.name} to this e-mail: the records there, and signing in.`;
  const unasked = `If you don't know ${name}, ignore this e-mail: nothing moves without the button.`;
  return {
    to: mail.to,
    fromName: name,
    subject: subjectOf(`Use this e-mail at ${name}?`),
    text: `Hello ${mail.name},\n\n${asks}\n\nUse this e-mail: ${mail.link}\n\nThe link works for 7 days. ${unasked}${signedBy(mail.school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: 'Confirm that this is your e-mail. The link works for 7 days.',
      label: 'Your new e-mail',
      heading: `Use this e-mail at ${name}?`,
      school: mail.school,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(asks) +
        button('Use this e-mail', mail.link) +
        note(`The link works for 7 days. ${unasked}`) +
        fallbackLink(mail.link),
    }),
  };
}

export function recordsMovedEmail(mail: Recipient & { school: School; movedTo: string | null }): MailSend {
  const { name } = mail.school;
  const said = mail.movedTo
    ? `Your records at ${name} now belong to ${mail.movedTo}. Sign in there with that e-mail.`
    : `Your records at ${name} are here now. Sign in with this e-mail.`;
  const unasked = `If this is a mistake, tell ${name} at once.`;
  return {
    to: mail.to,
    fromName: name,
    subject: subjectOf(
      mail.movedTo ? `You were moved to another e-mail at ${name}` : `Your records at ${name} are here`,
    ),
    text: `Hello ${mail.name},\n\n${said}\n\nSign in: ${mail.link}\n\n${unasked}${signedBy(mail.school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: 'Your records',
      heading: mail.movedTo ? 'Moved to another e-mail' : 'Your records are here',
      school: mail.school,
      body: paragraph(`Hello ${mail.name},`) + paragraph(said) + button('Sign in', mail.link) + note(unasked),
    }),
  };
}

// M19 T9 (WSP-18, J8): the owner is told that their workspace is to pass to someone else, with the one button that stops
// it; and whoever asked is told when it was stopped.
export function transferAskedEmail(
  mail: Recipient & { workspace: string; newOwner: string; readyAt: Date; reason: string },
): MailSend {
  const day = dateFormat.format(mail.readyAt);
  const asked = `We were asked to pass ${mail.workspace} to ${mail.newOwner}. It can happen from ${day}.`;
  const why = `The reason given: ${mail.reason}`;
  const keep = 'If you are still its owner and want to stay so, press the button. Nothing changes then.';
  return {
    to: mail.to,
    subject: subjectOf(`${mail.workspace} is to pass to ${mail.newOwner}`),
    text: `Hello ${mail.name},\n\n${asked}\n\n${why}\n\n${keep}\n\nKeep my workspace: ${mail.link}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: asked,
      label: 'Your workspace',
      heading: `Is ${mail.workspace} still yours?`,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(asked) +
        paragraph(why) +
        paragraph(keep) +
        button('Keep my workspace', mail.link) +
        fallbackLink(mail.link),
    }),
  };
}

export function transferStoppedEmail(mail: Recipient & { workspace: string }): MailSend {
  const said = `The owner of ${mail.workspace} pressed "Keep my workspace". The transfer is cancelled and nothing has changed.`;
  return {
    to: mail.to,
    subject: subjectOf(`${mail.workspace} stays with its owner`),
    text: `Hello ${mail.name},\n\n${said}\n\nOpen it: ${mail.link}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: 'Platform',
      heading: 'The owner keeps it',
      body: paragraph(`Hello ${mail.name},`) + paragraph(said) + button('Open the workspace', mail.link),
    }),
  };
}

export function emailChangedEmail(mail: Recipient & { newEmail: string; school?: School }): MailSend {
  const now = `You now sign in with ${mail.newEmail}. This address no longer works for signing in.`;
  const unasked = `If you didn't do this, tell ${mail.school?.name ?? 'whoever runs your workspace'} at once.`;
  return {
    to: mail.to,
    ...(mail.school && { fromName: mail.school.name }),
    subject: 'Your e-mail was changed',
    text: `Hello ${mail.name},\n\n${now}\n\n${unasked}${endOf(mail.school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: now,
      label: 'E-mail',
      heading: 'Your e-mail was changed',
      school: mail.school,
      body: paragraph(`Hello ${mail.name},`) + paragraph(now) + note(unasked),
    }),
  };
}

const dateTimeFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

// M19 T7b (LRN-02): the code a student signs in with at their workspace's address. It comes from the workspace's name
// and shows its building; the code is in the subject too, so a phone's notification shows it. Nobody's name is in it:
// someone new gives theirs only after the code.
export function learnerCodeEmail(mail: { to: string; code: string; school: School; link: string }): MailSend {
  const { name } = mail.school;
  return {
    to: mail.to,
    fromName: name,
    subject: subjectOf(`${mail.code} is your code for ${name}`),
    text:
      `Hello,\n\nYour code to sign in to ${name} is:\n\n    ${mail.code}\n\n` +
      `Type it on the sign-in page. It works for 10 minutes.\n\nBack to sign-in: ${mail.link}\n\n` +
      `If you didn't ask for it, ignore this e-mail: nobody can sign in without the code.${signedBy(mail.school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: `Your code is ${mail.code}. It works for 10 minutes.`,
      label: 'Sign-in code',
      heading: `Sign in to ${name}`,
      school: mail.school,
      body:
        paragraph('Hello,') +
        paragraph('Here is your code. Type it on the sign-in page.') +
        codeBox('Your code', mail.code, 'It works for 10 minutes.') +
        button('Back to sign-in', mail.link) +
        note("If you didn't ask for it, ignore this e-mail: nobody can sign in without the code.") +
        fallbackLink(mail.link),
    }),
  };
}

// M19 T7b (§8.8, J9): a student added to a workspace. It comes from the school's name and points to its address, where
// they sign in with a code sent to this e-mail: there is no password to choose, and nothing in it expires.
export function studentInvitationEmail(mail: Recipient & { school: School; inviter: string | null }): MailSend {
  const { name } = mail.school;
  const added = mail.inviter ? `${mail.inviter} added you to ${name}` : `You were added to ${name}`;
  const how = 'To sign in, type this e-mail on the sign-in page: we send you a 6-digit code. There is no password.';
  return {
    to: mail.to,
    fromName: name,
    subject: subjectOf(`You were added to ${name}`),
    text: `Hello ${mail.name},\n\n${added}. ${how}\n\nSign in: ${mail.link}${signedBy(mail.school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: 'Sign in with a code sent to this e-mail.',
      label: 'Invitation',
      heading: name,
      school: mail.school,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(`${added}.`) +
        paragraph(how) +
        button('Sign in', mail.link) +
        fallbackLink(mail.link),
    }),
  };
}

// M20 (SMP-06, SMP-14): a course's announcement to its active students, or with no course a notice of the workspace to
// its students, from the workspace. The body is the editor's document: rendered for the HTML part, its words only for
// the text part.
export function announcementEmail(
  mail: Recipient & { school: School; course: string | null; author: string; title: string; body: RichTextDoc },
): MailSend {
  const posted = mail.course ? `${mail.author} posted in ${mail.course}:` : `${mail.author} posted a notice:`;
  const open = mail.course ? 'Open the course' : 'Open the notice';
  return {
    to: mail.to,
    fromName: mail.school.name,
    subject: subjectOf(`${mail.course ?? mail.school.name}: ${mail.title}`),
    text:
      `Hello ${mail.name},\n\n${posted}\n\n${mail.title}\n${plainText(mail.body)}\n\n${open}: ${mail.link}` +
      `${signedBy(mail.school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: plainText(mail.body).slice(0, 140),
      label: mail.course ? 'Announcement' : 'Notice',
      heading: mail.title,
      school: mail.school,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(posted) +
        `<div style="margin:0 0 14px">${renderRichText(mail.body)}</div>` +
        button(open, mail.link) +
        fallbackLink(mail.link),
    }),
  };
}

// M20b (TST-02): a test given to a student by name, by a group or to everyone, from the workspace. `when` is already in
// words ("Sunday 10 Jan, 10:00 AM to 1:00 PM").
export function testGivenEmail(mail: Recipient & { school: School; test: string; when: string }): MailSend {
  const line = `${mail.test} is on ${mail.when}.`;
  return {
    to: mail.to,
    fromName: mail.school.name,
    subject: subjectOf(`${mail.school.name}: ${mail.test}`),
    text: `Hello ${mail.name},\n\n${line}\n\nOpen the test: ${mail.link}` + `${signedBy(mail.school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: line,
      label: 'Test',
      heading: mail.test,
      school: mail.school,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(line) +
        button('Open the test', mail.link) +
        fallbackLink(mail.link),
    }),
  };
}

// M23 (INS-06): a reminder carries the link that stops them, and for a mailbox's own Unsubscribe the address it asks.
type Reminder = Recipient & { school: School; stop: string; unsubscribe: string };

// M20b (TST-08): the evening before a test, to everyone who can take it. `at` is already in words ("10:00 AM").
export function testTomorrowEmail(mail: Reminder & { test: string; at: string }): MailSend {
  const line = `Tomorrow at ${mail.at}: ${mail.test}.`;
  const advice = 'Sign in once today on the phone or computer you will use, so you do not wait for a code tomorrow.';
  return {
    to: mail.to,
    fromName: mail.school.name,
    unsubscribe: mail.unsubscribe,
    subject: subjectOf(`${mail.school.name}: ${mail.test} is tomorrow`),
    text:
      `Hello ${mail.name},\n\n${line}\n\n${advice}\n\nOpen the test: ${mail.link}` +
      `\n\n${stopLabel(mail.school)}: ${mail.stop}` +
      `${signedBy(mail.school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: `${line} ${advice}`,
      label: 'Test tomorrow',
      heading: mail.test,
      school: mail.school,
      stop: mail.stop,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(line) +
        paragraph(advice) +
        button('Open the test', mail.link) +
        fallbackLink(mail.link),
    }),
  };
}

// M23 (INS-06): the morning e-mail of a run: its classes and tests of the day, each with its time and its link.
export function dayEmail(
  mail: Reminder & { run: string; items: { when: string; what: string; title: string; href: string }[] },
): MailSend {
  const heading = `Today in ${mail.run}`;
  const cell = `padding:12px 0;border-top:1px solid ${HAIRLINE};vertical-align:top`;
  const rows = mail.items.map(
    ({ when, what, title, href }) =>
      `<tr><td style="${cell};width:128px;padding-right:12px;color:${INK}">${escapeHtml(when)}</td>` +
      `<td style="${cell}"><a href="${escapeHtml(href)}" style="font-weight:600;color:${INK};text-decoration:underline">${escapeHtml(title)}</a>` +
      `<br><span style="font-size:13px;${MUTED}">${escapeHtml(what)}</span></td></tr>`,
  );
  return {
    to: mail.to,
    fromName: mail.school.name,
    unsubscribe: mail.unsubscribe,
    subject: subjectOf(heading),
    text:
      `Hello ${mail.name},\n\n${heading}:\n\n` +
      mail.items.map(({ when, what, title, href }) => `${when} · ${title} (${what})\n${href}`).join('\n\n') +
      `\n\n${stopLabel(mail.school)}: ${mail.stop}` +
      `${signedBy(mail.school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: mail.items.map(({ when, title }) => `${when} · ${title}`).join(', '),
      label: 'Today',
      heading,
      school: mail.school,
      stop: mail.stop,
      body:
        paragraph(`Hello ${mail.name},`) +
        `<table ${TABLE} style="margin:4px 0 0;border-bottom:1px solid ${HAIRLINE}">${rows.join('')}</table>` +
        button('Open the course', mail.link),
    }),
  };
}

// TP-03: the one-time code a guest confirms. It is in the subject too, so a phone's notification shows it.
export function guestCodeEmail(mail: {
  to: string;
  name: string;
  code: string;
  test: string;
  link: string;
  school?: School;
}): MailSend {
  const school = voiceOf(mail.school);
  return {
    to: mail.to,
    ...(school && { fromName: school.name }),
    subject: `${mail.code} is your code for ${mail.test}`,
    text:
      `Hello ${mail.name},\n\nYour code for “${mail.test}” is:\n\n    ${mail.code}\n\n` +
      `Type it on the test's page to continue. It works for 10 minutes.\n\nBack to the test: ${mail.link}\n\n` +
      `If you didn't ask for this, ignore this email.${endOf(school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: `Your code is ${mail.code}. It works for 10 minutes.`,
      label: 'Sign-in code',
      heading: mail.test,
      school,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph("Here is your code. Type it on the test's page to continue.") +
        codeBox('Your code', mail.code, 'It works for 10 minutes.') +
        button('Back to the test', mail.link) +
        note("If you didn't ask for this, ignore this email.") +
        fallbackLink(mail.link),
    }),
  };
}

// TP-01: an invitation to a test, sent by its owner to a list of addresses.
export function testInvitationEmail(mail: {
  to: string;
  test: string;
  from: string;
  opensAt: Date;
  closesAt: Date;
  link: string;
  school?: School;
}): MailSend {
  const opens = `${dateTimeFormat.format(mail.opensAt)} IST`;
  const closes = `${dateTimeFormat.format(mail.closesAt)} IST`;
  const school = voiceOf(mail.school);
  const where = school ? '' : ` on ${BRAND.product}`;
  return {
    to: mail.to,
    ...(school && { fromName: school.name }),
    subject: `You are invited: ${mail.test}`,
    text:
      `Hello,\n\n${mail.from} has invited you to take “${mail.test}”${where}.\n\n` +
      `Opens: ${opens}\nCloses: ${closes}\n\nOpen the test: ${mail.link}\n\n` +
      `You'll be asked to sign in, or to register with this email address if you're new.${endOf(school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: `${mail.from} invited you. Opens ${opens}.`,
      label: 'Test invitation',
      heading: mail.test,
      school,
      body:
        paragraph('Hello,') +
        paragraph(`${mail.from} has invited you to take this test${where}.`) +
        facts([
          ['Opens', opens],
          ['Closes', closes],
        ]) +
        button('Open the test', mail.link) +
        note("You'll be asked to sign in, or to register with this email address if you're new.") +
        fallbackLink(mail.link),
    }),
  };
}

const dayFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const shortDayFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const clockFormat = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
// 20261028T103000Z, as Google Calendar's link takes it.
const calendarStamp = (date: Date) =>
  date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

function calendarLinks(event: { title: string; start: Date; end: Date; details: string; location: string }) {
  const google = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${calendarStamp(event.start)}/${calendarStamp(event.end)}`,
    details: event.details,
    location: event.location,
  });
  const outlook = new URLSearchParams({
    path: '/calendar/action/compose',
    rru: 'addevent',
    subject: event.title,
    startdt: event.start.toISOString(),
    enddt: event.end.toISOString(),
    body: event.details,
    location: event.location,
  });
  return {
    google: `https://calendar.google.com/calendar/render?${google}`,
    outlook: `https://outlook.live.com/calendar/0/deeplink/compose?${outlook}`,
  };
}

// The LMS's outline button.
const calendarButton = (label: string, href: string) =>
  `<a href="${escapeHtml(href)}" style="display:inline-block;margin:0 4px 8px;padding:7px 14px;border:1px solid #e0d0c2;border-radius:999px;background:${CARD};font-size:13px;font-weight:500;line-height:18px;color:${INK};text-decoration:none">${escapeHtml(label)}</a>`;

// M03c T4: a meeting's invitation, its update or its cancellation, with the calendar file. T14 (decision 9):
// everyone's link is their own and opens the meeting with the passcode, no account needed; signed in to the LMS, a
// member's opens it as them. A meeting from before passcodes has none (A-220).
export function meetingEmail(mail: {
  to: string;
  name: string | null;
  method: 'REQUEST' | 'CANCEL';
  changed: boolean;
  title: string;
  start: Date;
  end: Date;
  hosts: string[];
  invitedBy: string;
  link: string;
  guest: boolean;
  passcode: string | null;
  ics: string;
  school?: School;
}): MailSend {
  const school = voiceOf(mail.school);
  const day = dayFormat.format(mail.start);
  const time = `${clockFormat.format(mail.start)} – ${clockFormat.format(mail.end)} IST`;
  const short = `${shortDayFormat.format(mail.start)}, ${clockFormat.format(mail.start)} IST`;
  const hello = mail.name ? `Hello ${mail.name},` : 'Hello,';
  const calendar = { method: mail.method, content: mail.ics };
  // MailSend allows 200 characters; a 160-character title leaves no room for the date.
  const subject = (label: string) => {
    const full = `${label}: ${mail.title} · ${short}`;
    return full.length <= 200 ? full : `${label}: ${mail.title}`;
  };

  if (mail.method === 'CANCEL') {
    const message = `“${mail.title}” has been cancelled, or you are no longer on its guest list. There is nothing you need to do.`;
    return {
      to: mail.to,
      ...(school && { fromName: school.name }),
      subject: subject('Cancelled'),
      text: `${hello}\n\n${message}\n\nMeeting: ${mail.title}\nWhen: ${day}, ${time}${endOf(school)}`,
      html: layout({
        origin: origin(mail.link),
        preview: `${mail.title} on ${short} is cancelled.`,
        label: 'Meeting',
        heading: mail.title,
        school,
        body:
          // The LMS's status badge: a dot and coloured text, no fill.
          `<p style="margin:-8px 0 16px;font-size:13px;font-weight:500;color:${DESTRUCTIVE}">` +
          `<span style="display:inline-block;width:6px;height:6px;margin:0 6px 1px 0;border-radius:3px;background:${DESTRUCTIVE};vertical-align:middle"></span>Cancelled</p>` +
          paragraph(hello) +
          paragraph(message) +
          facts([['When', `${day}\n${time}`]]),
      }),
      calendar,
    };
  }

  const intro = mail.changed
    ? `${mail.invitedBy} has updated this meeting. Here are the latest details.`
    : `${mail.invitedBy} has invited you to a meeting.`;
  const howToJoin = mail.guest
    ? 'No account or app is needed: the meeting opens in your web browser. Click Join meeting a few minutes before it starts.'
    : `Click Join meeting a few minutes before it starts. If you are signed in${school ? '' : ` to ${BRAND.product}`}, it takes you straight in.`;
  const passcodeHint = mail.guest
    ? 'You will be asked for this code and your name when you join.'
    : 'If you are asked for a passcode, type this code.';
  const details = `Join the meeting: ${mail.link}${mail.passcode ? `\nPasscode: ${mail.passcode}` : ''}`;
  const links = calendarLinks({ title: mail.title, start: mail.start, end: mail.end, details, location: mail.link });
  const personal = 'This link is personal to you, so please do not forward this email.';

  return {
    to: mail.to,
    ...(school && { fromName: school.name }),
    subject: subject(mail.changed ? 'Updated invitation' : 'Invitation'),
    text:
      `${hello}\n\n${intro}\n\n${mail.title}\nWhen: ${day}, ${time}\nHosts: ${mail.hosts.join(', ')}\n` +
      (mail.passcode ? `Passcode: ${mail.passcode}\n` : '') +
      `\nJoin the meeting: ${mail.link}\n\n${howToJoin}\n\n` +
      `To add it to your calendar, open the invite.ics file attached to this email.\n\n${personal}${endOf(school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: `${mail.invitedBy} ${mail.changed ? 'updated' : 'invited you to'} a meeting on ${short}.`,
      label: mail.changed ? 'Updated invitation' : 'Meeting invitation',
      heading: mail.title,
      school,
      body:
        paragraph(hello) +
        paragraph(intro) +
        facts([
          ['When', `${day}\n${time}`],
          ['Hosts', mail.hosts.join(', ')],
        ]) +
        (mail.passcode ? codeBox('Meeting passcode', mail.passcode, passcodeHint) : '') +
        button('Join meeting', mail.link) +
        paragraph(howToJoin, `text-align:center;font-size:13px;${MUTED}`) +
        `<p style="margin:24px 0 10px;padding-top:20px;border-top:1px solid ${HAIRLINE};text-align:center;${LABEL};${MUTED}">Add to your calendar</p>` +
        `<p style="margin:0;text-align:center">${calendarButton('Google Calendar', links.google)}${calendarButton('Outlook', links.outlook)}</p>` +
        paragraph(
          'Apple Calendar or another app: open the invite.ics file attached to this email.',
          `margin:6px 0 0;text-align:center;font-size:12px;${MUTED}`,
        ) +
        paragraph(personal, `margin:20px 0 0;text-align:center;font-size:12px;${MUTED}`) +
        fallbackLink(mail.link),
    }),
    calendar,
  };
}

export type CoursePlanMail = {
  to: string;
  name: string;
  courseHref: string;
  // M20: null for a course made by New course.
  courseCode: string | null;
  courseTitle: string;
  // T-P-Pj: theory, practice and project credits ("3-0-1").
  credits: string;
  calendar: { date: Date; topic: string; cos: string[] }[];
  modules: { title: string; hours: string | null; topics: string; practicals: string[] }[];
  projects: string[];
  textbooks: string[];
  references: string[];
  syllabusPdfHref: string | null;
  objectives: string[];
  cos: { code: string; statement: string; bloomLevels: string[] }[];
  // The outcomes of the class's programme, by name.
  outcomes: { code: string; title: string }[];
  school?: School;
};

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const H2 = `font-size:15px;font-weight:600;margin:30px 0 10px;padding-top:20px;border-top:1px solid ${HAIRLINE};color:${INK}`;
const H3 = `font-size:14px;font-weight:600;margin:16px 0 4px;color:${INK}`;
const CELL = `padding:9px 10px 9px 0;border-bottom:1px solid ${HAIRLINE};text-align:left;vertical-align:top;font-size:13px`;
const HEAD = `${CELL};${LABEL};${MUTED}`;

function table(headers: string[], rows: string[][]): string {
  if (rows.length === 0) return `<p style="${MUTED}">None yet.</p>`;
  const tr = (cells: string[], style: string, tag: string) =>
    `<tr>${cells.map((cell) => `<${tag} style="${style}">${escapeHtml(cell)}</${tag}>`).join('')}</tr>`;
  return (
    '<table role="presentation" style="width:100%;border-collapse:collapse">' +
    `<thead>${tr(headers, HEAD, 'th')}</thead><tbody>${rows.map((row) => tr(row, CELL, 'td')).join('')}</tbody></table>`
  );
}

const list = (items: readonly string[]) =>
  `<ul style="margin:4px 0;padding-left:20px">${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
const lines = (rows: string[][]) => rows.map((row) => `- ${row.join(' · ')}`).join('\n') || '- None yet.';
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const moduleHeading = (m: CoursePlanMail['modules'][number]) => `${m.title}${m.hours ? ` (${m.hours} hours)` : ''}`;

// COM-01: calendar, syllabus, objectives, course outcomes and programme outcomes, emailed to each student. Since
// M01b the syllabus is the catalogue course's modules, projects and books.
export function coursePlanEmail(mail: CoursePlanMail): MailSend {
  const course = mail.courseCode ? `${mail.courseCode} ${mail.courseTitle}` : mail.courseTitle;
  const calendar = mail.calendar.map((row) => [dateFormat.format(row.date), row.topic, row.cos.join(', ') || '–']);
  const cos = mail.cos.map((co) => [co.code, co.statement, co.bloomLevels.map(capital).join(', ') || '–']);
  const outcomes = mail.outcomes.map((o) => [o.code, o.title]);
  const objectives = mail.objectives.map((objective, i) => [String(i + 1), objective]);
  const intro = `Your teacher has published the course plan for ${course} (credits ${mail.credits}). It lists every session in order, the syllabus and what you will be able to do by the end of the course.`;
  const hasSyllabus = mail.modules.length > 0 || mail.projects.length > 0;

  const syllabusText = [
    ...mail.modules.map((m) =>
      [moduleHeading(m), m.topics, ...m.practicals.map((p) => `  Practical: ${p}`)].filter(Boolean).join('\n'),
    ),
    ...(mail.projects.length ? [`Projects:\n${mail.projects.map((p) => `  - ${p}`).join('\n')}`] : []),
    ...(mail.textbooks.length ? [`Textbooks:\n${mail.textbooks.map((b) => `  - ${b}`).join('\n')}`] : []),
    ...(mail.references.length ? [`References:\n${mail.references.map((b) => `  - ${b}`).join('\n')}`] : []),
  ].join('\n\n');
  const syllabusHtml =
    mail.modules
      .map(
        (m) =>
          `<h3 style="${H3}">${escapeHtml(moduleHeading(m))}</h3>` +
          (m.topics ? `<p style="margin:0;white-space:pre-line">${escapeHtml(m.topics)}</p>` : '') +
          (m.practicals.length ? `<p style="margin:8px 0 0;${MUTED}">Practicals</p>${list(m.practicals)}` : ''),
      )
      .join('') +
    (mail.projects.length ? `<h3 style="${H3}">Projects</h3>${list(mail.projects)}` : '') +
    (mail.textbooks.length ? `<h3 style="${H3}">Textbooks</h3>${list(mail.textbooks)}` : '') +
    (mail.references.length ? `<h3 style="${H3}">References</h3>${list(mail.references)}` : '');

  const text = [
    `Hello ${mail.name},`,
    intro,
    `COURSE CALENDAR\n${lines(calendar)}`,
    `SYLLABUS\n${syllabusText || 'Not added yet.'}${mail.syllabusPdfHref ? `\nPDF: ${mail.syllabusPdfHref}` : ''}`,
    `COURSE OBJECTIVES\n${lines(objectives)}`,
    `COURSE OUTCOMES\n${lines(cos)}`,
    `PROGRAM OUTCOMES\n${lines(outcomes)}`,
    `Open the course: ${mail.courseHref}`,
  ].join('\n\n');

  const school = voiceOf(mail.school);
  const html = layout({
    origin: origin(mail.courseHref),
    preview: `The course plan for ${course} is ready.`,
    label: 'Course plan',
    heading: course,
    school,
    body:
      paragraph(`Hello ${mail.name},`) +
      paragraph(intro) +
      button('Open the course', mail.courseHref) +
      `<h2 style="${H2}">Course calendar</h2>${table(['Date', 'Topic', 'Outcomes'], calendar)}` +
      `<h2 style="${H2}">Syllabus</h2>${hasSyllabus || mail.textbooks.length || mail.references.length ? syllabusHtml : `<p style="${MUTED}">Not added yet.</p>`}` +
      (mail.syllabusPdfHref
        ? `<p style="margin:14px 0 0"><a href="${escapeHtml(mail.syllabusPdfHref)}" style="color:${PRIMARY};font-weight:500;text-decoration:underline">Download the syllabus (PDF)</a></p>`
        : '') +
      `<h2 style="${H2}">Course objectives</h2>${table(['#', 'Objective'], objectives)}` +
      `<h2 style="${H2}">Course outcomes</h2>${table(['Code', 'By the end you can', 'Bloom level'], cos)}` +
      `<h2 style="${H2}">Program outcomes</h2>${table(['Code', 'Outcome'], outcomes)}`,
  });

  return {
    to: mail.to,
    ...(school && { fromName: school.name }),
    subject: `Course plan: ${course}`,
    text: `${text}${endOf(school)}`,
    html,
  };
}

// M21 (STO-06): the receipt of a purchase, sent once its tax invoice is ready. `amount` is already in words
// ("₹499"); the link opens the purchase, where the invoice is downloaded by whoever paid.
export function receiptEmail(
  mail: Recipient & { title: string; school: string; amount: string; ref: string; invoice: string; on: string },
): MailSend {
  const said = `You paid ${mail.amount} for ${mail.title}, from ${mail.school}. It is yours now.`;
  return {
    to: mail.to,
    subject: `Your receipt for ${mail.title}`,
    text: `Hello ${mail.name},\n\n${said}\n\nOrder: ${mail.ref}\nTax invoice: ${mail.invoice}, ${mail.on}\nSold by ${BRAND.legal}\n\nYour purchase and its invoice: ${mail.link}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: 'Receipt',
      heading: `You paid ${mail.amount}`,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(said) +
        facts([
          ['Order', mail.ref],
          ['Tax invoice', `${mail.invoice}, ${mail.on}`],
          ['Sold by', BRAND.legal],
        ]) +
        button('Open your purchase', mail.link),
    }),
  };
}

// M21 (STO-12): a learner finished a course where the workspace sells, and its certificate is made. The link opens
// the course there, where it is downloaded.
export function certificateEmail(mail: Recipient & { title: string; school: School; on: string }): MailSend {
  const said = `You finished ${mail.title}, from ${mail.school.name}, on ${mail.on}. Well done. Your certificate is ready to download.`;
  const school = voiceOf(mail.school);
  return {
    to: mail.to,
    ...(school && { fromName: school.name }),
    subject: `Your certificate for ${mail.title} is ready`,
    text: `Hello ${mail.name},\n\n${said}\n\nAnyone can check it with the code printed on it.\n\nDownload it: ${mail.link}${endOf(school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: 'Certificate',
      heading: 'Your certificate is ready',
      school,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(said) +
        paragraph('Anyone can check it with the code printed on it.') +
        button('Download your certificate', mail.link),
    }),
  };
}

// M21 (STO-09): the gateway has sent a refund, and its credit note is ready. The money takes some working days to
// arrive.
export function refundEmail(
  mail: Recipient & { title: string; school: string; amount: string; ref: string; note: string; on: string },
): MailSend {
  const said = `${mail.amount} for ${mail.title}, from ${mail.school}, has been paid back to you. It reaches you in 5 to 7 working days, the way you paid.`;
  return {
    to: mail.to,
    subject: `Your refund of ${mail.amount} is done`,
    text: `Hello ${mail.name},\n\n${said}\n\nOrder: ${mail.ref}\nCredit note: ${mail.note}, ${mail.on}\n\nYour purchase and its credit note: ${mail.link}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: 'Refund',
      heading: `${mail.amount} is on its way back to you`,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(said) +
        facts([
          ['Order', mail.ref],
          ['Credit note', `${mail.note}, ${mail.on}`],
        ]) +
        button('Open your purchase', mail.link),
    }),
  };
}

// M21 (STO-09): a request for a refund that a person looked at and did not grant, with their reason.
export function refundDeclinedEmail(
  mail: Recipient & { title: string; school: string; ref: string; reason: string },
): MailSend {
  const said = `We looked at your request for a refund of ${mail.title}, from ${mail.school}, and could not give it.`;
  return {
    to: mail.to,
    subject: `About your refund request for ${mail.title}`,
    text: `Hello ${mail.name},\n\n${said}\n\nWhy: ${mail.reason}\n\nOrder: ${mail.ref}\n\nIf this is not right, write to us: ${mail.link}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: 'Refund request',
      heading: 'We could not give this refund',
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(said) +
        facts([
          ['Why', mail.reason],
          ['Order', mail.ref],
        ]) +
        button('Write to us', mail.link),
    }),
  };
}

// M21 (STO-14): the bank account payouts go to was changed. Sent to the owner, to everyone who may change it and
// to whoever did, so a change nobody meant is seen before the hold ends. Only the last four digits are said.
export function bankChangedEmail(
  mail: Recipient & { school: string; by: string; last4: string; ifsc: string; from: string },
): MailSend {
  const said = `${mail.by} changed the bank account that ${mail.school}'s payouts go to. It now ends ${mail.last4} (IFSC ${mail.ifsc}).`;
  const hold = `For your safety, payouts to the new account start on ${mail.from}. If you did not expect this, write to us before then.`;
  return {
    to: mail.to,
    subject: `The bank account for ${mail.school}'s payouts was changed`,
    text: `Hello ${mail.name},\n\n${said}\n\n${hold}\n\nSee it: ${mail.link}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: 'Bank account',
      heading: 'The payout account was changed',
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(said) +
        paragraph(hold) +
        button('See the bank account', mail.link),
    }),
  };
}

// M21 (STO-10): a payout was sent. `amount` is already in words.
export function payoutPaidEmail(
  mail: Recipient & { school: string; amount: string; bankRef: string; on: string; last4: string },
): MailSend {
  const said = `Your payout of ${mail.amount} for ${mail.school} was sent on ${mail.on}, to the account ending ${mail.last4}.`;
  return {
    to: mail.to,
    subject: `Your payout of ${mail.amount} was sent`,
    text: `Hello ${mail.name},\n\n${said}\n\nBank reference: ${mail.bankRef}\n\nYour payouts: ${mail.link}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: 'Payout',
      heading: `${mail.amount} was sent to you`,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(said) +
        facts([['Bank reference', mail.bankRef]]) +
        button('See your payouts', mail.link),
    }),
  };
}

// M21 (STO-13): a complaint about a purchase is acknowledged at once, with its number, a copy of what was written
// and the day by which it is answered. `by` is already in words ("16 Jan 2027").
export function complaintReceivedEmail(mail: Recipient & { number: string; by: string; text: string }): MailSend {
  const said = `We have received your complaint. Its number is ${mail.number}, and we reply by ${mail.by}.`;
  return {
    to: mail.to,
    subject: `Complaint ${mail.number} received`,
    text: `Hello ${mail.name},\n\n${said}\n\nWhat you wrote:\n${mail.text}\n\nHow to reach us: ${mail.link}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: 'Complaint',
      heading: 'We have your complaint',
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(said) +
        facts([
          ['Number', mail.number],
          ['Reply by', mail.by],
          ['You wrote', mail.text],
        ]) +
        button('How to reach us', mail.link),
    }),
  };
}

// M21 (STO-22, J14): someone bought a course, a test or a series for this person. `link` is where it opens, at the
// workspace's address, where they sign in with their own code or PIN.
// `name` is empty for an account that has not signed in yet: its name is theirs to give.
export function giftEmail(mail: Recipient & { giver: string; title: string; school: School }): MailSend {
  const hello = mail.name ? `Hello ${mail.name},` : 'Hello,';
  const said = `${mail.giver} gave you ${mail.title}, from ${mail.school.name}. It is yours to learn from now.`;
  const how = 'Sign in with this e-mail address: we send you a code, and it opens.';
  const school = voiceOf(mail.school);
  return {
    to: mail.to,
    ...(school && { fromName: school.name }),
    subject: `${mail.giver} gave you ${mail.title}`,
    text: `${hello}\n\n${said}\n\n${how}\n${mail.link}${endOf(school)}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: mail.school.name,
      heading: `${mail.title} is yours`,
      school,
      body: paragraph(hello) + paragraph(said) + paragraph(how) + button('Open it', mail.link),
    }),
  };
}

// M21 (STO-21, J13): a report of a page, to the superadmin at once, for the kinds the law counts in hours. `by` is
// already in words.
export function reportReceivedEmail(
  mail: Recipient & { number: string; kind: string; page: string; school: string; by: string; text: string },
): MailSend {
  const said = `A page of ${mail.school} was reported: ${mail.kind}. Act on it by ${mail.by}.`;
  return {
    to: mail.to,
    subject: `Report ${mail.number}: act by ${mail.by}`,
    text: `Hello ${mail.name},\n\n${said}\n\nPage: ${mail.page}\n\nWhat was written:\n${mail.text}\n\nOpen it: ${mail.link}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: 'Report',
      heading: `Act by ${mail.by}`,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(said) +
        facts([
          ['Number', mail.number],
          ['Page', mail.page],
          ['What was written', mail.text],
        ]) +
        button('Open the report', mail.link),
    }),
  };
}

// M21 (STO-21, §8.7): the workspace's owner is told what the platform took out of sight, why, and how to answer.
export function takenDownEmail(
  mail: Recipient & { school: string; what: 'lesson' | 'page'; title: string; reason: string },
): MailSend {
  const said =
    mail.what === 'lesson'
      ? `We have hidden the lesson “${mail.title}” in ${mail.school}. Nobody is shown it now. Everything else is as it was.`
      : `We have taken “${mail.title}” of ${mail.school} off sale. Its students keep what they bought. Everything else is as it was.`;
  const after = 'If this is not right, write to us and say why. We look at every answer.';
  return {
    to: mail.to,
    subject: mail.what === 'lesson' ? `A lesson was hidden: ${mail.title}` : `Taken off sale: ${mail.title}`,
    text: `Hello ${mail.name},\n\n${said}\n\nWhy: ${mail.reason}\n\n${after}\n${mail.link}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: 'Aaksharkul support',
      heading: mail.what === 'lesson' ? 'A lesson was hidden' : 'A page was taken off sale',
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(said) +
        facts([['Why', mail.reason]]) +
        paragraph(after) +
        button('Write to us', mail.link),
    }),
  };
}

// M21 (J12): the superadmin's answer to a complaint or a report, to whoever made it. `settled` says whether this
// answer closes it or more follows.
export function complaintReplyEmail(mail: Recipient & { number: string; reply: string; settled: boolean }): MailSend {
  const said = mail.settled
    ? `We have answered your complaint ${mail.number} and closed it.`
    : `We have an answer on your complaint ${mail.number}. We are still working on it.`;
  const after = mail.settled
    ? 'If this does not settle it, write to our grievance officer.'
    : 'You need not write again: we will e-mail you when it is settled.';
  return {
    to: mail.to,
    subject: `About your complaint ${mail.number}`,
    text: `Hello ${mail.name},\n\n${said}\n\nOur answer:\n${mail.reply}\n\n${after}\nHow to reach us: ${mail.link}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: 'Complaint',
      heading: mail.settled ? 'Your complaint is answered' : 'An answer on your complaint',
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(said) +
        facts([
          ['Number', mail.number],
          ['Our answer', mail.reply],
        ]) +
        paragraph(after) +
        button('How to reach us', mail.link),
    }),
  };
}

// M25 (SIT-01, SIT-02): a note about a workspace's own domain or the add-on it comes with, to its Owner or to the
// platform's own people: what happened, what follows from it, and where to look.
export function siteEmail(
  mail: Recipient & { subject: string; heading: string; said: string; then?: string; button: string },
): MailSend {
  const { said, then } = mail;
  return {
    to: mail.to,
    subject: subjectOf(mail.subject),
    text: `Hello ${mail.name},\n\n${said}${then ? `\n\n${then}` : ''}\n\n${mail.button}: ${mail.link}${SIGN_OFF}`,
    html: layout({
      origin: origin(mail.link),
      preview: said,
      label: 'Own domain',
      heading: mail.heading,
      body:
        paragraph(`Hello ${mail.name},`) +
        paragraph(said) +
        (then ? paragraph(then) : '') +
        button(mail.button, mail.link),
    }),
  };
}
