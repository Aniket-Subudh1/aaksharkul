import { z } from 'zod';
import { objectId, richText } from '@/lib/schemas/common';
import { AddMembersInput } from '@/lib/schemas/workspace';

// M20 (SMP-02, SMP-03, SMP-05, SMP-06): a course from its title, its students and its announcements.

// The course's and a quiz step's title.
export const courseTitle = z
  .string()
  .trim()
  .min(3, 'Use at least 3 characters.')
  .max(160, 'Use at most 160 characters.');

export const CreateCourse = z.object({ title: courseTitle });
export const RenameCourse = z.object({ offeringId: objectId, title: courseTitle });

// One e-mail a line, up to 50, as M19's Add people reads them: the first line that is not one is named.
export const AddStudentsByEmail = z.object({ offeringId: objectId, emails: AddMembersInput.shape.emails });

export const SetJoinLink = z.object({ offeringId: objectId, open: z.stringbool() });

// 18 random bytes as base64url, as a test's link is.
export const JoinCourse = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{24}$/, 'This join link is not complete. Ask your teacher for it again.'),
});

// A notice of the workspace goes to everyone or to at most this many groups.
export const MAX_NOTICE_GROUPS = 10;

export const PostAnnouncement = z.object({
  offeringId: objectId,
  title: z.string().trim().min(3, 'Use at least 3 characters.').max(120, 'Use at most 120 characters.'),
  body: richText.refine((doc) => doc !== null, 'Write the announcement.'),
});
export const AnnouncementRef = z.object({ announcementId: objectId });
