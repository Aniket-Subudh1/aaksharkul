'use server';

import { randomBytes } from 'node:crypto';
import { publicAction } from '@/lib/action';
import { getPlatformSetting } from '@/lib/data/platform-settings';
import { db } from '@/lib/db';
import { complaintReceivedEmail } from '@/lib/domain/email-templates';
import { resolveBy } from '@/lib/domain/store';
import { codeFromBytes } from '@/lib/domain/test-files';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { Complaint } from '@/lib/models/complaint';
import { mailQueue } from '@/lib/queue';
import { clientIp, tally } from '@/lib/rate-limit';
import { RaiseComplaint } from '@/lib/schemas/store';

const HOUR_MS = 3_600_000;

// M21 (STO-13; J12): anyone raises a complaint about a purchase, signed in or not. It is saved with a number and the
// day by which the law wants it settled, and acknowledged by e-mail at once (the rules allow 48 hours).
export const raiseComplaint = publicAction(RaiseComplaint, async ({ name, email, orderRef, text }) => {
  const { email: write } = await getPlatformSetting('grievance');
  const tooMany = new AppError(
    'RATE_LIMITED',
    `Too many complaints from this connection. ${write ? `Write to ${write}.` : 'Try again tomorrow.'}`,
  );
  if ((await tally('complaint-ip', await clientIp(), HOUR_MS)) > 5) throw tooMany;
  if ((await tally('complaint-email', email, 24 * HOUR_MS)) > 3) throw tooMany;

  await db();
  const receivedAt = new Date();
  const complaint = await Complaint.create({
    number: `CMP-${codeFromBytes(randomBytes(10))}`,
    kind: 'sale',
    name,
    email,
    orderRef,
    text,
    receivedAt,
    resolveBy: resolveBy('sale', receivedAt),
  });
  const mail = complaintReceivedEmail({
    to: email,
    name,
    number: complaint.number,
    by: formatDate(complaint.resolveBy),
    text,
    link: `${env().APP_URL}/legal/contact`,
  });
  await mailQueue().add('send', mail, { jobId: `mail-complaint-${complaint.id}` });
  await Complaint.updateOne({ _id: complaint._id }, { $set: { ackSentAt: new Date() } });
  return { number: complaint.number, resolveBy: complaint.resolveBy };
});
