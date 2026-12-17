import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CreateQuizStep } from './content';
import { AddStudentsByEmail, CreateCourse, JoinCourse, PostAnnouncement, RenameCourse, SetJoinLink } from './course';

const id = 'a'.repeat(24);
const fieldErrors = (result: { success: boolean; error?: z.ZodError }) =>
  result.error ? z.flattenError(result.error).fieldErrors : {};
const doc = (text: string) =>
  JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

// M20 T2.
describe('a course from its title', () => {
  it('takes 3 to 160 characters, trimmed', () => {
    expect(CreateCourse.parse({ title: '  Spoken English  ' })).toEqual({ title: 'Spoken English' });
    expect(fieldErrors(CreateCourse.safeParse({ title: ' Hi ' }))).toEqual({ title: ['Use at least 3 characters.'] });
    expect(fieldErrors(CreateCourse.safeParse({ title: 'x'.repeat(161) }))).toEqual({
      title: ['Use at most 160 characters.'],
    });
    expect(RenameCourse.safeParse({ offeringId: id, title: 'x'.repeat(160) }).success).toBe(true);
  });

  it('gives a quiz step the same limits', () => {
    expect(CreateQuizStep.parse({ offeringId: id, moduleId: id, title: ' Week 1 check ' }).title).toBe('Week 1 check');
    expect(fieldErrors(CreateQuizStep.safeParse({ offeringId: id, moduleId: id, title: 'Q1' }))).toEqual({
      title: ['Use at least 3 characters.'],
    });
  });
});

describe('students by e-mail', () => {
  it('reads one a line, skipping blank lines and repeats', () => {
    expect(
      AddStudentsByEmail.parse({
        offeringId: id,
        emails: ' Asha@Example.com \r\n\nasha@example.com\nravi@example.com\n',
      }).emails,
    ).toEqual(['asha@example.com', 'ravi@example.com']);
  });

  it('names the first line that is not an address', () => {
    expect(
      fieldErrors(AddStudentsByEmail.safeParse({ offeringId: id, emails: 'asha@example.com\nravi\nmeera' })),
    ).toEqual({
      emails: ["Line 2: 'ravi' is not an e-mail address."],
    });
  });

  it('takes 1 to 50', () => {
    expect(fieldErrors(AddStudentsByEmail.safeParse({ offeringId: id, emails: ' \n ' }))).toEqual({
      emails: ['Type at least one e-mail address.'],
    });
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `s${i}@example.com`).join('\n');
    expect(AddStudentsByEmail.parse({ offeringId: id, emails: lines(50) }).emails).toHaveLength(50);
    expect(fieldErrors(AddStudentsByEmail.safeParse({ offeringId: id, emails: lines(51) }))).toEqual({
      emails: ['Add up to 50 at a time, or import a file.'],
    });
  });
});

describe('the join link', () => {
  it('reads the switch as the form sends it', () => {
    expect(SetJoinLink.parse({ offeringId: id, open: 'true' }).open).toBe(true);
    expect(SetJoinLink.parse({ offeringId: id, open: 'false' }).open).toBe(false);
  });

  it('takes exactly 24 base64url characters', () => {
    expect(JoinCourse.safeParse({ token: 'Ab3_-Ab3_-Ab3_-Ab3_-Ab3_' }).success).toBe(true);
    const refused = ['Ab3_-Ab3_-Ab3_-Ab3_-Ab3', 'Ab3_-Ab3_-Ab3_-Ab3_-Ab3_x', 'Ab3+/Ab3_-Ab3_-Ab3_-Ab3_'];
    for (const token of refused) {
      expect(fieldErrors(JoinCourse.safeParse({ token }))).toEqual({
        token: ['This join link is not complete. Ask your teacher for it again.'],
      });
    }
  });
});

describe('an announcement', () => {
  it('needs a title of 3 to 120 characters and some text', () => {
    expect(PostAnnouncement.parse({ offeringId: id, title: ' Class moved ', body: doc('To Friday.') })).toMatchObject({
      title: 'Class moved',
      body: { type: 'doc' },
    });
    expect(fieldErrors(PostAnnouncement.safeParse({ offeringId: id, title: 'Hi', body: doc('x') }))).toEqual({
      title: ['Use at least 3 characters.'],
    });
    expect(fieldErrors(PostAnnouncement.safeParse({ offeringId: id, title: 'x'.repeat(121), body: doc('x') }))).toEqual(
      { title: ['Use at most 120 characters.'] },
    );
  });

  it('refuses an empty editor', () => {
    for (const body of ['', doc('   ')]) {
      expect(fieldErrors(PostAnnouncement.safeParse({ offeringId: id, title: 'Class moved', body }))).toEqual({
        body: ['Write the announcement.'],
      });
    }
  });
});
