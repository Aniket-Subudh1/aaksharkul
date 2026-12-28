'use server';

import { updateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import mongoose from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { cacheTags } from '@/lib/cache-tags';
import { hostSchool } from '@/lib/auth/host';
import { enrol } from '@/lib/data/enrolment';
import { byHand, handRoomFor } from '@/lib/data/hand-limit';
import { getJoinLanding, JOIN_CLOSED } from '@/lib/data/join';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { Enrollment } from '@/lib/models/enrollment';
import { clientIp, limit } from '@/lib/rate-limit';
import { JoinCourse } from '@/lib/schemas/course';

const MINUTE = 60_000;

// M20 (SMP-05): someone signed in at the workspace's address joins the course its link names, and opens it. They are a
// member there already: the address's sign-in makes a stranger a student, where only added people may join too, when
// they came by an open link. A class joins from one network, so the network's limit is per link and generous.
export const joinCourse = action({ input: JoinCourse, can: 'account' }, async ({ token }, viewer) => {
  await limit('join', viewer.id, 30, 60 * MINUTE);
  await limit('join-ip', `${await clientIp()}:${token}`, 300, 15 * MINUTE);
  const landing = await getJoinLanding(token);
  if (viewer.workspace?.id !== landing.workspaceId) throw new AppError('NOT_FOUND', 'This link is not valid.');
  const { offeringId } = landing;
  if (landing.enrolled) redirect(`/courses/${offeringId}`);
  // M21: a course sold for money is joined by buying it; its link joins nobody for free.
  if (landing.sold) throw new AppError('CLOSED', 'This course is on sale. Buy it to join.');
  if (landing.state !== 'open') throw new AppError('CLOSED', JOIN_CLOSED[landing.state]);
  await db();
  // Taken out by their teacher, a student does not come back by the link.
  if (await Enrollment.exists({ offeringId, studentId: viewer.id, status: 'dropped' })) {
    throw new AppError('CLOSED', 'Your teacher took you out of this course. Ask them to add you again.');
  }
  // M21 (STO-17): a suspended workspace whose students keep what they have gives nobody a new course.
  const place = await hostSchool();
  if (place?.school.studentsOnly) throw new AppError('CLOSED', `${place.school.name} is not taking new students now.`);
  // M21 (STO-19): someone who joins by the link counts as added by hand, and is told so in a learner's words.
  if (!(await handRoomFor([viewer.id])).fits) {
    throw new AppError('CLOSED', 'This course cannot take more students for now. Ask your teacher.');
  }
  await mongoose.connection.transaction(async (session) => {
    const { state } = await enrol(offeringId, [viewer.id], byHand('link'), session, { now: new Date() });
    if (state !== 'open') throw new AppError('CLOSED', JOIN_CLOSED[state]);
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'enrollment.changed',
        entity: 'offering',
        entityId: offeringId,
        offeringId,
        after: { added: 1, source: 'link' },
      },
      session,
    );
  });
  updateTag(cacheTags.classroom(offeringId));
  redirect(`/courses/${offeringId}`);
});
