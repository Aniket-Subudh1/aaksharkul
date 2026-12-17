'use server';

import { updateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import mongoose from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { cacheTags } from '@/lib/cache-tags';
import { getJoinLanding, type JoinState } from '@/lib/data/join';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { Enrollment } from '@/lib/models/enrollment';
import { clientIp, limit } from '@/lib/rate-limit';
import { JoinCourse } from '@/lib/schemas/course';

const MINUTE = 60_000;

const CLOSED: Record<Exclude<JoinState, 'open'>, string> = {
  off: 'This link is turned off. Ask your teacher for a new one.',
  draft: 'This course is not open yet.',
  full: 'This course is full.',
};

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
  if (landing.state !== 'open') throw new AppError('CLOSED', CLOSED[landing.state]);
  await db();
  // Taken out by their teacher, a student does not come back by the link.
  if (await Enrollment.exists({ offeringId, studentId: viewer.id, status: 'dropped' })) {
    throw new AppError('CLOSED', 'Your teacher took you out of this course. Ask them to add you again.');
  }
  await mongoose.connection.transaction(async (session) => {
    await Enrollment.updateOne(
      { offeringId, studentId: viewer.id },
      { $set: { status: 'active' }, $setOnInsert: { offeringId, studentId: viewer.id } },
      { upsert: true, session },
    );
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
