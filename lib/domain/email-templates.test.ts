import { describe, expect, it } from 'vitest';
import {
  accountExistsEmail,
  addedEmail,
  announcementEmail,
  bankChangedEmail,
  certificateEmail,
  complaintReceivedEmail,
  complaintReplyEmail,
  coursePlanEmail,
  guestCodeEmail,
  invitationEmail,
  meetingEmail,
  payoutPaidEmail,
  receiptEmail,
  reportReceivedEmail,
  takenDownEmail,
  refundDeclinedEmail,
  refundEmail,
  resetEmail,
  learnerCodeEmail,
  emailChangedEmail,
  emailCodeEmail,
  moveEmail,
  recordsMovedEmail,
  schoolLook,
  signupCodeEmail,
  deviceCodeEmail,
  giftEmail,
  studentInvitationEmail,
  testGivenEmail,
  testInvitationEmail,
} from '@/lib/domain/email-templates';

describe('email templates', () => {
  it('escapes every interpolated value in the HTML part', () => {
    const mail = resetEmail({
      to: 'asha@example.org',
      name: '<script>alert(1)</script>',
      link: 'http://localhost:3000/reset-password?token=a"b&c',
    });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&#60;script&#62;alert(1)&#60;/script&#62;');
    expect(mail.html).toContain('href="http://localhost:3000/reset-password?token=a&#34;b&#38;c"');
    expect(mail.text).toContain('Reset your password: http://localhost:3000/reset-password?token=a"b&c');
  });

  it('invites to the workspace by name, from whoever added the person (M19, J3)', () => {
    const link = 'http://x/reset-password?token=t';
    const mail = invitationEmail({
      to: 'ravi@example.org',
      name: 'Ravi',
      link,
      workspace: "Asha's Physics",
      inviter: 'Asha',
    });
    expect(mail).toMatchObject({ to: 'ravi@example.org', subject: "Asha invited you to Asha's Physics on Aaksharkul" });
    expect(mail.html).toContain('src="http://x/brand/logo-email.png"');
    expect(mail.html).toContain('Asha&#39;s Physics');
    expect(mail.text).toContain('Hello Ravi,');
    expect(mail.text).toContain('Accept the invitation: http://x/reset-password?token=t');
    const unsigned = invitationEmail({ to: 'r@x.in', name: 'R', link, workspace: 'W', inviter: null });
    expect(unsigned.subject).toBe('You are invited to W on Aaksharkul');
  });

  it('tells someone with an account they were added, with a link to the workspace (M19, J3)', () => {
    const mail = addedEmail({
      to: 'ravi@example.org',
      name: 'Ravi',
      link: 'http://x/home?w=asha-physics',
      workspace: "Asha's Physics",
      inviter: 'Asha',
    });
    expect(mail.subject).toBe("You were added to Asha's Physics");
    expect(mail.text).toContain("Asha added you to Asha's Physics on Aaksharkul.");
    expect(mail.text).toContain("Open Asha's Physics: http://x/home?w=asha-physics");
    // A long workspace name and inviter still fit a mail job's subject.
    const long = invitationEmail({
      to: 'r@x.in',
      name: 'R',
      link: 'http://x/',
      workspace: 'W'.repeat(80),
      inviter: 'I'.repeat(120),
    });
    expect(long.subject.length).toBeLessThanOrEqual(200);
  });

  it("sends a student's code from their workspace, showing it, with our name only at the foot (M19 T7b)", () => {
    const mail = learnerCodeEmail({
      to: 'riya@example.com',
      code: '482913',
      school: { name: "Asha's <Physics> Classes", kind: 'individual' },
      link: 'http://asha.localhost:3000/login?otp=1',
    });
    expect(mail.fromName).toBe("Asha's <Physics> Classes");
    expect(mail.subject).toBe("482913 is your code for Asha's <Physics> Classes");
    expect(mail.html).toContain('Asha&#39;s &#60;Physics&#62; Classes');
    expect(mail.html).toContain('http://asha.localhost:3000/art/tile-individual.webp');
    expect(mail.html).not.toContain('logo-email.png');
    expect(mail.html).toContain('Powered by Aaksharkul');
    expect(mail.html).toMatch(/user-select:all">482913</);
    expect(mail.text).toContain('Back to sign-in: http://asha.localhost:3000/login?otp=1');
  });

  it("shows the workspace's own logo and where to ask, once it has set them (M20, SMP-11)", () => {
    const logo = 'http://asha.localhost:3000/api/address/logo';
    const school = schoolLook(
      {
        name: "Asha's Spoken English",
        kind: 'individual',
        brand: { logoKey: 'logos/a.png', email: 'asha@example.com', whatsapp: '+919812345678' },
      },
      logo,
    );
    expect(school).toEqual({
      name: "Asha's Spoken English",
      kind: 'individual',
      logo,
      contact: 'asha@example.com · WhatsApp +919812345678',
      ownName: false,
    });
    const mail = learnerCodeEmail({ to: 'riya@example.com', code: '482913', school, link: `${logo}?x` });
    expect(mail.html).toContain(logo);
    expect(mail.html).not.toContain('tile-individual.webp');
    expect(mail.html).toContain('Questions? asha@example.com · WhatsApp +919812345678');
    expect(schoolLook({ name: 'Plain', kind: 'institute', brand: null }, logo)).toEqual({
      name: 'Plain',
      kind: 'institute',
      logo: null,
      contact: null,
      ownName: false,
    });
  });

  it('speaks as the workspace, with the add-on, where an e-mail was in our own voice (M25, SIT-06)', () => {
    const link = 'https://learn.acme.example/t/abc';
    const school = schoolLook(
      { name: 'Acme Academy', kind: 'institute', modules: ['core', 'site'], brand: { email: 'hello@acme.example' } },
      'https://learn.acme.example/api/address/logo',
    );
    const riya = { to: 'riya@example.com', name: 'Riya' };
    const hour = { start: new Date('2027-01-10T04:30:00Z'), end: new Date('2027-01-10T05:30:00Z') };
    const meeting = {
      ...riya,
      ...hour,
      changed: false,
      title: 'Doubts before the test',
      hosts: ['Asha Rao'],
      invitedBy: 'Asha Rao',
      link,
      guest: false,
      passcode: '482913',
      ics: 'BEGIN:VCALENDAR',
    };
    const plan = {
      ...riya,
      courseHref: link,
      courseCode: null,
      courseTitle: 'Physics',
      credits: '3-0-1',
      calendar: [],
      modules: [],
      projects: [],
      textbooks: [],
      references: [],
      syllabusPdfHref: null,
      objectives: [],
      cos: [],
      outcomes: [],
    };
    const sent = (from: ReturnType<typeof schoolLook> | undefined) => {
      const by = from && { school: from };
      return [
        guestCodeEmail({ ...riya, code: '482913', test: 'Mock test 3', link, ...by }),
        testInvitationEmail({
          to: riya.to,
          test: 'Mock test 3',
          from: 'Asha Rao',
          opensAt: hour.start,
          closesAt: hour.end,
          link,
          ...by,
        }),
        meetingEmail({ ...meeting, method: 'REQUEST', ...by }),
        meetingEmail({ ...meeting, method: 'CANCEL', ...by }),
        coursePlanEmail({ ...plan, ...by }),
      ];
    };
    const earned = (from: ReturnType<typeof schoolLook>) => [
      certificateEmail({ ...riya, link, title: 'Physics', school: from, on: '3 Jan 2027' }),
      giftEmail({ ...riya, link, giver: 'Meera Das', title: 'Physics', school: from }),
    ];
    for (const mail of [...sent(school), ...earned(school)]) {
      expect(`${mail.subject} ${mail.html} ${mail.text}`).not.toMatch(/Aaksharkul|Devsomeware|Powered by/);
      expect(mail.fromName).toBe('Acme Academy');
      expect(mail.text.endsWith('\n\n—\nAcme Academy\n')).toBe(true);
      expect(mail.html).toContain('Questions? hello@acme.example');
    }
    // For a workspace without the add-on, and where none is named, each stays ours as it was.
    const plain = { ...school, ownName: false };
    for (const mail of [...sent(plain), ...sent(undefined), ...earned(plain)]) {
      expect(mail.fromName).toBeUndefined();
      expect(mail.text.endsWith('\n\n—\nAaksharkul · Devsomeware Private Limited\n')).toBe(true);
      expect(mail.html).toContain('Sent by Aaksharkul');
      expect(mail.html).not.toContain('Questions? hello@acme.example');
    }
    expect(sent(plain)[1]?.text).toContain('has invited you to take “Mock test 3” on Aaksharkul.');
    expect(sent(school)[1]?.text).toContain('has invited you to take “Mock test 3”.');
    expect(sent(plain)[2]?.text).toContain('If you are signed in to Aaksharkul, it takes you straight in.');
    expect(sent(school)[2]?.text).toContain('If you are signed in, it takes you straight in.');
  });

  it('names us nowhere in what a workspace with the own-domain add-on sends (M25, SIT-06)', () => {
    const link = 'https://learn.acme.example/login?otp=1';
    const school = schoolLook(
      {
        name: 'Acme Academy',
        kind: 'institute',
        modules: ['core', 'courses', 'site'],
        brand: { email: 'hello@acme.example' },
      },
      'https://learn.acme.example/api/address/logo',
    );
    expect(school.ownName).toBe(true);
    const code = learnerCodeEmail({ to: 'riya@example.com', code: '482913', school, link });
    const invited = studentInvitationEmail({ to: 'riya@example.com', name: 'Riya', school, inviter: null, link });
    const riya = { to: 'riya@example.com', name: 'Riya', link };
    for (const mail of [
      code,
      invited,
      testGivenEmail({ ...riya, school, test: 'Mock test 3', when: 'Sunday 10 Jan, 10:00 AM' }),
      moveEmail({ ...riya, school }),
      recordsMovedEmail({ ...riya, school, movedTo: null }),
      emailCodeEmail({ ...riya, school, code: '482913', newEmail: 'riya@example.com' }),
      emailChangedEmail({ ...riya, school, newEmail: 'riya.new@example.com' }),
    ]) {
      expect(`${mail.subject} ${mail.html} ${mail.text}`).not.toMatch(/Aaksharkul|Devsomeware|Powered by/);
      expect(mail.html).toContain('Questions? hello@acme.example');
    }
    expect(code.text.endsWith('\n\n—\nAcme Academy\n')).toBe(true);
    // The same e-mail of a workspace without the add-on names us at its foot.
    const plain = learnerCodeEmail({
      to: 'riya@example.com',
      code: '482913',
      school: { ...school, ownName: false },
      link,
    });
    expect(plain.html).toContain('Powered by Aaksharkul');
    expect(plain.text.endsWith('\n\n—\nAcme Academy · Powered by Aaksharkul\n')).toBe(true);
  });

  it('invites a student from their workspace to its address, with no password to choose (M19 T7b)', () => {
    const mail = studentInvitationEmail({
      to: 'meera@example.com',
      name: 'Meera',
      school: { name: 'Demo University', kind: 'university' },
      inviter: 'Hema Mishra',
      link: 'http://demo-university.localhost:3000/login',
    });
    expect(mail.fromName).toBe('Demo University');
    expect(mail.subject).toBe('You were added to Demo University');
    expect(mail.text).toContain('Hema Mishra added you to Demo University.');
    expect(mail.text).toContain('Sign in: http://demo-university.localhost:3000/login');
    expect(mail.text).not.toMatch(/password to choose|expires/);
    expect(mail.html).toContain('http://demo-university.localhost:3000/art/tile-university.webp');
    expect(mail.html).toContain('Powered by Aaksharkul');
  });

  it('confirms a sign-up with the code in the subject and the box, and says no account is made without it (M19, J1)', () => {
    const mail = signupCodeEmail({
      to: 'asha@example.com',
      name: 'Asha',
      code: '204816',
      link: 'http://x/signup?otp=1',
    });
    expect(mail.subject).toBe('204816 is your Aaksharkul code');
    expect(mail.html).toMatch(/user-select:all">204816</);
    expect(mail.text).toContain('Back to sign-up: http://x/signup?otp=1');
    expect(mail.text).toContain('no account is made without the code');
  });

  it('sends the code for a new browser, and tells whoever did not sign in to change their password (M19 T9, J15)', () => {
    const mail = deviceCodeEmail({
      to: 'asha@example.com',
      name: 'Asha',
      code: '730215',
      link: 'http://x/login/code?otp=1',
    });
    expect(mail.subject).toBe('730215 is your Aaksharkul sign-in code');
    expect(mail.html).toMatch(/user-select:all">730215</);
    expect(mail.text).toContain('Back to sign-in: http://x/login/code?otp=1');
    expect(mail.text).toContain('someone knows your password');
  });

  it('answers a sign-up for a registered e-mail without a code (M19, J1)', () => {
    const mail = accountExistsEmail({
      to: 'asha@example.com',
      name: 'Asha',
      link: 'http://x/login',
      resetLink: 'http://x/forgot-password',
    });
    expect(mail.subject).toBe('You already have an Aaksharkul account');
    expect(mail.text).toContain('Sign in: http://x/login');
    expect(mail.text).toContain('Reset your password: http://x/forgot-password');
    expect(mail.text).not.toMatch(/\d{6}/);
  });

  it('shows a guest their code in the highlighted box and leads the subject with it', () => {
    const mail = guestCodeEmail({ to: 'g@x.in', name: 'Gita', code: '482913', test: 'Quiz <1>', link: 'http://x/t/a' });
    expect(mail.subject).toBe('482913 is your code for Quiz <1>');
    expect(mail.html).toMatch(/user-select:all">482913</);
    expect(mail.html).toContain('Quiz &#60;1&#62;');
  });

  const meeting = {
    to: 'rao@gmail.com',
    name: 'Rao',
    changed: false,
    title: 'Review & <plan>',
    start: new Date('2026-10-28T10:30:00Z'),
    end: new Date('2026-10-28T11:30:00Z'),
    hosts: ['Dr Asha Nayak'],
    invitedBy: 'Dr Asha Nayak',
    link: 'https://lms.example.org/m/abc.def',
    guest: true,
    passcode: '123456',
    ics: 'BEGIN:VCALENDAR',
  };

  it('invites to a meeting with the time in IST, the passcode box and links to add it to a calendar', () => {
    const mail = meetingEmail({ ...meeting, method: 'REQUEST' });
    expect(mail.subject).toBe('Invitation: Review & <plan> · Wed, 28 Oct, 4:00 pm IST');
    expect(mail.calendar).toEqual({ method: 'REQUEST', content: 'BEGIN:VCALENDAR' });
    expect(mail.html).toContain('Wednesday, 28 October 2026<br>4:00 pm – 5:00 pm IST');
    expect(mail.html).toMatch(/user-select:all">123456</);
    expect(mail.html).toContain('href="https://lms.example.org/m/abc.def"');
    expect(mail.html).toContain('Review &#38; &#60;plan&#62;');
    expect(mail.html).not.toContain('<plan>');

    const google = /href="(https:\/\/calendar\.google\.com\/[^"]+)"/.exec(mail.html)?.[1].replace(/&#38;/g, '&');
    const params = new URL(google ?? 'https://x').searchParams;
    expect(params.get('text')).toBe('Review & <plan>');
    expect(params.get('dates')).toBe('20261028T103000Z/20261028T113000Z');
    expect(params.get('details')).toBe('Join the meeting: https://lms.example.org/m/abc.def\nPasscode: 123456');
    expect(mail.html).toContain('href="https://outlook.live.com/calendar/0/deeplink/compose?');

    expect(mail.text).toContain('Join the meeting: https://lms.example.org/m/abc.def');
    expect(mail.text).toContain('Passcode: 123456');
  });

  it('keeps a meeting subject within 200 characters, dropping the date for a long title', () => {
    const title = 'x'.repeat(160);
    expect(meetingEmail({ ...meeting, title, changed: true, method: 'REQUEST' }).subject).toBe(
      `Updated invitation: ${title}`,
    );
  });

  it('cancels without a join button or calendar links', () => {
    const mail = meetingEmail({ ...meeting, method: 'CANCEL' });
    expect(mail.subject).toBe('Cancelled: Review & <plan> · Wed, 28 Oct, 4:00 pm IST');
    expect(mail.calendar?.method).toBe('CANCEL');
    expect(mail.html).not.toContain('Join meeting');
    expect(mail.html).not.toContain('calendar.google.com');
    expect(mail.html).not.toContain('123456');
  });

  it('puts all five course-plan sections in both parts and escapes every value', () => {
    const mail = coursePlanEmail({
      to: 'asha@example.org',
      name: 'Asha <b>',
      courseHref: 'https://lms.example.org/courses/abc',
      courseCode: 'DEMO1535',
      courseTitle: 'Complex <Analysis>',
      credits: '3-0-1',
      calendar: [{ date: new Date('2026-10-13T18:30:00Z'), topic: 'Residues & <poles>', cos: ['CO1', 'CO2'] }],
      modules: [
        {
          title: 'Module II',
          hours: '4+0+2',
          topics: 'Residue <script>alert(1)</script>',
          practicals: ['Plot <poles>'],
        },
      ],
      projects: ['Study on residues'],
      textbooks: ['L. V. Ahlfors, “Complex Analysis” · Chapters: 4, 5'],
      references: [],
      syllabusPdfHref: 'https://lms.example.org/api/files/syllabus/x?a="b"',
      objectives: ['Learn <safely>'],
      cos: [{ code: 'CO1', statement: 'Explain <residues>', bloomLevels: ['understand', 'apply'] }],
      outcomes: [{ code: 'PO1', title: 'Engineering <knowledge>' }],
    });

    expect(mail.subject).toBe('Course plan: DEMO1535 Complex <Analysis>');
    for (const heading of ['Course calendar', 'Syllabus', 'Course objectives', 'Course outcomes', 'Program outcomes']) {
      expect(mail.html).toContain(`>${heading}</h2>`);
      expect(mail.text).toContain(heading.toUpperCase());
    }
    expect(mail.html).toContain('Wed, 14 Oct');
    expect(mail.html).toContain('Module II (4+0+2 hours)');
    expect(mail.html).toContain('Understand, Apply');
    expect(mail.html).toContain('Residues &#38; &#60;poles&#62;');
    expect(mail.html).toContain('Complex &#60;Analysis&#62;');
    expect(mail.html).toContain('Asha &#60;b&#62;');
    expect(mail.html).toContain('Engineering &#60;knowledge&#62;');
    expect(mail.html).toContain('href="https://lms.example.org/api/files/syllabus/x?a=&#34;b&#34;"');
    expect(mail.html).not.toContain('<script>');
    expect(mail.text).toContain('Residue <script>alert(1)</script>');
    expect(mail.text).toContain('Practical: Plot <poles>');
  });
});

// M20 T3.
describe('announcementEmail', () => {
  const mail = announcementEmail({
    to: 'asha@example.org',
    name: 'Asha',
    link: 'https://physics.lms.example.org/courses/abc',
    school: { name: "Asha's Physics Classes", kind: 'individual' },
    course: 'Spoken English',
    author: 'Meera Iyer',
    title: 'Class moved <script>alert(1)</script>',
    body: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'We meet on <b>Friday</b> instead.' }] }],
    },
  });

  it('escapes the title and the body in the HTML part', () => {
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('Class moved &#60;script&#62;');
    expect(mail.html).toContain('We meet on &lt;b&gt;Friday&lt;/b&gt; instead.');
  });

  it('comes from the workspace, with the words in the text part and a button to the course', () => {
    expect(mail).toMatchObject({
      fromName: "Asha's Physics Classes",
      subject: 'Spoken English: Class moved <script>alert(1)</script>',
    });
    expect(mail.text).toContain('Meera Iyer posted in Spoken English:');
    expect(mail.text).toContain('We meet on <b>Friday</b> instead.');
    expect(mail.text).toContain('Open the course: https://physics.lms.example.org/courses/abc');
    expect(mail.html).toContain('Open the course');
  });
});

describe('a notice of the workspace', () => {
  it('names no course and opens the notice', () => {
    const notice = announcementEmail({
      to: 'asha@example.org',
      name: 'Asha',
      link: 'https://physics.lms.example.org/home?notice=abc',
      school: { name: 'Physics Classes', kind: 'institute' },
      course: null,
      author: 'Meera Iyer',
      title: 'Holiday on Monday',
      body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'No classes.' }] }] },
    });
    expect(notice.subject).toBe('Physics Classes: Holiday on Monday');
    expect(notice.text).toContain('Meera Iyer posted a notice:');
    expect(notice.text).toContain('Open the notice: https://physics.lms.example.org/home?notice=abc');
  });
});

describe('testGivenEmail (M20b)', () => {
  const mail = testGivenEmail({
    to: 'riya@example.org',
    name: 'Riya',
    link: 'https://physics.lms.example.org/tests/abc',
    school: { name: "Asha's Physics Classes", kind: 'individual' },
    test: 'Unit Test 3 <b>',
    when: 'Sunday 10 Jan, 10:00 AM to 1:00 PM',
  });

  it('says when the test is, from the workspace, and escapes its title', () => {
    expect(mail).toMatchObject({ to: 'riya@example.org', fromName: "Asha's Physics Classes" });
    expect(mail.subject).toBe("Asha's Physics Classes: Unit Test 3 <b>");
    expect(mail.text).toContain('Unit Test 3 <b> is on Sunday 10 Jan, 10:00 AM to 1:00 PM.');
    expect(mail.text).toContain('Open the test: https://physics.lms.example.org/tests/abc');
    expect(mail.html).not.toContain('<b>');
    expect(mail.html).toContain('Unit Test 3 &#60;b&#62; is on Sunday 10 Jan, 10:00 AM to 1:00 PM.');
  });

  it('sends a receipt that says what was paid, for what, its order and its tax invoice (M21, STO-06)', () => {
    const mail = receiptEmail({
      to: 'riya@example.org',
      name: 'Riya <Das>',
      title: 'Physics Basics',
      school: 'Asha’s Physics Classes',
      amount: '₹399.20',
      ref: '7KQ2M-9HXAH',
      invoice: 'INV/26-27/000412',
      on: '27 Dec 2026',
      link: 'http://asha.localhost:3000/purchases?order=7KQ2M-9HXAH',
    });
    expect(mail.subject).toBe('Your receipt for Physics Basics');
    expect(mail.text).toContain('You paid ₹399.20 for Physics Basics, from Asha’s Physics Classes. It is yours now.');
    expect(mail.text).toContain(
      'Order: 7KQ2M-9HXAH\nTax invoice: INV/26-27/000412, 27 Dec 2026\nSold by Devsomeware Private Limited',
    );
    expect(mail.text).toContain('http://asha.localhost:3000/purchases?order=7KQ2M-9HXAH');
    expect(mail.html).toContain('INV/26-27/000412, 27 Dec 2026');
    expect(mail.html).toContain('Riya &#60;Das&#62;');
    expect(mail.html).not.toContain('<Das>');
  });

  it('says a refund is on its way, with its credit note and how long it takes (M21, STO-09)', () => {
    const mail = refundEmail({
      to: 'riya@example.org',
      name: 'Riya Das',
      title: 'Physics Basics',
      school: 'Asha’s Physics Classes',
      amount: '₹499',
      ref: '7KQ2M-9HXAH',
      note: 'CRN/26-27/000007',
      on: '2 Jan 2027',
      link: 'http://asha.localhost:3000/purchases?order=7KQ2M-9HXAH',
    });
    expect(mail.subject).toBe('Your refund of ₹499 is done');
    expect(mail.text).toContain(
      '₹499 for Physics Basics, from Asha’s Physics Classes, has been paid back to you. It reaches you in 5 to 7 working days, the way you paid.',
    );
    expect(mail.text).toContain('Credit note: CRN/26-27/000007, 2 Jan 2027');
    expect(mail.html).toContain('₹499 is on its way back to you');
  });

  it('tells a learner their refund request was not granted, and why (M21, STO-09)', () => {
    const mail = refundDeclinedEmail({
      to: 'riya@example.org',
      name: 'Riya Das',
      title: 'Physics Basics',
      school: 'Asha’s Physics Classes',
      ref: '7KQ2M-9HXAH',
      reason: 'Every lesson was watched <twice> before the request.',
      link: 'http://localhost:3000/legal/contact',
    });
    expect(mail.subject).toBe('About your refund request for Physics Basics');
    expect(mail.text).toContain('Why: Every lesson was watched <twice> before the request.');
    expect(mail.text).toContain('Order: 7KQ2M-9HXAH');
    expect(mail.html).toContain('watched &#60;twice&#62; before');
  });

  it('tells of a changed payout account with its last four digits only, and when payouts to it start (M21, STO-14)', () => {
    const mail = bankChangedEmail({
      to: 'asha@example.org',
      name: 'Asha Verma',
      school: 'Asha’s Physics Classes',
      by: 'Ravi <Kumar>',
      last4: '4821',
      ifsc: 'HDFC0001234',
      from: '30 Dec 2026, 10:30 am',
      link: 'http://localhost:3000/earnings/payouts?w=asha-physics',
    });
    expect(mail.subject).toBe("The bank account for Asha’s Physics Classes's payouts was changed");
    expect(mail.text).toContain('It now ends 4821 (IFSC HDFC0001234).');
    expect(mail.text).toContain('payouts to the new account start on 30 Dec 2026, 10:30 am');
    expect(mail.html).toContain('Ravi &#60;Kumar&#62; changed');
  });

  it('tells a learner the certificate of a finished course is ready (M21, STO-12)', () => {
    const mail = certificateEmail({
      to: 'riya@example.org',
      name: 'Riya Das',
      title: 'Physics <Basics>',
      school: { name: 'Asha’s Physics Classes', kind: 'individual' },
      on: '3 Jan 2027',
      link: 'http://asha-physics.localhost:3000/learning',
    });
    expect(mail.to).toBe('riya@example.org');
    expect(mail.subject).toBe('Your certificate for Physics <Basics> is ready');
    expect(mail.text).toContain(
      'You finished Physics <Basics>, from Asha’s Physics Classes, on 3 Jan 2027. Well done. Your certificate is ready to download.',
    );
    expect(mail.text).toContain('Download it: http://asha-physics.localhost:3000/learning');
    expect(mail.html).toContain('Physics &#60;Basics&#62;');
    expect(mail.html).not.toContain('<Basics>');
    expect(mail.html).toContain('href="http://asha-physics.localhost:3000/learning"');
  });

  it('tells an owner their payout was sent, with the bank’s reference (M21, STO-10)', () => {
    const mail = payoutPaidEmail({
      to: 'asha@example.org',
      name: 'Asha Verma',
      school: 'Asha’s Physics Classes',
      amount: '₹1,193.17',
      bankRef: 'SBIN526361298877',
      on: '28 Dec 2026',
      last4: '4821',
      link: 'http://localhost:3000/earnings/payouts?w=asha-physics',
    });
    expect(mail.subject).toBe('Your payout of ₹1,193.17 was sent');
    expect(mail.text).toContain(
      'Your payout of ₹1,193.17 for Asha’s Physics Classes was sent on 28 Dec 2026, to the account ending 4821.',
    );
    expect(mail.text).toContain('Bank reference: SBIN526361298877');
  });

  it('acknowledges a complaint with its number, the day it is answered by and what was written (M21, STO-13)', () => {
    const mail = complaintReceivedEmail({
      to: 'riya@example.org',
      name: 'Riya <Das>',
      number: 'CMP-7KQ2M-9HXAH',
      by: '15 Feb 2027',
      text: 'The video does not play.\nI paid on Monday.',
      link: 'http://localhost:3000/legal/contact',
    });
    expect(mail.subject).toBe('Complaint CMP-7KQ2M-9HXAH received');
    expect(mail.text).toContain('Its number is CMP-7KQ2M-9HXAH, and we reply by 15 Feb 2027.');
    expect(mail.text).toContain('What you wrote:\nThe video does not play.\nI paid on Monday.');
    expect(mail.html).toContain('The video does not play.<br>I paid on Monday.');
    expect(mail.html).toContain('Riya &#60;Das&#62;');
    expect(mail.html).not.toContain('<Das>');
    expect(mail.html).toContain('href="http://localhost:3000/legal/contact"');
  });

  it('tells whoever a thing was bought for who gave it, and how to open it', () => {
    const mail = giftEmail({
      to: 'riya@example.org',
      name: 'riya',
      giver: 'Meera <Das>',
      title: 'Physics Basics',
      school: { name: 'Asha’s Physics Classes', kind: 'individual' },
      link: 'http://asha.localhost:3000/courses/abc',
    });
    expect(mail.subject).toBe('Meera <Das> gave you Physics Basics');
    expect(mail.text).toContain('Meera <Das> gave you Physics Basics, from Asha’s Physics Classes.');
    expect(mail.text).toContain('Sign in with this e-mail address: we send you a code');
    expect(mail.html).toContain('Meera &#60;Das&#62; gave you Physics Basics');
    expect(mail.html).not.toContain('<Das>');
    expect(mail.html).toContain('href="http://asha.localhost:3000/courses/abc"');
    expect(mail.text.startsWith('Hello riya,\n')).toBe(true);
    // Someone who has not signed in yet has given no name: nothing is made up for them.
    const unnamed = giftEmail({
      to: 'new@example.org',
      name: '',
      giver: 'Meera',
      title: 'T',
      school: { name: 'S', kind: 'individual' },
      link: 'http://x/y',
    });
    expect(unnamed.text.startsWith('Hello,\n')).toBe(true);
    expect(unnamed.html).toContain('>Hello,<');
  });

  it('tells the superadmin of a report with its time, and the owner what was taken out of sight and why', () => {
    const report = reportReceivedEmail({
      to: 'owner@example.org',
      name: 'Aniket',
      number: 'RPT-4HXQ2-M7KDW',
      kind: 'a private picture',
      page: '/c/physics-basics',
      school: 'Asha’s <Physics> Classes',
      by: '27 Dec 2026, 11:10 AM',
      text: 'It shows me.\nI did not agree.',
      link: 'http://localhost:3000/platform/complaints?complaint=RPT-4HXQ2-M7KDW',
    });
    expect(report.subject).toBe('Report RPT-4HXQ2-M7KDW: act by 27 Dec 2026, 11:10 AM');
    expect(report.text).toContain('was reported: a private picture. Act on it by 27 Dec 2026, 11:10 AM.');
    expect(report.text).toContain('What was written:\nIt shows me.\nI did not agree.');
    expect(report.html).toContain('It shows me.<br>I did not agree.');
    expect(report.html).not.toContain('<Physics>');
    expect(report.html).toContain('href="http://localhost:3000/platform/complaints?complaint=RPT-4HXQ2-M7KDW"');

    const told = { to: 'asha@example.org', name: 'Asha', school: 'Asha’s Classes', title: 'What is <motion>?' };
    const lesson = takenDownEmail({
      ...told,
      what: 'lesson',
      reason: 'It shows a private photograph.',
      link: 'http://localhost:3000/legal/contact',
    });
    expect(lesson.subject).toBe('A lesson was hidden: What is <motion>?');
    expect(lesson.text).toContain('We have hidden the lesson “What is <motion>?” in Asha’s Classes.');
    expect(lesson.text).toContain('Why: It shows a private photograph.');
    expect(lesson.text).toContain('write to us and say why');
    expect(lesson.html).not.toContain('<motion>');
    const page = takenDownEmail({
      ...told,
      what: 'page',
      reason: 'Copied.',
      link: 'http://localhost:3000/legal/contact',
    });
    expect(page.subject).toBe('Taken off sale: What is <motion>?');
    expect(page.text).toContain('off sale. Its students keep what they bought.');
  });

  it('sends the answer to a complaint, saying whether it is closed', () => {
    const answer = {
      to: 'riya@example.org',
      name: 'Riya <Das>',
      number: 'CMP-7KQ2M-9HXAH',
      reply: 'The video was replaced on Tuesday.\nIt plays now.',
      link: 'http://localhost:3000/legal/contact',
    };
    const closed = complaintReplyEmail({ ...answer, settled: true });
    expect(closed.subject).toBe('About your complaint CMP-7KQ2M-9HXAH');
    expect(closed.text).toContain('We have answered your complaint CMP-7KQ2M-9HXAH and closed it.');
    expect(closed.text).toContain('Our answer:\nThe video was replaced on Tuesday.\nIt plays now.');
    expect(closed.text).toContain('write to our grievance officer');
    expect(closed.html).toContain('The video was replaced on Tuesday.<br>It plays now.');
    expect(closed.html).toContain('Riya &#60;Das&#62;');
    expect(closed.html).not.toContain('<Das>');
    expect(closed.html).toContain('href="http://localhost:3000/legal/contact"');
    const open = complaintReplyEmail({ ...answer, settled: false });
    expect(open.text).toContain('We are still working on it.');
    expect(open.text).toContain('we will e-mail you when it is settled');
    expect(open.text).not.toContain('closed it');
  });
});
