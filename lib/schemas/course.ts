import { z } from 'zod';
import { objectId, richText } from '@/lib/schemas/common';
import { Email } from '@/lib/schemas/auth';

// M20 (SMP-02, SMP-03, SMP-05, SMP-06): a course from its title, its students and its announcements.

// The course's and a quiz step's title.
export const courseTitle = z
  .string()
  .trim()
  .min(3, 'Use at least 3 characters.')
  .max(160, 'Use at most 160 characters.');

export const CreateCourse = z.object({ title: courseTitle });
export const RenameCourse = z.object({ offeringId: objectId, title: courseTitle });

// One person a line, up to 50 at a time: an e-mail address, or the ID or roll number the workspace gave them. The first
// line with an @ that is no address is named; whether an ID is anyone's is for the action to say.
export const STUDENTS_AT_ONCE = 50;
export const AddStudents = z.object({
  offeringId: objectId,
  people: z
    .string()
    .max(8_000)
    .transform((text, ctx) => {
      const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const wrong = lines.find((line) => line.includes('@') && !Email.safeParse(line).success);
      const message =
        lines.length === 0
          ? 'Add at least one e-mail address.'
          : lines.length > STUDENTS_AT_ONCE
            ? `Add up to ${STUDENTS_AT_ONCE} at a time.`
            : wrong !== undefined
              ? `“${wrong}” is not a full e-mail address.`
              : null;
      if (message) {
        ctx.addIssue({ code: 'custom', message });
        return z.NEVER;
      }
      return {
        emails: [...new Set(lines.filter((line) => line.includes('@')).map((line) => line.toLowerCase()))],
        ids: [...new Set(lines.filter((line) => !line.includes('@')))],
      };
    }),
});
// What the course already knows about someone in the list before they are added.
export type Known = 'in' | 'teaches' | 'unknown';

export const SetJoinLink = z.object({ offeringId: objectId, open: z.stringbool() });

// 18 random bytes as base64url, as a test's link is.
export const JoinCourse = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{24}$/, 'This join link is not complete. Ask your teacher for it again.'),
});

export const PostAnnouncement = z.object({
  offeringId: objectId,
  title: z.string().trim().min(3, 'Use at least 3 characters.').max(120, 'Use at most 120 characters.'),
  body: richText.refine((doc) => doc !== null, 'Write the announcement.'),
});
export const AnnouncementRef = z.object({ announcementId: objectId });
